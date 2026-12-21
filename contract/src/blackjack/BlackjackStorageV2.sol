// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Storage of the daemon-less blackjack (contract/src/SPEC.md §4A).
bytes32 constant BLACKJACK_STORAGE_V2 = keccak256("game.blackjack.storage.v2");

enum BjStatus {
    None,
    Active,
    Settled
}

// The draw the hash of pendingBlock decides (SPEC §4A.2).
enum BjPending {
    None,
    Deal, // player cards 0 and 1, the dealer's up card
    Hit, // the player's next card
    Stand // the dealer's remaining cards
}

enum BjOutcome {
    None,
    Win, // pays 1:1
    Blackjack, // pays 3:2
    Push, // stake returned
    Lose,
    Forfeit // timed out, or the pending hash expired: the stake is lost
}

struct BjRound {
    address player;
    uint64 pendingBlock;
    BjStatus status;
    BjPending pending;
    BjOutcome outcome;
    address token;
    // May send hit / stand for the player (the page's game wallet); 0 = none.
    address delegate;
    // Last moment the player may act on the cards they were dealt.
    uint64 deadline;
    uint256 amount;
    // Locked from houseBalance at creation: ceil(amount * 1.5), the most a hand can win.
    uint256 houseStake;
    // What the player was paid (0 until settled, and on a loss).
    uint256 payout;
    // Cards 0..51 (rank = card % 13, 0 = ace; suit = card / 13), as drawn so far.
    uint8[] playerCards;
    uint8[] dealerCards;
}

struct BlackjackStorageV2 {
    // Rounds start at id 1.
    uint256 nextRoundId;
    mapping(uint256 => BjRound) rounds;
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
    // Seconds the player has for each decision.
    uint64 actionWindow;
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

library BlackjackStorageV2Lib {
    function get() internal pure returns (BlackjackStorageV2 storage s) {
        bytes32 slot = BLACKJACK_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
