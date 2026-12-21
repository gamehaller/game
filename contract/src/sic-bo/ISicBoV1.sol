// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {BetKind, RoundStatus, BetOutcome} from "./SicBoStorage.sol";

// The types and events of ISicBoV1, which SicBoV2Common shares with the impl and its
// extension (SPEC D20) without either having to implement every function.
interface ISicBoV1Types {
    struct BetSpec {
        BetKind kind;
        // The total for Sum (3..18); 0 for every other kind.
        uint8 number;
        uint256 amount;
    }

    struct RoundView {
        uint256 id;
        bytes32 seedHash;
        bytes32 seed;
        uint64 betDeadline;
        uint64 revealTime;
        uint64 revealDeadline;
        // 0 until lock(); entropy is the hash of lockBlock, 0 until revealed.
        uint64 lockBlock;
        bytes32 entropy;
        RoundStatus status;
        // Faces 1..6 in roll order, all 0 until revealed.
        uint8[3] dice;
        uint256 betCount;
        // Bets still to be claimed once final (winners, or every bet if Cancelled).
        uint256 owedBets;
    }

    struct BetView {
        uint256 id;
        uint256 roundId;
        address player;
        address token;
        uint256 amount;
        // Paid on a win (amount * multiplier at bet time).
        uint256 payout;
        BetKind kind;
        uint8 number;
        bool claimed;
        BetOutcome outcome;
        // Won or Refunded and not claimed yet: claim() would pay claimAmount now
        // (payout if Won; stake plus compensation if Refunded).
        bool claimable;
        uint256 claimAmount;
    }

    // Events
    // seedHash is indexed so the operator can find the id of a round whose openRound
    // receipt it lost (it only knows the seedHash it sent).
    event RoundOpened(
        uint256 indexed id, bytes32 indexed seedHash, uint64 betDeadline, uint64 revealTime, uint64 revealDeadline
    );
    event BetPlaced(
        uint256 indexed betId,
        uint256 indexed roundId,
        address indexed player,
        BetKind kind,
        uint8 number,
        address token,
        uint256 amount,
        uint256 payout
    );
    event RoundLocked(uint256 indexed id, uint256 blockNumber);
    event RoundRevealed(uint256 indexed id, bytes32 seed, bytes32 entropy, uint8[3] dice);
    event RoundCancelled(uint256 indexed id);
    event BetClaimed(
        uint256 indexed betId, uint256 indexed roundId, address indexed player, BetOutcome outcome, uint256 paid
    );
    event Payout(uint256 indexed betId, address indexed to, address indexed token, uint256 amount);
    // The push transfer failed; the amount is held for withdraw().
    event PayoutDeferred(uint256 indexed betId, address indexed to, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, uint256 amount);
    event HouseFunded(address indexed from, address indexed token, uint256 amount);
    event HouseWithdrawn(address indexed to, address indexed token, uint256 amount);
    event OperatorUpdated(address indexed operator, bool enabled);
    event TokenAllowed(address indexed token, bool allowed);
    event BetLimitsUpdated(address indexed token, uint256 minBet, uint256 maxBet);
    event MultiplierUpdated(BetKind kind, uint8 number, uint32 multiplierBps);
    event RevealWindowUpdated(uint64 revealWindow);
    event BetCutoffUpdated(uint64 betCutoff);
    event RoundDurationUpdated(uint64 roundDuration);
    // OpenZeppelin Pausable signatures (account not indexed, same as OZ)
    event Paused(address account);
    event Unpaused(address account);
}

// Sic bo against the house: three dice per round, rolled from a commit-reveal seed of the
// operator mixed with a block hash nobody knows until betting has closed. The round
// lifecycle, trust model and payout flow are those of GuessCoinV1; see
// docs/superpowers/specs/2026-11-06-sic-bo-design.md for the rules and odds.
//
// Round lifecycle (the daemon is the operator; one round at a time, every 5 minutes):
//   openRound(seedHash)               operator commits seedHash = keccak256(abi.encodePacked(seed));
//                                     revealTime = block.timestamp of this tx + roundDuration.
//                                     One round at a time: reverts RoundStillOpen until the
//                                     previous round is revealed; one past its reveal deadline
//                                     is cancelled here instead
//   placeBets(...)                    players bet while block.timestamp < betDeadline
//                                     (betDeadline = revealTime - betCutoff, default 15s)
//   lock(id)                          anyone, betDeadline <= ts <= revealDeadline: records
//                                     lockBlock, whose hash is the round's entropy
//   reveal(id, seed)                  anyone holding the seed, revealTime <= ts <= revealDeadline,
//                                     in a later block than lock; losing bets are decided and
//                                     their reservation released
//   expireRound(s)                    anyone, ts > revealDeadline and still Open: Cancelled,
//                                     every bet claims its stake plus compensation
//   claim(betIds)                     the player (or anyone for them): pays winners, and the
//                                     bets of a Cancelled round
//
// Dice: h = uint256(keccak256(abi.encodePacked(RESULT_DOMAIN, seed, entropy))), then three
// times d = h % 6 + 1; h /= 6 (dice[0] first). entropy = the hash of lockBlock. Both inputs
// are in getRound / RoundRevealed, so anyone can recompute the dice.
//
// Bet types (BetKind, number):
//   Big / Small        total 11..18 / 3..10, a triple loses       default 2x
//   Odd / Even         odd / even total, a triple loses           default 2x
//   Sum, number 3..18  total == number                            default 207.36x .. 7.68x
//   AnyPair            exactly two dice equal                     default 2.3x
//   AnyTriple          three dice equal                           default 34.56x
//   Straight           1-2-3 / 2-3-4 / 3-4-5 / 4-5-6, any order   default 8.64x
//   AllDistinct        three different faces, straights included  default 1.73x
// number must be 0 for every kind but Sum. Multipliers are total returns in basis points
// (20000 = 2x), owner-settable within (1x, fair odds], and written into each bet's payout
// when it is placed. Multiplier arrays are indexed by bet type code: the BetKind value
// for Big..AllDistinct (1..8), number + 6 for Sum (9..24); index 0 is unused.
//
// Trust model: as GuessCoinV1. Nobody (seed holders included) knows the dice while betting
// is open; the operator learns them once lockBlock is mined and can only withhold the
// reveal, which cancels the round and pays every bet out of the round's whole reservation
// (at least the worst result). Not covered: whoever produces lockBlock can re-draw.
//
// Liquidity: balance(token) >= reserved(token) + pendingTotal(token). Each round reserves,
// per token, its exact worst case: the largest total payout over the 32 (total, pattern)
// pairs that can occur, or the stakes if more. A bet is accepted only if the house can back
// the increase it causes. maxBetAmount(round, kind, number, token) is the largest single bet
// of that type the house can back now.
//
// Stake token address(0) means the native coin: send the batch total as msg.value. For ERC20
// approve the router first and send no value. A claim pays out at once; if the transfer
// fails (frozen recipient, contract refusing native coin) the amount is parked for withdraw(token).
interface ISicBoV1 is ISicBoV1Types {
    // Initialization
    function initialize() external;

