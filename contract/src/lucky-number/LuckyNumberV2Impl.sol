// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Pick, Color, RoundStatus, BetOutcome, Round, Bet, TokenTotals, PICK_COUNT} from "./LuckyNumberStorage.sol";
import {LuckyNumberStorageV2, LuckyNumberStorageV2Lib} from "./LuckyNumberStorageV2.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion, GameIds} from "../IGameVersion.sol";
import {ILuckyNumberV1} from "./ILuckyNumberV1.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";

// Lucky number (0..9) against the house without an operator (see contract/src/SPEC.md §3).
// Same ABI as LuckyNumberV1Impl (plus additions); see Pick (LuckyNumberStorage) for what
// each bet wins on. What differs from V1:
//   - No seed: the result is _computeResult(0, hash of lockBlock). Whoever produces
//     lockBlock can steer it (SPEC D1).
//   - No openRound: the first bet on nextRoundId + 1, while no round takes bets, opens the
//     round in the same transaction. A bet the house cannot back reverts, so every round
//     has at least one bet.
//   - lock has no deadline; reveal ignores its seed argument. When the lock block's hash
//     is no longer readable the round is forfeited: Revealed with entropy 0, every bet
//     Lost, its whole reservation back to the house (SPEC D2). Rounds are never Cancelled
//     and bets never Refunded; revealDeadline is display only.
//   - Rounds advance lazily: placeBet advances the oldest open rounds, claim advances the
//     rounds of its bets, and expireRound(s) means "advance" (SPEC §3.5).
contract LuckyNumberV2Impl is ILuckyNumberV1, IGameVersion, PlayerAccessV2, TokenListV2 {
    using SafeERC20 for IERC20;

    // This impl's release (SPEC §5.3). Bump it with every change and add the release to
    // admin-ui/tools/releases.json; tools/build-bytecode.sh refuses a mismatch.
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 2;
    uint16 internal constant VERSION_PATCH = 0;

    uint32 public constant BPS = 10_000;
    // Default win multipliers (total returned, stake included).
    uint32 public constant DEFAULT_NUMBER_MULTIPLIER_BPS = 90_000; // 9x
    uint32 public constant DEFAULT_VIOLET_MULTIPLIER_BPS = 40_000; // 4x
    uint32 public constant DEFAULT_EVEN_MONEY_MULTIPLIER_BPS = 20_000; // 2x: red, green, big, small, odd, even
    uint32 public constant MAX_MULTIPLIER_BPS = 100_000;
    // revealWindow only sets the displayed revealDeadline in V2; bounds kept from V1.
    uint64 public constant DEFAULT_REVEAL_WINDOW = 5 minutes;
    uint64 public constant MAX_REVEAL_WINDOW = 30 minutes;
    uint64 public constant DEFAULT_BET_CUTOFF = 15 seconds;
    uint64 public constant MAX_BET_CUTOFF = 1 minutes;
    uint64 public constant DEFAULT_ROUND_DURATION = 3 minutes;
    uint64 public constant MAX_ROUND_DURATION = 1 days;
    // Open rounds placeBet advances (lock or reveal) before its bet, oldest first.
    uint256 internal constant ADVANCE_PER_BET = 2;
    // Round ids placeBet looks at per call, final ones skipped included: keeps the lazy
    // advance bounded after many out-of-order reveals (progress is kept for the next bet).
    uint256 internal constant ADVANCE_SCAN = 8;

    // EIP-2935 block hash history (8191 blocks), where blockhash() stops at 256.
    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    // Same domain as V1, so computeResult(0, entropy) verifies a V2 round.
    bytes32 public constant RESULT_DOMAIN = keccak256("game.lucky-number.result");

    // Stake "token" for the chain's native coin.
    address public constant NATIVE = address(0);
    // Gas forwarded with a native payout: enough for a smart-wallet receive(), too little
    // for a recipient to burn the block. A recipient that needs more is paid via withdraw().
    uint256 private constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;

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
    error BetBelowMin(uint256 minBet);
    error BetAboveMax(uint256 maxBet);
    error InvalidBetLimits();
    error InvalidPick();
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
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    // Only gates new bets (and so new rounds): running rounds can always be locked,
    // revealed and claimed.
    modifier whenAcceptingBets() {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        _;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return LuckyNumberStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return LuckyNumberStorageV2Lib.get().tokenList;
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

        uint256 payout = amount * s.multiplierBps[uint8(pick)] / BPS;
        _pullStake(token, msg.sender, amount);

        // Reverts the whole transaction, round opening included, if the house cannot back it.
        _reserve(r, pick, token, amount, payout);

        betId = ++s.nextBetId;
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
        r = LuckyNumberStorageV2Lib.get().rounds[id];
        if (r.status == RoundStatus.None) revert RoundNotFound();
    }

    // The round taking bets, 0 if none. Only the latest can be: a round opens only when no
    // other takes bets, and an older one never takes bets again.
    function _acceptingRound(LuckyNumberStorageV2 storage s) internal view returns (uint256 id) {
        id = s.nextRoundId;
        Round storage r = s.rounds[id];
        if (r.status != RoundStatus.Open || block.timestamp >= r.betDeadline) return 0;
    }

    // The times of a round opened now; also what getCurrentRound shows for the virtual round.
    function _schedule(LuckyNumberStorageV2 storage s)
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

    function _openRound(LuckyNumberStorageV2 storage s, uint256 id, Round storage r) internal {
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
    function _advanceOldest(LuckyNumberStorageV2 storage s) internal {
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
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
        bytes32 entropy = _blockHash(r.lockBlock);
        r.status = RoundStatus.Revealed;
        s.revealedRounds.push(id);
        if (entropy == 0) {
            // entropy and result stay 0 (0 is also a real number: only entropy tells), owedBets
            // 0: every bet Lost.
            for (uint256 i = 0; i < r.tokens.length; i++) {
                TokenTotals storage t = r.totals[r.tokens[i]];
                s.reserved[r.tokens[i]] -= t.reserved;
                t.reserved = 0;
            }
            emit RoundForfeited(id);
            return;
        }
        uint8 result = _computeResult(0, entropy);
        r.entropy = entropy;
        r.result = result;
        uint256 winners;
        for (uint256 p = 1; p < PICK_COUNT; p++) {
            if (_wins(Pick(p), result)) winners += r.betsByPick[p];
        }
        r.owedBets = winners;
        for (uint256 i = 0; i < r.tokens.length; i++) {
            address token = r.tokens[i];
            TokenTotals storage t = r.totals[token];
            uint256 owed = _payoutOn(t, result);
            s.reserved[token] -= t.reserved - owed;
            t.reserved = owed;
        }
        emit RoundRevealed(id, bytes32(0), entropy, result, _colorOf(result));
    }

    // ========== Internals ==========

    // Adds a bet to the round's totals and reserves its worst case. Only the increase is
    // new liability: nothing while every number the pick wins on stays below the heaviest
    // one. The stake is already in the balance, so the house backs extra - amount out of
    // its free liquidity (what availableLiquidity reported before this bet).
    function _reserve(Round storage r, Pick pick, address token, uint256 amount, uint256 payout) internal {
        TokenTotals storage t = r.totals[token];
        if (t.amount == 0) r.tokens.push(token);
        t.amount += amount;
        t.payoutByPick[uint8(pick)] += payout;
        t.unclaimed++;
        uint256 worst = _worstCase(t);
        uint256 extra = worst - t.reserved;
        uint256 available = _availableLiquidity(token);
        if (available < extra) {
            revert InsufficientLiquidity(available > amount ? available - amount : 0, extra - amount);
        }
        t.reserved = worst;
        LuckyNumberStorageV2Lib.get().reserved[token] += extra;
    }

    // Only one number is drawn: the round can never owe more than this in the token.
    // amount is kept from V1 (it covered Cancelled refunds), so reservations match V1's.
    function _worstCase(TokenTotals storage t) internal view returns (uint256 worst) {
        worst = t.amount;
        uint256[10] memory byNumber = _payoutsByNumber(t);
        for (uint256 n = 0; n < 10; n++) {
            if (byNumber[n] > worst) worst = byNumber[n];
        }
    }

    // What the round's bets in this token pay for each drawn number.
    function _payoutsByNumber(TokenTotals storage t) internal view returns (uint256[10] memory byNumber) {
        for (uint256 p = 1; p < PICK_COUNT; p++) {
            uint256 v = t.payoutByPick[p];
            if (v == 0) continue;
            uint256 mask = _winMask(Pick(p));
            for (uint256 n = 0; n < 10; n++) {
                if ((mask >> n) & 1 == 1) byNumber[n] += v;
            }
        }
    }

    // What the round's bets in this token pay when number is drawn.
    function _payoutOn(TokenTotals storage t, uint8 number) internal view returns (uint256 owed) {
        for (uint256 p = 1; p < PICK_COUNT; p++) {
            if (_wins(Pick(p), number)) owed += t.payoutByPick[p];
        }
    }

    // Bit n set = the pick wins when n is drawn.
    function _winMask(Pick pick) internal pure returns (uint256) {
        if (pick == Pick.None) return 0;
        if (pick <= Pick.Num9) return uint256(1) << (uint8(pick) - uint8(Pick.Num0));
        if (pick == Pick.Red || pick == Pick.Even) return 0x155; // 0 2 4 6 8
        if (pick == Pick.Green || pick == Pick.Odd) return 0x2AA; // 1 3 5 7 9
        if (pick == Pick.Violet) return 0x021; // 0 5
        if (pick == Pick.Big) return 0x3E0; // 5..9
        return 0x01F; // Small: 0..4
    }

    function _wins(Pick pick, uint8 number) internal pure returns (bool) {
        return (_winMask(pick) >> number) & 1 == 1;
    }

    function _colorOf(uint8 number) internal pure returns (Color) {
        if (number == 0) return Color.RedViolet;
        if (number == 5) return Color.GreenViolet;
        return number % 2 == 0 ? Color.Red : Color.Green;
    }

    // What claim() would pay this bet now (0 unless Won and unclaimed).
    function _owed(Round storage r, Bet storage b) internal view returns (BetOutcome outcome, uint256 paid) {
        outcome = _outcome(r, b);
        if (outcome == BetOutcome.Won && !b.claimed) paid = b.payout;
    }

    // A forfeited round (Revealed, entropy 0) is checked before the result: its result
    // field is 0, which Num0, Red, Even, Violet and Small would otherwise win on.
    function _outcome(Round storage r, Bet storage b) internal view returns (BetOutcome) {
        if (r.status != RoundStatus.Revealed) return BetOutcome.Pending;
        if (r.entropy == 0) return BetOutcome.Lost;
        return _wins(b.pick, r.result) ? BetOutcome.Won : BetOutcome.Lost;
    }

    function _balance(address token) internal view returns (uint256) {
        return token == NATIVE ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _availableLiquidity(address token) internal view returns (uint256) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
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
            LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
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

    // The modulo bias of 2^256 % 10 is negligible.
    function _computeResult(bytes32 seed, bytes32 entropy) internal pure returns (uint8) {
        return uint8(uint256(keccak256(abi.encodePacked(RESULT_DOMAIN, seed, entropy))) % 10);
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
        v.result = r.result;
        // A forfeited round drew nothing: no colour (its result 0 is not a draw).
        if (r.status == RoundStatus.Revealed && r.entropy != 0) v.color = _colorOf(r.result);
        v.betCount = r.betIds.length;
        v.betsByPick = r.betsByPick;
        v.owedBets = r.owedBets;
    }

    function getRoundBetIds(uint256 id) external view returns (uint256[] memory) {
        return _getRound(id).betIds;
    }

    function getBet(uint256 betId) external view returns (BetView memory) {
        Bet storage b = LuckyNumberStorageV2Lib.get().bets[betId];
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
        v.pick = b.pick;
        v.claimed = b.claimed;
        (v.outcome, v.claimAmount) = _owed(LuckyNumberStorageV2Lib.get().rounds[b.roundId], b);
        v.claimable = v.claimAmount != 0;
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

    function _openRounds(bool onlyAdvanceable) internal view returns (uint256[] memory ids) {
        LuckyNumberStorageV2 storage s = LuckyNumberStorageV2Lib.get();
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
        amount = room * BPS / (s.multiplierBps[uint8(pick)] - BPS);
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
    function setMultiplierBps(Pick pick, uint32 multiplierBps_) external onlyOwner {
        if (pick == Pick.None) revert InvalidPick();
        if (multiplierBps_ <= BPS || multiplierBps_ > MAX_MULTIPLIER_BPS) revert InvalidMultiplier();
        LuckyNumberStorageV2Lib.get().multiplierBps[uint8(pick)] = multiplierBps_;
        emit MultiplierUpdated(pick, multiplierBps_);
    }

    function multiplierBps(Pick pick) external view returns (uint32) {
        return LuckyNumberStorageV2Lib.get().multiplierBps[uint8(pick)];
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

    // 0 (never set) means DEFAULT_ROUND_DURATION.
    function _roundDuration(LuckyNumberStorageV2 storage s) internal view returns (uint64) {
        uint64 d = s.roundDuration;
        return d == 0 ? DEFAULT_ROUND_DURATION : d;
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

    // version - which game this impl is and its release; GameRouterV2 only upgrades
    // between impls of the same game.
    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GameIds.LUCKY_NUMBER, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }
}
