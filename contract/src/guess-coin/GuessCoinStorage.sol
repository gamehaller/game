// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

// Storage slot for the game implementation storage
bytes32 constant GUESS_COIN_STORAGE_V1 = keccak256("game.guess-coin.storage.v1");

// 0 always means "not set" (no guess / not revealed yet).
enum Side {
    None,
    Heads,
    Tails
}

enum RoundStatus {
    None, // round id does not exist
    Open, // taking bets until betDeadline, then waiting for the seed
    Revealed, // seed revealed, result known; winners claim their payout
    Cancelled // not revealed before revealDeadline; every bet claims its stake plus compensation
}

// Derived from the round, never stored: a bet is Pending until its round is final.
enum BetOutcome {
    Pending,
    Won,
    Lost,
    Refunded
}

// What a round holds in one token. Sums over its bets, indexed by Side (0 unused),
// so reveal can release every losing reservation without visiting the bets.
//
// Only one side can win, so the round reserves what its worst outcome costs, not the
// sum of every payout: max(payoutBySide[Heads], payoutBySide[Tails], amount). Betting
// both sides therefore cannot tie up more house money than one side would.
struct TokenTotals {
    uint256 amount;
    uint256[3] payoutBySide;
    // What the round still holds in this token out of the global reserved: the worst
    // case while Open, then what its unclaimed bets are owed once final.
    uint256 reserved;
    // Bets in this token not yet claimed; a Cancelled round pays its last claimer the
    // rounding remainder, so its reservation ends at exactly 0.
    uint256 unclaimed;
}

struct Round {
    // keccak256(abi.encodePacked(seed)), written when the operator opens the round.
    bytes32 seedHash;
    // Revealed seed (0 until Revealed).
    bytes32 seed;
    // The lock block's hash, saved at reveal: the result mixes it with the seed, so it is
    // unknown to anyone (seed holders included) until betting has closed.
    bytes32 entropy;
    // Bets are accepted while block.timestamp < betDeadline (= revealTime - betCutoff);
    // the seed may be revealed from revealTime to revealDeadline (inclusive). The two
    // windows never share a block, so a seed seen in the mempool cannot be bet on.
    uint64 betDeadline;
    uint64 revealTime;
    uint64 revealDeadline;
    // Block of the lock() transaction (0 = not locked). Its hash is the round's entropy.
    uint64 lockBlock;
    RoundStatus status;
    Side result;
    // Bets still owed a claim once the round is final (winners, or every bet if Cancelled).
    uint256 owedBets;
    uint256[3] betsBySide;
    uint256[] betIds;
    // Tokens bet in this round (each once), with their totals.
    address[] tokens;
    mapping(address => TokenTotals) totals;
}

struct Bet {
    address player;
    address token;
    uint256 roundId;
    uint256 amount;
    // amount * multiplier at bet time: paid on a win.
    uint256 payout;
    Side side;
    bool claimed;
}

struct GuessCoinStorageV1 {
    // Rounds and bets start at id 1; 0 is never a valid id.
    uint256 nextRoundId;
    uint256 nextBetId;
    mapping(uint256 => Round) rounds;
    mapping(uint256 => Bet) bets;
    mapping(address => uint256[]) playerBets;

    // A seed hash can open only one round: once revealed, its result is public.
    mapping(bytes32 => bool) seedHashUsed;

    // Accounts allowed to open rounds (the daemon's hot wallet); set by the router owner.
    mapping(address => bool) operators;

    // Only allowlisted tokens can be bet (no fee-on-transfer / rebasing tokens).
    mapping(address => bool) allowedTokens;
    // Per-token bet limits; maxBet 0 means no upper limit.
    mapping(address => uint256) minBet;
    mapping(address => uint256) maxBet;

    // Liabilities per token, both covered by the contract balance at all times:
    // reserved = sum of TokenTotals.reserved over all rounds (worst case of every Open
    // round + what final rounds still owe); pendingTotal = sum of pendingWithdrawals.
    // Everything above them is the house's free liquidity.
    mapping(address => uint256) reserved;
    mapping(address => uint256) pendingTotal;

    // Payouts that could not be pushed (e.g. winner frozen by the token), claimable later.
    mapping(address => mapping(address => uint256)) pendingWithdrawals;

    // Total returned on a win, in basis points of the stake (20000 = 2x).
    uint32 multiplierBps;
    // Seconds the seed may be revealed after revealTime; snapshotted per round.
    uint64 revealWindow;
    // Seconds before revealTime that betting closes; snapshotted per round.
    uint64 betCutoff;

    // Pause state: blocks openRound / placeBet only, so running rounds can always finish.
    bool paused;

    // Reentrancy guard
    uint256 reentrancyStatus;

    // Initialization flag
    bool initialized;

    // Rounds still Open (iteration order is NOT stable: swap-and-pop)
    EnumerableSet.UintSet openRounds;

    // Revealed round ids in reveal order, for the recent-results view.
    uint256[] revealedRounds;

    // Seconds from openRound to revealTime; read when a round opens, so a change applies
    // from the next round. 0 (a router upgraded from before it existed) means the
    // implementation's DEFAULT_ROUND_DURATION.
    uint64 roundDuration;

    // Reserve slots for future upgrades
    uint256[33] __gap;
}

library GuessCoinStorageLib {
    function getV1() internal pure returns (GuessCoinStorageV1 storage s) {
        bytes32 slot = GUESS_COIN_STORAGE_V1;
        assembly {
            s.slot := slot
        }
    }
}
