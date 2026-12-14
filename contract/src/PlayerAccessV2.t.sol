// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {PlayerAccess, PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "./PlayerAccessV2.sol";

// The module alone, behind a plain owner check; each game's test covers its entries.
contract PlayerAccessHarness is PlayerAccessV2 {
    error NotOwner();

    PlayerAccess internal a;
    address internal immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function _access() internal view override returns (PlayerAccess storage) {
        return a;
    }

    function _checkOwner() internal view override {
        if (msg.sender != owner) revert NotOwner();
    }

    function enter() external view {
        _checkAccess(msg.sender);
    }
}

contract PlayerAccessV2Test is Test {
    PlayerAccessHarness acl;
    address owner = address(0x1);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    function setUp() public {
        acl = new PlayerAccessHarness(owner);
    }

    function _one(address p) internal pure returns (address[] memory ps) {
        ps = new address[](1);
        ps[0] = p;
    }

    function _list(uint8 list, address p, bool listed) internal {
        vm.prank(owner);
        acl.setAccessList(list, _one(p), listed);
    }

    function _mode(bool deny, bool allow) internal {
        vm.prank(owner);
        acl.setAccessMode(deny, allow);
    }

    function test_DefaultsOpen() public {
        (bool d, bool al) = acl.accessMode();
        assertFalse(d);
        assertFalse(al);
        assertTrue(acl.canPlay(alice));
        vm.prank(alice);
        acl.enter();
    }

    function test_OnlyOwner() public {
        vm.startPrank(alice);
        vm.expectRevert(PlayerAccessHarness.NotOwner.selector);
        acl.setAccessMode(true, true);
        vm.expectRevert(PlayerAccessHarness.NotOwner.selector);
        acl.setAccessList(ACCESS_ALLOWLIST, _one(alice), true);
        vm.stopPrank();
    }

    function test_InvalidList() public {
        vm.startPrank(owner);
        for (uint8 l = 0; l < 8; l++) {
            if (l == ACCESS_DENYLIST || l == ACCESS_ALLOWLIST) continue;
            vm.expectRevert(PlayerAccessV2.InvalidAccessList.selector);
            acl.setAccessList(l, _one(alice), true);
        }
        vm.stopPrank();
    }

    function test_Events() public {
        vm.expectEmit(address(acl));
        emit PlayerAccessV2.AccessModeUpdated(true, false);
        _mode(true, false);

        address[] memory ps = new address[](2);
        ps[0] = alice;
        ps[1] = bob;
        vm.expectEmit(address(acl));
        emit PlayerAccessV2.AccessListUpdated(ACCESS_ALLOWLIST, alice, true);
        vm.expectEmit(address(acl));
        emit PlayerAccessV2.AccessListUpdated(ACCESS_ALLOWLIST, bob, true);
        vm.prank(owner);
        acl.setAccessList(ACCESS_ALLOWLIST, ps, true);
    }

    // The two lists are independent: adding or removing on one leaves the other.
    function test_ListsIndependent() public {
        _list(ACCESS_DENYLIST, alice, true);
        _list(ACCESS_ALLOWLIST, alice, true);
        (bool d, bool al) = acl.accessListed(alice);
        assertTrue(d && al);
        _list(ACCESS_DENYLIST, alice, false);
        (d, al) = acl.accessListed(alice);
        assertFalse(d);
        assertTrue(al);
        _list(ACCESS_ALLOWLIST, alice, false);
        _list(ACCESS_ALLOWLIST, alice, false); // removing twice is a no-op
        (d, al) = acl.accessListed(alice);
        assertFalse(d || al);
    }

    function test_AllowlistOnly() public {
        _mode(false, true);
        assertFalse(acl.canPlay(alice));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, alice));
        acl.enter();
        _list(ACCESS_ALLOWLIST, alice, true);
        vm.prank(alice);
        acl.enter();
        assertFalse(acl.canPlay(bob));
    }

    // Denylist wins over the allowlist.
    function test_DenylistWins() public {
        _list(ACCESS_ALLOWLIST, alice, true);
        _list(ACCESS_DENYLIST, alice, true);
        _mode(true, true);
        assertFalse(acl.canPlay(alice));
        // Denylist switched off: the allowlist entry counts again.
        _mode(false, true);
        assertTrue(acl.canPlay(alice));
    }

    // A list whose switch is off is ignored, but kept for when it is switched back on.
    function test_SwitchOffKeepsList() public {
        _list(ACCESS_DENYLIST, alice, true);
        assertTrue(acl.canPlay(alice));
        _mode(true, false);
        assertFalse(acl.canPlay(alice));
        assertTrue(acl.canPlay(bob));
        _mode(false, false);
        assertTrue(acl.canPlay(alice));
    }

    // canPlay is exactly: not (denylist on and denylisted), and (allowlist off or allowlisted).
    function testFuzz_CanPlayRule(bool denyOn, bool allowOn, bool denied, bool allowed) public {
        if (denied) _list(ACCESS_DENYLIST, alice, true);
        if (allowed) _list(ACCESS_ALLOWLIST, alice, true);
        _mode(denyOn, allowOn);
        bool want = !(denyOn && denied) && (!allowOn || allowed);
        assertEq(acl.canPlay(alice), want);
        vm.prank(alice);
        if (!want) vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, alice));
        acl.enter();
        // Nobody else is affected by alice's entries.
        assertEq(acl.canPlay(bob), !allowOn);
    }
}
