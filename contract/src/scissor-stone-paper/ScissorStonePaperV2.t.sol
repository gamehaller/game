// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {ScissorStonePaperV2Impl} from "./ScissorStonePaperV2Impl.sol";
import {IScissorStonePaperV1} from "./IScissorStonePaperV1.sol";
import {Choice, RoundStatus, Outcome} from "./ScissorStonePaperStorage.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

contract SSPV2Token is ERC20 {
    mapping(address => bool) public blocked;

    constructor() ERC20("Mock", "MOCK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    // Simulates a frozen / blacklisted recipient.
    function setBlocked(address account, bool b) external {
        blocked[account] = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blocked[to], "blocked");
        super._update(from, to, value);
    }
}

contract SSPV2FeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            super._update(from, address(0xdead), value / 100);
            value -= value / 100;
        }
        super._update(from, to, value);
    }
}

// Plays native rounds from a contract that refuses native coin until told otherwise.
contract SSPV2NativeRejecter {
    ScissorStonePaperV2Impl game;
    bool accept;

    constructor(ScissorStonePaperV2Impl game_) {
        game = game_;
    }

    function create(uint256 amount, bytes32 c) external returns (uint256) {
        return game.createRound{value: amount}(address(0), amount, uint64(block.timestamp + 1 hours), c);
    }

    function withdraw() external {
        game.withdraw(address(0));
    }

    function setAccept(bool a) external {
        accept = a;
    }

    receive() external payable {
        require(accept, "no thanks");
    }
}

interface SSPV2VmEvmVersion {
    function setEvmVersion(string calldata evm) external;
}

abstract contract SSPV2Base is Test {
    GameRouterV2 public router;
    ScissorStonePaperV2Impl public game;
    SSPV2Token public token;
    address public house;

    address public owner = address(0x1);
    address public alice = address(0xA11CE);
    address public bob = address(0xB0B);
    address public carol = address(0xCA201);

    address constant NATIVE = address(0);
    uint256 constant STAKE = 100e6;
    uint256 constant FUNDS = 10_000e6;
    uint256 constant HOUSE_FUNDS = 1_000e6;
    uint256 constant NATIVE_STAKE = 1 ether;
    uint256 constant HOUSE_NATIVE = 10 ether;

    address constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes constant HISTORY_CODE =
        hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500";

    uint256 seedNonce;

    function setUp() public virtual {
        ScissorStonePaperV2Impl impl = new ScissorStonePaperV2Impl();
        router = new GameRouterV2(address(impl), owner);
        game = ScissorStonePaperV2Impl(address(router));
        house = address(router);
        game.initialize();

        token = new SSPV2Token();
        vm.startPrank(owner);
        game.setMinStake(address(token), 1);
        game.setTokenAllowed(address(token), true);
        game.setMinStake(NATIVE, 1);
        game.setTokenAllowed(NATIVE, true);
        vm.stopPrank();

        address[4] memory players = [alice, bob, carol, owner];
        for (uint256 i = 0; i < players.length; i++) {
            token.mint(players[i], FUNDS);
            vm.prank(players[i]);
            token.approve(address(router), type(uint256).max);
            vm.deal(players[i], 100 ether);
        }
        vm.prank(owner);
        game.fundHouse(address(token), HOUSE_FUNDS);
        vm.prank(owner);
        game.fundHouse{value: HOUSE_NATIVE}(NATIVE, HOUSE_NATIVE);
    }

    function _seed() internal returns (bytes32) {
        return keccak256(abi.encode("seed", ++seedNonce));
    }

    function _create(address player, Choice choice, uint256 amount) internal returns (uint256 id, bytes32 seed) {
        seed = _seed();
        bytes32 c = game.computeCommitment(player, choice, seed);
        vm.prank(player);
        id = game.createRound(address(token), amount, uint64(block.timestamp + 1 hours), c);
    }

    function _createNative(address player, Choice choice, uint256 amount) internal returns (uint256 id, bytes32 seed) {
        seed = _seed();
        bytes32 c = game.computeCommitment(player, choice, seed);
        vm.prank(player);
        id = game.createRound{value: amount}(NATIVE, amount, uint64(block.timestamp + 1 hours), c);
    }

    function _houseChoice(bytes32 entropy, uint256 id) internal view returns (Choice) {
        return Choice(1 + uint256(keccak256(abi.encode(game.HOUSE_DOMAIN(), entropy, id))) % 3);
    }

    // Next block, with createBlock's hash fixed to `entropy`.
    function _nextBlock(bytes32 entropy) internal returns (uint256 createBlock) {
        createBlock = block.number;
        vm.roll(createBlock + 1);
        vm.setBlockhash(createBlock, entropy);
    }

    // The choice that beats / loses to / equals the house's.
    function _beating(Choice h) internal pure returns (Choice) {
        return Choice(uint8(h) % 3 + 1);
    }

    function _losing(Choice h) internal pure returns (Choice) {
        return Choice((uint8(h) + 1) % 3 + 1);
    }

    // Opens a round whose house choice is known: the creator's choice is chosen relative
    // to it. mode 0 = creator wins, 1 = house wins, 2 = draw.
    function _rigged(address player, uint256 mode, bytes32 entropy)
        internal
        returns (uint256 id, Choice choice, bytes32 seed, Choice houseChoice)
    {
        id = game.roundCount() + 1;
        houseChoice = _houseChoice(entropy, id);
        choice = mode == 0 ? _beating(houseChoice) : (mode == 1 ? _losing(houseChoice) : houseChoice);
        uint256 got;
        (got, seed) = _create(player, choice, STAKE);
        assertEq(got, id);
    }
}

