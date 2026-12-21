// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {GameFactory} from "./GameFactory.sol";
import {GameRouterV2} from "./GameRouterV2.sol";
import {IGameVersion} from "./IGameVersion.sol";
import {ScissorStonePaperV2Impl} from "./scissor-stone-paper/ScissorStonePaperV2Impl.sol";
import {NineAndHalfV2Impl} from "./nine-and-half/NineAndHalfV2Impl.sol";
import {GuessCoinV2Impl} from "./guess-coin/GuessCoinV2Impl.sol";
import {IGuessCoinV1} from "./guess-coin/IGuessCoinV1.sol";
import {LuckyNumberV2Impl} from "./lucky-number/LuckyNumberV2Impl.sol";
import {LuckyNumberV2Ext} from "./lucky-number/LuckyNumberV2Ext.sol";
import {SicBoV2Impl} from "./sic-bo/SicBoV2Impl.sol";
import {SicBoV2Ext} from "./sic-bo/SicBoV2Ext.sol";
import {BlackjackV2Impl} from "./blackjack/BlackjackV2Impl.sol";
import {PaiGowV2Impl} from "./pai-gow/PaiGowV2Impl.sol";
import {FruitMachineV2Impl} from "./fruit-machine/FruitMachineV2Impl.sol";
import {FruitMachineV2Ext} from "./fruit-machine/FruitMachineV2Ext.sol";
import {ZhaJinHuaV2Impl} from "./zha-jin-hua/ZhaJinHuaV2Impl.sol";
import {NiuniuV2Impl} from "./niuniu/NiuniuV2Impl.sol";

// Factory mechanics with the real V2 impls (deploy checks the given impl's version()).
// Code but no version(): the factory must refuse it.
contract NoVersionImpl {}

