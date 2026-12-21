// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {GameRouterV2} from "./GameRouterV2.sol";
import {GameExtensionHost} from "./GameExtensionV2.sol";
import {GameIds} from "./IGameVersion.sol";
import {SicBoV2Impl} from "./sic-bo/SicBoV2Impl.sol";
import {SicBoV2Ext} from "./sic-bo/SicBoV2Ext.sol";
import {SicBoV2Common} from "./sic-bo/SicBoV2Common.sol";
import {LuckyNumberV2Impl} from "./lucky-number/LuckyNumberV2Impl.sol";
import {LuckyNumberV2Ext} from "./lucky-number/LuckyNumberV2Ext.sol";
import {FruitMachineV2Impl} from "./fruit-machine/FruitMachineV2Impl.sol";
import {FruitMachineV2Ext} from "./fruit-machine/FruitMachineV2Ext.sol";

// Impl + extension (SPEC D20), the parts the game tests do not cover.
contract GameExtensionV2Test is Test {
    address owner = address(0x1);

    function test_ImplRejectsExtensionWithoutCode() public {
        vm.expectRevert(GameExtensionHost.InvalidExtension.selector);
        new SicBoV2Impl(address(0xdead));
        vm.expectRevert(GameExtensionHost.InvalidExtension.selector);
        new SicBoV2Impl(address(0));
    }

    // Another game's extension would run on this game's storage layout.
    function test_ImplRejectsOtherGamesExtension() public {
        address lucky = address(new LuckyNumberV2Ext());
        address fruit = address(new FruitMachineV2Ext());
        address sicBo = address(new SicBoV2Ext());
        vm.expectRevert(GameExtensionHost.InvalidExtension.selector);
        new SicBoV2Impl(lucky);
        vm.expectRevert(GameExtensionHost.InvalidExtension.selector);
        new LuckyNumberV2Impl(fruit);
        vm.expectRevert(GameExtensionHost.InvalidExtension.selector);
        new FruitMachineV2Impl(sicBo);
    }

    // A contract with code but no extensionGame() is refused too (the call reverts).
    function test_ImplRejectsNonExtension() public {
        vm.expectRevert();
        new SicBoV2Impl(address(this));
    }

    function test_ExtensionGames() public {
        assertEq(new SicBoV2Ext().extensionGame(), GameIds.SIC_BO);
        assertEq(new LuckyNumberV2Ext().extensionGame(), GameIds.LUCKY_NUMBER);
        assertEq(new FruitMachineV2Ext().extensionGame(), keccak256("game.fruit-machine"));
    }

    function test_RouterReachesBoth() public {
        SicBoV2Ext ext = new SicBoV2Ext();
        SicBoV2Impl impl = new SicBoV2Impl(address(ext));
        GameRouterV2 router = new GameRouterV2(address(impl), owner);
        assertEq(SicBoV2Impl(payable(address(router))).extension(), address(ext));
        assertEq(impl.extension(), address(ext));
        // Moved: initialize, setTokenAllowed (owner check on the router's owner), a view.
        SicBoV2Ext(address(router)).initialize();
        vm.prank(owner);
        SicBoV2Ext(address(router)).setTokenAllowed(address(0), true);
        assertTrue(SicBoV2Ext(address(router)).isTokenAllowed(address(0)));
        // Custom errors from the extension reach the caller unchanged.
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        SicBoV2Ext(address(router)).setTokenAllowed(address(0), false);
        // Payable through the fallback: fundHouse keeps msg.value.
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        SicBoV2Ext(address(router)).fundHouse{value: 1 ether}(address(0), 1 ether);
        assertEq(SicBoV2Ext(address(router)).availableLiquidity(address(0)), 1 ether);
        assertEq(address(router).balance, 1 ether);
    }

    // A selector neither contract has still reverts without data, as before the split.
    function test_UnknownSelectorRevertsEmpty() public {
        SicBoV2Impl impl = new SicBoV2Impl(address(new SicBoV2Ext()));
        GameRouterV2 router = new GameRouterV2(address(impl), owner);
        (bool ok, bytes memory ret) = address(router).call(abi.encodeWithSignature("nope()"));
        assertFalse(ok);
        assertEq(ret.length, 0);
    }

    // Called directly, the extension has its own empty storage: no owner, nothing to take.
    function test_ExtensionDirectCallHasNoOwner() public {
        SicBoV2Ext ext = new SicBoV2Ext();
        vm.prank(owner);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        ext.setTokenAllowed(address(0), true);
    }
}
