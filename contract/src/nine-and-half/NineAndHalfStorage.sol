// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

// Storage slot for the game implementation storage
bytes32 constant NINE_AND_HALF_STORAGE_V1 = keccak256("game.nine-and-half.storage.v1");

// Kept as uint8 for ABI compatibility with scissor-stone-paper. Cards come from the
// revealed seeds, so a player has nothing to choose: Play (1) is the only valid value.
// 0 always means "not revealed".
enum Choice {
    None,
    Play
}

enum RoundStatus {
    None, // round id does not exist
    Open, // waiting for players to join
    Ready, // all seats committed, waiting for reveals
    Settled, // pot paid out
    Cancelled // nobody else joined before the deadline; stakes refunded
}

// Same values as scissor-stone-paper. Draw is never produced: equal points go to the joiner (house).
enum Outcome {
    None, // not a player, or round not finished yet
    Won,
    Lost,
    Draw,
    Refunded // round cancelled
}

struct PlayerState {
    bytes32 commitment;
    Choice choice;
    Outcome outcome;
    // Total paid back to this player: deposit +/- what changed hands. A loser gets back
    // whatever their deposit did not have to cover (0 after a 9.5 loss or a forfeit).
    uint256 payout;
    // Revealed seed; both seeds together decide the deal.
    bytes32 seed;
}

struct Round {
    address creator;
    address token;
    // Base bet per player. Each player deposits `deposit` (see below) to cover a 9.5 win.
    uint256 amount;
    // Last moment players may join.
    uint64 deadline;
    // Last moment players may reveal; set when the round turns Ready.
    uint64 revealDeadline;
    uint8 maxPlayers;
    uint8 revealCount;
    RoundStatus status;
    // Play when someone won; None when the round was cancelled.
    Choice winningChoice;
    address[] players;
    mapping(address => PlayerState) playerStates;
    // Unused since commitments became global (see NineAndHalfStorageV1.commitmentUsed).
    // Kept so `deposit` stays in the slot the deployed impl writes it to.
    mapping(bytes32 => bool) __deprecatedCommitmentUsed;
    // What each player deposited: amount * MAX_MULTIPLIER. Appended after the mappings
    // so the layout stays upgrade-safe; 0 marks a round created before the multiplier
    // existed, which deposited `amount` and still settles 1:1.
    uint256 deposit;
}

struct NineAndHalfStorageV1 {
    // Rounds start at id 1; 0 is never a valid round id.
    uint256 nextRoundId;
    mapping(uint256 => Round) rounds;

    // Only allowlisted tokens can be staked (no fee-on-transfer / rebasing tokens).
    mapping(address => bool) allowedTokens;

    // Seconds players have to reveal once a round is Ready.
    uint64 revealWindow;

    // Payouts that could not be pushed (e.g. winner frozen by the token), claimable later.
    mapping(address => mapping(address => uint256)) pendingWithdrawals;

    // Pause state: blocks createRound / joinRound only, so running rounds can always finish.
    bool paused;

    // Reentrancy guard
    uint256 reentrancyStatus;

    // Initialization flag
    bool initialized;

    // Rounds still Open or Ready (iteration order is NOT stable: swap-and-pop)
    EnumerableSet.UintSet activeRounds;

    // Longest join window createRound accepts (deadline - block.timestamp); 0 = DEFAULT_JOIN_WINDOW.
    uint64 maxJoinWindow;

    // Smallest stake createRound accepts per token, in the token's own units. 0 means not
    // configured: createRound rejects the token until setMinStake gives it a minimum.
    mapping(address => uint256) minStakes;

    // Legacy, read-only: commitments placed before the per-player key below existed.
    // Keyed by commitment alone, so anyone could pre-mark someone else's commitment
    // and revert their createRound / joinRound. Still checked so a pre-upgrade
    // commitment cannot be reused; never written any more.
    mapping(bytes32 => bool) commitmentUsed;

    // Rounds still Open or Ready in which the player holds a seat (creator or joiner).
    // Lets getPlayerActiveRounds read one player's rounds instead of scanning activeRounds.
    // Rounds already running when this field was introduced are not in it.
    mapping(address => EnumerableSet.UintSet) playerActiveRounds;

    // Every commitment a player ever placed, across all rounds. Commitments are bound to
    // the player, so a copied one could never be revealed; this rejects a player reusing
    // their own (choice, seed) in a later round, which would hand the seed to the
    // opponent before they commit. Keyed per player so nobody can burn another
    // player's commitment by front-running it.
    mapping(address => mapping(bytes32 => bool)) playerCommitmentUsed;

    // Most active rounds (playerActiveRounds) a player may hold when calling createRound;
    // 0 = DEFAULT_MAX_PLAYER_ACTIVE_ROUNDS. joinRound is not capped (the house joins every round).
    uint32 maxPlayerActiveRounds;

    // Reserve slots for future upgrades
    uint256[32] __gap;
}

library NineAndHalfStorageLib {
    function getV1() internal pure returns (NineAndHalfStorageV1 storage s) {
        bytes32 slot = NINE_AND_HALF_STORAGE_V1;
        assembly {
            s.slot := slot
        }
    }
}
