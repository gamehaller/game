// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// The round, bet and per-token structs are V1's, unchanged: V2 keeps their fields (seedHash
// and seed simply stay 0) so the views and events stay ABI-identical.
import {Round, Bet, PICK_COUNT} from "./LuckyNumberStorage.sol";
import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Own namespace: V2 is only deployed fresh (no V1 -> V2 upgrade), so it never reads V1 state.
bytes32 constant LUCKY_NUMBER_STORAGE_V2 = keccak256("game.lucky-number.storage.v2");

struct LuckyNumberStorageV2 {
    // Rounds and bets start at id 1; 0 is never a valid id.
    uint256 nextRoundId;
    uint256 nextBetId;
    mapping(uint256 => Round) rounds;
    mapping(uint256 => Bet) bets;
    mapping(address => uint256[]) playerBets;

    // Unused in V2 (no operator); kept so setOperator / isOperator keep their meaning.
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

    // Total returned on a win per pick, in basis points of the stake (20000 = 2x).
    // Index None is unused (0).
    uint32[PICK_COUNT] multiplierBps;
    // Only sets the displayed revealDeadline of new rounds; nothing checks it in V2.
    uint64 revealWindow;
    // Seconds before revealTime that betting closes; snapshotted per round.
    uint64 betCutoff;
    // Seconds from a round's first bet to its revealTime; read when a round opens.
    uint64 roundDuration;

    // Pause state: blocks placeBet (and so new rounds) only, so running rounds can always finish.
    bool paused;

    // Reentrancy guard
    uint256 reentrancyStatus;

    // Initialization flag
    bool initialized;

    // Lowest round id that may still be Open. Rounds open in id order but can be revealed
    // out of order (reveal / claim on a newer round), so ids below it are all final and
    // the lazy advance skips final ids above it.
    uint256 openHead;

    // Revealed (and forfeited) round ids in reveal order, for the recent-results view.
    uint256[] revealedRounds;

    // v1.1.0: player access lists (SPEC D17), two slots taken from __gap.
    PlayerAccess access;

    // v1.2.0: on-chain token list (SPEC D19), two slots taken from __gap.
    TokenList tokenList;

    // v1.4.0: house rake (SPEC D21), four slots taken from __gap.
    HouseRake rake;
    // Reserve slots for future upgrades
    uint256[24] __gap;
}

library LuckyNumberStorageV2Lib {
    function get() internal pure returns (LuckyNumberStorageV2 storage s) {
        bytes32 slot = LUCKY_NUMBER_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
