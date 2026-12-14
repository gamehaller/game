// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {
    FruitMachineStorageV2,
    FruitMachineStorageV2Lib,
    FmSpin,
    FmStatus,
    FmMode,
    FmOdds,
    FM_SYMBOLS
} from "./FruitMachineStorageV2.sol";

// Daemon-less classic fruit machine against the house (contract/src/SPEC.md §4C), deployed
// behind a GameRouterV2. Board, draw and odds of the prototype's "fruit-rtp96-v1"
// table: every symbol bet returns 96% in the long run. No double-up.
//
// A spin records spinBlock; the board comes from that block's hash, which does not exist
// when the spin is sent. From the next block anyone can compute it (previewSpin) and
// settle() pays it. No free option: once the hash expires, settling forfeits the stake.
// The house locks the most the bets can win (worstCase) for the spin's lifetime.
// Fairness assumes the block producer does not play (it can grind block hashes, SPEC §2.3).
//
// Game balance (v1.1.0, SPEC §4C.6): deposit() once, then the player or their delegate (the
// page's game wallet) spins with spinFor() without a wallet prompt; those payouts are credited
// back to the balance. Only the player withdraws it.
//
// Odds (v1.2.0, SPEC §4C.7): the owner may replace the LUCK chance, the normal stop weights and
// the LUCK program weights (setOdds). Each spin keeps the table in force when it was placed, and
// no table may give any symbol a long-run return above MAX_RTP_PPM.
//
// Board: 24 cells clockwise from the top-left corner; cells 9 and 21 are LUCK.
contract FruitMachineV2Impl is IGameVersion, PlayerAccessV2, TokenListV2 {
    using SafeERC20 for IERC20;

    // version()'s game id. Kept here rather than in IGameVersion's GameIds so adding this
    // game does not change the source (and metadata hash) of the released impls.
    bytes32 public constant GAME_ID = keccak256("game.fruit-machine");

    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 4;
    uint16 internal constant VERSION_PATCH = 0;

    // Pending spins spin() settles first, and the spin ids it looks at.
    uint256 public constant SETTLE_PER_SPIN = 2;
    uint256 private constant SCAN_PER_SPIN = 8;

    bytes32 public constant SPIN_DOMAIN = keccak256("game.fruit-machine.v2.spin");

    // ---- Board ("fruit-rtp96-v1"). The tests check every value against the page. ----
    uint256 private constant CELLS = 24;
    // Symbol of cell i in bits 4i..4i+3 (0..7 as bets[], 8 = LUCK).
    uint256 private constant CELL_SYMBOL = 0x308552206631108442077731;
    // Multiplier of cell i (stake included) in bits 8i..8i+7.
    uint256 private constant CELL_MULT = 0x20500021e0f02052802140a02050002140f05196432140a;
    uint32 private constant LUCK_CELLS = 0x200200; // 9, 21
    uint32 private constant SCORING = 0xdffdff; // every cell but LUCK
    uint32 private constant SMALL = 0x924914; // small icons, BARs 50x and 25x included
    uint32 private constant BAR_CELLS = 0x1c; // 50x (small), 100x, 25x (small)
    uint256 private constant BAR = 7;

    uint256 public constant LUCK_CHANCE_BPS = 3000;
    // Normal stop weights per cell, 32 bits each, 8 cells per word.
    uint256 private constant NORMAL_0 = 0x000450010004d6ac000ee04d0000462200000af000000cfd0001ead20009a291;
    uint256 private constant NORMAL_1 = 0x0000bf6801e54c590001ead20009a47501622121000ee04d0000000001c14525;
    uint256 private constant NORMAL_2 = 0x019e40cf000edf710000000001d086de000128ae0004d6ac0193eef4000ee04d;
    uint256 private constant NORMAL_TOTAL = 175_000_000;
    // Train: weight of each first lamp.
    uint256 private constant TRAIN_0 = 0x00008486000084a600000afb0000353a00000dc800001bc70000028c00000cbd;
    uint256 private constant TRAIN_1 = 0x00002940000031900000198a0000527900003c2c000074c8000074c80004403c;
    uint256 private constant TRAIN_2 = 0x00004666000088a1000088a10005245400003d6f00003d7e00003579000066da;
    uint256 private constant TRAIN_TOTAL = 1_000_000;
    uint256 private constant TRAIN_LAMPS = 3;
    uint256 private constant LUCKY_0 = 0x00017a8b000146c500014676000000000000549d000000000000a8360001a73e;
    uint256 private constant LUCKY_1 = 0x0000830f000000000000a8360001a73f00000000000146770000000000000000;
    uint256 private constant LUCKY_2 = 0x000000000001467700000000000000000000a9bb000146c50000000000014677;
    uint256 private constant LUCKY_TOTAL = 1_000_000;
    // LUCK modes Train..GrandSlam, 16 bits each: 400 400 112 20 20 20 20 1 1 1 1 1 1 1 1.
    uint256 private constant LUCK_MODE_WEIGHTS = 0x000100010001000100010001000100010014001400140014007001900190;
    uint256 private constant LUCK_MODES = 15;
    uint256 private constant LUCK_MODE_TOTAL = 1000;

    // Long-run return of a bet on one symbol may not exceed this (parts per million).
    uint256 public constant MAX_RTP_PPM = 1_000_000;
    // Expected multiplier (ppm, stake included) a bet of 1 on symbol s gets from each LUCK program,
    // 8 symbols x 32 bits per word (symbol s in bits 32s). Fixed: the programs' own tables (train
    // start, lucky light) cannot be changed. Computed from the page's tables (fruit-machine/tools).
    uint256 private constant EV_TRAIN = 0x0022e54d00136936001fea76002025dc0020cd500019d73a002769f40041f4f6;
    uint256 private constant EV_LUCKY_LIGHT = 0x00210d5400147a580013e3ea001d92dc001a487000264b16002110e200198147;
    uint256 private constant EV_SMALL_FOUR = 0x0000000000145855001458550014585500145855001458550014585500000000;
    uint256 private constant EV_BIG_FOUR = 0x0000000000000000000000000000000000000000000000000000000001312d00;
    uint256 private constant EV_BIG_THREE = 0x0000000002625a0001c9c38001312d0000000000000000000000000000000000;
    uint256 private constant EV_SMALL_THREE = 0x0000000000000000000000000000000001312d0000e4e1c00098968000000000;
    uint256 private constant EV_SCATTER = 0x025ee2370091a6ef006ef917004c4b400091a6ef006ef917004c4b4000455baf;
    uint256 private constant EV_SIX_LUCK = 0x02faf08000baeb90007a12000053ec6000baeb90007a12000061e91b0052a6db;
    uint256 private constant EV_FOUR_SEAS = 0x01bd0c4b006acfc00061a80000432380006bd42b0060a3950038f7550037f2eb;
    uint256 private constant EV_EIGHT_TREASURES = 0x05f5e10002625a0001c9c38001312d0001312d0000e4e1c000989680004c4b40;
    uint256 private constant EV_NINE_LAMPS = 0x04589ebb010b076000b71b00007de290010b076000cb7355008bdf4b007f2815;
    uint256 private constant EV_SMALL_SLAM = 0x047868c0001e8480001e8480001e8480001e8480001e8480001e848000000000;
    uint256 private constant EV_FORTUNE = 0x03cb038c00e90b1700b18e8c007a120000e90b1700b18e8c007a1200006ef917;
    uint256 private constant EV_LIGHTNING = 0x00f2c0e3003a42c6002c63a3001e8480003a42c6002c63a3001e8480001bbe46;
    uint256 private constant EV_GRAND_SLAM = 0x0a6e49c00280de8001e84800014fb1800280de8001e84800014fb18001312d00;

    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    address public constant NATIVE = address(0);
    uint256 private constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;

    enum Phase {
        None,
        Drawing, // spinBlock is not mined yet
        Settleable, // the board is known: settle() pays it
        Expired, // settle() forfeits the stake
        Settled
    }

    struct SpinView {
        address player;
        address token;
        uint256 stake;
        uint256 houseStake;
        uint256 payout;
        uint128[8] bets;
        FmStatus status;
        FmMode mode;
        uint8 target;
        uint32 lit;
        bool forfeited;
        uint64 spinBlock;
        bool fromBalance; // v1.1.0: spinFor from the game balance
        uint32 oddsId; // v1.2.0: draw table it was placed under (0 = built-in)
    }

    // What the page animates: valid for Settleable (to be paid) and Settled (paid).
    struct Preview {
        Phase phase;
        FmMode mode;
        uint8 target;
        uint32 lit;
        uint256 payout;
    }

    // What settle() would do to a spin now.
    struct Check {
        bool can;
        bool forfeit; // the hash of spinBlock expired
        FmMode mode;
        uint8 target;
        uint32 lit;
        uint256 payout;
    }

    // Draw counter over one block hash: the i-th draw is
    // uint256(keccak256(abi.encode(SPIN_DOMAIN, h, id, i))) % bound.
    struct Rng {
        bytes32 h;
        uint256 id;
        uint256 i;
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
    error SymbolStakeAboveMaximum(uint256 symbol, uint256 maxSymbolStake);
    error MinStakeNotSet(address token);
    error MaxSymbolStakeNotSet(address token);
    error InvalidMaxSymbolStake();
    error InvalidMinStake();
    error InvalidMaxStake();
    error InsufficientLiquidity(uint256 available, uint256 required);
    error SpinNotFound();
    error NothingToSettle();
    error NothingToWithdraw();
    error InvalidRecipient();
    error InvalidValue();
    error UnsupportedToken();
    error NativeTransferFailed();
    error NotPlayerOrDelegate();
    error InsufficientBalance(uint256 balance, uint256 required);
    error InvalidOdds();
    error RtpAboveMaximum(uint256 symbol, uint256 rtpPpm);
    error OddsNotFound();

    event SpinPlaced(uint256 indexed id, address indexed player, address indexed token, uint256 stake, uint128[8] bets);
    event SpinSettled(
        uint256 indexed id, address indexed player, FmMode mode, uint8 target, uint32 lit, uint256 payout
    );
    event SpinForfeited(uint256 indexed id, address indexed player);
    event Payout(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event PayoutDeferred(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event Withdrawn(address indexed player, address indexed token, uint256 amount);
    event Deposited(address indexed player, address indexed token, uint256 amount);
    event DelegateSet(address indexed player, address indexed delegate);
    event OddsSet(uint256 indexed oddsId, uint16 luckBps, uint32[24] normal, uint16[15] modes, uint256[8] rtpPpm);
    event PayoutCredited(uint256 indexed id, address indexed player, address indexed token, uint256 amount);
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event MinStakeUpdated(address indexed token, uint256 minStake);
    event MaxStakeUpdated(address indexed token, uint256 maxStake);
    event MaxSymbolStakeUpdated(address indexed token, uint256 maxSymbolStake);
    event Paused(address account);
    event Unpaused(address account);

    modifier onlyOwner() {
        if (msg.sender != _proxy().owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return FruitMachineStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return FruitMachineStorageV2Lib.get().tokenList;
    }

    function _checkOwner() internal view override onlyOwner {}

    function _proxy() internal pure returns (GameProxyStorage storage s) {
        bytes32 slot = GAME_PROXY_STORAGE_SLOT;
        assembly {
            s.slot := slot
        }
    }

    // ========== Initialization ==========

    // Caller is unrestricted: admin is always the router's proxy owner.
    function initialize() external {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
    }

    // ========== Game ==========

    // One spin: bets[s] on symbol s (see FM_SYMBOLS' order), stake = their sum. Settles up to
    // SETTLE_PER_SPIN older spins, locks worstCase(bets) - stake of house money
    // (InsufficientLiquidity if short) and takes the stake.
    function spin(address token, uint128[8] calldata bets) external payable nonReentrant returns (uint256 id) {
        return _spin(msg.sender, token, bets, false);
    }

    // The same spin paid from the player's game balance, sent by the player or their delegate
    // (no value). Its payout is credited back to the balance at settlement.
    function spinFor(address player, address token, uint128[8] calldata bets) external nonReentrant returns (uint256 id) {
        if (msg.sender != player && msg.sender != FruitMachineStorageV2Lib.get().delegates[player]) revert NotPlayerOrDelegate();
        return _spin(player, token, bets, true);
    }

    // Adds to the caller's game balance (native: value == amount; ERC20: approve first) and,
    // when delegate is not 0, lets delegate spinFor the caller (replacing the previous one).
    function deposit(address token, uint256 amount, address delegate) external payable nonReentrant {
        _checkAccess(msg.sender);
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);
        if (amount == 0) revert InvalidAmount();
        _pullStake(token, msg.sender, amount);
        s.pendingWithdrawals[token][msg.sender] += amount;
        emit Deposited(msg.sender, token, amount);
        if (delegate != address(0)) _setDelegate(s, delegate);
    }

    // 0 revokes.
    function setDelegate(address delegate) external {
        _setDelegate(FruitMachineStorageV2Lib.get(), delegate);
    }

    function _debit(mapping(address => uint256) storage balances, address player, uint256 amount) internal {
        uint256 balance = balances[player];
        if (balance < amount) revert InsufficientBalance(balance, amount);
        balances[player] = balance - amount;
    }

    function _setDelegate(FruitMachineStorageV2 storage s, address delegate) internal {
        s.delegates[msg.sender] = delegate;
        emit DelegateSet(msg.sender, delegate);
    }

    function _spin(address player, address token, uint128[8] calldata bets, bool fromBalance) internal returns (uint256 id) {
        _checkAccess(player);
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);

        uint256 symbolCap = s.maxSymbolStakes[token];
        uint256 stake;
        for (uint256 i = 0; i < FM_SYMBOLS; i++) {
            if (bets[i] > symbolCap) revert SymbolStakeAboveMaximum(i, symbolCap);
            stake += bets[i];
        }
        if (stake == 0) revert InvalidAmount();
        uint256 minStake_ = s.minStakes[token];
        if (stake < minStake_) revert StakeBelowMinimum(minStake_);
        uint256 cap = s.maxStakes[token];
        if (cap != 0 && stake > cap) revert StakeAboveMaximum(cap);

        _settleOldest(s);

        uint256 houseStake = _worstCase(bets) - stake;
        uint256 available = s.houseBalance[token];
        if (available < houseStake) revert InsufficientLiquidity(available, houseStake);
        s.houseBalance[token] = available - houseStake;

        id = ++s.nextSpinId;
        FmSpin storage sp = s.spins[id];
        sp.player = player;
        sp.spinBlock = uint64(block.number);
        sp.status = FmStatus.Pending;
        sp.token = token;
        sp.stake = stake;
        sp.houseStake = houseStake;
        sp.bets = bets;
        sp.oddsId = uint32(s.oddsId);

        if (fromBalance) {
            sp.fromBalance = true;
            _debit(s.pendingWithdrawals[token], player, stake);
        } else {
            _pullStake(token, player, stake);
        }
        emit SpinPlaced(id, player, token, stake, bets);
    }

    // Anyone: pays a spin whose block is mined, or forfeits one whose hash expired.
    function settle(uint256 id) external nonReentrant {
        if (!_trySettle(id, _getSpin(id))) revert NothingToSettle();
    }

    // Batch settle; spins that cannot be settled yet are skipped.
    function settleSpins(uint256[] calldata ids) external nonReentrant returns (uint256 settled) {
        mapping(uint256 => FmSpin) storage spins = FruitMachineStorageV2Lib.get().spins;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_trySettle(ids[i], spins[ids[i]])) settled++;
        }
    }

    function withdraw(address token) external nonReentrant {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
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
        FruitMachineStorageV2Lib.get().houseBalance[token] += amount;
        emit HouseFunded(msg.sender, token, amount);
    }

    function withdrawHouse(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        uint256 available = s.houseBalance[token];
        if (amount > available) revert InsufficientLiquidity(available, amount);
        s.houseBalance[token] = available - amount;
        _send(token, to, amount);
        emit HouseWithdrawn(to, token, amount);
    }

    // ========== Settlement internals ==========

    function _getSpin(uint256 id) internal view returns (FmSpin storage sp) {
        sp = FruitMachineStorageV2Lib.get().spins[id];
        if (sp.status == FmStatus.None) revert SpinNotFound();
    }

    // What settle() would do to spin id now.
    function _check(uint256 id, FmSpin storage sp) internal view returns (Check memory c) {
        if (sp.status != FmStatus.Pending || block.number <= sp.spinBlock) return c;
        c.can = true;
        bytes32 h = _blockHash(sp.spinBlock);
        if (h == bytes32(0)) {
            c.forfeit = true;
            return c;
        }
        (c.mode, c.target, c.lit) = _computeResult(h, id, _odds(sp.oddsId));
        c.payout = _payoutOf(sp.bets, c.mode, c.lit);
    }

    function _trySettle(uint256 id, FmSpin storage sp) internal returns (bool) {
        Check memory c = _check(id, sp);
        if (!c.can) return false;
        address player = sp.player;
        address token = sp.token;
        sp.status = FmStatus.Settled;
        if (c.forfeit) {
            sp.forfeited = true;
            emit SpinForfeited(id, player);
        } else {
            sp.mode = c.mode;
            sp.target = c.target;
            sp.lit = c.lit;
            sp.payout = c.payout;
            emit SpinSettled(id, player, c.mode, c.target, c.lit, c.payout);
        }
        // payout <= worstCase = stake + houseStake (tests check the bound for every mode).
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        s.houseBalance[token] += sp.stake + sp.houseStake - c.payout;
        if (!sp.fromBalance) {
            _payout(id, token, player, c.payout);
        } else if (c.payout != 0) {
            s.pendingWithdrawals[token][player] += c.payout;
            emit PayoutCredited(id, player, token, c.payout);
        }
        return true;
    }

    // Lazy settlement for spin(): walks ids from settleCursor, stops at a spin that cannot
    // be settled yet, after SETTLE_PER_SPIN settlements or SCAN_PER_SPIN ids.
    function _settleOldest(FruitMachineStorageV2 storage s) internal {
        uint256 id = s.settleCursor;
        if (id == 0) id = 1;
        uint256 last = s.nextSpinId;
        uint256 settled;
        for (uint256 steps = 0; steps < SCAN_PER_SPIN && id <= last; steps++) {
            FmSpin storage sp = s.spins[id];
            if (sp.status == FmStatus.Pending) {
                if (settled == SETTLE_PER_SPIN || !_trySettle(id, sp)) break;
                settled++;
            }
            id++;
        }
        s.settleCursor = id;
    }

    // ========== The draw (the page's draw function, step for step) ==========

    function _next(Rng memory r, uint256 bound) private pure returns (uint256) {
        return uint256(keccak256(abi.encode(SPIN_DOMAIN, r.h, r.id, r.i++))) % bound;
    }

    // The board of spin id from block hash h: draw mode, the cell the light stops on
    // (a LUCK cell for the LUCK modes) and the lit cells.
    function _computeResult(bytes32 h, uint256 id, FmOdds memory o)
        internal
        pure
        returns (FmMode mode, uint8 target, uint32 lit)
    {
        Rng memory r = Rng(h, id, 0);
        uint256 u;
        if (_next(r, 10_000) < o.luckBps) {
            u = _next(r, 2) == 0 ? 9 : 21;
        } else {
            u = _weighted(r, o.normal0, o.normal1, o.normal2, o.normalTotal);
        }
        target = uint8(u);
        if (LUCK_CELLS & (1 << u) == 0) {
            if (_symbol(u) != BAR) return (FmMode.Normal, target, uint32(1 << u));
            // BAR shoots one BAR of the other size: a big BAR one of the two small, a small
            // BAR the big one.
            uint32 other = BAR_CELLS & (SMALL & (1 << u) != 0 ? ~SMALL : SMALL);
            return (FmMode.BarShoot, target, uint32(1 << u) | _take(r, other, 1));
        }

        mode = FmMode(2 + _luckMode(r, o.modes, o.modesTotal));
        if (mode == FmMode.Train) {
            lit = _lamps(_weighted(r, TRAIN_0, TRAIN_1, TRAIN_2, TRAIN_TOTAL), TRAIN_LAMPS);
        } else if (mode == FmMode.LuckyLight) {
            lit = uint32(1 << _weighted(r, LUCKY_0, LUCKY_1, LUCKY_2, LUCKY_TOTAL));
        } else if (mode == FmMode.SmallFour) {
            lit = _take(r, SMALL & ~BAR_CELLS, 4);
        } else if (mode == FmMode.BigFour) {
            lit = 0x410420; // the four big apples
        } else if (mode == FmMode.BigThree) {
            lit = 0x88080; // big watermelon, seven, star
        } else if (mode == FmMode.SmallThree) {
            // one big orange, one big mango, one big bell
            lit = _takeEach(r, _masks3(0x1001, 0x40040, 0x2002));
        } else if (mode == FmMode.Scatter) {
            lit = _take(r, SCORING, 5);
        } else if (mode == FmMode.SixLuck) {
            lit = _lamps(_next(r, CELLS), 6);
        } else if (mode == FmMode.FourSeas) {
            // one scoring cell on each side: top, right, bottom, left
            lit = _takeEach(r, _masks4(0x3f, 0xdc0, 0x3f000, 0xdc0000));
        } else if (mode == FmMode.EightTreasures) {
            // one big icon of each symbol, in bets[] order
            uint32[] memory sets = new uint32[](8);
            (sets[0], sets[1], sets[2], sets[3]) = (0x410420, 0x1001, 0x40040, 0x2002);
            (sets[4], sets[5], sets[6], sets[7]) = (0x80, 0x80000, 0x8000, 0x8);
            lit = _takeEach(r, sets);
        } else if (mode == FmMode.NineLamps) {
            lit = _lamps(_next(r, CELLS), 9);
        } else if (mode == FmMode.SmallSlam) {
            lit = SMALL;
        } else if (mode == FmMode.Fortune) {
            lit = _take(r, SCORING, 8);
        } else if (mode == FmMode.Lightning) {
            lit = _take(r, SCORING, 1);
        } else {
            lit = SCORING; // GrandSlam
        }
    }

    // Index of the first weight whose running sum passes one draw below total.
    function _weighted(Rng memory r, uint256 w0, uint256 w1, uint256 w2, uint256 total)
        private
        pure
        returns (uint256 i)
    {
        uint256 t = _next(r, total);
        for (i = 0; i < CELLS; i++) {
            uint256 w = _field(w0, w1, w2, i);
            if (t < w) return i;
            t -= w;
        }
        revert(); // unreachable: the weights sum to total
    }

    // Weight i of a 24-cell table packed 8 per word, 32 bits each.
    function _field(uint256 w0, uint256 w1, uint256 w2, uint256 i) private pure returns (uint32) {
        uint256 word = i < 8 ? w0 : (i < 16 ? w1 : w2);
        return uint32(word >> (32 * (i % 8)));
    }

    function _luckMode(Rng memory r, uint256 modes, uint256 total) private pure returns (uint256 i) {
        uint256 t = _next(r, total);
        for (i = 0; i < LUCK_MODES; i++) {
            uint256 w = (modes >> (16 * i)) & 0xffff;
            if (t < w) return i;
            t -= w;
        }
        revert(); // unreachable
    }

    // k distinct cells of set, one draw each: the n-th (ascending) of those left.
    function _take(Rng memory r, uint32 set, uint256 k) private pure returns (uint32 picked) {
        uint256 left = _popcount(set);
        for (uint256 j = 0; j < k; j++) {
            uint256 n = _next(r, left--);
            for (uint256 c = 0;; c++) {
                if (set & (1 << c) != 0) {
                    if (n == 0) {
                        picked |= uint32(1 << c);
                        set &= ~uint32(1 << c);
                        break;
                    }
                    n--;
                }
            }
        }
    }

    // One cell of each set, drawn in order. (Not `_take(..) | _take(..)`: Solidity does not
    // fix the order operands are evaluated in, and the draws must follow the page's order.)
    function _takeEach(Rng memory r, uint32[] memory sets) private pure returns (uint32 lit) {
        for (uint256 i = 0; i < sets.length; i++) {
            lit |= _take(r, sets[i], 1);
        }
    }

    function _masks3(uint32 a, uint32 b, uint32 c) private pure returns (uint32[] memory m) {
        m = new uint32[](3);
        (m[0], m[1], m[2]) = (a, b, c);
    }

    function _masks4(uint32 a, uint32 b, uint32 c, uint32 d) private pure returns (uint32[] memory m) {
        m = new uint32[](4);
        (m[0], m[1], m[2], m[3]) = (a, b, c, d);
    }

    // count scoring cells clockwise from start, passing over LUCK.
    function _lamps(uint256 start, uint256 count) private pure returns (uint32 lit) {
        for (uint256 c = start; count > 0; c = (c + 1) % CELLS) {
            if (LUCK_CELLS & (1 << c) == 0) {
                lit |= uint32(1 << c);
                count--;
            }
        }
    }

    function _popcount(uint32 x) private pure returns (uint256 n) {
        for (; x != 0; x &= x - 1) {
            n++;
        }
    }

    function _symbol(uint256 cell) private pure returns (uint256) {
        return (CELL_SYMBOL >> (4 * cell)) & 0xf;
    }

    function _mult(uint256 cell) private pure returns (uint256) {
        return (CELL_MULT >> (8 * cell)) & 0xff;
    }

    // Each lit cell pays its multiplier on the bet of its symbol; Lightning pays it twice.
    function _payoutOf(uint128[8] memory bets, FmMode mode, uint32 lit) internal pure returns (uint256 payout) {
        lit &= SCORING;
        for (uint256 c = 0; c < CELLS; c++) {
            if (lit & (1 << c) != 0) payout += uint256(bets[_symbol(c)]) * _mult(c);
        }
        if (mode == FmMode.Lightning) payout *= 2;
    }

    // Most the bets can win on one spin. Every mode lights some scoring cells once, so
    // GrandSlam (all of them) bounds them all, except Lightning (one cell, twice).
    function _worstCase(uint128[8] memory bets) internal pure returns (uint256 worst) {
        worst = _payoutOf(bets, FmMode.GrandSlam, SCORING);
        for (uint256 c = 0; c < CELLS; c++) {
            if (SCORING & (1 << c) == 0) continue;
            uint256 p = 2 * uint256(bets[_symbol(c)]) * _mult(c);
            if (p > worst) worst = p;
        }
    }

    // ========== Money ==========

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
            FruitMachineStorageV2Lib.get().pendingWithdrawals[token][to] += amount;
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

    // The board as the page should animate it now, including spins whose block is mined
    // but not yet settled.
    function previewSpin(uint256 id) external view returns (Preview memory p) {
        FmSpin storage sp = _getSpin(id);
        if (sp.status == FmStatus.Settled) {
            p.phase = Phase.Settled;
            if (!sp.forfeited) {
                p.mode = sp.mode;
                p.target = sp.target;
                p.lit = sp.lit;
                p.payout = sp.payout;
            }
            return p;
        }
        Check memory c = _check(id, sp);
        if (!c.can) {
            p.phase = Phase.Drawing;
        } else if (c.forfeit) {
            p.phase = Phase.Expired;
        } else {
            (p.phase, p.mode, p.target, p.lit, p.payout) = (Phase.Settleable, c.mode, c.target, c.lit, c.payout);
        }
    }

    function getSpin(uint256 id) external view returns (SpinView memory v) {
        FmSpin storage sp = _getSpin(id);
        v.player = sp.player;
        v.token = sp.token;
        v.stake = sp.stake;
        v.houseStake = sp.houseStake;
        v.payout = sp.payout;
        v.bets = sp.bets;
        v.status = sp.status;
        v.mode = sp.mode;
        v.target = sp.target;
        v.lit = sp.lit;
        v.forfeited = sp.forfeited;
        v.spinBlock = sp.spinBlock;
        v.fromBalance = sp.fromBalance;
        v.oddsId = sp.oddsId;
    }

    // Spins among ids [fromId, fromId + limit) that settle() would close now.
    function getSettleableSpins(uint256 fromId, uint256 limit) external view returns (uint256[] memory ids) {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (fromId == 0) fromId = 1;
        uint256 last = s.nextSpinId;
        uint256 end = fromId > last ? fromId : (limit > last - fromId + 1 ? last + 1 : fromId + limit);
        ids = new uint256[](end - fromId);
        uint256 n;
        for (uint256 id = fromId; id < end; id++) {
            if (_check(id, s.spins[id]).can) ids[n++] = id;
        }
        assembly {
            mstore(ids, n)
        }
    }

    // Same draw settle() uses, for checking a spin off chain: with the odds spin id was placed
    // under (the current odds if id does not exist yet).
    function computeResult(bytes32 blockHash_, uint256 id)
        external
        view
        returns (FmMode mode, uint8 target, uint32 lit)
    {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        FmSpin storage sp = s.spins[id];
        return _computeResult(blockHash_, id, _odds(sp.status == FmStatus.None ? s.oddsId : sp.oddsId));
    }

    // The same draw under draw table oddsId (0 = built-in).
    function computeResultWith(bytes32 blockHash_, uint256 id, uint256 oddsId_)
        external
        view
        returns (FmMode mode, uint8 target, uint32 lit)
    {
        return _computeResult(blockHash_, id, _odds(oddsId_));
    }

    // ========== Odds ==========

    // Draw table oddsId_ (0 = built-in; OddsNotFound past the newest).
    function _odds(uint256 oddsId_) internal view returns (FmOdds memory o) {
        if (oddsId_ == 0) {
            return FmOdds(NORMAL_0, NORMAL_1, NORMAL_2, LUCK_MODE_WEIGHTS, uint64(NORMAL_TOTAL), uint32(LUCK_MODE_TOTAL), uint16(LUCK_CHANCE_BPS));
        }
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (oddsId_ > s.oddsId) revert OddsNotFound();
        return s.odds[oddsId_];
    }

    // Packs and checks a table: LUCK chance <= 100%, no normal weight on the LUCK cells, a
    // non-empty table for each branch that can be drawn.
    function _pack(uint16 luckBps, uint32[24] memory normal, uint16[15] memory modes)
        internal
        pure
        returns (FmOdds memory o)
    {
        if (luckBps > 10_000 || normal[9] != 0 || normal[21] != 0) revert InvalidOdds();
        o.luckBps = luckBps;
        for (uint256 i = 0; i < CELLS; i++) {
            uint256 w = uint256(normal[i]) << (32 * (i % 8));
            if (i < 8) o.normal0 |= w;
            else if (i < 16) o.normal1 |= w;
            else o.normal2 |= w;
            o.normalTotal += normal[i];
        }
        for (uint256 i = 0; i < LUCK_MODES; i++) {
            o.modes |= uint256(modes[i]) << (16 * i);
            o.modesTotal += modes[i];
        }
        if ((luckBps < 10_000 && o.normalTotal == 0) || (luckBps > 0 && o.modesTotal == 0)) revert InvalidOdds();
    }

    // Long-run return (ppm) of a bet on each symbol under table o:
    //   (1 - L) x sum_c w_c/W x (mult of c for its symbol, plus the BAR a BAR stop shoots)
    //   + L x sum_m w_m/W_m x EV_m[symbol]
    function _rtp(FmOdds memory o) internal pure returns (uint256[8] memory rtp) {
        // Sums first, one division per part, so the built-in table comes out at 96% to the ppm.
        uint256[8] memory normalSum; // sum of w_c x twice the multiplier
        uint256[8] memory luckSum; // sum of w_m x EV (ppm)
        for (uint256 c = 0; c < CELLS; c++) {
            uint256 w = _field(o.normal0, o.normal1, o.normal2, c);
            if (w == 0) continue;
            uint256 sym = _symbol(c);
            // Twice the multiplier, so the big BAR's shot (half x50, half x25) stays whole.
            uint256 twice = 2 * _mult(c);
            if (sym == BAR) twice += SMALL & (1 << c) != 0 ? 200 : 75;
            normalSum[sym] += w * twice;
        }
        for (uint256 m = 0; m < LUCK_MODES; m++) {
            uint256 w = (o.modes >> (16 * m)) & 0xffff;
            if (w == 0) continue;
            uint256 ev = _ev(m);
            for (uint256 sym = 0; sym < FM_SYMBOLS; sym++) {
                luckSum[sym] += w * uint32(ev >> (32 * sym));
            }
        }
        uint256 luck = o.luckBps;
        for (uint256 sym = 0; sym < FM_SYMBOLS; sym++) {
            if (o.normalTotal != 0) {
                rtp[sym] = normalSum[sym] * 1e6 * (10_000 - luck) / (2 * uint256(o.normalTotal) * 10_000);
            }
            if (o.modesTotal != 0) rtp[sym] += luckSum[sym] * luck / (uint256(o.modesTotal) * 10_000);
        }
    }

    function _ev(uint256 m) private pure returns (uint256) {
        if (m == 0) return EV_TRAIN;
        if (m == 1) return EV_LUCKY_LIGHT;
        if (m == 2) return EV_SMALL_FOUR;
        if (m == 3) return EV_BIG_FOUR;
        if (m == 4) return EV_BIG_THREE;
        if (m == 5) return EV_SMALL_THREE;
        if (m == 6) return EV_SCATTER;
        if (m == 7) return EV_SIX_LUCK;
        if (m == 8) return EV_FOUR_SEAS;
        if (m == 9) return EV_EIGHT_TREASURES;
        if (m == 10) return EV_NINE_LAMPS;
        if (m == 11) return EV_SMALL_SLAM;
        if (m == 12) return EV_FORTUNE;
        if (m == 13) return EV_LIGHTNING;
        return EV_GRAND_SLAM;
    }

    // Owner: a new draw table for spins placed from now on (pending spins keep theirs). luckBps =
    // chance of a LUCK stop out of 10000; normal = stop weight per cell (cells 9 and 21 must be 0);
    // modes = LUCK program weights Train..GrandSlam. Refused when any symbol would return more
    // than MAX_RTP_PPM. The house's reserve (worstCase) does not depend on the table.
    function setOdds(uint16 luckBps, uint32[24] calldata normal, uint16[15] calldata modes)
        external
        onlyOwner
        returns (uint256 oddsId_)
    {
        FmOdds memory o = _pack(luckBps, normal, modes);
        uint256[8] memory rtp = _rtp(o);
        for (uint256 sym = 0; sym < FM_SYMBOLS; sym++) {
            if (rtp[sym] > MAX_RTP_PPM) revert RtpAboveMaximum(sym, rtp[sym]);
        }
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        oddsId_ = ++s.oddsId;
        s.odds[oddsId_] = o;
        emit OddsSet(oddsId_, luckBps, normal, modes, rtp);
    }

    // What setOdds would accept and the return it gives each symbol (ppm), for the admin page.
    function rtpOf(uint16 luckBps, uint32[24] calldata normal, uint16[15] calldata modes)
        external
        pure
        returns (uint256[8] memory rtpPpm)
    {
        return _rtp(_pack(luckBps, normal, modes));
    }

    function currentOddsId() external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().oddsId;
    }

    // Draw table oddsId_ (0 = built-in) and its return per symbol (ppm).
    function odds(uint256 oddsId_)
        external
        view
        returns (uint16 luckBps, uint32[24] memory normal, uint16[15] memory modes, uint256[8] memory rtpPpm)
    {
        FmOdds memory o = _odds(oddsId_);
        luckBps = o.luckBps;
        for (uint256 i = 0; i < CELLS; i++) {
            normal[i] = _field(o.normal0, o.normal1, o.normal2, i);
        }
        for (uint256 i = 0; i < LUCK_MODES; i++) {
            modes[i] = uint16(o.modes >> (16 * i));
        }
        rtpPpm = _rtp(o);
    }

    function payoutOf(uint128[8] calldata bets, FmMode mode, uint32 lit) external pure returns (uint256) {
        return _payoutOf(bets, mode, lit);
    }

    // House money spin() locks for these bets is worstCase(bets) - their sum.
    function worstCase(uint128[8] calldata bets) external pure returns (uint256) {
        return _worstCase(bets);
    }

    // Symbol (0..7 as bets[], 8 = LUCK) and multiplier of each cell, for drawing the board.
    function board() external pure returns (uint8[24] memory symbols, uint8[24] memory multipliers) {
        for (uint256 c = 0; c < CELLS; c++) {
            symbols[c] = uint8(_symbol(c));
            multipliers[c] = uint8(_mult(c));
        }
    }

    // The draw's weight tables, for checking them against the page: normal stop per cell,
    // train first lamp per cell, lucky light per cell, and the LUCK modes Train..GrandSlam.
    function drawTables()
        external
        pure
        returns (uint32[24] memory normal, uint32[24] memory train, uint32[24] memory lucky, uint16[15] memory modes)
    {
        for (uint256 i = 0; i < CELLS; i++) {
            normal[i] = _field(NORMAL_0, NORMAL_1, NORMAL_2, i);
            train[i] = _field(TRAIN_0, TRAIN_1, TRAIN_2, i);
            lucky[i] = _field(LUCKY_0, LUCKY_1, LUCKY_2, i);
        }
        for (uint256 i = 0; i < LUCK_MODES; i++) {
            modes[i] = uint16(LUCK_MODE_WEIGHTS >> (16 * i));
        }
    }

    function spinCount() external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().nextSpinId;
    }

    function settleCursor() external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().settleCursor;
    }

    // The game balance (withdraw() pays it out).
    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    function delegateOf(address player) external view returns (address) {
        return FruitMachineStorageV2Lib.get().delegates[player];
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().houseBalance[token];
    }

    function minStake(address token) external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().minStakes[token];
    }

    function maxStakeCap(address token) external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().maxStakes[token];
    }

    function maxSymbolStake(address token) external view returns (uint256) {
        return FruitMachineStorageV2Lib.get().maxSymbolStakes[token];
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return FruitMachineStorageV2Lib.get().allowedTokens[token];
    }

    function isPaused() external view returns (bool) {
        return FruitMachineStorageV2Lib.get().paused;
    }

    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GAME_ID, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }

    // ========== Admin ==========

    // Allowing a token requires setMinStake and setMaxSymbolStake first: the symbol cap bounds
    // what a block producer who also plays can take per spin (SPEC §2.3, §4C.4).
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (allowed && s.minStakes[token] == 0) revert MinStakeNotSet(token);
        if (allowed && s.maxSymbolStakes[token] == 0) revert MaxSymbolStakeNotSet(token);
        s.allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function setMinStake(address token, uint256 minStake_) external onlyOwner {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        uint256 cap = s.maxStakes[token];
        if (minStake_ == 0 || (cap != 0 && minStake_ > cap)) revert InvalidMinStake();
        s.minStakes[token] = minStake_;
        emit MinStakeUpdated(token, minStake_);
    }

    // 0 removes the cap.
    function setMaxStake(address token, uint256 maxStake_) external onlyOwner {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (maxStake_ != 0 && maxStake_ < s.minStakes[token]) revert InvalidMaxStake();
        s.maxStakes[token] = maxStake_;
        emit MaxStakeUpdated(token, maxStake_);
    }

    // Required (never 0): a spin pays at most 200x its largest bet on one symbol.
    function setMaxSymbolStake(address token, uint256 maxSymbolStake_) external onlyOwner {
        if (maxSymbolStake_ == 0) revert InvalidMaxSymbolStake();
        FruitMachineStorageV2Lib.get().maxSymbolStakes[token] = maxSymbolStake_;
        emit MaxSymbolStakeUpdated(token, maxSymbolStake_);
    }

    function pause() external onlyOwner {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }
}
