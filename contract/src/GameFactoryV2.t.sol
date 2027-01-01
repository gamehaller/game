// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {GameFactory} from "./GameFactory.sol";
import {GameRouterV2} from "./GameRouterV2.sol";
import {ScissorStonePaperV2Impl} from "./scissor-stone-paper/ScissorStonePaperV2Impl.sol";
import {IScissorStonePaperV1} from "./scissor-stone-paper/IScissorStonePaperV1.sol";
import {Choice, Outcome} from "./scissor-stone-paper/ScissorStonePaperStorage.sol";
import {NineAndHalfV2Impl} from "./nine-and-half/NineAndHalfV2Impl.sol";
import {GuessCoinV2Impl} from "./guess-coin/GuessCoinV2Impl.sol";
import {IGuessCoinV1} from "./guess-coin/IGuessCoinV1.sol";
import {Side, BetOutcome} from "./guess-coin/GuessCoinStorage.sol";
import {LuckyNumberV2Impl} from "./lucky-number/LuckyNumberV2Impl.sol";
import {LuckyNumberV2Ext} from "./lucky-number/LuckyNumberV2Ext.sol";
import {SicBoV2Impl} from "./sic-bo/SicBoV2Impl.sol";
import {SicBoV2Ext} from "./sic-bo/SicBoV2Ext.sol";
import {IGameVersion} from "./IGameVersion.sol";
import {BlackjackV2Impl} from "./blackjack/BlackjackV2Impl.sol";
import {PaiGowV2Impl} from "./pai-gow/PaiGowV2Impl.sol";
import {IPaiGowV2} from "./pai-gow/IPaiGowV2.sol";
import {FruitMachineV2Impl} from "./fruit-machine/FruitMachineV2Impl.sol";
import {FruitMachineV2Ext} from "./fruit-machine/FruitMachineV2Ext.sol";
import {ZhaJinHuaV2Impl} from "./zha-jin-hua/ZhaJinHuaV2Impl.sol";
import {ZjhOutcome} from "./zha-jin-hua/ZhaJinHuaStorageV2.sol";
import {NiuniuV2Impl} from "./niuniu/NiuniuV2Impl.sol";
import {PlayerAccessV2, ACCESS_ALLOWLIST} from "./PlayerAccessV2.sol";
import {TokenListV2} from "./TokenListV2.sol";

// What every game has for its token allowlist (SPEC D19).
interface ITokenGame {
    function setTokenAllowed(address token, bool allowed) external;
    function isTokenAllowed(address token) external view returns (bool);
    function tokenList() external view returns (address[] memory);
}

// Settings some games require before a token can be allowed.
interface ITokenPrereqs {
    function setMinStake(address token, uint256 minStake_) external;
    function setMaxSymbolStake(address token, uint256 maxSymbolStake_) external;
}

// End to end with the real V2 impls: one-tx deploy through the factory, then a full
// round played with the main wallet signing only the bet and a second address (the
// frontend's shadow wallet) doing everything else.
// A fruit machine router's whole ABI (impl + extension, SPEC D20) as one type; never deployed.
abstract contract FruitMachineV2Router is FruitMachineV2Impl, FruitMachineV2Ext {
    function _checkOwner() internal view override(FruitMachineV2Impl, FruitMachineV2Ext) {}
}

