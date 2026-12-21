// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {SicBoV2Impl} from "./SicBoV2Impl.sol";
import {SicBoV2Ext} from "./SicBoV2Ext.sol";
import {SicBoV2Common} from "./SicBoV2Common.sol";
import {SicBoStorageV2Lib} from "./SicBoStorageV2.sol";
import {ISicBoV1Types} from "./ISicBoV1.sol";
import {BetKind, RoundStatus, BetOutcome} from "./SicBoStorage.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

// A batch of one bet.
function oneBet(BetKind kind, uint256 amount) pure returns (ISicBoV1Types.BetSpec[] memory specs) {
    specs = new ISicBoV1Types.BetSpec[](1);
    specs[0] = ISicBoV1Types.BetSpec({kind: kind, number: 0, amount: amount});
}

contract SicBoV2Token is ERC20 {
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

// EIP-2935 stand-in, etched at the history address: the hash of any of the last 8191
// blocks, revert outside. Called with 32 raw bytes, so it lands in the fallback.
contract SicBoV2MockHistory {
    fallback(bytes calldata input) external returns (bytes memory) {
        uint256 n = abi.decode(input, (uint256));
        require(n < block.number && block.number - n <= 8191);
        return abi.encode(keccak256(abi.encode("history", n)));
    }
}

// Tries to re-enter claim from receive() during a native payout.
contract SicBoV2Reenterer {
    SicBoV2Impl game;
    uint256[] ids;
    bool public reentryFailed;

    constructor(SicBoV2Impl game_) {
        game = game_;
    }

    function bet(uint256 roundId, BetKind side, uint256 amount) external returns (uint256 betId) {
        uint256[] memory placed = game.placeBets{value: amount}(roundId, address(0), oneBet(side, amount));
        betId = placed[0];
        ids.push(betId);
    }

    receive() external payable {
        (bool ok,) = address(game).call(abi.encodeCall(SicBoV2Impl.claim, (ids)));
        if (!ok) reentryFailed = true;
    }
}

// Exposes per-round reservations for the I5 invariant (test only; ABI checks use the real impl).
contract SicBoV2Harness is SicBoV2Impl {
    constructor(address extension_) SicBoV2Impl(extension_) {}

    function roundReserved(uint256 id, address token) external view returns (uint256) {
        return SicBoStorageV2Lib.get().rounds[id].totals[token].reserved;
    }

    function openHead() external view returns (uint256) {
        return SicBoStorageV2Lib.get().openHead;
    }
}

// The router's whole ABI (impl + extension, SPEC D20) as one type for the tests; never deployed.
abstract contract SicBoV2Game is SicBoV2Harness, SicBoV2Ext {
    // Both halves check the owner (the extension for HouseRakeV2); only for the compiler.
    function _checkOwner() internal view override(SicBoV2Impl, SicBoV2Ext) {}
}

// Foundry cheatcode missing from the pinned forge-std Vm interface.
interface SicBoV2VmEvmVersion {
    function setEvmVersion(string calldata evm) external;
}

abstract contract SicBoV2Base is Test {
    GameRouterV2 public router;
    SicBoV2Game public game;
    SicBoV2Token public token;

    address public owner = address(0x1);
    address public alice = address(0xA11CE);
    address public bob = address(0xB0B);
    address public carol = address(0xCA201);

    address constant NATIVE = address(0);
    uint256 constant STAKE = 100e6;
    uint256 constant FUNDS = 10_000e6;
    uint256 constant HOUSE = 1_000e6;
    uint256 constant HOUSE_NATIVE = 10 ether;

    address constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    function _deploy() internal {
        SicBoV2Harness impl = new SicBoV2Harness(address(new SicBoV2Ext()));
        router = new GameRouterV2(address(impl), owner);
        game = SicBoV2Game(payable(address(router)));
        game.initialize();

        token = new SicBoV2Token();
        vm.startPrank(owner);
        game.setTokenAllowed(address(token), true);
        game.setTokenAllowed(NATIVE, true);
        vm.stopPrank();

        address[4] memory accounts = [owner, alice, bob, carol];
        for (uint256 i = 0; i < accounts.length; i++) {
            token.mint(accounts[i], FUNDS);
            vm.deal(accounts[i], 100 ether);
            vm.prank(accounts[i]);
            token.approve(address(game), type(uint256).max);
        }

        vm.startPrank(owner);
        game.fundHouse(address(token), HOUSE);
        game.fundHouse{value: HOUSE_NATIVE}(NATIVE, HOUSE_NATIVE);
        vm.stopPrank();
    }
}

contract SicBoV2Test is SicBoV2Base {
    function setUp() public {
        _deploy();
    }

    // ========== helpers ==========

    // An entropy under which `want` wins.
    function _entropyFor(BetKind want) internal view returns (bytes32 e) {
        for (uint256 i = 0;; i++) {
            e = keccak256(abi.encode("entropy", i));
            if (game.wins(want, 0, game.computeDice(0, e))) return e;
        }
    }

    function _diceEq(uint8[3] memory a, uint8[3] memory b) internal pure returns (bool) {
        return a[0] == b[0] && a[1] == b[1] && a[2] == b[2];
    }

    function _next() internal view returns (uint256) {
        return game.roundCount() + 1;
    }

    function _bet(address who, uint256 roundId, BetKind side, uint256 amount) internal returns (uint256 betId) {
        vm.prank(who);
        uint256[] memory ids = game.placeBets(roundId, address(token), oneBet(side, amount));
        if (ids.length != 0) betId = ids[0];
    }

    function _betNative(address who, uint256 roundId, BetKind side, uint256 amount) internal returns (uint256 betId) {
        vm.prank(who);
        uint256[] memory ids = game.placeBets{value: amount}(roundId, NATIVE, oneBet(side, amount));
        if (ids.length != 0) betId = ids[0];
    }

    // Locks (at betDeadline if earlier) and mines the next block with hash(lockBlock) = e.
    function _lock(uint256 id, bytes32 e) internal {
        ISicBoV1Types.RoundView memory r = game.getRound(id);
        if (r.lockBlock == 0) {
            if (block.timestamp < r.betDeadline) vm.warp(r.betDeadline);
            game.lock(id);
            r.lockBlock = uint64(block.number);
        }
        vm.roll(block.number + 1);
        vm.setBlockhash(r.lockBlock, e);
    }

    // Locks if needed and reveals at revealTime (or now if later) with result `want`.
    function _reveal(uint256 id, BetKind want) internal {
        _lock(id, _entropyFor(want));
        uint64 revealTime = game.getRound(id).revealTime;
        if (block.timestamp < revealTime) vm.warp(revealTime);
        game.reveal(id, 0);
    }

    function _claim(uint256 betId) internal returns (uint256) {
        uint256[] memory ids = new uint256[](1);
        ids[0] = betId;
        return game.claim(ids);
    }

    function _assertSolvent(address t) internal view {
        uint256 bal = t == NATIVE ? address(game).balance : token.balanceOf(address(game));
        assertGe(bal, game.reservedLiquidity(t) + game.pendingWithdrawalTotal(t), "insolvent");
        assertEq(game.availableLiquidity(t), bal - game.reservedLiquidity(t) - game.pendingWithdrawalTotal(t));
    }

    // ========== init / operator ==========

    // ========== access lists (SPEC D17) ==========

    function _accessSet(uint8 list, address p, bool listed) internal {
        address[] memory ps = new address[](1);
        ps[0] = p;
        vm.prank(owner);
        game.setAccessList(list, ps, listed);
    }

    function test_Access_DefaultOpenAndOwnerOnly() public {
        (bool d, bool a) = game.accessMode();
        assertFalse(d || a);
        assertTrue(game.canPlay(alice));
        vm.startPrank(alice);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate new bets: a bet placed before its player was shut out still
    // locks, reveals and is claimed by the player; denylist beats allowlist.
    function test_Access_GatesBetsNotExits() public {
        uint256 id = _next();
        uint256 aliceBet = _bet(alice, id, BetKind.Big, STAKE);

        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_ALLOWLIST, carol, true);
        _accessSet(ACCESS_DENYLIST, carol, true);
        vm.prank(owner);
        game.setAccessMode(true, true);

        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, alice));
        _bet(alice, id, BetKind.Big, STAKE);
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, carol));
        _bet(carol, id, BetKind.Big, STAKE);
        _bet(bob, id, BetKind.Big, STAKE);

        _reveal(id, BetKind.Big);
        uint256 before = token.balanceOf(alice);
        vm.prank(alice);
        assertEq(_claim(aliceBet), 1);
        assertGt(token.balanceOf(alice), before);

        // Switches off: everyone may bet again, lists kept.
        vm.prank(owner);
        game.setAccessMode(false, false);
        _bet(carol, _next(), BetKind.Big, STAKE);
        (bool denied,) = game.accessListed(carol);
        assertTrue(denied);
    }

    function test_InitializeDefaults() public {
        assertEq(game.multiplierBps(BetKind.Big, 0), 20_000);
        assertEq(game.multiplierBps(BetKind.AnyTriple, 0), 345_600);
        assertEq(game.multiplierBps(BetKind.Sum, 3), 2_073_600);
        assertEq(game.revealWindow(), 5 minutes);
        assertEq(game.betCutoff(), 15 seconds);
        assertEq(game.roundDuration(), 5 minutes);
        assertEq(game.roundCount(), 0);
        vm.expectRevert(SicBoV2Common.AlreadyInitialized.selector);
        game.initialize();
    }

    function test_OpenRound_Disabled() public {
        vm.prank(owner);
        game.setOperator(alice, true);
        assertTrue(game.isOperator(alice));
        vm.prank(alice);
        vm.expectRevert(SicBoV2Common.OperatorRoundsDisabled.selector);
        game.openRound(keccak256("seed"));
        vm.expectRevert(SicBoV2Common.OperatorRoundsDisabled.selector);
        game.openRound(0);
        assertEq(game.roundCount(), 0);
    }

    // ========== virtual round / opening ==========

    function test_VirtualRound_SlidesAndIsNotStored() public {
        (ISicBoV1Types.RoundView memory r, bool open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 1);
        assertEq(uint8(r.status), uint8(RoundStatus.Open));
        assertEq(r.seedHash, 0);
        assertEq(r.revealTime, block.timestamp + 300);
        assertEq(r.betDeadline, block.timestamp + 285);
        assertEq(r.revealDeadline, block.timestamp + 300 + 5 minutes);
        assertEq(r.betCount, 0);

        vm.warp(block.timestamp + 100);
        (ISicBoV1Types.RoundView memory r2,) = game.getCurrentRound();
        assertEq(r2.id, 1);
        assertEq(r2.revealTime, r.revealTime + 100);

        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        game.getRound(1);
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        game.getRoundBetIds(1);
        // The empty round's limit: 2x pays out 1x of house money.
        assertEq(game.maxBetAmount(1, BetKind.Big, 0, address(token)), HOUSE);
        assertEq(game.maxBetAmount(1, BetKind.Small, 0, NATIVE), HOUSE_NATIVE);
    }

    function test_FirstBet_OpensRound() public {
        uint64 t = uint64(block.timestamp);
        vm.expectEmit(address(game));
        emit ISicBoV1Types.RoundOpened(1, bytes32(0), t + 285, t + 300, t + 300 + 5 minutes);
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        assertEq(betId, 1);
        assertEq(game.roundCount(), 1);
        ISicBoV1Types.RoundView memory r = game.getRound(1);
        assertEq(uint8(r.status), uint8(RoundStatus.Open));
        assertEq(r.betCount, 1);
        assertEq(r.seedHash, 0);
        assertEq(r.betDeadline, t + 285);
        (ISicBoV1Types.RoundView memory cur, bool open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(cur.id, 1);
        assertEq(cur.betCount, 1);
        // Times are fixed now.
        vm.warp(block.timestamp + 10);
        (cur,) = game.getCurrentRound();
        assertEq(cur.betDeadline, t + 285);
    }

    function test_SameBlock_SecondBetJoins() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        _bet(bob, 1, BetKind.Small, STAKE);
        assertEq(game.roundCount(), 1);
        assertEq(game.getRound(1).betCount, 2);
    }

    function test_WrongId_Reverts() public {
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        _bet(alice, 0, BetKind.Big, STAKE);
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        _bet(alice, 2, BetKind.Big, STAKE);

        _bet(alice, 1, BetKind.Big, STAKE);
        // Round 1 takes bets: nextRoundId + 1 does not open another.
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        _bet(bob, 2, BetKind.Big, STAKE);

        vm.warp(game.getRound(1).betDeadline);
        vm.expectRevert(SicBoV2Common.BettingClosed.selector);
        _bet(bob, 1, BetKind.Big, STAKE);
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        _bet(bob, 3, BetKind.Big, STAKE);
        _bet(bob, 2, BetKind.Big, STAKE);
        assertEq(game.roundCount(), 2);
    }

    function test_InvalidBetRevertsWithoutOpening() public {
        vm.expectRevert(SicBoV2Common.InvalidBet.selector);
        _bet(alice, 1, BetKind.None, STAKE);
        vm.expectRevert(abi.encodeWithSelector(SicBoV2Common.TokenNotAllowed.selector, address(0xdead)));
        vm.prank(alice);
        game.placeBets(1, address(0xdead), oneBet(BetKind.Big, STAKE));
        vm.expectRevert(SicBoV2Common.InvalidAmount.selector);
        _bet(alice, 1, BetKind.Big, 0);
        assertEq(game.roundCount(), 0);
    }

    // The previous round need not be revealed: several rounds can wait at once.
    function test_NewRoundWhilePreviousUnrevealed() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).betDeadline);
        _bet(bob, 2, BetKind.Small, STAKE);
        // The bet that opened round 2 locked round 1 on the way.
        assertEq(game.getRound(1).lockBlock, block.number);
        uint256[] memory open = game.getOpenRounds();
        assertEq(open.length, 2);
        assertEq(open[0], 1);
        assertEq(open[1], 2);
    }

    // ========== lock / reveal ==========

    function test_Lock_NoDeadline() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.expectRevert(SicBoV2Common.BettingStillOpen.selector);
        game.lock(1);
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        game.lock(2);
        vm.warp(game.getRound(1).revealDeadline + 30 days);
        vm.expectEmit(address(game));
        emit ISicBoV1Types.RoundLocked(1, block.number);
        game.lock(1);
        vm.expectRevert(SicBoV2Common.AlreadyLocked.selector);
        game.lock(1);
        // revealDeadline long gone: still revealed normally.
        vm.roll(block.number + 1);
        game.reveal(1, 0);
        assertTrue(game.getRound(1).entropy != 0);
    }

    function test_Reveal_Rules() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        vm.expectRevert(SicBoV2Common.NotLocked.selector);
        game.reveal(1, 0);
        game.lock(1);
        // Same block as the lock: its hash does not exist yet, not a forfeit.
        vm.expectRevert(SicBoV2Common.EntropyUnavailable.selector);
        game.reveal(1, 0);
        vm.expectRevert(SicBoV2Common.RoundNotExpired.selector);
        game.expireRound(1);
        vm.roll(block.number + 1);
        game.reveal(1, 0);
        vm.expectRevert(SicBoV2Common.RoundNotOpen.selector);
        game.reveal(1, 0);
        vm.expectRevert(SicBoV2Common.RoundNotOpen.selector);
        game.lock(1);
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        game.reveal(2, 0);
    }

    function test_Reveal_TooEarly() public {
        vm.prank(owner);
        game.setBetCutoff(20);
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).betDeadline);
        game.lock(1);
        vm.roll(block.number + 1);
        vm.expectRevert(SicBoV2Common.RevealTooEarly.selector);
        game.reveal(1, 0);
    }

    // The seed argument is ignored; the dice are computeDice(0, hash of lockBlock).
    function test_Reveal_SeedIgnored() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        bytes32 e = _entropyFor(BetKind.Small);
        _lock(1, e);
        vm.warp(game.getRound(1).revealTime);
        vm.expectEmit(address(game));
        uint8[3] memory dice = game.computeDice(0, e);
        emit ISicBoV1Types.RoundRevealed(1, bytes32(0), e, dice);
        game.reveal(1, keccak256("anything"));
        ISicBoV1Types.RoundView memory r = game.getRound(1);
        assertEq(uint8(r.status), uint8(RoundStatus.Revealed));
        assertEq(r.seed, 0);
        assertEq(r.entropy, e);
        assertTrue(_diceEq(r.dice, dice));
        assertTrue(game.wins(BetKind.Small, 0, dice));
    }

    function test_Win_PaysDouble() public {
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        _reveal(1, BetKind.Big);
        assertEq(game.reservedLiquidity(address(token)), 2 * STAKE);
        ISicBoV1Types.BetView memory b = game.getBet(betId);
        assertEq(uint8(b.outcome), uint8(BetOutcome.Won));
        assertTrue(b.claimable);
        assertEq(b.claimAmount, 2 * STAKE);
        uint256 before = token.balanceOf(alice);
        vm.prank(carol); // anyone may claim; the player is paid
        assertEq(_claim(betId), 1);
        assertEq(token.balanceOf(alice) - before, 2 * STAKE);
        assertEq(game.reservedLiquidity(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE - STAKE);
        assertEq(_claim(betId), 0);
        _assertSolvent(address(token));
    }

    function test_Lose_HouseKeepsStake() public {
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        _reveal(1, BetKind.Small);
        assertEq(game.reservedLiquidity(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE + STAKE);
        assertEq(uint8(game.getBet(betId).outcome), uint8(BetOutcome.Lost));
        assertEq(_claim(betId), 0);
    }

    // ========== house rake (SPEC D21) ==========

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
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

    // 5% of the net win: 2x becomes 1.95x, written into the bet and its reservation.
    function test_Rake_WinPaysNet() public {
        _setRake(address(token), 500);
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        uint256 net = STAKE + STAKE * 95 / 100;
        assertEq(game.getBet(betId).payout, net);
        assertEq(game.rakeOf(betId), STAKE * 5 / 100);
        assertEq(game.reservedLiquidity(address(token)), net);
        _reveal(1, BetKind.Big);
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(address(game));
        emit HouseRakeLib.RakeTaken(betId, alice, address(token), STAKE * 5 / 100);
        _claim(betId);
        assertEq(token.balanceOf(alice) - before, net);
        assertEq(game.rakeTotal(address(token)), STAKE * 5 / 100);
        // The rake stayed with the house: it lost STAKE * 0.95 instead of STAKE.
        assertEq(game.availableLiquidity(address(token)), HOUSE - STAKE * 95 / 100);
        _assertSolvent(address(token));
    }

    // Each bet of a batch is raked at its own type's multiplier; the hedged worst case uses
    // the raked payouts.
    function test_Rake_BatchPerType() public {
        _setRake(address(token), 1_000);
        ISicBoV1Types.BetSpec[] memory specs = new ISicBoV1Types.BetSpec[](2);
        specs[0] = ISicBoV1Types.BetSpec({kind: BetKind.Big, number: 0, amount: STAKE});
        specs[1] = ISicBoV1Types.BetSpec({kind: BetKind.Small, number: 0, amount: STAKE / 2});
        vm.prank(alice);
        uint256[] memory ids = game.placeBets(1, address(token), specs);
        assertEq(game.rakeOf(ids[0]), STAKE / 10);
        assertEq(game.rakeOf(ids[1]), STAKE / 20);
        // Big and Small never win together: the worst case is Big's raked payout.
        assertEq(game.reservedLiquidity(address(token)), STAKE + STAKE * 9 / 10);
        _reveal(1, BetKind.Big);
        assertEq(game.claim(ids), 1);
        assertEq(game.rakeTotal(address(token)), STAKE / 10);
        _assertSolvent(address(token));
    }

    function test_Rake_LoserNotCounted() public {
        _setRake(address(token), 500);
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        _reveal(1, BetKind.Small);
        assertEq(_claim(betId), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE + STAKE);
    }

    // The rate is locked into each bet: changing it later changes neither payout nor rake.
    function test_Rake_LockedAtBetTime() public {
        uint256 before0 = _bet(alice, 1, BetKind.Big, STAKE);
        _setRake(address(token), 1_000);
        uint256 raked = _bet(bob, 1, BetKind.Big, STAKE);
        _setRake(address(token), 0);
        assertEq(game.getBet(before0).payout, 2 * STAKE);
        assertEq(game.rakeOf(before0), 0);
        assertEq(game.getBet(raked).payout, STAKE + STAKE * 9 / 10);
        assertEq(game.rakeOf(raked), STAKE / 10);
        _reveal(1, BetKind.Big);
        uint256 a = token.balanceOf(alice);
        uint256 b = token.balanceOf(bob);
        _claim(before0);
        _claim(raked);
        assertEq(token.balanceOf(alice) - a, 2 * STAKE);
        assertEq(token.balanceOf(bob) - b, STAKE + STAKE * 9 / 10);
        assertEq(game.rakeTotal(address(token)), STAKE / 10);
    }

    // maxBetAmount uses the raked multiplier and stays exact: that bet fits, one unit more does not.
    function test_Rake_MaxBetAmountExact() public {
        _setRake(address(token), 1_234);
        _bet(bob, 1, BetKind.Big, STAKE);
        uint256 m = HouseRakeLib.netMultiplier(game.multiplierBps(BetKind.AnyTriple, 0), 1_234);
        uint256 maxAmt = game.maxBetAmount(1, BetKind.AnyTriple, 0, address(token));
        assertGt(maxAmt, (HOUSE + STAKE) * 10_000 / (game.multiplierBps(BetKind.AnyTriple, 0) - 10_000));
        assertEq(maxAmt, ((HOUSE + STAKE + 1) * 10_000 - 1) / (m - 10_000));
        vm.prank(alice);
        vm.expectRevert();
        game.placeBets(1, address(token), oneBet(BetKind.AnyTriple, maxAmt + 1));
        _bet(alice, 1, BetKind.AnyTriple, maxAmt);
        _assertSolvent(address(token));
    }

    function test_Native_WinAndLose() public {
        uint256 win = _betNative(alice, 1, BetKind.Big, 1 ether);
        uint256 lose = _betNative(bob, 1, BetKind.Small, 1 ether);
        _reveal(1, BetKind.Big);
        uint256 aliceBefore = alice.balance;
        uint256[] memory ids = new uint256[](2);
        ids[0] = win;
        ids[1] = lose;
        assertEq(game.claim(ids), 1);
        assertEq(alice.balance - aliceBefore, 2 ether);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE);
        _assertSolvent(NATIVE);
    }

    // ========== forfeit (hash no longer readable) ==========

    function _assertForfeited(uint256 id, uint256[] memory betIds) internal {
        ISicBoV1Types.RoundView memory r = game.getRound(id);
        assertEq(uint8(r.status), uint8(RoundStatus.Revealed));
        assertEq(r.entropy, 0);
        assertTrue(_diceEq(r.dice, [uint8(0), 0, 0]));
        assertEq(r.owedBets, 0);
        for (uint256 i = 0; i < betIds.length; i++) {
            ISicBoV1Types.BetView memory b = game.getBet(betIds[i]);
            assertEq(uint8(b.outcome), uint8(BetOutcome.Lost));
            assertFalse(b.claimable);
            assertEq(b.claimAmount, 0);
        }
        assertEq(game.claim(betIds), 0);
        ISicBoV1Types.RoundView[] memory recent = game.getRecentResults(1);
        assertEq(recent[0].id, id);
        assertEq(recent[0].entropy, 0);
    }

    // The forfeited round's dice are 0, which would classify as a triple of total 0 (its
    // sum code is AnyTriple's): every bet type, AnyTriple included, must still lose.
    function test_Forfeit_EveryKindLoses() public {
        ISicBoV1Types.BetSpec[] memory specs = new ISicBoV1Types.BetSpec[](10);
        for (uint8 k = 1; k <= 8; k++) {
            specs[k - 1] = ISicBoV1Types.BetSpec({kind: BetKind(k), number: 0, amount: 1e6});
        }
        specs[8] = ISicBoV1Types.BetSpec({kind: BetKind.Sum, number: 3, amount: 1e6});
        specs[9] = ISicBoV1Types.BetSpec({kind: BetKind.Sum, number: 18, amount: 1e6});
        vm.prank(alice);
        uint256[] memory ids = game.placeBets(1, address(token), specs);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 257);
        game.reveal(1, 0);
        assertEq(game.reservedLiquidity(address(token)), 0);
        _assertForfeited(1, ids);
    }

    // V1 answers 0 for a round not taking bets; V2 also answers for the virtual one.
    function test_MaxBetAmount_VirtualOnly() public {
        assertEq(game.maxBetAmount(1, BetKind.Big, 0, address(token)), HOUSE);
        assertEq(game.maxBetAmount(2, BetKind.Big, 0, address(token)), 0);
        _bet(alice, 1, BetKind.Big, STAKE);
        assertEq(game.maxBetAmount(2, BetKind.Big, 0, address(token)), 0);
        vm.warp(game.getRound(1).betDeadline);
        assertEq(game.maxBetAmount(1, BetKind.Big, 0, address(token)), 0);
        assertEq(game.maxBetAmount(2, BetKind.Big, 0, address(token)), HOUSE - STAKE);
    }

    function test_PlaceBets_EmptyBatch() public {
        vm.prank(alice);
        vm.expectRevert(SicBoV2Common.NoBets.selector);
        game.placeBets(1, address(token), new ISicBoV1Types.BetSpec[](0));
        assertEq(game.roundCount(), 0);
    }

    // No EIP-2935: blockhash() alone, 256 blocks.
    function test_Forfeit_NoHistory() public {
        uint256[] memory ids = new uint256[](2);
        ids[0] = _bet(alice, 1, BetKind.Big, STAKE);
        ids[1] = _bet(bob, 1, BetKind.Small, 2 * STAKE);
        assertEq(game.reservedLiquidity(address(token)), 4 * STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 257);
        vm.expectEmit(address(game));
        emit SicBoV2Common.RoundForfeited(1);
        game.reveal(1, 0);
        assertEq(game.reservedLiquidity(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE + 3 * STAKE);
        _assertForfeited(1, ids);
        _assertSolvent(address(token));
    }

    function test_NoHistory_256BlocksStillReveals() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        uint256 lockBlock = block.number;
        vm.roll(block.number + 256);
        assertTrue(blockhash(lockBlock) != 0);
        game.reveal(1, 0);
        assertEq(game.getRound(1).entropy, blockhash(lockBlock));
    }

    // With EIP-2935 (BSC, ETH, ...): 8191 blocks.
    function test_History_8191Reveals() public {
        vm.etch(HISTORY, type(SicBoV2MockHistory).runtimeCode);
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        uint256 lockBlock = block.number;
        vm.roll(lockBlock + 8191);
        assertEq(blockhash(lockBlock), 0);
        game.reveal(1, 0);
        bytes32 e = keccak256(abi.encode("history", lockBlock));
        assertEq(game.getRound(1).entropy, e);
        assertTrue(_diceEq(game.getRound(1).dice, game.computeDice(0, e)));
    }

    function test_History_8192Forfeits() public {
        vm.etch(HISTORY, type(SicBoV2MockHistory).runtimeCode);
        uint256[] memory ids = new uint256[](1);
        ids[0] = _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 8192);
        vm.expectEmit(address(game));
        emit SicBoV2Common.RoundForfeited(1);
        game.reveal(1, 0);
        _assertForfeited(1, ids);
    }

    // The real EIP-2935 runtime (as deployed on a live chain), under prague for PUSH0.
    function test_History_RealContract() public {
        SicBoV2VmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(
            HISTORY,
            hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500"
        );
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        uint256 lockBlock = block.number;
        vm.roll(lockBlock + 5000);
        bytes32 e = keccak256("old block");
        // Stored after the roll: rolling under prague writes forge's own hashes there.
        vm.store(HISTORY, bytes32(lockBlock % 8191), e);
        game.reveal(1, 0);
        assertEq(game.getRound(1).entropy, e);
    }

    // ========== lazy advance ==========

    // claim locks the round, then (a block later) reveals it and pays.
    function test_Claim_AdvancesRound() public {
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        vm.expectEmit(address(game));
        emit ISicBoV1Types.RoundLocked(1, block.number);
        assertEq(_claim(betId), 0);
        uint256 lockBlock = game.getRound(1).lockBlock;
        assertEq(lockBlock, block.number);
        // Same block: nothing more to do yet.
        assertEq(_claim(betId), 0);
        vm.roll(block.number + 1);
        vm.setBlockhash(lockBlock, _entropyFor(BetKind.Big));
        uint256 before = token.balanceOf(alice);
        assertEq(_claim(betId), 1);
        assertEq(token.balanceOf(alice) - before, 2 * STAKE);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
    }

    function test_Claim_ForfeitsExpiredRound() public {
        uint256[] memory ids = new uint256[](1);
        ids[0] = _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 300);
        assertEq(game.claim(ids), 0);
        _assertForfeited(1, ids);
    }

    // Nobody bothers to reveal a round everyone lost: the next bet does.
    function test_PlaceBet_AdvancesAllLoseRound() public {
        uint256 lost = _bet(alice, 1, BetKind.Big, STAKE);
        _lock(1, _entropyFor(BetKind.Small));
        vm.warp(game.getRound(1).revealTime);
        vm.expectEmit(address(game));
        bytes32 e = _entropyFor(BetKind.Small);
        emit ISicBoV1Types.RoundRevealed(1, bytes32(0), e, game.computeDice(0, e));
        _bet(bob, 2, BetKind.Big, STAKE);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        assertEq(uint8(game.getBet(lost).outcome), uint8(BetOutcome.Lost));
        assertEq(game.openHead(), 2);
    }

    // With a 1s betting window and the reveal 60s later, rounds pile up; placeBet advances
    // at most ADVANCE_PER_BET of them and never skips one that is still waiting.
    function test_PlaceBet_AdvanceLimitAndStop() public {
        vm.startPrank(owner);
        game.setRoundDuration(61);
        game.setBetCutoff(60);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        _bet(alice, 1, BetKind.Big, STAKE);

        vm.warp(t0 + 1);
        vm.roll(block.number + 1);
        _bet(alice, 2, BetKind.Big, STAKE); // locks round 1
        assertTrue(game.getRound(1).lockBlock != 0);

        vm.warp(t0 + 2);
        vm.roll(block.number + 1);
        _bet(alice, 3, BetKind.Big, STAKE);
        // Round 1 waits for its revealTime, so round 2 (closed) is not locked either.
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Open));
        assertEq(game.getRound(2).lockBlock, 0);
        game.lock(2);

        vm.warp(t0 + 3);
        vm.roll(block.number + 1);
        game.lock(3);

        vm.warp(t0 + 100);
        vm.roll(block.number + 1);
        _bet(alice, 4, BetKind.Big, STAKE);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        assertEq(uint8(game.getRound(2).status), uint8(RoundStatus.Revealed));
        assertEq(uint8(game.getRound(3).status), uint8(RoundStatus.Open));
        assertEq(game.openHead(), 3);
        uint256[] memory due = game.getExpiredRounds();
        assertEq(due.length, 1);
        assertEq(due[0], 3);
    }

    // A newer round revealed first: the head skips it once the older one is done.
    function test_OutOfOrderReveal() public {
        vm.startPrank(owner);
        game.setRoundDuration(61);
        game.setBetCutoff(60);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(t0 + 1);
        _bet(alice, 2, BetKind.Big, STAKE); // locks 1
        vm.warp(t0 + 2);
        game.lock(2);
        vm.roll(block.number + 1);
        vm.warp(t0 + 62);
        game.reveal(2, 0);
        uint256[] memory open = game.getOpenRounds();
        assertEq(open.length, 1);
        assertEq(open[0], 1);
        assertEq(game.openHead(), 1);
        vm.warp(t0 + 70);
        _bet(bob, 3, BetKind.Small, STAKE); // reveals 1, skips 2, stops at 3
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        assertEq(game.openHead(), 3);
        assertEq(game.getRecentResults(5).length, 2);
    }

    // ========== expireRound(s) = advance ==========

    function test_Expire_IsAdvance() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.expectRevert(SicBoV2Common.RoundNotExpired.selector);
        game.expireRound(1);
        vm.expectRevert(SicBoV2Common.RoundNotFound.selector);
        game.expireRound(9);
        assertEq(game.getExpiredRounds().length, 0);

        vm.warp(game.getRound(1).revealTime);
        assertEq(game.getExpiredRounds().length, 1);
        game.expireRound(1); // lock
        assertTrue(game.getRound(1).lockBlock != 0);
        assertEq(game.getExpiredRounds().length, 0);

        uint256[] memory ids = new uint256[](3);
        ids[0] = 1;
        ids[1] = 1;
        ids[2] = 7; // unknown: skipped
        assertEq(game.expireRounds(ids), 0); // same block: nothing to do
        vm.roll(block.number + 1);
        assertEq(game.expireRounds(ids), 1); // revealed once, then skipped
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        vm.expectRevert(SicBoV2Common.RoundNotExpired.selector);
        game.expireRound(1);
    }

    // ========== house liquidity (D7) ==========

    function test_D7_NoLiquidity_NoRound() public {
        vm.prank(owner);
        game.withdrawHouse(address(token), HOUSE, owner);
        assertEq(game.maxBetAmount(1, BetKind.Big, 0, address(token)), 0);
        vm.expectRevert(abi.encodeWithSelector(SicBoV2Common.InsufficientLiquidity.selector, 0, STAKE));
        _bet(alice, 1, BetKind.Big, STAKE);
        assertEq(game.roundCount(), 0);
        (ISicBoV1Types.RoundView memory r,) = game.getCurrentRound();
        assertEq(r.id, 1);

        // Another token still opens the round.
        _betNative(alice, 1, BetKind.Big, 1 ether);
        assertEq(game.roundCount(), 1);
        // Once open, a bet on the lighter side needs no house money.
        vm.expectRevert(abi.encodeWithSelector(SicBoV2Common.InsufficientLiquidity.selector, 0, STAKE));
        _bet(bob, 1, BetKind.Big, STAKE);
    }

    // The bet that opens a round first advances the old ones, so a released reservation
    // can back it in the same transaction.
    function test_D7_AdvanceReleasesThenOpens() public {
        _bet(alice, 1, BetKind.Big, HOUSE); // takes all the house money
        assertEq(game.availableLiquidity(address(token)), 0);
        _lock(1, _entropyFor(BetKind.Small));
        vm.warp(game.getRound(1).revealTime);
        assertEq(game.maxBetAmount(2, BetKind.Big, 0, address(token)), 0); // the view does not advance
        _bet(bob, 2, BetKind.Big, STAKE);
        assertEq(game.roundCount(), 2);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        _assertSolvent(address(token));
    }

    function test_D7_ForfeitReleasesThenOpens() public {
        _bet(alice, 1, BetKind.Big, HOUSE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 257);
        _bet(bob, 2, BetKind.Big, STAKE);
        assertEq(game.getRound(1).entropy, 0);
        assertEq(game.availableLiquidity(address(token)), 2 * HOUSE - STAKE);
    }

    function test_Liquidity_HedgedBetsReserveWorstCaseOnly() public {
        _bet(alice, 1, BetKind.Big, 500e6);
        _bet(bob, 1, BetKind.Small, 500e6);
        assertEq(game.reservedLiquidity(address(token)), 1_000e6);
        assertEq(game.availableLiquidity(address(token)), HOUSE);
        assertEq(game.maxBetAmount(1, BetKind.Big, 0, address(token)), HOUSE);
    }

    function test_WithdrawHouse_OnlyFreeLiquidity() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        uint256 available = game.availableLiquidity(address(token));
        assertEq(available, HOUSE - STAKE);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(SicBoV2Common.InsufficientLiquidity.selector, available, available + 1));
        game.withdrawHouse(address(token), available + 1, owner);
        vm.prank(alice);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        game.withdrawHouse(address(token), 1, alice);
    }

    // ========== payouts ==========

    function test_BlockedWinner_PayoutParked() public {
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        _reveal(1, BetKind.Big);
        token.setBlocked(alice, true);
        _claim(betId);
        assertEq(game.pendingWithdrawal(address(token), alice), 2 * STAKE);
        assertEq(game.reservedLiquidity(address(token)), 0);
        _assertSolvent(address(token));
        token.setBlocked(alice, false);
        vm.prank(alice);
        game.withdraw(address(token));
        assertEq(game.pendingWithdrawalTotal(address(token)), 0);
    }

    function test_Reentrancy_Blocked() public {
        SicBoV2Reenterer re = new SicBoV2Reenterer(game);
        vm.deal(address(re), 1 ether);
        uint256 betId = re.bet(1, BetKind.Big, 1 ether);
        _reveal(1, BetKind.Big);
        _claim(betId);
        assertTrue(re.reentryFailed());
        assertEq(address(re).balance, 2 ether);
        _assertSolvent(NATIVE);
    }

    // ========== pause / views ==========

    function test_Pause_BlocksBetsNotRounds() public {
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        vm.prank(owner);
        game.pause();
        // A round taking bets is still reported (as in V1)...
        (ISicBoV1Types.RoundView memory r, bool open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 1);
        vm.expectRevert(SicBoV2Common.GamePaused.selector);
        _bet(bob, 1, BetKind.Big, STAKE);
        // ...but no virtual round once it closes.
        vm.warp(game.getRound(1).betDeadline);
        (r, open) = game.getCurrentRound();
        assertFalse(open);
        assertEq(r.id, 1);
        vm.expectRevert(SicBoV2Common.GamePaused.selector);
        _bet(bob, 2, BetKind.Big, STAKE);
        // lock, reveal and claim still run.
        _reveal(1, BetKind.Big);
        assertEq(_claim(betId), 1);
        vm.prank(owner);
        game.unpause();
        (r, open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 2);
    }

    function test_GetCurrentRound_VirtualAfterClose() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        vm.warp(game.getRound(1).betDeadline);
        (ISicBoV1Types.RoundView memory r, bool open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 2);
        assertEq(r.revealTime, block.timestamp + 300);
    }

    function test_PlayerBets() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        _bet(alice, 1, BetKind.Small, STAKE);
        assertEq(game.playerBetCount(alice), 2);
        uint256[] memory ids = game.getPlayerBetIds(alice, 0, 10);
        assertEq(ids[0], 2);
        assertEq(ids[1], 1);
        ISicBoV1Types.BetView[] memory bets = game.getPlayerBets(alice, 1, 1);
        assertEq(bets[0].id, 1);
        assertEq(uint8(bets[0].outcome), uint8(BetOutcome.Pending));
    }

    function test_AdminOnlyOwner() public {
        vm.startPrank(alice);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        game.setOperator(alice, true);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        game.setRoundDuration(60);
        vm.expectRevert(SicBoV2Common.NotOwner.selector);
        game.pause();
        vm.stopPrank();
    }

    // ========== gas (run with --isolate for per-transaction numbers) ==========

    // Logged rather than snapshotted, so running the tests writes no files. Gas of the
    // call as its own transaction (21000 base included), before and net of refunds.
    function _logGas(string memory name) internal view {
        console.log(name, vm.lastCallGas().gasTotalUsed, uint256(int256(vm.lastCallGas().gasRefunded)));
    }

    function test_Gas_Lifecycle() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        _logGas("sicbo.placeBet_open");
        _bet(bob, 1, BetKind.Small, STAKE);
        _logGas("sicbo.placeBet_join");
        vm.warp(game.getRound(1).betDeadline);
        game.lock(1);
        _logGas("sicbo.lock");
        vm.roll(block.number + 1);
        vm.setBlockhash(block.number - 1, _entropyFor(BetKind.Big));
        vm.warp(game.getRound(1).revealTime);
        game.reveal(1, 0);
        _logGas("sicbo.reveal");
        _claim(1);
        _logGas("sicbo.claim_1bet");
    }

    function test_Gas_Forfeit() public {
        _bet(alice, 1, BetKind.Big, STAKE);
        _betNative(bob, 1, BetKind.Small, 1 ether);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 300);
        game.reveal(1, 0);
        _logGas("sicbo.reveal_forfeit");
    }

    // Worst case for a bet: it reveals two old rounds (two tokens each) and opens a new one.
    function test_Gas_PlaceBetAdvancesTwoAndOpens() public {
        vm.startPrank(owner);
        game.setRoundDuration(61);
        game.setBetCutoff(60);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        _bet(alice, 1, BetKind.Big, STAKE);
        _betNative(bob, 1, BetKind.Small, 1 ether);
        vm.warp(t0 + 1);
        vm.roll(block.number + 1);
        _bet(alice, 2, BetKind.Big, STAKE);
        _betNative(bob, 2, BetKind.Small, 1 ether);
        vm.warp(t0 + 2);
        game.lock(2);
        vm.warp(t0 + 100);
        vm.roll(block.number + 1);
        _bet(carol, 3, BetKind.Big, STAKE);
        _logGas("sicbo.placeBet_advance2_open");
        assertEq(uint8(game.getRound(2).status), uint8(RoundStatus.Revealed));
    }

    function test_Gas_ClaimAfterForcingReveal() public {
        uint256 betId = _bet(alice, 1, BetKind.Big, STAKE);
        _bet(bob, 1, BetKind.Small, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 1);
        vm.setBlockhash(block.number - 1, _entropyFor(BetKind.Big));
        _claim(betId);
        _logGas("sicbo.claim_1bet_with_reveal");
    }
}

