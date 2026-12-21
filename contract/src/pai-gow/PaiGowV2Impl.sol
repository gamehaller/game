// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {
    RoundStatus,
    BetOutcome,
    Round,
    Bet,
    TokenTotals,
    PaiGowStorageV2,
    PaiGowStorageV2Lib
} from "./PaiGowStorageV2.sol";
import {GameProxyStorage, GAME_PROXY_STORAGE_SLOT} from "../GameProxyStorage.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";
import {IPaiGowV2, PAI_GOW_GAME_ID} from "./IPaiGowV2.sol";

// Pai gow (小牌九) against the house without an operator (contract/src/SPEC.md §3, §3.8).
// The round life cycle is SicBoV2Impl's: the first bet opens a round, anyone locks it once
// betting closes, the lock block's hash deals the tiles, rounds advance lazily, a lock
// block whose hash is gone forfeits the round (every bet lost, SPEC D2), winners claim.
//
// Rules follow the prototype:
// 32 tiles, two each to player and banker, no arranging; a pair beats any non-pair
// (至尊寶 highest, then pairs by rank); otherwise the last digit of the pip sum, 丁三 and
// 二四 counting 3 or 6 (whichever is better); equal points go to the higher top tile;
// 0 points or an exact tie go to the banker. One bet type: the player hand, paid 2x.
//
// Tile ids are the prototype's deck order, two copies each:
//   0-1 天(6,6)  2-3 地(1,1)  4-5 人(4,4)  6-7 和(1,3)  8-9 梅(5,5)  10-11 長三(3,3)
//   12-13 板凳(2,2)  14-15 斧頭(5,6)  16-17 紅頭十(4,6)  18-19 高腳七(1,6)  20-21 銅錘六(1,5)
//   22 雜九(3,6) 23 雜九(4,5)  24 雜八(2,6) 25 雜八(3,5)  26 雜七(2,5) 27 雜七(3,4)
//   28 雜五(1,4) 29 雜五(2,3)  30 丁三(1,2)  31 二四(2,4)
// so a tile's pair is id >> 1 and its rank (15 for 天 ... 1 for 雜五, 0 for 丁三 / 二四)
// is 15 - (id >> 1).
contract PaiGowV2Impl is IPaiGowV2, IGameVersion, PlayerAccessV2, TokenListV2, HouseRakeV2 {
    using SafeERC20 for IERC20;

    // This impl's release (SPEC §5.3).
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 3;
    uint16 internal constant VERSION_PATCH = 0;

    uint32 public constant BPS = 10_000;
    uint32 public constant DEFAULT_MULTIPLIER_BPS = 20_000;
    uint64 public constant DEFAULT_BET_CUTOFF = 5 seconds;
    uint64 public constant MAX_BET_CUTOFF = 1 minutes;
    uint64 public constant DEFAULT_ROUND_DURATION = 30 seconds;
    uint64 public constant MAX_ROUND_DURATION = 1 days;
    // Open rounds placeBet advances (lock or reveal) before its bet, oldest first.
    uint256 internal constant ADVANCE_PER_BET = 2;
    // Round ids placeBet looks at per call, final ones skipped included.
    uint256 internal constant ADVANCE_SCAN = 8;

    // Of the 215,760 equally likely deals (32·31/2 player hands × 30·29/2 banker hands),
    // the player wins 106,736, the banker 106,736, and 2,288 are banker-win ties (0 points
    // or identical strength). House edge at 2x: 1 - 2·106736/215760 = 143/13485 ≈ 1.06%.
    uint256 internal constant DEALS = 215_760;
    uint256 internal constant PLAYER_WINNING_DEALS = 106_736;

    // EIP-2935 block hash history (8191 blocks), where blockhash() stops at 256.
    address internal constant BLOCK_HASH_HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    bytes32 public constant RESULT_DOMAIN = keccak256("game.pai-gow.result");

    // Pip total of each tile, 4 bits per id (id 0 lowest). 丁三 (30) and 二四 (31) are
    // stored as 3 and 6 but always count as whichever of 3 or 6 is better.
    uint256 internal constant PIPS = 0x63557788996677aabb4466aa448822cc;
    uint256 internal constant TILES = 32;
    uint256 internal constant SUPREME = 15; // pair id of 丁三 / 二四
    // handScore: a pair scores PAIR_SCORE + its rank (至尊寶 16), above every non-pair.
    uint16 internal constant PAIR_SCORE = 256;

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
    error BetBelowMin(uint256 minBet);
    error BetAboveMax(uint256 maxBet);
    error InvalidBetLimits();
    error InvalidTile();
    error InvalidDuration();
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
    error RoundNotExpired();
    error InsufficientLiquidity(uint256 available, uint256 required);
    error NothingToWithdraw();
    error InvalidValue();
    error UnsupportedToken();
    error NativeTransferFailed();
    error BetNotFound();

    modifier onlyOwner() {
        if (msg.sender != _getProxyStorage().owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (s.reentrancyStatus == ENTERED) revert Reentrancy();
        s.reentrancyStatus = ENTERED;
        _;
        s.reentrancyStatus = NOT_ENTERED;
    }

    // Only gates new bets (and so new rounds): running rounds can always be locked,
    // revealed and claimed.
    modifier whenAcceptingBets() {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (!s.initialized) revert NotInitialized();
        if (s.paused) revert GamePaused();
        _;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return PaiGowStorageV2Lib.get().access;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return PaiGowStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return PaiGowStorageV2Lib.get().rake;
    }

    function _checkOwner() internal view override(PlayerAccessV2, HouseRakeV2) onlyOwner {}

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
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
        s.betCutoff = DEFAULT_BET_CUTOFF;
        s.roundDuration = DEFAULT_ROUND_DURATION;
        s.multiplierBps = DEFAULT_MULTIPLIER_BPS;
        s.openHead = 1;
        emit MultiplierUpdated(DEFAULT_MULTIPLIER_BPS);
        emit BetCutoffUpdated(DEFAULT_BET_CUTOFF);
        emit RoundDurationUpdated(DEFAULT_ROUND_DURATION);
    }

    // ========== Game ==========

    // A bet on the player hand. roundId is the round taking bets, or nextRoundId + 1
    // (getCurrentRound's virtual round) when none is: that opens it. Older rounds are
    // advanced first, so a reveal that releases house money can make room for this bet.
    function placeBet(uint256 roundId, address token, uint256 amount)
        external
        payable
        whenAcceptingBets
        nonReentrant
        returns (uint256 betId)
    {
        _checkAccess(msg.sender);
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        _advanceOldest(s);
        Round storage r = s.rounds[roundId];
        if (r.status == RoundStatus.None) {
            if (roundId != s.nextRoundId + 1 || _acceptingRound(s) != 0) revert RoundNotFound();
            _openRound(s, roundId, r);
        }
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (block.timestamp >= r.betDeadline) revert BettingClosed();
        if (!s.allowedTokens[token]) revert TokenNotAllowed(token);
        if (amount == 0) revert InvalidAmount();
        if (amount < s.minBet[token]) revert BetBelowMin(s.minBet[token]);
        uint256 maxBet = s.maxBet[token];
        if (maxBet != 0 && amount > maxBet) revert BetAboveMax(maxBet);

        TokenTotals storage t = r.totals[token];
        if (t.amount == 0) r.tokens.push(token);
        betId = ++s.nextBetId;
        // The house rake (SPEC D21) comes off the payout now, so the reservation is the raked one.
        uint256 payout = HouseRakeLib.quote(s.rake, betId, token, amount, s.multiplierBps);
        t.amount += amount;
        t.payout += payout;

        s.bets[betId] =
            Bet({player: msg.sender, claimed: false, token: token, roundId: roundId, amount: amount, payout: payout});
        r.betIds.push(betId);
        s.playerBets[msg.sender].push(betId);
        emit BetPlaced(betId, roundId, msg.sender, token, amount, payout);

        _pullStake(token, msg.sender, amount);
        // Reverts the whole transaction, round opening included, if the house cannot back it.
        _reserve(t, token, amount, payout);
    }

    // Anyone may lock once betting has closed, with no deadline: until it is locked the
    // deal does not exist, so a late lock reveals nothing.
    function lock(uint256 id) external {
        Round storage r = _getRound(id);
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (r.lockBlock != 0) revert AlreadyLocked();
        if (block.timestamp < r.betDeadline) revert BettingStillOpen();
        _lock(id, r);
    }

    // Anyone may reveal from revealTime, in a later block than lock(). A lock block whose
    // hash is no longer readable forfeits the round.
    function reveal(uint256 id) external {
        Round storage r = _getRound(id);
        if (r.status != RoundStatus.Open) revert RoundNotOpen();
        if (block.timestamp < r.revealTime) revert RevealTooEarly();
        if (r.lockBlock == 0) revert NotLocked();
        if (block.number <= r.lockBlock) revert EntropyUnavailable();
        _reveal(id, r);
    }

    // Advances the round one step (lock, or reveal / forfeit); reverts if it has none.
    function expireRound(uint256 id) external {
        if (!_advance(id, _getRound(id))) revert RoundNotExpired();
    }

    // Batch form, fed by getExpiredRounds(): counts the rounds advanced, skips the rest.
    function expireRounds(uint256[] calldata ids) external returns (uint256 expired) {
        mapping(uint256 => Round) storage rounds = PaiGowStorageV2Lib.get().rounds;
        for (uint256 i = 0; i < ids.length; i++) {
            if (_advance(ids[i], rounds[ids[i]])) expired++;
        }
    }

    // Advances each bet's round first, then pays the winners among betIds, always to the
    // bet's player, so anyone may claim on a player's behalf. Lost, unknown, already
    // claimed and not-yet-final bets are skipped.
    function claim(uint256[] calldata betIds) external nonReentrant returns (uint256 claimed) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        for (uint256 i = 0; i < betIds.length; i++) {
            Bet storage b = s.bets[betIds[i]];
            if (b.player == address(0) || b.claimed) continue;
            Round storage r = s.rounds[b.roundId];
            _advance(b.roundId, r);
            if (_outcome(r) != BetOutcome.Won) continue;

            uint256 paid = b.payout;
            b.claimed = true;
            r.owedBets--;
            r.totals[b.token].reserved -= paid;
            s.reserved[b.token] -= paid;
            emit BetClaimed(betIds[i], b.roundId, b.player, paid);
            HouseRakeLib.claimed(s.rake, betIds[i], b.player, b.token);
            _payout(betIds[i], b.token, b.player, paid);
            claimed++;
        }
    }

    function withdraw(address token) external nonReentrant {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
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
        r = PaiGowStorageV2Lib.get().rounds[id];
        if (r.status == RoundStatus.None) revert RoundNotFound();
    }

    // The round taking bets, 0 if none. Only the latest can be.
    function _acceptingRound(PaiGowStorageV2 storage s) internal view returns (uint256 id) {
        id = s.nextRoundId;
        Round storage r = s.rounds[id];
        if (r.status != RoundStatus.Open || block.timestamp >= r.betDeadline) return 0;
    }

    // The times of a round opened now; also what getCurrentRound shows for the virtual round.
    function _schedule(PaiGowStorageV2 storage s) internal view returns (uint64 betDeadline, uint64 revealTime) {
        uint64 cutoff = s.betCutoff;
        uint64 duration = _roundDuration(s);
        if (duration <= cutoff) revert InvalidDuration();
        revealTime = uint64(block.timestamp) + duration;
        betDeadline = revealTime - cutoff;
    }

    function _openRound(PaiGowStorageV2 storage s, uint256 id, Round storage r) internal {
        (uint64 betDeadline, uint64 revealTime) = _schedule(s);
        s.nextRoundId = id;
        r.betDeadline = betDeadline;
        r.revealTime = revealTime;
        r.status = RoundStatus.Open;
        emit RoundOpened(id, betDeadline, revealTime);
    }

    // Advances up to ADVANCE_PER_BET Open rounds from the oldest, stopping at the first one
    // with nothing to do (SPEC §3.5).
    function _advanceOldest(PaiGowStorageV2 storage s) internal {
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

    function _canAdvance(Round storage r) internal view returns (bool) {
        if (r.status != RoundStatus.Open) return false;
        if (r.lockBlock == 0) return block.timestamp >= r.betDeadline;
        return block.number > r.lockBlock && block.timestamp >= r.revealTime;
    }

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

    // Caller checked: Open, locked in an earlier block, revealTime reached. Every bet is on
    // the player hand, so the round either owes all its payouts or none of them.
    function _reveal(uint256 id, Round storage r) internal {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        bytes32 entropy = _blockHash(r.lockBlock);
        r.status = RoundStatus.Revealed;
        s.revealedRounds.push(id);
        bool won;
        if (entropy != 0) {
            uint8[4] memory tiles = _computeTiles(entropy);
            won = _playerWins(tiles);
            r.entropy = entropy;
            r.tiles = tiles;
            r.playerWins = won;
            if (won) r.owedBets = r.betIds.length;
            emit RoundRevealed(id, entropy, tiles, won);
        } else {
            // Forfeit: entropy, tiles and playerWins stay 0, every bet Lost.
            emit RoundForfeited(id);
        }
        if (won) return;
        for (uint256 i = 0; i < r.tokens.length; i++) {
            TokenTotals storage t = r.totals[r.tokens[i]];
            s.reserved[r.tokens[i]] -= t.reserved;
            t.reserved = 0;
        }
    }

    // ========== Tiles ==========

    // Four distinct tiles, uniformly over the 32·31·30·29 ordered deals: successive mixed-
    // radix digits of the hash (base 32, 31, 30, 29) each pick among the tiles still in
    // the deck, in id order. h % n on a 256-bit h is biased by ~2^-251.
    function _computeTiles(bytes32 entropy) internal pure returns (uint8[4] memory) {
        return _dealFromHash(uint256(keccak256(abi.encodePacked(RESULT_DOMAIN, entropy))));
    }

    function _dealFromHash(uint256 h) internal pure returns (uint8[4] memory tiles) {
        uint256 used;
        for (uint256 i = 0; i < 4; i++) {
            uint256 n = TILES - i;
            uint256 k = h % n;
            h /= n;
            uint256 id;
            while (true) {
                if (used & (1 << id) == 0) {
                    if (k == 0) break;
                    k--;
                }
                id++;
            }
            used |= 1 << id;
            tiles[i] = uint8(id);
        }
    }

    // The hand's strength; higher wins, equal goes to the banker:
    //   pair:      256 + rank of the pair (至尊寶 = 16, 天 = 15 ... 雜五 = 1)
    //   non-pair:  points * 16 + rank of the higher tile, or 0 for 0 points
    // so pairs beat every non-pair, 0 points loses to everything (and ties 0 points), and
    // equal points compare only the higher tile, as in the prototype.
    function _handScore(uint256 a, uint256 b) internal pure returns (uint16) {
        uint256 pa = a >> 1;
        uint256 pb = b >> 1;
        if (pa == pb) return PAIR_SCORE + uint16(pa == SUPREME ? 16 : 15 - pa);
        uint256 points;
        if (pa == SUPREME) points = _bestWithSupreme(_pips(b));
        else if (pb == SUPREME) points = _bestWithSupreme(_pips(a));
        else points = (_pips(a) + _pips(b)) % 10;
        if (points == 0) return 0;
        // The higher tile has the lower pair id.
        return uint16(points * 16 + 15 - (pa < pb ? pa : pb));
    }

    function _pips(uint256 id) internal pure returns (uint256) {
        return (PIPS >> (4 * id)) & 0xf;
    }

    // 丁三 / 二四 next to a non-supreme tile counts as 3 or 6, whichever scores more.
    function _bestWithSupreme(uint256 other) internal pure returns (uint256) {
        uint256 as3 = (other + 3) % 10;
        uint256 as6 = (other + 6) % 10;
        return as3 > as6 ? as3 : as6;
    }

    function _playerWins(uint8[4] memory t) internal pure returns (bool) {
        return _handScore(t[0], t[1]) > _handScore(t[2], t[3]);
    }

    // ========== Internals ==========

    // The round's worst case is its payout total (every bet wins together). Only this bet's
    // payout is new liability; its stake is already in the balance, so the house backs
    // payout - amount out of its free liquidity (what availableLiquidity reported before).
    function _reserve(TokenTotals storage t, address token, uint256 amount, uint256 payout) internal {
        uint256 available = _availableLiquidity(token);
        if (available < payout) {
            revert InsufficientLiquidity(
                available > amount ? available - amount : 0, payout > amount ? payout - amount : 0
            );
        }
        t.reserved += payout;
        PaiGowStorageV2Lib.get().reserved[token] += payout;
    }

    // A forfeited round (Revealed, entropy 0) is Lost before playerWins is looked at.
    function _outcome(Round storage r) internal view returns (BetOutcome) {
        if (r.status != RoundStatus.Revealed) return BetOutcome.Pending;
        if (r.entropy == 0 || !r.playerWins) return BetOutcome.Lost;
        return BetOutcome.Won;
    }

    function _balance(address token) internal view returns (uint256) {
        return token == NATIVE ? address(this).balance : IERC20(token).balanceOf(address(this));
    }

    function _availableLiquidity(address token) internal view returns (uint256) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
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

    // A recipient the token refuses, or a contract that rejects native coin, must not block
    // the rest of a claim batch, so a failed push is parked for withdraw() instead.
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
            PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
            s.pendingWithdrawals[token][to] += amount;
            s.pendingTotal[token] += amount;
            emit PayoutDeferred(betId, to, token, amount);
        }
    }

    // Hash of block n, 0 if unknown (see SicBoV2Impl._blockHash).
    function _blockHash(uint256 n) internal view returns (bytes32 h) {
        h = blockhash(n);
        if (h != 0 || n >= block.number || BLOCK_HASH_HISTORY.code.length == 0) return h;
        (bool ok, bytes memory data) = BLOCK_HASH_HISTORY.staticcall{gas: 10_000}(abi.encode(n));
        if (ok && data.length == 32) h = abi.decode(data, (bytes32));
    }

    // ========== Rules (public, for verification and the frontend) ==========

    function computeTiles(bytes32 entropy) external pure returns (uint8[4] memory) {
        return _computeTiles(entropy);
    }

    function handScore(uint8 a, uint8 b) external pure returns (uint16) {
        if (a >= TILES || b >= TILES || a == b) revert InvalidTile();
        return _handScore(a, b);
    }

    function playerWins(uint8[4] calldata tiles) external pure returns (bool) {
        for (uint256 i = 0; i < 4; i++) {
            if (tiles[i] >= TILES) revert InvalidTile();
            for (uint256 j = 0; j < i; j++) {
                if (tiles[i] == tiles[j]) revert InvalidTile();
            }
        }
        return _playerWins(tiles);
    }

    // ========== Views ==========

    function getRound(uint256 id) external view returns (RoundView memory) {
        return _roundView(id, _getRound(id));
    }

    // The round taking bets if any (returned even while paused). Otherwise, unless paused,
    // the virtual round the next bet would open (SPEC §3.3). Paused: the latest round,
    // bettingOpen = false.
    function getCurrentRound() external view returns (RoundView memory round, bool bettingOpen) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        uint256 accepting = _acceptingRound(s);
        if (accepting != 0) return (_roundView(accepting, s.rounds[accepting]), true);
        uint256 latest = s.nextRoundId;
        if (s.initialized && !s.paused) {
            round.id = latest + 1;
            round.status = RoundStatus.Open;
            (round.betDeadline, round.revealTime) = _schedule(s);
            return (round, true);
        }
        if (latest != 0) round = _roundView(latest, s.rounds[latest]);
    }

    // Forfeited rounds included (status Revealed, entropy 0).
    function getRecentResults(uint256 count) external view returns (RoundView[] memory rounds) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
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
        v.betDeadline = r.betDeadline;
        v.revealTime = r.revealTime;
        v.lockBlock = r.lockBlock;
        v.entropy = r.entropy;
        v.status = r.status;
        v.tiles = r.tiles;
        if (r.entropy != 0) {
            v.playerScore = _handScore(r.tiles[0], r.tiles[1]);
            v.bankerScore = _handScore(r.tiles[2], r.tiles[3]);
        }
        v.playerWins = r.playerWins;
        v.betCount = r.betIds.length;
        v.owedBets = r.owedBets;
    }

    function getRoundBetIds(uint256 id) external view returns (uint256[] memory) {
        return _getRound(id).betIds;
    }

    function getBet(uint256 betId) external view returns (BetView memory) {
        Bet storage b = PaiGowStorageV2Lib.get().bets[betId];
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
        v.claimed = b.claimed;
        v.outcome = _outcome(PaiGowStorageV2Lib.get().rounds[b.roundId]);
        if (v.outcome == BetOutcome.Won && !b.claimed) v.claimAmount = b.payout;
        v.claimable = v.claimAmount != 0;
    }

    function getPlayerBetIds(address player, uint256 offset, uint256 limit)
        public
        view
        returns (uint256[] memory betIds)
    {
        uint256[] storage all = PaiGowStorageV2Lib.get().playerBets[player];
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
        return PaiGowStorageV2Lib.get().playerBets[player].length;
    }

    function getPlayerBets(address player, uint256 offset, uint256 limit)
        external
        view
        returns (BetView[] memory bets)
    {
        uint256[] memory ids = getPlayerBetIds(player, offset, limit);
        mapping(uint256 => Bet) storage all = PaiGowStorageV2Lib.get().bets;
        bets = new BetView[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) {
            bets[i] = _betView(ids[i], all[ids[i]]);
        }
    }

    function getOpenRounds() external view returns (uint256[] memory) {
        return _openRounds(false);
    }

    // The Open rounds _advance can move now, i.e. what expireRounds would advance.
    function getExpiredRounds() external view returns (uint256[] memory) {
        return _openRounds(true);
    }

    function _openRounds(bool onlyAdvanceable) internal view returns (uint256[] memory ids) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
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
        return PaiGowStorageV2Lib.get().nextRoundId;
    }

    function betCount() external view returns (uint256) {
        return PaiGowStorageV2Lib.get().nextBetId;
    }

    function availableLiquidity(address token) external view returns (uint256) {
        return _availableLiquidity(token);
    }

    // Largest single bet the house can back now (also capped by maxBet); 0 once the round
    // no longer takes bets, except getCurrentRound's virtual round. With m the multiplier
    // after the house rake (SPEC D21), a bet x adds floor(m x) to the reservation and x to
    // the balance, so it fits as long as
    // floor((m - 1) x) <= available.
    function maxBetAmount(uint256 roundId, address token) external view returns (uint256 amount) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        Round storage r = s.rounds[roundId];
        if (r.status == RoundStatus.None) {
            if (roundId != s.nextRoundId + 1 || _acceptingRound(s) != 0) return 0;
        } else if (r.status != RoundStatus.Open || block.timestamp >= r.betDeadline) {
            return 0;
        }
        uint256 m = HouseRakeLib.netMultiplier(s.multiplierBps, s.rake.bps[token]);
        amount = ((_availableLiquidity(token) + 1) * BPS - 1) / (m > BPS ? m - BPS : 1);
        uint256 cap = s.maxBet[token];
        if (cap != 0 && amount > cap) amount = cap;
    }

    function reservedLiquidity(address token) external view returns (uint256) {
        return PaiGowStorageV2Lib.get().reserved[token];
    }

    function pendingWithdrawalTotal(address token) external view returns (uint256) {
        return PaiGowStorageV2Lib.get().pendingTotal[token];
    }

    function pendingWithdrawal(address token, address account) external view returns (uint256) {
        return PaiGowStorageV2Lib.get().pendingWithdrawals[token][account];
    }

    // ========== Admin ==========

    // token = NATIVE (address(0)) allows betting the native coin.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        PaiGowStorageV2Lib.get().allowedTokens[token] = allowed;
        if (allowed) _listToken(token);
        emit TokenAllowed(token, allowed);
    }

    function isTokenAllowed(address token) external view returns (bool) {
        return PaiGowStorageV2Lib.get().allowedTokens[token];
    }

    // Limits apply to each bet. maxBet = 0 means no upper limit.
    function setBetLimits(address token, uint256 minBet, uint256 maxBet) external onlyOwner {
        if (maxBet != 0 && minBet > maxBet) revert InvalidBetLimits();
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        s.minBet[token] = minBet;
        s.maxBet[token] = maxBet;
        emit BetLimitsUpdated(token, minBet, maxBet);
    }

    function betLimits(address token) external view returns (uint256 minBet, uint256 maxBet) {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        return (s.minBet[token], s.maxBet[token]);
    }

    // Applies to bets placed afterwards; existing bets keep their payout. Bounded by fair
    // odds, so the bet can never be set to lose the house money on average.
    function setMultiplierBps(uint32 multiplierBps_) external onlyOwner {
        if (multiplierBps_ <= BPS || multiplierBps_ > _fairBps()) revert InvalidMultiplier();
        PaiGowStorageV2Lib.get().multiplierBps = multiplierBps_;
        emit MultiplierUpdated(multiplierBps_);
    }

    function multiplierBps() external view returns (uint32) {
        return PaiGowStorageV2Lib.get().multiplierBps;
    }

    // 215760 / 106736 = 2.0214x, floored to 20214.
    function fairMultiplierBps() external pure returns (uint32) {
        return uint32(_fairBps());
    }

    function _fairBps() internal pure returns (uint256) {
        return DEALS * BPS / PLAYER_WINNING_DEALS;
    }

    // Applies to rounds opened afterwards.
    function setBetCutoff(uint64 betCutoff_) external onlyOwner {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (betCutoff_ > MAX_BET_CUTOFF || betCutoff_ >= _roundDuration(s)) revert InvalidBetCutoff();
        s.betCutoff = betCutoff_;
        emit BetCutoffUpdated(betCutoff_);
    }

    function betCutoff() external view returns (uint64) {
        return PaiGowStorageV2Lib.get().betCutoff;
    }

    // Applies from the next round: a running round keeps its revealTime.
    function setRoundDuration(uint64 roundDuration_) external onlyOwner {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (roundDuration_ <= s.betCutoff || roundDuration_ > MAX_ROUND_DURATION) revert InvalidDuration();
        s.roundDuration = roundDuration_;
        emit RoundDurationUpdated(roundDuration_);
    }

    function roundDuration() external view returns (uint64) {
        return _roundDuration(PaiGowStorageV2Lib.get());
    }

    // 0 (never set) means DEFAULT_ROUND_DURATION.
    function _roundDuration(PaiGowStorageV2 storage s) internal view returns (uint64) {
        uint64 d = s.roundDuration;
        return d == 0 ? DEFAULT_ROUND_DURATION : d;
    }

    function pause() external onlyOwner {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (s.paused) revert GameAlreadyPaused();
        s.paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        PaiGowStorageV2 storage s = PaiGowStorageV2Lib.get();
        if (!s.paused) revert GameNotPaused();
        s.paused = false;
        emit Unpaused(msg.sender);
    }

    function isPaused() external view returns (bool) {
        return PaiGowStorageV2Lib.get().paused;
    }

    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (PAI_GOW_GAME_ID, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }
}
