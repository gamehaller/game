// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {Choice, RoundStatus, Outcome} from "./ScissorStonePaperStorage.sol";
import {
    ScissorStonePaperStorageV2,
    ScissorStonePaperStorageV2Lib,
    PlayerStateV2,
    RoundV2
} from "./ScissorStonePaperStorageV2.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion, GameIds} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";
import {IScissorStonePaperV1} from "./IScissorStonePaperV1.sol";

// Daemon-less scissor-stone-paper (see contract/src/SPEC.md §4), deployed behind a GameRouter.
// Same ABI as V1 plus the house-liquidity functions. Every round is the creator against
// the house (HOUSE = the router itself, address(this) under delegatecall):
// - createRound stakes `amount` from the creator and `amount` from houseBalance, seats
//   the house and turns the round Ready in the same transaction.
// - The house choice comes from the hash of the creation block (createBlock), which does
//   not exist yet when the creator commits:
//     houseChoice = 1 + uint256(keccak256(abi.encode(HOUSE_DOMAIN, blockhash(createBlock), id))) % 3
// - Anyone holding the creator's (choice, seed) may reveal for them, from the next block
//   on and while the createBlock hash is readable; that reveal settles the round.
// - The house always counts as revealed: a creator who does not reveal in time (deadline,
//   or the createBlock hash expired) loses the stake to the house. Nothing is refunded.
// Whatever the house wins (or gets back on a draw) returns to houseBalance, and so does the
// house rake on a creator win (SPEC D21): a share of the net win, at the rate locked in createRound.
// Fairness assumes the block producer does not play (it can grind the block hash).
contract ScissorStonePaperV2Impl is IScissorStonePaperV1, IGameVersion, PlayerAccessV2, TokenListV2, HouseRakeV2 {
    using SafeERC20 for IERC20;

    // This impl's release (SPEC §5.3). Bump it with every change and add the release to
    // admin-ui/tools/releases.json; tools/build-bytecode.sh refuses a mismatch.
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 3;
    uint16 internal constant VERSION_PATCH = 0;
    using EnumerableSet for EnumerableSet.UintSet;

    uint8 public constant MAX_PLAYERS = 2;
    uint64 public constant DEFAULT_REVEAL_WINDOW = 10 minutes;
    // The createBlock hash is readable for 256 blocks without EIP-2935 (12.8 min on a 3 s
    // chain); the window stays inside that. Past it the hash rule still applies.
    uint64 public constant MAX_REVEAL_WINDOW = 10 minutes;
    uint64 public constant DEFAULT_JOIN_WINDOW = 1 days;
    uint64 public constant MAX_JOIN_WINDOW = 7 days;
    uint32 public constant DEFAULT_MAX_PLAYER_ACTIVE_ROUNDS = 10;
    uint32 public constant MAX_PLAYER_ACTIVE_ROUNDS = 100;

    // Expired rounds createRound settles first, so the house stakes they hold come back.
    uint256 public constant SETTLE_PER_CREATE = 2;
    // Round ids createRound's lazy settlement looks at, at most (settled or not).
    uint256 private constant SCAN_PER_CREATE = 8;

    // Domain of the house choice hash; differs from every V1 domain.
    bytes32 public constant HOUSE_DOMAIN = keccak256("game.scissor-stone-paper.v2.house");
    // Commitment stored for the house seat: it never reveals, its choice is computed.
    bytes32 public constant HOUSE_COMMITMENT = keccak256("game.scissor-stone-paper.v2.house-commitment");

    // EIP-2935 block hash history (8191 blocks), where blockhash() stops at 256.
    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    // Stake "token" for the chain's native coin.
    address public constant NATIVE = address(0);
    // Gas forwarded with a native payout: enough for a smart-wallet receive(), too little
    // for a recipient to burn the block. A recipient that needs more is paid via withdraw().
    uint256 private constant NATIVE_PAYOUT_GAS = 50_000;

    uint256 private constant NOT_ENTERED = 1;
    uint256 private constant ENTERED = 2;

    error NotOwner();
    error AlreadyInitialized();
    error NotInitialized();
    error Reentrancy();
    error GamePaused();
    error GameAlreadyPaused();
    error GameNotPaused();
    error TokenNotAllowed(address token);
    error InvalidAmount();
    error InvalidDeadline();
    error InvalidRevealWindow();
    error InvalidJoinWindow();
    error StakeBelowMinimum(uint256 minStake);
    error MinStakeNotSet(address token);
    error InvalidMinStake();
    error TooManyActiveRounds(uint256 max);
    error InvalidMaxPlayerActiveRounds();
    error InvalidCommitment();
    error CommitmentAlreadyUsed();
    error UnsupportedToken();
    error RoundNotFound();
    error RoundNotOpen();
    error RoundNotReady();
    error JoinDeadlinePassed();
    error RevealDeadlinePassed();
    error AlreadyJoined();
    error NotPlayer();
    error AlreadyRevealed();
    error InvalidChoice();
    error CommitmentMismatch();
    error RoundNotExpired();
    error NotCreator();
    error NothingToWithdraw();
    error InvalidValue();
    error NativeTransferFailed();
    // Added in V2
    error InsufficientLiquidity(uint256 available, uint256 required);
    error InvalidRecipient();
    // Added in v1.0.2
    error StakeAboveMaximum(uint256 maxStake);
    error InvalidMaxStake();

    // Added in V2 (same signatures as IGuessCoinV1)
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    // Added in v1.0.2
    event MaxStakeUpdated(address indexed token, uint256 maxStake);

    modifier onlyOwner() {
        if (msg.sender != _getProxyStorage().owner) revert NotOwner();
        _;
    }

    // Every state-changing game flow calls the stake token, so all of them take this guard.
    modifier nonReentrant() {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    // Only gates new stakes: rounds already running can always be revealed or expired.
    modifier whenAcceptingStakes() {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        _;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return ScissorStonePaperStorageV2Lib.getV2().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return ScissorStonePaperStorageV2Lib.getV2().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return ScissorStonePaperStorageV2Lib.getV2().rake;
    }

    function _checkOwner() internal view override(PlayerAccessV2, HouseRakeV2) onlyOwner {}

    function _getProxyStorage() internal pure returns (GameProxyStorage storage s) {
        bytes32 slot = GAME_PROXY_STORAGE_SLOT;
        assembly {
            s.slot := slot
        }
    }

    // ========== Initialization ==========

    // Caller is unrestricted: admin is always the router's proxy owner, so front-running is harmless.
    function initialize() external {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
        s.revealWindow = DEFAULT_REVEAL_WINDOW;
        emit RevealWindowUpdated(DEFAULT_REVEAL_WINDOW);
    }

    // ========== Game ==========

    // Opens a round against the house: settles up to SETTLE_PER_CREATE expired rounds,
    // then takes the house stake from houseBalance (InsufficientLiquidity if short,
    // before the creator pays anything). The round is Ready when this returns.
    function createRound(address token, uint256 amount, uint64 deadline, bytes32 commitment)
        external
        payable
        whenAcceptingStakes
        nonReentrant
        returns (uint256 id)
    {
        _checkAccess(msg.sender);
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        _checkCreate(s, token, amount, deadline);
        _freeActiveSlot(s);

        _settleOldest(s);

        uint256 available = s.houseBalance[token];
        if (available < amount) revert InsufficientLiquidity(available, amount);
        s.houseBalance[token] = available - amount;

        id = ++s.nextRoundId;
        RoundV2 storage r = s.rounds[id];
        r.creator = msg.sender;
        r.token = token;
        r.amount = amount;
        r.deadline = deadline;
        r.maxPlayers = MAX_PLAYERS;
        r.status = RoundStatus.Ready;
        r.createBlock = uint64(block.number);
        r.revealDeadline = uint64(block.timestamp) + s.revealWindow;
        HouseRakeLib.lock(s.rake, id, token);
        s.activeRounds.add(id);
        _addPlayer(id, r, msg.sender, commitment);
        // The house seat: no duplicate check, not indexed in playerActiveRounds.
        r.playerStates[address(this)].commitment = HOUSE_COMMITMENT;
        r.players.push(address(this));

        _pullStake(token, msg.sender, amount);
        emit RoundCreated(id, msg.sender, MAX_PLAYERS, token, amount);
        emit RoundBetPlaced(id, address(this), token, amount, HOUSE_COMMITMENT);
        emit RoundReady(id);
    }

    // V2 rounds are Ready from creation: nothing is ever Open.
    function joinRound(uint256 id, bytes32 commitment) external payable whenAcceptingStakes nonReentrant {
        _getRound(id);
        commitment; // unused: kept so the ABI matches V1 (parameter names are part of it)
        revert RoundNotOpen();
    }

    // Anyone holding the creator's (choice, seed) may reveal for them; the commitment is
    // checked against the creator, the event names the creator, and the pot goes to the
    // creator. Needs a block after createBlock whose hash is still readable. The house
    // choice is computed on the spot and the round settles.
    function reveal(uint256 id, Choice choice, bytes32 seed) external nonReentrant {
        RoundV2 storage r = _getRound(id);
        if (r.status != RoundStatus.Ready) revert RoundNotReady();
        if (block.timestamp > r.revealDeadline) revert RevealDeadlinePassed();
        bytes32 entropy = _houseEntropy(r);
        if (entropy == bytes32(0)) revert RevealDeadlinePassed();

        address creator = r.creator;
        PlayerStateV2 storage p = r.playerStates[creator];
        if (p.choice != Choice.None) revert AlreadyRevealed();
        if (choice == Choice.None) revert InvalidChoice();
        if (_computeCommitment(creator, choice, seed) != p.commitment) revert CommitmentMismatch();

        p.choice = choice;
        r.revealCount++;
        emit RoundRevealed(id, creator, choice);

        _revealHouse(id, r, entropy);
        _settle(id, r);
    }

    // Callable by anyone once the creator can no longer reveal: past revealDeadline, or
    // the createBlock hash has expired. The house wins.
    function settleExpired(uint256 id) external nonReentrant {
        if (!_settleIfExpired(id, _getRound(id))) revert RoundNotExpired();
    }

    // Batch form of settleExpired, fed by getUnsettledRounds(). Rounds that are not (or
    // no longer) expired are skipped rather than reverting.
    function settleRounds(uint256[] calldata ids) external nonReentrant returns (uint256 settled) {
        mapping(uint256 => RoundV2) storage rounds = ScissorStonePaperStorageV2Lib.getV2().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_settleIfExpired(ids[i], rounds[ids[i]])) settled++;
        }
    }

    // V2 rounds are never Open, so there is nothing to cancel.
    function cancelRound(uint256 id) external nonReentrant {
        RoundV2 storage r = _getRound(id);
        if (msg.sender != r.creator) revert NotCreator();
        revert RoundNotOpen();
    }

    function withdraw(address token) external nonReentrant {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        uint256 amount = s.pendingWithdrawals[token][msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        s.pendingWithdrawals[token][msg.sender] = 0;
        _send(token, msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
    }

    // ========== House liquidity ==========

    // Anyone may add house money. Plain ERC20 transfers to the router do not count.
    function fundHouse(address token, uint256 amount) external payable nonReentrant {
        if (amount == 0) revert InvalidAmount();
        _pullStake(token, msg.sender, amount);
        ScissorStonePaperStorageV2Lib.getV2().houseBalance[token] += amount;
        emit HouseFunded(msg.sender, token, amount);
    }

    // Only houseBalance can leave: stakes of running rounds and parked payouts are not in it.
    function withdrawHouse(address token, uint256 amount, address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert InvalidRecipient();
        if (amount == 0) revert InvalidAmount();
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        uint256 available = s.houseBalance[token];
        if (amount > available) revert InsufficientLiquidity(available, amount);
        s.houseBalance[token] = available - amount;
        _send(token, to, amount);
        emit HouseWithdrawn(to, token, amount);
    }

    // ========== Internals ==========

    function _getRound(uint256 id) internal view returns (RoundV2 storage r) {
        r = ScissorStonePaperStorageV2Lib.getV2().rounds[id];
        if (r.status == RoundStatus.None) revert RoundNotFound();
    }

    // createRound's checks on the creator, as in V1.
    function _checkCreate(ScissorStonePaperStorageV2 storage s, address token, uint256 amount, uint64 deadline)
        internal
        view
    {
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);
        if (amount == 0) revert InvalidAmount();
        uint256 minStake_ = s.minStakes[token];
        if (minStake_ == 0) revert MinStakeNotSet(token);
        if (amount < minStake_) revert StakeBelowMinimum(minStake_);
        uint256 maxStake_ = s.maxStakes[token];
        if (maxStake_ != 0 && amount > maxStake_) revert StakeAboveMaximum(maxStake_);
        if (deadline <= block.timestamp || deadline - block.timestamp > _maxJoinWindow(s)) revert InvalidDeadline();
    }

    // V1's per-player cap, but a creator at the cap first settles their own expired
    // rounds (V1's daemon sweep used to do this), so abandoned rounds cannot lock them
    // out. Settling only removes rounds the creator already lost by not revealing; the
    // scan is bounded by the set, i.e. by the cap.
    function _freeActiveSlot(ScissorStonePaperStorageV2 storage s) internal {
        uint32 maxActive = _maxPlayerActiveRounds(s);
        EnumerableSet.UintSet storage mine = s.playerActiveRounds[msg.sender];
        uint256 i;
        while (mine.length() >= maxActive && i < mine.length()) {
            uint256 id = mine.at(i);
            // A settled round is swap-and-popped out, so index i now holds another id.
            if (!_settleIfExpired(id, s.rounds[id])) i++;
        }
        if (mine.length() >= maxActive) revert TooManyActiveRounds(maxActive);
    }

    // Lazy settlement for createRound: walks round ids from settleCursor, skipping rounds
    // already settled and settling expired ones, until it meets a round still running
    // (rounds behind it were created later), has settled SETTLE_PER_CREATE rounds, or has
    // looked at SCAN_PER_CREATE ids. Each create advances by up to SCAN_PER_CREATE ids
    // while adding one, so the cursor keeps up with new rounds.
    function _settleOldest(ScissorStonePaperStorageV2 storage s) internal {
        uint256 id = s.settleCursor;
        if (id == 0) id = 1;
        uint256 last = s.nextRoundId;
        uint256 settled;
        for (uint256 steps = 0; steps < SCAN_PER_CREATE && id <= last; steps++) {
            RoundV2 storage r = s.rounds[id];
            if (r.status == RoundStatus.Ready) {
                if (settled == SETTLE_PER_CREATE || !_settleIfExpired(id, r)) break;
                settled++;
            }
            id++;
        }
        s.settleCursor = id;
    }

    // Hash of createBlock, 0 while it is the current block or once it has expired.
    function _houseEntropy(RoundV2 storage r) internal view returns (bytes32) {
        return _blockHash(r.createBlock);
    }

    // The creator can no longer reveal. Never true in createBlock itself: its hash is
    // not known yet there, which is not the same as expired.
    function _isExpired(RoundV2 storage r) internal view returns (bool) {
        if (r.status != RoundStatus.Ready || block.number <= r.createBlock) return false;
        return block.timestamp > r.revealDeadline || _houseEntropy(r) == bytes32(0);
    }

    // The creator did not reveal in time, so the house wins. While the createBlock hash
    // is readable the house choice is still computed and recorded; once it has expired
    // the house choice stays None.
    function _settleIfExpired(uint256 id, RoundV2 storage r) internal returns (bool) {
        if (!_isExpired(r)) return false;
        bytes32 entropy = _houseEntropy(r);
        if (entropy != bytes32(0)) _revealHouse(id, r, entropy);
        _settle(id, r);
        return true;
    }

    function _revealHouse(uint256 id, RoundV2 storage r, bytes32 entropy) internal {
        Choice houseChoice = _houseChoice(entropy, id);
        r.playerStates[address(this)].choice = houseChoice;
        r.revealCount++;
        emit RoundRevealed(id, address(this), houseChoice);
    }

    function _houseChoice(bytes32 entropy, uint256 id) internal pure returns (Choice) {
        return Choice(1 + uint256(keccak256(abi.encode(HOUSE_DOMAIN, entropy, id))) % 3);
    }

    // Commitments are tracked per player, so a front-run copy cannot block this one.
    function _addPlayer(uint256 id, RoundV2 storage r, address player, bytes32 commitment) internal {
        if (commitment == bytes32(0)) revert InvalidCommitment();
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        mapping(bytes32 => bool) storage used = s.playerCommitmentUsed[player];
        if (used[commitment]) revert CommitmentAlreadyUsed();
        used[commitment] = true;
        s.playerActiveRounds[player].add(id);
        r.playerStates[player].commitment = commitment;
        r.players.push(player);
    }

    // Decides a round. A creator who did not reveal loses to the house; otherwise the
    // beating choice takes the pot and equal choices are a draw. The house share goes
    // back to houseBalance; only the creator is paid out. A creator win is raked (SPEC D21):
    // the creator gets pot - rake (recorded as their payout), the rake stays in houseBalance.
    function _settle(uint256 id, RoundV2 storage r) internal {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        address creator = r.creator;
        PlayerStateV2 storage a = r.playerStates[creator];
        PlayerStateV2 storage h = r.playerStates[address(this)];
        uint256 pot = r.amount * MAX_PLAYERS;

        r.status = RoundStatus.Settled;
        s.activeRounds.remove(id);
        s.playerActiveRounds[creator].remove(id);
        if (a.choice == Choice.None) {
            // Reveal timeout: the house always counts as revealed.
            a.outcome = Outcome.Lost;
            h.outcome = Outcome.Won;
            h.payout = pot;
            r.winningChoice = h.choice;
        } else if (a.choice == h.choice) {
            a.outcome = Outcome.Draw;
            h.outcome = Outcome.Draw;
            a.payout = r.amount;
            h.payout = r.amount;
        } else {
            bool aWins = _beats(a.choice, h.choice);
            PlayerStateV2 storage winner = aWins ? a : h;
            (aWins ? h : a).outcome = Outcome.Lost;
            winner.outcome = Outcome.Won;
            winner.payout = pot;
            r.winningChoice = winner.choice;
        }
        emit RoundSettled(id, r.winningChoice, pot);

        uint256 rake = HouseRakeLib.take(s.rake, id, creator, r.token, r.amount, a.payout);
        a.payout -= rake;
        s.houseBalance[r.token] += h.payout + rake;
        _payout(id, r.token, creator, a.payout);
    }

    // Native stakes must come as exactly msg.value; ERC20 stakes must not carry any value
    // and must arrive in full, so fee-on-transfer tokens cannot shrink the pot.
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
    // native coin, must not block settlement, so a failed push is parked for withdraw().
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
            ScissorStonePaperStorageV2Lib.getV2().pendingWithdrawals[token][to] += amount;
            emit PayoutDeferred(id, to, token, amount);
        }
    }

    // Hash of block n, 0 if unknown: n is the current block (not mined yet) or older than
    // the history. blockhash() covers the last 256 blocks; past that the EIP-2935 history
    // contract covers 8191, on chains that have it (it reverts outside its range).
    function _blockHash(uint256 n) internal view returns (bytes32 h) {
        h = blockhash(n);
        if (h != 0 || n >= block.number || BLOCK_HASH_HISTORY.code.length == 0) return h;
        (bool ok, bytes memory data) = BLOCK_HASH_HISTORY.staticcall{gas: 10_000}(abi.encode(n));
        if (ok && data.length == 32) h = abi.decode(data, (bytes32));
    }

    // Rock(1) beats Scissors(3), Paper(2) beats Rock(1), Scissors(3) beats Paper(2).
    function _beats(Choice x, Choice y) internal pure returns (bool) {
        return (uint8(x) + 3 - uint8(y)) % 3 == 1;
    }

    // Bound to this chain, this router (address(this) under delegatecall) and the player,
    // so a commitment cannot be replayed by another player or on another deployment.
    function _computeCommitment(address player, Choice choice, bytes32 seed) internal view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), player, uint8(choice), seed));
    }

    function _maxJoinWindow(ScissorStonePaperStorageV2 storage s) internal view returns (uint64) {
        return s.maxJoinWindow == 0 ? DEFAULT_JOIN_WINDOW : s.maxJoinWindow;
    }

    function _maxPlayerActiveRounds(ScissorStonePaperStorageV2 storage s) internal view returns (uint32) {
        return s.maxPlayerActiveRounds == 0 ? DEFAULT_MAX_PLAYER_ACTIVE_ROUNDS : s.maxPlayerActiveRounds;
    }

    // ========== Views ==========

    function computeCommitment(address player, Choice choice, bytes32 seed) external view returns (bytes32) {
        if (choice == Choice.None) revert InvalidChoice();
        return _computeCommitment(player, choice, seed);
    }

    function getRoundStatus(uint256 id) external view returns (RoundView memory v) {
        RoundV2 storage r = _getRound(id);
        v.id = id;
        v.creator = r.creator;
        v.token = r.token;
        v.amount = r.amount;
        v.deadline = r.deadline;
        v.revealDeadline = r.revealDeadline;
        v.maxPlayers = r.maxPlayers;
        v.playerCount = uint8(r.players.length);
        v.revealCount = r.revealCount;
        v.status = r.status;
        v.winningChoice = r.winningChoice;
        v.players = r.players;
    }

    // Outcome is None until the round is settled, and for non-players. The house is
    // address(this) (the router).
    function getRoundResult(uint256 id, address player)
        external
        view
        returns (Outcome outcome, Choice choice, uint256 payout)
    {
        PlayerStateV2 storage p = _getRound(id).playerStates[player];
        return (p.outcome, p.choice, p.payout);
    }

    function getRoundCommitment(uint256 id, address player) external view returns (bytes32) {
        return _getRound(id).playerStates[player].commitment;
    }

    // Expired rounds that settleExpired / settleRounds would close right now, among
    // activeRounds[offset, offset + limit). total is activeRounds' length.
    function getUnsettledRounds(uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, uint256 total)
    {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        total = s.activeRounds.length();
        uint256 end = offset >= total ? offset : (limit > total - offset ? total : offset + limit);
        ids = new uint256[](end - offset);
        uint256 n;
        for (uint256 i = offset; i < end; i++) {
            uint256 id = s.activeRounds.at(i);
            if (_isExpired(s.rounds[id])) ids[n++] = id;
        }
        assembly {
            mstore(ids, n)
        }
    }

    // Rounds still Ready. Unbounded: prefer activeRoundsCount / getUnsettledRounds.
    function getActiveRounds() external view returns (uint256[] memory) {
        return ScissorStonePaperStorageV2Lib.getV2().activeRounds.values();
    }

    // Ready rounds the player created. The house (the router) is not indexed: use
    // getActiveRounds for every running round.
    function getPlayerActiveRounds(address player) external view returns (uint256[] memory) {
        return ScissorStonePaperStorageV2Lib.getV2().playerActiveRounds[player].values();
    }

    function getPlayerActiveRoundsPage(address player, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, uint256 total)
    {
        EnumerableSet.UintSet storage set = ScissorStonePaperStorageV2Lib.getV2().playerActiveRounds[player];
        total = set.length();
        uint256 end = offset >= total ? offset : (limit > total - offset ? total : offset + limit);
        ids = new uint256[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            ids[i - offset] = set.at(i);
        }
    }

    function activeRoundsCount() external view returns (uint256) {
        return ScissorStonePaperStorageV2Lib.getV2().activeRounds.length();
    }

    function roundCount() external view returns (uint256) {
        return ScissorStonePaperStorageV2Lib.getV2().nextRoundId;
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return ScissorStonePaperStorageV2Lib.getV2().pendingWithdrawals[token][account];
    }

    // House money not staked in a running round: what createRound can stake against.
    function availableLiquidity(address token) external view returns (uint256) {
        return ScissorStonePaperStorageV2Lib.getV2().houseBalance[token];
    }

    // Largest amount createRound accepts right now (the house matches it 1:1). Lazy
    // settlement inside createRound may free more.
    // Never above the owner's cap (setMaxStake).
    function maxStake(address token) external view returns (uint256) {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        uint256 available = s.houseBalance[token];
        uint256 cap = s.maxStakes[token];
        return cap != 0 && cap < available ? cap : available;
    }

    // ========== Admin ==========

    // token = NATIVE (address(0)) allows staking the native coin.
    // Allowing a token requires setMinStake(token, ...) first.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (allowed && s.minStakes[token] == 0) revert MinStakeNotSet(token);
        s.allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return ScissorStonePaperStorageV2Lib.getV2().allowedTokens[token];
    }

    // Applies to rounds created afterwards; running reveal deadlines stay as they are.
    function setRevealWindow(uint64 revealWindow_) external onlyOwner {
        if (revealWindow_ == 0 || revealWindow_ > MAX_REVEAL_WINDOW) revert InvalidRevealWindow();
        ScissorStonePaperStorageV2Lib.getV2().revealWindow = revealWindow_;
        emit RevealWindowUpdated(revealWindow_);
    }

    function revealWindow() external view returns (uint64) {
        return ScissorStonePaperStorageV2Lib.getV2().revealWindow;
    }

    // Kept from V1: bounds createRound's (unused) deadline argument.
    function setMaxJoinWindow(uint64 maxJoinWindow_) external onlyOwner {
        if (maxJoinWindow_ == 0 || maxJoinWindow_ > MAX_JOIN_WINDOW) revert InvalidJoinWindow();
        ScissorStonePaperStorageV2Lib.getV2().maxJoinWindow = maxJoinWindow_;
        emit JoinWindowUpdated(maxJoinWindow_);
    }

    function maxJoinWindow() external view returns (uint64) {
        return _maxJoinWindow(ScissorStonePaperStorageV2Lib.getV2());
    }

    function setMinStake(address token, uint256 minStake_) external onlyOwner {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (minStake_ == 0) revert InvalidMinStake();
        // Nor may minStake rise above a set cap (v1.0.2).
        uint256 cap = s.maxStakes[token];
        if (cap != 0 && minStake_ > cap) revert InvalidMinStake();
        s.minStakes[token] = minStake_;
        emit MinStakeUpdated(token, minStake_);
    }

    // Per-token cap on createRound's stake (base bet); 0 removes the cap. Applies to
    // rounds created afterwards. Fairness rests on the block producer not playing
    // (SPEC §2.3); this bounds the loss per round if one does.
    // A nonzero cap may not be below the token's minStake (no stake would fit).
    function setMaxStake(address token, uint256 maxStake_) external onlyOwner {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (maxStake_ != 0 && maxStake_ < s.minStakes[token]) revert InvalidMaxStake();
        s.maxStakes[token] = maxStake_;
        emit MaxStakeUpdated(token, maxStake_);
    }

    // The owner's cap alone (0 = none); maxStake(token) also reflects the house balance.
    function maxStakeCap(address token) external view returns (uint256) {
        return ScissorStonePaperStorageV2Lib.getV2().maxStakes[token];
    }

    function minStake(address token) external view returns (uint256) {
        return ScissorStonePaperStorageV2Lib.getV2().minStakes[token];
    }

    function setMaxPlayerActiveRounds(uint32 maxPlayerActiveRounds_) external onlyOwner {
        if (maxPlayerActiveRounds_ == 0 || maxPlayerActiveRounds_ > MAX_PLAYER_ACTIVE_ROUNDS) {
            revert InvalidMaxPlayerActiveRounds();
        }
        ScissorStonePaperStorageV2Lib.getV2().maxPlayerActiveRounds = maxPlayerActiveRounds_;
        emit MaxPlayerActiveRoundsUpdated(maxPlayerActiveRounds_);
    }

    function maxPlayerActiveRounds() external view returns (uint32) {
        return _maxPlayerActiveRounds(ScissorStonePaperStorageV2Lib.getV2());
    }

    function pause() external onlyOwner {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        ScissorStonePaperStorageV2 storage s = ScissorStonePaperStorageV2Lib.getV2();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }

    function isPaused() external view returns (bool) {
        return ScissorStonePaperStorageV2Lib.getV2().paused;
    }

    // version - which game this impl is and its release; GameRouterV2 only upgrades
    // between impls of the same game.
    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GameIds.SCISSOR_STONE_PAPER, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }
}
