// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Pick, Color, RoundStatus, BetOutcome, Round, Bet, TokenTotals} from "./LuckyNumberStorage.sol";
import {LuckyNumberStorageV2, LuckyNumberStorageV2Lib} from "./LuckyNumberStorageV2.sol";
import {IGameVersion, GameIds} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {GameExtensionHost} from "../GameExtensionV2.sol";
import {LuckyNumberV2Common} from "./LuckyNumberV2Common.sol";
import {HouseRakeLib} from "../HouseRakeV2.sol";

// The lucky number impl (SPEC D20): bets, lock, reveal, claim and withdraw, and version().
// Owner settings and views are in LuckyNumberV2Ext, reached through GameExtensionHost's fallback;
// the rules and the shared code are in LuckyNumberV2Common.
contract LuckyNumberV2Impl is LuckyNumberV2Common, IGameVersion, PlayerAccessV2, GameExtensionHost {
    // This impl's release (SPEC §5.3). Bump it with every change and add the release to
    // admin-ui/tools/releases.json; tools/build-bytecode.sh refuses a mismatch.
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 4;
    uint16 internal constant VERSION_PATCH = 0;

    constructor(address extension_) GameExtensionHost(extension_, GameIds.LUCKY_NUMBER) {}

    function _access() internal view override returns (PlayerAccess storage) {
        return LuckyNumberStorageV2Lib.get().access;
    }

    function _checkOwner() internal view virtual override onlyOwner {}

    // ========== Operator ==========

    // Kept for the ABI; left non-pure and with V1's parameter names so the ABI entry is unchanged.
    function openRound(bytes32 seedHash) external returns (uint256 id) {
        revert OperatorRoundsDisabled();
    }

    // ========== Game ==========

    // roundId is the round taking bets, or nextRoundId + 1 (getCurrentRound's virtual
    // round) when none is: that opens it. Older rounds are advanced first, so a reveal
    // that releases house money can make room for this bet.
    function placeBet(uint256 roundId, Pick pick, address token, uint256 amount)
        external
        payable
        whenAcceptingBets
        nonReentrant
        returns (uint256 betId)
    {
        _checkAccess(msg.sender);
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        _advanceOldest(s);
        Round storage r = s.rounds[roundId];
        if (r.status == RoundStatus.None) {
            if (roundId != s.nextRoundId + 1 || _acceptingRound(s) != 0) revert RoundNotFound();
            _openRound(s, roundId, r);
        }
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (block.timestamp >= r.betDeadline) revert BettingClosed();
        if (pick == Pick.None) revert InvalidPick();
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);
        if (amount == 0) revert InvalidAmount();
        if (amount < s.minBet[token]) revert BetBelowMin(s.minBet[token]);
        uint256 maxBet = s.maxBet[token];
        if (maxBet != 0 && amount > maxBet) revert BetAboveMax(maxBet);

        betId = ++s.nextBetId;
        // The house rake (SPEC D21) comes off the payout now, so the reservation is the raked one.
        uint256 payout = HouseRakeLib.quote(s.rake, betId, token, amount, s.multiplierBps[uint8(pick)]);
        _pullStake(token, msg.sender, amount);

        // Reverts the whole transaction, round opening included, if the house cannot back it.
        _reserve(r, pick, token, amount, payout);

        s.bets[betId] = Bet({
            player: msg.sender,
            token: token,
            roundId: roundId,
            amount: amount,
            payout: payout,
            pick: pick,
            claimed: false
        });
        r.betIds.push(betId);
        r.betsByPick[uint8(pick)]++;
        s.playerBets[msg.sender].push(betId);
        emit BetPlaced(betId, roundId, msg.sender, pick, token, amount, payout);
    }

    // Anyone may lock once betting has closed, with no deadline: until it is locked the
    // result does not exist, so a late lock reveals nothing. The hash of this block is the
    // round's entropy.
    function lock(uint256 id) external {
        Round storage r = _getRound(id);
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (r.lockBlock != 0) revert AlreadyLocked();
        if (block.timestamp < r.betDeadline) revert BettingStillOpen();
        _lock(id, r);
    }

    // Anyone may reveal from revealTime, in a later block than lock(); the seed argument is
    // ignored (named as in V1 for the ABI). A lock block whose hash is no longer readable
    // forfeits the round.
    function reveal(uint256 id, bytes32 seed) external {
        Round storage r = _getRound(id);
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (block.timestamp < r.revealTime) revert RevealTooEarly();
        if (r.lockBlock == 0) revert NotLocked();
        // The lock block's hash does not exist yet: not to be mistaken for an expired one.
        if (block.number <= r.lockBlock) revert EntropyUnavailable();
        _reveal(id, r);
    }

    // V2: advances the round one step (lock, or reveal / forfeit); reverts if it has none.
    function expireRound(uint256 id) external {
        if (!_advance(id, _getRound(id))) revert RoundNotExpired();
    }

    // Batch form, fed by getExpiredRounds(): counts the rounds advanced, skips the rest.
    function expireRounds(uint256[] calldata ids) external returns (uint256 expired) {
        mapping(uint256 => Round) storage rounds = LuckyNumberStorageV2Lib.get().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_advance(ids[i], rounds[ids[i]])) expired++;
        }
    }

    // Advances each bet's round first, then pays the winners among betIds, always to the
    // bet's player, so anyone may claim on a player's behalf. Lost, unknown, already
    // claimed and not-yet-final bets are skipped (a round locked here needs another block
    // before it can be revealed, so claim again then).
    function claim(uint256[] calldata betIds) external nonReentrant returns (uint256 claimed) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        for (uint256 i = 0; i < betIds.length; i++) {
            Bet storage b = s.bets[betIds[i]];
            if (b.player == address(0) || b.claimed) continue;
            Round storage r = s.rounds[b.roundId];
            _advance(b.roundId, r);
            TokenTotals storage t = r.totals[b.token];
            (BetOutcome outcome, uint256 paid) = _owed(r, b);
            if (outcome != BetOutcome.Won) continue;

            b.claimed = true;
            r.owedBets--;
            t.unclaimed--;
            t.reserved -= paid;
            s.reserved[b.token] -= paid;
            emit BetClaimed(betIds[i], b.roundId, b.player, outcome, paid);
            HouseRakeLib.claimed(s.rake, betIds[i], b.player, b.token);
            _payout(betIds[i], b.token, b.player, paid);
            claimed++;
        }
    }

    function withdraw(address token) external nonReentrant {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        uint256 amount = s.pendingWithdrawals[token][msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        s.pendingWithdrawals[token][msg.sender] = 0;
        s.pendingTotal[token] -= amount;
        _send(token, msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
    }

    // version - which game this impl is and its release; GameRouterV2 only upgrades
    // between impls of the same game.
    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GameIds.LUCKY_NUMBER, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }
}
