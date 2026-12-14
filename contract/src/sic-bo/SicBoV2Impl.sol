// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {BetKind, RoundStatus, BetOutcome, Round, Bet, TokenTotals, BET_TYPES} from "./SicBoStorage.sol";
import {SicBoStorageV2, SicBoStorageV2Lib} from "./SicBoStorageV2.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion, GameIds} from "../IGameVersion.sol";
import {ISicBoV1} from "./ISicBoV1.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";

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
contract SicBoV2Impl is ISicBoV1, IGameVersion, PlayerAccessV2, TokenListV2 {
    using SafeERC20 for IERC20;

    // This impl's release (SPEC §5.3). Bump it with every change and add the release to
    // admin-ui/tools/releases.json; tools/build-bytecode.sh refuses a mismatch.
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 2;
    uint16 internal constant VERSION_PATCH = 0;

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
    uint256 private constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;

    // Bet type codes (see ISicBoV1): BetKind value for Big..AllDistinct, number + 6 for Sum.
    uint256 private constant C_BIG = 1;
    uint256 private constant C_SMALL = 2;
    uint256 private constant C_ODD = 3;
    uint256 private constant C_EVEN = 4;
    uint256 private constant C_PAIR = 5;
    uint256 private constant C_TRIPLE = 6;
    uint256 private constant C_STRAIGHT = 7;
    uint256 private constant C_DISTINCT = 8;
    uint256 private constant SUM_CODE_OFFSET = 6;

    // Roll patterns. Every bet type wins or loses on (total, pattern) alone.
    uint256 private constant P_TRIPLE = 0;
    uint256 private constant P_PAIR = 1;
    uint256 private constant P_DISTINCT = 2; // three different faces, not a straight
    uint256 private constant P_STRAIGHT = 3;
    // Totals each pattern can roll (bit n = total n): 6 + 14 + 8 + 4 = 32 pairs.
    uint256 private constant TRIPLE_SUMS = (1 << 3) | (1 << 6) | (1 << 9) | (1 << 12) | (1 << 15) | (1 << 18);
    uint256 private constant PAIR_SUMS = ((1 << 18) - 1) & ~((1 << 4) - 1); // 4..17
    uint256 private constant DISTINCT_SUMS = ((1 << 15) - 1) & ~((1 << 7) - 1); // 7..14
    uint256 private constant STRAIGHT_SUMS = (1 << 6) | (1 << 9) | (1 << 12) | (1 << 15);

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

    function _access() internal view override returns (PlayerAccess storage) {
        return SicBoStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return SicBoStorageV2Lib.get().tokenList;
    }

    function _checkOwner() internal view override onlyOwner {}

    function _getProxyStorage() internal pure returns (GameProxyStorage storage s) {
        bytes32 slot = GAME_PROXY_STORAGE_SLOT;
        assembly {
            s.slot := slot
        }
    }

    // ========== Initialization ==========

    // Caller is unrestricted: admin is always the router's proxy owner. A factory must still
    // deploy and initialize in one transaction (SPEC §5.2).
    function initialize() external {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
        s.revealWindow = DEFAULT_REVEAL_WINDOW;
        s.betCutoff = DEFAULT_BET_CUTOFF;
        s.roundDuration = DEFAULT_ROUND_DURATION;
        s.openHead = 1;
        // Big / small / odd / even pay 2x (house edge 2.78%); every other bet type pays
        // fair odds x 0.96 rounded to 0.01x (house edge about 4%).
        _initMultiplier(s, BetKind.Big, 0, 20_000);
        _initMultiplier(s, BetKind.Small, 0, 20_000);
        _initMultiplier(s, BetKind.Odd, 0, 20_000);
        _initMultiplier(s, BetKind.Even, 0, 20_000);
        _initMultiplier(s, BetKind.AnyPair, 0, 23_000);
        _initMultiplier(s, BetKind.AnyTriple, 0, 345_600);
        _initMultiplier(s, BetKind.Straight, 0, 86_400);
        _initMultiplier(s, BetKind.AllDistinct, 0, 17_300);
        // Totals 3..10; 18..11 mirror them.
        uint32[8] memory sums = [uint32(2_073_600), 691_200, 345_600, 207_400, 138_300, 98_800, 83_000, 76_800];
        for (uint8 i = 0; i < 8; i++) {
            _initMultiplier(s, BetKind.Sum, 3 + i, sums[i]);
            _initMultiplier(s, BetKind.Sum, 18 - i, sums[i]);
        }
        emit RevealWindowUpdated(DEFAULT_REVEAL_WINDOW);
        emit BetCutoffUpdated(DEFAULT_BET_CUTOFF);
        emit RoundDurationUpdated(DEFAULT_ROUND_DURATION);
    }

    function _initMultiplier(SicBoStorageV2 storage s, BetKind kind, uint8 number, uint32 bps) private {
        s.multiplierBps[_code(kind, number)] = bps;
        emit MultiplierUpdated(kind, number, bps);
    }

    // ========== Operator ==========

    // Kept for the ABI; left non-pure and with V1's parameter names so the ABI entry is unchanged.
    function openRound(bytes32 seedHash) external returns (uint256 id) {
        revert OperatorRoundsDisabled();
    }

    // ========== Game ==========

    // Several bets on one round in one token, paid with one transfer (or msg.value equal
    // to their sum). The liquidity check covers the batch as a whole, so a batch that
    // hedges itself needs only the house money of its net worst case.
    // roundId is the round taking bets, or nextRoundId + 1 (getCurrentRound's virtual
    // round) when none is: that opens it. Older rounds are advanced first, so a reveal
    // that releases house money can make room for this batch.
    function placeBets(uint256 roundId, address token, BetSpec[] calldata bets)
        external
        payable
        whenAcceptingBets
        nonReentrant
        returns (uint256[] memory betIds)
    {
        _checkAccess(msg.sender);
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        _advanceOldest(s);
        Round storage r = s.rounds[roundId];
        if (r.status == RoundStatus.None) {
            if (roundId != s.nextRoundId + 1 || _acceptingRound(s) != 0) revert RoundNotFound();
            _openRound(s, roundId, r);
        }
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (block.timestamp >= r.betDeadline) revert BettingClosed();
        if (bets.length == 0) revert NoBets();
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);

        TokenTotals storage t = r.totals[token];
        if (t.unclaimed == 0) r.tokens.push(token);
        uint256 total;
        betIds = new uint256[](bets.length);
        for (uint256 i = 0; i < bets.length; i++) {
            betIds[i] = _addBet(s, r, t, roundId, token, bets[i]);
            total += bets[i].amount;
        }
        t.amount += total;
        t.unclaimed += bets.length;

        _pullStake(token, msg.sender, total);
        // Reverts the whole transaction, round opening included, if the house cannot back it.
        _reserve(t, token, total);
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

        uint256 payout = amount * s.multiplierBps[code] / BPS;
        t.payoutByType[code] += payout;
        r.betsByType[code]++;

        betId = ++s.nextBetId;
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

    // Anyone may lock once betting has closed, with no deadline: until it is locked the
    // result does not exist, so a late lock reveals nothing. The hash of this block is the
    // round's entropy, which the dice come from.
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
        mapping(uint256 => Round) storage rounds = SicBoStorageV2Lib.get().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_advance(ids[i], rounds[ids[i]])) expired++;
        }
    }

    // Advances each bet's round first, then pays the winners among betIds, always to the
    // bet's player, so anyone may claim on a player's behalf. Lost, unknown, already
    // claimed and not-yet-final bets are skipped (a round locked here needs another block
    // before it can be revealed, so claim again then).
    function claim(uint256[] calldata betIds) external nonReentrant returns (uint256 claimed) {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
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
            _payout(betIds[i], b.token, b.player, paid);
            claimed++;
        }
    }

    function withdraw(address token) external nonReentrant {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        uint256 amount = s.pendingWithdrawals[token][msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        s.pendingWithdrawals[token][msg.sender] = 0;
        s.pendingTotal[token] -= amount;
        _send(token, msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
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

    // ========== Views ==========

    function computeSeedHash(bytes32 seed) external pure returns (bytes32) {
        return _computeSeedHash(seed);
    }

    // V2 rounds: computeDice(0, entropy).
    function computeDice(bytes32 seed, bytes32 entropy) external pure returns (uint8[3] memory) {
        return _computeDice(seed, entropy);
    }

    function wins(BetKind kind, uint8 number, uint8[3] calldata dice) external pure returns (bool) {
        for (uint256 i = 0; i < 3; i++) {
            if (dice[i] < 1 || dice[i] > 6) revert InvalidDice();
        }
        return _wins(_code(kind, number), dice);
    }

    function getRound(uint256 id) external view returns (RoundView memory) {
        return _roundView(id, _getRound(id));
    }

    // The round taking bets if any (returned even while paused, as in V1). Otherwise,
    // unless paused, the virtual round the next bet would open: id = nextRoundId + 1, times
    // as if opened now (they slide until that bet), not stored, so getRound(id) reverts.
    // Paused: the latest round, bettingOpen = false.
    function getCurrentRound() external view returns (RoundView memory round, bool bettingOpen) {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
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
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        uint256 total = s.revealedRounds.length;
        if (count > total) count = total;
        rounds = new RoundView[](count);
        for (uint256 i = 0; i < count; i++) {
            uint256 id = s.revealedRounds[total - 1 - i];
            rounds[i] = _roundView(id, s.rounds[id]);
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

    function getRoundBetIds(uint256 id) external view returns (uint256[] memory) {
        return _getRound(id).betIds;
    }

    function getBet(uint256 betId) external view returns (BetView memory) {
        Bet storage b = SicBoStorageV2Lib.get().bets[betId];
        if (b.player == address(0)) revert BetNotFound();
        return _betView(betId, b);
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

    function getPlayerBetIds(address player, uint256 offset, uint256 limit)
        public
        view
        returns (uint256[] memory betIds)
    {
        uint256[] storage all = SicBoStorageV2Lib.get().playerBets[player];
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
        return SicBoStorageV2Lib.get().playerBets[player].length;
    }

    function getPlayerBets(address player, uint256 offset, uint256 limit)
        external
        view
        returns (BetView[] memory bets)
    {
        uint256[] memory ids = getPlayerBetIds(player, offset, limit);
        mapping(uint256 => Bet) storage all = SicBoStorageV2Lib.get().bets;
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

    function roundCount() external view returns (uint256) {
        return SicBoStorageV2Lib.get().nextRoundId;
    }

    function betCount() external view returns (uint256) {
        return SicBoStorageV2Lib.get().nextBetId;
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return _availableLiquidity(token);
    }

    // Largest single bet of (kind, number) the house can back now (also capped by maxBet);
    // 0 once the round no longer takes bets, except getCurrentRound's virtual round (no
    // totals yet), where it is what the first bet may stake: 0 = this token cannot open it.
    // With A the largest current payout over the rolls this type wins on and m its
    // multiplier, a bet x raises the worst case to at most max(reserved, A + floor(m x))
    // while bringing x into the balance, so it fits as long as
    // floor((m - 1) x) <= available + reserved - A.
    function maxBetAmount(uint256 roundId, BetKind kind, uint8 number, address token)
        external
        view
        returns (uint256 amount)
    {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        uint256 code = _code(kind, number);
        Round storage r = s.rounds[roundId];
        if (r.status == RoundStatus.None) {
            if (roundId != s.nextRoundId + 1 || _acceptingRound(s) != 0) return 0;
        } else if (r.status != RoundStatus.Open || block.timestamp >= r.betDeadline) {
            return 0;
        }
        TokenTotals storage t = r.totals[token];
        uint256 a = _maxPayout(t.payoutByType, code);
        // reserved >= a while the round is Open.
        uint256 room = _availableLiquidity(token) + t.reserved - a;
        amount = ((room + 1) * BPS - 1) / (s.multiplierBps[code] - BPS);
        uint256 cap = s.maxBet[token];
        if (cap != 0 && amount > cap) amount = cap;
    }

    function reservedLiquidity(address token) external view returns (uint256) {
        return SicBoStorageV2Lib.get().reserved[token];
    }

    function pendingWithdrawalTotal(address token) external view returns (uint256) {
        return SicBoStorageV2Lib.get().pendingTotal[token];
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return SicBoStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    // ========== Admin ==========

    // Kept for the ABI; operators have no role in V2.
    function setOperator(address operator, bool enabled) external onlyOwner {
        SicBoStorageV2Lib.get().operators[operator] = enabled;
        emit OperatorUpdated(operator, enabled);
    }

    function isOperator(address account) external view returns (bool) {
        return SicBoStorageV2Lib.get().operators[account];
    }

    // token = NATIVE (address(0)) allows betting the native coin.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        SicBoStorageV2Lib.get().allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return SicBoStorageV2Lib.get().allowedTokens[token];
    }

    // Limits apply to each bet, not to a batch. maxBet = 0 means no upper limit; keeps one
    // bet from taking the whole free liquidity.
    function setBetLimits(address token, uint256 minBet, uint256 maxBet) external onlyOwner {
        if (maxBet != 0 && minBet > maxBet) revert InvalidBetLimits();
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        s.minBet[token] = minBet;
        s.maxBet[token] = maxBet;
        emit BetLimitsUpdated(token, minBet, maxBet);
    }

    function betLimits(address token) external view returns (uint256 minBet, uint256 maxBet) {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        return (s.minBet[token], s.maxBet[token]);
    }

    // Applies to bets placed afterwards; existing bets keep the payout they were placed with.
    // Bounded by fair odds, so no bet type can be set to lose the house money on average.
    function setMultiplierBps(BetKind kind, uint8 number, uint32 multiplierBps_) external onlyOwner {
        uint256 code = _code(kind, number);
        if (multiplierBps_ <= BPS || multiplierBps_ > _fairBps(code)) revert InvalidMultiplier();
        SicBoStorageV2Lib.get().multiplierBps[code] = multiplierBps_;
        emit MultiplierUpdated(kind, number, multiplierBps_);
    }

    function multiplierBps(BetKind kind, uint8 number) external view returns (uint32) {
        return SicBoStorageV2Lib.get().multiplierBps[_code(kind, number)];
    }

    function getMultipliers() external view returns (uint32[25] memory) {
        return SicBoStorageV2Lib.get().multiplierBps;
    }

    function fairMultiplierBps(BetKind kind, uint8 number) external pure returns (uint32) {
        return uint32(_fairBps(_code(kind, number)));
    }

    function _fairBps(uint256 code) internal pure returns (uint256) {
        return 216 * uint256(BPS) / _winningRolls(code);
    }

    // Applies to rounds opened afterwards; only moves the displayed revealDeadline.
    function setRevealWindow(uint64 revealWindow_) external onlyOwner {
        if (revealWindow_ == 0 || revealWindow_ > MAX_REVEAL_WINDOW) revert InvalidRevealWindow();
        SicBoStorageV2Lib.get().revealWindow = revealWindow_;
        emit RevealWindowUpdated(revealWindow_);
    }

    function revealWindow() external view returns (uint64) {
        return SicBoStorageV2Lib.get().revealWindow;
    }

    // Applies to rounds opened afterwards. 0 lets betting run right up to revealTime,
    // which is still safe: a bet needs ts < betDeadline and the lock ts >= betDeadline.
    function setBetCutoff(uint64 betCutoff_) external onlyOwner {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        // Betting must stay open for at least a second of every round.
        if (betCutoff_ > MAX_BET_CUTOFF || betCutoff_ >= _roundDuration(s)) revert InvalidBetCutoff();
        s.betCutoff = betCutoff_;
        emit BetCutoffUpdated(betCutoff_);
    }

    function betCutoff() external view returns (uint64) {
        return SicBoStorageV2Lib.get().betCutoff;
    }

    // Applies from the next round: a running round keeps its revealTime.
    function setRoundDuration(uint64 roundDuration_) external onlyOwner {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        if (roundDuration_ <= s.betCutoff || roundDuration_ > MAX_ROUND_DURATION) revert InvalidDuration();
        s.roundDuration = roundDuration_;
        emit RoundDurationUpdated(roundDuration_);
    }

    function roundDuration() external view returns (uint64) {
        return _roundDuration(SicBoStorageV2Lib.get());
    }

    // 0 (never set) means DEFAULT_ROUND_DURATION.
    function _roundDuration(SicBoStorageV2 storage s) internal view returns (uint64) {
        uint64 d = s.roundDuration;
        return d == 0 ? DEFAULT_ROUND_DURATION : d;
    }

    function pause() external onlyOwner {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        SicBoStorageV2 storage s = SicBoStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }

    function isPaused() external view returns (bool) {
        return SicBoStorageV2Lib.get().paused;
    }

    // version - which game this impl is and its release; GameRouterV2 only upgrades
    // between impls of the same game.
    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GameIds.SIC_BO, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }
}
