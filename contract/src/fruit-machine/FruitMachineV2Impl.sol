// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {FruitMachineStorageV2, FruitMachineStorageV2Lib, FmSpin, FmStatus, FmMode, FmOdds, FM_SYMBOLS} from "./FruitMachineStorageV2.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {PlayerAccess, PlayerAccessV2} from "../PlayerAccessV2.sol";
import {GameExtensionHost} from "../GameExtensionV2.sol";
import {FruitMachineV2Common} from "./FruitMachineV2Common.sol";
import {HouseRakeLib} from "../HouseRakeV2.sol";

// The fruit machine impl (SPEC D20): bets, lock, reveal, claim and withdraw, and version().
// Owner settings and views are in FruitMachineV2Ext, reached through GameExtensionHost's fallback;
// the rules and the shared code are in FruitMachineV2Common.
contract FruitMachineV2Impl is FruitMachineV2Common, IGameVersion, PlayerAccessV2, GameExtensionHost {
    uint16 internal constant VERSION_MAJOR = 1;
    uint16 internal constant VERSION_MINOR = 6;
    uint16 internal constant VERSION_PATCH = 0;

    constructor(address extension_) GameExtensionHost(extension_, GAME_ID) {}

    function _access() internal view override returns (PlayerAccess storage) {
        return FruitMachineStorageV2Lib.get().access;
    }

    function _checkOwner() internal view virtual override onlyOwner {}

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
        // The token's house rake (SPEC D21) for this spin, taken at settlement.
        HouseRakeLib.lock(s.rake, id, token);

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

    function version() external pure returns (bytes32 game, uint16 major, uint16 minor, uint16 patch) {
        return (GAME_ID, VERSION_MAJOR, VERSION_MINOR, VERSION_PATCH);
    }
}
