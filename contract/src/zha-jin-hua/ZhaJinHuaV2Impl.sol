// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";
import {ZhaJinHuaStorageV2, ZhaJinHuaStorageV2Lib, ZjhRound, ZjhStatus, ZjhOutcome} from "./ZhaJinHuaStorageV2.sol";

// Daemon-less zha jin hua (炸金花) against the house (contract/src/SPEC.md §4D), deployed behind
// a GameRouterV2. Hands and their order are the prototype's: one fresh 52-card deck per
// round, three cards each; trips > straight flush > flush > straight > pair > high card; A is
// high, A-2-3 is the lowest straight and Q-K-A the highest, K-A-2 is no straight; equal
// categories compare ranks (trips and straights by their top card, a pair by the pair then
// the odd card, flushes and high cards card by card from the top), never suits; equal hands
// go to the computer. The page's betting rounds are not on chain: the
// player stakes once and the hands are compared.
//
// The player decides nothing: createRound records pendingBlock, whose hash (unknown when
// the round is created) deals both hands. From the next block anyone can compute them
// (getTable) and settle() pays the round: a win pays amount * multiplierBps / 10000 (1.9466x by
// default, a 2.78% house edge; the page's "winner takes the pot" would be 2x); a loss or a tie pays nothing. The house
// locks the most it can lose when the round starts. Once the hash expires the round
// settles as a Forfeit of the stake: a refund would let a player who sees a loss coming
// leave the round unsettled.
// Fairness assumes the block producer does not play (it can grind block hashes, SPEC §2.3).
contract ZhaJinHuaV2Impl is IGameVersion, PlayerAccessV2, TokenListV2, HouseRakeV2 {
    using SafeERC20 for IERC20;

    // version()'s game id. Kept here rather than in IGameVersion's GameIds so adding this
    // game does not change the source (and metadata hash) of the five released impls.
    bytes32 public constant GAME_ID = keccak256("game.zha-jin-hua");

    // This impl's release (SPEC §5.3).
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 3;
    uint16 internal constant VERSION_PATCH = 0;

    uint256 private constant BPS = 10_000;
    // 1.9466x: house edge 1 - 0.499447 * 1.9466 = 2.78%, the same as the sic bo.
    // The page's "winner takes the pot" is 2x (0.11%, all from ties).
    uint32 public constant DEFAULT_MULTIPLIER_BPS = 19_466;
    // floor(10000 / P(player wins)): P = 203,359,936 / 407,170,400 over every pair of
    // hands (ties go to the computer). setMultiplierBps refuses anything above it.
    uint32 public constant FAIR_MULTIPLIER_BPS = 20_022;

    uint8 private constant HAND = 3;
    uint8 private constant DECK = 52;
    uint8 private constant RANKS = 13;

    // Hand categories (Hand.category), the page's order.
    uint8 internal constant HIGH_CARD = 0;
    uint8 internal constant PAIR = 1;
    uint8 internal constant STRAIGHT = 2;
    uint8 internal constant FLUSH = 3;
    uint8 internal constant STRAIGHT_FLUSH = 4;
    uint8 internal constant TRIPS = 5;

    // Rounds createRound settles first, and the round ids it looks at.
    uint256 public constant SETTLE_PER_CREATE = 2;
    uint256 private constant SCAN_PER_CREATE = 8;

    bytes32 public constant CARD_DOMAIN = keccak256("game.zha-jin-hua.v2.card");

    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    address public constant NATIVE = address(0);
    uint256 private constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;

    // What getTable says about a round right now.
    enum Phase {
        None,
        Drawing, // the deal's block is not mined yet
        Settleable, // the hands are known: settle() pays them
        Expired, // the deal's hash expired: settle() forfeits the stake
        Settled
    }

    // A hand as the page shows it.
    struct Hand {
        // HIGH_CARD 0 .. TRIPS 5.
        uint8 category;
        // Rank values compared in order (2..14, A = 14; A-2-3 counts as 3), 0 when unused:
        // trips and straights one value, a pair the pair then the odd card, otherwise all
        // three from the highest.
        uint8[3] kickers;
        // category << 12 | kickers[0] << 8 | kickers[1] << 4 | kickers[2]: the higher key
        // wins, equal keys are a tie.
        uint16 key;
    }

    struct TableView {
        Phase phase;
        // What settle() would give (Settleable / Expired) or gave (Settled); None otherwise.
        ZjhOutcome outcome;
        // What the player gets (stake included).
        uint256 payout;
        // Empty while Drawing and when the deal expired before settlement.
        uint8[] playerCards;
        uint8[] computerCards;
        Hand player;
        Hand computer;
    }

    struct RoundView {
        address player;
        address token;
        uint256 amount;
        // amount * multiplierBps / 10000: what a win pays before the house rake (SPEC D21).
        uint256 winPayout;
        uint256 payout;
        uint32 multiplierBps;
        ZjhStatus status;
        ZjhOutcome outcome;
        uint64 pendingBlock;
        bool dealt;
        uint8[3] playerCards;
        uint8[3] computerCards;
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
    error InvalidMultiplier();
    error InsufficientLiquidity(uint256 available, uint256 required);
    error RoundInProgress(uint256 id);
    error RoundNotFound();
    error NothingToSettle();
    error NothingToWithdraw();
    error InvalidRecipient();
    error InvalidValue();
    error UnsupportedToken();
    error NativeTransferFailed();

    // houseStake: what the house locked (the most the player can win on top of amount).
    event RoundCreated(
        uint256 indexed id,
        address indexed player,
        address indexed token,
        uint256 amount,
        uint256 houseStake,
        uint32 multiplierBps
    );
    event RoundSettled(uint256 indexed id, address indexed player, ZjhOutcome outcome, uint256 payout);
    event Payout(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event PayoutDeferred(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event Withdrawn(address indexed player, address indexed token, uint256 amount);
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event MinStakeUpdated(address indexed token, uint256 minStake);
    event MaxStakeUpdated(address indexed token, uint256 maxStake);
    event MultiplierUpdated(uint32 multiplierBps);
    event Paused(address account);
    event Unpaused(address account);

    modifier onlyOwner() {
        if (msg.sender != _proxy().owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return ZhaJinHuaStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return ZhaJinHuaStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return ZhaJinHuaStorageV2Lib.get().rake;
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
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
        s.multiplierBps = DEFAULT_MULTIPLIER_BPS;
        emit MultiplierUpdated(DEFAULT_MULTIPLIER_BPS);
    }

    // ========== Game ==========

    // Starts a round with stake amount: settles the caller's previous round
    // (RoundInProgress if its block is not mined yet) and up to SETTLE_PER_CREATE others,
    // locks what a win would pay on top of the stake (InsufficientLiquidity if short), takes
    // the stake and asks for the deal.
    function createRound(address token, uint256 amount) external payable nonReentrant returns (uint256 id) {
        _checkAccess(msg.sender);
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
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

        uint32 m = s.multiplierBps;
        uint256 houseStake = amount * m / BPS - amount;
        uint256 available = s.houseBalance[token];
        if (available < houseStake) revert InsufficientLiquidity(available, houseStake);
        s.houseBalance[token] = available - houseStake;

        id = ++s.nextRoundId;
        ZjhRound storage r = s.rounds[id];
        r.player = msg.sender;
        r.token = token;
        r.amount = amount;
        r.multiplierBps = m;
        r.status = ZjhStatus.Active;
        r.pendingBlock = uint64(block.number);
        s.activeRound[msg.sender] = id;
        HouseRakeLib.lock(s.rake, id, token);

        _pullStake(token, msg.sender, amount);
        emit RoundCreated(id, msg.sender, token, amount, houseStake, m);
    }

    // Anyone: pays a dealt round, or forfeits one whose deal can no longer be read.
    function settle(uint256 id) external nonReentrant {
        if (!_trySettle(id, _getRound(id))) revert NothingToSettle();
    }

    // Batch settle; rounds that cannot be settled are skipped.
    function settleRounds(uint256[] calldata ids) external nonReentrant returns (uint256 settled) {
        mapping(uint256 => ZjhRound) storage rounds = ZhaJinHuaStorageV2Lib.get().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_trySettle(ids[i], rounds[ids[i]])) settled++;
        }
    }

    function withdraw(address token) external nonReentrant {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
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
        ZhaJinHuaStorageV2Lib.get().houseBalance[token] += amount;
        emit HouseFunded(msg.sender, token, amount);
    }

    function withdrawHouse(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        uint256 available = s.houseBalance[token];
        if (amount > available) revert InsufficientLiquidity(available, amount);
        s.houseBalance[token] = available - amount;
        _send(token, to, amount);
        emit HouseWithdrawn(to, token, amount);
    }

    // ========== Internals ==========

    function _getRound(uint256 id) internal view returns (ZjhRound storage r) {
        r = ZhaJinHuaStorageV2Lib.get().rounds[id];
        if (r.status == ZjhStatus.None) revert RoundNotFound();
    }

    // What settle() would do to round id now. dealt: p and c hold the hands (false when
    // the deal's hash has expired and the cards are unknowable).
    function _check(uint256 id, ZjhRound storage r)
        internal
        view
        returns (bool can, ZjhOutcome outcome, uint8[3] memory p, uint8[3] memory c, bool dealt)
    {
        if (r.status != ZjhStatus.Active || block.number <= r.pendingBlock) return (false, outcome, p, c, false);
        bytes32 h = _blockHash(r.pendingBlock);
        if (h == bytes32(0)) return (true, ZjhOutcome.Forfeit, p, c, false);
        (p, c) = _deal(h, id);
        uint16 kp = _hand(p).key;
        uint16 kc = _hand(c).key;
        outcome = kp > kc ? ZjhOutcome.Win : kp == kc ? ZjhOutcome.Tie : ZjhOutcome.Lose;
        return (true, outcome, p, c, true);
    }

    function _trySettle(uint256 id, ZjhRound storage r) internal returns (bool) {
        (bool can, ZjhOutcome outcome, uint8[3] memory p, uint8[3] memory c, bool dealt) = _check(id, r);
        if (!can) return false;
        if (dealt) {
            r.playerCards = p;
            r.computerCards = c;
            r.dealt = true;
        }
        uint256 win = r.amount * r.multiplierBps / BPS;
        uint256 payout = outcome == ZjhOutcome.Win ? win : 0;
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        address player = r.player;
        // The house rake (SPEC D21) on the net win stays in houseBalance.
        payout -= HouseRakeLib.take(s.rake, id, player, r.token, r.amount, payout);
        r.status = ZjhStatus.Settled;
        r.outcome = outcome;
        r.payout = payout;
        delete s.activeRound[player];
        // Stake + house stake = win; what the player does not get goes back to the house.
        s.houseBalance[r.token] += win - payout;
        emit RoundSettled(id, player, outcome, payout);
        _payout(id, r.token, player, payout);
        return true;
    }

    // Lazy settlement for createRound, as in niuniu: walks ids from settleCursor, stops at a
    // round that cannot be settled yet, after SETTLE_PER_CREATE settlements or
    // SCAN_PER_CREATE ids.
    function _settleOldest(ZhaJinHuaStorageV2 storage s) internal {
        uint256 id = s.settleCursor;
        if (id == 0) id = 1;
        uint256 last = s.nextRoundId;
        uint256 settled;
        for (uint256 steps = 0; steps < SCAN_PER_CREATE && id <= last; steps++) {
            ZjhRound storage r = s.rounds[id];
            if (r.status == ZjhStatus.Active) {
                if (settled == SETTLE_PER_CREATE || !_trySettle(id, r)) break;
                settled++;
            }
            id++;
        }
        s.settleCursor = id;
    }

    // Both hands of round id from the deal's hash h: cards 0..2 to the player, 3..5 to the
    // computer, the page's dealing order.
    function _deal(bytes32 h, uint256 id) internal pure returns (uint8[3] memory p, uint8[3] memory c) {
        uint256 used;
        for (uint256 n = 0; n < 2 * HAND; n++) {
            uint8 card = _draw(h, id, used, n);
            used |= uint256(1) << card;
            if (n < HAND) p[n] = card;
            else c[n - HAND] = card;
        }
    }

    // The round's n-th card: the j-th card, in ascending order, of those not yet dealt
    // (used = bit mask of dealt cards).
    function _draw(bytes32 h, uint256 id, uint256 used, uint256 n) internal pure returns (uint8 card) {
        uint256 j = uint256(keccak256(abi.encode(CARD_DOMAIN, h, id, n))) % (DECK - n);
        for (card = 0;; card++) {
            if (used & (uint256(1) << card) == 0) {
                if (j == 0) return card;
                j--;
            }
        }
    }

    // The page's evaluation (threeCard e()): ranks valued 2..14 with A = 14, sorted from the
    // highest.
    function _hand(uint8[3] memory cards) internal pure returns (Hand memory hd) {
        uint8[3] memory v;
        for (uint256 i = 0; i < HAND; i++) {
            uint8 r = cards[i] % RANKS;
            v[i] = r == 0 ? 14 : r + 1;
        }
        if (v[0] < v[1]) (v[0], v[1]) = (v[1], v[0]);
        if (v[1] < v[2]) (v[1], v[2]) = (v[2], v[1]);
        if (v[0] < v[1]) (v[0], v[1]) = (v[1], v[0]);

        bool flush = cards[0] / RANKS == cards[1] / RANKS && cards[1] / RANKS == cards[2] / RANKS;
        uint8 straight = v[0] == 14 && v[1] == 3 && v[2] == 2 ? 3 : (v[0] == v[1] + 1 && v[1] == v[2] + 1 ? v[0] : 0);
        uint8 pair = v[0] == v[1] ? v[0] : (v[1] == v[2] ? v[1] : 0);

        if (v[0] == v[2]) {
            hd.category = TRIPS;
            hd.kickers[0] = v[0];
        } else if (straight != 0) {
            hd.category = flush ? STRAIGHT_FLUSH : STRAIGHT;
            hd.kickers[0] = straight;
        } else if (flush) {
            hd.category = FLUSH;
            hd.kickers = v;
        } else if (pair != 0) {
            hd.category = PAIR;
            hd.kickers[0] = pair;
            hd.kickers[1] = v[0] != pair ? v[0] : v[2];
        } else {
            hd.category = HIGH_CARD;
            hd.kickers = v;
        }
        hd.key =
            uint16(hd.category) << 12 | uint16(hd.kickers[0]) << 8 | uint16(hd.kickers[1]) << 4 | uint16(hd.kickers[2]);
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
            ZhaJinHuaStorageV2Lib.get().pendingWithdrawals[token][to] += amount;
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

    // The table as the page should draw it now, including hands whose block is mined but
    // not yet settled.
    function getTable(uint256 id) external view returns (TableView memory t) {
        ZjhRound storage r = _getRound(id);
        (bool can, ZjhOutcome o, uint8[3] memory p, uint8[3] memory c, bool dealt) = _check(id, r);
        if (r.status == ZjhStatus.Settled) {
            (t.phase, t.outcome, t.payout) = (Phase.Settled, r.outcome, r.payout);
            (p, c, dealt) = (r.playerCards, r.computerCards, r.dealt);
        } else if (block.number <= r.pendingBlock) {
            t.phase = Phase.Drawing;
        } else if (can) {
            t.phase = o == ZjhOutcome.Forfeit ? Phase.Expired : Phase.Settleable;
            t.outcome = o;
            if (o == ZjhOutcome.Win) {
                uint256 win = r.amount * r.multiplierBps / BPS;
                t.payout = win - HouseRakeLib.cut(ZhaJinHuaStorageV2Lib.get().rake.idBps[id], r.amount, win);
            }
        }
        if (!dealt) return t;
        t.playerCards = new uint8[](HAND);
        t.computerCards = new uint8[](HAND);
        for (uint256 i = 0; i < HAND; i++) {
            (t.playerCards[i], t.computerCards[i]) = (p[i], c[i]);
        }
        (t.player, t.computer) = (_hand(p), _hand(c));
    }

    function getRound(uint256 id) external view returns (RoundView memory v) {
        ZjhRound storage r = _getRound(id);
        v.player = r.player;
        v.token = r.token;
        v.amount = r.amount;
        v.winPayout = r.amount * r.multiplierBps / BPS;
        v.payout = r.payout;
        v.multiplierBps = r.multiplierBps;
        v.status = r.status;
        v.outcome = r.outcome;
        v.pendingBlock = r.pendingBlock;
        v.dealt = r.dealt;
        v.playerCards = r.playerCards;
        v.computerCards = r.computerCards;
    }

    // Rounds among ids [fromId, fromId + limit) that settle() would close now.
    function getSettleableRounds(uint256 fromId, uint256 limit) external view returns (uint256[] memory ids) {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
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

    // Same deal settle() uses, for checking a round off chain from its block's hash.
    function dealHands(bytes32 blockHash_, uint256 id)
        external
        pure
        returns (uint8[3] memory playerCards, uint8[3] memory computerCards)
    {
        return _deal(blockHash_, id);
    }

    // Cards must be 0..51 and distinct (not checked).
    function evaluateHand(uint8[3] calldata cards) external pure returns (Hand memory) {
        return _hand(cards);
    }

    function activeRoundOf(address player) external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().activeRound[player];
    }

    function roundCount() external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().nextRoundId;
    }

    function settleCursor() external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().settleCursor;
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().houseBalance[token];
    }

    // Largest stake createRound accepts now: the house locks amount * (multiplierBps - 10000) / 10000.
    function maxStake(address token) external view returns (uint256 amount) {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        amount = ((s.houseBalance[token] + 1) * BPS - 1) / (s.multiplierBps - BPS);
        uint256 cap = s.maxStakes[token];
        if (cap != 0 && cap < amount) amount = cap;
    }

    function maxStakeCap(address token) external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().maxStakes[token];
    }

    function minStake(address token) external view returns (uint256) {
        return ZhaJinHuaStorageV2Lib.get().minStakes[token];
    }

    function multiplierBps() external view returns (uint32) {
        return ZhaJinHuaStorageV2Lib.get().multiplierBps;
    }

    function fairMultiplierBps() external pure returns (uint32) {
        return FAIR_MULTIPLIER_BPS;
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return ZhaJinHuaStorageV2Lib.get().allowedTokens[token];
    }

    function isPaused() external view returns (bool) {
        return ZhaJinHuaStorageV2Lib.get().paused;
    }

    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GAME_ID, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }

    // ========== Admin ==========

    // Allowing a token requires setMinStake(token, ...) first.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        if (allowed && s.minStakes[token] == 0) revert MinStakeNotSet(token);
        s.allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function setMinStake(address token, uint256 minStake_) external onlyOwner {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        uint256 cap = s.maxStakes[token];
        if (minStake_ == 0 || (cap != 0 && minStake_ > cap)) revert InvalidMinStake();
        s.minStakes[token] = minStake_;
        emit MinStakeUpdated(token, minStake_);
    }

    // 0 removes the cap. Bounds what a player who also produces blocks can take per round.
    function setMaxStake(address token, uint256 maxStake_) external onlyOwner {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        if (maxStake_ != 0 && maxStake_ < s.minStakes[token]) revert InvalidMaxStake();
        s.maxStakes[token] = maxStake_;
        emit MaxStakeUpdated(token, maxStake_);
    }

    // Payout on a win, stake included: above 1x, at most FAIR_MULTIPLIER_BPS. Rounds already
    // running keep the multiplier they started with.
    function setMultiplierBps(uint32 multiplierBps_) external onlyOwner {
        if (multiplierBps_ <= BPS || multiplierBps_ > FAIR_MULTIPLIER_BPS) revert InvalidMultiplier();
        ZhaJinHuaStorageV2Lib.get().multiplierBps = multiplierBps_;
        emit MultiplierUpdated(multiplierBps_);
    }

    function pause() external onlyOwner {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        ZhaJinHuaStorageV2 storage s = ZhaJinHuaStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }
}
