// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {BetKind, RoundStatus, BetOutcome, Round, Bet, TokenTotals} from "./SicBoStorage.sol";
import {SicBoStorageV2, SicBoStorageV2Lib} from "./SicBoStorageV2.sol";
import {GameIds} from "../IGameVersion.sol";
import {TokenList, TokenListV2} from "../TokenListV2.sol";
import {IGameExtension} from "../GameExtensionV2.sol";
import {SicBoV2Common} from "./SicBoV2Common.sol";
import {HouseRake, HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

// The sic bo extension (SPEC D20): owner settings, house money and views. Runs only by
// delegatecall from SicBoV2Impl's fallback, on the router's storage; called directly it
// sees its own empty storage, where no owner is set.
contract SicBoV2Ext is SicBoV2Common, TokenListV2, HouseRakeV2, IGameExtension {
    function extensionGame() external pure returns (bytes32) {
        return GameIds.SIC_BO;
    }

    function _tokenListStorage() internal view override returns (TokenList storage) {
        return SicBoStorageV2Lib.get().tokenList;
    }

    function _rakeStorage() internal view override returns (HouseRake storage) {
        return SicBoStorageV2Lib.get().rake;
    }

    function _checkOwner() internal view virtual override onlyOwner {}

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

    function getRoundBetIds(uint256 id) external view returns (uint256[] memory) {
        return _getRound(id).betIds;
    }

    function getBet(uint256 betId) external view returns (BetView memory) {
        Bet storage b = SicBoStorageV2Lib.get().bets[betId];
        if (b.player == address(0)) revert BetNotFound();
        return _betView(betId, b);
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
    // multiplier after the house rake (SPEC D21), a bet x raises the worst case to at most
    // max(reserved, A + floor(m x)) while bringing x into the balance, so it fits as long as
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
        uint256 m = HouseRakeLib.netMultiplier(s.multiplierBps[code], s.rake.bps[token]);
        amount = ((room + 1) * BPS - 1) / (m > BPS ? m - BPS : 1);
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
}