contract ScissorStonePaperV2Test is SSPV2Base {
    bytes32 constant E = keccak256("entropy");

    // ========== access lists (SPEC D17) ==========

    function _accessSet(uint8 list, address p, bool listed) internal {
        address[] memory ps = new address[](1);
        ps[0] = p;
        vm.prank(owner);
        game.setAccessList(list, ps, listed);
    }

    function _expectShutOut(address who) internal {
        bytes32 c = game.computeCommitment(who, Choice.Rock, _seed());
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, who));
        vm.prank(who);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
    }

    function test_Access_DefaultOpenAndOwnerOnly() public {
        (bool d, bool a) = game.accessMode();
        assertFalse(d || a);
        assertTrue(game.canPlay(alice));
        vm.startPrank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate createRound: a round opened before its creator was shut out still
    // reveals and pays the creator; denylist beats allowlist.
    function test_Access_GatesCreateNotExits() public {
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_ALLOWLIST, carol, true);
        _accessSet(ACCESS_DENYLIST, carol, true);
        vm.prank(owner);
        game.setAccessMode(true, true);

        _expectShutOut(alice);
        _expectShutOut(carol);
        _create(bob, Choice.Rock, STAKE);

        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        vm.prank(alice);
        game.reveal(id, choice, seed);
        assertGt(token.balanceOf(alice), before);
    }

    function test_Create_HouseJoinsAndRoundIsReady() public {
        bytes32 seed = _seed();
        bytes32 c = game.computeCommitment(alice, Choice.Rock, seed);
        uint256 before = token.balanceOf(alice);

        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundCreated(1, alice, 2, address(token), STAKE);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundBetPlaced(1, house, address(token), STAKE, game.HOUSE_COMMITMENT());
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundReady(1);
        vm.prank(alice);
        uint256 id = game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);

        assertEq(id, 1);
        IScissorStonePaperV1.RoundView memory v = game.getRoundStatus(id);
        assertEq(uint8(v.status), uint8(RoundStatus.Ready));
        assertEq(v.playerCount, 2);
        assertEq(v.players[0], alice);
        assertEq(v.players[1], house);
        assertEq(v.revealDeadline, block.timestamp + game.revealWindow());
        assertEq(game.getRoundCommitment(id, alice), c);
        assertEq(game.getRoundCommitment(id, house), game.HOUSE_COMMITMENT());
        assertEq(token.balanceOf(alice), before - STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS + STAKE);
        // The house is not indexed as a player.
        assertEq(game.getPlayerActiveRounds(house).length, 0);
        assertEq(game.getPlayerActiveRounds(alice).length, 1);
    }

    function test_JoinAndCancel_RevertRoundNotOpen() public {
        (uint256 id,) = _create(alice, Choice.Rock, STAKE);
        vm.prank(bob);
        vm.expectRevert(ScissorStonePaperV2Impl.RoundNotOpen.selector);
        game.joinRound(id, keccak256("x"));
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.RoundNotOpen.selector);
        game.cancelRound(id);
        vm.prank(bob);
        vm.expectRevert(ScissorStonePaperV2Impl.NotCreator.selector);
        game.cancelRound(id);
        vm.expectRevert(ScissorStonePaperV2Impl.RoundNotFound.selector);
        game.joinRound(99, keccak256("x"));
    }

    // D7: short house money reverts before the creator pays anything.
    function test_Create_InsufficientLiquidity() public {
        uint256 before = token.balanceOf(alice);
        bytes32 c = game.computeCommitment(alice, Choice.Rock, _seed());
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ScissorStonePaperV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS, HOUSE_FUNDS + 1)
        );
        game.createRound(address(token), HOUSE_FUNDS + 1, uint64(block.timestamp + 1 hours), c);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.roundCount(), 0);
        assertEq(game.maxStake(address(token)), HOUSE_FUNDS);

        // Exactly the house balance is fine.
        vm.prank(alice);
        game.createRound(address(token), HOUSE_FUNDS, uint64(block.timestamp + 1 hours), c);
        assertEq(game.maxStake(address(token)), 0);
    }

    // Each token has its own house balance.
    function test_Create_LiquidityPerToken() public {
        _create(alice, Choice.Rock, HOUSE_FUNDS);
        assertEq(game.availableLiquidity(address(token)), 0);
        (uint256 id,) = _createNative(alice, Choice.Rock, NATIVE_STAKE);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE - NATIVE_STAKE);
        assertEq(id, 2);
    }

    // The lazy settlement frees the house stake of an expired round within the same createRound.
    function test_Create_LazySettleRestoresLiquidity() public {
        _create(alice, Choice.Rock, HOUSE_FUNDS);
        bytes32 c = game.computeCommitment(bob, Choice.Rock, _seed());
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ScissorStonePaperV2Impl.InsufficientLiquidity.selector, 0, STAKE));
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);

        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        uint256 before = token.balanceOf(bob);
        vm.prank(bob);
        uint256 id = game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        assertEq(id, 2);
        assertEq(uint8(game.getRoundStatus(1).status), uint8(RoundStatus.Settled));
        assertEq(game.availableLiquidity(address(token)), 2 * HOUSE_FUNDS - STAKE);
        assertEq(token.balanceOf(bob), before - STAKE);
    }

    // Two creates in one block: the second one's lazy settlement must not see the first
    // round's (not yet existing) createBlock hash as expired.
    function test_Create_TwoInSameBlock() public {
        (uint256 id1,) = _create(alice, Choice.Rock, STAKE);
        (uint256 id2,) = _create(bob, Choice.Paper, STAKE);
        assertEq(uint8(game.getRoundStatus(id1).status), uint8(RoundStatus.Ready));
        assertEq(uint8(game.getRoundStatus(id2).status), uint8(RoundStatus.Ready));
        (uint256[] memory ids,) = game.getUnsettledRounds(0, 10);
        assertEq(ids.length, 0);
        vm.expectRevert(ScissorStonePaperV2Impl.RoundNotExpired.selector);
        game.settleExpired(id1);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - 2 * STAKE);
    }

    // Lazy settlement stops at SETTLE_PER_CREATE rounds.
    function test_Create_LazySettleBounded() public {
        _create(alice, Choice.Rock, STAKE);
        _create(bob, Choice.Rock, STAKE);
        _create(carol, Choice.Rock, STAKE);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        _create(alice, Choice.Paper, STAKE);
        assertEq(uint8(game.getRoundStatus(1).status), uint8(RoundStatus.Settled));
        assertEq(uint8(game.getRoundStatus(2).status), uint8(RoundStatus.Settled));
        assertEq(uint8(game.getRoundStatus(3).status), uint8(RoundStatus.Ready));
        vm.roll(block.number + 1);
        _create(bob, Choice.Paper, STAKE);
        assertEq(uint8(game.getRoundStatus(3).status), uint8(RoundStatus.Settled));
        assertEq(uint8(game.getRoundStatus(4).status), uint8(RoundStatus.Ready));
    }

    // The cursor skips rounds already settled by a reveal and stops at a running one.
    function test_Create_LazySettleSkipsSettledStopsAtRunning() public {
        (uint256 id1, Choice c1, bytes32 s1,) = _rigged(alice, 0, E);
        _create(bob, Choice.Rock, STAKE); // round 2, will expire
        _nextBlock(E);
        game.reveal(id1, c1, s1);
        (uint256 id3,) = _create(carol, Choice.Rock, STAKE); // round 3, fresh
        vm.warp(block.timestamp + game.revealWindow() + 1);
        vm.roll(block.number + 1);
        // Round 2 and 3 are both expired now; round 4 is opened in a later block.
        _create(alice, Choice.Paper, STAKE);
        assertEq(uint8(game.getRoundStatus(2).status), uint8(RoundStatus.Settled));
        assertEq(uint8(game.getRoundStatus(id3).status), uint8(RoundStatus.Settled));
        // Round 4 is running: the next create does not settle it.
        _create(bob, Choice.Paper, STAKE);
        assertEq(uint8(game.getRoundStatus(4).status), uint8(RoundStatus.Ready));
    }

    function test_Reveal_SameBlockReverts() public {
        (uint256 id, bytes32 seed) = _create(alice, Choice.Rock, STAKE);
        vm.expectRevert(ScissorStonePaperV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Rock, seed);
    }

    // The house choice is the one derived from the createBlock hash.
    function test_Reveal_HouseChoiceFromCreateBlockHash() public {
        for (uint256 i = 0; i < 6; i++) {
            bytes32 entropy = keccak256(abi.encode("e", i));
            (uint256 id, bytes32 seed) = _create(alice, Choice.Rock, STAKE);
            _nextBlock(entropy);
            Choice expected = _houseChoice(entropy, id);
            vm.expectEmit(true, true, true, true, address(router));
            emit IScissorStonePaperV1.RoundRevealed(id, alice, Choice.Rock);
            vm.expectEmit(true, true, true, true, address(router));
            emit IScissorStonePaperV1.RoundRevealed(id, house, expected);
            game.reveal(id, Choice.Rock, seed);
            (, Choice hc,) = game.getRoundResult(id, house);
            assertEq(uint8(hc), uint8(expected));
            assertEq(game.getRoundStatus(id).revealCount, 2);
        }
    }

    // Anyone holding the seed reveals for the creator; the creator is paid and named.
    function test_Reveal_ByOtherAddress() public {
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        _nextBlock(E);
        uint256 aliceBefore = token.balanceOf(alice);
        uint256 carolBefore = token.balanceOf(carol);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundRevealed(id, alice, choice);
        vm.prank(carol);
        game.reveal(id, choice, seed);
        assertEq(token.balanceOf(alice), aliceBefore + 2 * STAKE);
        assertEq(token.balanceOf(carol), carolBefore);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(choice));
        assertEq(payout, 2 * STAKE);
        (o,,) = game.getRoundResult(id, carol);
        assertEq(uint8(o), uint8(Outcome.None));
    }

    function test_Reveal_WrongChoiceOrSeedReverts() public {
        (uint256 id, bytes32 seed) = _create(alice, Choice.Rock, STAKE);
        _nextBlock(E);
        vm.startPrank(carol);
        vm.expectRevert(ScissorStonePaperV2Impl.CommitmentMismatch.selector);
        game.reveal(id, Choice.Paper, seed);
        vm.expectRevert(ScissorStonePaperV2Impl.CommitmentMismatch.selector);
        game.reveal(id, Choice.Rock, keccak256("wrong"));
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidChoice.selector);
        game.reveal(id, Choice.None, seed);
        vm.stopPrank();
        // The creator's own wrong seed fails the same way.
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.CommitmentMismatch.selector);
        game.reveal(id, Choice.Rock, keccak256("wrong"));
        game.reveal(id, Choice.Rock, seed);
        vm.expectRevert(ScissorStonePaperV2Impl.RoundNotReady.selector);
        game.reveal(id, Choice.Rock, seed);
    }

    function test_Settle_CreatorWins() public {
        (uint256 id, Choice choice, bytes32 seed, Choice hc) = _rigged(alice, 0, E);
        _nextBlock(E);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundSettled(id, choice, 2 * STAKE);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.Payout(id, alice, address(token), 2 * STAKE);
        game.reveal(id, choice, seed);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(uint8(c), uint8(hc));
        assertEq(payout, 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS - STAKE);
    }

    // The house's winnings return to houseBalance, not pendingWithdrawal.
    function test_Settle_HouseWinsToHouseBalance() public {
        (uint256 id, Choice choice, bytes32 seed, Choice hc) = _rigged(alice, 1, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, choice, seed);
        assertEq(token.balanceOf(alice), before);
        (Outcome o,, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(payout, 2 * STAKE);
        assertEq(uint8(game.getRoundStatus(id).winningChoice), uint8(hc));
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        assertEq(game.pendingWithdrawal(address(token), house), 0);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS + STAKE);
    }

    function test_Settle_DrawRefundsBoth() public {
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 2, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundSettled(id, Choice.None, 2 * STAKE);
        game.reveal(id, choice, seed);
        assertEq(token.balanceOf(alice), before + STAKE);
        (Outcome o,, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Draw));
        assertEq(payout, STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS);
        assertEq(game.pendingWithdrawal(address(token), house), 0);
    }

    // The creator does not reveal before revealDeadline: the house wins, never a refund.
    function test_Expired_CreatorForfeitsToHouse() public {
        (uint256 id,) = _create(alice, Choice.Rock, STAKE);
        _nextBlock(E);
        vm.warp(block.timestamp + game.revealWindow());
        vm.expectRevert(ScissorStonePaperV2Impl.RoundNotExpired.selector);
        game.settleExpired(id);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(ScissorStonePaperV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Rock, bytes32(0));

        uint256 before = token.balanceOf(alice);
        Choice hc = _houseChoice(E, id);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundRevealed(id, house, hc);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundSettled(id, hc, 2 * STAKE);
        vm.prank(carol);
        game.settleExpired(id);
        assertEq(token.balanceOf(alice), before);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(uint8(c), uint8(Choice.None));
        assertEq(payout, 0);
        (o, c, payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(hc));
        assertEq(payout, 2 * STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        assertEq(game.getPlayerActiveRounds(alice).length, 0);
        assertEq(game.activeRoundsCount(), 0);
    }

    // No EIP-2935: past 256 blocks the createBlock hash is gone, before revealDeadline.
    function test_HashExpired_NoHistory() public {
        (uint256 id, bytes32 seed) = _create(alice, Choice.Rock, STAKE);
        uint256 createBlock = block.number;
        vm.roll(createBlock + 256);
        game.getRoundStatus(id);
        (uint256[] memory ids,) = game.getUnsettledRounds(0, 10);
        assertEq(ids.length, 0);
        vm.roll(createBlock + 257);
        vm.expectRevert(ScissorStonePaperV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Rock, seed);
        (ids,) = game.getUnsettledRounds(0, 10);
        assertEq(ids.length, 1);

        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundSettled(id, Choice.None, 2 * STAKE);
        game.settleExpired(id);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(Choice.None));
        assertEq(payout, 2 * STAKE);
        (o,, payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(payout, 0);
        assertEq(game.getRoundStatus(id).revealCount, 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
    }

    // With EIP-2935 the hash stays readable past 256 blocks, so the reveal still works.
    function test_HashFromHistory_RevealWorks() public {
        SSPV2VmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        (uint256 id, bytes32 seed) = _create(alice, Choice.Rock, STAKE);
        uint256 createBlock = block.number;
        bytes32 entropy = keccak256("old block");
        vm.roll(createBlock + 5000);
        assertEq(blockhash(createBlock), bytes32(0));
        vm.store(HISTORY, bytes32(createBlock % 8191), entropy);
        (uint256[] memory ids,) = game.getUnsettledRounds(0, 10);
        assertEq(ids.length, 0);
        game.reveal(id, Choice.Rock, seed);
        (, Choice hc,) = game.getRoundResult(id, house);
        assertEq(uint8(hc), uint8(_houseChoice(entropy, id)));
    }

    // Older than the history too: the hash is gone and the house wins.
    function test_HashExpired_WithHistory() public {
        SSPV2VmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        (uint256 id, bytes32 seed) = _create(alice, Choice.Rock, STAKE);
        uint256 createBlock = block.number;
        vm.roll(createBlock + 8192);
        vm.store(HISTORY, bytes32(createBlock % 8191), keccak256("old block"));
        vm.expectRevert(ScissorStonePaperV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Rock, seed);
        game.settleRounds(_one(id));
        (Outcome o, Choice c,) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(Choice.None));
    }

    function _one(uint256 id) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](1);
        ids[0] = id;
    }

    function test_SettleRounds_SkipsNotExpired() public {
        (uint256 id1,) = _create(alice, Choice.Rock, STAKE);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        (uint256 id2,) = _create(bob, Choice.Rock, STAKE);
        // id1 was settled by the lazy settlement already; id2 is fresh.
        uint256[] memory ids = new uint256[](2);
        ids[0] = id1;
        ids[1] = id2;
        assertEq(game.settleRounds(ids), 0);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        assertEq(game.settleRounds(ids), 1);
    }

    // withdrawHouse can only take houseBalance: stakes of running rounds stay.
    function test_WithdrawHouse_CannotTouchRunningStakes() public {
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        uint256 free = HOUSE_FUNDS - STAKE;
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(ScissorStonePaperV2Impl.InsufficientLiquidity.selector, free, HOUSE_FUNDS)
        );
        game.withdrawHouse(address(token), HOUSE_FUNDS, owner);
        uint256 ownerBefore = token.balanceOf(owner);
        vm.expectEmit(true, true, true, true, address(router));
        emit ScissorStonePaperV2Impl.HouseWithdrawn(owner, address(token), free);
        vm.prank(owner);
        game.withdrawHouse(address(token), free, owner);
        assertEq(token.balanceOf(owner), ownerBefore + free);
        assertEq(game.availableLiquidity(address(token)), 0);
        // The creator can still be paid the full pot.
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, choice, seed);
        assertEq(token.balanceOf(alice), before + 2 * STAKE);
        assertEq(token.balanceOf(address(router)), 0);
    }

    function test_WithdrawHouse_Rejections() public {
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.withdrawHouse(address(token), 1, alice);
        vm.startPrank(owner);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidRecipient.selector);
        game.withdrawHouse(address(token), 1, address(0));
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidAmount.selector);
        game.withdrawHouse(address(token), 0, owner);
        uint256 before = owner.balance;
        game.withdrawHouse(NATIVE, HOUSE_NATIVE, owner);
        assertEq(owner.balance, before + HOUSE_NATIVE);
        assertEq(address(router).balance, 0);
        vm.stopPrank();
    }

    function test_FundHouse() public {
        vm.expectEmit(true, true, true, true, address(router));
        emit ScissorStonePaperV2Impl.HouseFunded(alice, address(token), 5);
        vm.prank(alice);
        game.fundHouse(address(token), 5);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + 5);

        vm.startPrank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidAmount.selector);
        game.fundHouse(address(token), 0);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidValue.selector);
        game.fundHouse{value: 1}(NATIVE, 2);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidValue.selector);
        game.fundHouse{value: 1}(address(token), 1);
        vm.stopPrank();

        SSPV2FeeToken fee = new SSPV2FeeToken();
        fee.mint(alice, 1000);
        vm.startPrank(alice);
        fee.approve(address(router), 1000);
        vm.expectRevert(ScissorStonePaperV2Impl.UnsupportedToken.selector);
        game.fundHouse(address(fee), 1000);
        vm.stopPrank();

        // Plain ERC20 transfers do not count as house money.
        vm.prank(alice);
        token.transfer(address(router), 7);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + 5);
    }

    // ========== house rake (SPEC D21) ==========

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.setRakeBps(address(token), 500);
        vm.prank(owner);
        vm.expectRevert(HouseRakeV2.InvalidRakeBps.selector);
        game.setRakeBps(address(token), 2_001);
        vm.prank(owner);
        vm.expectEmit(address(game));
        emit HouseRakeV2.RakeBpsUpdated(address(token), 2_000);
        game.setRakeBps(address(token), 2_000);
        assertEq(game.rakeBps(address(token)), 2_000);
        assertEq(game.rakeBps(NATIVE), 0, "per token");
    }

    // 5% of the net win (STAKE): the creator gets 2 * STAKE - 5% of STAKE, the rake stays in houseBalance.
    function test_Rake_CreatorWinPaysNet() public {
        _setRake(address(token), 500);
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        assertEq(game.rakeBpsOf(id), 500);
        assertEq(game.rakeOf(id), 0, "0 before settlement");
        _nextBlock(E);
        uint256 rake = STAKE * 5 / 100;
        uint256 net = 2 * STAKE - rake;
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.RoundSettled(id, choice, 2 * STAKE);
        vm.expectEmit(true, true, true, true, address(router));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.Payout(id, alice, address(token), net);
        game.reveal(id, choice, seed);
        assertEq(token.balanceOf(alice) - before, net);
        (Outcome o,, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(payout, net);
        (,, payout) = game.getRoundResult(id, house);
        assertEq(payout, 0, "rake not in the house payout");
        assertEq(game.rakeOf(id), rake);
        assertEq(game.rakeTotal(address(token)), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE + rake);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS - STAKE + rake);
    }

    // A winner whose push fails gets the net parked in pendingWithdrawal.
    function test_Rake_DeferredPayoutIsNet() public {
        _setRake(address(token), 1_000);
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        _nextBlock(E);
        token.setBlocked(alice, true);
        game.reveal(id, choice, seed);
        assertEq(game.pendingWithdrawal(address(token), alice), 2 * STAKE - STAKE / 10);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE + STAKE / 10);
        assertEq(
            token.balanceOf(address(router)),
            game.availableLiquidity(address(token)) + game.pendingWithdrawal(address(token), alice)
        );
    }

    function test_Rake_DrawNotRaked() public {
        _setRake(address(token), 2_000);
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 2, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, choice, seed);
        assertEq(token.balanceOf(alice) - before, STAKE);
        (,, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(payout, STAKE);
        assertEq(game.rakeOf(id), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS);
    }

    function test_Rake_HouseWinNotRaked() public {
        _setRake(address(token), 2_000);
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 1, E);
        _nextBlock(E);
        game.reveal(id, choice, seed);
        (,, uint256 hp) = game.getRoundResult(id, house);
        assertEq(hp, 2 * STAKE);
        assertEq(game.rakeOf(id), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);

        // Nor a reveal timeout.
        (id,) = _create(alice, Choice.Rock, STAKE);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        game.settleExpired(id);
        assertEq(game.rakeOf(id), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + 2 * STAKE);
    }

    // The rate is locked in createRound: changing it before settlement changes nothing.
    function test_Rake_LockedAtCreate() public {
        (uint256 free, Choice c0, bytes32 s0,) = _rigged(alice, 0, E);
        _setRake(address(token), 1_000);
        (uint256 raked, Choice c1, bytes32 s1,) = _rigged(bob, 0, E);
        _setRake(address(token), 0);
        assertEq(game.rakeBpsOf(free), 0);
        assertEq(game.rakeBpsOf(raked), 1_000);
        _nextBlock(E);
        _setRake(address(token), 2_000);
        uint256 a = token.balanceOf(alice);
        uint256 b = token.balanceOf(bob);
        game.reveal(free, c0, s0);
        game.reveal(raked, c1, s1);
        assertEq(token.balanceOf(alice) - a, 2 * STAKE);
        assertEq(token.balanceOf(bob) - b, 2 * STAKE - STAKE / 10);
        assertEq(game.rakeOf(free), 0);
        assertEq(game.rakeOf(raked), STAKE / 10);
        assertEq(game.rakeTotal(address(token)), STAKE / 10);
    }

    function test_Rake_Native() public {
        _setRake(NATIVE, 2_000);
        uint256 id = game.roundCount() + 1;
        Choice choice = _beating(_houseChoice(E, id));
        bytes32 seed;
        (id, seed) = _createNative(alice, choice, NATIVE_STAKE);
        _nextBlock(E);
        uint256 before = alice.balance;
        game.reveal(id, choice, seed);
        uint256 rake = NATIVE_STAKE / 5;
        assertEq(alice.balance - before, 2 * NATIVE_STAKE - rake);
        assertEq(game.rakeTotal(NATIVE), rake);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE - NATIVE_STAKE + rake);
        assertEq(address(router).balance, game.availableLiquidity(NATIVE));
    }

    function test_Native_FullRound() public {
        uint256 id = game.roundCount() + 1;
        Choice choice = _beating(_houseChoice(E, id));
        bytes32 seed;
        (id, seed) = _createNative(alice, choice, NATIVE_STAKE);
        assertEq(address(router).balance, HOUSE_NATIVE + NATIVE_STAKE);
        _nextBlock(E);
        uint256 before = alice.balance;
        vm.prank(bob);
        game.reveal(id, choice, seed);
        assertEq(alice.balance, before + 2 * NATIVE_STAKE);
        assertEq(address(router).balance, HOUSE_NATIVE - NATIVE_STAKE);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE - NATIVE_STAKE);
    }

    function test_Native_HouseWinStaysInHouse() public {
        uint256 id = game.roundCount() + 1;
        Choice choice = _losing(_houseChoice(E, id));
        bytes32 seed;
        (id, seed) = _createNative(alice, choice, NATIVE_STAKE);
        _nextBlock(E);
        game.reveal(id, choice, seed);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE + NATIVE_STAKE);
        assertEq(game.pendingWithdrawal(NATIVE, house), 0);
        assertEq(address(router).balance, HOUSE_NATIVE + NATIVE_STAKE);
    }

    function test_Native_ValueMustMatch() public {
        bytes32 c = game.computeCommitment(alice, Choice.Rock, _seed());
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidValue.selector);
        game.createRound{value: NATIVE_STAKE - 1}(NATIVE, NATIVE_STAKE, uint64(block.timestamp + 1 hours), c);
    }

    // A creator refusing native coin is parked in pendingWithdrawal; the house never is.
    function test_Native_RejectingCreatorDeferred() public {
        SSPV2NativeRejecter rej = new SSPV2NativeRejecter(game);
        vm.deal(address(rej), 10 ether);
        uint256 id = game.roundCount() + 1;
        Choice choice = _beating(_houseChoice(E, id));
        bytes32 seed = _seed();
        rej.create(NATIVE_STAKE, game.computeCommitment(address(rej), choice, seed));
        _nextBlock(E);
        vm.expectEmit(true, true, true, true, address(router));
        emit IScissorStonePaperV1.PayoutDeferred(id, address(rej), NATIVE, 2 * NATIVE_STAKE);
        game.reveal(id, choice, seed);
        assertEq(game.pendingWithdrawal(NATIVE, address(rej)), 2 * NATIVE_STAKE);
        rej.setAccept(true);
        rej.withdraw();
        assertEq(game.pendingWithdrawal(NATIVE, address(rej)), 0);
        assertEq(address(router).balance, HOUSE_NATIVE - NATIVE_STAKE);
    }

    function test_Commitment_ReuseRejected() public {
        bytes32 c = game.computeCommitment(alice, Choice.Rock, keccak256("same"));
        vm.prank(alice);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.CommitmentAlreadyUsed.selector);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidCommitment.selector);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), bytes32(0));
    }

    // The cap counts the creator's rounds only; the house is in every round uncapped.
    function test_MaxPlayerActiveRounds() public {
        vm.prank(owner);
        game.setMaxPlayerActiveRounds(2);
        _create(alice, Choice.Rock, STAKE);
        _create(alice, Choice.Rock, STAKE);
        bytes32 c = game.computeCommitment(alice, Choice.Rock, _seed());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ScissorStonePaperV2Impl.TooManyActiveRounds.selector, 2));
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        _create(bob, Choice.Rock, STAKE);
        _create(bob, Choice.Rock, STAKE);
        _create(carol, Choice.Rock, STAKE);
        assertEq(game.activeRoundsCount(), 5);
    }

    function test_Create_Validation() public {
        bytes32 c = game.computeCommitment(alice, Choice.Rock, _seed());
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(ScissorStonePaperV2Impl.TokenNotAllowed.selector, address(0xBEEF)));
        game.createRound(address(0xBEEF), STAKE, uint64(block.timestamp + 1 hours), c);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidAmount.selector);
        game.createRound(address(token), 0, uint64(block.timestamp + 1 hours), c);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidDeadline.selector);
        game.createRound(address(token), STAKE, uint64(block.timestamp), c);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidDeadline.selector);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 days + 1), c);
        vm.stopPrank();
    }

    function test_Pause_BlocksCreateOnly() public {
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        vm.prank(owner);
        game.pause();
        bytes32 c = game.computeCommitment(bob, Choice.Rock, _seed());
        vm.prank(bob);
        vm.expectRevert(ScissorStonePaperV2Impl.GamePaused.selector);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        _nextBlock(E);
        game.reveal(id, choice, seed);
        vm.prank(owner);
        game.fundHouse(address(token), 1);
    }

    function test_RevealWindow_MaxTenMinutes() public {
        assertEq(game.MAX_REVEAL_WINDOW(), 10 minutes);
        vm.startPrank(owner);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidRevealWindow.selector);
        game.setRevealWindow(10 minutes + 1);
        game.setRevealWindow(10 minutes);
        game.setRevealWindow(30);
        vm.stopPrank();
        (uint256 id,) = _create(alice, Choice.Rock, STAKE);
        assertEq(game.getRoundStatus(id).revealDeadline, block.timestamp + 30);
    }

    // v1.0.2: owner cap on createRound's stake (SPEC §2.3, §9 item 4).
    function test_MaxStake_CapsCreateRound() public {
        assertEq(game.maxStakeCap(address(token)), 0);
        vm.expectEmit(true, false, false, true, address(router));
        emit ScissorStonePaperV2Impl.MaxStakeUpdated(address(token), STAKE);
        vm.prank(owner);
        game.setMaxStake(address(token), STAKE);
        assertEq(game.maxStakeCap(address(token)), STAKE);
        assertEq(game.maxStake(address(token)), STAKE);

        bytes32 c = game.computeCommitment(alice, Choice.Rock, _seed());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ScissorStonePaperV2Impl.StakeAboveMaximum.selector, STAKE));
        game.createRound(address(token), STAKE + 1, uint64(block.timestamp + 1 hours), c);
        assertEq(game.roundCount(), 0);

        // Exactly the cap is fine; other tokens are not capped.
        vm.prank(alice);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        assertEq(game.maxStakeCap(NATIVE), 0);

        // 0 removes the cap: maxStake is the house's limit again.
        vm.prank(owner);
        game.setMaxStake(address(token), 0);
        assertEq(game.maxStake(address(token)), game.availableLiquidity(address(token)));
    }

    // A cap above what the house can back leaves maxStake at the house's limit.
    function test_MaxStake_ViewIsTheLowerLimit() public {
        vm.prank(owner);
        game.setMaxStake(address(token), type(uint256).max);
        assertEq(game.maxStake(address(token)), game.availableLiquidity(address(token)));
    }

    // A cap below minStake would leave no valid stake; minStake may not rise above the cap.
    function test_MaxStake_RespectsMinStake() public {
        vm.startPrank(owner);
        game.setMinStake(address(token), 10);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidMaxStake.selector);
        game.setMaxStake(address(token), 9);
        game.setMaxStake(address(token), 10);
        vm.expectRevert(ScissorStonePaperV2Impl.InvalidMinStake.selector);
        game.setMinStake(address(token), 11);
        game.setMinStake(address(token), 10);
        // Removing the cap frees minStake again.
        game.setMaxStake(address(token), 0);
        game.setMinStake(address(token), 11);
        vm.stopPrank();
    }

    function test_MaxStake_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.setMaxStake(address(token), 1);
    }

    function test_Initialize_OnlyOnce() public {
        vm.expectRevert(ScissorStonePaperV2Impl.AlreadyInitialized.selector);
        game.initialize();
    }

    function test_Admin_OnlyRouterOwner() public {
        vm.startPrank(alice);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.setTokenAllowed(address(token), false);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.setRevealWindow(60);
        vm.expectRevert(ScissorStonePaperV2Impl.NotOwner.selector);
        game.pause();
        vm.stopPrank();
    }

    // Gas probes for SPEC §7.1 (FOUNDRY_PROFILE=deploy forge test --gas-report).

    function test_Gas_CreateNoSettle() public {
        _create(alice, Choice.Rock, STAKE);
        _create(bob, Choice.Rock, STAKE);
    }

    function test_Gas_CreateSettlesTwo() public {
        _create(alice, Choice.Rock, STAKE);
        _create(bob, Choice.Rock, STAKE);
        _create(carol, Choice.Rock, STAKE);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        _create(alice, Choice.Paper, STAKE);
    }

    function test_Gas_RevealWin() public {
        (uint256 id, Choice choice, bytes32 seed,) = _rigged(alice, 0, E);
        _nextBlock(E);
        vm.prank(carol);
        game.reveal(id, choice, seed);
    }

    function test_Gas_RevealNativeWin() public {
        uint256 id = game.roundCount() + 1;
        Choice choice = _beating(_houseChoice(E, id));
        bytes32 seed;
        (id, seed) = _createNative(alice, choice, NATIVE_STAKE);
        _nextBlock(E);
        vm.prank(carol);
        game.reveal(id, choice, seed);
    }

    // At the cap, the creator's own expired rounds are settled first (house wins), so
    // abandoned rounds cannot lock them out; live rounds still count. Bob's older, still
    // live round stops the global lazy settlement, so only the new path can free a slot.
    function test_MaxPlayerActiveRounds_SettlesOwnExpiredFirst() public {
        vm.startPrank(owner);
        game.setMaxPlayerActiveRounds(2);
        game.setRevealWindow(10 minutes);
        vm.stopPrank();
        _create(bob, Choice.Rock, STAKE); // live for 10 minutes
        vm.prank(owner);
        game.setRevealWindow(1 minutes);
        (uint256 id2,) = _create(alice, Choice.Rock, STAKE);
        (uint256 id3,) = _create(alice, Choice.Rock, STAKE);
        vm.warp(block.timestamp + 2 minutes);
        vm.roll(block.number + 1);

        uint256 houseBefore = game.availableLiquidity(address(token));
        (uint256 id4,) = _create(alice, Choice.Rock, STAKE);
        // One of alice's expired rounds was settled to make room, house winning it.
        uint256 settledId = game.getRoundStatus(id2).status == RoundStatus.Settled ? id2 : id3;
        assertEq(uint8(game.getRoundStatus(settledId).status), uint8(RoundStatus.Settled));
        (Outcome o,,) = game.getRoundResult(settledId, alice);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(game.getPlayerActiveRounds(alice).length, 2);
        assertEq(uint8(game.getRoundStatus(1).status), uint8(RoundStatus.Ready), "bob's live round untouched");
        assertEq(uint8(game.getRoundStatus(id4).status), uint8(RoundStatus.Ready));
        // The settled pot (2 * STAKE) came back to the house, id4 took STAKE out.
        assertEq(game.availableLiquidity(address(token)), houseBefore + 2 * STAKE - STAKE);
    }

    // Live rounds still count against the cap.
    function test_MaxPlayerActiveRounds_LiveRoundsStillCapped() public {
        vm.prank(owner);
        game.setMaxPlayerActiveRounds(2);
        _create(alice, Choice.Rock, STAKE);
        _create(alice, Choice.Rock, STAKE);
        bytes32 c = game.computeCommitment(alice, Choice.Rock, _seed());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ScissorStonePaperV2Impl.TooManyActiveRounds.selector, 2));
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
    }

    // Lowering the cap below a creator's active count: every expired round of theirs is
    // settled until they are under it.
    function test_MaxPlayerActiveRounds_LoweredCapSettlesSeveral() public {
        for (uint256 i = 0; i < 4; i++) _create(alice, Choice.Rock, STAKE);
        vm.prank(owner);
        game.setMaxPlayerActiveRounds(2);
        vm.warp(block.timestamp + 11 minutes);
        vm.roll(block.number + 1);
        _create(alice, Choice.Rock, STAKE);
        assertEq(game.getPlayerActiveRounds(alice).length, 1);
    }

}