    // Operator
    function openRound(bytes32 seedHash) external returns (uint256 id);

    // Game
    function placeBets(uint256 roundId, address token, BetSpec[] calldata bets)
        external
        payable
        returns (uint256[] memory betIds);
    function lock(uint256 id) external;
    function reveal(uint256 id, bytes32 seed) external;
    function expireRound(uint256 id) external;
    function expireRounds(uint256[] calldata ids) external returns (uint256 expired);
    function claim(uint256[] calldata betIds) external returns (uint256 claimed);
    function withdraw(address token) external;

    // House liquidity
    function fundHouse(address token, uint256 amount) external payable;
    function withdrawHouse(address token, uint256 amount, address to) external;

    // Views
    function computeSeedHash(bytes32 seed) external pure returns (bytes32);
    function computeDice(bytes32 seed, bytes32 entropy) external pure returns (uint8[3] memory);
    // Whether a bet of (kind, number) wins on these dice (faces 1..6).
    function wins(BetKind kind, uint8 number, uint8[3] calldata dice) external pure returns (bool);
    function getRound(uint256 id) external view returns (RoundView memory);
    // The round taking bets now (bettingOpen = true); otherwise the latest round, e.g. one
    // waiting for its reveal or just revealed. round.id == 0 when no round was ever opened.
    function getCurrentRound() external view returns (RoundView memory round, bool bettingOpen);
    // Up to count most recently revealed rounds, newest first.
    function getRecentResults(uint256 count) external view returns (RoundView[] memory rounds);
    function getRoundBetIds(uint256 id) external view returns (uint256[] memory);
    function getBet(uint256 betId) external view returns (BetView memory);
    // A player's bets, newest first: skips the newest `offset`, returns up to `limit`.
    function getPlayerBetIds(address player, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory betIds);
    function playerBetCount(address player) external view returns (uint256);
    // Same page as getPlayerBetIds, with every bet's details.
    function getPlayerBets(address player, uint256 offset, uint256 limit) external view returns (BetView[] memory bets);
    function getOpenRounds() external view returns (uint256[] memory);
    function getExpiredRounds() external view returns (uint256[] memory ids);
    function roundCount() external view returns (uint256);
    function betCount() external view returns (uint256);
    function availableLiquidity(address token) external view returns (uint256);
    function maxBetAmount(uint256 roundId, BetKind kind, uint8 number, address token) external view returns (uint256);
    function reservedLiquidity(address token) external view returns (uint256);
    function pendingWithdrawalTotal(address token) external view returns (uint256);
    function pendingWithdrawal(address token, address account) external view returns (uint256);

    // Admin (router owner)
    function setOperator(address operator, bool enabled) external;
    function isOperator(address account) external view returns (bool);
    function setTokenAllowed(address token, bool allowed) external;
    function isTokenAllowed(address token) external view returns (bool);
    function setBetLimits(address token, uint256 minBet, uint256 maxBet) external;
    function betLimits(address token) external view returns (uint256 minBet, uint256 maxBet);
    function setMultiplierBps(BetKind kind, uint8 number, uint32 multiplierBps) external;
    function multiplierBps(BetKind kind, uint8 number) external view returns (uint32);
    // Indexed by bet type code (see above); index 0 is 0.
    function getMultipliers() external view returns (uint32[25] memory);
    // Highest multiplier the owner may set: 216 * 10000 / winning rolls, rounded down.
    function fairMultiplierBps(BetKind kind, uint8 number) external pure returns (uint32);
    function setRevealWindow(uint64 revealWindow) external;
    function revealWindow() external view returns (uint64);
    function setBetCutoff(uint64 betCutoff) external;
    function betCutoff() external view returns (uint64);
    function setRoundDuration(uint64 roundDuration) external;
    function roundDuration() external view returns (uint64);
    function pause() external;
    function unpause() external;
    function isPaused() external view returns (bool);
}