// ========== invariants ==========

contract SicBoV2Handler is Test {
    SicBoV2Game game;
    SicBoV2Token token;
    address[3] actors;
    address constant NATIVE = address(0);

    uint256 public ts;
    uint256 public bn;

    // Ghosts
    mapping(uint256 => bool) public lockSeen;
    mapping(uint256 => bool) public finalSeen;
    mapping(uint256 => bytes32) public finalEntropy;
    mapping(uint256 => bytes32) public finalResult;
    bool public lockBeforeDeadline;
    bool public badEntropy;
    bool public finalChanged;
    uint256 public reveals;
    uint256 public forfeits;
    uint256 public wins;
    uint256 public outOfOrder;
    uint256 public nativeBets;
    uint256 public liquidityReverts;

    constructor(SicBoV2Game game_, SicBoV2Token token_, address[3] memory actors_) {
        game = game_;
        token = token_;
        actors = actors_;
        ts = block.timestamp;
        bn = block.number;
    }

    modifier step() {
        vm.warp(ts);
        vm.roll(bn);
        _;
        _observe();
    }

    function bet(uint256 actorSeed, uint8 kindSeed, bool native, uint256 amount, uint8 idMode) external step {
        address who = actors[actorSeed % 3];
        (ISicBoV1Types.RoundView memory cur,) = game.getCurrentRound();
        uint256 id = idMode % 8 == 0 ? cur.id + 1 : cur.id; // sometimes a wrong id
        address t = native ? NATIVE : address(token);
        amount = native ? _bound(amount, 0.01 ether, 1 ether) : _bound(amount, 1e6, 300e6);
        ISicBoV1Types.BetSpec[] memory specs = new ISicBoV1Types.BetSpec[](kindSeed % 2 + 1);
        for (uint256 i = 0; i < specs.length; i++) {
            BetKind kind = BetKind((kindSeed >> (4 * i)) % 9 + 1);
            uint8 number = kind == BetKind.Sum ? uint8(3 + (uint256(kindSeed) + idMode + i) % 16) : 0;
            specs[i] = ISicBoV1Types.BetSpec({kind: kind, number: number, amount: amount / (i + 1)});
        }
        uint256 total = specs.length == 1 ? amount : amount + amount / 2;
        vm.prank(who);
        try game.placeBets{value: native ? total : 0}(id, t, specs) {
            if (native) nativeBets++;
        } catch (bytes memory err) {
            if (bytes4(err) == SicBoV2Common.InsufficientLiquidity.selector) liquidityReverts++;
        }
    }

    function lock(uint256 idSeed) external step {
        uint256 n = game.roundCount();
        if (n == 0) return;
        try game.lock(idSeed % n + 1) {} catch {}
    }

    // Mostly an open round, any of them, so newer rounds get revealed before older ones.
    function reveal(uint256 idSeed) external step {
        uint256 n = game.roundCount();
        if (n == 0) return;
        uint256[] memory open = game.getOpenRounds();
        uint256 id = open.length != 0 && idSeed % 4 != 0 ? open[(idSeed >> 8) % open.length] : idSeed % n + 1;
        try game.reveal(id, bytes32(idSeed)) {
            if (open.length > 0 && open[0] != id) outOfOrder++;
        } catch {}
    }

    function claim(uint256 seed) external step {
        uint256 n = game.betCount();
        if (n == 0) return;
        uint256[] memory ids = new uint256[](3);
        for (uint256 i = 0; i < 3; i++) {
            ids[i] = uint256(keccak256(abi.encode(seed, i))) % (n + 1); // 0 = unknown id
        }
        wins += game.claim(ids);
    }

    function expire(uint256 idSeed) external step {
        uint256 n = game.roundCount();
        uint256[] memory ids = new uint256[](2);
        ids[0] = n == 0 ? 0 : idSeed % n + 1;
        ids[1] = n == 0 ? 0 : (idSeed >> 8) % n + 1;
        game.expireRounds(ids);
    }

    function warp(uint256 secs) external step {
        ts += _bound(secs, 1, 25);
        bn += 1;
    }

    function roll(uint256 blocks) external step {
        bn += _bound(blocks, 1, 3);
    }

    // Past the 256-block window: the next reveal of a locked round forfeits it.
    // (One call in four, so most rounds still get revealed normally.)
    function rollFar(uint256 blocks) external step {
        if (blocks % 4 != 0) return;
        bn += _bound(blocks >> 2, 257, 400);
        ts += 60;
    }

    // Runs after every action, in the action's block: a round locked or finalised by it
    // is seen in the same block.
    function _observe() internal {
        vm.warp(ts);
        vm.roll(bn);
        uint256 n = game.roundCount();
        for (uint256 id = 1; id <= n; id++) {
            ISicBoV1Types.RoundView memory r = game.getRound(id);
            if (r.lockBlock != 0 && !lockSeen[id]) {
                lockSeen[id] = true;
                // I3: locked in this block, at or after betDeadline.
                if (r.lockBlock != block.number || block.timestamp < r.betDeadline) lockBeforeDeadline = true;
            }
            if (r.status == RoundStatus.Revealed) {
                if (!finalSeen[id]) {
                    finalSeen[id] = true;
                    finalEntropy[id] = r.entropy;
                    finalResult[id] = keccak256(abi.encode(r.dice));
                    // The entropy is the lock block's hash (no history here); 0 only once it is gone.
                    if (r.entropy != blockhash(r.lockBlock)) badEntropy = true;
                    if (r.entropy == 0) forfeits++;
                    else reveals++;
                    if (
                        r.entropy != 0
                            && keccak256(abi.encode(r.dice)) != keccak256(abi.encode(game.computeDice(0, r.entropy)))
                    ) {
                        badEntropy = true;
                    }
                } else if (r.entropy != finalEntropy[id] || keccak256(abi.encode(r.dice)) != finalResult[id]) {
                    finalChanged = true;
                }
            } else if (finalSeen[id]) {
                finalChanged = true;
            }
        }
    }
}

