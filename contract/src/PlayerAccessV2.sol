// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// Per-router player access lists (SPEC D17, §5.4): a denylist and an allowlist, each with
// its own switch. The denylist wins: a player on it is refused even when also allowlisted.
// Only entries that put money in (bets, new rounds, game-balance deposits and spins) check
// it; lock, reveal, claim, settle, withdraw and the like never do, so taking a player off
// the lists can never strand money already staked.
//
// The lists are mappings, not enumerable on chain: AccessListUpdated is the record, and
// the admin page rebuilds both lists from it (like the token list from TokenAllowed).

// List ids for setAccessList and AccessListUpdated, also the bits of a player's flags.
uint8 constant ACCESS_DENYLIST = 1;
uint8 constant ACCESS_ALLOWLIST = 2;

// Lives inside each game's own storage struct (in place of two __gap slots).
struct PlayerAccess {
    mapping(address => uint8) flags; // ACCESS_DENYLIST | ACCESS_ALLOWLIST bits
    bool denylistOn;
    bool allowlistOn;
}

abstract contract PlayerAccessV2 {
    event AccessModeUpdated(bool denylistOn, bool allowlistOn);
    event AccessListUpdated(uint8 indexed list, address indexed player, bool listed);

    error PlayerNotAllowed(address player);
    error InvalidAccessList();

    // The game's PlayerAccess and its owner check (each impl has its own NotOwner).
    function _access() internal view virtual returns (PlayerAccess storage);
    function _checkOwner() internal view virtual;

    // Both switches start off: a router upgraded to this version behaves as before.
    function setAccessMode(bool denylistOn, bool allowlistOn) external {
        _checkOwner();
        PlayerAccess storage a = _access();
        a.denylistOn = denylistOn;
        a.allowlistOn = allowlistOn;
        emit AccessModeUpdated(denylistOn, allowlistOn);
    }

    // Adds (listed) or removes players on one list; the other list is left as it is.
    function setAccessList(uint8 list, address[] calldata players, bool listed) external {
        _checkOwner();
        if (list != ACCESS_DENYLIST && list != ACCESS_ALLOWLIST) revert InvalidAccessList();
        mapping(address => uint8) storage flags = _access().flags;
        for (uint256 i; i < players.length; ++i) {
            address p = players[i];
            flags[p] = listed ? flags[p] | list : flags[p] & ~list;
            emit AccessListUpdated(list, p, listed);
        }
    }

    function accessMode() external view returns (bool denylistOn, bool allowlistOn) {
        PlayerAccess storage a = _access();
        return (a.denylistOn, a.allowlistOn);
    }

    function accessListed(address player) external view returns (bool denylisted, bool allowlisted) {
        uint8 f = _access().flags[player];
        return (f & ACCESS_DENYLIST != 0, f & ACCESS_ALLOWLIST != 0);
    }

    // Whether player may place a bet / open a round now, given both switches.
    function canPlay(address player) public view returns (bool) {
        PlayerAccess storage a = _access();
        bool denyOn = a.denylistOn;
        bool allowOn = a.allowlistOn;
        if (!denyOn && !allowOn) return true;
        uint8 f = a.flags[player];
        if (denyOn && f & ACCESS_DENYLIST != 0) return false;
        return !allowOn || f & ACCESS_ALLOWLIST != 0;
    }

    function _checkAccess(address player) internal view {
        if (!canPlay(player)) revert PlayerNotAllowed(player);
    }
}
