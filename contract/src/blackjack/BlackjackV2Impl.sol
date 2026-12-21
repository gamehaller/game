// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";
import {
    BlackjackStorageV2, BlackjackStorageV2Lib, BjRound, BjStatus, BjPending, BjOutcome
} from "./BlackjackStorageV2.sol";

// Daemon-less blackjack against the house (contract/src/SPEC.md §4A), deployed behind a
// GameRouterV2. Rules of the prototype: S17, blackjack pays 3:2, push returns the
// stake, hit and stand only. Each hand is dealt from its own fresh 52-card deck.
//
// Each player action records pendingBlock; the cards it asks for come from that block's
// hash, which does not exist when the action is sent. From the next block anyone can
// compute them (getTable), and the next action or settle() writes them down:
// - createRound: the player's two cards and the dealer's up card;
// - hit: the player's next card;
// - stand: the dealer's remaining cards (no hole card is dealt before the player is done).
// A hand that reaches 21 or busts is done at once, and the dealer draws from the same hash.
// No free option: once the pending hash expires, or the player sits past the deadline
// with a decision to make, the round settles as a loss of the stake (all a hand can lose).
// Fairness assumes the block producer does not play (it can grind block hashes, SPEC §2.3).
contract BlackjackV2Impl is IGameVersion, PlayerAccessV2, TokenListV2, HouseRakeV2 {
    using SafeERC20 for IERC20;

    // version()'s game id. Kept here rather than in IGameVersion's GameIds so adding this
    // game does not change the source (and metadata hash) of the five released impls.
    bytes32 public constant GAME_ID = keccak256("game.blackjack");

    // This impl's release (SPEC §5.3).
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 3;
    uint16 internal constant VERSION_PATCH = 0;

    // The pending hash is readable for 256 blocks without EIP-2935 (12.8 min on a 3 s
    // chain); a decision window stays inside that. Past it the hash rule still applies.
    uint64 public constant DEFAULT_ACTION_WINDOW = 10 minutes;
    uint64 public constant MAX_ACTION_WINDOW = 10 minutes;

    // Dealer draws to 17 and stands on soft 17.
    uint8 public constant DEALER_STANDS = 17;
    uint8 private constant BLACKJACK = 21;
    uint8 private constant DECK = 52;
    uint8 private constant RANKS = 13;
    // Neither hand can pass 21 cards (every card counts at least 1).
    uint256 private constant HAND_CAPACITY = 24;

    // Expired rounds createRound settles first, and the round ids it looks at.
    uint256 public constant SETTLE_PER_CREATE = 2;
    uint256 private constant SCAN_PER_CREATE = 8;

    bytes32 public constant CARD_DOMAIN = keccak256("game.blackjack.v2.card");

    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    address public constant NATIVE = address(0);
    uint256 private constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;

    // What getTable says about a round right now.
    enum Phase {
        None,
        Drawing, // the pending cards' block is not mined yet
        PlayerTurn, // the player may hit or stand
        Settleable, // the hand is done: settle() pays it
        Expired, // settle() forfeits the stake (hash expired, or the player timed out)
        Settled
    }

    struct TableView {
        Phase phase;
        // What settle() would give (Settleable / Expired) or gave (Settled); None otherwise.
        BjOutcome outcome;
        uint8 playerPoints;
        bool playerSoft;
        uint8 dealerPoints;
        // Pass to hit / stand: keccak256(abi.encode(playerCards, dealerCards)).
        bytes32 seen;
        uint8[] playerCards;
        uint8[] dealerCards;
    }

    struct RoundView {
        address player;
        address token;
        address delegate;
        uint256 amount;
        uint256 houseStake;
        uint256 payout;
        BjStatus status;
        BjPending pending;
        BjOutcome outcome;
        uint64 pendingBlock;
        uint64 deadline;
        uint8[] playerCards;
        uint8[] dealerCards;
    }

    error NotOwner();
    error AlreadyInitialized();
    error NotInitialized();
    error Reentrancy();
    error GamePaused();
    error GameAlreadyPaused();
    error GameNotPaused();
    error TokenNotAllowed(address token);
    error InvalidAmount();
    error StakeBelowMinimum(uint256 minStake);
    error StakeAboveMaximum(uint256 maxStake);
    error MinStakeNotSet(address token);
    error InvalidMinStake();
    error InvalidMaxStake();
    error InvalidActionWindow();
    error InsufficientLiquidity(uint256 available, uint256 required);
    error RoundInProgress(uint256 id);
    error RoundNotFound();
    error RoundNotActive();
    error NotPlayerOrDelegate();
    error CardsNotDealt();
    error CardsExpired();
    error ActionDeadlinePassed();
    error HandOver();
    error StaleAction();
    error NothingToSettle();
    error NothingToWithdraw();
    error InvalidRecipient();
    error InvalidValue();
    error UnsupportedToken();
    error NativeTransferFailed();

    event RoundCreated(
        uint256 indexed id, address indexed player, address indexed token, uint256 amount, address delegate
    );
    // cards: the player's hand size when the action was taken.
    event PlayerHit(uint256 indexed id, uint8 cards);
    event PlayerStood(uint256 indexed id, uint8 cards);
    event RoundSettled(uint256 indexed id, address indexed player, BjOutcome outcome, uint256 payout);
    event Payout(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event PayoutDeferred(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event Withdrawn(address indexed player, address indexed token, uint256 amount);
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event MinStakeUpdated(address indexed token, uint256 minStake);
    event MaxStakeUpdated(address indexed token, uint256 maxStake);
    event ActionWindowUpdated(uint64 actionWindow);
    event Paused(address account);
    event Unpaused(address account);

    modifier onlyOwner() {
        if (msg.sender != _proxy().owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return BlackjackStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return BlackjackStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return BlackjackStorageV2Lib.get().rake;
    }

    function _checkOwner() internal view override(PlayerAccessV2, HouseRakeV2) onlyOwner {}

    function _proxy() internal pure returns (GameProxyStorage storage s) {
        bytes32 slot = GAME_PROXY_STORAGE_SLOT;
        assembly {
            s.slot := slot
        }
    }

    // ========== Initialization ==========

    // Caller is unrestricted: admin is always the router's proxy owner.
    function initialize() external {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
        s.actionWindow = DEFAULT_ACTION_WINDOW;
        emit ActionWindowUpdated(DEFAULT_ACTION_WINDOW);
    }

    // ========== Game ==========

    // Starts a hand: settles the caller's previous round (RoundInProgress if it is still
    // being played) and up to SETTLE_PER_CREATE expired rounds, locks ceil(amount * 1.5)
    // of house money (InsufficientLiquidity if short), takes the stake and asks for the
    // deal. delegate (0 = none) may hit and stand for the player; it never touches money.
    function createRound(address token, uint256 amount, address delegate)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        _checkAccess(msg.sender);
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);
        if (amount == 0) revert InvalidAmount();
        uint256 minStake_ = s.minStakes[token];
        if (amount < minStake_) revert StakeBelowMinimum(minStake_);
        uint256 cap = s.maxStakes[token];
        if (cap != 0 && amount > cap) revert StakeAboveMaximum(cap);

        uint256 prev = s.activeRound[msg.sender];
        if (prev != 0 && !_trySettle(prev, s.rounds[prev])) revert RoundInProgress(prev);
        _settleOldest(s);

        uint256 houseStake = amount + (amount + 1) / 2;
        uint256 available = s.houseBalance[token];
        if (available < houseStake) revert InsufficientLiquidity(available, houseStake);
        s.houseBalance[token] = available - houseStake;

        id = ++s.nextRoundId;
        BjRound storage r = s.rounds[id];
        r.player = msg.sender;
        r.token = token;
        r.delegate = delegate;
        r.amount = amount;
        r.houseStake = houseStake;
        r.status = BjStatus.Active;
        r.pending = BjPending.Deal;
        r.pendingBlock = uint64(block.number);
        r.deadline = uint64(block.timestamp) + s.actionWindow;
        s.activeRound[msg.sender] = id;
        // The house rake (SPEC D21) of the whole round is the rate now.
        HouseRakeLib.lock(s.rake, id, token);

        _pullStake(token, msg.sender, amount);
        emit RoundCreated(id, msg.sender, token, amount, delegate);
    }

    // seen = getTable(id).seen, the cards the player decided on, so an action cannot land
    // on a different table (after a reorg, or sent twice).
    function hit(uint256 id, bytes32 seen) external nonReentrant {
        emit PlayerHit(id, _act(id, seen, BjPending.Hit));
    }

    function stand(uint256 id, bytes32 seen) external nonReentrant {
        emit PlayerStood(id, _act(id, seen, BjPending.Stand));
    }

    // Anyone: pays a finished hand, or forfeits one that can no longer be played.
    function settle(uint256 id) external nonReentrant {
        if (!_trySettle(id, _getRound(id))) revert NothingToSettle();
    }

    // Batch settle; rounds that cannot be settled are skipped.
    function settleRounds(uint256[] calldata ids) external nonReentrant returns (uint256 settled) {
        mapping(uint256 => BjRound) storage rounds = BlackjackStorageV2Lib.get().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_trySettle(ids[i], rounds[ids[i]])) settled++;
        }
    }

    function withdraw(address token) external nonReentrant {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        uint256 amount = s.pendingWithdrawals[token][msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        s.pendingWithdrawals[token][msg.sender] = 0;
        _send(token, msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
    }

    // ========== House liquidity ==========

    function fundHouse(address token, uint256 amount) external payable nonReentrant {
        if (amount == 0) revert InvalidAmount();
        _pullStake(token, msg.sender, amount);
        BlackjackStorageV2Lib.get().houseBalance[token] += amount;
        emit HouseFunded(msg.sender, token, amount);
    }

    function withdrawHouse(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        uint256 available = s.houseBalance[token];
        if (amount > available) revert InsufficientLiquidity(available, amount);
        s.houseBalance[token] = available - amount;
        _send(token, to, amount);
        emit HouseWithdrawn(to, token, amount);
    }

    // ========== Internals ==========

    function _getRound(uint256 id) internal view returns (BjRound storage r) {
        r = BlackjackStorageV2Lib.get().rounds[id];
        if (r.status == BjStatus.None) revert RoundNotFound();
    }

    // Writes down the pending cards, then asks for the next draw. The player must still
    // have a decision to make, inside the deadline, with the pending hash readable.
    function _act(uint256 id, bytes32 seen, BjPending next) internal returns (uint8 cards) {
        BjRound storage r = _getRound(id);
        if (r.status != BjStatus.Active) revert RoundNotActive();
        if (msg.sender != r.player && msg.sender != r.delegate) revert NotPlayerOrDelegate();
        if (r.pending == BjPending.Stand) revert HandOver();
        if (block.number <= r.pendingBlock) revert CardsNotDealt();
        if (block.timestamp > r.deadline) revert ActionDeadlinePassed();
        bytes32 h = _blockHash(r.pendingBlock);
        if (h == bytes32(0)) revert CardsExpired();
        (uint8[] memory p, uint8[] memory d, bool done) = _resolve(id, r, h);
        if (done) revert HandOver();
        if (_seen(p, d) != seen) revert StaleAction();
        cards = uint8(p.length);
        r.playerCards = p;
        r.dealerCards = d;
        r.pending = next;
        r.pendingBlock = uint64(block.number);
        r.deadline = uint64(block.timestamp) + BlackjackStorageV2Lib.get().actionWindow;
    }

    // What settle() would do to round id now. drawn: p and d hold the pending cards
    // (false when the pending hash has expired and the cards are unknowable).
    function _check(uint256 id, BjRound storage r)
        internal
        view
        returns (bool can, BjOutcome outcome, uint8[] memory p, uint8[] memory d, bool drawn)
    {
        if (r.status != BjStatus.Active || block.number <= r.pendingBlock) return (false, outcome, p, d, false);
        bytes32 h = _blockHash(r.pendingBlock);
        if (h == bytes32(0)) return (true, BjOutcome.Forfeit, p, d, false);
        bool done;
        (p, d, done) = _resolve(id, r, h);
        if (done) return (true, _compare(p, d), p, d, true);
        if (block.timestamp > r.deadline) return (true, BjOutcome.Forfeit, p, d, true);
        return (false, outcome, p, d, true);
    }

    function _trySettle(uint256 id, BjRound storage r) internal returns (bool) {
        (bool can, BjOutcome outcome, uint8[] memory p, uint8[] memory d, bool drawn) = _check(id, r);
        if (!can) return false;
        if (drawn) {
            r.playerCards = p;
            r.dealerCards = d;
        }
        _finish(id, r, outcome);
        return true;
    }

    function _finish(uint256 id, BjRound storage r, BjOutcome outcome) internal {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        uint256 amount = r.amount;
        uint256 payout;
        if (outcome == BjOutcome.Blackjack) payout = amount + amount * 3 / 2;
        else if (outcome == BjOutcome.Win) payout = 2 * amount;
        else if (outcome == BjOutcome.Push) payout = amount;

        address player = r.player;
        // The house rake (SPEC D21) on the net win stays in houseBalance; a push is never raked.
        payout -= HouseRakeLib.take(s.rake, id, player, r.token, amount, payout);
        r.status = BjStatus.Settled;
        r.pending = BjPending.None;
        r.outcome = outcome;
        r.payout = payout;
        delete s.activeRound[player];
        s.houseBalance[r.token] += amount + r.houseStake - payout;
        emit RoundSettled(id, player, outcome, payout);
        _payout(id, r.token, player, payout);
    }

    // Lazy settlement for createRound, as in nine-and-half: walks ids from settleCursor,
    // stops at a round that cannot be settled yet, after SETTLE_PER_CREATE settlements or
    // SCAN_PER_CREATE ids.
    function _settleOldest(BlackjackStorageV2 storage s) internal {
        uint256 id = s.settleCursor;
        if (id == 0) id = 1;
        uint256 last = s.nextRoundId;
        uint256 settled;
        for (uint256 steps = 0; steps < SCAN_PER_CREATE && id <= last; steps++) {
            BjRound storage r = s.rounds[id];
            if (r.status == BjStatus.Active) {
                if (settled == SETTLE_PER_CREATE || !_trySettle(id, r)) break;
                settled++;
            }
            id++;
        }
        s.settleCursor = id;
    }

    // The hands once the pending cards (hash h) are drawn, and whether the player is done;
    // when done, the dealer has drawn to 17 from the same hash.
    function _resolve(uint256 id, BjRound storage r, bytes32 h)
        internal
        view
        returns (uint8[] memory p, uint8[] memory d, bool done)
    {
        p = _load(r.playerCards);
        d = _load(r.dealerCards);
        uint256 used = _mask(p) | _mask(d);
        BjPending pending = r.pending;
        if (pending == BjPending.Deal) {
            used = _drawInto(p, h, id, used, 0);
            used = _drawInto(p, h, id, used, 1);
            used = _drawInto(d, h, id, used, 2);
        } else if (pending == BjPending.Hit) {
            used = _drawInto(p, h, id, used, p.length + d.length);
        }
        (uint8 points,) = _value(p);
        done = pending == BjPending.Stand || points >= BLACKJACK;
        if (done) {
            (uint8 dealer,) = _value(d);
            while (dealer < DEALER_STANDS) {
                used = _drawInto(d, h, id, used, p.length + d.length);
                (dealer,) = _value(d);
            }
        }
    }

    // Settlement order of the prototype.
    function _compare(uint8[] memory p, uint8[] memory d) internal pure returns (BjOutcome) {
        (uint8 pv,) = _value(p);
        (uint8 dv,) = _value(d);
        bool pBj = p.length == 2 && pv == BLACKJACK;
        bool dBj = d.length == 2 && dv == BLACKJACK;
        if (pBj) return dBj ? BjOutcome.Push : BjOutcome.Blackjack;
        if (dBj || pv > BLACKJACK) return BjOutcome.Lose;
        if (dv > BLACKJACK || pv > dv) return BjOutcome.Win;
        return pv == dv ? BjOutcome.Push : BjOutcome.Lose;
    }

    // Best total (aces 11, then 1 while over 21) and whether an ace still counts 11.
    function _value(uint8[] memory cards) internal pure returns (uint8 total, bool soft) {
        uint256 t;
        uint256 aces;
        for (uint256 i = 0; i < cards.length; i++) {
            uint256 rank = cards[i] % RANKS;
            if (rank == 0) {
                t += 11;
                aces++;
            } else {
                t += rank >= 9 ? 10 : rank + 1;
            }
        }
        while (t > BLACKJACK && aces > 0) {
            t -= 10;
            aces--;
        }
        return (uint8(t), aces > 0);
    }

    // The round's n-th card (n = cards dealt so far, player and dealer, in dealing order)
    // from the hash of the block that asked for it: the j-th card, in ascending order, of
    // those not yet dealt (used = bit mask of dealt cards).
    function _draw(bytes32 h, uint256 id, uint256 used, uint256 n) internal pure returns (uint8 c) {
        uint256 j = uint256(keccak256(abi.encode(CARD_DOMAIN, h, id, n))) % (DECK - n);
        for (c = 0;; c++) {
            if (used & (uint256(1) << c) == 0) {
                if (j == 0) return c;
                j--;
            }
        }
    }

    function _drawInto(uint8[] memory hand, bytes32 h, uint256 id, uint256 used, uint256 n)
        private
        pure
        returns (uint256)
    {
        uint8 c = _draw(h, id, used, n);
        _push(hand, c);
        return used | (uint256(1) << c);
    }

    function _mask(uint8[] memory cards) private pure returns (uint256 m) {
        for (uint256 i = 0; i < cards.length; i++) {
            m |= uint256(1) << cards[i];
        }
    }

    function _seen(uint8[] memory p, uint8[] memory d) internal pure returns (bytes32) {
        return keccak256(abi.encode(p, d));
    }

    // A memory copy of a hand with room to draw up to HAND_CAPACITY cards.
    function _load(uint8[] storage src) private view returns (uint8[] memory a) {
        uint256 n = src.length;
        a = new uint8[](HAND_CAPACITY);
        for (uint256 i = 0; i < n; i++) {
            a[i] = src[i];
        }
        assembly {
            mstore(a, n)
        }
    }

    // Appends within the capacity _load reserved (memory past the length is still ours).
    function _push(uint8[] memory a, uint8 card) private pure {
        uint256 n = a.length;
        assert(n < HAND_CAPACITY);
        assembly {
            mstore(a, add(n, 1))
        }
        a[n] = card;
    }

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

    // A recipient that refuses the payout must not block settlement: park it for withdraw().
    function _payout(uint256 id, address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        bool ok;
        if (token == NATIVE) {
            (ok,) = to.call{value: amount, gas: NATIVE_PAYOUT_GAS}("");
        } else {
            ok = IERC20(token).trySafeTransfer(to, amount);
        }
        if (ok) {
            emit Payout(id, to, token, amount);
        } else {
            BlackjackStorageV2Lib.get().pendingWithdrawals[token][to] += amount;
            emit PayoutDeferred(id, to, token, amount);
        }
    }

    // Hash of block n, 0 if unknown (current block, or older than the history).
    function _blockHash(uint256 n) internal view returns (bytes32 h) {
        h = blockhash(n);
        if (h != 0 || n >= block.number || BLOCK_HASH_HISTORY.code.length == 0) return h;
        (bool ok, bytes memory data) = BLOCK_HASH_HISTORY.staticcall{gas: 10_000}(abi.encode(n));
        if (ok && data.length == 32) h = abi.decode(data, (bytes32));
    }

    // ========== Views ==========

    // The table as the page should draw it now, including cards whose block is mined but
    // not yet written down. While the player is playing the dealer shows the up card only.
    function getTable(uint256 id) external view returns (TableView memory t) {
        BjRound storage r = _getRound(id);
        (bool can, BjOutcome o, uint8[] memory p, uint8[] memory d, bool drawn) = _check(id, r);
        if (!drawn) {
            p = r.playerCards;
            d = r.dealerCards;
        }
        if (r.status == BjStatus.Settled) {
            (t.phase, t.outcome) = (Phase.Settled, r.outcome);
        } else if (block.number <= r.pendingBlock) {
            t.phase = Phase.Drawing;
        } else if (can) {
            (t.phase, t.outcome) = (o == BjOutcome.Forfeit ? Phase.Expired : Phase.Settleable, o);
        } else {
            t.phase = Phase.PlayerTurn;
        }
        (t.playerPoints, t.playerSoft) = _value(p);
        (t.dealerPoints,) = _value(d);
        t.seen = _seen(p, d);
        t.playerCards = p;
        t.dealerCards = d;
    }

    function getRound(uint256 id) external view returns (RoundView memory v) {
        BjRound storage r = _getRound(id);
        v.player = r.player;
        v.token = r.token;
        v.delegate = r.delegate;
        v.amount = r.amount;
        v.houseStake = r.houseStake;
        v.payout = r.payout;
        v.status = r.status;
        v.pending = r.pending;
        v.outcome = r.outcome;
        v.pendingBlock = r.pendingBlock;
        v.deadline = r.deadline;
        v.playerCards = r.playerCards;
        v.dealerCards = r.dealerCards;
    }

    // Rounds among ids [fromId, fromId + limit) that settle() would close now.
    function getSettleableRounds(uint256 fromId, uint256 limit) external view returns (uint256[] memory ids) {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (fromId == 0) fromId = 1;
        uint256 last = s.nextRoundId;
        uint256 end = fromId > last ? fromId : (limit > last - fromId + 1 ? last + 1 : fromId + limit);
        ids = new uint256[](end - fromId);
        uint256 n;
        for (uint256 id = fromId; id < end; id++) {
            (bool can,,,,) = _check(id, s.rounds[id]);
            if (can) ids[n++] = id;
        }
        assembly {
            mstore(ids, n)
        }
    }

    // Same draw settle() uses, for checking a round off chain: the next card of round id
    // from block hash blockHash_, given the bit mask of cards already dealt in the round.
    function drawCard(bytes32 blockHash_, uint256 id, uint256 used) external pure returns (uint8) {
        used &= (uint256(1) << DECK) - 1;
        uint256 n;
        for (uint256 m = used; m != 0; m &= m - 1) {
            n++;
        }
        return _draw(blockHash_, id, used, n);
    }

    function handValue(uint8[] calldata cards) external pure returns (uint8 total, bool soft) {
        return _value(cards);
    }

    function activeRoundOf(address player) external view returns (uint256) {
        return BlackjackStorageV2Lib.get().activeRound[player];
    }

    function roundCount() external view returns (uint256) {
        return BlackjackStorageV2Lib.get().nextRoundId;
    }

    function settleCursor() external view returns (uint256) {
        return BlackjackStorageV2Lib.get().settleCursor;
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return BlackjackStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return BlackjackStorageV2Lib.get().houseBalance[token];
    }

    // Largest stake createRound accepts now: the house locks ceil(stake * 1.5).
    function maxStake(address token) external view returns (uint256) {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        uint256 available = s.houseBalance[token] * 2 / 3;
        uint256 cap = s.maxStakes[token];
        return cap != 0 && cap < available ? cap : available;
    }

    function maxStakeCap(address token) external view returns (uint256) {
        return BlackjackStorageV2Lib.get().maxStakes[token];
    }

    function minStake(address token) external view returns (uint256) {
        return BlackjackStorageV2Lib.get().minStakes[token];
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return BlackjackStorageV2Lib.get().allowedTokens[token];
    }

    function actionWindow() external view returns (uint64) {
        return BlackjackStorageV2Lib.get().actionWindow;
    }

    function isPaused() external view returns (bool) {
        return BlackjackStorageV2Lib.get().paused;
    }

    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GAME_ID, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }

    // ========== Admin ==========

    // Allowing a token requires setMinStake(token, ...) first.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (allowed && s.minStakes[token] == 0) revert MinStakeNotSet(token);
        s.allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function setMinStake(address token, uint256 minStake_) external onlyOwner {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        uint256 cap = s.maxStakes[token];
        if (minStake_ == 0 || (cap != 0 && minStake_ > cap)) revert InvalidMinStake();
        s.minStakes[token] = minStake_;
        emit MinStakeUpdated(token, minStake_);
    }

    // 0 removes the cap. Bounds what a player who also produces blocks can take per hand.
    function setMaxStake(address token, uint256 maxStake_) external onlyOwner {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (maxStake_ != 0 && maxStake_ < s.minStakes[token]) revert InvalidMaxStake();
        s.maxStakes[token] = maxStake_;
        emit MaxStakeUpdated(token, maxStake_);
    }

    // Applies from each round's next action on.
    function setActionWindow(uint64 actionWindow_) external onlyOwner {
        if (actionWindow_ == 0 || actionWindow_ > MAX_ACTION_WINDOW) revert InvalidActionWindow();
        BlackjackStorageV2Lib.get().actionWindow = actionWindow_;
        emit ActionWindowUpdated(actionWindow_);
    }

    function pause() external onlyOwner {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        BlackjackStorageV2 storage s = BlackjackStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }
}
