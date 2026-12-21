// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {FruitMachineStorageV2, FruitMachineStorageV2Lib, FmSpin, FmStatus, FmMode, FmOdds, FM_SYMBOLS} from "./FruitMachineStorageV2.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {IGameExtension} from "../GameExtensionV2.sol";
import {FruitMachineV2Common} from "./FruitMachineV2Common.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

// The fruit machine extension (SPEC D20): owner settings, house money and views. Runs only by
// delegatecall from FruitMachineV2Impl's fallback, on the router's storage; called directly it
// sees its own empty storage, where no owner is set.
contract FruitMachineV2Ext is FruitMachineV2Common, TokenListV2, HouseRakeV2, IGameExtension {
    function extensionGame() external pure returns (bytes32) {
        return GAME_ID;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return FruitMachineStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return FruitMachineStorageV2Lib.get().rake;
    }

    function _checkOwner() internal view virtual override onlyOwner {}

    // ========== Initialization ==========

    // Caller is unrestricted: admin is always the router's proxy owner.
    function initialize() external {
        FruitMachineStorageV2 storage s = FruitMachineStorageV2Lib.get();
        if (s.initialized) revert AlreadyInitialized();
        s.initialized = true;
        s.reentrancyStatus = NOT_ENTERED;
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

    // ========== Views ==========

    // The board as the page should animate it now, including spins whose block is mined
    // but not yet settled. payout is what the spin pays: after the house rake (SPEC D21) at
    // the spin's locked rate.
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
            uint256 rake = HouseRakeLib.cut(FruitMachineStorageV2Lib.get().rake.idBps[id], sp.stake, c.payout);
            (p.phase, p.mode, p.target, p.lit, p.payout) =
                (Phase.Settleable, c.mode, c.target, c.lit, c.payout - rake);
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
    // Returns here and in odds() are before the house rake (SPEC D21), which only lowers them.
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

    // What the board pays these bets before the house rake (SPEC D21; see rakeBps / rakeBpsOf).
    function payoutOf(uint128[8] calldata bets, FmMode mode, uint32 lit) external pure returns (uint256) {
        return _payoutOf(bets, mode, lit);
    }

    // House money spin() locks for these bets is worstCase(bets) - their sum. Before the house
    // rake, which only lowers a payout.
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
