// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Choice, RoundStatus, Outcome} from "./ScissorStonePaperStorage.sol";

// Commit-reveal scissor-stone-paper with ERC20 stakes.
//
// commitment = keccak256(abi.encode(uint256 chainid, address router, address player, uint8 choice, bytes32 seed))
//   router: the GameRouter address (not the impl); player: the address that will reveal.
//   A commitment can be placed only once per router, so every round needs a new seed
//   (a reused one reverts with CommitmentAlreadyUsed).
//   choice: 1 = Rock, 2 = Paper, 3 = Scissors; seed must be a fresh random 32 bytes
//   per round (with only 3 choices, a guessable seed reveals the choice).
//   Use computeCommitment() to avoid mis-encoding.
//
// Two players per round. Stake token address(0) means the native coin: send it
// as msg.value to createRound / joinRound; payouts and refunds come back as native coin.
// For ERC20 stakes approve the router first and send no value.
// Flow: createRound -> joinRound (RoundReady) -> both players reveal;
// the last reveal settles the round and pays the pot out.
// Expired rounds are closed by settleRounds(ids from getUnsettledRounds pages) (daemon) or settleExpired;
// the creator may cancelRound while the round is still Open and within its deadline.
interface IScissorStonePaperV1 {
    struct RoundView {
        uint256 id;
        address creator;
        address token;
        uint256 amount;
        uint64 deadline;
        uint64 revealDeadline;
        uint8 maxPlayers;
        uint8 playerCount;
        uint8 revealCount;
        RoundStatus status;
        Choice winningChoice;
        address[] players;
    }

    // Initialization
    function initialize() external;

    // Game
    function createRound(address token, uint256 amount, uint64 deadline, bytes32 commitment)
        external
        payable
        returns (uint256 id);
    function joinRound(uint256 id, bytes32 commitment) external payable;
    function reveal(uint256 id, Choice choice, bytes32 seed) external;
    function settleExpired(uint256 id) external;
    function settleRounds(uint256[] calldata ids) external returns (uint256 settled);
    function cancelRound(uint256 id) external;
    function withdraw(address token) external;

    // Views
    function computeCommitment(address player, Choice choice, bytes32 seed) external view returns (bytes32);
    function getRoundStatus(uint256 id) external view returns (RoundView memory);
    function getRoundResult(uint256 id, address player)
        external
        view
        returns (Outcome outcome, Choice choice, uint256 payout);
    function getRoundCommitment(uint256 id, address player) external view returns (bytes32);
    function getUnsettledRounds(uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, uint256 total);
    function getActiveRounds() external view returns (uint256[] memory);
    // Rounds still Open or Ready that `player` has created or joined: lets a client that
    // lost its local state (page reload) find the player's running games again.
    function getPlayerActiveRounds(address player) external view returns (uint256[] memory ids);
    function getPlayerActiveRoundsPage(address player, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, uint256 total);
    function activeRoundsCount() external view returns (uint256);
    function roundCount() external view returns (uint256);
    function pendingWithdrawal(address token, address account) external view returns (uint256);

    // Admin (router owner)
    function setTokenAllowed(address token, bool allowed) external;
    function isTokenAllowed(address token) external view returns (bool);
    function setRevealWindow(uint64 revealWindow) external;
    function revealWindow() external view returns (uint64);
    // createRound rejects deadline - block.timestamp > maxJoinWindow (InvalidDeadline)
    // and amount < minStake(token) (StakeBelowMinimum). A token needs a non-zero
    // minStake before setTokenAllowed(token, true) (MinStakeNotSet); setMinStake(token, 0) reverts.
    function setMaxJoinWindow(uint64 maxJoinWindow) external;
    function maxJoinWindow() external view returns (uint64);
    function setMinStake(address token, uint256 minStake) external;
    function minStake(address token) external view returns (uint256);
    // createRound rejects a caller already holding maxPlayerActiveRounds active rounds
    // (TooManyActiveRounds); joinRound is not capped.
    function setMaxPlayerActiveRounds(uint32 maxPlayerActiveRounds) external;
    function maxPlayerActiveRounds() external view returns (uint32);
    function pause() external;
    function unpause() external;
    function isPaused() external view returns (bool);

    // Events
    event RoundCreated(
        uint256 indexed id, address indexed creator, uint8 maxPlayerCnt, address indexed token, uint256 amount
    );
    event RoundBetPlaced(
        uint256 indexed id, address indexed placer, address indexed token, uint256 amount, bytes32 commitment
    );
    event RoundReady(uint256 indexed id);
    event RoundRevealed(uint256 indexed id, address indexed exposer, Choice choice);
    // winningChoice is None on a draw.
    event RoundSettled(uint256 indexed id, Choice winningChoice, uint256 pot);
    event RoundCancelled(uint256 indexed id);
    event Payout(uint256 indexed id, address indexed to, address indexed token, uint256 amount);
    // The push transfer failed; the amount is held for withdraw().
    event PayoutDeferred(uint256 indexed id, address indexed to, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event RevealWindowUpdated(uint64 revealWindow);
    event JoinWindowUpdated(uint64 maxJoinWindow);
    event MinStakeUpdated(address indexed token, uint256 minStake);
    event MaxPlayerActiveRoundsUpdated(uint32 maxPlayerActiveRounds);
    // OpenZeppelin Pausable signatures (account not indexed, same as OZ)
    event Paused(address account);
    event Unpaused(address account);
}
