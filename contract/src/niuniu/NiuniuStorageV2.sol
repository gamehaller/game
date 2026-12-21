// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Storage of the daemon-less niuniu (斗牛, contract/src/SPEC.md §4B).
bytes32 constant NIUNIU_STORAGE_V2 = keccak256("game.niuniu.storage.v2");

enum NnStatus {
    None,
    Active,
    Settled
}

enum NnOutcome {
    None,
    Win, // the player's hand beats the banker's: paid the player's multiplier
    Lose, // the banker's hand wins: the player pays the banker's multiplier
    Forfeit // the deal's block hash expired before anyone settled: the deposit is lost
}

struct NnRound {
    address player;
    // The block whose hash deals both hands.
    uint64 pendingBlock;
    NnStatus status;
    NnOutcome outcome;
    // Cards were written down at settlement (false on a Forfeit: they are unknowable).
    bool dealt;
    address token;
    // Base bet. The player deposits, and the house locks, MAX_MULTIPLIER times it.
    uint256 amount;
    // What the player got back (0 until settled, and on a Forfeit).
    uint256 payout;
    // Cards 0..51 as the prototype numbers them (card id - 1): card % 13 is
    // 0 = "2" .. 8 = "10", 9 = J, 10 = Q, 11 = K, 12 = A; card / 13 is ♦ ♣ ♥ ♠.
    uint8[5] playerCards;
    uint8[5] bankerCards;
}

struct NiuniuStorageV2 {
    // Rounds start at id 1.
    uint256 nextRoundId;
    mapping(uint256 => NnRound) rounds;
    mapping(address => bool) allowedTokens;
    // Per token, on the base bet; 0 = not configured (the token cannot be allowed).
    mapping(address => uint256) minStakes;
    // Per token, on the base bet; 0 = no cap.
    mapping(address => uint256) maxStakes;
    // House money not locked in a running round.
    mapping(address => uint256) houseBalance;
    // Payouts that could not be pushed, claimable with withdraw().
    mapping(address => mapping(address => uint256)) pendingWithdrawals;
    // The player's running round, 0 = none (one at a time).
    mapping(address => uint256) activeRound;
    bool paused;
    bool initialized;
    uint256 reentrancyStatus;
    // Lowest round id that may still be Active: createRound's lazy settlement starts here.
    uint256 settleCursor;
    // v1.1.0: player access lists (SPEC D17), two slots taken from __gap.
    PlayerAccess access;
    // v1.2.0: on-chain token list (SPEC D19), two slots taken from __gap.
    TokenList tokenList;
    // v1.3.0: house rake (SPEC D21), four slots taken from __gap.
    HouseRake rake;
    uint256[32] __gap;
}

library NiuniuStorageV2Lib {
    function get() internal pure returns (NiuniuStorageV2 storage s) {
        bytes32 slot = NIUNIU_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