contract GameFactoryV2Test is Test {
    address constant NATIVE = address(0);

    GameFactory factory;
    address[10] impls;
    address operator = address(0xA11CE);
    address player = address(0xB0B);
    address shadow = address(0x5AD0);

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
        vm.deal(player, 10 ether);
        vm.deal(shadow, 1 ether);
    }

    function _call(bytes memory data, uint256 value) internal pure returns (GameFactory.Call memory) {
        return GameFactory.Call({data: data, value: value});
    }

    function test_EveryV2KindDeploysThroughFactory() public {
        for (uint256 i = 0; i < impls.length; i++) {
            vm.prank(operator);
            address router = factory.deploy(GameFactory.GameKind(i), impls[i], new GameFactory.Call[](0));
            assertEq(GameRouterV2(payable(router)).owner(), operator);
            assertEq(GameRouterV2(payable(router)).implementation(), impls[i]);
        }
    }

    // Game ids are fixed strings (SPEC §5.3); the frontend and releases.json key on them.
    function test_EveryV2ImplReportsItsGameAndVersion() public view {
        string[10] memory ids = [
            "game.scissor-stone-paper",
            "game.nine-and-half",
            "game.guess-coin",
            "game.lucky-number",
            "game.sic-bo",
            "game.blackjack",
            "game.pai-gow",
            "game.fruit-machine",
            "game.zha-jin-hua",
            "game.niuniu"
        ];
        // Minor and patch per game, same order (every game added the access lists of SPEC D17
        // in its next minor: v1.1.0, the fruit machine v1.3.0 after its game balance in v1.1.0
        // and adjustable odds in v1.2.0; then the token list of SPEC D19: v1.2.0, fruit v1.4.0;
        // then lucky number, sic bo and the fruit machine split into impl + extension, SPEC D20;
        // then the house rake of SPEC D21 in every game). Guess coin and lucky number have a patch
        // release since: setMultiplierBps capped at fair odds (SPEC §3.9).
        uint16[10] memory minors = [uint16(3), 3, 3, 4, 4, 3, 3, 6, 3, 3];
        uint16[10] memory patches = [uint16(0), 0, 1, 1, 0, 0, 0, 0, 0, 0];
        for (uint256 i = 0; i < impls.length; i++) {
            (bytes32 game, uint16 major, uint16 minor, uint16 patch) =
                IGameVersion(impls[i]).version();
            assertEq(game, keccak256(bytes(ids[i])));
            assertEq(abi.encode(major, minor, patch), abi.encode(uint16(1), minors[i], patches[i]));
        }
    }

    function _allow(ITokenGame g, address token, bool allowed) internal {
        vm.startPrank(operator);
        if (allowed) {
            // Only some games have these; a revert just means the game does not need it.
            (bool ok,) = address(g).call(abi.encodeCall(ITokenPrereqs.setMinStake, (token, 1)));
            (ok,) = address(g).call(abi.encodeCall(ITokenPrereqs.setMaxSymbolStake, (token, 1 ether)));
            ok;
        }
        g.setTokenAllowed(token, allowed);
        vm.stopPrank();
    }

    function _assertList(ITokenGame g, address[] memory want) internal view {
        address[] memory got = g.tokenList();
        assertEq(abi.encode(got), abi.encode(want));
    }

    // SPEC D19: tokenList() holds every token ever allowed, once each, in the order first
    // allowed; disallowing keeps it listed; allowing an already allowed token again lists it
    // if missing (the admin page's catch-up after an upgrade) and is otherwise a no-op.
    function test_EveryV2KindListsAllowedTokens() public {
        address tokA = address(0x70CA);
        address tokB = address(0x70CB);
        for (uint256 i = 0; i < impls.length; i++) {
            vm.prank(operator);
            ITokenGame g = ITokenGame(factory.deploy(GameFactory.GameKind(i), impls[i], new GameFactory.Call[](0)));
            assertEq(g.tokenList().length, 0);

            _allow(g, NATIVE, true);
            _allow(g, tokA, true);
            _allow(g, NATIVE, true);
            address[] memory want = new address[](2);
            want[0] = NATIVE;
            want[1] = tokA;
            _assertList(g, want);

            _allow(g, tokA, false);
            _allow(g, tokB, false); // never allowed: stays off the list
            assertFalse(g.isTokenAllowed(tokA));
            _assertList(g, want);

            _allow(g, tokA, true);
            assertTrue(g.isTokenAllowed(tokA));
            _assertList(g, want);
        }
    }

    // Allowing through the factory's setup lists the token from the deploying transaction.
    function test_SetupAllowListsToken() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](1);
        setup[0] = _call(abi.encodeCall(IGuessCoinV1.setTokenAllowed, (NATIVE, true)), 0);
        vm.prank(operator);
        address router = factory.deploy(GameFactory.GameKind.GuessCoin, impls[uint256(GameFactory.GameKind.GuessCoin)], setup);
        address[] memory got = TokenListV2(router).tokenList();
        assertEq(got.length, 1);
        assertEq(got[0], NATIVE);
    }

    // Only the owner changes the allowlist, so only the owner grows the list.
    function test_TokenListOwnerOnly() public {
        vm.prank(operator);
        ITokenGame g = ITokenGame(factory.deploy(GameFactory.GameKind.SicBo, impls[uint256(GameFactory.GameKind.SicBo)], new GameFactory.Call[](0)));
        vm.prank(player);
        vm.expectRevert();
        g.setTokenAllowed(NATIVE, true);
        assertEq(g.tokenList().length, 0);
    }

    // Through the router (fallback -> delegatecall) version() answers the same.
    function test_VersionThroughRouter() public {
        vm.prank(operator);
        address router = factory.deploy(GameFactory.GameKind.SicBo, impls[uint256(GameFactory.GameKind.SicBo)], new GameFactory.Call[](0));
        (bytes32 game,,,) = IGameVersion(router).version();
        assertEq(game, keccak256("game.sic-bo"));
    }

    // The allowlist can be on from the deploying transaction itself (setup runs while the
    // factory still owns the router), so there is no window where anyone may play.
    function test_DeployWithAllowlistOn() public {
        address[] memory listed = new address[](1);
        listed[0] = player;
        GameFactory.Call[] memory setup = new GameFactory.Call[](5);
        setup[0] = _call(abi.encodeCall(IGuessCoinV1.setTokenAllowed, (NATIVE, true)), 0);
        setup[1] = _call(abi.encodeCall(IGuessCoinV1.setBetLimits, (NATIVE, 0.1 ether, 1 ether)), 0);
        setup[2] = _call(abi.encodeCall(IGuessCoinV1.fundHouse, (NATIVE, 10 ether)), 10 ether);
        setup[3] = _call(abi.encodeCall(PlayerAccessV2.setAccessList, (ACCESS_ALLOWLIST, listed, true)), 0);
        setup[4] = _call(abi.encodeCall(PlayerAccessV2.setAccessMode, (false, true)), 0);
        vm.prank(operator);
        address router = factory.deploy{value: 10 ether}(GameFactory.GameKind.GuessCoin, impls[uint256(GameFactory.GameKind.GuessCoin)], setup);
        IGuessCoinV1 game = IGuessCoinV1(router);

        (IGuessCoinV1.RoundView memory virt,) = game.getCurrentRound();
        vm.prank(shadow);
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, shadow));
        game.placeBet{value: 1 ether}(virt.id, Side.Heads, NATIVE, 1 ether);
        vm.prank(player);
        game.placeBet{value: 1 ether}(virt.id, Side.Heads, NATIVE, 1 ether);
        // and the operator, now owner, manages the lists afterwards
        vm.prank(operator);
        PlayerAccessV2(router).setAccessMode(false, false);
    }

    function test_GuessCoin_FullRoundWithShadowWallet() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](3);
        setup[0] = _call(abi.encodeCall(IGuessCoinV1.setTokenAllowed, (NATIVE, true)), 0);
        setup[1] = _call(abi.encodeCall(IGuessCoinV1.setBetLimits, (NATIVE, 0.1 ether, 1 ether)), 0);
        setup[2] = _call(abi.encodeCall(IGuessCoinV1.fundHouse, (NATIVE, 10 ether)), 10 ether);
        vm.prank(operator);
        IGuessCoinV1 game = IGuessCoinV1(factory.deploy{value: 10 ether}(GameFactory.GameKind.GuessCoin, impls[uint256(GameFactory.GameKind.GuessCoin)], setup));

        // Main wallet: the first bet opens round 1.
        (IGuessCoinV1.RoundView memory virt, bool open) = game.getCurrentRound();
        assertTrue(open);
        vm.prank(player);
        uint256 betId = game.placeBet{value: 1 ether}(virt.id, Side.Heads, NATIVE, 1 ether);

        // Shadow wallet: lock after the cutoff, reveal on a later block, claim for the player.
        IGuessCoinV1.RoundView memory r = game.getRound(virt.id);
        vm.warp(r.betDeadline);
        vm.prank(shadow);
        game.lock(r.id);
        vm.roll(block.number + 1);
        vm.warp(r.revealTime);
        vm.prank(shadow);
        game.reveal(r.id, bytes32(0));

        IGuessCoinV1.BetView memory b = game.getBet(betId);
        uint256 before = player.balance;
        uint256[] memory ids = new uint256[](1);
        ids[0] = betId;
        vm.prank(shadow);
        game.claim(ids);
        if (b.outcome == BetOutcome.Won) {
            assertEq(player.balance - before, 2 ether, "winnings go to the player, not the caller");
        } else {
            assertEq(uint8(b.outcome), uint8(BetOutcome.Lost));
            assertEq(player.balance, before);
        }
        assertEq(shadow.balance, 1 ether, "shadow wallet never receives funds");
    }

    function test_ScissorStonePaper_FullRoundWithShadowWallet() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](3);
        // minStake first: allowing a token without one reverts MinStakeNotSet (V1 rule).
        setup[0] = _call(abi.encodeCall(IScissorStonePaperV1.setMinStake, (NATIVE, 0.1 ether)), 0);
        setup[1] = _call(abi.encodeCall(IScissorStonePaperV1.setTokenAllowed, (NATIVE, true)), 0);
        setup[2] = _call(abi.encodeCall(ScissorStonePaperV2Impl.fundHouse, (NATIVE, 10 ether)), 10 ether);
        vm.prank(operator);
        address router = factory.deploy{value: 10 ether}(GameFactory.GameKind.ScissorStonePaper, impls[uint256(GameFactory.GameKind.ScissorStonePaper)], setup);
        ScissorStonePaperV2Impl game = ScissorStonePaperV2Impl(payable(router));
        assertEq(game.availableLiquidity(NATIVE), 10 ether);

        bytes32 seed = keccak256("player seed");
        bytes32 commitment = game.computeCommitment(player, Choice.Rock, seed);
        vm.prank(player);
        uint256 id = game.createRound{value: 1 ether}(NATIVE, 1 ether, uint64(block.timestamp + 1 hours), commitment);
        assertEq(game.availableLiquidity(NATIVE), 9 ether, "house stake locked at creation");

        vm.roll(block.number + 1);
        uint256 before = player.balance;
        vm.prank(shadow);
        game.reveal(id, Choice.Rock, seed);

        (Outcome outcome,, uint256 payout) = game.getRoundResult(id, player);
        assertEq(player.balance - before, payout);
        // Whatever the result, the pot is split between the player and the house ledger.
        assertEq(payout + game.availableLiquidity(NATIVE), 11 ether);
        assertTrue(outcome == Outcome.Won || outcome == Outcome.Lost || outcome == Outcome.Draw);
        assertEq(shadow.balance, 1 ether);
    }

    // The deploy page's blackjack setup: minStake before allowing the token, then the
    // optional per-hand cap and action window, house money in the same transaction.
    function test_Blackjack_DeployWithSetup() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](5);
        setup[0] = _call(abi.encodeCall(BlackjackV2Impl.setMinStake, (NATIVE, 0.1 ether)), 0);
        setup[1] = _call(abi.encodeCall(BlackjackV2Impl.setTokenAllowed, (NATIVE, true)), 0);
        setup[2] = _call(abi.encodeCall(BlackjackV2Impl.setMaxStake, (NATIVE, 2 ether)), 0);
        setup[3] = _call(abi.encodeCall(BlackjackV2Impl.setActionWindow, (120)), 0);
        setup[4] = _call(abi.encodeCall(BlackjackV2Impl.fundHouse, (NATIVE, 10 ether)), 10 ether);
        vm.prank(operator);
        address router = factory.deploy{value: 10 ether}(GameFactory.GameKind.Blackjack, impls[uint256(GameFactory.GameKind.Blackjack)], setup);
        BlackjackV2Impl game = BlackjackV2Impl(payable(router));
        assertEq(GameRouterV2(payable(router)).owner(), operator);
        assertTrue(game.isTokenAllowed(NATIVE));
        assertEq(game.minStake(NATIVE), 0.1 ether);
        assertEq(game.maxStakeCap(NATIVE), 2 ether);
        assertEq(game.actionWindow(), 120);
        assertEq(game.availableLiquidity(NATIVE), 10 ether);

        // A hand through the router: the shadow wallet is the delegate; left unplayed past
        // the action window it settles as a loss of the stake.
        vm.prank(player);
        uint256 id = game.createRound{value: 1 ether}(NATIVE, 1 ether, shadow);
        assertEq(game.availableLiquidity(NATIVE), 8.5 ether, "house locks 1.5x the stake");
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 121);
        assertEq(game.getSettleableRounds(game.settleCursor(), 10).length, 1);
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vm.prank(shadow);
        game.settleRounds(ids);
        assertEq(game.availableLiquidity(NATIVE), 11 ether);
        assertEq(game.activeRoundOf(player), 0);
    }

    // The deploy page's pai gow setup: tokens, the operator's 1.94x (the impl defaults to
    // 2x), round length and house money in one transaction; then a round played by the
    // shadow wallet, paid at the multiplier set by the factory.
    function test_PaiGow_DeployWithSetup() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](4);
        setup[0] = _call(abi.encodeCall(IPaiGowV2.setTokenAllowed, (NATIVE, true)), 0);
        setup[1] = _call(abi.encodeCall(IPaiGowV2.setMultiplierBps, (19400)), 0);
        setup[2] = _call(abi.encodeCall(IPaiGowV2.setRoundDuration, (20)), 0);
        setup[3] = _call(abi.encodeCall(IPaiGowV2.fundHouse, (NATIVE, 10 ether)), 10 ether);
        vm.prank(operator);
        address router = factory.deploy{value: 10 ether}(GameFactory.GameKind.PaiGow, impls[uint256(GameFactory.GameKind.PaiGow)], setup);
        IPaiGowV2 game = IPaiGowV2(router);
        assertEq(GameRouterV2(payable(router)).owner(), operator);
        assertTrue(game.isTokenAllowed(NATIVE));
        assertEq(game.multiplierBps(), 19400);
        assertEq(game.roundDuration(), 20);
        assertEq(game.availableLiquidity(NATIVE), 10 ether);

        (IPaiGowV2.RoundView memory r,) = game.getCurrentRound();
        vm.prank(player);
        uint256 betId = game.placeBet{value: 1 ether}(r.id, NATIVE, 1 ether);
        assertEq(game.getBet(betId).payout, 1.94 ether);

        vm.warp(block.timestamp + 20);
        vm.prank(shadow);
        game.lock(r.id);
        vm.roll(block.number + 1);
        vm.prank(shadow);
        game.reveal(r.id);
        IPaiGowV2.RoundView memory done = game.getRound(r.id);
        assertTrue(done.entropy != bytes32(0));

        uint256 before = player.balance;
        uint256[] memory ids = new uint256[](1);
        ids[0] = betId;
        vm.prank(shadow);
        game.claim(ids);
        assertEq(player.balance - before, done.playerWins ? 1.94 ether : 0);
        assertEq(game.availableLiquidity(NATIVE), done.playerWins ? 10 ether - 0.94 ether : 11 ether);
    }

    // The deploy page's fruit machine setup: min stake and the required per-symbol cap before
    // setTokenAllowed, plus house money, in one transaction; then a spin settled by the shadow
    // wallet and paid to the player.
    function test_FruitMachine_DeployWithSetup() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](5);
        setup[0] = _call(abi.encodeCall(FruitMachineV2Ext.setMinStake, (NATIVE, 0.01 ether)), 0);
        setup[1] = _call(abi.encodeCall(FruitMachineV2Ext.setMaxSymbolStake, (NATIVE, 0.05 ether)), 0);
        setup[2] = _call(abi.encodeCall(FruitMachineV2Ext.setMaxStake, (NATIVE, 0.2 ether)), 0);
        setup[3] = _call(abi.encodeCall(FruitMachineV2Ext.setTokenAllowed, (NATIVE, true)), 0);
        setup[4] = _call(abi.encodeCall(FruitMachineV2Ext.fundHouse, (NATIVE, 20 ether)), 20 ether);
        vm.prank(operator);
        address router = factory.deploy{value: 20 ether}(GameFactory.GameKind.FruitMachine, impls[uint256(GameFactory.GameKind.FruitMachine)], setup);
        FruitMachineV2Router game = FruitMachineV2Router(payable(router));
        assertEq(GameRouterV2(payable(router)).owner(), operator);
        assertTrue(game.isTokenAllowed(NATIVE));
        assertEq(game.maxSymbolStake(NATIVE), 0.05 ether);
        assertEq(game.availableLiquidity(NATIVE), 20 ether);

        uint128[8] memory bets;
        bets[7] = 0.05 ether; // a lone BAR bet locks 200x
        vm.prank(player);
        uint256 id = game.spin{value: 0.05 ether}(NATIVE, bets);
        assertEq(game.availableLiquidity(NATIVE), 20 ether - 9.95 ether);

        vm.roll(block.number + 1);
        uint256 before = player.balance;
        vm.prank(shadow);
        game.settle(id);
        uint256 paid = player.balance - before;
        assertEq(paid, game.getSpin(id).payout);
        assertEq(game.availableLiquidity(NATIVE), 20 ether + 0.05 ether - paid);
    }

    // The deploy page's zha jin hua setup: min stake before setTokenAllowed, a stake cap and
    // house money in one transaction; then a round settled by the shadow wallet.
    function test_ZhaJinHua_DeployWithSetup() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](4);
        setup[0] = _call(abi.encodeCall(ZhaJinHuaV2Impl.setMinStake, (NATIVE, 0.01 ether)), 0);
        setup[1] = _call(abi.encodeCall(ZhaJinHuaV2Impl.setMaxStake, (NATIVE, 1 ether)), 0);
        setup[2] = _call(abi.encodeCall(ZhaJinHuaV2Impl.setTokenAllowed, (NATIVE, true)), 0);
        setup[3] = _call(abi.encodeCall(ZhaJinHuaV2Impl.fundHouse, (NATIVE, 10 ether)), 10 ether);
        vm.prank(operator);
        address router = factory.deploy{value: 10 ether}(GameFactory.GameKind.ZhaJinHua, impls[uint256(GameFactory.GameKind.ZhaJinHua)], setup);
        ZhaJinHuaV2Impl game = ZhaJinHuaV2Impl(router);
        assertEq(GameRouterV2(payable(router)).owner(), operator);
        assertTrue(game.isTokenAllowed(NATIVE));
        assertEq(game.multiplierBps(), 19_466);
        assertEq(game.maxStake(NATIVE), 1 ether);

        vm.prank(player);
        uint256 id = game.createRound{value: 1 ether}(NATIVE, 1 ether);
        assertEq(game.availableLiquidity(NATIVE), 10 ether - 0.9466 ether);

        vm.roll(block.number + 1);
        uint256 before = player.balance;
        vm.prank(shadow);
        game.settle(id);
        ZhaJinHuaV2Impl.RoundView memory v = game.getRound(id);
        bool won = v.outcome == ZjhOutcome.Win;
        assertEq(player.balance - before, won ? 1.9466 ether : 0);
        assertEq(game.availableLiquidity(NATIVE), won ? 10 ether - 0.9466 ether : 11 ether);
    }

    // Niuniu joined the factory as kind 9: min stake before setTokenAllowed, a stake cap and
    // house money in one transaction; a round locks 5x the stake on both sides and the
    // shadow wallet settles it.
    function test_Niuniu_DeployWithSetup() public {
        GameFactory.Call[] memory setup = new GameFactory.Call[](4);
        setup[0] = _call(abi.encodeCall(NiuniuV2Impl.setMinStake, (NATIVE, 0.01 ether)), 0);
        setup[1] = _call(abi.encodeCall(NiuniuV2Impl.setMaxStake, (NATIVE, 1 ether)), 0);
        setup[2] = _call(abi.encodeCall(NiuniuV2Impl.setTokenAllowed, (NATIVE, true)), 0);
        setup[3] = _call(abi.encodeCall(NiuniuV2Impl.fundHouse, (NATIVE, 10 ether)), 10 ether);
        vm.prank(operator);
        address router = factory.deploy{value: 10 ether}(GameFactory.GameKind.Niuniu, impls[uint256(GameFactory.GameKind.Niuniu)], setup);
        NiuniuV2Impl game = NiuniuV2Impl(router);
        assertEq(GameRouterV2(payable(router)).owner(), operator);
        assertTrue(game.isTokenAllowed(NATIVE));
        assertEq(game.maxStakeCap(NATIVE), 1 ether);

        vm.prank(player);
        uint256 id = game.createRound{value: 5 ether}(NATIVE, 1 ether);
        assertEq(game.availableLiquidity(NATIVE), 5 ether);

        vm.roll(block.number + 1);
        uint256 before = player.balance;
        vm.prank(shadow);
        game.settle(id);
        // Zero house edge, no ties: the 10 ether of deposits split between the two sides.
        assertEq((player.balance - before) + game.availableLiquidity(NATIVE), 15 ether);
        assertEq(game.activeRoundOf(player), 0);
    }
}
