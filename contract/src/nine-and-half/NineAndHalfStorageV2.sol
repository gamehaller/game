// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {Choice, RoundStatus, Outcome} from "./NineAndHalfStorage.sol";
import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Storage slot for the V2 (daemon-less, player vs house) implementation. Not shared with
// V1: a V1 router is never upgraded to V2, V2 is only used for new deployments.
bytes32 constant NINE_AND_HALF_STORAGE_V2 = keccak256("game.nine-and-half.storage.v2");

struct PlayerStateV2 {
    bytes32 commitment;
    Choice choice;
    Outcome outcome;
    // Total paid back to this player: deposit +/- what changed hands.
    uint256 payout;
    // Revealed seed (the house seed is derived from the createBlock hash); both seeds
    // together decide the deal.
    bytes32 seed;
}

struct RoundV2 {
    address creator;
    address token;
    // Base bet. Each side (the creator and the house) deposits `deposit` = amount * 2.
    uint256 amount;
    // Validated as in V1 but unused: the house joins in createRound.
    uint64 deadline;
    // Last moment the creator may reveal (the house hash may run out earlier).
    uint64 revealDeadline;
    uint8 maxPlayers;
    uint8 revealCount;
    RoundStatus status;
    // Always Play once settled.
    Choice winningChoice;
    // Block of createRound: its hash decides the house choice.
    uint64 createBlock;
    // [creator, house]
    address[] players;
    mapping(address => PlayerStateV2) playerStates;
    // What each side deposited: amount * MAX_MULTIPLIER.
    uint256 deposit;
}

struct NineAndHalfStorageV2 {
    // Rounds start at id 1; 0 is never a valid round id.
    uint256 nextRoundId;
    mapping(uint256 => RoundV2) rounds;

    // Only allowlisted tokens can be staked (no fee-on-transfer / rebasing tokens).
    mapping(address => bool) allowedTokens;

    // Seconds the creator has to reveal once the round is created (it is Ready at once).
    uint64 revealWindow;

    // Payouts that could not be pushed (e.g. winner frozen by the token), claimable later.
    mapping(address => mapping(address => uint256)) pendingWithdrawals;

    // Pause state: blocks createRound only, so running rounds can always finish.
    bool paused;

    // Reentrancy guard
    uint256 reentrancyStatus;

    // Initialization flag
    bool initialized;

    // Rounds still Ready (iteration order is NOT stable: swap-and-pop)
    EnumerableSet.UintSet activeRounds;

    // Longest join window createRound accepts (deadline - block.timestamp); 0 = DEFAULT_JOIN_WINDOW.
    uint64 maxJoinWindow;

    // Smallest stake createRound accepts per token; 0 = not configured (token rejected).
    mapping(address => uint256) minStakes;

    // Rounds still Ready in which the player is the creator (the house is not indexed).
    mapping(address => EnumerableSet.UintSet) playerActiveRounds;

    // Every commitment a player ever placed, so a player cannot reuse a (choice, seed).
    mapping(address => mapping(bytes32 => bool)) playerCommitmentUsed;

    // Most active rounds a player may hold when calling createRound; 0 = default.
    uint32 maxPlayerActiveRounds;

    // House money per token that is not staked in a running round. Only fundHouse and
    // house payouts add to it; only createRound (house stake) and withdrawHouse take from it.
    mapping(address => uint256) houseBalance;

    // Lowest round id that may still be Ready: createRound's lazy settlement scans
    // forward from here (rounds are created in id order).
    uint256 settleCursor;

    // v1.0.2: largest stake (base bet) createRound accepts per token; 0 = no cap, so the
    // limit is only the house balance (as before v1.0.2). Bounds what a creator who also
    // produces the createRound block can take per round (SPEC §2.3).
    mapping(address => uint256) maxStakes;

    // v1.1.0: player access lists (SPEC D17), two slots taken from __gap.
    PlayerAccess access;

    // v1.2.0: on-chain token list (SPEC D19), two slots taken from __gap.
    TokenList tokenList;

    // v1.3.0: house rake (SPEC D21), four slots taken from __gap.
    HouseRake rake;
    // Reserve slots for future upgrades
    uint256[23] __gap;
}

library NineAndHalfStorageV2Lib {
    function getV2() internal pure returns (NineAndHalfStorageV2 storage s) {
        bytes32 slot = NINE_AND_HALF_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
