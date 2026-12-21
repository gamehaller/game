// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Pick, Color, RoundStatus, BetOutcome, PICK_COUNT} from "./LuckyNumberStorage.sol";

// The types and events of ILuckyNumberV1, which LuckyNumberV2Common shares with the impl and its
// extension (SPEC D20) without either having to implement every function.
interface ILuckyNumberV1Types {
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
        // Drawn number; only meaningful when status == Revealed (0 is a real result).
        uint8 result;
        // Colour of result; None until Revealed.
        Color color;
        uint256 betCount;
        // Bets per pick, indexed by Pick (index 0 unused).
        uint256[PICK_COUNT] betsByPick;
        // Bets still to be claimed once final (winners, or every bet if Cancelled).
        uint256 owedBets;
    }

    struct BetView {
        uint256 id;
        uint256 roundId;
        address player;
        address token;
        uint256 amount;
        // Paid on a win (amount * the pick's multiplier at bet time).
        uint256 payout;
        Pick pick;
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
        Pick pick,
        address token,
        uint256 amount,
        uint256 payout
    );
    event RoundLocked(uint256 indexed id, uint256 blockNumber);
    event RoundRevealed(uint256 indexed id, bytes32 seed, bytes32 entropy, uint8 result, Color color);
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
    event MultiplierUpdated(Pick indexed pick, uint32 multiplierBps);
    event RevealWindowUpdated(uint64 revealWindow);
    event BetCutoffUpdated(uint64 betCutoff);
    event RoundDurationUpdated(uint64 roundDuration);
    // OpenZeppelin Pausable signatures (account not indexed, same as OZ)
    event Paused(address account);
    event Unpaused(address account);
}

// Lucky number against the house: a number 0..9 is drawn every round (3 minutes, the
// last 15 seconds closed to bets) from a commit-reveal seed of the operator mixed with
// a block hash that nobody knows until betting has closed. Players bet on the number,
// its colour, big/small or odd/even (see Pick for what each pick wins on).
//
// Round lifecycle (the daemon is the operator; one round at a time):
//   openRound(seedHash)               operator commits seedHash = keccak256(abi.encodePacked(seed));
//                                     revealTime = block.timestamp of this tx + roundDuration.
//                                     One round at a time: reverts RoundStillOpen until the
//                                     previous round is revealed; one past its reveal deadline
//                                     is cancelled here instead
//   placeBet(...)                     players bet while block.timestamp < betDeadline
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
// Payouts are pulled, not pushed: neither reveal nor the house ever loops over the
// bets of a round, so a round costs the operator the same gas however many bets it has.
// Losing bets need no transaction at all.
//
// Result: uint256(keccak256(abi.encodePacked(RESULT_DOMAIN, seed, entropy))) % 10, with
// entropy = the hash of lockBlock; its colour follows from the number (see Color). The
// seed must be fresh random 32 bytes per round; a seedHash can open only one round. Both
// inputs are in getRound / RoundRevealed, so anyone can recompute the result.
//
// Trust model:
// - Neither a seed holder (operator, insider, a leaked daemon state file) nor a player
//   knows the result while betting is open: lockBlock can only be mined after betDeadline
//   and its hash is unknown until then. Betting can no longer change it after the lock.
// - The operator learns the result once lockBlock is mined, before it reveals, and could
//   withhold the reveal. Withholding cancels the round, which pays every bet out of the
//   round's whole reservation (stake + compensation, see claim), so it always costs the
//   house at least as much as the worst result. The operator cannot change the result
//   (seedHash is binding) or reveal late.
// - Not covered: whoever produces lockBlock (a validator, if the house runs one) can
//   choose not to produce it and so re-draw the entropy.
//
// Deadlines are timestamps only. The lock block's hash is read with blockhash() (last 256
// blocks) and after that from the EIP-2935 history contract (last 8191 blocks); revealWindow
// is capped at 30 minutes so the hash is still there at the deadline on chains with blocks
// >= 0.22s apart (e.g. ~0.45 s blocks: ~61 minutes of history). A chain without EIP-2935 only has
// the 256 blocks.
//
// Liquidity: only one number is drawn, so each round reserves its worst case per token,
// max over the ten numbers of what the bets winning on it pay (and at least the stakes),
// on top of everything else owed:
//   balance(token) >= reserved(token) + pendingTotal(token)
// A bet is accepted only if the house can back the increase it causes; a bet on numbers
// lighter than the heaviest one may need none. availableLiquidity(token) is the house
// money still free; maxBetAmount(round, pick, token) is the largest bet on that pick it
// can back.
// Fund the house with fundHouse; the router's receive() rejects plain native transfers.
//
// Stake token address(0) means the native coin: send it as msg.value. For ERC20 approve
// the router first and send no value. A claim pays out at once; if the transfer fails
// (frozen recipient, contract refusing native coin) the amount is parked for withdraw(token).
interface ILuckyNumberV1 is ILuckyNumberV1Types {
    // Initialization
    function initialize() external;

    // Operator
    function openRound(bytes32 seedHash) external returns (uint256 id);

    // Game
    function placeBet(uint256 roundId, Pick pick, address token, uint256 amount)
        external
        payable
        returns (uint256 betId);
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
    function computeResult(bytes32 seed, bytes32 entropy) external pure returns (uint8 number, Color color);
    function colorOf(uint8 number) external pure returns (Color);
    // Whether a bet on pick wins when number (0..9) is drawn.
    function pickWins(Pick pick, uint8 number) external pure returns (bool);
    function getRound(uint256 id) external view returns (RoundView memory);
    // The round taking bets now (bettingOpen = true; the one closing soonest if several);
    // otherwise the latest round, e.g. one waiting for its reveal or just revealed.
    // round.id == 0 when no round was ever opened.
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
    // 0 unless the round is Open.
    function maxBetAmount(uint256 roundId, Pick pick, address token) external view returns (uint256);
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
    function setMultiplierBps(Pick pick, uint32 multiplierBps) external;
    function multiplierBps(Pick pick) external view returns (uint32);
    // Every pick's multiplier, indexed by Pick (index 0 unused).
    function getMultipliers() external view returns (uint32[PICK_COUNT] memory);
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
