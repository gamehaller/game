// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {NineAndHalfV2Impl} from "./NineAndHalfV2Impl.sol";
import {INineAndHalfV1} from "./INineAndHalfV1.sol";
import {Choice, RoundStatus, Outcome} from "./NineAndHalfStorage.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

contract NAHV2Token is ERC20 {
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

// Plays native rounds from a contract that refuses native coin until told otherwise.
contract NAHV2NativeRejecter {
    NineAndHalfV2Impl game;
    bool accept;

    constructor(NineAndHalfV2Impl game_) {
        game = game_;
    }

    function create(uint256 amount, bytes32 c) external returns (uint256) {
        return game.createRound{value: 2 * amount}(address(0), amount, uint64(block.timestamp + 1 hours), c);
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

interface NAHV2VmEvmVersion {
    function setEvmVersion(string calldata evm) external;
}

abstract contract NAHV2Base is Test {
    GameRouterV2 public router;
    NineAndHalfV2Impl public game;
    NAHV2Token public token;
    address public house;

    address public owner = address(0x1);
    address public alice = address(0xA11CE);
    address public bob = address(0xB0B);
    address public carol = address(0xCA201);

    address constant NATIVE = address(0);
    uint256 constant STAKE = 100e6;
    uint256 constant DEPOSIT = 2 * STAKE;
    uint256 constant FUNDS = 10_000e6;
    uint256 constant HOUSE_FUNDS = 1_000e6;
    uint256 constant NATIVE_STAKE = 1 ether;
    uint256 constant HOUSE_NATIVE = 10 ether;

    // Outcome kinds for _rigged.
    uint256 constant CREATOR_WINS_1X = 0;
    uint256 constant CREATOR_WINS_2X = 1; // creator has 9.5
    uint256 constant HOUSE_WINS_1X = 2;
    uint256 constant HOUSE_WINS_2X = 3; // house has 9.5
    uint256 constant TIE = 4; // equal hands, house wins 1x

    address constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes constant HISTORY_CODE =
        hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500";

    uint256 seedNonce;

    function setUp() public virtual {
        NineAndHalfV2Impl impl = new NineAndHalfV2Impl();
        router = new GameRouterV2(address(impl), owner);
        game = NineAndHalfV2Impl(address(router));
        house = address(router);
        game.initialize();

        token = new NAHV2Token();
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

    function _createWithSeed(address player, bytes32 seed, uint256 amount) internal returns (uint256 id) {
        bytes32 c = game.computeCommitment(player, Choice.Play, seed);
        vm.prank(player);
        id = game.createRound(address(token), amount, uint64(block.timestamp + 1 hours), c);
    }

    function _create(address player, uint256 amount) internal returns (uint256 id, bytes32 seed) {
        seed = _seed();
        id = _createWithSeed(player, seed, amount);
    }

    function _houseSeed(bytes32 entropy, uint256 id) internal view returns (bytes32) {
        return keccak256(abi.encode(game.HOUSE_DOMAIN(), entropy, id));
    }

    // Next block, with createBlock's hash fixed to `entropy`.
    function _nextBlock(bytes32 entropy) internal returns (uint256 createBlock) {
        createBlock = block.number;
        vm.roll(createBlock + 1);
        vm.setBlockhash(createBlock, entropy);
    }

    // A creator seed that produces the wanted outcome against the house seed of round id.
    function _findSeed(uint256 kind, bytes32 entropy, uint256 id) internal returns (bytes32 seed) {
        bytes32 hs = _houseSeed(entropy, id);
        for (uint256 i = 0; i < 5000; i++) {
            seed = _seed();
            (,, uint8 a, uint8 h) = game.dealHands(seed, hs);
            if (kind == CREATOR_WINS_1X && a > h && a != 19) return seed;
            if (kind == CREATOR_WINS_2X && a > h && a == 19) return seed;
            if (kind == HOUSE_WINS_1X && h > a && h != 19) return seed;
            if (kind == HOUSE_WINS_2X && h > a && h == 19) return seed;
            if (kind == TIE && a == h) return seed;
        }
        revert("no seed");
    }

    function _rigged(address player, uint256 kind, bytes32 entropy) internal returns (uint256 id, bytes32 seed) {
        id = game.roundCount() + 1;
        seed = _findSeed(kind, entropy, id);
        assertEq(_createWithSeed(player, seed, STAKE), id);
    }
}

contract NineAndHalfV2Test is NAHV2Base {
    bytes32 constant E = keccak256("entropy");

    // ========== access lists (SPEC D17) ==========

    function _accessSet(uint8 list, address p, bool listed) internal {
        address[] memory ps = new address[](1);
        ps[0] = p;
        vm.prank(owner);
        game.setAccessList(list, ps, listed);
    }

    function _expectShutOut(address who) internal {
        bytes32 c = game.computeCommitment(who, Choice.Play, _seed());
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, who));
        vm.prank(who);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
    }

    function test_Access_DefaultOpenAndOwnerOnly() public {
        (bool d, bool a) = game.accessMode();
        assertFalse(d || a);
        assertTrue(game.canPlay(alice));
        vm.startPrank(alice);
        vm.expectRevert(NineAndHalfV2Impl.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(NineAndHalfV2Impl.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate createRound: a round opened before its creator was shut out still
    // reveals and pays the creator; denylist beats allowlist.
    function test_Access_GatesCreateNotExits() public {
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_1X, E);
        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_ALLOWLIST, carol, true);
        _accessSet(ACCESS_DENYLIST, carol, true);
        vm.prank(owner);
        game.setAccessMode(true, true);

        _expectShutOut(alice);
        _expectShutOut(carol);
        _create(bob, STAKE);

        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        vm.prank(alice);
        game.reveal(id, Choice.Play, seed);
        assertGt(token.balanceOf(alice), before);
    }

    function test_Create_HouseJoinsWithDoubleDeposit() public {
        bytes32 seed = _seed();
        bytes32 c = game.computeCommitment(alice, Choice.Play, seed);
        uint256 before = token.balanceOf(alice);

        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundCreated(1, alice, 2, address(token), STAKE);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundBetPlaced(1, house, address(token), STAKE, game.HOUSE_COMMITMENT());
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundReady(1);
        vm.prank(alice);
        uint256 id = game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);

        INineAndHalfV1.RoundView memory v = game.getRoundStatus(id);
        assertEq(uint8(v.status), uint8(RoundStatus.Ready));
        assertEq(v.players[0], alice);
        assertEq(v.players[1], house);
        assertEq(game.getRoundDeposit(id), DEPOSIT);
        assertEq(token.balanceOf(alice), before - DEPOSIT);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - DEPOSIT);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS + DEPOSIT);
        assertEq(game.maxStake(address(token)), (HOUSE_FUNDS - DEPOSIT) / 2);
        vm.expectRevert(NineAndHalfV2Impl.HandsNotDealt.selector);
        game.getRoundHands(id);
    }

    function test_JoinAndCancel_RevertRoundNotOpen() public {
        (uint256 id,) = _create(alice, STAKE);
        vm.prank(bob);
        vm.expectRevert(NineAndHalfV2Impl.RoundNotOpen.selector);
        game.joinRound(id, keccak256("x"));
        vm.prank(alice);
        vm.expectRevert(NineAndHalfV2Impl.RoundNotOpen.selector);
        game.cancelRound(id);
    }

    // D7: the house needs 2 * amount; short money reverts before the creator pays.
    function test_Create_InsufficientLiquidity() public {
        uint256 amount = HOUSE_FUNDS / 2 + 1;
        uint256 before = token.balanceOf(alice);
        bytes32 c = game.computeCommitment(alice, Choice.Play, _seed());
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(NineAndHalfV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS, 2 * amount)
        );
        game.createRound(address(token), amount, uint64(block.timestamp + 1 hours), c);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.roundCount(), 0);
        assertEq(game.maxStake(address(token)), HOUSE_FUNDS / 2);
        vm.prank(alice);
        game.createRound(address(token), HOUSE_FUNDS / 2, uint64(block.timestamp + 1 hours), c);
        assertEq(game.availableLiquidity(address(token)), 0);
    }

    function test_Create_LazySettleRestoresLiquidity() public {
        _create(alice, HOUSE_FUNDS / 2);
        bytes32 c = game.computeCommitment(bob, Choice.Play, _seed());
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(NineAndHalfV2Impl.InsufficientLiquidity.selector, 0, DEPOSIT));
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);

        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        vm.prank(bob);
        uint256 id = game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        assertEq(id, 2);
        assertEq(uint8(game.getRoundStatus(1).status), uint8(RoundStatus.Settled));
        // The forfeit gave the house both deposits.
        assertEq(game.availableLiquidity(address(token)), 2 * HOUSE_FUNDS - DEPOSIT);
    }

    function test_Create_TwoInSameBlock() public {
        (uint256 id1,) = _create(alice, STAKE);
        (uint256 id2,) = _create(bob, STAKE);
        assertEq(uint8(game.getRoundStatus(id1).status), uint8(RoundStatus.Ready));
        assertEq(uint8(game.getRoundStatus(id2).status), uint8(RoundStatus.Ready));
        vm.expectRevert(NineAndHalfV2Impl.RoundNotExpired.selector);
        game.settleExpired(id1);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - 2 * DEPOSIT);
    }

    function test_Create_LazySettleBounded() public {
        _create(alice, STAKE);
        _create(bob, STAKE);
        _create(carol, STAKE);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        _create(alice, STAKE);
        assertEq(uint8(game.getRoundStatus(1).status), uint8(RoundStatus.Settled));
        assertEq(uint8(game.getRoundStatus(2).status), uint8(RoundStatus.Settled));
        assertEq(uint8(game.getRoundStatus(3).status), uint8(RoundStatus.Ready));
    }

    function test_Reveal_SameBlockReverts() public {
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        vm.expectRevert(NineAndHalfV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Play, seed);
    }

    // The house seed comes from the createBlock hash; the hands are the V1 deal of
    // (creator seed, house seed).
    function test_Reveal_HouseSeedFromCreateBlockHash() public {
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        _nextBlock(E);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundRevealed(id, alice, Choice.Play);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundRevealed(id, house, Choice.Play);
        game.reveal(id, Choice.Play, seed);
        (uint8[2] memory ac, uint8[2] memory hc, uint8 ap, uint8 hp) = game.getRoundHands(id);
        (uint8[2] memory ec, uint8[2] memory eh, uint8 eap, uint8 ehp) = game.dealHands(seed, _houseSeed(E, id));
        assertEq(ac[0], ec[0]);
        assertEq(ac[1], ec[1]);
        assertEq(hc[0], eh[0]);
        assertEq(hc[1], eh[1]);
        assertEq(ap, eap);
        assertEq(hp, ehp);
        (Outcome ao,,) = game.getRoundResult(id, alice);
        assertEq(uint8(ao), uint8(ap > hp ? Outcome.Won : Outcome.Lost));
    }

    function test_Reveal_ByOtherAddress() public {
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_1X, E);
        _nextBlock(E);
        uint256 aliceBefore = token.balanceOf(alice);
        uint256 carolBefore = token.balanceOf(carol);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundRevealed(id, alice, Choice.Play);
        vm.prank(carol);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice), aliceBefore + DEPOSIT + STAKE);
        assertEq(token.balanceOf(carol), carolBefore);
    }

    function test_Reveal_WrongSeedReverts() public {
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        _nextBlock(E);
        vm.startPrank(carol);
        vm.expectRevert(NineAndHalfV2Impl.CommitmentMismatch.selector);
        game.reveal(id, Choice.Play, keccak256("wrong"));
        vm.expectRevert(NineAndHalfV2Impl.InvalidChoice.selector);
        game.reveal(id, Choice.None, seed);
        vm.stopPrank();
        game.reveal(id, Choice.Play, seed);
    }

    // House loses 1x: it gets deposit - transfer back into houseBalance.
    function test_Settle_HouseLoses1x_RemainderToHouseBalance() public {
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_1X, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundSettled(id, Choice.Play, DEPOSIT + STAKE);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.Payout(id, alice, address(token), DEPOSIT + STAKE);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice), before + DEPOSIT + STAKE);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(uint8(c), uint8(Choice.Play));
        assertEq(payout, DEPOSIT - STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE);
        assertEq(game.pendingWithdrawal(address(token), house), 0);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS - STAKE);
    }

    function test_Settle_HouseLoses2x() public {
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_2X, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice), before + 2 * DEPOSIT);
        (,, uint256 payout) = game.getRoundResult(id, house);
        assertEq(payout, 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - DEPOSIT);
    }

    function test_Settle_HouseWins1x() public {
        (uint256 id, bytes32 seed) = _rigged(alice, HOUSE_WINS_1X, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice), before + DEPOSIT - STAKE);
        (Outcome o,, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(payout, DEPOSIT + STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        assertEq(game.pendingWithdrawal(address(token), house), 0);
    }

    function test_Settle_HouseWins2x() public {
        (uint256 id, bytes32 seed) = _rigged(alice, HOUSE_WINS_2X, E);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + DEPOSIT);
    }

    // Equal hands go to the house (joiner) at 1x, as in V1.
    function test_Settle_TieGoesToHouse() public {
        (uint256 id, bytes32 seed) = _rigged(alice, TIE, E);
        _nextBlock(E);
        game.reveal(id, Choice.Play, seed);
        (Outcome o,, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(payout, DEPOSIT - STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
    }

    // No reveal before revealDeadline: the creator forfeits the whole deposit; the house
    // seed is still recorded.
    function test_Expired_CreatorForfeitsDeposit() public {
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        _nextBlock(E);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        vm.expectRevert(NineAndHalfV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Play, seed);
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundRevealed(id, house, Choice.Play);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundSettled(id, Choice.Play, 2 * DEPOSIT);
        game.settleExpired(id);
        assertEq(token.balanceOf(alice), before);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(uint8(c), uint8(Choice.None));
        assertEq(payout, 0);
        (o, c, payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(Choice.Play));
        assertEq(payout, 2 * DEPOSIT);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + DEPOSIT);
        vm.expectRevert(NineAndHalfV2Impl.HandsNotDealt.selector);
        game.getRoundHands(id);
    }

    function test_HashExpired_NoHistory() public {
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        uint256 createBlock = block.number;
        vm.roll(createBlock + 257);
        vm.expectRevert(NineAndHalfV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Play, seed);
        (uint256[] memory ids,) = game.getUnsettledRounds(0, 10);
        assertEq(ids.length, 1);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundSettled(id, Choice.Play, 2 * DEPOSIT);
        game.settleExpired(id);
        (Outcome o, Choice c, uint256 payout) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(Choice.None));
        assertEq(payout, 2 * DEPOSIT);
        assertEq(game.getRoundStatus(id).revealCount, 0);
        assertEq(uint8(game.getRoundStatus(id).winningChoice), uint8(Choice.Play));
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + DEPOSIT);
        vm.expectRevert(NineAndHalfV2Impl.HandsNotDealt.selector);
        game.getRoundHands(id);
    }

    function test_HashFromHistory_RevealWorks() public {
        NAHV2VmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        uint256 createBlock = block.number;
        bytes32 entropy = keccak256("old block");
        vm.roll(createBlock + 5000);
        vm.store(HISTORY, bytes32(createBlock % 8191), entropy);
        game.reveal(id, Choice.Play, seed);
        (,, uint8 ap, uint8 hp) = game.getRoundHands(id);
        (,, uint8 eap, uint8 ehp) = game.dealHands(seed, _houseSeed(entropy, id));
        assertEq(ap, eap);
        assertEq(hp, ehp);
    }

    function test_HashExpired_WithHistory() public {
        NAHV2VmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        (uint256 id, bytes32 seed) = _create(alice, STAKE);
        uint256 createBlock = block.number;
        vm.roll(createBlock + 8192);
        vm.store(HISTORY, bytes32(createBlock % 8191), keccak256("old block"));
        vm.expectRevert(NineAndHalfV2Impl.RevealDeadlinePassed.selector);
        game.reveal(id, Choice.Play, seed);
        game.settleExpired(id);
        (Outcome o, Choice c,) = game.getRoundResult(id, house);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(uint8(c), uint8(Choice.None));
    }

    function test_WithdrawHouse_CannotTouchRunningStakes() public {
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_2X, E);
        uint256 free = HOUSE_FUNDS - DEPOSIT;
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(NineAndHalfV2Impl.InsufficientLiquidity.selector, free, free + 1));
        game.withdrawHouse(address(token), free + 1, owner);
        vm.prank(owner);
        game.withdrawHouse(address(token), free, owner);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice), before + 2 * DEPOSIT);
        assertEq(token.balanceOf(address(router)), 0);
    }

    // v1.0.2: owner cap on createRound's stake (SPEC §2.3, §9 item 4).
    function test_MaxStake_CapsCreateRound() public {
        assertEq(game.maxStakeCap(address(token)), 0);
        vm.expectEmit(true, false, false, true, address(router));
        emit NineAndHalfV2Impl.MaxStakeUpdated(address(token), STAKE);
        vm.prank(owner);
        game.setMaxStake(address(token), STAKE);
        assertEq(game.maxStakeCap(address(token)), STAKE);
        assertEq(game.maxStake(address(token)), STAKE);

        bytes32 c = game.computeCommitment(alice, Choice.Play, _seed());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(NineAndHalfV2Impl.StakeAboveMaximum.selector, STAKE));
        game.createRound(address(token), STAKE + 1, uint64(block.timestamp + 1 hours), c);
        assertEq(game.roundCount(), 0);

        // Exactly the cap is fine; other tokens are not capped.
        vm.prank(alice);
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
        assertEq(game.maxStakeCap(NATIVE), 0);

        // 0 removes the cap: maxStake is the house's limit again.
        vm.prank(owner);
        game.setMaxStake(address(token), 0);
        assertEq(game.maxStake(address(token)), game.availableLiquidity(address(token)) / 2);
    }

    // A cap above what the house can back leaves maxStake at the house's limit.
    function test_MaxStake_ViewIsTheLowerLimit() public {
        vm.prank(owner);
        game.setMaxStake(address(token), type(uint256).max);
        assertEq(game.maxStake(address(token)), game.availableLiquidity(address(token)) / 2);
    }

    // A cap below minStake would leave no valid stake; minStake may not rise above the cap.
    function test_MaxStake_RespectsMinStake() public {
        vm.startPrank(owner);
        game.setMinStake(address(token), 10);
        vm.expectRevert(NineAndHalfV2Impl.InvalidMaxStake.selector);
        game.setMaxStake(address(token), 9);
        game.setMaxStake(address(token), 10);
        vm.expectRevert(NineAndHalfV2Impl.InvalidMinStake.selector);
        game.setMinStake(address(token), 11);
        game.setMinStake(address(token), 10);
        // Removing the cap frees minStake again.
        game.setMaxStake(address(token), 0);
        game.setMinStake(address(token), 11);
        vm.stopPrank();
    }

    function test_MaxStake_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(NineAndHalfV2Impl.NotOwner.selector);
        game.setMaxStake(address(token), 1);
    }

    function test_FundAndWithdrawHouse_Rejections() public {
        vm.prank(alice);
        vm.expectRevert(NineAndHalfV2Impl.NotOwner.selector);
        game.withdrawHouse(address(token), 1, alice);
        vm.startPrank(owner);
        vm.expectRevert(NineAndHalfV2Impl.InvalidRecipient.selector);
        game.withdrawHouse(address(token), 1, address(0));
        vm.expectRevert(NineAndHalfV2Impl.InvalidAmount.selector);
        game.fundHouse(address(token), 0);
        vm.expectRevert(NineAndHalfV2Impl.InvalidValue.selector);
        game.fundHouse{value: 1}(NATIVE, 2);
        vm.stopPrank();
    }

    // ========== house rake (SPEC D21) ==========

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(NineAndHalfV2Impl.NotOwner.selector);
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

    // A 1x win: the net win is STAKE (the deposit comes back unraked); 10% of it stays with the house.
    function test_Rake_CreatorWins1xPaysNet() public {
        _setRake(address(token), 1_000);
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_1X, E);
        assertEq(game.rakeBpsOf(id), 1_000);
        _nextBlock(E);
        uint256 rake = STAKE / 10;
        uint256 net = DEPOSIT + STAKE - rake;
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(router));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.RoundSettled(id, Choice.Play, net);
        vm.expectEmit(true, true, true, true, address(router));
        emit INineAndHalfV1.Payout(id, alice, address(token), net);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice) - before, net);
        (Outcome o,, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(uint8(o), uint8(Outcome.Won));
        assertEq(payout, net);
        (,, payout) = game.getRoundResult(id, house);
        assertEq(payout, DEPOSIT - STAKE, "rake not in the house payout");
        assertEq(game.rakeOf(id), rake);
        assertEq(game.rakeTotal(address(token)), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE + rake);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS - STAKE + rake);
    }

    // A winning 9.5 pays 2x: the net win is 2 * STAKE, raked as such.
    function test_Rake_CreatorWins2xPaysNet() public {
        _setRake(address(token), 1_000);
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_2X, E);
        _nextBlock(E);
        uint256 rake = 2 * STAKE / 10;
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(router));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        game.reveal(id, Choice.Play, seed);
        assertEq(token.balanceOf(alice) - before, 2 * DEPOSIT - rake);
        (,, uint256 payout) = game.getRoundResult(id, alice);
        assertEq(payout, 2 * DEPOSIT - rake);
        (,, payout) = game.getRoundResult(id, house);
        assertEq(payout, 0);
        assertEq(game.rakeOf(id), rake);
        assertEq(game.rakeTotal(address(token)), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - DEPOSIT + rake);
        assertEq(token.balanceOf(address(router)), HOUSE_FUNDS - DEPOSIT + rake);
    }

    // A winner whose push fails gets the net parked in pendingWithdrawal.
    function test_Rake_DeferredPayoutIsNet() public {
        _setRake(address(token), 1_000);
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_1X, E);
        _nextBlock(E);
        token.setBlocked(alice, true);
        game.reveal(id, Choice.Play, seed);
        assertEq(game.pendingWithdrawal(address(token), alice), DEPOSIT + STAKE - STAKE / 10);
        assertEq(
            token.balanceOf(address(router)),
            game.availableLiquidity(address(token)) + game.pendingWithdrawal(address(token), alice)
        );
    }

    // Losing creators (house 1x, house 9.5, tie) and timeouts are never raked.
    function test_Rake_HouseWinsNotRaked() public {
        _setRake(address(token), 2_000);
        uint256[3] memory kinds = [HOUSE_WINS_1X, HOUSE_WINS_2X, TIE];
        uint256[3] memory ids;
        bytes32[3] memory seeds;
        for (uint256 i = 0; i < 3; i++) {
            (ids[i], seeds[i]) = _rigged(alice, kinds[i], E);
        }
        (uint256 expired,) = _create(bob, STAKE);
        _nextBlock(E);
        uint256 before = token.balanceOf(alice);
        for (uint256 i = 0; i < 3; i++) {
            game.reveal(ids[i], Choice.Play, seeds[i]);
            assertEq(game.rakeOf(ids[i]), 0);
        }
        // Back to alice: DEPOSIT - STAKE twice (1x and tie), nothing for the house's 9.5.
        assertEq(token.balanceOf(alice) - before, 2 * (DEPOSIT - STAKE));
        vm.warp(block.timestamp + game.revealWindow() + 1);
        game.settleExpired(expired);
        assertEq(game.rakeOf(expired), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + 2 * STAKE + DEPOSIT + DEPOSIT);
    }

    // The rate is locked in createRound: changing it before settlement changes nothing.
    function test_Rake_LockedAtCreate() public {
        (uint256 free, bytes32 s0) = _rigged(alice, CREATOR_WINS_1X, E);
        _setRake(address(token), 1_000);
        (uint256 raked, bytes32 s1) = _rigged(bob, CREATOR_WINS_1X, E);
        _setRake(address(token), 0);
        assertEq(game.rakeBpsOf(free), 0);
        assertEq(game.rakeBpsOf(raked), 1_000);
        _nextBlock(E);
        _setRake(address(token), 2_000);
        uint256 a = token.balanceOf(alice);
        uint256 b = token.balanceOf(bob);
        game.reveal(free, Choice.Play, s0);
        game.reveal(raked, Choice.Play, s1);
        assertEq(token.balanceOf(alice) - a, DEPOSIT + STAKE);
        assertEq(token.balanceOf(bob) - b, DEPOSIT + STAKE - STAKE / 10);
        assertEq(game.rakeOf(free), 0);
        assertEq(game.rakeOf(raked), STAKE / 10);
        assertEq(game.rakeTotal(address(token)), STAKE / 10);
    }

    function test_Rake_Native() public {
        _setRake(NATIVE, 2_000);
        uint256 id = game.roundCount() + 1;
        bytes32 seed = _findSeed(CREATOR_WINS_1X, E, id);
        bytes32 c = game.computeCommitment(alice, Choice.Play, seed);
        vm.prank(alice);
        game.createRound{value: 2 * NATIVE_STAKE}(NATIVE, NATIVE_STAKE, uint64(block.timestamp + 1 hours), c);
        _nextBlock(E);
        uint256 before = alice.balance;
        game.reveal(id, Choice.Play, seed);
        uint256 rake = NATIVE_STAKE / 5;
        assertEq(alice.balance - before, 3 * NATIVE_STAKE - rake);
        assertEq(game.rakeTotal(NATIVE), rake);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE - NATIVE_STAKE + rake);
        assertEq(address(router).balance, game.availableLiquidity(NATIVE));
    }

    function test_Native_HouseLoses1x() public {
        uint256 id = game.roundCount() + 1;
        bytes32 seed = _findSeed(CREATOR_WINS_1X, E, id);
        bytes32 c = game.computeCommitment(alice, Choice.Play, seed);
        vm.prank(alice);
        vm.expectRevert(NineAndHalfV2Impl.InvalidValue.selector);
        game.createRound{value: NATIVE_STAKE}(NATIVE, NATIVE_STAKE, uint64(block.timestamp + 1 hours), c);
        vm.prank(alice);
        game.createRound{value: 2 * NATIVE_STAKE}(NATIVE, NATIVE_STAKE, uint64(block.timestamp + 1 hours), c);
        _nextBlock(E);
        uint256 before = alice.balance;
        vm.prank(bob);
        game.reveal(id, Choice.Play, seed);
        assertEq(alice.balance, before + 3 * NATIVE_STAKE);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE - NATIVE_STAKE);
        assertEq(address(router).balance, HOUSE_NATIVE - NATIVE_STAKE);
        assertEq(game.pendingWithdrawal(NATIVE, house), 0);
    }

    function test_RevealWindow_MaxTenMinutes() public {
        assertEq(game.MAX_REVEAL_WINDOW(), 10 minutes);
        vm.prank(owner);
        vm.expectRevert(NineAndHalfV2Impl.InvalidRevealWindow.selector);
        game.setRevealWindow(10 minutes + 1);
    }

    // Gas probes for SPEC §7.1 (FOUNDRY_PROFILE=deploy forge test --gas-report).

    function test_Gas_CreateNoSettle() public {
        _create(alice, STAKE);
        _create(bob, STAKE);
    }

    function test_Gas_CreateSettlesTwo() public {
        _create(alice, STAKE);
        _create(bob, STAKE);
        _create(carol, STAKE);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + game.revealWindow() + 1);
        _create(alice, STAKE);
    }

    function test_Gas_RevealWin() public {
        (uint256 id, bytes32 seed) = _rigged(alice, CREATOR_WINS_1X, E);
        _nextBlock(E);
        vm.prank(carol);
        game.reveal(id, Choice.Play, seed);
    }

    // At the cap, the creator's own expired rounds are settled first (house wins), so
    // abandoned rounds cannot lock them out; live rounds still count. Bob's older, still
    // live round stops the global lazy settlement, so only the new path can free a slot.
    function test_MaxPlayerActiveRounds_SettlesOwnExpiredFirst() public {
        vm.startPrank(owner);
        game.setMaxPlayerActiveRounds(2);
        game.setRevealWindow(10 minutes);
        vm.stopPrank();
        _create(bob, STAKE); // live for 10 minutes
        vm.prank(owner);
        game.setRevealWindow(1 minutes);
        (uint256 id2,) = _create(alice, STAKE);
        (uint256 id3,) = _create(alice, STAKE);
        vm.warp(block.timestamp + 2 minutes);
        vm.roll(block.number + 1);

        uint256 houseBefore = game.availableLiquidity(address(token));
        (uint256 id4,) = _create(alice, STAKE);
        // One of alice's expired rounds was settled to make room, house winning it.
        uint256 settledId = game.getRoundStatus(id2).status == RoundStatus.Settled ? id2 : id3;
        assertEq(uint8(game.getRoundStatus(settledId).status), uint8(RoundStatus.Settled));
        (Outcome o,,) = game.getRoundResult(settledId, alice);
        assertEq(uint8(o), uint8(Outcome.Lost));
        assertEq(game.getPlayerActiveRounds(alice).length, 2);
        assertEq(uint8(game.getRoundStatus(1).status), uint8(RoundStatus.Ready), "bob's live round untouched");
        assertEq(uint8(game.getRoundStatus(id4).status), uint8(RoundStatus.Ready));
        // The settled pot (2 * DEPOSIT) came back to the house, id4 took DEPOSIT out.
        assertEq(game.availableLiquidity(address(token)), houseBefore + 2 * DEPOSIT - DEPOSIT);
    }

    // Live rounds still count against the cap.
    function test_MaxPlayerActiveRounds_LiveRoundsStillCapped() public {
        vm.prank(owner);
        game.setMaxPlayerActiveRounds(2);
        _create(alice, STAKE);
        _create(alice, STAKE);
        bytes32 c = game.computeCommitment(alice, Choice.Play, _seed());
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(NineAndHalfV2Impl.TooManyActiveRounds.selector, 2));
        game.createRound(address(token), STAKE, uint64(block.timestamp + 1 hours), c);
    }

    // Lowering the cap below a creator's active count: every expired round of theirs is
    // settled until they are under it.
    function test_MaxPlayerActiveRounds_LoweredCapSettlesSeveral() public {
        for (uint256 i = 0; i < 4; i++) _create(alice, STAKE);
        vm.prank(owner);
        game.setMaxPlayerActiveRounds(2);
        vm.warp(block.timestamp + 11 minutes);
        vm.roll(block.number + 1);
        _create(alice, STAKE);
        assertEq(game.getPlayerActiveRounds(alice).length, 1);
    }

}