contract SicBoV2InvariantTest is SicBoV2Base {
    SicBoV2Handler handler;

    function setUp() public {
        _deploy();
        // Betting closes 10s in, the reveal comes 30s later: rounds overlap, so the runs
        // see several waiting at once and reveals out of order.
        vm.startPrank(owner);
        game.setRoundDuration(40);
        game.setBetCutoff(30);
        game.fundHouse(address(token), 4 * HOUSE);
        // House rake on the token, none on the native coin (SPEC D21): every invariant holds with both.
        game.setRakeBps(address(token), 700);
        vm.stopPrank();
        handler = new SicBoV2Handler(game, token, [alice, bob, carol]);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 200
    function invariant_DrawGame() public view {
        address[2] memory tokens = [address(token), NATIVE];
        uint256 n = game.roundCount();
        uint256 bets = game.betCount();

        // I3 / I4 and entropy provenance, from the handler's per-step observations.
        assertFalse(handler.lockBeforeDeadline(), "I3: lock before betDeadline");
        assertFalse(handler.badEntropy(), "entropy is not the lock block hash");
        assertFalse(handler.finalChanged(), "I4: final round changed");

        for (uint256 id = 1; id <= n; id++) {
            ISicBoV1Types.RoundView memory r = game.getRound(id);
            // I5a: no empty round; I2: never Cancelled.
            assertGt(r.betCount, 0, "I5a: empty round");
            assertTrue(r.status == RoundStatus.Open || r.status == RoundStatus.Revealed, "I2: bad status");
            // I3 / I4: final rounds were locked first.
            if (r.status == RoundStatus.Revealed) assertGt(r.lockBlock, 0);
            if (r.status == RoundStatus.Open) assertEq(r.entropy, 0);
        }

        for (uint256 k = 0; k < 2; k++) {
            address t = tokens[k];
            uint256 bal = t == NATIVE ? address(game).balance : token.balanceOf(address(game));
            // I1
            assertGe(bal, game.reservedLiquidity(t) + game.pendingWithdrawalTotal(t), "I1: insolvent");

            // I5: a final round holds exactly its unclaimed winners' payouts; reservations add up.
            uint256 sumReserved;
            for (uint256 id = 1; id <= n; id++) {
                uint256 held = game.roundReserved(id, t);
                sumReserved += held;
                if (game.getRound(id).status != RoundStatus.Revealed) continue;
                uint256 owed;
                uint256[] memory ids = game.getRoundBetIds(id);
                for (uint256 i = 0; i < ids.length; i++) {
                    ISicBoV1Types.BetView memory b = game.getBet(ids[i]);
                    if (b.token == t && b.claimable) owed += b.payout;
                }
                assertEq(held, owed, "I5: reservation leak");
            }
            assertEq(sumReserved, game.reservedLiquidity(t), "reserved != sum of rounds");
        }

        // I2: only Won / Lost / Pending.
        for (uint256 b = 1; b <= bets; b++) {
            ISicBoV1Types.BetView memory v = game.getBet(b);
            assertTrue(v.outcome != BetOutcome.Refunded, "I2: refund");
            if (v.outcome == BetOutcome.Pending) {
                assertEq(uint8(game.getRound(v.roundId).status), uint8(RoundStatus.Open));
            }
        }
    }

    // Not an invariant: shows the runs reach the paths the invariants are about.
    function afterInvariant() external view {
        console.log("rounds", game.roundCount());
        console.log("reveals", handler.reveals());
        console.log("forfeits", handler.forfeits());
        console.log("wins claimed", handler.wins());
        console.log("out-of-order reveals", handler.outOfOrder());
        console.log("native bets", handler.nativeBets());
        console.log("liquidity reverts", handler.liquidityReverts());
    }
}
