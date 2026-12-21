// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {NiuniuV2Impl} from "./NiuniuV2Impl.sol";
import {NnStatus, NnOutcome} from "./NiuniuStorageV2.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

contract NNToken is ERC20 {
    mapping(address => bool) public blocked;

    constructor() ERC20("Mock", "MOCK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address account, bool b) external {
        blocked[account] = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blocked[to], "blocked");
        super._update(from, to, value);
    }
}

interface NNVmEvmVersion {
    function setEvmVersion(string calldata evm) external;
}

contract NiuniuV2Test is Test {
    GameRouterV2 router;
    NiuniuV2Impl game;
    NNToken token;

    address owner = address(0x1);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    address constant NATIVE = address(0);
    uint256 constant STAKE = 10e6;
    uint256 constant DEPOSIT = 50e6;
    uint256 constant FUNDS = 10_000e6;
    uint256 constant HOUSE_FUNDS = 1_000e6;

    address constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes constant HISTORY_CODE =
        hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500";

    bytes32 constant CARD_DOMAIN = keccak256("game.niuniu.v2.card");

    // Card faces (card % 13) and suits (card / 13), the prototype's numbering.
    uint8 constant TWO = 0;
    uint8 constant FIVE = 3;
    uint8 constant SEVEN = 5;
    uint8 constant EIGHT = 6;
    uint8 constant NINE = 7;
    uint8 constant TEN = 8;
    uint8 constant J = 9;
    uint8 constant Q = 10;
    uint8 constant K = 11;
    uint8 constant A = 12;
    uint8 constant DIAMOND = 0;
    uint8 constant CLUB = 1;
    uint8 constant HEART = 2;
    uint8 constant SPADE = 3;

    function setUp() public {
        vm.roll(100);
        vm.warp(1_000_000);
        NiuniuV2Impl impl = new NiuniuV2Impl();
        router = new GameRouterV2(address(impl), owner);
        game = NiuniuV2Impl(address(router));
        game.initialize();
        token = new NNToken();
        vm.startPrank(owner);
        game.setMinStake(address(token), 1);
        game.setTokenAllowed(address(token), true);
        game.setMinStake(NATIVE, 1);
        game.setTokenAllowed(NATIVE, true);
        vm.stopPrank();
        address[3] memory ps = [alice, bob, owner];
        for (uint256 i = 0; i < ps.length; i++) {
            token.mint(ps[i], FUNDS);
            vm.prank(ps[i]);
            token.approve(address(router), type(uint256).max);
            vm.deal(ps[i], 100 ether);
        }
        vm.prank(owner);
        game.fundHouse(address(token), HOUSE_FUNDS);
    }

    // ---------- reference rules: a line-by-line port of the prototype ----------

    struct RefHand {
        bool bull;
        uint256 points;
        uint256 mult; // the page's multiplier: 0 without a bull
        uint8 high;
    }

    function _card(uint8 face, uint8 suit) internal pure returns (uint8) {
        return suit * 13 + face;
    }

    function _refValue(uint8 c) internal pure returns (uint256) {
        uint256 f = c % 13;
        return f < 8 ? f + 2 : f < 12 ? 10 : 1;
    }

    // The page's q(): rank (A = 1 .. K = 13), then suit.
    function _refCmp(uint8 x, uint8 y) internal pure returns (int256) {
        uint256 fx = x % 13;
        uint256 fy = y % 13;
        int256 rx = int256(fx == 12 ? 1 : fx + 2);
        int256 ry = int256(fy == 12 ? 1 : fy + 2);
        if (rx != ry) return rx - ry;
        return int256(uint256(x / 13)) - int256(uint256(y / 13));
    }

    // The page's ie().
    function _refHand(uint8[5] memory h) internal pure returns (RefHand memory r) {
        uint256 sum;
        r.high = h[0];
        for (uint256 i = 0; i < 5; i++) {
            sum += _refValue(h[i]);
            if (_refCmp(h[i], r.high) > 0) r.high = h[i];
        }
        for (uint256 a = 0; a < 5; a++) {
            for (uint256 b = a + 1; b < 5; b++) {
                for (uint256 c = b + 1; c < 5; c++) {
                    if ((_refValue(h[a]) + _refValue(h[b]) + _refValue(h[c])) % 10 == 0) r.bull = true;
                }
            }
        }
        if (r.bull) {
            r.points = sum % 10;
            r.mult = r.points == 0 ? 5 : r.points >= 7 ? r.points - 5 : 1;
        }
    }

    // The page's ue(): > 0 when the player wins.
    function _refCompare(RefHand memory p, RefHand memory b) internal pure returns (int256) {
        if (p.bull != b.bull) return p.bull ? int256(1) : -1;
        if (p.bull && p.points != b.points) {
            if (p.points == 0) return 1;
            if (b.points == 0) return -1;
            return int256(p.points) - int256(b.points);
        }
        return _refCmp(p.high, b.high);
    }

    function _refDeal(bytes32 h, uint256 id) internal pure returns (uint8[5] memory p, uint8[5] memory b) {
        uint256 used;
        for (uint256 n = 0; n < 10; n++) {
            uint256 j = uint256(keccak256(abi.encode(CARD_DOMAIN, h, id, n))) % (52 - n);
            uint8 c;
            for (c = 0; c < 52; c++) {
                if (used & (uint256(1) << c) != 0) continue;
                if (j == 0) break;
                j--;
            }
            used |= uint256(1) << c;
            if (n < 5) p[n] = c;
            else b[n - 5] = c;
        }
    }

    // The page's Z() on top of the deposit.
    function _refPayout(bytes32 h, uint256 id, uint256 amount) internal pure returns (NnOutcome o, uint256 pay) {
        (uint8[5] memory p, uint8[5] memory b) = _refDeal(h, id);
        RefHand memory hp = _refHand(p);
        RefHand memory hb = _refHand(b);
        int256 cmp = _refCompare(hp, hb);
        assertTrue(cmp != 0);
        if (cmp > 0) return (NnOutcome.Win, 5 * amount + amount * (hp.mult > 1 ? hp.mult : 1));
        return (NnOutcome.Lose, 5 * amount - amount * (hb.mult > 1 ? hb.mult : 1));
    }

    // ---------- helpers ----------

    function _create(address p) internal returns (uint256 id) {
        vm.prank(p);
        id = game.createRound(address(token), STAKE);
    }

    // Mines the next block, giving the deal's block hash h.
    function _mine(uint256 id, bytes32 h) internal {
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 1);
        vm.setBlockhash(pb, h);
    }

    // A deal hash for round id whose result is want (Win / Lose), with the winner's
    // multiplier at least minMult.
    function _entropy(uint256 id, NnOutcome want, uint256 minMult) internal pure returns (bytes32 h) {
        for (uint256 i = 0; i < 100_000; i++) {
            h = keccak256(abi.encode("deal", want, minMult, i));
            (NnOutcome o, uint256 pay) = _refPayout(h, id, 1);
            uint256 mult = o == NnOutcome.Win ? pay - 5 : 5 - pay;
            if (o == want && mult >= minMult) return h;
        }
        revert("no entropy");
    }

    function _ledger() internal view {
        uint256 locked;
        uint256 n = game.roundCount();
        for (uint256 id = 1; id <= n; id++) {
            NiuniuV2Impl.RoundView memory v = game.getRound(id);
            if (v.status == NnStatus.Active) locked += 2 * v.deposit;
        }
        uint256 parked = game.pendingWithdrawal(address(token), alice) + game.pendingWithdrawal(address(token), bob);
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)) + locked + parked, "ledger");
    }

    // ---------- hand rules ----------

    function _eval(uint8[5] memory cards) internal view returns (NiuniuV2Impl.Hand memory) {
        return game.evaluateHand(cards);
    }

    function test_Hand_BullBull() public view {
        NiuniuV2Impl.Hand memory hd = _eval(
            [_card(K, SPADE), _card(Q, HEART), _card(J, CLUB), _card(FIVE, DIAMOND), _card(FIVE, CLUB)]
        );
        assertTrue(hd.bull);
        assertEq(hd.points, 0);
        assertEq(hd.multiplier, 5);
        assertEq(hd.highCard, _card(K, SPADE));
        assertEq(hd.bullMask, 0x07);
    }

    // A counts 1 and is the lowest card.
    function test_Hand_AceIsOneAndLowest() public view {
        NiuniuV2Impl.Hand memory hd =
            _eval([_card(A, SPADE), _card(NINE, DIAMOND), _card(K, HEART), _card(EIGHT, CLUB), _card(NINE, CLUB)]);
        assertTrue(hd.bull);
        assertEq(hd.points, 7);
        assertEq(hd.multiplier, 2);
        assertEq(hd.highCard, _card(K, HEART));
        assertEq(hd.bullMask, 0x07); // A + 9 + K
    }

    function test_Hand_NoBull_HighCardBySuit() public view {
        NiuniuV2Impl.Hand memory hd = _eval(
            [_card(TWO, DIAMOND), _card(TWO + 1, DIAMOND), _card(TWO + 2, DIAMOND), _card(SEVEN, CLUB), _card(SEVEN, SPADE)]
        );
        assertFalse(hd.bull);
        assertEq(hd.points, 0);
        assertEq(hd.multiplier, 1);
        assertEq(hd.highCard, _card(SEVEN, SPADE));
        assertEq(hd.bullMask, 0);
    }

    function test_Hand_Multipliers() public view {
        // 10 + J + K make the bull; the last two give the points.
        uint8[5] memory cards = [_card(TEN, SPADE), _card(J, HEART), _card(K, CLUB), 0, 0];
        uint8[10] memory want = [5, 1, 1, 1, 1, 1, 1, 2, 3, 4];
        for (uint8 pts = 0; pts < 10; pts++) {
            // Two cards summing to pts (mod 10): A (1) + something, or 5 + 5 for 0.
            if (pts == 0) {
                (cards[3], cards[4]) = (_card(FIVE, DIAMOND), _card(FIVE, CLUB));
            } else if (pts == 1) {
                (cards[3], cards[4]) = (_card(A, DIAMOND), _card(Q, DIAMOND));
            } else if (pts == 2) {
                (cards[3], cards[4]) = (_card(A, DIAMOND), _card(A, CLUB));
            } else {
                (cards[3], cards[4]) = (_card(A, DIAMOND), _card(pts - 3, DIAMOND)); // face pts-1
            }
            NiuniuV2Impl.Hand memory hd = _eval(cards);
            assertTrue(hd.bull);
            assertEq(hd.points, pts);
            assertEq(hd.multiplier, want[pts]);
        }
    }

    // The contract agrees with the page's evaluator on random deals.
    function testFuzz_HandsMatchPage(bytes32 h, uint256 id) public view {
        (uint8[5] memory p, uint8[5] memory b) = game.dealHands(h, id);
        (uint8[5] memory rp, uint8[5] memory rb) = _refDeal(h, id);
        assertEq(keccak256(abi.encode(p, b)), keccak256(abi.encode(rp, rb)));
        uint256 used;
        for (uint256 i = 0; i < 5; i++) {
            used |= (uint256(1) << p[i]) | (uint256(1) << b[i]);
            assertLt(p[i], 52);
            assertLt(b[i], 52);
        }
        uint256 cnt;
        for (; used != 0; used &= used - 1) {
            cnt++;
        }
        assertEq(cnt, 10, "repeated card");
        NiuniuV2Impl.Hand memory hd = _eval(p);
        RefHand memory r = _refHand(p);
        assertEq(hd.bull, r.bull);
        assertEq(hd.points, r.points);
        assertEq(hd.multiplier, r.mult > 1 ? r.mult : 1);
        assertEq(hd.highCard, r.high);
    }

    // ---------- rounds ----------

    // ---------- access lists (SPEC D17) ----------

    function _accessSet(uint8 list, address p, bool listed) internal {
        address[] memory ps = new address[](1);
        ps[0] = p;
        vm.prank(owner);
        game.setAccessList(list, ps, listed);
    }

    function _expectShutOut(address who) internal {
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, who));
        vm.prank(who);
        game.createRound(address(token), STAKE);
    }

    function test_Access_DefaultOpenAndOwnerOnly() public {
        (bool d, bool a) = game.accessMode();
        assertFalse(d || a);
        assertTrue(game.canPlay(alice));
        vm.startPrank(alice);
        vm.expectRevert(NiuniuV2Impl.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(NiuniuV2Impl.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate createRound: a round opened before its player was shut out still
    // plays out and pays the player; denylist beats allowlist.
    function test_Access_GatesCreateNotExits() public {
        uint256 id = _create(alice);
        _mine(id, _entropy(id, NnOutcome.Win, 5));

        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_DENYLIST, bob, true);
        vm.prank(owner);
        game.setAccessMode(true, true);
        _expectShutOut(alice);
        _expectShutOut(bob);

        uint256 before = token.balanceOf(alice);
        vm.prank(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before + DEPOSIT + 5 * STAKE);

        _accessSet(ACCESS_DENYLIST, bob, false);
        _create(bob);
    }

    function test_Version() public view {
        (bytes32 g, uint16 ma, uint16 mi, uint16 pa) = game.version();
        assertEq(g, keccak256("game.niuniu"));
        assertEq(abi.encode(ma, mi, pa), abi.encode(uint16(1), uint16(3), uint16(0)));
    }

    function test_Create_LocksDepositsAndWaitsForBlock() public {
        uint256 before = token.balanceOf(alice);
        uint256 id = _create(alice);
        assertEq(token.balanceOf(alice), before - DEPOSIT);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - DEPOSIT);
        assertEq(game.activeRoundOf(alice), id);
        NiuniuV2Impl.RoundView memory v = game.getRound(id);
        assertEq(v.amount, STAKE);
        assertEq(v.deposit, DEPOSIT);
        NiuniuV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(NiuniuV2Impl.Phase.Drawing));
        assertEq(t.playerCards.length, 0);
        vm.expectRevert(NiuniuV2Impl.NothingToSettle.selector);
        game.settle(id);
        _ledger();
    }

    function test_Win_PaysPlayerMultiplier() public {
        uint256 id = _create(alice);
        bytes32 h = _entropy(id, NnOutcome.Win, 5);
        _mine(id, h);
        NiuniuV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(NiuniuV2Impl.Phase.Settleable));
        assertEq(uint8(t.outcome), uint8(NnOutcome.Win));
        assertEq(t.payout, DEPOSIT + 5 * STAKE);
        assertEq(t.player.multiplier, 5);
        uint256 before = token.balanceOf(alice);
        vm.prank(bob); // anyone
        game.settle(id);
        assertEq(token.balanceOf(alice), before + DEPOSIT + 5 * STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - 5 * STAKE);
        assertEq(game.activeRoundOf(alice), 0);
        NiuniuV2Impl.RoundView memory v = game.getRound(id);
        (uint8[5] memory p, uint8[5] memory b) = _refDeal(h, id);
        assertTrue(v.dealt);
        assertEq(keccak256(abi.encode(v.playerCards, v.bankerCards)), keccak256(abi.encode(p, b)));
        t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(NiuniuV2Impl.Phase.Settled));
        assertEq(t.playerCards[4], p[4]);
        _ledger();
    }

    // Losing costs the banker's multiplier, not just the base bet.
    function test_Lose_CostsBankerMultiplier() public {
        uint256 id = _create(alice);
        _mine(id, _entropy(id, NnOutcome.Lose, 4));
        NiuniuV2Impl.TableView memory t = game.getTable(id);
        uint256 m = t.banker.multiplier;
        assertGe(m, 4);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before + DEPOSIT - m * STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + m * STAKE);
        _ledger();
    }

    function testFuzz_SettleMatchesPage(bytes32 h) public {
        // A zero hash is what blockhash returns once the block is unreadable, so the round is
        // forfeited (test_ExpiredHash_*); real block hashes are never zero.
        vm.assume(h != bytes32(0));
        uint256 id = _create(alice);
        _mine(id, h);
        (NnOutcome o, uint256 pay) = _refPayout(h, id, STAKE);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        NiuniuV2Impl.RoundView memory v = game.getRound(id);
        assertEq(uint8(v.outcome), uint8(o));
        assertEq(v.payout, pay);
        assertEq(token.balanceOf(alice), before + pay);
        _ledger();
    }

    function test_OneRoundAtATime_NextCreateSettlesPrevious() public {
        uint256 id = _create(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(NiuniuV2Impl.RoundInProgress.selector, id));
        game.createRound(address(token), STAKE);
        bytes32 h = _entropy(id, NnOutcome.Win, 1);
        _mine(id, h);
        (, uint256 pay) = _refPayout(h, id, STAKE);
        uint256 before = token.balanceOf(alice);
        uint256 id2 = _create(alice); // the page's 5-round series: one createRound per round
        assertEq(uint8(game.getRound(id).status), uint8(NnStatus.Settled));
        assertEq(game.activeRoundOf(alice), id2);
        assertEq(token.balanceOf(alice), before + pay - DEPOSIT);
        _ledger();
    }

    function test_ExpiredHash_ForfeitsDeposit_NoHistory() public {
        uint256 id = _create(alice);
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 257);
        NiuniuV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(NiuniuV2Impl.Phase.Expired));
        assertEq(uint8(t.outcome), uint8(NnOutcome.Forfeit));
        assertEq(t.payout, 0);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        NiuniuV2Impl.RoundView memory v = game.getRound(id);
        assertEq(uint8(v.outcome), uint8(NnOutcome.Forfeit));
        assertFalse(v.dealt);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + DEPOSIT);
        assertEq(game.getTable(id).playerCards.length, 0);
        _ledger();
    }

    function test_ExpiredHash_HistoryExtendsWindow() public {
        NNVmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        uint256 id = _create(alice);
        bytes32 h = _entropy(id, NnOutcome.Win, 1);
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 5000);
        vm.store(HISTORY, bytes32(uint256(pb) % 8191), h);
        assertEq(uint8(game.getTable(id).phase), uint8(NiuniuV2Impl.Phase.Settleable));
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(NnOutcome.Win));
    }

    // Worst case for createRound: the caller's own round plus SETTLE_PER_CREATE others.
    function test_CreateSettlesOwnAndTwoOthers() public {
        address carol = address(0xCA201);
        token.mint(carol, FUNDS);
        vm.prank(carol);
        token.approve(address(router), type(uint256).max);
        uint256 a = _create(bob);
        uint256 b = _create(carol);
        uint256 c = _create(alice);
        vm.roll(block.number + 1);
        vm.setBlockhash(block.number - 1, keccak256("three"));
        uint256 g = gasleft();
        _create(alice);
        emit log_named_uint("createRound settling 3", g - gasleft());
        assertEq(uint8(game.getRound(a).status), uint8(NnStatus.Settled));
        assertEq(uint8(game.getRound(b).status), uint8(NnStatus.Settled));
        assertEq(uint8(game.getRound(c).status), uint8(NnStatus.Settled));
        uint256 parked = game.pendingWithdrawal(address(token), carol);
        assertEq(parked, 0);
        _ledger();
    }

    function test_LazySettlesOthers() public {
        uint256 a = _create(alice);
        _mine(a, _entropy(a, NnOutcome.Lose, 1));
        _create(bob);
        assertEq(uint8(game.getRound(a).status), uint8(NnStatus.Settled));
        assertEq(game.settleCursor(), 2);
        _ledger();
    }

    function test_SettleRounds_SkipsUnsettleable() public {
        uint256 a = _create(alice);
        _mine(a, keccak256("a"));
        uint256 b = _create(bob); // settles a lazily, b is in this block
        assertEq(uint8(game.getRound(a).status), uint8(NnStatus.Settled));
        uint256[] memory ids = new uint256[](2);
        ids[0] = a;
        ids[1] = b;
        assertEq(game.getSettleableRounds(1, 10).length, 0);
        assertEq(game.settleRounds(ids), 0);
        vm.roll(block.number + 1);
        vm.setBlockhash(block.number - 1, keccak256("b"));
        assertEq(game.getSettleableRounds(1, 10).length, 1);
        assertEq(game.settleRounds(ids), 1);
        assertEq(uint8(game.getRound(b).status), uint8(NnStatus.Settled));
        _ledger();
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)));
    }

    function test_Liquidity() public {
        assertEq(game.maxStake(address(token)), HOUSE_FUNDS / 5);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(NiuniuV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS, HOUSE_FUNDS + 5));
        game.createRound(address(token), HOUSE_FUNDS / 5 + 1);
        vm.prank(owner);
        game.setMaxStake(address(token), 5e6);
        assertEq(game.maxStake(address(token)), 5e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(NiuniuV2Impl.StakeAboveMaximum.selector, 5e6));
        game.createRound(address(token), STAKE);
    }

    function test_WithdrawHouse_CannotTouchLocked() public {
        _create(alice);
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(NiuniuV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS - DEPOSIT, HOUSE_FUNDS)
        );
        game.withdrawHouse(address(token), HOUSE_FUNDS, owner);
    }

    function test_Pause_BlocksCreateOnly() public {
        uint256 id = _create(alice);
        vm.prank(owner);
        game.pause();
        vm.prank(bob);
        vm.expectRevert(NiuniuV2Impl.GamePaused.selector);
        game.createRound(address(token), STAKE);
        _mine(id, keccak256("x"));
        game.settle(id);
    }

    function test_BlockedPlayer_PayoutParked() public {
        uint256 id = _create(alice);
        bytes32 h = _entropy(id, NnOutcome.Win, 1);
        _mine(id, h);
        (, uint256 pay) = _refPayout(h, id, STAKE);
        token.setBlocked(alice, true);
        game.settle(id);
        assertEq(game.pendingWithdrawal(address(token), alice), pay);
        _ledger();
        token.setBlocked(alice, false);
        vm.prank(alice);
        game.withdraw(address(token));
        assertEq(token.balanceOf(alice), FUNDS - DEPOSIT + pay);
    }

    function test_NativeRound() public {
        vm.prank(owner);
        game.fundHouse{value: 10 ether}(NATIVE, 10 ether);
        vm.prank(alice);
        vm.expectRevert(NiuniuV2Impl.InvalidValue.selector);
        game.createRound{value: 1 ether}(NATIVE, 1 ether);
        vm.prank(alice);
        uint256 id = game.createRound{value: 5 ether}(NATIVE, 1 ether);
        bytes32 h = _entropy(id, NnOutcome.Win, 1);
        _mine(id, h);
        (, uint256 pay) = _refPayout(h, id, 1 ether);
        uint256 before = alice.balance;
        game.settle(id);
        assertEq(alice.balance, before + pay);
    }

    function test_Admin_OnlyOwnerAndBounds() public {
        vm.expectRevert(NiuniuV2Impl.NotOwner.selector);
        game.setMaxStake(address(token), 1);
        vm.startPrank(owner);
        game.setMinStake(address(token), 10);
        vm.expectRevert(NiuniuV2Impl.InvalidMaxStake.selector);
        game.setMaxStake(address(token), 5);
        game.setMaxStake(address(token), 20);
        vm.expectRevert(NiuniuV2Impl.InvalidMinStake.selector);
        game.setMinStake(address(token), 21);
        vm.stopPrank();
        vm.expectRevert(NiuniuV2Impl.AlreadyInitialized.selector);
        game.initialize();
    }

    // Several players and rounds: payouts follow the page, the books balance, and at the
    // end everything settles back into the house balance.
    function testFuzz_ManyRoundsLedger(uint256 salt) public {
        for (uint256 i = 0; i < 6; i++) {
            address pl = i % 2 == 0 ? alice : bob;
            uint256 id = _create(pl);
            _mine(id, keccak256(abi.encode(salt, i)));
            _ledger();
        }
        uint256[] memory open = game.getSettleableRounds(1, 100);
        game.settleRounds(open);
        for (uint256 id = 1; id <= game.roundCount(); id++) {
            assertEq(uint8(game.getRound(id).status), uint8(NnStatus.Settled));
        }
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)));
        assertEq(token.balanceOf(alice) + token.balanceOf(bob) + game.availableLiquidity(address(token)), 2 * FUNDS + HOUSE_FUNDS);
    }

    // ---------- house rake (SPEC D21) ----------

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(NiuniuV2Impl.NotOwner.selector);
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

    // Bull-bull pays 5 base bets on top of the deposit: only those are raked, not the deposit.
    function test_Rake_HighMultiplierWinRakedAboveDeposit() public {
        _setRake(address(token), 1_000);
        uint256 id = _create(alice);
        assertEq(game.rakeBpsOf(id), 1_000);
        _mine(id, _entropy(id, NnOutcome.Win, 5));
        _ledger();
        uint256 rake = 5 * STAKE * 1_000 / 10_000;
        uint256 net = DEPOSIT + 5 * STAKE - rake;
        assertEq(game.getTable(id).payout, net, "preview");
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(address(game));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        vm.expectEmit(address(game));
        emit NiuniuV2Impl.RoundSettled(id, alice, NnOutcome.Win, net);
        game.settle(id);
        assertEq(token.balanceOf(alice) - before, net);
        assertEq(game.getRound(id).payout, net);
        assertEq(game.getTable(id).payout, net);
        assertEq(game.rakeOf(id), rake);
        assertEq(game.rakeTotal(address(token)), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - 5 * STAKE + rake);
        _ledger();
    }

    // A loss to a 1x banker still returns 4 base bets, more than the base bet but less than
    // the deposit: not a win, not raked.
    function test_Rake_LossNotRaked() public {
        _setRake(address(token), 2_000);
        uint256 id = _create(alice);
        bytes32 h;
        for (uint256 i = 0;; i++) {
            h = keccak256(abi.encode("lose1", i));
            (NnOutcome o, uint256 pay) = _refPayout(h, id, 1);
            if (o == NnOutcome.Lose && pay == 4) break;
        }
        _mine(id, h);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice) - before, DEPOSIT - STAKE);
        assertEq(game.rakeOf(id), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        _ledger();
    }

    function test_Rake_LockedAtRoundOpen() public {
        _setRake(address(token), 700);
        uint256 a = _create(alice);
        _setRake(address(token), 0);
        _mine(a, _entropy(a, NnOutcome.Win, 1));
        uint256 gross = game.getTable(a).player.multiplier * STAKE;
        uint256 before = token.balanceOf(alice);
        game.settle(a);
        assertEq(game.rakeBpsOf(a), 700);
        assertEq(token.balanceOf(alice) - before, DEPOSIT + gross - gross * 7 / 100);

        uint256 b = _create(bob);
        _setRake(address(token), 2_000);
        _mine(b, _entropy(b, NnOutcome.Win, 1));
        uint256 gross2 = game.getTable(b).player.multiplier * STAKE;
        before = token.balanceOf(bob);
        game.settle(b);
        assertEq(game.rakeBpsOf(b), 0);
        assertEq(game.rakeOf(b), 0);
        assertEq(token.balanceOf(bob) - before, DEPOSIT + gross2);
        assertEq(game.rakeTotal(address(token)), gross * 7 / 100);
        _ledger();
    }

    function testFuzz_Rake_SettleMatchesPage(bytes32 h, uint16 bps) public {
        vm.assume(h != bytes32(0));
        bps = uint16(bound(bps, 0, 2_000));
        _setRake(address(token), bps);
        uint256 id = _create(alice);
        _mine(id, h);
        (, uint256 pay) = _refPayout(h, id, STAKE);
        uint256 rake = pay > DEPOSIT ? (pay - DEPOSIT) * bps / 10_000 : 0;
        assertEq(game.getTable(id).payout, pay - rake, "preview");
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice) - before, pay - rake);
        assertEq(game.rakeOf(id), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + DEPOSIT - (pay - rake));
        _ledger();
    }
}
