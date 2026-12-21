// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Storage of the daemon-less fruit machine (contract/src/SPEC.md §4C).
bytes32 constant FRUIT_MACHINE_STORAGE_V2 = keccak256("game.fruit-machine.storage.v2");

// Symbols, in the order of bets[]: apple, orange, mango, bell, watermelon, star, seven, BAR.
uint256 constant FM_SYMBOLS = 8;

enum FmStatus {
    None,
    Pending, // waiting for the hash of spinBlock
    Settled
}

// How the board lit up (the prototype's draw modes). Normal and BarShoot come from a
// plain stop; the rest from a LUCK stop.
enum FmMode {
    Normal,
    BarShoot, // stopped on a BAR, plus one BAR of the other size
    Train,
    LuckyLight,
    SmallFour,
    BigFour,
    BigThree,
    SmallThree,
    Scatter,
    SixLuck,
    FourSeas,
    EightTreasures,
    NineLamps,
    SmallSlam,
    Fortune,
    Lightning, // one cell, paid twice
    GrandSlam
}

struct FmSpin {
    address player;
    uint64 spinBlock;
    FmStatus status;
    FmMode mode; // valid once settled and not forfeited
    uint8 target; // cell the light stopped on (0..23)
    bool forfeited; // settled after the hash of spinBlock expired: the stake is lost
    address token;
    uint32 lit; // bit i = cell i lit (valid as mode)
    // v1.1.0: placed by spinFor from the player's game balance; the payout is credited back to it.
    bool fromBalance;
    // v1.2.0: draw table (odds) in force when the spin was placed; 0 = the built-in table.
    uint32 oddsId;
    uint256 stake; // sum of bets
    // Locked from houseBalance at spin time: worstCase(bets) - stake.
    uint256 houseStake;
    uint256 payout;
    uint128[8] bets;
}

// v1.2.0: an owner-set draw table. Same packing as the built-in constants: normal stop weight of
// cell i in bits 32(i%8) of normal[i/8]; LUCK program i (Train..GrandSlam) in bits 16i of modes.
struct FmOdds {
    uint256 normal0;
    uint256 normal1;
    uint256 normal2;
    uint256 modes;
    uint64 normalTotal;
    uint32 modesTotal;
    uint16 luckBps; // chance of a LUCK stop, out of 10000
}

struct FruitMachineStorageV2 {
    // Spins start at id 1.
    uint256 nextSpinId;
    mapping(uint256 => FmSpin) spins;
    mapping(address => bool) allowedTokens;
    // Per token, minimum stake of a spin (sum of its bets); 0 = not configured.
    mapping(address => uint256) minStakes;
    // Per token, maximum stake of a spin; 0 = no cap.
    mapping(address => uint256) maxStakes;
    // Per token, maximum bet on one symbol; required before the token is allowed (never 0).
    mapping(address => uint256) maxSymbolStakes;
    // House money not locked in a pending spin.
    mapping(address => uint256) houseBalance;
    // The player's game balance per token, claimable with withdraw(): payouts that could not be
    // pushed, and since v1.1.0 deposits and the payouts of spins from the balance.
    mapping(address => mapping(address => uint256)) pendingWithdrawals;
    bool paused;
    bool initialized;
    uint256 reentrancyStatus;
    // Lowest spin id that may still be Pending: spin()'s lazy settlement starts here.
    uint256 settleCursor;
    // v1.1.0: player => address that may spinFor them (the page's game wallet).
    mapping(address => address) delegates;
    // v1.2.0: draw tables 1..oddsId; oddsId is the one new spins use (0 = built-in).
    mapping(uint256 => FmOdds) odds;
    uint256 oddsId;
    // v1.3.0: player access lists (SPEC D17), two slots taken from __gap.
    PlayerAccess access;
    // v1.4.0: on-chain token list (SPEC D19), two slots taken from __gap.
    TokenList tokenList;
    // v1.6.0: house rake (SPEC D21), four slots taken from __gap.
    HouseRake rake;
    uint256[29] __gap;
}

library FruitMachineStorageV2Lib {
    function get() internal pure returns (FruitMachineStorageV2 storage s) {
        bytes32 slot = FRUIT_MACHINE_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
