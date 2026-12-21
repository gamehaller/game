// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {NiuniuStorageV2, NiuniuStorageV2Lib, NnRound, NnStatus, NnOutcome} from "./NiuniuStorageV2.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

// Daemon-less niuniu (斗牛) against the house (contract/src/SPEC.md §4B), deployed behind a
// GameRouterV2. Rules of the prototype: one fresh 52-card deck per round, five cards
// each; three cards summing to a multiple of 10 make a bull, the other two give its points
// (bull 1..9, bull-bull for 0). Bull beats no bull, then higher points (bull-bull highest),
// then the highest card (A low, K high; ♠ > ♥ > ♣ > ♦). Two hands from one deck never tie.
// The winner is paid its own hand's multiplier: bull-bull 5, bull 9 4, bull 8 3, bull 7 2,
// anything else 1. Both sides use the same table, so the game has no house edge.
//
// The player decides nothing: createRound records pendingBlock, whose hash (unknown when
// the round is created) deals both hands. From the next block anyone can compute them
// (getTable) and settle() pays the round. The player deposits MAX_MULTIPLIER times the
// base bet and the house locks the same, the most either side can lose. Once the hash
// expires the round settles as a Forfeit of the deposit: anything lighter would let a
// player who sees a big loss coming leave the round unsettled.
// Fairness assumes the block producer does not play (it can grind block hashes, SPEC §2.3).
contract NiuniuV2Impl is IGameVersion, PlayerAccessV2, TokenListV2, HouseRakeV2 {
    using SafeERC20 for IERC20;

    // version()'s game id. Kept here rather than in IGameVersion's GameIds so adding this
    // game does not change the source (and metadata hash) of the five released impls.
    bytes32 public constant GAME_ID = keccak256("game.niuniu");

    // This impl's release (SPEC §5.3).
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 3;
    uint16 internal constant VERSION_PATCH = 0;

    // Bull-bull's multiplier, the most a hand can win or lose in base bets.
    uint256 public constant MAX_MULTIPLIER = 5;
    uint8 private constant HAND = 5;
    uint8 private constant DECK = 52;
    uint8 private constant RANKS = 13;

    // Rounds createRound settles first, and the round ids it looks at.
    uint256 public constant SETTLE_PER_CREATE = 2;
    uint256 private constant SCAN_PER_CREATE = 8;

    bytes32 public constant CARD_DOMAIN = keccak256("game.niuniu.v2.card");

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
        Expired, // the deal's hash expired: settle() forfeits the deposit
        Settled
    }

    // A hand as the page shows it.
    struct Hand {
        bool bull;
        // Bull points 1..9, 0 for bull-bull; 0 without a bull.
        uint8 points;
        // What the hand wins (or makes the other side lose) in base bets: 1..5.
        uint8 multiplier;
        // The highest card (compared when bull and points are equal, or neither has a bull).
        uint8 highCard;
        // Bit i set: card i is one of the three that make the bull (the first such three in
        // index order, as the page picks them); 0 without a bull.
        uint8 bullMask;
    }

    struct TableView {
        Phase phase;
        // What settle() would give (Settleable / Expired) or gave (Settled); None otherwise.
        NnOutcome outcome;
        // What the player gets back, deposit included.
        uint256 payout;
        // Empty while Drawing and when the deal expired before settlement.
        uint8[] playerCards;
        uint8[] bankerCards;
        Hand player;
        Hand banker;
    }

    struct RoundView {
        address player;
        address token;
        uint256 amount;
        uint256 deposit;
        uint256 payout;
        NnStatus status;
        NnOutcome outcome;
        uint64 pendingBlock;
        bool dealt;
        uint8[5] playerCards;
        uint8[5] bankerCards;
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
    error InsufficientLiquidity(uint256 available, uint256 required);
    error RoundInProgress(uint256 id);
    error RoundNotFound();
    error NothingToSettle();
    error NothingToWithdraw();
    error InvalidRecipient();
    error InvalidValue();
    error UnsupportedToken();
    error NativeTransferFailed();

    // amount: base bet; deposit: what the player paid in (MAX_MULTIPLIER * amount).
    event RoundCreated(
        uint256 indexed id, address indexed player, address indexed token, uint256 amount, uint256 deposit
    );
    event RoundSettled(uint256 indexed id, address indexed player, NnOutcome outcome, uint256 payout);
    event Payout(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event PayoutDeferred(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event Withdrawn(address indexed player, address indexed token, uint256 amount);
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event MinStakeUpdated(address indexed token, uint256 minStake);
    event MaxStakeUpdated(address indexed token, uint256 maxStake);
    event Paused(address account);
    event Unpaused(address account);

    modifier onlyOwner() {
        if (msg.sender != _proxy().owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return NiuniuStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return NiuniuStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return NiuniuStorageV2Lib.get().rake;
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
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
    }

    // ========== Game ==========

    // Starts a round with base bet amount: settles the caller's previous round
    // (RoundInProgress if its block is not mined yet) and up to SETTLE_PER_CREATE others,
    // locks MAX_MULTIPLIER * amount of house money (InsufficientLiquidity if short), takes
    // the player's deposit of MAX_MULTIPLIER * amount and asks for the deal.
    function createRound(address token, uint256 amount) external payable nonReentrant returns (uint256 id) {
        _checkAccess(msg.sender);
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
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

        uint256 deposit = amount * MAX_MULTIPLIER;
        uint256 available = s.houseBalance[token];
        if (available < deposit) revert InsufficientLiquidity(available, deposit);
        s.houseBalance[token] = available - deposit;

        id = ++s.nextRoundId;
        NnRound storage r = s.rounds[id];
        r.player = msg.sender;
        r.token = token;
        r.amount = amount;
        r.status = NnStatus.Active;
        r.pendingBlock = uint64(block.number);
        s.activeRound[msg.sender] = id;
        HouseRakeLib.lock(s.rake, id, token);

        _pullStake(token, msg.sender, deposit);
        emit RoundCreated(id, msg.sender, token, amount, deposit);
    }

    // Anyone: pays a dealt round, or forfeits one whose deal can no longer be read.
    function settle(uint256 id) external nonReentrant {
        if (!_trySettle(id, _getRound(id))) revert NothingToSettle();
    }

    // Batch settle; rounds that cannot be settled are skipped.
    function settleRounds(uint256[] calldata ids) external nonReentrant returns (uint256 settled) {
        mapping(uint256 => NnRound) storage rounds = NiuniuStorageV2Lib.get().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_trySettle(ids[i], rounds[ids[i]])) settled++;
        }
    }

    function withdraw(address token) external nonReentrant {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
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
        NiuniuStorageV2Lib.get().houseBalance[token] += amount;
        emit HouseFunded(msg.sender, token, amount);
    }

    function withdrawHouse(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        uint256 available = s.houseBalance[token];
        if (amount > available) revert InsufficientLiquidity(available, amount);
        s.houseBalance[token] = available - amount;
        _send(token, to, amount);
        emit HouseWithdrawn(to, token, amount);
    }

    // ========== Internals ==========

    function _getRound(uint256 id) internal view returns (NnRound storage r) {
        r = NiuniuStorageV2Lib.get().rounds[id];
        if (r.status == NnStatus.None) revert RoundNotFound();
    }

    // What settle() would do to round id now. dealt: p and b hold the hands (false when
    // the deal's hash has expired and the cards are unknowable).
    function _check(uint256 id, NnRound storage r)
        internal
        view
        returns (bool can, NnOutcome outcome, uint8[5] memory p, uint8[5] memory b, bool dealt)
    {
        if (r.status != NnStatus.Active || block.number <= r.pendingBlock) return (false, outcome, p, b, false);
        bytes32 h = _blockHash(r.pendingBlock);
        if (h == bytes32(0)) return (true, NnOutcome.Forfeit, p, b, false);
        (p, b) = _deal(h, id);
        return (true, _beats(p, b) ? NnOutcome.Win : NnOutcome.Lose, p, b, true);
    }

    function _trySettle(uint256 id, NnRound storage r) internal returns (bool) {
        (bool can, NnOutcome outcome, uint8[5] memory p, uint8[5] memory b, bool dealt) = _check(id, r);
        if (!can) return false;
        if (dealt) {
            r.playerCards = p;
            r.bankerCards = b;
            r.dealt = true;
        }
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        address player = r.player;
        // The house rake (SPEC D21) on the win above the deposit stays in houseBalance.
        uint256 payout = _payoutOf(outcome, r.amount, p, b);
        payout -= HouseRakeLib.take(s.rake, id, player, r.token, r.amount * MAX_MULTIPLIER, payout);
        r.status = NnStatus.Settled;
        r.outcome = outcome;
        r.payout = payout;
        delete s.activeRound[player];
        s.houseBalance[r.token] += 2 * r.amount * MAX_MULTIPLIER - payout;
        emit RoundSettled(id, player, outcome, payout);
        _payout(id, r.token, player, payout);
        return true;
    }

    // The player's deposit plus (Win) or minus (Lose) the winner's multiplier; 0 on a Forfeit.
    function _payoutOf(NnOutcome outcome, uint256 amount, uint8[5] memory p, uint8[5] memory b)
        internal
        pure
        returns (uint256)
    {
        uint256 deposit = amount * MAX_MULTIPLIER;
        if (outcome == NnOutcome.Win) return deposit + amount * _hand(p).multiplier;
        if (outcome == NnOutcome.Lose) return deposit - amount * _hand(b).multiplier;
        return 0;
    }

    // Lazy settlement for createRound, as in blackjack: walks ids from settleCursor, stops
    // at a round that cannot be settled yet, after SETTLE_PER_CREATE settlements or
    // SCAN_PER_CREATE ids.
    function _settleOldest(NiuniuStorageV2 storage s) internal {
        uint256 id = s.settleCursor;
        if (id == 0) id = 1;
        uint256 last = s.nextRoundId;
        uint256 settled;
        for (uint256 steps = 0; steps < SCAN_PER_CREATE && id <= last; steps++) {
            NnRound storage r = s.rounds[id];
            if (r.status == NnStatus.Active) {
                if (settled == SETTLE_PER_CREATE || !_trySettle(id, r)) break;
                settled++;
            }
            id++;
        }
        s.settleCursor = id;
    }

    // Both hands of round id from the deal's hash h: cards 0..4 to the player, 5..9 to the
    // banker, the page's dealing order.
    function _deal(bytes32 h, uint256 id) internal pure returns (uint8[5] memory p, uint8[5] memory b) {
        uint256 used;
        for (uint256 n = 0; n < 2 * HAND; n++) {
            uint8 c = _draw(h, id, used, n);
            used |= uint256(1) << c;
            if (n < HAND) p[n] = c;
            else b[n - HAND] = c;
        }
    }

    // The round's n-th card: the j-th card, in ascending order, of those not yet dealt
    // (used = bit mask of dealt cards).
    function _draw(bytes32 h, uint256 id, uint256 used, uint256 n) internal pure returns (uint8 c) {
        uint256 j = uint256(keccak256(abi.encode(CARD_DOMAIN, h, id, n))) % (DECK - n);
        for (c = 0;; c++) {
            if (used & (uint256(1) << c) == 0) {
                if (j == 0) return c;
                j--;
            }
        }
    }

    // Card points: 2..9 face value, 10 / J / Q / K 10, A 1.
    function _points(uint8 c) private pure returns (uint256) {
        uint256 f = c % RANKS;
        return f < 8 ? f + 2 : f < 12 ? 10 : 1;
    }

    // Card order: rank (A lowest, K highest), then suit (♦ < ♣ < ♥ < ♠).
    function _cardKey(uint8 c) private pure returns (uint256) {
        uint256 f = c % RANKS;
        return (f == 12 ? 1 : f + 2) * 4 + c / RANKS;
    }

    function _hand(uint8[5] memory cards) internal pure returns (Hand memory hd) {
        uint256 total;
        uint256 highKey;
        for (uint256 i = 0; i < HAND; i++) {
            total += _points(cards[i]);
            uint256 k = _cardKey(cards[i]);
            if (i == 0 || k > highKey) (highKey, hd.highCard) = (k, cards[i]);
        }
        for (uint256 a = 0; a < 3 && !hd.bull; a++) {
            for (uint256 b = a + 1; b < 4 && !hd.bull; b++) {
                for (uint256 c = b + 1; c < HAND; c++) {
                    if ((_points(cards[a]) + _points(cards[b]) + _points(cards[c])) % 10 == 0) {
                        hd.bull = true;
                        hd.bullMask = uint8((1 << a) | (1 << b) | (1 << c));
                        break;
                    }
                }
            }
        }
        hd.multiplier = 1;
        if (hd.bull) {
            // The other two cards: total minus a multiple of 10, whichever three make the bull.
            hd.points = uint8(total % 10);
            if (hd.points == 0) hd.multiplier = 5;
            else if (hd.points >= 7) hd.multiplier = hd.points - 5;
        }
    }

    // No bull 0, bull 1..9, bull-bull 10.
    function _strength(Hand memory hd) private pure returns (uint256) {
        if (!hd.bull) return 0;
        return hd.points == 0 ? 10 : hd.points;
    }

    // Whether hand p beats hand b (cards from one deck: never a tie).
    function _beats(uint8[5] memory p, uint8[5] memory b) internal pure returns (bool) {
        Hand memory hp = _hand(p);
        Hand memory hb = _hand(b);
        uint256 sp = _strength(hp);
        uint256 sb = _strength(hb);
        if (sp != sb) return sp > sb;
        return _cardKey(hp.highCard) > _cardKey(hb.highCard);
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
            NiuniuStorageV2Lib.get().pendingWithdrawals[token][to] += amount;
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
        NnRound storage r = _getRound(id);
        (bool can, NnOutcome o, uint8[5] memory p, uint8[5] memory b, bool dealt) = _check(id, r);
        if (r.status == NnStatus.Settled) {
            (t.phase, t.outcome, t.payout) = (Phase.Settled, r.outcome, r.payout);
            (p, b, dealt) = (r.playerCards, r.bankerCards, r.dealt);
        } else if (block.number <= r.pendingBlock) {
            t.phase = Phase.Drawing;
        } else if (can) {
            t.phase = o == NnOutcome.Forfeit ? Phase.Expired : Phase.Settleable;
            uint256 gross = _payoutOf(o, r.amount, p, b);
            uint256 rake = HouseRakeLib.cut(NiuniuStorageV2Lib.get().rake.idBps[id], r.amount * MAX_MULTIPLIER, gross);
            (t.outcome, t.payout) = (o, gross - rake);
        }
        if (!dealt) return t;
        t.playerCards = new uint8[](HAND);
        t.bankerCards = new uint8[](HAND);
        for (uint256 i = 0; i < HAND; i++) {
            (t.playerCards[i], t.bankerCards[i]) = (p[i], b[i]);
        }
        (t.player, t.banker) = (_hand(p), _hand(b));
    }

    function getRound(uint256 id) external view returns (RoundView memory v) {
        NnRound storage r = _getRound(id);
        v.player = r.player;
        v.token = r.token;
        v.amount = r.amount;
        v.deposit = r.amount * MAX_MULTIPLIER;
        v.payout = r.payout;
        v.status = r.status;
        v.outcome = r.outcome;
        v.pendingBlock = r.pendingBlock;
        v.dealt = r.dealt;
        v.playerCards = r.playerCards;
        v.bankerCards = r.bankerCards;
    }

    // Rounds among ids [fromId, fromId + limit) that settle() would close now.
    function getSettleableRounds(uint256 fromId, uint256 limit) external view returns (uint256[] memory ids) {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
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
        returns (uint8[5] memory playerCards, uint8[5] memory bankerCards)
    {
        return _deal(blockHash_, id);
    }

    // Cards must be 0..51 and distinct (not checked).
    function evaluateHand(uint8[5] calldata cards) external pure returns (Hand memory) {
        return _hand(cards);
    }

    function activeRoundOf(address player) external view returns (uint256) {
        return NiuniuStorageV2Lib.get().activeRound[player];
    }

    function roundCount() external view returns (uint256) {
        return NiuniuStorageV2Lib.get().nextRoundId;
    }

    function settleCursor() external view returns (uint256) {
        return NiuniuStorageV2Lib.get().settleCursor;
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return NiuniuStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return NiuniuStorageV2Lib.get().houseBalance[token];
    }

    // Largest base bet createRound accepts now: the house locks MAX_MULTIPLIER times it.
    function maxStake(address token) external view returns (uint256) {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        uint256 available = s.houseBalance[token] / MAX_MULTIPLIER;
        uint256 cap = s.maxStakes[token];
        return cap != 0 && cap < available ? cap : available;
    }

    function maxStakeCap(address token) external view returns (uint256) {
        return NiuniuStorageV2Lib.get().maxStakes[token];
    }

    function minStake(address token) external view returns (uint256) {
        return NiuniuStorageV2Lib.get().minStakes[token];
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return NiuniuStorageV2Lib.get().allowedTokens[token];
    }

    function isPaused() external view returns (bool) {
        return NiuniuStorageV2Lib.get().paused;
    }

    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GAME_ID, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }

    // ========== Admin ==========

    // Allowing a token requires setMinStake(token, ...) first.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        if (allowed && s.minStakes[token] == 0) revert MinStakeNotSet(token);
        s.allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    // On the base bet (the deposit is MAX_MULTIPLIER times it).
    function setMinStake(address token, uint256 minStake_) external onlyOwner {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        uint256 cap = s.maxStakes[token];
        if (minStake_ == 0 || (cap != 0 && minStake_ > cap)) revert InvalidMinStake();
        s.minStakes[token] = minStake_;
        emit MinStakeUpdated(token, minStake_);
    }

    // On the base bet; 0 removes the cap. Bounds what a player who also produces blocks
    // can take per round (MAX_MULTIPLIER times it).
    function setMaxStake(address token, uint256 maxStake_) external onlyOwner {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        if (maxStake_ != 0 && maxStake_ < s.minStakes[token]) revert InvalidMaxStake();
        s.maxStakes[token] = maxStake_;
        emit MaxStakeUpdated(token, maxStake_);
    }

    function pause() external onlyOwner {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        NiuniuStorageV2 storage s = NiuniuStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }
}
