// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {ZhaJinHuaV2Impl} from "./ZhaJinHuaV2Impl.sol";
import {ZjhStatus, ZjhOutcome} from "./ZhaJinHuaStorageV2.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

contract ZJHToken is ERC20 {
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

interface ZJHVmEvmVersion {
    function setEvmVersion(string calldata evm) external;
}

contract ZhaJinHuaV2Test is Test {
    GameRouterV2 router;
    ZhaJinHuaV2Impl game;
    ZJHToken token;

    address owner = address(0x1);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    address constant NATIVE = address(0);
    uint256 constant STAKE = 10e6;
    uint256 constant FUNDS = 10_000e6;
    uint256 constant HOUSE_FUNDS = 1_000e6;
    // What a win pays at the default multiplier (1.9466x).
    uint256 constant WIN = STAKE * 19_466 / 10_000;

    address constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes constant HISTORY_CODE =
        hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500";

    bytes32 constant CARD_DOMAIN = keccak256("game.zha-jin-hua.v2.card");

    // sha256 of the 22,100 hand keys (uint16 big-endian, hands a < b < c in lexicographic
    // order) produced by the prototype's own evaluator (threeCard e(), keys packed as
    // category << 12 | kickers): see SPEC §4D.
    bytes32 constant PAGE_KEYS_SHA256 = 0x0f9a4a4ba24537dc2a6c38f8f42a22634987c56dc42bb0872e4301be182694d0;

    // Card ranks (card % 13) and suits (card / 13), the prototype's numbering.
    uint8 constant A = 0;
    uint8 constant TWO = 1;
    uint8 constant THREE = 2;
    uint8 constant FOUR = 3;
    uint8 constant FIVE = 4;
    uint8 constant NINE = 8;
    uint8 constant J = 10;
    uint8 constant Q = 11;
    uint8 constant K = 12;
    uint8 constant DIAMOND = 0;
    uint8 constant CLUB = 1;
    uint8 constant HEART = 2;
    uint8 constant SPADE = 3;

    function setUp() public {
        vm.roll(100);
        vm.warp(1_000_000);
        ZhaJinHuaV2Impl impl = new ZhaJinHuaV2Impl();
        router = new GameRouterV2(address(impl), owner);
        game = ZhaJinHuaV2Impl(address(router));
        game.initialize();
        token = new ZJHToken();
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
        uint256 category;
        uint256[] kickers;
    }

    function _card(uint8 rank, uint8 suit) internal pure returns (uint8) {
        return suit * 13 + rank;
    }

    // The page's e().
    function _refHand(uint8[3] memory h) internal pure returns (RefHand memory r) {
        uint256[3] memory t;
        for (uint256 i = 0; i < 3; i++) {
            uint256 rank = h[i] % 13 + 1;
            t[i] = rank == 1 ? 14 : rank;
        }
        // sort descending
        for (uint256 i = 0; i < 3; i++) {
            for (uint256 j = i + 1; j < 3; j++) {
                if (t[j] > t[i]) (t[i], t[j]) = (t[j], t[i]);
            }
        }
        bool flush = h[0] / 13 == h[1] / 13 && h[0] / 13 == h[2] / 13;
        uint256 n = (t[0] == 14 && t[1] == 3 && t[2] == 2) ? 3 : (t[0] - t[1] == 1 && t[1] - t[2] == 1 ? t[0] : 0);
        bool o = t[0] == t[2];
        uint256 s = t[0] == t[1] ? t[0] : (t[1] == t[2] ? t[1] : 0);
        r.category = o ? 5 : (flush && n != 0) ? 4 : flush ? 3 : n != 0 ? 2 : s != 0 ? 1 : 0;
        if (o) {
            r.kickers = new uint256[](1);
            r.kickers[0] = t[0];
        } else if (n != 0) {
            r.kickers = new uint256[](1);
            r.kickers[0] = n;
        } else if (s != 0) {
            r.kickers = new uint256[](2);
            r.kickers[0] = s;
            for (uint256 i = 0; i < 3; i++) {
                if (t[i] != s) r.kickers[1] = t[i];
            }
        } else {
            r.kickers = new uint256[](3);
            (r.kickers[0], r.kickers[1], r.kickers[2]) = (t[0], t[1], t[2]);
        }
    }

    // The page's g(): > 0 when the player wins, 0 on equal hands.
    function _refCompare(uint8[3] memory p, uint8[3] memory c) internal pure returns (int256) {
        RefHand memory a = _refHand(p);
        RefHand memory b = _refHand(c);
        if (a.category != b.category) return a.category > b.category ? int256(1) : -1;
        for (uint256 i = 0; i < a.kickers.length; i++) {
            if (a.kickers[i] != b.kickers[i]) return a.kickers[i] > b.kickers[i] ? int256(1) : -1;
        }
        return 0;
    }

    function _refDeal(bytes32 h, uint256 id) internal pure returns (uint8[3] memory p, uint8[3] memory c) {
        uint256 used;
        for (uint256 n = 0; n < 6; n++) {
            uint256 j = uint256(keccak256(abi.encode(CARD_DOMAIN, h, id, n))) % (52 - n);
            uint8 card;
            for (card = 0; card < 52; card++) {
                if (used & (uint256(1) << card) != 0) continue;
                if (j == 0) break;
                j--;
            }
            used |= uint256(1) << card;
            if (n < 3) p[n] = card;
            else c[n - 3] = card;
        }
    }

    function _refOutcome(bytes32 h, uint256 id) internal pure returns (ZjhOutcome) {
        (uint8[3] memory p, uint8[3] memory c) = _refDeal(h, id);
        int256 cmp = _refCompare(p, c);
        return cmp > 0 ? ZjhOutcome.Win : cmp == 0 ? ZjhOutcome.Tie : ZjhOutcome.Lose;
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

    // A deal hash for round id whose result is want (Win / Lose; ties are rare, see
    // test_Tie_GoesToComputer).
    function _entropy(uint256 id, ZjhOutcome want) internal pure returns (bytes32 h) {
        for (uint256 i = 0; i < 10_000; i++) {
            h = keccak256(abi.encode("deal", want, i));
            if (_refOutcome(h, id) == want) return h;
        }
        revert("no entropy");
    }

    function _ledger() internal view {
        uint256 locked;
        uint256 n = game.roundCount();
        for (uint256 id = 1; id <= n; id++) {
            ZhaJinHuaV2Impl.RoundView memory v = game.getRound(id);
            if (v.status == ZjhStatus.Active) locked += v.winPayout;
        }
        uint256 parked = game.pendingWithdrawal(address(token), alice) + game.pendingWithdrawal(address(token), bob);
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)) + locked + parked, "ledger");
    }

    function _eval(uint8[3] memory cards) internal view returns (ZhaJinHuaV2Impl.Hand memory) {
        return game.evaluateHand(cards);
    }

    // ---------- hand rules ----------

    // Every one of the 22,100 hands gets exactly the key the page's evaluator gives it, and
    // the category counts are those of a 52-card deck.
    function test_Hand_AllHandsMatchPage() public view {
        bytes memory keys = new bytes(22_100 * 2);
        uint256[6] memory cats;
        uint256 i;
        for (uint8 a = 0; a < 52; a++) {
            for (uint8 b = a + 1; b < 52; b++) {
                for (uint8 c = b + 1; c < 52; c++) {
                    ZhaJinHuaV2Impl.Hand memory hd = _eval([a, b, c]);
                    cats[hd.category]++;
                    keys[i++] = bytes1(uint8(hd.key >> 8));
                    keys[i++] = bytes1(uint8(hd.key));
                }
            }
        }
        assertEq(sha256(keys), PAGE_KEYS_SHA256);
        assertEq(abi.encode(cats), abi.encode([uint256(16440), 3744, 720, 1096, 48, 52]));
    }

    function test_Hand_Examples() public view {
        ZhaJinHuaV2Impl.Hand memory hd;
        // A-2-3 is the lowest straight (counts as 3), Q-K-A the highest; K-A-2 is not one.
        hd = _eval([_card(A, SPADE), _card(TWO, HEART), _card(THREE, CLUB)]);
        assertEq(hd.category, 2);
        assertEq(hd.kickers[0], 3);
        hd = _eval([_card(Q, SPADE), _card(K, HEART), _card(A, CLUB)]);
        assertEq(hd.category, 2);
        assertEq(hd.kickers[0], 14);
        hd = _eval([_card(K, SPADE), _card(A, HEART), _card(TWO, CLUB)]);
        assertEq(hd.category, 0);
        assertEq(abi.encode(hd.kickers), abi.encode([uint8(14), 13, 2]));
        // Straight flush, flush, pair (pair first, then the odd card), trips.
        hd = _eval([_card(A, HEART), _card(TWO, HEART), _card(THREE, HEART)]);
        assertEq(hd.category, 4);
        hd = _eval([_card(TWO, HEART), _card(NINE, HEART), _card(J, HEART)]);
        assertEq(hd.category, 3);
        assertEq(abi.encode(hd.kickers), abi.encode([uint8(11), 9, 2]));
        hd = _eval([_card(FIVE, HEART), _card(K, CLUB), _card(FIVE, SPADE)]);
        assertEq(hd.category, 1);
        assertEq(abi.encode(hd.kickers), abi.encode([uint8(5), 13, 0]));
        assertEq(hd.key, 1 << 12 | 5 << 8 | 13 << 4);
        hd = _eval([_card(TWO, HEART), _card(TWO, CLUB), _card(TWO, SPADE)]);
        assertEq(hd.category, 5);
        assertEq(hd.kickers[0], 2);
        // No "2-3-5 beats trips": it is a high card.
        hd = _eval([_card(TWO, HEART), _card(THREE, CLUB), _card(FIVE, SPADE)]);
        assertEq(hd.category, 0);
    }

    // Suits never break a tie.
    function test_Hand_SuitsDoNotMatter() public view {
        uint16 x = _eval([_card(K, SPADE), _card(NINE, SPADE), _card(FOUR, HEART)]).key;
        uint16 y = _eval([_card(K, DIAMOND), _card(NINE, CLUB), _card(FOUR, CLUB)]).key;
        assertEq(x, y);
    }

    // The contract agrees with the page on random deals: cards, and who wins.
    function testFuzz_DealAndCompareMatchPage(bytes32 h, uint256 id) public view {
        (uint8[3] memory p, uint8[3] memory c) = game.dealHands(h, id);
        (uint8[3] memory rp, uint8[3] memory rc) = _refDeal(h, id);
        assertEq(keccak256(abi.encode(p, c)), keccak256(abi.encode(rp, rc)));
        uint256 used;
        for (uint256 i = 0; i < 3; i++) {
            used |= (uint256(1) << p[i]) | (uint256(1) << c[i]);
            assertLt(p[i], 52);
            assertLt(c[i], 52);
        }
        uint256 cnt;
        for (; used != 0; used &= used - 1) {
            cnt++;
        }
        assertEq(cnt, 6, "repeated card");
        int256 cmp = _refCompare(p, c);
        uint16 kp = _eval(p).key;
        uint16 kc = _eval(c).key;
        assertEq(kp > kc ? int256(1) : kp == kc ? int256(0) : -1, cmp);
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
        vm.expectRevert(ZhaJinHuaV2Impl.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(ZhaJinHuaV2Impl.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate createRound: a round opened before its player was shut out still
    // settles and pays the player; denylist beats allowlist.
    function test_Access_GatesCreateNotExits() public {
        uint256 id = _create(alice);
        _mine(id, _entropy(id, ZjhOutcome.Win));

        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_DENYLIST, bob, true);
        vm.prank(owner);
        game.setAccessMode(true, true);
        _expectShutOut(alice);
        _expectShutOut(bob);

        uint256 before = token.balanceOf(alice);
        vm.prank(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before + WIN);

        _accessSet(ACCESS_DENYLIST, bob, false);
        _create(bob);
    }

    function test_Version() public view {
        (bytes32 g, uint16 ma, uint16 mi, uint16 pa) = game.version();
        assertEq(g, keccak256("game.zha-jin-hua"));
        assertEq(abi.encode(ma, mi, pa), abi.encode(uint16(1), uint16(3), uint16(0)));
    }

    // FAIR_MULTIPLIER_BPS = floor(10000 / P(win)) from the exact count over every pair of
    // hands (contract/src/SPEC.md §4D).
    function test_FairMultiplier() public view {
        assertEq(game.fairMultiplierBps(), uint32(uint256(10_000) * 407_170_400 / 203_359_936));
        assertEq(game.multiplierBps(), 19_466);
    }

    function test_Create_LocksStakesAndWaitsForBlock() public {
        uint256 before = token.balanceOf(alice);
        uint256 id = _create(alice);
        assertEq(token.balanceOf(alice), before - STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - (WIN - STAKE));
        assertEq(game.activeRoundOf(alice), id);
        ZhaJinHuaV2Impl.RoundView memory v = game.getRound(id);
        assertEq(v.amount, STAKE);
        assertEq(v.winPayout, WIN);
        assertEq(v.multiplierBps, 19_466);
        ZhaJinHuaV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(ZhaJinHuaV2Impl.Phase.Drawing));
        assertEq(t.playerCards.length, 0);
        vm.expectRevert(ZhaJinHuaV2Impl.NothingToSettle.selector);
        game.settle(id);
        _ledger();
    }

    function test_Win_PaysMultiplier() public {
        uint256 id = _create(alice);
        bytes32 h = _entropy(id, ZjhOutcome.Win);
        _mine(id, h);
        ZhaJinHuaV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(ZhaJinHuaV2Impl.Phase.Settleable));
        assertEq(uint8(t.outcome), uint8(ZjhOutcome.Win));
        assertEq(t.payout, WIN);
        assertGt(t.player.key, t.computer.key);
        uint256 before = token.balanceOf(alice);
        vm.prank(bob); // anyone
        game.settle(id);
        assertEq(token.balanceOf(alice), before + WIN);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - (WIN - STAKE));
        assertEq(game.activeRoundOf(alice), 0);
        ZhaJinHuaV2Impl.RoundView memory v = game.getRound(id);
        (uint8[3] memory p, uint8[3] memory c) = _refDeal(h, id);
        assertTrue(v.dealt);
        assertEq(keccak256(abi.encode(v.playerCards, v.computerCards)), keccak256(abi.encode(p, c)));
        t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(ZhaJinHuaV2Impl.Phase.Settled));
        assertEq(t.computerCards[2], c[2]);
        _ledger();
    }

    function test_Lose_StakeToHouse() public {
        uint256 id = _create(alice);
        _mine(id, _entropy(id, ZjhOutcome.Lose));
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before);
        assertEq(uint8(game.getRound(id).outcome), uint8(ZjhOutcome.Lose));
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        _ledger();
    }

    // Equal hands go to the computer (outcome Tie, nothing paid). About 1 deal in 900 ties,
    // so search for one.
    function test_Tie_GoesToComputer() public {
        uint256 id = _create(alice);
        bytes32 h;
        for (uint256 i = 0;; i++) {
            h = keccak256(abi.encode("tie", i));
            if (_refOutcome(h, id) == ZjhOutcome.Tie) break;
        }
        _mine(id, h);
        ZhaJinHuaV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.outcome), uint8(ZjhOutcome.Tie));
        assertEq(t.player.key, t.computer.key);
        assertEq(t.payout, 0);
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(ZjhOutcome.Tie));
        assertEq(game.getRound(id).payout, 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        _ledger();
    }

    function testFuzz_SettleMatchesPage(bytes32 h) public {
        // A zero hash is what blockhash returns once the block is unreadable (forfeit).
        vm.assume(h != bytes32(0));
        uint256 id = _create(alice);
        _mine(id, h);
        ZjhOutcome o = _refOutcome(h, id);
        uint256 pay = o == ZjhOutcome.Win ? WIN : 0;
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        ZhaJinHuaV2Impl.RoundView memory v = game.getRound(id);
        assertEq(uint8(v.outcome), uint8(o));
        assertEq(v.payout, pay);
        assertEq(token.balanceOf(alice), before + pay);
        _ledger();
    }

    // The multiplier is snapshotted when a round starts.
    function test_Multiplier_SetterAndSnapshot() public {
        uint256 id = _create(alice);
        vm.startPrank(owner);
        vm.expectRevert(ZhaJinHuaV2Impl.InvalidMultiplier.selector);
        game.setMultiplierBps(10_000);
        vm.expectRevert(ZhaJinHuaV2Impl.InvalidMultiplier.selector);
        game.setMultiplierBps(20_023);
        game.setMultiplierBps(19_400);
        vm.stopPrank();
        bytes32 h = _entropy(id, ZjhOutcome.Win);
        _mine(id, h);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before + WIN);

        uint256 id2 = _create(alice);
        assertEq(game.getRound(id2).multiplierBps, 19_400);
        assertEq(game.getRound(id2).winPayout, STAKE * 194 / 100);
        uint256 house = game.availableLiquidity(address(token));
        _mine(id2, _entropy(id2, ZjhOutcome.Win));
        before = token.balanceOf(alice);
        game.settle(id2);
        assertEq(token.balanceOf(alice), before + STAKE * 194 / 100);
        assertEq(game.availableLiquidity(address(token)), house);
        _ledger();
    }

    function test_OneRoundAtATime_NextCreateSettlesPrevious() public {
        uint256 id = _create(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ZhaJinHuaV2Impl.RoundInProgress.selector, id));
        game.createRound(address(token), STAKE);
        _mine(id, _entropy(id, ZjhOutcome.Win));
        uint256 before = token.balanceOf(alice);
        uint256 id2 = _create(alice);
        assertEq(uint8(game.getRound(id).status), uint8(ZjhStatus.Settled));
        assertEq(game.activeRoundOf(alice), id2);
        assertEq(token.balanceOf(alice), before + WIN - STAKE);
        _ledger();
    }

    function test_ExpiredHash_ForfeitsStake_NoHistory() public {
        uint256 id = _create(alice);
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 257);
        ZhaJinHuaV2Impl.TableView memory t = game.getTable(id);
        assertEq(uint8(t.phase), uint8(ZhaJinHuaV2Impl.Phase.Expired));
        assertEq(uint8(t.outcome), uint8(ZjhOutcome.Forfeit));
        assertEq(t.payout, 0);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        ZhaJinHuaV2Impl.RoundView memory v = game.getRound(id);
        assertEq(uint8(v.outcome), uint8(ZjhOutcome.Forfeit));
        assertFalse(v.dealt);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        assertEq(game.getTable(id).playerCards.length, 0);
        _ledger();
    }

    function test_ExpiredHash_HistoryExtendsWindow() public {
        ZJHVmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        uint256 id = _create(alice);
        bytes32 h = _entropy(id, ZjhOutcome.Win);
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 5000);
        vm.store(HISTORY, bytes32(uint256(pb) % 8191), h);
        assertEq(uint8(game.getTable(id).phase), uint8(ZhaJinHuaV2Impl.Phase.Settleable));
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(ZjhOutcome.Win));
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
        assertEq(uint8(game.getRound(a).status), uint8(ZjhStatus.Settled));
        assertEq(uint8(game.getRound(b).status), uint8(ZjhStatus.Settled));
        assertEq(uint8(game.getRound(c).status), uint8(ZjhStatus.Settled));
        _ledger();
    }

    function test_LazySettlesOthers() public {
        uint256 a = _create(alice);
        _mine(a, _entropy(a, ZjhOutcome.Lose));
        _create(bob);
        assertEq(uint8(game.getRound(a).status), uint8(ZjhStatus.Settled));
        assertEq(game.settleCursor(), 2);
        _ledger();
    }

    function test_SettleRounds_SkipsUnsettleable() public {
        uint256 a = _create(alice);
        _mine(a, keccak256("a"));
        uint256 b = _create(bob); // settles a lazily, b is in this block
        assertEq(uint8(game.getRound(a).status), uint8(ZjhStatus.Settled));
        uint256[] memory ids = new uint256[](2);
        ids[0] = a;
        ids[1] = b;
        assertEq(game.getSettleableRounds(1, 10).length, 0);
        assertEq(game.settleRounds(ids), 0);
        vm.roll(block.number + 1);
        vm.setBlockhash(block.number - 1, keccak256("b"));
        assertEq(game.getSettleableRounds(1, 10).length, 1);
        assertEq(game.settleRounds(ids), 1);
        assertEq(uint8(game.getRound(b).status), uint8(ZjhStatus.Settled));
        _ledger();
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)));
    }

    function test_Liquidity() public {
        // At 2x the house locks as much as the stake.
        vm.prank(owner);
        game.setMultiplierBps(20_000);
        assertEq(game.maxStake(address(token)), HOUSE_FUNDS);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ZhaJinHuaV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS, HOUSE_FUNDS + 1)
        );
        game.createRound(address(token), HOUSE_FUNDS + 1);
        // At 1.94x the house locks 0.94x: maxStake is the largest stake whose lock fits.
        vm.prank(owner);
        game.setMultiplierBps(19_400);
        uint256 m = game.maxStake(address(token));
        assertLe(m * 19_400 / 10_000 - m, HOUSE_FUNDS);
        assertGt((m + 1) * 19_400 / 10_000 - (m + 1), HOUSE_FUNDS);
        vm.prank(alice);
        game.createRound(address(token), m);
        vm.prank(owner);
        game.setMaxStake(address(token), 5e6);
        assertEq(game.maxStakeCap(address(token)), 5e6);
        assertLe(game.maxStake(address(token)), 5e6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ZhaJinHuaV2Impl.StakeAboveMaximum.selector, 5e6));
        game.createRound(address(token), STAKE);
    }

    function test_WithdrawHouse_CannotTouchLocked() public {
        _create(alice);
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                ZhaJinHuaV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS - (WIN - STAKE), HOUSE_FUNDS
            )
        );
        game.withdrawHouse(address(token), HOUSE_FUNDS, owner);
    }

    function test_Pause_BlocksCreateOnly() public {
        uint256 id = _create(alice);
        vm.prank(owner);
        game.pause();
        vm.prank(bob);
        vm.expectRevert(ZhaJinHuaV2Impl.GamePaused.selector);
        game.createRound(address(token), STAKE);
        _mine(id, keccak256("x"));
        game.settle(id);
    }

    function test_BlockedPlayer_PayoutParked() public {
        uint256 id = _create(alice);
        _mine(id, _entropy(id, ZjhOutcome.Win));
        token.setBlocked(alice, true);
        game.settle(id);
        assertEq(game.pendingWithdrawal(address(token), alice), WIN);
        _ledger();
        token.setBlocked(alice, false);
        vm.prank(alice);
        game.withdraw(address(token));
        assertEq(token.balanceOf(alice), FUNDS - STAKE + WIN);
    }

    function test_NativeRound() public {
        vm.prank(owner);
        game.fundHouse{value: 10 ether}(NATIVE, 10 ether);
        vm.prank(alice);
        vm.expectRevert(ZhaJinHuaV2Impl.InvalidValue.selector);
        game.createRound{value: 2 ether}(NATIVE, 1 ether);
        vm.prank(alice);
        uint256 id = game.createRound{value: 1 ether}(NATIVE, 1 ether);
        _mine(id, _entropy(id, ZjhOutcome.Win));
        uint256 before = alice.balance;
        game.settle(id);
        assertEq(alice.balance, before + 1.9466 ether);
    }

    function test_Admin_OnlyOwnerAndBounds() public {
        vm.expectRevert(ZhaJinHuaV2Impl.NotOwner.selector);
        game.setMaxStake(address(token), 1);
        vm.expectRevert(ZhaJinHuaV2Impl.NotOwner.selector);
        game.setMultiplierBps(19_000);
        vm.startPrank(owner);
        game.setMinStake(address(token), 10);
        vm.expectRevert(ZhaJinHuaV2Impl.InvalidMaxStake.selector);
        game.setMaxStake(address(token), 5);
        game.setMaxStake(address(token), 20);
        vm.expectRevert(ZhaJinHuaV2Impl.InvalidMinStake.selector);
        game.setMinStake(address(token), 21);
        vm.expectRevert(abi.encodeWithSelector(ZhaJinHuaV2Impl.MinStakeNotSet.selector, address(0xCAFE)));
        game.setTokenAllowed(address(0xCAFE), true);
        vm.stopPrank();
        vm.expectRevert(ZhaJinHuaV2Impl.AlreadyInitialized.selector);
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
            assertEq(uint8(game.getRound(id).status), uint8(ZjhStatus.Settled));
        }
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)));
        assertEq(
            token.balanceOf(alice) + token.balanceOf(bob) + game.availableLiquidity(address(token)),
            2 * FUNDS + HOUSE_FUNDS
        );
    }

    // ---------- house rake (SPEC D21) ----------

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(ZhaJinHuaV2Impl.NotOwner.selector);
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

    // 5% of the net win (WIN - STAKE); getTable shows the net, winPayout stays the gross lock.
    function test_Rake_WinPaysNet() public {
        _setRake(address(token), 500);
        uint256 id = _create(alice);
        assertEq(game.rakeBpsOf(id), 500);
        _mine(id, _entropy(id, ZjhOutcome.Win));
        _ledger();
        uint256 rake = (WIN - STAKE) * 5 / 100;
        assertEq(game.getTable(id).payout, WIN - rake, "preview");
        assertEq(game.getRound(id).winPayout, WIN);
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(address(game));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        vm.expectEmit(address(game));
        emit ZhaJinHuaV2Impl.RoundSettled(id, alice, ZjhOutcome.Win, WIN - rake);
        game.settle(id);
        assertEq(token.balanceOf(alice) - before, WIN - rake);
        assertEq(game.getRound(id).payout, WIN - rake);
        assertEq(game.getTable(id).payout, WIN - rake);
        assertEq(game.rakeOf(id), rake);
        assertEq(game.rakeTotal(address(token)), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - (WIN - STAKE) + rake);
        _ledger();
    }

    function test_Rake_LoseAndTieNotRaked() public {
        _setRake(address(token), 2_000);
        uint256 lose = _create(alice);
        _mine(lose, _entropy(lose, ZjhOutcome.Lose));
        game.settle(lose);
        uint256 tie = _create(alice);
        bytes32 h;
        for (uint256 i = 0;; i++) {
            h = keccak256(abi.encode("tie", i));
            if (_refOutcome(h, tie) == ZjhOutcome.Tie) break;
        }
        _mine(tie, h);
        game.settle(tie);
        assertEq(uint8(game.getRound(tie).outcome), uint8(ZjhOutcome.Tie));
        assertEq(game.rakeOf(lose) + game.rakeOf(tie), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + 2 * STAKE);
        _ledger();
    }

    function test_Rake_LockedAtRoundOpen() public {
        _setRake(address(token), 700);
        uint256 a = _create(alice);
        _setRake(address(token), 0);
        _mine(a, _entropy(a, ZjhOutcome.Win));
        uint256 before = token.balanceOf(alice);
        game.settle(a);
        assertEq(game.rakeBpsOf(a), 700);
        assertEq(token.balanceOf(alice) - before, WIN - (WIN - STAKE) * 7 / 100);

        uint256 b = _create(bob);
        _setRake(address(token), 2_000);
        _mine(b, _entropy(b, ZjhOutcome.Win));
        before = token.balanceOf(bob);
        game.settle(b);
        assertEq(game.rakeBpsOf(b), 0);
        assertEq(game.rakeOf(b), 0);
        assertEq(token.balanceOf(bob) - before, WIN);
        assertEq(game.rakeTotal(address(token)), (WIN - STAKE) * 7 / 100);
        _ledger();
    }

    function testFuzz_Rake_SettleMatchesPage(bytes32 h, uint16 bps) public {
        vm.assume(h != bytes32(0));
        bps = uint16(bound(bps, 0, 2_000));
        _setRake(address(token), bps);
        uint256 id = _create(alice);
        _mine(id, h);
        uint256 rake = (WIN - STAKE) * bps / 10_000;
        uint256 pay = _refOutcome(h, id) == ZjhOutcome.Win ? WIN - rake : 0;
        assertEq(game.getTable(id).payout, pay, "preview");
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice) - before, pay);
        assertEq(game.rakeOf(id), pay == 0 ? 0 : rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE - pay);
        _ledger();
    }
}
