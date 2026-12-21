// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// House rake (SPEC D21): the house keeps a share of what a player wins, per token. Only the
// net win is raked (paid out minus what the player put in); a stake returned on a push, a
// refund or a forfeit is never raked. The rake simply stays with the house: in the draw
// games the bet's payout is that much smaller (and so is its reservation), in the other
// games it stays in houseBalance like a lost stake. No separate ledger, so every balance
// invariant holds as before.
//
// The rate is locked when the money goes in: draw games write the raked payout into the bet,
// the other games keep the rate of each round (or spin) here, so changing the rate never
// changes a running round.
//
// For the frontends: rakeBps(token) is the rate now; rakeBpsOf(id) the rate locked for a
// round / spin (non-draw games); rakeOf(id) is a bet's / round's rake
// (draw games: taken from the payout if the bet wins, known at bet time; other games: what
// the settlement took, 0 before); rakeTotal(token) is all rake taken (draw games: counted when
// a winning bet is claimed). RakeTaken is emitted with every payout that was raked.

uint16 constant RAKE_BPS_DENOMINATOR = 10_000;
// Highest settable rate: 20% of the net win.
uint16 constant MAX_RAKE_BPS = 2_000;

// Lives inside each game's own storage struct (in place of four __gap slots).
struct HouseRake {
    mapping(address => uint16) bps; // token => current rate
    mapping(uint256 => uint16) idBps; // round / spin id => rate locked when it opened (non-draw games)
    mapping(uint256 => uint256) taken; // bet / round / spin id => rake (see rakeOf)
    mapping(address => uint256) total; // token => rake taken so far
}

library HouseRakeLib {
    event RakeTaken(uint256 indexed id, address indexed player, address indexed token, uint256 amount);

    // Draw games: the multiplier (basis points, total return) after the rake, so a bet's
    // payout is amount * netMultiplier / BPS and every liquidity bound written for the
    // multiplier still holds with it. Never below 1x.
    function netMultiplier(uint256 multiplierBps, uint16 bps) internal pure returns (uint256) {
        if (bps == 0 || multiplierBps <= RAKE_BPS_DENOMINATOR) return multiplierBps;
        return RAKE_BPS_DENOMINATOR
            + (multiplierBps - RAKE_BPS_DENOMINATOR) * (RAKE_BPS_DENOMINATOR - bps) / RAKE_BPS_DENOMINATOR;
    }

    // The rake on a payout to a player who put in `stake`: a share of the net win only.
    function cut(uint16 bps, uint256 stake, uint256 payout) internal pure returns (uint256) {
        if (bps == 0 || payout <= stake) return 0;
        return (payout - stake) * bps / RAKE_BPS_DENOMINATOR;
    }

    // Non-draw games, when a round / spin opens: lock the token's current rate for it.
    function lock(HouseRake storage h, uint256 id, address token) internal {
        uint16 bps = h.bps[token];
        if (bps != 0) h.idBps[id] = bps;
    }

    // Non-draw games, at settlement: the rake on this payout at the id's locked rate, recorded
    // and counted; the caller pays payout - rake and leaves the rake to the house.
    function take(HouseRake storage h, uint256 id, address player, address token, uint256 stake, uint256 payout)
        internal
        returns (uint256 rake)
    {
        rake = cut(h.idBps[id], stake, payout);
        if (rake != 0) {
            h.taken[id] = rake;
            h.total[token] += rake;
            emit RakeTaken(id, player, token, rake);
        }
    }

    // Draw games, at bet time: the bet's payout after the rake, and the rake it carries if it
    // wins (recorded for rakeOf).
    function quote(HouseRake storage h, uint256 betId, address token, uint256 amount, uint256 multiplierBps)
        internal
        returns (uint256 payout)
    {
        uint16 bps = h.bps[token];
        uint256 gross = amount * multiplierBps / RAKE_BPS_DENOMINATOR;
        if (bps == 0) return gross;
        payout = amount * netMultiplier(multiplierBps, bps) / RAKE_BPS_DENOMINATOR;
        if (gross > payout) h.taken[betId] = gross - payout;
    }

    // Draw games, when a winning bet is paid: count the rake it carried.
    function claimed(HouseRake storage h, uint256 betId, address player, address token) internal {
        uint256 rake = h.taken[betId];
        if (rake != 0) {
            h.total[token] += rake;
            emit RakeTaken(betId, player, token, rake);
        }
    }
}

// The owner setting and the views. Split games (SPEC D20) inherit it in their extension.
abstract contract HouseRakeV2 {
    event RakeBpsUpdated(address indexed token, uint16 bps);

    error InvalidRakeBps();

    // The game's HouseRake and its owner check (each impl has its own NotOwner).
    function _rakeStorage() internal view virtual returns (HouseRake storage);
    function _checkOwner() internal view virtual;

    // Applies to bets placed / rounds opened afterwards. 0 (the default) turns the rake off.
    function setRakeBps(address token, uint16 bps) external {
        _checkOwner();
        if (bps > MAX_RAKE_BPS) revert InvalidRakeBps();
        _rakeStorage().bps[token] = bps;
        emit RakeBpsUpdated(token, bps);
    }

    function rakeBps(address token) external view returns (uint16) {
        return _rakeStorage().bps[token];
    }

    function rakeOf(uint256 id) external view returns (uint256) {
        return _rakeStorage().taken[id];
    }

    // Non-draw games: the rate locked for this round / spin when it opened (0 = no rake).
    function rakeBpsOf(uint256 id) external view returns (uint16) {
        return _rakeStorage().idBps[id];
    }

    function rakeTotal(address token) external view returns (uint256) {
        return _rakeStorage().total[token];
    }
}
