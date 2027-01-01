// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Pick, Color, RoundStatus, BetOutcome, Round, Bet, TokenTotals, PICK_COUNT} from "./LuckyNumberStorage.sol";
import {LuckyNumberStorageV2, LuckyNumberStorageV2Lib} from "./LuckyNumberStorageV2.sol";
import {GameIds} from "../IGameVersion.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {IGameExtension} from "../GameExtensionV2.sol";
import {LuckyNumberV2Common} from "./LuckyNumberV2Common.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

// The lucky number extension (SPEC D20): owner settings, house money and views. Runs only by
// delegatecall from LuckyNumberV2Impl's fallback, on the router's storage; called directly it
// sees its own empty storage, where no owner is set.
contract LuckyNumberV2Ext is LuckyNumberV2Common, TokenListV2, HouseRakeV2, IGameExtension {
    function extensionGame() external pure returns (bytes32) {
        return GameIds.LUCKY_NUMBER;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return LuckyNumberStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return LuckyNumberStorageV2Lib.get().rake;
    }

    function _checkOwner() internal view virtual override onlyOwner {}

    // ========== Initialization ==========

    // Caller is unrestricted: admin is always the router's proxy owner. A factory must still
    // deploy and initialize in one transaction (SPEC §5.2).
    function initialize() external {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
        s.revealWindow = DEFAULT_REVEAL_WINDOW;
        s.betCutoff = DEFAULT_BET_CUTOFF;
        s.roundDuration = DEFAULT_ROUND_DURATION;
        s.openHead = 1;
        for (uint256 p = 1; p < PICK_COUNT; p++) {
            uint32 m = Pick(p) == Pick.Violet
                ? DEFAULT_VIOLET_MULTIPLIER_BPS
                : p <= uint256(Pick.Num9) ? DEFAULT_NUMBER_MULTIPLIER_BPS : DEFAULT_EVEN_MONEY_MULTIPLIER_BPS;
            s.multiplierBps[p] = m;
            emit MultiplierUpdated(Pick(p), m);
        }
        emit RevealWindowUpdated(DEFAULT_REVEAL_WINDOW);
        emit BetCutoffUpdated(DEFAULT_BET_CUTOFF);
        emit RoundDurationUpdated(DEFAULT_ROUND_DURATION);
    }

    // ========== House liquidity ==========

    // Anyone may add house money; it backs bets and is only withdrawable by the owner.
    // Plain ERC20 transfers to the router also count, but native coin must come this way.
    function fundHouse(address token, uint256 amount) external payable nonReentrant {
        if (amount == 0) revert InvalidAmount();
        _pullStake(token, msg.sender, amount);
        emit HouseFunded(msg.sender, token, amount);
    }

    // Only free liquidity can leave: reserved payouts and parked withdrawals stay covered.
    function withdrawHouse(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        uint256 available = _availableLiquidity(token);
        if (amount > available) revert InsufficientLiquidity(available, amount);
        _send(token, to, amount);
        emit HouseWithdrawn(to, token, amount);
    }

    // ========== Views ==========

    function computeSeedHash(bytes32 seed) external pure returns (bytes32) {
        return _computeSeedHash(seed);
    }

    // V2 rounds: computeResult(0, entropy).
    function computeResult(bytes32 seed, bytes32 entropy) external pure returns (uint8 number, Color color) {
        number = _computeResult(seed, entropy);
        color = _colorOf(number);
    }

    function colorOf(uint8 number) external pure returns (Color) {
        if (number > 9) revert InvalidPick();
        return _colorOf(number);
    }

    function pickWins(Pick pick, uint8 number) external pure returns (bool) {
        return number <= 9 && _wins(pick, number);
    }

    function getRound(uint256 id) external view returns (RoundView memory) {
        return _roundView(id, _getRound(id));
    }

    // The round taking bets if any (returned even while paused, as in V1). Otherwise,
    // unless paused, the virtual round the next bet would open: id = nextRoundId + 1, times
    // as if opened now (they slide until that bet), not stored, so getRound(id) reverts.
    // Paused: the latest round, bettingOpen = false.
    function getCurrentRound() external view returns (RoundView memory round, bool bettingOpen) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        uint256 accepting = _acceptingRound(s);
        if (accepting != 0) return (_roundView(accepting, s.rounds[accepting]), true);
        uint256 latest = s.nextRoundId;
        if (s.initialized && !s.paused) {
            round.id = latest + 1;
            round.status = RoundStatus.Open;
            (round.betDeadline, round.revealTime, round.revealDeadline) = _schedule(s);
            return (round, true);
        }
        if (latest != 0) round = _roundView(latest, s.rounds[latest]);
    }

    // Forfeited rounds included (status Revealed, entropy 0).
    function getRecentResults(uint256 count) external view returns (RoundView[] memory rounds) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        uint256 total = s.revealedRounds.length;
        if (count > total) count = total;
        rounds = new RoundView[](count);
        for (uint256 i = 0; i < count; i++) {
            uint256 id = s.revealedRounds[total - 1 - i];
            rounds[i] = _roundView(id, s.rounds[id]);
        }
    }

    function getRoundBetIds(uint256 id) external view returns (uint256[] memory) {
        return _getRound(id).betIds;
    }

    function getBet(uint256 betId) external view returns (BetView memory) {
        Bet storage b = LuckyNumberStorageV2Lib.get().bets[betId];
        if (b.player == address(0)) revert BetNotFound();
        return _betView(betId, b);
    }

    function getPlayerBetIds(address player, uint256 offset, uint256 limit)
        public
        view
        returns (uint256[] memory betIds)
    {
        uint256[] storage all = LuckyNumberStorageV2Lib.get().playerBets[player];
        uint256 total = all.length;
        if (offset >= total) return betIds;
        uint256 n = total - offset;
        if (limit < n) n = limit;
        betIds = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            betIds[i] = all[total - 1 - offset - i];
        }
    }

    function playerBetCount(address player) external view returns (uint256) {
        return LuckyNumberStorageV2Lib.get().playerBets[player].length;
    }

    function getPlayerBets(address player, uint256 offset, uint256 limit)
        external
        view
        returns (BetView[] memory bets)
    {
        uint256[] memory ids = getPlayerBetIds(player, offset, limit);
        mapping(uint256 => Bet) storage all = LuckyNumberStorageV2Lib.get().bets;
        bets = new BetView[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) {
            bets[i] = _betView(ids[i], all[ids[i]]);
        }
    }

    // Open rounds, oldest first.
    function getOpenRounds() external view returns (uint256[] memory) {
        return _openRounds(false);
    }

    // V2: the Open rounds _advance can move now (lock, or reveal / forfeit), i.e. what
    // expireRounds would advance.
    function getExpiredRounds() external view returns (uint256[] memory ids) {
        return _openRounds(true);
    }

    function roundCount() external view returns (uint256) {
        return LuckyNumberStorageV2Lib.get().nextRoundId;
    }

    function betCount() external view returns (uint256) {
        return LuckyNumberStorageV2Lib.get().nextBetId;
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return _availableLiquidity(token);
    }

    // Largest bet on `pick` the house can back now (also capped by maxBet). A bet only
    // needs house money once a number it wins on would pay more than the round's
    // reservation, so picks on lightly backed numbers can take more. Also answers for
    // getCurrentRound's virtual round (no totals yet): what the first bet may stake there;
    // 0 = this token cannot open it.
    function maxBetAmount(uint256 roundId, Pick pick, address token) external view returns (uint256 amount) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        Round storage r = s.rounds[roundId];
        if (pick == Pick.None) return 0;
        if (r.status != RoundStatus.Open && (roundId != s.nextRoundId + 1 || _acceptingRound(s) != 0)) return 0;
        TokenTotals storage t = r.totals[token];
        uint256[10] memory byNumber = _payoutsByNumber(t);
        uint256 mask = _winMask(pick);
        uint256 heaviest;
        for (uint256 n = 0; n < 10; n++) {
            if ((mask >> n) & 1 == 1 && byNumber[n] > heaviest) heaviest = byNumber[n];
        }
        // For every number n the pick wins on: byNumber[n] + payout(x) - reserved <= free + x.
        // While Open, reserved is the worst case, so reserved >= heaviest.
        uint256 room = _availableLiquidity(token) + t.reserved - heaviest;
        // Bets pay the multiplier after the house rake (SPEC D21).
        uint256 m = HouseRakeLib.netMultiplier(s.multiplierBps[uint8(pick)], s.rake.bps[token]);
        amount = room * BPS / (m > BPS ? m - BPS : 1);
        uint256 cap = s.maxBet[token];
        if (cap != 0 && amount > cap) amount = cap;
    }

    function reservedLiquidity(address token) external view returns (uint256) {
        return LuckyNumberStorageV2Lib.get().reserved[token];
    }

    function pendingWithdrawalTotal(address token) external view returns (uint256) {
        return LuckyNumberStorageV2Lib.get().pendingTotal[token];
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return LuckyNumberStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    // ========== Admin ==========

    // Kept for the ABI; operators have no role in V2.
    function setOperator(address operator, bool enabled) external onlyOwner {
        LuckyNumberStorageV2Lib.get().operators[operator] = enabled;
        emit OperatorUpdated(operator, enabled);
    }

    function isOperator(address account) external view returns (bool) {
        return LuckyNumberStorageV2Lib.get().operators[account];
    }

    // token = NATIVE (address(0)) allows betting the native coin.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        LuckyNumberStorageV2Lib.get().allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return LuckyNumberStorageV2Lib.get().allowedTokens[token];
    }

    // maxBet = 0 means no upper limit; keeps one bet from taking the whole free liquidity.
    function setBetLimits(address token, uint256 minBet, uint256 maxBet) external onlyOwner {
        if (maxBet != 0 && minBet > maxBet) revert InvalidBetLimits();
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        s.minBet[token] = minBet;
        s.maxBet[token] = maxBet;
        emit BetLimitsUpdated(token, minBet, maxBet);
    }

    function betLimits(address token) external view returns (uint256 minBet, uint256 maxBet) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        return (s.minBet[token], s.maxBet[token]);
    }

    // Applies to bets placed afterwards; existing bets keep the payout they were placed with.
    // Bounded by fair odds, so no pick can be set to lose the house money on average. A value set
    // above that before v1.4.1 stays after an upgrade until it is set again.
    function setMultiplierBps(Pick pick, uint32 multiplierBps_) external onlyOwner {
        if (pick == Pick.None) revert InvalidPick();
        if (multiplierBps_ <= BPS || multiplierBps_ > _fairBps(pick)) revert InvalidMultiplier();
        LuckyNumberStorageV2Lib.get().multiplierBps[uint8(pick)] = multiplierBps_;
        emit MultiplierUpdated(pick, multiplierBps_);
    }

    function multiplierBps(Pick pick) external view returns (uint32) {
        return LuckyNumberStorageV2Lib.get().multiplierBps[uint8(pick)];
    }

    function fairMultiplierBps(Pick pick) external pure returns (uint32) {
        return uint32(_fairBps(pick));
    }

    function getMultipliers() external view returns (uint32[PICK_COUNT] memory) {
        return LuckyNumberStorageV2Lib.get().multiplierBps;
    }

    // Applies to rounds opened afterwards; only moves the displayed revealDeadline.
    function setRevealWindow(uint64 revealWindow_) external onlyOwner {
        if (revealWindow_ == 0 || revealWindow_ > MAX_REVEAL_WINDOW) revert InvalidRevealWindow();
        LuckyNumberStorageV2Lib.get().revealWindow = revealWindow_;
        emit RevealWindowUpdated(revealWindow_);
    }

    function revealWindow() external view returns (uint64) {
        return LuckyNumberStorageV2Lib.get().revealWindow;
    }

    // Applies to rounds opened afterwards. 0 lets betting run right up to revealTime,
    // which is still safe: a bet needs ts < betDeadline and the lock ts >= betDeadline.
    function setBetCutoff(uint64 betCutoff_) external onlyOwner {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        // Betting must stay open for at least a second of every round.
        if (betCutoff_ > MAX_BET_CUTOFF || betCutoff_ >= _roundDuration(s)) revert InvalidBetCutoff();
        s.betCutoff = betCutoff_;
        emit BetCutoffUpdated(betCutoff_);
    }

    function betCutoff() external view returns (uint64) {
        return LuckyNumberStorageV2Lib.get().betCutoff;
    }

    // Applies from the next round: a running round keeps its revealTime.
    function setRoundDuration(uint64 roundDuration_) external onlyOwner {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        if (roundDuration_ <= s.betCutoff || roundDuration_ > MAX_ROUND_DURATION) revert InvalidDuration();
        s.roundDuration = roundDuration_;
        emit RoundDurationUpdated(roundDuration_);
    }

    function roundDuration() external view returns (uint64) {
        return _roundDuration(LuckyNumberStorageV2Lib.get());
    }

    function pause() external onlyOwner {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }

    function isPaused() external view returns (bool) {
        return LuckyNumberStorageV2Lib.get().paused;
    }
}
