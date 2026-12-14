// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {GameRouterV2} from "./GameRouterV2.sol";
import {GAME_PROXY_STORAGE_SLOT} from "./GameProxyStorage.sol";

// Minimal delegatecall target for router unit tests (named apart from GameRouter.t.sol's
// CounterImpl so artifacts stay unambiguous).
contract CounterImplV2 {
    bytes32 private constant COUNTER_SLOT = keccak256("game.test.counter");
    bytes32 public immutable game;
    uint16 public immutable minor;

    constructor(bytes32 game_, uint16 minor_) {
        game = game_;
        minor = minor_;
    }

    function version() external view returns (bytes32, uint16, uint16, uint16) {
        return (game, 2, minor, 0);
    }

    function setCounter(uint256 v) external {
        bytes32 slot = COUNTER_SLOT;
        assembly {
            sstore(slot, v)
        }
    }

    function counter() external view returns (uint256 v) {
        bytes32 slot = COUNTER_SLOT;
        assembly {
            v := sload(slot)
        }
    }
}

// Has code but no version(): a V1 impl, a token, any unrelated contract.
contract NoVersionImpl {
    function ping() external pure returns (uint256) {
        return 1;
    }
}

// Answers version() with too little data.
contract ShortVersionImpl {
    fallback(bytes calldata) external returns (bytes memory) {
        return abi.encode(bytes32(uint256(1)));
    }
}

contract GameRouterV2Test is Test {
    bytes32 constant GAME = keccak256("game.test");
    bytes32 constant OTHER_GAME = keccak256("game.other");

    GameRouterV2 public router;
    CounterImplV2 public impl;

    address public owner = address(0x1);
    address public alice = address(0x2);

    function setUp() public {
        impl = new CounterImplV2(GAME, 0);
        router = new GameRouterV2(address(impl), owner);
    }

    function test_RouterV2_ConstructorRejectsZero() public {
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        new GameRouterV2(address(0), owner);
        vm.expectRevert(GameRouterV2.InvalidOwner.selector);
        new GameRouterV2(address(impl), address(0));
    }

    function test_RouterV2_ConstructorRejectsEoa() public {
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        new GameRouterV2(alice, owner);
    }

    function test_RouterV2_ConstructorRejectsUndeployed() public {
        // Address the next CREATE from this test would use: nothing is deployed there yet.
        address future = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        assertEq(future.code.length, 0);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        new GameRouterV2(future, owner);
    }

    function test_RouterV2_StorageSlot() public view {
        assertEq(address(uint160(uint256(vm.load(address(router), GAME_PROXY_STORAGE_SLOT)))), address(impl));
        assertEq(address(uint160(uint256(vm.load(address(router), bytes32(uint256(GAME_PROXY_STORAGE_SLOT) + 1))))), owner);
        assertEq(GAME_PROXY_STORAGE_SLOT, keccak256("game.proxy.storage"));
    }

    function test_RouterV2_ConstructorEmits() public {
        vm.expectEmit(true, false, false, false);
        emit GameRouterV2.Upgraded(address(impl));
        vm.expectEmit(true, true, false, false);
        emit GameRouterV2.OwnershipTransferred(address(0), owner);
        GameRouterV2 r = new GameRouterV2(address(impl), owner);
        assertEq(r.implementation(), address(impl));
        assertEq(r.owner(), owner);
    }

    function test_RouterV2_FallbackDelegatesToImpl() public {
        CounterImplV2 proxied = CounterImplV2(address(router));
        proxied.setCounter(42);
        assertEq(proxied.counter(), 42);
        assertEq(impl.counter(), 0);
    }

    function test_RouterV2_UpgradeOnlyOwner() public {
        CounterImplV2 next = new CounterImplV2(GAME, 0);
        vm.prank(alice);
        vm.expectRevert(GameRouterV2.NotOwner.selector);
        router.upgradeTo(address(next));

        vm.startPrank(owner);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        router.upgradeTo(address(0));
        vm.expectEmit(true, false, false, false, address(router));
        emit GameRouterV2.Upgraded(address(next));
        router.upgradeTo(address(next));
        vm.stopPrank();
        assertEq(router.implementation(), address(next));
    }

    function test_RouterV2_UpgradeRejectsEoa() public {
        vm.prank(owner);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        router.upgradeTo(alice);
        assertEq(router.implementation(), address(impl));
    }

    function test_RouterV2_UpgradeRejectsUndeployed() public {
        address future = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.prank(owner);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        router.upgradeTo(future);
        assertEq(router.implementation(), address(impl));

        // Once code exists at that address the same upgrade goes through.
        CounterImplV2 deployed = new CounterImplV2(GAME, 0);
        assertEq(address(deployed), future);
        vm.prank(owner);
        router.upgradeTo(future);
        assertEq(router.implementation(), future);
    }

    function test_RouterV2_ConstructorRejectsUnversioned() public {
        address noVersion = address(new NoVersionImpl());
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        new GameRouterV2(noVersion, owner);
        address short = address(new ShortVersionImpl());
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        new GameRouterV2(short, owner);
        address zero = address(new CounterImplV2(bytes32(0), 0));
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        new GameRouterV2(zero, owner);
    }

    function test_RouterV2_UpgradeRejectsUnversioned() public {
        address noVersion = address(new NoVersionImpl());
        address short = address(new ShortVersionImpl());
        address zero = address(new CounterImplV2(bytes32(0), 0));
        vm.startPrank(owner);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        router.upgradeTo(noVersion);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        router.upgradeTo(short);
        vm.expectRevert(GameRouterV2.InvalidImplementation.selector);
        router.upgradeTo(zero);
        vm.stopPrank();
        assertEq(router.implementation(), address(impl));
    }

    function test_RouterV2_UpgradeRejectsOtherGame() public {
        CounterImplV2 other = new CounterImplV2(OTHER_GAME, 5);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(GameRouterV2.IncompatibleImplementation.selector, GAME, OTHER_GAME));
        router.upgradeTo(address(other));
        assertEq(router.implementation(), address(impl));
    }

    // Same game: any version, up or down (rollback).
    function test_RouterV2_UpgradeSameGameUpAndDown() public {
        CounterImplV2 newer = new CounterImplV2(GAME, 1);
        vm.startPrank(owner);
        router.upgradeTo(address(newer));
        assertEq(router.implementation(), address(newer));
        router.upgradeTo(address(impl));
        assertEq(router.implementation(), address(impl));
        vm.stopPrank();
    }

    function test_RouterV2_TransferOwnership() public {
        vm.prank(alice);
        vm.expectRevert(GameRouterV2.NotOwner.selector);
        router.transferOwnership(alice);

        vm.startPrank(owner);
        vm.expectRevert(GameRouterV2.InvalidOwner.selector);
        router.transferOwnership(address(0));
        vm.expectEmit(true, true, false, false, address(router));
        emit GameRouterV2.OwnershipTransferred(owner, alice);
        router.transferOwnership(alice);
        vm.stopPrank();
        assertEq(router.owner(), alice);

        // The previous owner lost its rights.
        vm.prank(owner);
        vm.expectRevert(GameRouterV2.NotOwner.selector);
        router.upgradeTo(address(impl));
    }

    function test_RouterV2_RejectsNativeTransfer() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok, bytes memory ret) = address(router).call{value: 1 ether}("");
        assertFalse(ok);
        assertEq(bytes4(ret), GameRouterV2.DirectEthTransferNotAllowed.selector);
        assertEq(address(router).balance, 0);
    }
}