// Drives random creates, reveals (by anyone), expiries, house funding and withdrawals,
// block rolls (sometimes past the 256-block hash window) and time warps.
contract NAHV2Handler is Test {
    NineAndHalfV2Impl public game;
    NAHV2Token public token;
    address public owner;
    address[] public actors;
    NAHV2NativeRejecter public rejecter;

    mapping(uint256 => bytes32) public seeds;
    // createBlock hash as seen right after the block passed (0 = expired before that).
    mapping(uint256 => bytes32) public entropyOf;
    mapping(uint256 => uint256) public createBlockOf;
    uint256[] public pendingBlocks;

    mapping(address => uint256) public funded;
    mapping(address => uint256) public withdrawn;

    uint256 nonce;
    uint256 public creates;
    uint256 public failedCreates;
    uint256 public reveals;
    uint256 public playerWins;
    uint256 public houseWins;
    uint256 public timeExpiries;
    uint256 public hashExpiries;

    constructor(NineAndHalfV2Impl game_, NAHV2Token token_, address owner_, address[] memory actors_) {
        game = game_;
        token = token_;
        owner = owner_;
        actors = actors_;
        rejecter = new NAHV2NativeRejecter(game_);
        vm.deal(address(rejecter), 1_000 ether);
        funded[address(token_)] = game_.availableLiquidity(address(token_));
        funded[address(0)] = game_.availableLiquidity(address(0));
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function create(uint256 actorSeed, uint256 amount, bool native) external {
        address token_ = native ? address(0) : address(token);
        uint256 maxStake = game.maxStake(token_);
        amount = bound(amount, 1, maxStake + maxStake / 4 + 1);
        bytes32 seed = keccak256(abi.encode("h", ++nonce));
        bool useRejecter = native && actorSeed % 5 == 0;
        address actor = useRejecter ? address(rejecter) : actors[actorSeed % actors.length];
        bytes32 c = game.computeCommitment(actor, Choice.Play, seed);
        uint256 id = game.roundCount() + 1;
        bool ok;
        if (useRejecter) {
            try rejecter.create(amount, c) returns (uint256 got) {
                ok = got == id;
            } catch {}
        } else {
            vm.prank(actor);
            if (native) {
                try game.createRound{value: 2 * amount}(
                    address(0), amount, uint64(block.timestamp + 1 hours), c
                ) returns (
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
            failedCreates++;
            return;
        }
        creates++;
        seeds[id] = seed;
        createBlockOf[id] = block.number;
        pendingBlocks.push(block.number);
    }

    // Records forge's own hash of every createBlock passed (vm.setBlockhash does not
    // persist across invariant calls). `far` jumps beyond the 256-block window.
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
        vm.prank(actors[senderSeed % actors.length]);
        try game.reveal(id, Choice.Play, seeds[id]) {
            reveals++;
            (Outcome o,,) = game.getRoundResult(id, game.getRoundStatus(id).creator);
            if (o == Outcome.Won) playerWins++;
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
contract NineAndHalfV2InvariantTest is NAHV2Base {
    NAHV2Handler handler;

    function setUp() public override {
        super.setUp();
        address[] memory actors = new address[](3);
        actors[0] = alice;
        actors[1] = bob;
        actors[2] = carol;
        // House rake on the token, none on the native coin (SPEC D21): every invariant holds with both.
        vm.prank(owner);
        game.setRakeBps(address(token), 700);
        handler = new NAHV2Handler(game, token, owner, actors);
        targetContract(address(handler));
    }

    function _pendingTotal(address token_) internal view returns (uint256 total) {
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            total += game.pendingWithdrawal(token_, handler.actors(i));
        }
        total += game.pendingWithdrawal(token_, address(handler.rejecter()));
    }

    // Both sides deposit getRoundDeposit(id).
    function _activeStakes(address token_) internal view returns (uint256 total) {
        uint256[] memory ids = game.getActiveRounds();
        for (uint256 i = 0; i < ids.length; i++) {
            if (game.getRoundStatus(ids[i]).token == token_) total += 2 * game.getRoundDeposit(ids[i]);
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

    // createBlock has no getter; read it from the round's packed slot.
    function _createBlockOf(uint256 id) internal view returns (uint256) {
        bytes32 base = keccak256("game.nine-and-half.storage.v2");
        bytes32 roundSlot = keccak256(abi.encode(id, uint256(base) + 1));
        uint256 packed = uint256(vm.load(address(router), bytes32(uint256(roundSlot) + 3)));
        return uint64(packed >> 160);
    }

    // I7: a creator who did not reveal gets nothing back; nothing is ever refunded.
    // I8: the recorded hands use the house seed from the createBlock hash.
    // I9: every running round holds its house deposit; houseBalance reconciles.
    function invariant_I7_I8_I9_Rounds() public view {
        uint256 n = game.roundCount();
        int256 houseNetToken;
        int256 houseNetNative;
        for (uint256 id = 1; id <= n; id++) {
            (address token_, int256 net) = _checkRound(id);
            if (token_ == NATIVE) houseNetNative += net;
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

    // Returns the round's token and what it changed in houseBalance so far.
    function _checkRound(uint256 id) internal view returns (address, int256 net) {
        INineAndHalfV1.RoundView memory v = game.getRoundStatus(id);
        uint256 deposit = game.getRoundDeposit(id);
        assertEq(deposit, 2 * v.amount);
        assertEq(v.players[1], house);
        assertEq(game.getRoundCommitment(id, house), game.HOUSE_COMMITMENT());
        assertEq(game.rakeBpsOf(id), v.token == NATIVE ? 0 : 700);
        assertEq(_createBlockOf(id), handler.createBlockOf(id));
        (Outcome po, Choice pc, uint256 pp) = game.getRoundResult(id, v.creator);
        (Outcome ho, Choice hc, uint256 hp) = game.getRoundResult(id, house);
        if (v.status == RoundStatus.Ready) {
            assertEq(uint8(po), uint8(Outcome.None));
            return (v.token, -int256(deposit));
        }
        assertEq(uint8(v.status), uint8(RoundStatus.Settled));
        assertTrue(po != Outcome.Refunded && ho != Outcome.Refunded && po != Outcome.Draw);
        if (pc == Choice.None || hc == Choice.None) {
            assertEq(uint8(po), uint8(Outcome.Lost));
            assertEq(pp, 0);
        }
        uint256 rake = _checkRake(id, po, deposit, pp);
        assertEq(pp + rake + hp, 2 * deposit);
        if (pc != Choice.None) _checkHands(id);
        return (v.token, int256(hp + rake) - int256(deposit));
    }

    // Only a creator win is raked (SPEC D21); the rake stays with the house.
    function _checkRake(uint256 id, Outcome po, uint256 deposit, uint256 pp) internal view returns (uint256 rake) {
        rake = game.rakeOf(id);
        if (po != Outcome.Won) assertEq(rake, 0);
        assertEq(rake, HouseRakeLib.cut(game.rakeBpsOf(id), deposit, pp + rake));
    }

    function _checkHands(uint256 id) internal view {
        bytes32 e = handler.entropyOf(_createBlockOf(id));
        if (e == bytes32(0)) return;
        bytes32 houseSeed = keccak256(abi.encode(game.HOUSE_DOMAIN(), e, id));
        (,, uint8 ap, uint8 hp) = game.getRoundHands(id);
        (,, uint8 eap, uint8 ehp) = game.dealHands(handler.seeds(id), houseSeed);
        assertEq(ap, eap);
        assertEq(hp, ehp);
    }

    function afterInvariant() public view {
        console.log("creates", handler.creates());
        console.log("failedCreates", handler.failedCreates());
        console.log("reveals", handler.reveals());
        console.log("playerWins", handler.playerWins());
        console.log("houseWins", handler.houseWins());
        console.log("timeExpiries", handler.timeExpiries());
        console.log("hashExpiries", handler.hashExpiries());
    }
}
