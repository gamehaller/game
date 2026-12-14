// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {RoundStatus, BetOutcome} from "./PaiGowStorageV2.sol";

// version() game id. Kept here rather than in IGameVersion.sol's GameIds: every V2 impl
// imports that file, and editing it would change their metadata hash (and so bytecode).
bytes32 constant PAI_GOW_GAME_ID = keccak256("game.pai-gow");

// Pai gow (小牌九) against the house, a draw game like sic bo (SPEC §3, §3.8): bets go on
// the player hand (閒); after betting closes the round deals two tiles each to player and
// banker from the lock block's hash. The player wins 2x (multiplier) when its hand is
// strictly better; equal hands and 0 points go to the banker.
interface IPaiGowV2 {
    struct RoundView {
        uint256 id;
        uint64 betDeadline;
        uint64 revealTime;
        uint64 lockBlock;
        bytes32 entropy;
        RoundStatus status;
        // Tile ids 0..31: player's two, then the banker's two (meaningful only if entropy != 0).
        uint8[4] tiles;
        // handScore of each hand (0 until revealed).
        uint16 playerScore;
        uint16 bankerScore;
        bool playerWins;
        uint256 betCount;
        uint256 owedBets;
    }

    struct BetView {
        uint256 id;
        uint256 roundId;
        address player;
        address token;
        uint256 amount;
        uint256 payout;
        bool claimed;
        BetOutcome outcome;
        // What claim() would pay now (0 unless Won and unclaimed).
        bool claimable;
        uint256 claimAmount;
    }

    // Game
    function initialize() external;
    function placeBet(uint256 roundId, address token, uint256 amount) external payable returns (uint256 betId);
    function lock(uint256 id) external;
    function reveal(uint256 id) external;
    function expireRound(uint256 id) external;
    function expireRounds(uint256[] calldata ids) external returns (uint256 expired);
    function claim(uint256[] calldata betIds) external returns (uint256 claimed);
    function withdraw(address token) external;

    // House liquidity
    function fundHouse(address token, uint256 amount) external payable;
    function withdrawHouse(address token, uint256 amount, address to) external;

    // Rules (pure; anyone can re-derive a round from its entropy)
    function computeTiles(bytes32 entropy) external pure returns (uint8[4] memory tiles);
    function handScore(uint8 a, uint8 b) external pure returns (uint16);
    function playerWins(uint8[4] calldata tiles) external pure returns (bool);

    // Views
    function getRound(uint256 id) external view returns (RoundView memory);
    function getCurrentRound() external view returns (RoundView memory round, bool bettingOpen);
    function getRecentResults(uint256 count) external view returns (RoundView[] memory rounds);
    function getRoundBetIds(uint256 id) external view returns (uint256[] memory);
    function getBet(uint256 betId) external view returns (BetView memory);
    function getPlayerBetIds(address player, uint256 offset, uint256 limit) external view returns (uint256[] memory);
    function playerBetCount(address player) external view returns (uint256);
    function getPlayerBets(address player, uint256 offset, uint256 limit) external view returns (BetView[] memory);
    function getOpenRounds() external view returns (uint256[] memory);
    function getExpiredRounds() external view returns (uint256[] memory);
    function roundCount() external view returns (uint256);
    function betCount() external view returns (uint256);
    function availableLiquidity(address token) external view returns (uint256);
    function maxBetAmount(uint256 roundId, address token) external view returns (uint256);
    function reservedLiquidity(address token) external view returns (uint256);
    function pendingWithdrawalTotal(address token) external view returns (uint256);
    function pendingWithdrawal(address token, address account) external view returns (uint256);

    // Admin (router owner)
    function setTokenAllowed(address token, bool allowed) external;
    function isTokenAllowed(address token) external view returns (bool);
    function setBetLimits(address token, uint256 minBet, uint256 maxBet) external;
    function betLimits(address token) external view returns (uint256 minBet, uint256 maxBet);
    function setMultiplierBps(uint32 multiplierBps) external;
    function multiplierBps() external view returns (uint32);
    function fairMultiplierBps() external pure returns (uint32);
    function setBetCutoff(uint64 betCutoff) external;
    function betCutoff() external view returns (uint64);
    function setRoundDuration(uint64 roundDuration) external;
    function roundDuration() external view returns (uint64);
    function pause() external;
    function unpause() external;
    function isPaused() external view returns (bool);

    // Events
    event RoundOpened(uint256 indexed id, uint64 betDeadline, uint64 revealTime);
    event BetPlaced(
        uint256 indexed betId,
        uint256 indexed roundId,
        address indexed player,
        address token,
        uint256 amount,
        uint256 payout
    );
    event RoundLocked(uint256 indexed id, uint256 blockNumber);
    event RoundRevealed(uint256 indexed id, bytes32 entropy, uint8[4] tiles, bool playerWins);
    // The lock block's hash was no longer readable at reveal; every bet lost (SPEC D2).
    event RoundForfeited(uint256 indexed id);
    event BetClaimed(uint256 indexed betId, uint256 indexed roundId, address indexed player, uint256 amount);
    event Payout(uint256 indexed betId, address indexed to, address indexed token, uint256 amount);
    event PayoutDeferred(uint256 indexed betId, address indexed to, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, uint256 amount);
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event BetLimitsUpdated(address indexed token, uint256 minBet, uint256 maxBet);
    event MultiplierUpdated(uint32 multiplierBps);
    event BetCutoffUpdated(uint64 betCutoff);
    event RoundDurationUpdated(uint64 roundDuration);
    // OpenZeppelin Pausable signatures, as in the other games.
    event Paused(address account);
    event Unpaused(address account);
}