contract GameFactoryTest is Test {
    GameFactory public factory;
    address[10] public impls;

    address public operator = address(0xA11CE);
    address public mallory = address(0xBAD);
    address public constant NATIVE = address(0);

    function setUp() public {
        impls[uint256(GameFactory.GameKind.ScissorStonePaper)] = address(new ScissorStonePaperV2Impl());
        impls[uint256(GameFactory.GameKind.NineAndHalf)] = address(new NineAndHalfV2Impl());
        impls[uint256(GameFactory.GameKind.GuessCoin)] = address(new GuessCoinV2Impl());
        impls[uint256(GameFactory.GameKind.LuckyNumber)] = address(new LuckyNumberV2Impl(address(new LuckyNumberV2Ext())));
        impls[uint256(GameFactory.GameKind.SicBo)] = address(new SicBoV2Impl(address(new SicBoV2Ext())));
        impls[uint256(GameFactory.GameKind.Blackjack)] = address(new BlackjackV2Impl());
        impls[uint256(GameFactory.GameKind.PaiGow)] = address(new PaiGowV2Impl());
        impls[uint256(GameFactory.GameKind.FruitMachine)] = address(new FruitMachineV2Impl(address(new FruitMachineV2Ext())));
        impls[uint256(GameFactory.GameKind.ZhaJinHua)] = address(new ZhaJinHuaV2Impl());
        impls[uint256(GameFactory.GameKind.Niuniu)] = address(new NiuniuV2Impl());
        factory = new GameFactory();
        vm.deal(operator, 100 ether);
    }

    function _call(bytes memory data, uint256 value) internal pure returns (GameFactory.Call memory) {
        return GameFactory.Call({data: data, value: value});
    }

    function _guessCoinSetup(uint256 houseFund) internal pure returns (GameFactory.Call[] memory setup) {
        setup = new GameFactory.Call[](3);
        setup[0] = _call(abi.encodeCall(IGuessCoinV1.setTokenAllowed, (NATIVE, true)), 0);
        setup[1] = _call(abi.encodeCall(IGuessCoinV1.setBetLimits, (NATIVE, 0.1 ether, 2 ether)), 0);
        setup[2] = _call(abi.encodeCall(IGuessCoinV1.fundHouse, (NATIVE, houseFund)), houseFund);
    }

    function _coin() internal view returns (address) {
        return impls[uint256(GameFactory.GameKind.GuessCoin)];
    }

    // ========== impl check ==========

    function test_Factory_GameIdPerKind() public view {
        for (uint256 i = 0; i < impls.length; i++) {
            (bytes32 game,,,) = IGameVersion(impls[i]).version();
            assertEq(factory.gameId(GameFactory.GameKind(i)), game);
        }
    }

    function test_Factory_DeployRejectsImplWithoutCode() public {
        address[3] memory bad = [address(0), operator, vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 5)];
        for (uint256 i = 0; i < impls.length; i++) {
            for (uint256 j = 0; j < bad.length; j++) {
                vm.prank(operator);
                vm.expectRevert(GameFactory.InvalidImplementation.selector);
                factory.deploy(GameFactory.GameKind(i), bad[j], new GameFactory.Call[](0));
            }
        }
    }

    // The impl must report (version()) the game of `kind`: every other game's impl and an
    // unversioned one (a V1 impl has no version()) are refused, so GameDeployed(kind) is true.
    function test_Factory_DeployRejectsWrongGame() public {
        address noVersion = address(new NoVersionImpl());
        for (uint256 i = 0; i < impls.length; i++) {
            for (uint256 j = 0; j < impls.length; j++) {
                if (i == j) continue;
                vm.prank(operator);
                vm.expectRevert(GameFactory.InvalidImplementation.selector);
                factory.deploy(GameFactory.GameKind(i), impls[j], new GameFactory.Call[](0));
            }
            vm.prank(operator);
            vm.expectRevert(GameFactory.InvalidImplementation.selector);
            factory.deploy(GameFactory.GameKind(i), noVersion, new GameFactory.Call[](0));
        }
    }

    // Any impl of the right game works, e.g. a newer release deployed after the factory:
    // one factory per chain serves every version.
    function test_Factory_AnyImplOfTheGame() public {
        address otherCoin = address(new GuessCoinV2Impl());
        vm.prank(operator);
        address router = factory.deploy(GameFactory.GameKind.GuessCoin, otherCoin, new GameFactory.Call[](0));
        assertEq(GameRouterV2(payable(router)).implementation(), otherCoin);
    }

    // ========== deploy ==========

    function test_Factory_DeployAndConfigureInOneTx() public {
        GameFactory.Call[] memory setup = _guessCoinSetup(5 ether);

        vm.recordLogs();
        vm.prank(operator);
        address router = factory.deploy{value: 5 ether}(GameFactory.GameKind.GuessCoin, _coin(), setup);

        // The factory's own GameDeployed event, with the router it returned.
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory last = logs[logs.length - 1];
        assertEq(last.emitter, address(factory));
        assertEq(last.topics[0], GameFactory.GameDeployed.selector);
        assertEq(uint256(last.topics[1]), uint256(GameFactory.GameKind.GuessCoin));
        assertEq(address(uint160(uint256(last.topics[2]))), router);
        assertEq(address(uint160(uint256(last.topics[3]))), operator);
        assertEq(abi.decode(last.data, (address)), impls[uint256(GameFactory.GameKind.GuessCoin)]);

        GameRouterV2 r = GameRouterV2(payable(router));
        assertEq(r.implementation(), impls[uint256(GameFactory.GameKind.GuessCoin)]);
        assertEq(r.owner(), operator);

        IGuessCoinV1 game = IGuessCoinV1(router);
        assertTrue(game.isTokenAllowed(NATIVE));
        (uint256 minBet, uint256 maxBet) = game.betLimits(NATIVE);
        assertEq(minBet, 0.1 ether);
        assertEq(maxBet, 2 ether);
        assertEq(game.availableLiquidity(NATIVE), 5 ether);
        assertEq(router.balance, 5 ether);
        assertGt(game.revealWindow(), 0); // initialize() defaults applied

        // Factory keeps nothing.
        assertEq(address(factory).balance, 0);
        assertEq(operator.balance, 95 ether);
    }

    function test_Factory_OwnerIsCallerAndFactoryHasNoRights() public {
        vm.prank(operator);
        address router = factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), new GameFactory.Call[](0));
        GameRouterV2 r = GameRouterV2(payable(router));
        assertEq(r.owner(), operator);

        vm.prank(address(factory));
        vm.expectRevert(GameRouterV2.NotOwner.selector);
        r.upgradeTo(impls[uint256(GameFactory.GameKind.GuessCoin)]);
        vm.prank(address(factory));
        vm.expectRevert(GuessCoinV2Impl.NotOwner.selector);
        IGuessCoinV1(router).setTokenAllowed(NATIVE, true);

        // The operator holds the router's admin rights, including upgradeTo (D4), within
        // the same game (§5.3).
        address nextCoin = address(new GuessCoinV2Impl());
        vm.startPrank(operator);
        IGuessCoinV1(router).setTokenAllowed(NATIVE, true);
        vm.expectRevert();
        r.upgradeTo(impls[0]);
        r.upgradeTo(nextCoin);
        vm.stopPrank();
        assertEq(r.implementation(), nextCoin);
    }

    function test_Factory_EveryKindDeploysInitialized() public {
        for (uint256 i = 0; i < impls.length; i++) {
            vm.prank(operator);
            address router = factory.deploy(GameFactory.GameKind(i), impls[i], new GameFactory.Call[](0));
            assertEq(GameRouterV2(payable(router)).implementation(), impls[i]);
            assertEq(GameRouterV2(payable(router)).owner(), operator);

            // initialize() already ran inside deploy, so nobody can run it again.
            vm.prank(mallory);
            (bool ok, bytes memory ret) = router.call(abi.encodeWithSignature("initialize()"));
            assertFalse(ok);
            assertEq(bytes4(ret), GuessCoinV2Impl.AlreadyInitialized.selector);
        }
    }

    function test_Factory_EachDeployGetsOwnRouter() public {
        vm.startPrank(operator);
        address a = factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), new GameFactory.Call[](0));
        address b = factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), new GameFactory.Call[](0));
        vm.stopPrank();
        assertTrue(a != b);
        vm.prank(mallory);
        address c = factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), new GameFactory.Call[](0));
        assertEq(GameRouterV2(payable(c)).owner(), mallory);
        assertEq(GameRouterV2(payable(a)).owner(), operator);
    }

    function test_Factory_SetupCannotReinitialize() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](1);
        setup[0] = _call(abi.encodeWithSignature("initialize()"), 0);
        vm.prank(operator);
        vm.expectRevert(GuessCoinV2Impl.AlreadyInitialized.selector);
        factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), setup);
    }

    function test_Factory_ValueMismatchReverts() public {
        GameFactory.Call[] memory setup = _guessCoinSetup(5 ether);

        vm.startPrank(operator);
        vm.expectRevert(GameFactory.InvalidValue.selector);
        factory.deploy{value: 4 ether}(GameFactory.GameKind.GuessCoin, _coin(), setup);

        vm.expectRevert(GameFactory.InvalidValue.selector);
        factory.deploy{value: 6 ether}(GameFactory.GameKind.GuessCoin, _coin(), setup);

        vm.expectRevert(GameFactory.InvalidValue.selector);
        factory.deploy{value: 1 ether}(GameFactory.GameKind.GuessCoin, _coin(), new GameFactory.Call[](0));
        vm.stopPrank();

        assertEq(operator.balance, 100 ether);
        assertEq(address(factory).balance, 0);
    }

    function test_Factory_FailingSetupRevertsWithInnerData() public {
        GameFactory.Call[] memory setup = _guessCoinSetup(5 ether);
        // minBet > maxBet: the impl rejects it.
        setup[1] = _call(abi.encodeCall(IGuessCoinV1.setBetLimits, (NATIVE, 3 ether, 2 ether)), 0);

        uint256 nonceBefore = vm.getNonce(address(factory));
        vm.prank(operator);
        vm.expectRevert(GuessCoinV2Impl.InvalidBetLimits.selector);
        factory.deploy{value: 5 ether}(GameFactory.GameKind.GuessCoin, _coin(), setup);

        // Nothing survives: no router, no funds moved.
        address wouldBe = vm.computeCreateAddress(address(factory), nonceBefore);
        assertEq(wouldBe.code.length, 0);
        assertEq(operator.balance, 100 ether);
        assertEq(address(factory).balance, 0);
    }

    function test_Factory_FailingSetupBubblesRevertData() public {
        // fundHouse with value != amount: the impl's InvalidValue() (not the factory's).
        GameFactory.Call[] memory setup = new GameFactory.Call[](1);
        setup[0] = _call(abi.encodeCall(IGuessCoinV1.fundHouse, (NATIVE, 2 ether)), 1 ether);
        vm.prank(operator);
        vm.expectRevert(GuessCoinV2Impl.InvalidValue.selector);
        factory.deploy{value: 1 ether}(GameFactory.GameKind.GuessCoin, _coin(), setup);

        // Unknown selector on a router whose impl has no fallback: empty revert data.
        setup[0] = _call(abi.encodeWithSignature("doesNotExist()"), 0);
        vm.prank(operator);
        vm.expectRevert(bytes(""));
        factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), setup);

        // Plain native transfer to the router: the router's receive() error.
        setup[0] = _call("", 1 ether);
        vm.prank(operator);
        vm.expectRevert(GameRouterV2.DirectEthTransferNotAllowed.selector);
        factory.deploy{value: 1 ether}(GameFactory.GameKind.GuessCoin, _coin(), setup);
    }

    function test_Factory_SetupCannotStealOwnership() public {
        // A setup call that hands ownership elsewhere makes the final transfer fail,
        // so the deployment cannot end with the router owned by someone other than the caller.
        GameFactory.Call[] memory setup = new GameFactory.Call[](1);
        setup[0] = _call(abi.encodeCall(GameRouterV2.transferOwnership, (mallory)), 0);
        vm.prank(operator);
        vm.expectRevert(GameRouterV2.NotOwner.selector);
        factory.deploy(GameFactory.GameKind.GuessCoin, _coin(), setup);
    }
}