// Drives random creates, reveals (by anyone), expiries, house funding and withdrawals,
// block rolls (sometimes past the 256-block hash window) and time warps.
contract SSPV2Handler is Test {
    ScissorStonePaperV2Impl public game;
    SSPV2Token public token;
    address public owner;
    address[] public actors;
    SSPV2NativeRejecter public rejecter;

    struct Secret {
        Choice choice;
        bytes32 seed;
    }

    mapping(uint256 => Secret) public secrets;
    // createBlock hash as seen right after the block passed (0 = expired before that).
    mapping(uint256 => bytes32) public entropyOf;
    uint256[] public pendingBlocks;
    mapping(uint256 => uint256) public createBlockOf;

    // House flows per token: what was funded and withdrawn.
    mapping(address => uint256) public funded;
    mapping(address => uint256) public withdrawn;

    uint256 nonce;
    uint256 public creates;
    uint256 public liquidityReverts;
    uint256 public reveals;
    uint256 public playerWins;
    uint256 public draws;
    uint256 public houseWins;
    uint256 public timeExpiries;
    uint256 public hashExpiries;

    constructor(ScissorStonePaperV2Impl game_, SSPV2Token token_, address owner_, address[] memory actors_) {
        game = game_;
        token = token_;
        owner = owner_;
        actors = actors_;
        rejecter = new SSPV2NativeRejecter(game_);
        vm.deal(address(rejecter), 1_000 ether);
        funded[address(token_)] = game_.availableLiquidity(address(token_));
        funded[address(0)] = game_.availableLiquidity(address(0));
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function create(uint256 actorSeed, uint256 choiceSeed, uint256 amount, bool native) external {
        address token_ = native ? address(0) : address(token);
        uint256 maxStake = game.maxStake(token_);
        amount = bound(amount, 1, maxStake + maxStake / 4 + 1);
        Choice choice = Choice(1 + choiceSeed % 3);
        bytes32 seed = keccak256(abi.encode("h", ++nonce));
        bool useRejecter = native && actorSeed % 5 == 0;
        address actor = useRejecter ? address(rejecter) : actors[actorSeed % actors.length];
        bytes32 c = game.computeCommitment(actor, choice, seed);
        uint256 id = game.roundCount() + 1;
        bool ok;
        if (useRejecter) {
            try rejecter.create(amount, c) returns (uint256 got) {
                ok = got == id;
            } catch {}
        } else {
            vm.prank(actor);
            if (native) {
                try game.createRound{value: amount}(address(0), amount, uint64(block.timestamp + 1 hours), c) returns (
                    uint256 got
                ) {
                    ok = got == id;
                } catch {}
            } else {
                try game.createRound(address(token), amount, uint64(block.timestamp + 1 hours), c) returns (
                    uint256 got
                ) {
                    ok = got == id;
                } catch {}
            }
        }
        if (!ok) {
            liquidityReverts++;
            return;
        }
        creates++;
        secrets[id] = Secret(choice, seed);
        createBlockOf[id] = block.number;
        pendingBlocks.push(block.number);
    }

    // Moves to a later block and records the hash of every createBlock passed (forge's
    // own hashes: vm.setBlockhash does not persist across invariant calls). `far` jumps
    // beyond the 256-block blockhash window, so those hashes expire unrecorded.
    function roll(uint256 blocks, bool far) external {
        blocks = far ? bound(blocks, 257, 400) : bound(blocks, 1, 20);
        vm.roll(block.number + blocks);
        for (uint256 i = 0; i < pendingBlocks.length; i++) {
            uint256 b = pendingBlocks[i];
            if (entropyOf[b] == bytes32(0) && b < block.number && block.number - b <= 256) {
                entropyOf[b] = blockhash(b);
            }
        }
        delete pendingBlocks;
        vm.warp(block.timestamp + blocks * 3);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 15 minutes));
    }

    function reveal(uint256 pick, uint256 senderSeed) external {
        uint256[] memory ids = game.getActiveRounds();
        if (ids.length == 0) return;
        uint256 id = ids[pick % ids.length];
        Secret memory sec = secrets[id];
        vm.prank(actors[senderSeed % actors.length]);
        try game.reveal(id, sec.choice, sec.seed) {
            reveals++;
            (Outcome o,,) = game.getRoundResult(id, game.getRoundStatus(id).creator);
            if (o == Outcome.Won) playerWins++;
            else if (o == Outcome.Draw) draws++;
            else houseWins++;
        } catch {}
    }

    function settle(uint256 pick) external {
        uint256[] memory ids = game.getActiveRounds();
        if (ids.length == 0) return;
        uint256 id = ids[pick % ids.length];
        try game.settleExpired(id) {
            (, Choice hc,) = game.getRoundResult(id, address(game));
            if (hc == Choice.None) hashExpiries++;
            else timeExpiries++;
        } catch {}
    }

    function fund(uint256 amount, bool native) external {
        amount = bound(amount, 1, 100e6);
        if (native) {
            vm.deal(owner, owner.balance + amount);
            vm.prank(owner);
            game.fundHouse{value: amount}(address(0), amount);
            funded[address(0)] += amount;
        } else {
            token.mint(owner, amount);
            vm.prank(owner);
            game.fundHouse(address(token), amount);
            funded[address(token)] += amount;
        }
    }

    function withdrawHouse(uint256 amount, bool native) external {
        address token_ = native ? address(0) : address(token);
        uint256 available = game.availableLiquidity(token_);
        if (available == 0) return;
        amount = bound(amount, 1, available);
        vm.prank(owner);
        game.withdrawHouse(token_, amount, owner);
        withdrawn[token_] += amount;
    }

    function toggleBlocked(uint256 actorSeed, bool b) external {
        token.setBlocked(actors[actorSeed % actors.length], b);
    }

    function setRejecterAccept(bool a) external {
        rejecter.setAccept(a);
    }

    function withdrawPending(uint256 actorSeed, bool native) external {
        if (native) {
            if (game.pendingWithdrawal(address(0), address(rejecter)) == 0) return;
            try rejecter.withdraw() {} catch {}
        } else {
            address a = actors[actorSeed % actors.length];
            if (game.pendingWithdrawal(address(token), a) == 0) return;
            vm.prank(a);
            try game.withdraw(address(token)) {} catch {}
        }
    }
}

