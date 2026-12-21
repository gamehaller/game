// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Storage of the daemon-less zha jin hua (炸金花, contract/src/SPEC.md §4D).
bytes32 constant ZHA_JIN_HUA_STORAGE_V2 = keccak256("game.zha-jin-hua.storage.v2");

enum ZjhStatus {
    None,
    Active,
    Settled
}

enum ZjhOutcome {
    None,
    Win, // the player's hand beats the computer's: paid amount * multiplierBps / 10000
    Lose, // the computer's hand is higher: the stake is lost
    Tie, // equal hands: the computer wins (prototype rule), the stake is lost
    Forfeit // the deal's block hash expired before anyone settled: the stake is lost
}

struct ZjhRound {
    address player;
    // The block whose hash deals both hands.
    uint64 pendingBlock;
    // Multiplier when the round was created (the payout on a win, stake included).
    uint32 multiplierBps;
    ZjhStatus status;
    ZjhOutcome outcome;
    // Cards were written down at settlement (false on a Forfeit: they are unknowable).
    bool dealt;
    address token;
    // The player's stake. The house locks amount * multiplierBps / 10000 - amount.
    uint256 amount;
    // What the player got back (0 until settled, and when the player did not win).
    uint256 payout;
    // Cards 0..51 as the prototype numbers them: card % 13 is 0 = A, 1 = "2" ..
    // 9 = "10", 10 = J, 11 = Q, 12 = K; card / 13 is ♦ ♣ ♥ ♠.
    uint8[3] playerCards;
    uint8[3] computerCards;
}

struct ZhaJinHuaStorageV2 {
    // Rounds start at id 1.
    uint256 nextRoundId;
    mapping(uint256 => ZjhRound) rounds;
    mapping(address => bool) allowedTokens;
    // Per token; 0 = not configured (the token cannot be allowed).
    mapping(address => uint256) minStakes;
    // Per token; 0 = no cap.
    mapping(address => uint256) maxStakes;
    // House money not locked in a running round.
    mapping(address => uint256) houseBalance;
    // Payouts that could not be pushed, claimable with withdraw().
    mapping(address => mapping(address => uint256)) pendingWithdrawals;
    // The player's running round, 0 = none (one at a time).
    mapping(address => uint256) activeRound;
    bool paused;
    bool initialized;
    // Payout on a win in basis points, stake included (19466 = 1.9466x); new rounds use it.
    uint32 multiplierBps;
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

library ZhaJinHuaStorageV2Lib {
    function get() internal pure returns (ZhaJinHuaStorageV2 storage s) {
        bytes32 slot = ZHA_JIN_HUA_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
