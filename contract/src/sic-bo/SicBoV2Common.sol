// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {BetKind, RoundStatus, BetOutcome, Round, Bet, TokenTotals, BET_TYPES} from "./SicBoStorage.sol";
import {SicBoStorageV2, SicBoStorageV2Lib} from "./SicBoStorageV2.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {ISicBoV1Types} from "./ISicBoV1.sol";
import {HouseRakeLib} from "../HouseRakeV2.sol";

// Sic bo against the house without an operator (see contract/src/SPEC.md §3).
// Same ABI as SicBoV1Impl (plus additions); see ISicBoV1 for the dice derivation and the
// bet types. What differs from V1:
//   - No seed: the dice are _computeDice(0, hash of lockBlock). Whoever produces
//     lockBlock can steer it (SPEC D1).
//   - No openRound: the first placeBets on nextRoundId + 1, while no round takes bets, opens the
//     round in the same transaction. A bet the house cannot back reverts, so every round
//     has at least one bet.
//   - lock has no deadline; reveal ignores its seed argument. When the lock block's hash
//     is no longer readable the round is forfeited: Revealed with entropy 0, every bet
//     Lost, its whole reservation back to the house (SPEC D2). Rounds are never Cancelled
//     and bets never Refunded; revealDeadline is display only.
//   - Rounds advance lazily: placeBets advances the oldest open rounds, claim advances the
//     rounds of its bets, and expireRound(s) means "advance" (SPEC §3.5).
abstract contract SicBoV2Common is ISicBoV1Types {
    using SafeERC20 for IERC20;

    uint32 public constant BPS = 10_000;
    // revealWindow only sets the displayed revealDeadline in V2; bounds kept from V1.
    uint64 public constant DEFAULT_REVEAL_WINDOW = 5 minutes;
    uint64 public constant MAX_REVEAL_WINDOW = 30 minutes;
    uint64 public constant DEFAULT_BET_CUTOFF = 15 seconds;
    uint64 public constant MAX_BET_CUTOFF = 1 minutes;
    uint64 public constant DEFAULT_ROUND_DURATION = 5 minutes;
    uint64 public constant MAX_ROUND_DURATION = 1 days;
    // Open rounds placeBets advances (lock or reveal) before its bet, oldest first.
    uint256 internal constant ADVANCE_PER_BET = 2;
    // Round ids placeBets looks at per call, final ones skipped included: keeps the lazy
    // advance bounded after many out-of-order reveals (progress is kept for the next bet).
    uint256 internal constant ADVANCE_SCAN = 8;

    // EIP-2935 block hash history (8191 blocks), where blockhash() stops at 256.
    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    // Same domain as V1, so computeDice(0, entropy) verifies a V2 round.
    bytes32 public constant RESULT_DOMAIN = keccak256("game.sic-bo.result");

    // Stake "token" for the chain's native coin.
    address public constant NATIVE = address(0);
    // Gas forwarded with a native payout: enough for a smart-wallet receive(), too little
    // for a recipient to burn the block. A recipient that needs more is paid via withdraw().
    uint256 internal constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 internal constant NOT_ENTERED = 1;
    uint256 internal constant ENTERED = 2;

    // Bet type codes (see ISicBoV1): BetKind value for Big..AllDistinct, number + 6 for Sum.
    uint256 internal constant C_BIG = 1;
    uint256 internal constant C_SMALL = 2;
    uint256 internal constant C_ODD = 3;
    uint256 internal constant C_EVEN = 4;
    uint256 internal constant C_PAIR = 5;
    uint256 internal constant C_TRIPLE = 6;
    uint256 internal constant C_STRAIGHT = 7;
    uint256 internal constant C_DISTINCT = 8;
    uint256 internal constant SUM_CODE_OFFSET = 6;

    // Roll patterns. Every bet type wins or loses on (total, pattern) alone.
    uint256 internal constant P_TRIPLE = 0;
    uint256 internal constant P_PAIR = 1;
    uint256 internal constant P_DISTINCT = 2; // three different faces, not a straight
    uint256 internal constant P_STRAIGHT = 3;
    // Totals each pattern can roll (bit n = total n): 6 + 14 + 8 + 4 = 32 pairs.
    uint256 internal constant TRIPLE_SUMS = (1 << 3) | (1 << 6) | (1 << 9) | (1 << 12) | (1 << 15) | (1 << 18);
    uint256 internal constant PAIR_SUMS = ((1 << 18) - 1) & ~((1 << 4) - 1); // 4..17
    uint256 internal constant DISTINCT_SUMS = ((1 << 15) - 1) & ~((1 << 7) - 1); // 7..14
    uint256 internal constant STRAIGHT_SUMS = (1 << 6) | (1 << 9) | (1 << 12) | (1 << 15);

    // V1 errors, all kept for ABI compatibility (some can no longer occur).
    error NotOwner();
    error NotOperator();
    error AlreadyInitialized();
    error NotInitialized();
    error Reentrancy();
    error GamePaused();
    error GameAlreadyPaused();
    error GameNotPaused();
    error TokenNotAllowed(address token);
    error InvalidAmount();
    error NoBets();
    error BetBelowMin(uint256 minBet);
    error BetAboveMax(uint256 maxBet);
    error InvalidBetLimits();
    error InvalidBet();
    error InvalidDice();
    error InvalidSeedHash();
    error SeedHashAlreadyUsed();
    error InvalidDuration();
    error RoundStillOpen(uint256 id);
    error InvalidRevealWindow();
    error InvalidBetCutoff();
    error InvalidMultiplier();
    error InvalidRecipient();
    error RoundNotFound();
    error RoundNotOpen();
    error BettingClosed();
    error RevealTooEarly();
    error BettingStillOpen();
    error AlreadyLocked();
    error NotLocked();
    error EntropyUnavailable();
    error RevealDeadlinePassed();
    error SeedMismatch();
    error RoundNotExpired();
    error InsufficientLiquidity(uint256 available, uint256 required);
    error NothingToWithdraw();
    error InvalidValue();
    error UnsupportedToken();
    error NativeTransferFailed();
    error BetNotFound();
    // V2: rounds open with their first bet.
    error OperatorRoundsDisabled();

    // V2: the lock block's hash was no longer readable at reveal; every bet lost.
    event RoundForfeited(uint256 indexed id);

    modifier onlyOwner() {
        if (msg.sender != _getProxyStorage().owner) revert NotOwner();
        _;
    }

    // Every flow that moves tokens takes this guard.
    modifier nonReentrant() {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    // Only gates new bets (and so new rounds): running rounds can always be locked,
    // revealed and claimed.
    modifier whenAcceptingBets() {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        _;
    }

    function _getProxyStorage() internal pure returns (GameProxyStorage storage s) {
        bytes32 slot = GAME_PROXY_STORAGE_SLOT;
        assembly {
            s.slot := slot
        }
    }

    function _initMultiplier(SicBoStorageV2 storage s, BetKind kind, uint8 number, uint32 bps) internal {
        s.multiplierBps[_code(kind, number)] = bps;
        emit MultiplierUpdated(kind, number, bps);
    }

    function _addBet(
        SicBoStorageV2 storage s,
        Round storage r,
        TokenTotals storage t,
        uint256 roundId,
        address token,
        BetSpec calldata spec
    ) internal returns (uint256 betId) {
        uint256 code = _code(spec.kind, spec.number);
        uint256 amount = spec.amount;
        if (amount == 0) revert InvalidAmount();
        if (amount < s.minBet[token]) revert BetBelowMin(s.minBet[token]);
        uint256 maxBet = s.maxBet[token];
        if (maxBet != 0 && amount > maxBet) revert BetAboveMax(maxBet);

        betId = ++s.nextBetId;
        // The house rake (SPEC D21) comes off the payout now, so the reservation is the raked one.
        uint256 payout = HouseRakeLib.quote(s.rake, betId, token, amount, s.multiplierBps[code]);
        t.payoutByType[code] += payout;
        r.betsByType[code]++;

        s.bets[betId] = Bet({
            player: msg.sender,
            kind: spec.kind,
            number: spec.number,
            claimed: false,
            token: token,
            roundId: roundId,
            amount: amount,
            payout: payout
        });
        r.betIds.push(betId);
        s.playerBets[msg.sender].push(betId);
        emit BetPlaced(betId, roundId, msg.sender, spec.kind, spec.number, token, amount, payout);
    }

    // ========== Rounds ==========

    function _getRound(uint256 id) internal view returns (Round storage r) {
        r = SicBoStorageV2Lib.get().rounds[id];
        if (r.status == RoundStatus.None) revert RoundNotFound();
    }

    // The round taking bets, 0 if none. Only the latest can be: a round opens only when no
    // other takes bets, and an older one never takes bets again.
    function _acceptingRound(SicBoStorageV2 storage s) internal view returns (uint256 id) {
        id = s.nextRoundId;
        Round storage r = s.rounds[id];
        if (r.status != RoundStatus.Open || block.timestamp >= r.betDeadline) return 0;
    }

    // The times of a round opened now; also what getCurrentRound shows for the virtual round.
    function _schedule(SicBoStorageV2 storage s)
        internal
        view
        returns (uint64 betDeadline, uint64 revealTime, uint64 revealDeadline)
    {
        uint64 cutoff = s.betCutoff;
        uint64 duration = _roundDuration(s);
        // Both setters keep this; checked again so betting always stays open for a second.
        if (duration <= cutoff) revert InvalidDuration();
        revealTime = uint64(block.timestamp) + duration;
        betDeadline = revealTime - cutoff;
        revealDeadline = revealTime + s.revealWindow;
    }

    function _openRound(SicBoStorageV2 storage s, uint256 id, Round storage r) internal {
        (uint64 betDeadline, uint64 revealTime, uint64 revealDeadline) = _schedule(s);
        s.nextRoundId = id;
        r.betDeadline = betDeadline;
        r.revealTime = revealTime;
        r.revealDeadline = revealDeadline;
        r.status = RoundStatus.Open;
        emit RoundOpened(id, bytes32(0), betDeadline, revealTime, revealDeadline);
    }

    // Advances up to ADVANCE_PER_BET Open rounds from the oldest, stopping at the first one
    // with nothing to do: rounds open in id order, so a later one is rarely further along.
    // A round locked here stays oldest (its reveal needs the next block).
    function _advanceOldest(SicBoStorageV2 storage s) internal {
        uint256 head = s.openHead;
        uint256 last = s.nextRoundId;
        uint256 advanced;
        for (uint256 scanned = 0; scanned < ADVANCE_SCAN && head <= last; scanned++) {
            Round storage r = s.rounds[head];
            if (r.status == RoundStatus.Open) {
                if (advanced == ADVANCE_PER_BET || !_advance(head, r)) break;
                advanced++;
                if (r.status == RoundStatus.Open) break;
            }
            head++;
        }
        if (head != s.openHead) s.openHead = head;
    }

    // Whether _advance would do something to this round now.
    function _canAdvance(Round storage r) internal view returns (bool) {
        if (r.status != RoundStatus.Open) return false;
        if (r.lockBlock == 0) return block.timestamp >= r.betDeadline;
        return block.number > r.lockBlock && block.timestamp >= r.revealTime;
    }

    // One lazy step: lock a round whose betting has closed, or reveal (or forfeit) a locked
    // round from revealTime in a later block. False if there was nothing to do.
    function _advance(uint256 id, Round storage r) internal returns (bool) {
        if (!_canAdvance(r)) return false;
        if (r.lockBlock == 0) _lock(id, r);
        else _reveal(id, r);
        return true;
    }

    function _lock(uint256 id, Round storage r) internal {
        r.lockBlock = uint64(block.number);
        emit RoundLocked(id, block.number);
    }

    // Caller checked: Open, locked in an earlier block, revealTime reached. Losing bets are
    // decided here: their reservation goes back to the house, per token from the round
    // totals, so the cost does not grow with the number of bets. A forfeit releases it all.
    function _reveal(uint256 id, Round storage r) internal {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        bytes32 entropy = _blockHash(r.lockBlock);
        r.status = RoundStatus.Revealed;
        s.revealedRounds.push(id);
        if (entropy == 0) {
            // entropy and dice stay 0, owedBets 0: every bet Lost.
            for (uint256 i = 0; i < r.tokens.length; i++) {
                TokenTotals storage t = r.totals[r.tokens[i]];
                s.reserved[r.tokens[i]] -= t.reserved;
                t.reserved = 0;
            }
            emit RoundForfeited(id);
            return;
        }
        uint8[3] memory dice = _computeDice(0, entropy);
        (uint256[5] memory codes, uint256 n) = _winningCodesOf(dice);
        r.entropy = entropy;
        r.dice = dice;
        uint256 owedBets;
        for (uint256 j = 0; j < n; j++) {
            owedBets += r.betsByType[codes[j]];
        }
        r.owedBets = owedBets;
        for (uint256 i = 0; i < r.tokens.length; i++) {
            address token = r.tokens[i];
            TokenTotals storage t = r.totals[token];
            uint256 owed;
            for (uint256 j = 0; j < n; j++) {
                owed += t.payoutByType[codes[j]];
            }
            s.reserved[token] -= t.reserved - owed;
            t.reserved = owed;
        }
        emit RoundRevealed(id, bytes32(0), entropy, dice);
    }

    // ========== Internals ==========

    // Reserves the round's new worst case after a batch was added to its totals. Only the
    // increase is new liability. The batch's stakes are already in the balance, so the
    // house backs extra - total out of its free liquidity (what availableLiquidity
    // reported before the batch).
    function _reserve(TokenTotals storage t, address token, uint256 total) internal {
        uint256 worst = _worstCase(t);
        // Payouts and stakes only grow while the round is Open, so worst >= t.reserved.
        uint256 extra = worst - t.reserved;
        uint256 available = _availableLiquidity(token);
        if (available < extra) {
            revert InsufficientLiquidity(available > total ? available - total : 0, extra > total ? extra - total : 0);
        }
        t.reserved = worst;
        SicBoStorageV2Lib.get().reserved[token] += extra;
    }

    // The most the round can ever owe in this token: the largest payout over every
    // (total, pattern) that can be rolled, or the stakes if those are more (kept from V1,
    // where a Cancelled round refunded them, so reservations match V1's).
    function _worstCase(TokenTotals storage t) internal view returns (uint256 worst) {
        uint256[25] memory p = t.payoutByType;
        worst = _maxPayout(p, 0);
        if (t.amount > worst) worst = t.amount;
    }

    // Largest total payout over the (total, pattern) pairs that can be rolled; with
    // onlyCode != 0, over just those on which that bet type wins.
    function _maxPayout(uint256[25] memory p, uint256 onlyCode) internal pure returns (uint256 best) {
        for (uint256 pattern = 0; pattern < 4; pattern++) {
            uint256 sums = _sumsOf(pattern);
            for (uint256 total = 3; total <= 18; total++) {
                if ((sums >> total) & 1 == 0) continue;
                (uint256[5] memory codes, uint256 n) = _winningCodes(total, pattern);
                uint256 pay;
                bool hit = onlyCode == 0;
                for (uint256 j = 0; j < n; j++) {
                    pay += p[codes[j]];
                    if (codes[j] == onlyCode) hit = true;
                }
                if (hit && pay > best) best = pay;
            }
        }
    }

    function _sumsOf(uint256 pattern) internal pure returns (uint256) {
        if (pattern == P_TRIPLE) return TRIPLE_SUMS;
        if (pattern == P_PAIR) return PAIR_SUMS;
        if (pattern == P_DISTINCT) return DISTINCT_SUMS;
        return STRAIGHT_SUMS;
    }

    // The bet type codes that win on a roll of this total and pattern: the single source
    // of every bet's rules (at most 5 win at once: sum, big/small, odd/even, all distinct
    // and straight).
    function _winningCodes(uint256 total, uint256 pattern) internal pure returns (uint256[5] memory codes, uint256 n) {
        codes[n++] = total + SUM_CODE_OFFSET;
        if (pattern == P_TRIPLE) {
            codes[n++] = C_TRIPLE;
            return (codes, n);
        }
        // Big / small and odd / even lose on a triple.
        codes[n++] = total >= 11 ? C_BIG : C_SMALL;
        codes[n++] = total % 2 == 1 ? C_ODD : C_EVEN;
        if (pattern == P_PAIR) {
            codes[n++] = C_PAIR;
        } else {
            codes[n++] = C_DISTINCT;
            if (pattern == P_STRAIGHT) codes[n++] = C_STRAIGHT;
        }
    }

    function _winningCodesOf(uint8[3] memory dice) internal pure returns (uint256[5] memory codes, uint256 n) {
        (uint256 total, uint256 pattern) = _classify(dice);
        return _winningCodes(total, pattern);
    }

    function _classify(uint8[3] memory d) internal pure returns (uint256 total, uint256 pattern) {
        total = uint256(d[0]) + d[1] + d[2];
        if (d[0] == d[1] && d[1] == d[2]) return (total, P_TRIPLE);
        if (d[0] == d[1] || d[1] == d[2] || d[0] == d[2]) return (total, P_PAIR);
        uint8 lo = d[0] < d[1] ? d[0] : d[1];
        uint8 hi = d[0] < d[1] ? d[1] : d[0];
        if (d[2] < lo) lo = d[2];
        if (d[2] > hi) hi = d[2];
        // Three different faces spanning 2 are consecutive.
        return (total, hi - lo == 2 ? P_STRAIGHT : P_DISTINCT);
    }

    function _wins(uint256 code, uint8[3] memory dice) internal pure returns (bool) {
        (uint256[5] memory codes, uint256 n) = _winningCodesOf(dice);
        for (uint256 j = 0; j < n; j++) {
            if (codes[j] == code) return true;
        }
        return false;
    }

    // Reverts on a kind / number pair that is not a bet type.
    function _code(BetKind kind, uint8 number) internal pure returns (uint256) {
        if (kind == BetKind.Sum) {
            if (number < 3 || number > 18) revert InvalidBet();
            return uint256(number) + SUM_CODE_OFFSET;
        }
        if (kind == BetKind.None || number != 0) revert InvalidBet();
        return uint256(kind);
    }

    // Rolls (out of 216) on which the bet type wins.
    function _winningRolls(uint256 code) internal pure returns (uint256) {
        if (code <= C_EVEN) return 105;
        if (code == C_PAIR) return 90;
        if (code == C_TRIPLE) return 6;
        if (code == C_STRAIGHT) return 24;
        if (code == C_DISTINCT) return 120;
        uint256 total = code - SUM_CODE_OFFSET;
        uint256 k = total <= 10 ? total : 21 - total; // 3..10
        // Compositions of k into three parts 1..6: C(k-1, 2), less 3 * C(k-7, 2) once k > 8.
        uint256 ways = (k - 1) * (k - 2) / 2;
        if (k > 8) ways -= 3 * (k - 7) * (k - 8) / 2;
        return ways;
    }

    // What claim() would pay this bet now (0 unless Won and unclaimed).
    function _owed(Round storage r, Bet storage b) internal view returns (BetOutcome outcome, uint256 paid) {
        outcome = _outcome(r, b);
        if (outcome == BetOutcome.Won && !b.claimed) paid = b.payout;
    }

    // A forfeited round (Revealed, entropy 0) is checked before the dice: they are 0, which
    // would classify as a triple of total 0 (and code 0 + SUM_CODE_OFFSET is AnyTriple).
    function _outcome(Round storage r, Bet storage b) internal view returns (BetOutcome) {
        if (r.status != RoundStatus.Revealed) return BetOutcome.Pending;
        if (r.entropy == 0) return BetOutcome.Lost;
        return _wins(_code(b.kind, b.number), r.dice) ? BetOutcome.Won : BetOutcome.Lost;
    }

    function _balance(address token) internal view returns (uint256) {
        return token == NATIVE ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _availableLiquidity(address token) internal view returns (uint256) {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        uint256 liabilities = s.reserved[token] + s.pendingTotal[token];
        uint256 balance = _balance(token);
        return balance > liabilities ? balance - liabilities : 0;
    }

    // Native stakes must come as exactly msg.value; ERC20 stakes must not carry any value
    // and must arrive in full, so fee-on-transfer tokens cannot under-fund a bet.
    function _pullStake(address token, address from, uint256 amount) internal {
        if (token == NATIVE) {
            if (msg.value != amount) revert InvalidValue();
            return;
        }
        if (msg.value != 0) revert InvalidValue();
        uint256 balanceBefore = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(from, address(this), amount);
        if (IERC20(token).balanceOf(address(this)) - balanceBefore != amount) revert UnsupportedToken();
    }

    function _send(address token, address to, uint256 amount) internal {
        if (token == NATIVE) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert NativeTransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    // A recipient the token refuses (frozen, blacklisted), or a contract that rejects
    // native coin, must not block the rest of a claim batch, so a failed push is parked
    // for withdraw() instead of reverting. Parked amounts stay a covered liability.
    function _payout(uint256 betId, address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        bool ok;
        if (token == NATIVE) {
            (ok,) = to.call{value: amount, gas: NATIVE_PAYOUT_GAS}("");
        } else {
            ok = IERC20(token).trySafeTransfer(to, amount);
        }
        if (ok) {
            emit Payout(betId, to, token, amount);
        } else {
            SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
            s.pendingWithdrawals[token][to] += amount;
            s.pendingTotal[token] += amount;
            emit PayoutDeferred(betId, to, token, amount);
        }
    }

    function _computeSeedHash(bytes32 seed) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(seed));
    }

    // Hash of block n, 0 if unknown: n is the current block (not mined yet) or older than
    // the history. blockhash() covers the last 256 blocks; past that the EIP-2935 history
    // contract covers 8191, on chains that have it (it reverts outside its range).
    // Nothing else bounds a reveal, so one bytecode is right on chains with either window.
    function _blockHash(uint256 n) internal view returns (bytes32 h) {
        h = blockhash(n);
        if (h != 0 || n >= block.number || BLOCK_HASH_HISTORY.code.length == 0) return h;
        (bool ok, bytes memory data) = BLOCK_HASH_HISTORY.staticcall{gas: 10_000}(abi.encode(n));
        if (ok && data.length == 32) h = abi.decode(data, (bytes32));
    }

    // Successive base-6 digits of the hash, not one byte per die: 256 % 6 != 0 would favour
    // faces 1..4 by about 0.4%, while the bias of h % 6 on a 256-bit h is ~2^-254.
    function _computeDice(bytes32 seed, bytes32 entropy) internal pure returns (uint8[3] memory dice) {
        uint256 h = uint256(keccak256(abi.encodePacked(RESULT_DOMAIN, seed, entropy)));
        for (uint256 i = 0; i < 3; i++) {
            dice[i] = uint8(h % 6 + 1);
            h /= 6;
        }
    }

    function _roundView(uint256 id, Round storage r) internal view returns (RoundView memory v) {
        v.id = id;
        v.seedHash = r.seedHash;
        v.seed = r.seed;
        v.betDeadline = r.betDeadline;
        v.revealTime = r.revealTime;
        v.revealDeadline = r.revealDeadline;
        v.lockBlock = r.lockBlock;
        v.entropy = r.entropy;
        v.status = r.status;
        v.dice = r.dice;
        v.betCount = r.betIds.length;
        v.owedBets = r.owedBets;
    }

    function _betView(uint256 betId, Bet storage b) internal view returns (BetView memory v) {
        v.id = betId;
        v.roundId = b.roundId;
        v.player = b.player;
        v.token = b.token;
        v.amount = b.amount;
        v.payout = b.payout;
        v.kind = b.kind;
        v.number = b.number;
        v.claimed = b.claimed;
        (v.outcome, v.claimAmount) = _owed(SicBoStorageV2Lib.get().rounds[b.roundId], b);
        v.claimable = v.claimAmount != 0;
    }

    function _openRounds(bool onlyAdvanceable) internal view returns (uint256[] memory ids) {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        uint256 head = s.openHead;
        uint256 last = s.nextRoundId;
        if (head == 0 || head > last) return ids;
        ids = new uint256[](last - head + 1);
        uint256 n;
        for (uint256 id = head; id <= last; id++) {
            Round storage r = s.rounds[id];
            if (onlyAdvanceable ? _canAdvance(r) : r.status == RoundStatus.Open) ids[n++] = id;
        }
        assembly {
            mstore(ids, n)
        }
    }

    function _fairBps(uint256 code) internal pure returns (uint256) {
        return 216 * uint256(BPS) / _winningRolls(code);
    }

    // 0 (never set) means DEFAULT_ROUND_DURATION.
    function _roundDuration(SicBoStorageV2 storage s) internal view returns (uint64) {
        uint64 d = s.roundDuration;
        return d == 0 ? DEFAULT_ROUND_DURATION : d;
    }
}
