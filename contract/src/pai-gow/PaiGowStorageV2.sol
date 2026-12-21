// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {PlayerAccess} from "../PlayerAccessV2.sol";
import {TokenList} from "../TokenListV2.sol";
import {HouseRake} from "../HouseRakeV2.sol";

// Pai gow (小牌九) has no V1, so its types are its own. Values line up with the other draw
// games (Open = 1, Revealed = 2; Pending / Won / Lost = 0 / 1 / 2) so the frontend can share
// its status handling; there is no Cancelled round and no Refunded bet (SPEC D2).

bytes32 constant PAI_GOW_STORAGE_V2 = keccak256("game.pai-gow.storage.v2");

enum RoundStatus {
    None, // round id does not exist
    Open, // taking bets until betDeadline, then waiting for lock and reveal
    Revealed // tiles dealt (or forfeited: entropy 0); winners claim their payout
}

// Derived from the round, never stored: a bet is Pending until its round is final.
enum BetOutcome {
    Pending,
    Won,
    Lost
}

// What a round holds in one token. Every bet is on the player hand (閒), so the whole
// round wins or loses together: the worst case is simply the sum of payouts.
struct TokenTotals {
    uint256 amount;
    uint256 payout;
    // What the round still holds in this token out of the global reserved: the payouts
    // while Open, then what its unclaimed winners are owed once final.
    uint256 reserved;
}

struct Round {
    // The lock block's hash, saved at reveal; 0 while Open, and on a forfeited round.
    bytes32 entropy;
    // Bets are accepted while block.timestamp < betDeadline (= revealTime - betCutoff).
    uint64 betDeadline;
    uint64 revealTime;
    // Block of the lock (0 = not locked). Its hash is the round's entropy.
    uint64 lockBlock;
    RoundStatus status;
    // Whether the player hand beat the banker hand; false while Open and on a forfeit.
    bool playerWins;
    // Tile ids 0..31 (see PaiGowV2Impl): player's two, then the banker's two. All 0 until
    // revealed and on a forfeit (0 is also 天牌's id, so read them only when entropy != 0).
    uint8[4] tiles;
    // Bets still owed a claim once the round is final.
    uint256 owedBets;
    uint256[] betIds;
    // Tokens bet in this round (each once), with their totals.
    address[] tokens;
    mapping(address => TokenTotals) totals;
}

struct Bet {
    address player;
    bool claimed;
    address token;
    uint256 roundId;
    uint256 amount;
    // amount * multiplier at bet time: paid on a win.
    uint256 payout;
}

struct PaiGowStorageV2 {
    // Rounds and bets start at id 1; 0 is never a valid id.
    uint256 nextRoundId;
    uint256 nextBetId;
    mapping(uint256 => Round) rounds;
    mapping(uint256 => Bet) bets;
    mapping(address => uint256[]) playerBets;

    // Only allowlisted tokens can be bet (no fee-on-transfer / rebasing tokens).
    mapping(address => bool) allowedTokens;
    // Per-token, per-bet limits; maxBet 0 means no upper limit.
    mapping(address => uint256) minBet;
    mapping(address => uint256) maxBet;

    // Liabilities per token, both covered by the contract balance at all times:
    // reserved = sum of TokenTotals.reserved over all rounds; pendingTotal = sum of
    // pendingWithdrawals. Everything above them is the house's free liquidity.
    mapping(address => uint256) reserved;
    mapping(address => uint256) pendingTotal;

    // Payouts that could not be pushed (e.g. winner frozen by the token), claimable later.
    mapping(address => mapping(address => uint256)) pendingWithdrawals;

    // Total returned on a win, in basis points of the stake (20000 = 2x).
    uint32 multiplierBps;
    // Seconds before revealTime that betting closes; snapshotted per round.
    uint64 betCutoff;
    // Seconds from a round's first bet to its revealTime; read when a round opens.
    uint64 roundDuration;

    // Pause state: blocks placeBet (and so new rounds) only, so running rounds can always finish.
    bool paused;

    uint256 reentrancyStatus;
    bool initialized;

    // Lowest round id that may still be Open (see SicBoV2Impl / SPEC §3.5).
    uint256 openHead;

    // Revealed (and forfeited) round ids in reveal order, for the recent-results view.
    uint256[] revealedRounds;

    // v1.1.0: player access lists (SPEC D17), two slots taken from __gap.
    PlayerAccess access;

    // v1.2.0: on-chain token list (SPEC D19), two slots taken from __gap.
    TokenList tokenList;

    // v1.3.0: house rake (SPEC D21), four slots taken from __gap.
    HouseRake rake;
    // Reserve slots for future upgrades
    uint256[32] __gap;
}

library PaiGowStorageV2Lib {
    function get() internal pure returns (PaiGowStorageV2 storage s) {
        bytes32 slot = PAI_GOW_STORAGE_V2;
        assembly {
            s.slot := slot
        }
    }
}
