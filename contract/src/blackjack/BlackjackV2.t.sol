// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {BlackjackV2Impl} from "./BlackjackV2Impl.sol";
import {BjStatus, BjPending, BjOutcome} from "./BlackjackStorageV2.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

contract BJToken is ERC20 {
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

interface BJVmEvmVersion {
    function setEvmVersion(string calldata evm) external;
}

contract BlackjackV2Test is Test {
    GameRouterV2 router;
    BlackjackV2Impl game;
    BJToken token;

    address owner = address(0x1);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address shadow = address(0x5AD0);

    address constant NATIVE = address(0);
    uint256 constant STAKE = 100e6;
    uint256 constant HOUSE_STAKE = 150e6;
    uint256 constant FUNDS = 10_000e6;
    uint256 constant HOUSE_FUNDS = 1_000e6;

    address constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes constant HISTORY_CODE =
        hex"3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500";

    bytes32 constant CARD_DOMAIN = keccak256("game.blackjack.v2.card");

    // Deal kinds for _dealEntropy.
    uint256 constant PLAYER_BJ = 0; // player blackjack, dealer up card 2..9
    uint256 constant HARD_LOW = 1; // player hard 12..16, no ace
    uint256 constant HARD_20 = 2; // player hard 20, dealer up card 2..6
    uint256 constant BOTH_BJ = 3; // player and dealer blackjack (hole from the deal hash)
    uint256 constant UP_ACE = 4; // player hard 12..20 no ace, dealer up card ace

    // Reference table, independent of the impl.
    struct Ref {
        uint8[] p;
        uint8[] d;
        uint256 used;
    }

    function setUp() public {
        vm.roll(100);
        vm.warp(1_000_000);
        BlackjackV2Impl impl = new BlackjackV2Impl();
        router = new GameRouterV2(address(impl), owner);
        game = BlackjackV2Impl(address(router));
        game.initialize();
        token = new BJToken();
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

    // ---------- reference rules ----------

    // The n-th card of round id: the j-th not-yet-dealt card in ascending order.
    function _refDraw(bytes32 h, uint256 id, uint256 used, uint256 n) internal pure returns (uint8) {
        uint256 j = uint256(keccak256(abi.encode(CARD_DOMAIN, h, id, n))) % (52 - n);
        for (uint8 c = 0; c < 52; c++) {
            if (used & (uint256(1) << c) != 0) continue;
            if (j == 0) return c;
            j--;
        }
        revert("deck empty");
    }

    function _append(uint8[] memory a, uint8 c) internal pure returns (uint8[] memory b) {
        b = new uint8[](a.length + 1);
        for (uint256 i = 0; i < a.length; i++) {
            b[i] = a[i];
        }
        b[a.length] = c;
    }

    function _refToPlayer(Ref memory t, bytes32 h, uint256 id) internal pure {
        uint8 c = _refDraw(h, id, t.used, t.p.length + t.d.length);
        t.p = _append(t.p, c);
        t.used |= uint256(1) << c;
    }

    function _refToDealer(Ref memory t, bytes32 h, uint256 id) internal pure {
        uint8 c = _refDraw(h, id, t.used, t.p.length + t.d.length);
        t.d = _append(t.d, c);
        t.used |= uint256(1) << c;
    }

    function _refDeal(bytes32 h, uint256 id) internal pure returns (Ref memory t) {
        t.p = new uint8[](0);
        t.d = new uint8[](0);
        _refToPlayer(t, h, id);
        _refToPlayer(t, h, id);
        _refToDealer(t, h, id);
    }

    function _refDealerPlay(Ref memory t, bytes32 h, uint256 id) internal pure {
        while (_refValue(t.d) < 17) {
            _refToDealer(t, h, id);
        }
    }

    function _refValue(uint8[] memory cards) internal pure returns (uint256 t) {
        uint256 aces;
        for (uint256 i = 0; i < cards.length; i++) {
            uint256 r = cards[i] % 13;
            if (r == 0) {
                t += 11;
                aces++;
            } else if (r >= 9) {
                t += 10;
            } else {
                t += r + 1;
            }
        }
        while (t > 21 && aces > 0) {
            t -= 10;
            aces--;
        }
    }

    function _refOutcome(uint8[] memory p, uint8[] memory d) internal pure returns (BjOutcome) {
        uint256 pv = _refValue(p);
        uint256 dv = _refValue(d);
        bool pBj = p.length == 2 && pv == 21;
        bool dBj = d.length == 2 && dv == 21;
        if (pBj && !dBj) return BjOutcome.Blackjack;
        if (pBj && dBj) return BjOutcome.Push;
        if (dBj) return BjOutcome.Lose;
        if (pv > 21) return BjOutcome.Lose;
        if (dv > 21) return BjOutcome.Win;
        if (pv == dv) return BjOutcome.Push;
        return pv > dv ? BjOutcome.Win : BjOutcome.Lose;
    }

    function _refPayout(BjOutcome o, uint256 amount) internal pure returns (uint256) {
        if (o == BjOutcome.Blackjack) return amount + amount * 3 / 2;
        if (o == BjOutcome.Win) return 2 * amount;
        if (o == BjOutcome.Push) return amount;
        return 0;
    }

    function _isTen(uint8 c) internal pure returns (bool) {
        return c % 13 >= 9;
    }

    function _isAce(uint8 c) internal pure returns (bool) {
        return c % 13 == 0;
    }

    // ---------- helpers ----------

    function _create(address p) internal returns (uint256 id) {
        vm.prank(p);
        id = game.createRound(address(token), STAKE, shadow);
    }

    // Mines the next block, giving the pending block hash h.
    function _mine(uint256 id, bytes32 h) internal {
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 1);
        vm.setBlockhash(pb, h);
    }

    function _table(uint256 id) internal view returns (BlackjackV2Impl.TableView memory) {
        return game.getTable(id);
    }

    function _hit(address by, uint256 id) internal {
        bytes32 seen = _table(id).seen;
        vm.prank(by);
        game.hit(id, seen);
    }

    function _stand(address by, uint256 id) internal {
        bytes32 seen = _table(id).seen;
        vm.prank(by);
        game.stand(id, seen);
    }

    function _dealEntropy(uint256 id, uint256 kind) internal pure returns (bytes32 h) {
        for (uint256 i = 0; i < 200_000; i++) {
            h = keccak256(abi.encode("deal", kind, i));
            Ref memory t = _refDeal(h, id);
            uint256 v = _refValue(t.p);
            uint8 up = t.d[0];
            bool hasAce = _isAce(t.p[0]) || _isAce(t.p[1]);
            if (kind == PLAYER_BJ && v == 21 && !_isAce(up) && !_isTen(up)) return h;
            if (kind == HARD_LOW && !hasAce && v >= 12 && v <= 16) return h;
            if (kind == HARD_20 && !hasAce && v == 20 && up % 13 >= 1 && up % 13 <= 5) return h;
            if (kind == UP_ACE && !hasAce && v >= 12 && _isAce(up)) return h;
            if (kind == BOTH_BJ && v == 21 && (_isAce(up) || _isTen(up))) {
                _refToDealer(t, h, id);
                if (_refValue(t.d) == 21) return h;
            }
        }
        revert("no entropy");
    }

    function _assertTable(uint256 id, Ref memory t) internal view {
        BlackjackV2Impl.RoundView memory v = game.getRound(id);
        assertEq(keccak256(abi.encode(v.playerCards)), keccak256(abi.encode(t.p)), "player cards");
        assertEq(keccak256(abi.encode(v.dealerCards)), keccak256(abi.encode(t.d)), "dealer cards");
    }

    function _ledger() internal view {
        uint256 locked;
        uint256 n = game.roundCount();
        for (uint256 id = 1; id <= n; id++) {
            BlackjackV2Impl.RoundView memory v = game.getRound(id);
            if (v.status == BjStatus.Active) locked += v.amount + v.houseStake;
        }
        uint256 parked = game.pendingWithdrawal(address(token), alice) + game.pendingWithdrawal(address(token), bob);
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)) + locked + parked, "ledger");
    }

    // ---------- tests ----------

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
        game.createRound(address(token), STAKE, shadow);
    }

    function test_Access_DefaultOpenAndOwnerOnly() public {
        (bool d, bool a) = game.accessMode();
        assertFalse(d || a);
        assertTrue(game.canPlay(alice));
        vm.startPrank(alice);
        vm.expectRevert(BlackjackV2Impl.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(BlackjackV2Impl.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate createRound: a round opened before its player was shut out still
    // plays out and pays the player; denylist beats allowlist.
    function test_Access_GatesCreateNotExits() public {
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, HARD_20);
        _mine(id, h);
        Ref memory r = _refDeal(h, id);

        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_DENYLIST, bob, true);
        vm.prank(owner);
        game.setAccessMode(true, true);
        _expectShutOut(alice);
        _expectShutOut(bob);
        _accessSet(ACCESS_DENYLIST, bob, false);
        _create(bob);

        // alice (and her delegate) can still act and be paid.
        _stand(shadow, id);
        bytes32 hs = keccak256("stand");
        _mine(id, hs);
        _refDealerPlay(r, hs, id);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before + _refPayout(_refOutcome(r.p, r.d), STAKE));
    }

    function test_Version() public view {
        (bytes32 g, uint16 ma, uint16 mi, uint16 pa) = game.version();
        assertEq(g, keccak256("game.blackjack"));
        assertEq(abi.encode(ma, mi, pa), abi.encode(uint16(1), uint16(3), uint16(0)));
    }

    function test_Create_LocksHouseStakeAndWaitsForBlock() public {
        uint256 before = token.balanceOf(alice);
        uint256 id = _create(alice);
        assertEq(token.balanceOf(alice), before - STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - HOUSE_STAKE);
        assertEq(game.activeRoundOf(alice), id);
        BlackjackV2Impl.TableView memory t = _table(id);
        assertEq(uint8(t.phase), uint8(BlackjackV2Impl.Phase.Drawing));
        assertEq(t.playerCards.length, 0);
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.CardsNotDealt.selector);
        game.hit(id, t.seen);
        _ledger();
    }

    function test_Create_OddStakeRoundsHouseStakeUp() public {
        vm.prank(alice);
        uint256 id = game.createRound(address(token), 3, address(0));
        assertEq(game.getRound(id).houseStake, 5); // ceil(4.5)
    }

    function test_Create_OneRoundAtATime() public {
        uint256 id = _create(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BlackjackV2Impl.RoundInProgress.selector, id));
        game.createRound(address(token), STAKE, shadow);
        _mine(id, _dealEntropy(id, HARD_LOW));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BlackjackV2Impl.RoundInProgress.selector, id));
        game.createRound(address(token), STAKE, shadow);
    }

    function test_DealView_ShowsTwoCardsAndUpCard() public {
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, HARD_LOW);
        _mine(id, h);
        Ref memory r = _refDeal(h, id);
        BlackjackV2Impl.TableView memory t = _table(id);
        assertEq(uint8(t.phase), uint8(BlackjackV2Impl.Phase.PlayerTurn));
        assertEq(keccak256(abi.encode(t.playerCards)), keccak256(abi.encode(r.p)));
        assertEq(keccak256(abi.encode(t.dealerCards)), keccak256(abi.encode(r.d)));
        assertEq(t.playerPoints, _refValue(r.p));
        assertEq(t.seen, keccak256(abi.encode(r.p, r.d)));
        assertEq(game.drawCard(h, id, 0), r.p[0]);
        assertEq(game.drawCard(h, id, uint256(1) << r.p[0]), r.p[1]);
    }

    function test_PlayerBlackjack_SettlesFromDealHash() public {
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, PLAYER_BJ);
        _mine(id, h);
        Ref memory r = _refDeal(h, id);
        _refDealerPlay(r, h, id);
        BlackjackV2Impl.TableView memory t = _table(id);
        assertEq(uint8(t.phase), uint8(BlackjackV2Impl.Phase.Settleable));
        assertEq(uint8(t.outcome), uint8(BjOutcome.Blackjack)); // up card 2..9: no dealer blackjack
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.HandOver.selector);
        game.stand(id, t.seen);

        uint256 before = token.balanceOf(alice);
        vm.prank(bob); // anyone
        game.settle(id);
        assertEq(token.balanceOf(alice), before + STAKE + STAKE * 3 / 2);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE * 3 / 2);
        assertEq(game.activeRoundOf(alice), 0);
        assertEq(uint8(game.getRound(id).status), uint8(BjStatus.Settled));
        _assertTable(id, r);
        _ledger();
    }

    function test_BothBlackjack_Push() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, BOTH_BJ));
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(BjOutcome.Push));
        assertEq(game.getRound(id).dealerCards.length, 2);
        assertEq(token.balanceOf(alice), before + STAKE);
        _ledger();
    }

    // The dealer's blackjack shows only once the player stands (no hole card before).
    function test_DealerBlackjack_PlayerLosesStake() public {
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, UP_ACE);
        _mine(id, h);
        Ref memory r = _refDeal(h, id);
        _stand(alice, id);
        bytes32 hs;
        for (uint256 i = 0;; i++) {
            hs = keccak256(abi.encode("hole", i));
            if (_isTen(_refDraw(hs, id, r.used, 3))) break;
        }
        _mine(id, hs);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        BlackjackV2Impl.RoundView memory v = game.getRound(id);
        assertEq(uint8(v.outcome), uint8(BjOutcome.Lose));
        assertEq(v.dealerCards.length, 2);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
    }

    function test_StandThenSettle_MatchesReference() public {
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, HARD_20);
        _mine(id, h);
        Ref memory r = _refDeal(h, id);
        _stand(alice, id);
        assertEq(uint8(_table(id).phase), uint8(BlackjackV2Impl.Phase.Drawing));
        vm.expectRevert(BlackjackV2Impl.NothingToSettle.selector);
        game.settle(id);

        bytes32 hs = keccak256("stand");
        _mine(id, hs);
        _refDealerPlay(r, hs, id);
        BjOutcome want = _refOutcome(r.p, r.d);
        assertEq(uint8(_table(id).outcome), uint8(want));

        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(want));
        _assertTable(id, r);
        assertEq(token.balanceOf(alice), before + _refPayout(want, STAKE));
        _ledger();
    }

    function test_DelegateActs_StrangerCannot() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, HARD_LOW));
        bytes32 seen = _table(id).seen;
        vm.prank(bob);
        vm.expectRevert(BlackjackV2Impl.NotPlayerOrDelegate.selector);
        game.hit(id, seen);
        vm.prank(shadow);
        game.hit(id, seen);
        assertEq(uint8(game.getRound(id).pending), uint8(BjPending.Hit));
    }

    // An action signed against another table (a reorged deal, or a replay) is refused.
    function test_StaleAction_Reverts() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, HARD_LOW));
        bytes32 seen = _table(id).seen;
        vm.setBlockhash(game.getRound(id).pendingBlock, _dealEntropy(id, HARD_20));
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.StaleAction.selector);
        game.stand(id, seen);
    }

    function test_SameBlockSecondAction_Reverts() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, HARD_LOW));
        bytes32 seen = _table(id).seen;
        _hit(alice, id);
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.CardsNotDealt.selector);
        game.hit(id, seen);
    }

    // Hits until the hand is done; cards and result match the reference.
    function testFuzz_HitUntilDone(uint256 salt) public {
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, HARD_LOW);
        _mine(id, h);
        Ref memory r = _refDeal(h, id);
        for (uint256 k = 0; _refValue(r.p) < 21; k++) {
            _hit(shadow, id);
            h = keccak256(abi.encode(salt, k));
            _mine(id, h);
            _refToPlayer(r, h, id);
        }
        _refDealerPlay(r, h, id);
        bytes32 seen = _table(id).seen;
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.HandOver.selector);
        game.hit(id, seen);
        BjOutcome want = _refOutcome(r.p, r.d);
        assertEq(uint8(_table(id).outcome), uint8(want));
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(want));
        _assertTable(id, r);
        _ledger();
    }

    // Random hit / stand play over several rounds: outcomes follow the rules from the
    // stored cards, no card repeats within a hand, payouts are exact, the books balance.
    function testFuzz_PlayAndLedger(uint256 salt) public {
        for (uint256 round = 0; round < 4; round++) {
            address pl = round % 2 == 0 ? alice : bob;
            if (game.activeRoundOf(pl) != 0) {
                vm.roll(block.number + 1);
                vm.warp(block.timestamp + 11 minutes);
                _settleChecked(game.activeRoundOf(pl));
            }
            uint256 id = _create(pl);
            for (uint256 step = 0; step < 6; step++) {
                _mine(id, keccak256(abi.encode(salt, round, step)));
                if (_table(id).phase != BlackjackV2Impl.Phase.PlayerTurn) break;
                if (uint256(keccak256(abi.encode(salt, round, step, "a"))) % 2 == 0) _hit(shadow, id);
                else _stand(shadow, id);
            }
            vm.roll(block.number + 1);
            if (_table(id).phase == BlackjackV2Impl.Phase.Settleable) _settleChecked(id);
            _ledger();
        }
        uint256 n = game.roundCount();
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 11 minutes);
        uint256[] memory open = game.getSettleableRounds(1, n);
        uint256 active;
        for (uint256 id = 1; id <= n; id++) {
            if (game.getRound(id).status == BjStatus.Active) active++;
        }
        assertEq(open.length, active);
        game.settleRounds(open);
        for (uint256 id = 1; id <= n; id++) {
            assertEq(uint8(game.getRound(id).status), uint8(BjStatus.Settled));
        }
        _ledger();
        assertEq(token.balanceOf(address(router)), game.availableLiquidity(address(token)));
    }

    function _settleChecked(uint256 id) internal {
        address pl = game.getRound(id).player;
        uint256 before = token.balanceOf(pl);
        game.settle(id);
        BlackjackV2Impl.RoundView memory v = game.getRound(id);
        uint256 used;
        for (uint256 i = 0; i < v.playerCards.length; i++) {
            assertEq(used & (uint256(1) << v.playerCards[i]), 0, "repeated card");
            used |= uint256(1) << v.playerCards[i];
        }
        for (uint256 i = 0; i < v.dealerCards.length; i++) {
            assertEq(used & (uint256(1) << v.dealerCards[i]), 0, "repeated card");
            used |= uint256(1) << v.dealerCards[i];
        }
        if (v.outcome != BjOutcome.Forfeit) {
            assertEq(uint8(v.outcome), uint8(_refOutcome(v.playerCards, v.dealerCards)));
            assertGe(_refValue(v.dealerCards), _refValue(v.playerCards) > 21 ? 0 : 17);
        }
        assertEq(token.balanceOf(pl), before + _refPayout(v.outcome, v.amount));
    }

    function test_Timeout_ForfeitsStake() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, HARD_LOW));
        vm.expectRevert(BlackjackV2Impl.NothingToSettle.selector);
        game.settle(id);
        vm.warp(block.timestamp + 10 minutes + 1);
        bytes32 seen = _table(id).seen;
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.ActionDeadlinePassed.selector);
        game.stand(id, seen);
        BlackjackV2Impl.TableView memory t = _table(id);
        assertEq(uint8(t.phase), uint8(BlackjackV2Impl.Phase.Expired));
        assertEq(uint8(t.outcome), uint8(BjOutcome.Forfeit));
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(token.balanceOf(alice), before);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + STAKE);
        assertEq(game.getRound(id).playerCards.length, 2); // drawn cards kept for display
        _ledger();
    }

    // A finished hand is paid even after the deadline: only a pending decision times out.
    function test_Timeout_FinishedHandStillPays() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, PLAYER_BJ));
        vm.warp(block.timestamp + 1 hours);
        uint256 before = token.balanceOf(alice);
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(BjOutcome.Blackjack));
        assertEq(token.balanceOf(alice), before + STAKE + STAKE * 3 / 2);
    }

    function test_ExpiredHash_Forfeits_NoHistory() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, HARD_20));
        _stand(alice, id);
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 257);
        assertEq(uint8(_table(id).phase), uint8(BlackjackV2Impl.Phase.Expired));
        vm.prank(alice);
        game.settle(id);
        BlackjackV2Impl.RoundView memory v = game.getRound(id);
        assertEq(uint8(v.outcome), uint8(BjOutcome.Forfeit));
        assertEq(v.dealerCards.length, 1);
        _ledger();
    }

    function test_ExpiredHash_HistoryExtendsWindow() public {
        BJVmEvmVersion(address(vm)).setEvmVersion("prague");
        vm.etch(HISTORY, HISTORY_CODE);
        uint256 id = _create(alice);
        bytes32 h = _dealEntropy(id, HARD_20);
        uint64 pb = game.getRound(id).pendingBlock;
        vm.roll(pb + 5000);
        vm.store(HISTORY, bytes32(uint256(pb) % 8191), h);
        BlackjackV2Impl.TableView memory t = _table(id);
        assertEq(uint8(t.phase), uint8(BlackjackV2Impl.Phase.PlayerTurn));
        assertEq(t.playerCards[0], _refDeal(h, id).p[0]);
        vm.prank(alice);
        game.stand(id, t.seen);
    }

    function test_CreateSettlesOwnFinishedRound() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, PLAYER_BJ));
        uint256 id2 = _create(alice);
        assertEq(uint8(game.getRound(id).status), uint8(BjStatus.Settled));
        assertEq(game.activeRoundOf(alice), id2);
        _ledger();
    }

    function test_LazySettlesOthers() public {
        uint256 a = _create(alice);
        _mine(a, _dealEntropy(a, HARD_LOW));
        vm.warp(block.timestamp + 11 minutes);
        _create(bob);
        assertEq(uint8(game.getRound(a).outcome), uint8(BjOutcome.Forfeit));
        assertEq(game.settleCursor(), 2);
    }

    function test_SettleRounds_SkipsUnsettleable() public {
        uint256 b = _create(bob);
        _mine(b, _dealEntropy(b, HARD_LOW)); // bob still has to decide
        uint256 a = _create(alice); // its lazy settlement stops at bob's round
        _mine(a, _dealEntropy(a, PLAYER_BJ)); // alice's hand is done
        uint256[] memory can = game.getSettleableRounds(1, 10);
        assertEq(can.length, 1);
        assertEq(can[0], a);
        uint256[] memory ids = new uint256[](2);
        ids[0] = b;
        ids[1] = a;
        assertEq(game.settleRounds(ids), 1);
        assertEq(uint8(game.getRound(a).status), uint8(BjStatus.Settled));
        assertEq(uint8(game.getRound(b).status), uint8(BjStatus.Active));
    }

    function test_Liquidity() public {
        assertEq(game.maxStake(address(token)), HOUSE_FUNDS * 2 / 3);
        vm.prank(alice);
        uint256 need = 700e6 + 350e6;
        vm.expectRevert(abi.encodeWithSelector(BlackjackV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS, need));
        game.createRound(address(token), 700e6, address(0));
        vm.prank(owner);
        game.setMaxStake(address(token), 50e6);
        assertEq(game.maxStake(address(token)), 50e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BlackjackV2Impl.StakeAboveMaximum.selector, 50e6));
        game.createRound(address(token), STAKE, address(0));
    }

    function test_WithdrawHouse_CannotTouchLocked() public {
        _create(alice);
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                BlackjackV2Impl.InsufficientLiquidity.selector, HOUSE_FUNDS - HOUSE_STAKE, HOUSE_FUNDS
            )
        );
        game.withdrawHouse(address(token), HOUSE_FUNDS, owner);
    }

    function test_Pause_BlocksCreateOnly() public {
        uint256 id = _create(alice);
        vm.prank(owner);
        game.pause();
        vm.prank(bob);
        vm.expectRevert(BlackjackV2Impl.GamePaused.selector);
        game.createRound(address(token), STAKE, address(0));
        _mine(id, _dealEntropy(id, HARD_LOW));
        _stand(alice, id);
    }

    function test_BlockedPlayer_PayoutParked() public {
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, PLAYER_BJ));
        token.setBlocked(alice, true);
        game.settle(id);
        uint256 owed = STAKE + STAKE * 3 / 2;
        assertEq(game.pendingWithdrawal(address(token), alice), owed);
        _ledger();
        token.setBlocked(alice, false);
        vm.prank(alice);
        game.withdraw(address(token));
        assertEq(token.balanceOf(alice), FUNDS - STAKE + owed);
    }

    function test_NativeRound() public {
        vm.prank(owner);
        game.fundHouse{value: 10 ether}(NATIVE, 10 ether);
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.InvalidValue.selector);
        game.createRound{value: 0.5 ether}(NATIVE, 1 ether, address(0));
        vm.prank(alice);
        uint256 id = game.createRound{value: 1 ether}(NATIVE, 1 ether, address(0));
        _mine(id, _dealEntropy(id, PLAYER_BJ));
        uint256 before = alice.balance;
        game.settle(id);
        assertEq(alice.balance, before + 2.5 ether);
    }

    function test_Admin_OnlyOwnerAndBounds() public {
        vm.expectRevert(BlackjackV2Impl.NotOwner.selector);
        game.setActionWindow(1 minutes);
        vm.startPrank(owner);
        vm.expectRevert(BlackjackV2Impl.InvalidActionWindow.selector);
        game.setActionWindow(11 minutes);
        game.setActionWindow(2 minutes);
        game.setMinStake(address(token), 10);
        vm.expectRevert(BlackjackV2Impl.InvalidMaxStake.selector);
        game.setMaxStake(address(token), 5);
        vm.stopPrank();
        assertEq(game.actionWindow(), 2 minutes);
        vm.expectRevert(BlackjackV2Impl.AlreadyInitialized.selector);
        game.initialize();
    }

    // ---------- house rake (SPEC D21) ----------

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    // Deals hard 20, the player stands, and the dealer's cards give want.
    function _standTo(uint256 id, BjOutcome want) internal {
        bytes32 h = _dealEntropy(id, HARD_20);
        _mine(id, h);
        _stand(game.getRound(id).player, id);
        for (uint256 i = 0;; i++) {
            bytes32 hs = keccak256(abi.encode("stand", want, i));
            Ref memory r = _refDeal(h, id);
            _refDealerPlay(r, hs, id);
            if (_refOutcome(r.p, r.d) == want) return _mine(id, hs);
        }
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(BlackjackV2Impl.NotOwner.selector);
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

    // 5% of the net win (1:1): the player gets 1.95x, the rake stays in houseBalance.
    function test_Rake_WinPaysNet() public {
        _setRake(address(token), 500);
        uint256 id = _create(alice);
        assertEq(game.rakeBpsOf(id), 500);
        _standTo(id, BjOutcome.Win);
        _ledger();
        uint256 rake = STAKE * 5 / 100;
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(address(game));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        vm.expectEmit(address(game));
        emit BlackjackV2Impl.RoundSettled(id, alice, BjOutcome.Win, 2 * STAKE - rake);
        game.settle(id);
        assertEq(token.balanceOf(alice) - before, 2 * STAKE - rake);
        assertEq(game.getRound(id).payout, 2 * STAKE - rake);
        assertEq(game.rakeOf(id), rake);
        assertEq(game.rakeTotal(address(token)), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE + rake);
        _ledger();
    }

    // A natural pays 3:2: the rake is on the 1.5x net win, not on the whole payout.
    function test_Rake_NaturalRakedOnNetWin() public {
        _setRake(address(token), 1_000);
        uint256 id = _create(alice);
        _mine(id, _dealEntropy(id, PLAYER_BJ));
        uint256 rake = (STAKE * 3 / 2) * 1_000 / 10_000;
        uint256 before = token.balanceOf(alice);
        vm.expectEmit(address(game));
        emit HouseRakeLib.RakeTaken(id, alice, address(token), rake);
        game.settle(id);
        assertEq(uint8(game.getRound(id).outcome), uint8(BjOutcome.Blackjack));
        assertEq(token.balanceOf(alice) - before, STAKE + STAKE * 3 / 2 - rake);
        assertEq(game.getRound(id).payout, STAKE + STAKE * 3 / 2 - rake);
        assertEq(game.rakeOf(id), rake);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS - STAKE * 3 / 2 + rake);
        _ledger();
    }

    function test_Rake_PushLossForfeitNotRaked() public {
        _setRake(address(token), 2_000);
        uint256 push = _create(alice);
        _mine(push, _dealEntropy(push, BOTH_BJ));
        uint256 before = token.balanceOf(alice);
        game.settle(push);
        assertEq(uint8(game.getRound(push).outcome), uint8(BjOutcome.Push));
        assertEq(token.balanceOf(alice) - before, STAKE);

        uint256 lose = _create(alice);
        _standTo(lose, BjOutcome.Lose);
        game.settle(lose);
        assertEq(uint8(game.getRound(lose).outcome), uint8(BjOutcome.Lose));

        uint256 forfeit = _create(bob);
        _mine(forfeit, _dealEntropy(forfeit, HARD_LOW));
        vm.warp(block.timestamp + 10 minutes + 1);
        game.settle(forfeit);
        assertEq(uint8(game.getRound(forfeit).outcome), uint8(BjOutcome.Forfeit));

        assertEq(game.rakeBpsOf(push), 2_000);
        assertEq(game.rakeOf(push) + game.rakeOf(lose) + game.rakeOf(forfeit), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE_FUNDS + 2 * STAKE);
        _ledger();
    }

    // The rate is locked when the round opens: changing it before the stand changes nothing.
    function test_Rake_LockedAtRoundOpen() public {
        _setRake(address(token), 700);
        uint256 a = _create(alice);
        _setRake(address(token), 0);
        _standTo(a, BjOutcome.Win);
        uint256 before = token.balanceOf(alice);
        game.settle(a);
        assertEq(game.rakeBpsOf(a), 700);
        assertEq(token.balanceOf(alice) - before, 2 * STAKE - STAKE * 7 / 100);

        uint256 b = _create(bob);
        _setRake(address(token), 2_000);
        _standTo(b, BjOutcome.Win);
        before = token.balanceOf(bob);
        game.settle(b);
        assertEq(game.rakeBpsOf(b), 0);
        assertEq(game.rakeOf(b), 0);
        assertEq(token.balanceOf(bob) - before, 2 * STAKE);
        assertEq(game.rakeTotal(address(token)), STAKE * 7 / 100);
        _ledger();
    }
}