/// forge-config: default.invariant.runs = 64
/// forge-config: default.invariant.depth = 150
contract ScissorStonePaperV2InvariantTest is SSPV2Base {
    SSPV2Handler handler;

    function setUp() public override {
        super.setUp();
        address[] memory actors = new address[](3);
        actors[0] = alice;
        actors[1] = bob;
        actors[2] = carol;
        // House rake on the token, none on the native coin (SPEC D21): every invariant holds with both.
        vm.prank(owner);
        game.setRakeBps(address(token), 700);
        handler = new SSPV2Handler(game, token, owner, actors);
        targetContract(address(handler));
    }

    function _pendingTotal(address token_) internal view returns (uint256 total) {
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            total += game.pendingWithdrawal(token_, handler.actors(i));
        }
        total += game.pendingWithdrawal(token_, address(handler.rejecter()));
    }

    function _activeStakes(address token_) internal view returns (uint256 total) {
        uint256[] memory ids = game.getActiveRounds();
        for (uint256 i = 0; i < ids.length; i++) {
            IScissorStonePaperV1.RoundView memory v = game.getRoundStatus(ids[i]);
            if (v.token == token_) total += 2 * v.amount;
        }
    }

    // I6: the books balance exactly; the house never ends up in pendingWithdrawal.
    function invariant_I6_Ledger() public view {
        assertEq(
            token.balanceOf(address(router)),
            game.availableLiquidity(address(token)) + _activeStakes(address(token)) + _pendingTotal(address(token))
        );
        assertEq(
            address(router).balance, game.availableLiquidity(NATIVE) + _activeStakes(NATIVE) + _pendingTotal(NATIVE)
        );
        assertEq(game.pendingWithdrawal(address(token), house), 0);
        assertEq(game.pendingWithdrawal(NATIVE, house), 0);
    }

    // I7: no refund without a reveal; only a revealed draw returns the stake.
    // I8: a recorded house choice is the one from the createBlock hash.
    // I9: every running round has its house seat and stake; houseBalance equals funding
    //     minus withdrawals minus running house stakes plus settled house results.
    function invariant_I7_I8_I9_Rounds() public view {
        uint256 n = game.roundCount();
        int256 houseNetToken;
        int256 houseNetNative;
        for (uint256 id = 1; id <= n; id++) {
            IScissorStonePaperV1.RoundView memory v = game.getRoundStatus(id);
            assertEq(v.playerCount, 2);
            assertEq(v.players[1], house);
            assertEq(game.getRoundCommitment(id, house), game.HOUSE_COMMITMENT());
            assertEq(game.rakeBpsOf(id), v.token == NATIVE ? 0 : 700);
            (Outcome po, Choice pc, uint256 pp) = game.getRoundResult(id, v.creator);
            (Outcome ho, Choice hc, uint256 hp) = game.getRoundResult(id, house);
            // I8: the round's createBlock is the block of the creator's commitment.
            assertEq(_createBlockOf(id), handler.createBlockOf(id));
            int256 net;
            if (v.status == RoundStatus.Ready) {
                assertEq(uint8(po), uint8(Outcome.None));
                net = -int256(v.amount);
            } else {
                assertEq(uint8(v.status), uint8(RoundStatus.Settled));
                assertTrue(po != Outcome.Refunded && ho != Outcome.Refunded);
                if (pc == Choice.None) {
                    assertEq(uint8(po), uint8(Outcome.Lost));
                    assertEq(pp, 0);
                    assertEq(uint8(ho), uint8(Outcome.Won));
                }
                if (pp > 0) assertTrue(pc != Choice.None);
                if (po == Outcome.Draw) assertEq(pp, v.amount);
                // Only a creator win is raked (SPEC D21); the rake stays with the house.
                uint256 rake = game.rakeOf(id);
                if (po != Outcome.Won) assertEq(rake, 0);
                assertEq(rake, HouseRakeLib.cut(game.rakeBpsOf(id), v.amount, pp + rake));
                assertEq(pp + rake + hp, 2 * v.amount);
                net = int256(hp + rake) - int256(v.amount);
                if (hc != Choice.None) {
                    bytes32 e = handler.entropyOf(_createBlockOf(id));
                    if (e != bytes32(0)) assertEq(uint8(hc), uint8(_houseChoice(e, id)));
                }
            }
            if (v.token == NATIVE) houseNetNative += net;
            else houseNetToken += net;
        }
        assertEq(
            int256(game.availableLiquidity(address(token))),
            int256(handler.funded(address(token))) - int256(handler.withdrawn(address(token))) + houseNetToken
        );
        assertEq(
            int256(game.availableLiquidity(NATIVE)),
            int256(handler.funded(NATIVE)) - int256(handler.withdrawn(NATIVE)) + houseNetNative
        );
    }

    // createBlock has no getter; read it from the round's packed slot.
    function _createBlockOf(uint256 id) internal view returns (uint256) {
        bytes32 base = keccak256("game.scissor-stone-paper.storage.v2");
        bytes32 roundSlot = keccak256(abi.encode(id, uint256(base) + 1));
        // slot +3: deadline(8) revealDeadline(8) maxPlayers(1) revealCount(1) status(1) winningChoice(1) createBlock(8)
        uint256 packed = uint256(vm.load(address(router), bytes32(uint256(roundSlot) + 3)));
        return uint64(packed >> 160);
    }

    function afterInvariant() public view {
        console.log("creates", handler.creates());
        console.log("liquidityReverts", handler.liquidityReverts());
        console.log("reveals", handler.reveals());
        console.log("playerWins", handler.playerWins());
        console.log("draws", handler.draws());
        console.log("houseWins", handler.houseWins());
        console.log("timeExpiries", handler.timeExpiries());
        console.log("hashExpiries", handler.hashExpiries());
    }
}
