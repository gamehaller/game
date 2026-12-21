// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {GameRouterV2} from "../GameRouterV2.sol";
import {IGameVersion} from "../IGameVersion.sol";
import {SicBoV2Impl} from "../sic-bo/SicBoV2Impl.sol";
import {SicBoV2Ext} from "../sic-bo/SicBoV2Ext.sol";
import {PaiGowV2Impl} from "./PaiGowV2Impl.sol";
import {PaiGowStorageV2Lib, RoundStatus, BetOutcome} from "./PaiGowStorageV2.sol";
import {IPaiGowV2, PAI_GOW_GAME_ID} from "./IPaiGowV2.sol";
import {PlayerAccessV2, ACCESS_DENYLIST, ACCESS_ALLOWLIST} from "../PlayerAccessV2.sol";
import {HouseRakeLib, HouseRakeV2} from "../HouseRakeV2.sol";

contract PaiGowV2Token is ERC20 {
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

// EIP-2935 stand-in, etched at the history address (see SicBoV2.t.sol).
contract PaiGowV2MockHistory {
    fallback(bytes calldata input) external returns (bytes memory) {
        uint256 n = abi.decode(input, (uint256));
        require(n < block.number && block.number - n <= 8191);
        return abi.encode(keccak256(abi.encode("history", n)));
    }
}

// Tries to re-enter claim from receive() during a native payout.
contract PaiGowV2Reenterer {
    PaiGowV2Impl game;
    uint256[] ids;
    bool public reentryFailed;

    constructor(PaiGowV2Impl game_) {
        game = game_;
    }

    function bet(uint256 roundId, uint256 amount) external returns (uint256 betId) {
        betId = game.placeBet{value: amount}(roundId, address(0), amount);
        ids.push(betId);
    }

    receive() external payable {
        (bool ok,) = address(game).call(abi.encodeCall(PaiGowV2Impl.claim, (ids)));
        if (!ok) reentryFailed = true;
    }
}

// Exposes internals for tests (ABI checks use the real impl).
contract PaiGowV2Harness is PaiGowV2Impl {
    function roundReserved(uint256 id, address token) external view returns (uint256) {
        return PaiGowStorageV2Lib.get().rounds[id].totals[token].reserved;
    }

    function openHead() external view returns (uint256) {
        return PaiGowStorageV2Lib.get().openHead;
    }

    function dealFromHash(uint256 h) external pure returns (uint8[4] memory) {
        return _dealFromHash(h);
    }
}

abstract contract PaiGowV2Base is Test {
    GameRouterV2 public router;
    PaiGowV2Harness public game;
    PaiGowV2Token public token;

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
        PaiGowV2Harness impl = new PaiGowV2Harness();
        router = new GameRouterV2(address(impl), owner);
        game = PaiGowV2Harness(payable(address(router)));
        game.initialize();

        token = new PaiGowV2Token();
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

// ========== rules ==========

contract PaiGowV2RulesTest is Test {
    PaiGowV2Harness rules;

    // Tile ids (prototype deck order).
    uint8 constant TIAN = 0; // 天 (6,6), also 1
    uint8 constant DI = 2; // 地 (1,1), also 3
    uint8 constant REN = 4; // 人 (4,4)
    uint8 constant HE = 6; // 和 (1,3)
    uint8 constant MEI = 8; // 梅 (5,5)
    uint8 constant CHANGSAN = 10; // 長三 (3,3)
    uint8 constant BANDENG = 12; // 板凳 (2,2)
    uint8 constant FUTOU = 14; // 斧頭 (5,6)
    uint8 constant HONGTOUSHI = 16; // 紅頭十 (4,6)
    uint8 constant GAOJIAOQI = 18; // 高腳七 (1,6)
    uint8 constant TONGCHUILIU = 20; // 銅錘六 (1,5)
    uint8 constant ZAJIU_36 = 22; // 雜九 (3,6)
    uint8 constant ZAJIU_45 = 23; // 雜九 (4,5)
    uint8 constant ZABA_26 = 24; // 雜八 (2,6)
    uint8 constant ZABA_35 = 25;
    uint8 constant ZAQI_25 = 26; // 雜七 (2,5)
    uint8 constant ZAQI_34 = 27;
    uint8 constant ZAWU_14 = 28; // 雜五 (1,4)
    uint8 constant ZAWU_23 = 29; // 雜五 (2,3)
    uint8 constant DINGSAN = 30; // 丁三 (1,2)
    uint8 constant ERSI = 31; // 二四 (2,4)

    function setUp() public {
        rules = new PaiGowV2Harness();
    }

    function _wins(uint8 p0, uint8 p1, uint8 b0, uint8 b1) internal view returns (bool) {
        return rules.playerWins([p0, p1, b0, b1]);
    }

    // Outcome of every one of the 215,760 deals, checked against the prototype
    // itself: its paiGow chunk (compare function u, settle function w) was run under node
    // over the same enumeration (player i < j, then banker k < l from the rest, ids in deck
    // order), one byte per deal (2 player wins, 1 tie -> banker, 0 banker wins), sha256'd
    // per player first tile i. A mismatch names the segment to look at. Split in four
    // tests to stay under the per-test gas limit.
    function _golden(uint256 i) internal pure returns (bytes32) {
        bytes32[31] memory golden = [
            bytes32(hex"280876691cb1e31c6fa724176bb199d07dab5a94fe81dafe4e5fa8c3cf56adc4"), // 0
            hex"0f8919a17de7bda959afa47f7a5eb99c334780f4afdae4341fa844f5440aeb65", // 1
            hex"a3a82f045e9112cf3b2d039df45ecf4e1b8c7510e041f8453f25c339a4ba38ec", // 2
            hex"039ec016505360c9431e73abc3d3836ee4576d3abae53d17768663303c23f25f", // 3
            hex"5f891acbb863d024529e04a78e7ecf004eec304f527547b69b05f3a46cf7b973", // 4
            hex"c76a27a7a364bdc8565b45b0b7d021ce0ff668d3919c68eb3bd5327e8dd6e348", // 5
            hex"4a4130591cd3a85f921cf968c61bd6172aa28bc2a763b1fd841ef6fdef3389fe", // 6
            hex"203b5de8dce4311db4a9e3901d182d9310a7889cee4308600890192af94b381d", // 7
            hex"88b437e25a5be23422c38b6a5eb9c994d50147a9520e431a10dae7d6b73ca1c6", // 8
            hex"687cfff17f473e84a010ad92e8f6e40c047ad07b96a1c00625e0d52ad8c49202", // 9
            hex"f0042550546a8efa3d0a4b87b0375ca7777515ff565d54a1e8fd58d9478617dc", // 10
            hex"874c211d093278e02c23b6e718d20e10796d8e00d44c23a6c050caeb7649825c", // 11
            hex"cebfe0958cbaf41a8715d274c22252db6450ee8d98ac96026357a883064cf794", // 12
            hex"88318c4992dccc458e8fcea3d42bbd27e2190b9ffa903c1a31abebe3b82bd36c", // 13
            hex"275e2fbb1318a7304cfe7eecf64540a58a4fd2f6e0c030df23b27c36d25350e5", // 14
            hex"0f4f926228872eeabf32f7497b96c144b74b76f89b120e39f1d2d21196a2b01d", // 15
            hex"4c34102e1ef768ce74f648a96af48ac187f2e09bfa5cdc4242a9c60a1e6db4eb", // 16
            hex"58b71f9ded57b0a864f074a01b79e399b761a73d4d3b9cad7244f3ffa0b73714", // 17
            hex"c5078dae08d84d9b0fb5afea811447b56ab37e7d99351d5d1f960f8a949e8bf9", // 18
            hex"9679d74743023834b574dfc6b6841112e7d533b5f09f3f6086f3a03a6855a798", // 19
            hex"4103994708ca43882fece394e5a6b9a57a7c1783ab366c5f3f788cc718826ff1", // 20
            hex"7e545a422e3f7952b3b2a88104ed7343410f5f55ebfb0a3b59f157e6a7d37630", // 21
            hex"0ad5241fe18428c3089988554dd875614fbd7f2e61688b31833eec7801d4babf", // 22
            hex"30c9f2d1e2d71cba2d6c7662e0017fb38805b954b87e2a521360cf2af4e54498", // 23
            hex"a024d0de50034c9aa80117208824e1c7b759589617522b59a28b92b08411bc7e", // 24
            hex"511b77651faa6ce438fd09053112b8b9f62ebba25b2ad07b81bf2fbb2fa632d0", // 25
            hex"ce48836dd4ccb352a184ea1afafe64d24790b6bd112a4358883ed2a5a546cb7d", // 26
            hex"28818a55e254a8c66fc714dfeee819445f9ea99a797973b5e773bf2466fb1782", // 27
            hex"af35f7c6f246ea1dd61c7d9c8618946691d3512f345d67c2b3161ad583799634", // 28
            hex"9b50f859424d8ae357c029b166be1945ba805edae08f255785d0539838427940", // 29
            hex"a6bcd7817525ddeb21a96135878e25c8e606b0519d81ea43eccd6177cbd5ca46" // 30
        ];
        return golden[i];
    }

    function _scores() internal view returns (uint16[32][32] memory score) {
        for (uint256 i = 0; i < 32; i++) {
            for (uint256 j = i + 1; j < 32; j++) {
                score[i][j] = rules.handScore(uint8(i), uint8(j));
                score[j][i] = score[i][j];
            }
        }
    }

    // Segments [from, to): every deal's playerWins() against the prototype's outcome.
    function _checkSegments(uint256 from, uint256 to) internal view {
        uint16[32][32] memory score = _scores();
        // One buffer for every segment: fresh allocations would grow memory quadratically.
        bytes memory out = new bytes(31 * 30 * 29 / 2);
        for (uint256 i = from; i < to; i++) {
            uint256 n;
            for (uint256 j = i + 1; j < 32; j++) {
                for (uint256 k = 0; k < 32; k++) {
                    if (k == i || k == j) continue;
                    for (uint256 m = k + 1; m < 32; m++) {
                        if (m == i || m == j) continue;
                        bool won = rules.playerWins([uint8(i), uint8(j), uint8(k), uint8(m)]);
                        uint16 ps = score[i][j];
                        uint16 bs = score[k][m];
                        assertEq(won, ps > bs);
                        out[n++] = bytes1(won ? 2 : ps == bs ? 1 : 0);
                    }
                }
            }
            assembly {
                mstore(out, n)
            }
            assertEq(sha256(out), _golden(i), string.concat("segment ", vm.toString(i)));
        }
    }

    function test_AllDeals_MatchPrototype_0() public view {
        _checkSegments(0, 2);
    }

    function test_AllDeals_MatchPrototype_1() public view {
        _checkSegments(2, 4);
    }

    function test_AllDeals_MatchPrototype_2() public view {
        _checkSegments(4, 6);
    }

    function test_AllDeals_MatchPrototype_3() public view {
        _checkSegments(6, 9);
    }

    function test_AllDeals_MatchPrototype_4() public view {
        _checkSegments(9, 12);
    }

    function test_AllDeals_MatchPrototype_5() public view {
        _checkSegments(12, 16);
    }

    function test_AllDeals_MatchPrototype_6() public view {
        _checkSegments(16, 21);
    }

    function test_AllDeals_MatchPrototype_7() public view {
        _checkSegments(21, 31);
    }

    // Win / loss / tie counts over all deals (the house edge's inputs, see PaiGowV2Impl).
    function test_AllDeals_Counts() public view {
        uint16[32][32] memory score = _scores();
        uint256 w;
        uint256 l;
        uint256 t;
        for (uint256 i = 0; i < 32; i++) {
            for (uint256 j = i + 1; j < 32; j++) {
                for (uint256 k = 0; k < 32; k++) {
                    if (k == i || k == j) continue;
                    for (uint256 m = k + 1; m < 32; m++) {
                        if (m == i || m == j) continue;
                        if (score[i][j] > score[k][m]) w++;
                        else if (score[i][j] == score[k][m]) t++;
                        else l++;
                    }
                }
            }
        }
        assertEq(w, 106_736);
        assertEq(l, 106_736);
        assertEq(t, 2_288);
        // House edge at 2x: 1 - 2W/N = 143/13485 ≈ 1.06%; fair multiplier N/W, floored.
        assertEq(w + l + t, 215_760);
        assertEq(rules.fairMultiplierBps(), 215_760 * 10_000 / w);
    }

    // The worked examples of the prototype's rules page.
    function test_PrototypeExamples() public view {
        // 天 + 長三 = 18 -> 8; 地 + 高腳七 = 9 -> 9: the 9 wins.
        assertEq(rules.handScore(TIAN, CHANGSAN), 8 * 16 + 15);
        assertEq(rules.handScore(DI, GAOJIAOQI), 9 * 16 + 14);
        assertTrue(_wins(DI, GAOJIAOQI, TIAN, CHANGSAN));
        assertFalse(_wins(TIAN, CHANGSAN, DI, GAOJIAOQI));
        // A 天 pair beats any 9.
        assertTrue(_wins(TIAN, TIAN + 1, DI, GAOJIAOQI));
        // Both 8: top tile 天 (天 + 長三) beats top tile 地 (地 + 銅錘六 = 2 + 6).
        assertEq(rules.handScore(DI, TONGCHUILIU), 8 * 16 + 14);
        assertTrue(_wins(TIAN, CHANGSAN, DI, TONGCHUILIU));
        assertFalse(_wins(DI, TONGCHUILIU, TIAN, CHANGSAN));
        // Same top tile and points: no second-tile comparison, the banker wins either way.
        // 天 + 長三 (12 + 6) vs 天 + 銅錘六 (12 + 6): both 8 with 天 on top.
        assertEq(rules.handScore(TIAN, CHANGSAN), rules.handScore(TIAN + 1, TONGCHUILIU));
        assertFalse(_wins(TIAN, CHANGSAN, TIAN + 1, TONGCHUILIU));
        assertFalse(_wins(TIAN + 1, TONGCHUILIU, TIAN, CHANGSAN));
    }

    function test_Pairs() public view {
        // 至尊寶 beats every pair; pairs rank 天 > 地 > ... > 雜五; any pair beats any 9.
        assertEq(rules.handScore(DINGSAN, ERSI), 256 + 16);
        assertEq(rules.handScore(TIAN, TIAN + 1), 256 + 15);
        assertEq(rules.handScore(TONGCHUILIU, TONGCHUILIU + 1), 256 + 5);
        // 雜 pairs are the two different tiles of one name.
        assertEq(rules.handScore(ZAJIU_36, ZAJIU_45), 256 + 4);
        assertEq(rules.handScore(ZAWU_14, ZAWU_23), 256 + 1);
        assertTrue(_wins(DINGSAN, ERSI, TIAN, TIAN + 1));
        assertTrue(_wins(TIAN, TIAN + 1, DI, DI + 1));
        assertTrue(_wins(ZAWU_14, ZAWU_23, DI, GAOJIAOQI));
        assertFalse(_wins(DI, GAOJIAOQI, ZAWU_14, ZAWU_23));
        // 雜九 (3,6) with 雜八 (2,6) is no pair: 9 + 8 = 17 -> 7, top tile rank 4.
        assertEq(rules.handScore(ZAJIU_36, ZABA_26), 7 * 16 + 4);
        // 天 with 地 is no pair: 12 + 2 = 14 -> 4 (天九王 and the like do not exist here).
        assertEq(rules.handScore(TIAN, DI), 4 * 16 + 15);
    }

    function test_SupremeCountsThreeOrSix() public view {
        // 丁三 + 天: 3 + 12 = 5 or 6 + 12 = 8 -> 8, top tile 天.
        assertEq(rules.handScore(DINGSAN, TIAN), 8 * 16 + 15);
        // 二四 + 梅 (10): 3 or 6 -> 6.
        assertEq(rules.handScore(ERSI, MEI), 6 * 16 + 11);
        // 二四 + 雜五 (5): 8 or 1 -> 8. 丁三 + 雜五 too: whichever tile, it is 3 or 6.
        assertEq(rules.handScore(ERSI, ZAWU_14), 8 * 16 + 1);
        assertEq(rules.handScore(DINGSAN, ZAWU_14), 8 * 16 + 1);
        // 丁三 + 長三 (6): 9 or 2 -> 9; 丁三 + 和 (4): 7 or 0 -> 7.
        assertEq(rules.handScore(DINGSAN, CHANGSAN), 9 * 16 + 10);
        assertEq(rules.handScore(DINGSAN, HE), 7 * 16 + 12);
        // 二四 + 人 (8): 1 or 4 -> 4. 二四 + 地 (2): 5 or 8 -> 8.
        assertEq(rules.handScore(ERSI, REN), 4 * 16 + 13);
        assertEq(rules.handScore(ERSI, DI), 8 * 16 + 14);
        // Order inside a hand never matters.
        assertEq(rules.handScore(TIAN, DINGSAN), rules.handScore(DINGSAN, TIAN));
    }

    function test_ZeroPointsAlwaysBanker() public view {
        // 地 + 人 = 2 + 8 -> 0; 板凳 + 銅錘六 = 4 + 6 -> 0.
        assertEq(rules.handScore(DI, REN), 0);
        assertEq(rules.handScore(BANDENG, TONGCHUILIU), 0);
        // 0 vs 0: banker, even though the player's top tile (地) outranks the banker's (板凳).
        assertFalse(_wins(DI, REN, BANDENG, TONGCHUILIU));
        assertFalse(_wins(BANDENG, TONGCHUILIU, DI, REN));
        // The top tile only breaks ties between equal non-zero points.
        assertEq(rules.handScore(ZAWU_14, BANDENG + 1), 9 * 16 + 9);
        assertEq(rules.handScore(ZAQI_34, HONGTOUSHI), 7 * 16 + 7);
        // Any non-zero points beat 0: 雜五 + 雜七 = 5 + 7 -> 2.
        assertTrue(_wins(ZAWU_14, ZAQI_34, DI, REN));
    }

    function test_EqualPointsHigherTopTile() public view {
        // Both 9: 地 + 高腳七 (top 地, 14) vs 和 + 雜五 (4 + 5, top 和, 12).
        assertEq(rules.handScore(HE, ZAWU_23), 9 * 16 + 12);
        assertTrue(_wins(DI, GAOJIAOQI, HE, ZAWU_23));
        assertFalse(_wins(HE, ZAWU_23, DI, GAOJIAOQI));
        // 雜 tiles of one name share a rank: (3,6) and (4,5) are equal top tiles.
        // 雜九 (3,6) + 雜五 (1,4) = 14 -> 4; 雜九 (4,5) + 雜五 (2,3) = 14 -> 4: tie -> banker.
        assertEq(rules.handScore(ZAJIU_36, ZAWU_14), rules.handScore(ZAJIU_45, ZAWU_23));
        assertFalse(_wins(ZAJIU_36, ZAWU_14, ZAJIU_45, ZAWU_23));
        assertFalse(_wins(ZAJIU_45, ZAWU_23, ZAJIU_36, ZAWU_14));
        // 雜七 + 雜八 = 7 + 8 -> 5, top tile 雜八 (rank 3).
        assertEq(rules.handScore(ZAQI_25, ZABA_35), 5 * 16 + 3);
    }

    function test_InvalidTilesRevert() public {
        vm.expectRevert(PaiGowV2Impl.InvalidTile.selector);
        rules.handScore(32, 0);
        vm.expectRevert(PaiGowV2Impl.InvalidTile.selector);
        rules.handScore(5, 5);
        vm.expectRevert(PaiGowV2Impl.InvalidTile.selector);
        rules.playerWins([uint8(0), 1, 2, 0]);
        vm.expectRevert(PaiGowV2Impl.InvalidTile.selector);
        rules.playerWins([uint8(0), 1, 2, 40]);
    }

    // ========== dealing ==========

    // Reference deal: remove the picked tile from an explicit deck list.
    function _referenceDeal(uint256 h) internal pure returns (uint8[4] memory tiles) {
        uint8[] memory deck = new uint8[](32);
        for (uint256 i = 0; i < 32; i++) {
            deck[i] = uint8(i);
        }
        uint256 left = 32;
        for (uint256 i = 0; i < 4; i++) {
            uint256 k = h % left;
            h /= left;
            tiles[i] = deck[k];
            for (uint256 j = k; j + 1 < left; j++) {
                deck[j] = deck[j + 1];
            }
            left--;
        }
    }

    // The deal reads the hash as mixed-radix digits (32, 31, 30, 29) choosing among the
    // remaining tiles: a bijection from digit tuples to ordered deals, so every deal is
    // equally likely up to the ~2^-251 bias of h % n.
    function testFuzz_DealMatchesReference(uint256 h) public view {
        uint8[4] memory got = rules.dealFromHash(h);
        uint8[4] memory want = _referenceDeal(h);
        for (uint256 i = 0; i < 4; i++) {
            assertEq(got[i], want[i]);
        }
    }

    function testFuzz_ComputeTilesDistinct(bytes32 entropy) public view {
        uint8[4] memory t = rules.computeTiles(entropy);
        for (uint256 i = 0; i < 4; i++) {
            assertLt(t[i], 32);
            for (uint256 j = 0; j < i; j++) {
                assertTrue(t[i] != t[j]);
            }
        }
        assertEq(
            abi.encode(t),
            abi.encode(rules.dealFromHash(uint256(keccak256(abi.encodePacked(rules.RESULT_DOMAIN(), entropy)))))
        );
    }

    // The extremes of every digit: h = 0 deals the four lowest ids; the largest digits
    // (31, 30, 29, 28 -> always the last remaining tile) deal 31, 30, 29, 28.
    function test_DealDigitExtremes() public view {
        assertEq(abi.encode(rules.dealFromHash(0)), abi.encode([uint8(0), 1, 2, 3]));
        uint256 h = 31 + 32 * (30 + 31 * (29 + 30 * 28));
        assertEq(abi.encode(rules.dealFromHash(h)), abi.encode([uint8(31), 30, 29, 28]));
        // Digits (1, 0, 0, 0): tile 1, then 0, 2, 3.
        assertEq(abi.encode(rules.dealFromHash(1)), abi.encode([uint8(1), 0, 2, 3]));
    }

    // Light sanity check on the hash-to-deal path: over 3,200 entropies each tile lands in
    // each seat about 100 times. Not a proof of uniformity (the bijection above is).
    function test_DealSpread() public view {
        uint256[32][4] memory seen;
        for (uint256 i = 0; i < 3_200; i++) {
            uint8[4] memory t = rules.computeTiles(keccak256(abi.encode(i)));
            for (uint256 s = 0; s < 4; s++) {
                seen[s][t[s]]++;
            }
        }
        for (uint256 s = 0; s < 4; s++) {
            for (uint256 id = 0; id < 32; id++) {
                assertGt(seen[s][id], 55);
                assertLt(seen[s][id], 150);
            }
        }
    }
}

// ========== game ==========

contract PaiGowV2Test is PaiGowV2Base {
    function setUp() public {
        _deploy();
    }

    // ========== helpers ==========

    // An entropy under which the player hand wins (or loses).
    function _entropyFor(bool playerWin) internal view returns (bytes32 e) {
        for (uint256 i = 0;; i++) {
            e = keccak256(abi.encode("entropy", i));
            if (game.playerWins(game.computeTiles(e)) == playerWin) return e;
        }
    }

    function _next() internal view returns (uint256) {
        return game.roundCount() + 1;
    }

    function _bet(address who, uint256 roundId, uint256 amount) internal returns (uint256) {
        vm.prank(who);
        return game.placeBet(roundId, address(token), amount);
    }

    function _betNative(address who, uint256 roundId, uint256 amount) internal returns (uint256) {
        vm.prank(who);
        return game.placeBet{value: amount}(roundId, NATIVE, amount);
    }

    // Locks (at betDeadline if earlier) and mines the next block with hash(lockBlock) = e.
    function _lock(uint256 id, bytes32 e) internal {
        IPaiGowV2.RoundView memory r = game.getRound(id);
        if (r.lockBlock == 0) {
            if (block.timestamp < r.betDeadline) vm.warp(r.betDeadline);
            game.lock(id);
            r.lockBlock = uint64(block.number);
        }
        vm.roll(block.number + 1);
        vm.setBlockhash(r.lockBlock, e);
    }

    // Locks if needed and reveals at revealTime (or now if later) with the given outcome.
    function _reveal(uint256 id, bool playerWin) internal {
        _lock(id, _entropyFor(playerWin));
        uint64 revealTime = game.getRound(id).revealTime;
        if (block.timestamp < revealTime) vm.warp(revealTime);
        game.reveal(id);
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

    // ========== init / version ==========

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
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setAccessMode(true, true);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setAccessList(ACCESS_ALLOWLIST, new address[](1), true);
        vm.stopPrank();
    }

    // Lists only gate new bets: a bet placed before its player was shut out still
    // locks, reveals and is claimed by the player; denylist beats allowlist.
    function test_Access_GatesBetsNotExits() public {
        uint256 id = _next();
        uint256 aliceBet = _bet(alice, id, STAKE);

        _accessSet(ACCESS_ALLOWLIST, bob, true);
        _accessSet(ACCESS_ALLOWLIST, carol, true);
        _accessSet(ACCESS_DENYLIST, carol, true);
        vm.prank(owner);
        game.setAccessMode(true, true);

        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, alice));
        _bet(alice, id, STAKE);
        vm.expectRevert(abi.encodeWithSelector(PlayerAccessV2.PlayerNotAllowed.selector, carol));
        _bet(carol, id, STAKE);
        _bet(bob, id, STAKE);

        _reveal(id, true);
        uint256 before = token.balanceOf(alice);
        vm.prank(alice);
        assertEq(_claim(aliceBet), 1);
        assertGt(token.balanceOf(alice), before);

        // Switches off: everyone may bet again, lists kept.
        vm.prank(owner);
        game.setAccessMode(false, false);
        _bet(carol, _next(), STAKE);
        (bool denied,) = game.accessListed(carol);
        assertTrue(denied);
    }

    function test_InitializeDefaults() public {
        assertEq(game.multiplierBps(), 20_000);
        assertEq(game.fairMultiplierBps(), 20_214);
        assertEq(game.roundDuration(), 30);
        assertEq(game.betCutoff(), 5);
        assertEq(game.roundCount(), 0);
        assertFalse(game.isPaused());
        vm.expectRevert(PaiGowV2Impl.AlreadyInitialized.selector);
        game.initialize();
    }

    function test_Version() public view {
        (bytes32 id, uint16 major, uint16 minor, uint16 patch) = game.version();
        assertEq(id, keccak256("game.pai-gow"));
        assertEq(id, PAI_GOW_GAME_ID);
        assertEq(abi.encode(major, minor, patch), abi.encode(uint16(1), uint16(3), uint16(0)));
    }

    // GameRouterV2 keeps a pai gow router on pai gow impls (SPEC §5.3).
    function test_Router_RejectsOtherGame() public {
        SicBoV2Impl sicBo = new SicBoV2Impl(address(new SicBoV2Ext()));
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(
                GameRouterV2.IncompatibleImplementation.selector, PAI_GOW_GAME_ID, keccak256("game.sic-bo")
            )
        );
        router.upgradeTo(address(sicBo));
        PaiGowV2Impl next = new PaiGowV2Impl();
        vm.prank(owner);
        router.upgradeTo(address(next));
        assertEq(router.implementation(), address(next));
    }

    // ========== opening rounds ==========

    function test_VirtualRound_SlidesAndIsNotStored() public {
        (IPaiGowV2.RoundView memory r, bool open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 1);
        assertEq(uint8(r.status), uint8(RoundStatus.Open));
        assertEq(r.revealTime, block.timestamp + 30);
        assertEq(r.betDeadline, block.timestamp + 25);
        vm.warp(block.timestamp + 100);
        (r,) = game.getCurrentRound();
        assertEq(r.revealTime, block.timestamp + 30);
        vm.expectRevert(PaiGowV2Impl.RoundNotFound.selector);
        game.getRound(1);
    }

    function test_FirstBet_OpensRound() public {
        uint64 revealTime = uint64(block.timestamp + 30);
        vm.expectEmit(address(game));
        emit IPaiGowV2.RoundOpened(1, revealTime - 5, revealTime);
        vm.expectEmit(address(game));
        emit IPaiGowV2.BetPlaced(1, 1, alice, address(token), STAKE, 2 * STAKE);
        uint256 betId = _bet(alice, 1, STAKE);
        assertEq(betId, 1);
        IPaiGowV2.RoundView memory r = game.getRound(1);
        assertEq(r.betCount, 1);
        assertEq(r.revealTime, revealTime);
        assertEq(game.reservedLiquidity(address(token)), 2 * STAKE);
        assertEq(game.availableLiquidity(address(token)), HOUSE - STAKE);
        IPaiGowV2.BetView memory b = game.getBet(1);
        assertEq(b.payout, 2 * STAKE);
        assertEq(uint8(b.outcome), uint8(BetOutcome.Pending));
        _assertSolvent(address(token));
    }

    function test_SameBlock_SecondBetJoins() public {
        _bet(alice, 1, STAKE);
        _bet(bob, 1, STAKE);
        assertEq(game.roundCount(), 1);
        assertEq(game.getRound(1).betCount, 2);
        assertEq(game.reservedLiquidity(address(token)), 4 * STAKE);
    }

    function test_WrongId_Reverts() public {
        vm.prank(alice);
        vm.expectRevert(PaiGowV2Impl.RoundNotFound.selector);
        game.placeBet(2, address(token), STAKE);
        _bet(alice, 1, STAKE);
        // Round 1 takes bets: 2 cannot open yet.
        vm.prank(bob);
        vm.expectRevert(PaiGowV2Impl.RoundNotFound.selector);
        game.placeBet(2, address(token), STAKE);
        // Closed round.
        vm.warp(game.getRound(1).betDeadline);
        vm.prank(bob);
        vm.expectRevert(PaiGowV2Impl.BettingClosed.selector);
        game.placeBet(1, address(token), STAKE);
        _bet(bob, 2, STAKE);
        assertEq(game.roundCount(), 2);
    }

    function test_InvalidBetRevertsWithoutOpening() public {
        vm.startPrank(alice);
        vm.expectRevert(PaiGowV2Impl.InvalidAmount.selector);
        game.placeBet(1, address(token), 0);
        vm.expectRevert(abi.encodeWithSelector(PaiGowV2Impl.TokenNotAllowed.selector, address(0xdead)));
        game.placeBet(1, address(0xdead), STAKE);
        vm.expectRevert(PaiGowV2Impl.InvalidValue.selector);
        game.placeBet{value: 1}(1, address(token), STAKE);
        vm.expectRevert(PaiGowV2Impl.InvalidValue.selector);
        game.placeBet{value: 1 ether - 1}(1, NATIVE, 1 ether);
        vm.stopPrank();
        assertEq(game.roundCount(), 0);
    }

    function test_BetLimits() public {
        vm.prank(owner);
        game.setBetLimits(address(token), 10e6, 200e6);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(PaiGowV2Impl.BetBelowMin.selector, 10e6));
        game.placeBet(1, address(token), 10e6 - 1);
        vm.expectRevert(abi.encodeWithSelector(PaiGowV2Impl.BetAboveMax.selector, 200e6));
        game.placeBet(1, address(token), 200e6 + 1);
        game.placeBet(1, address(token), 10e6);
        game.placeBet(1, address(token), 200e6);
        vm.stopPrank();
        assertEq(game.maxBetAmount(1, address(token)), 200e6);
        vm.prank(owner);
        vm.expectRevert(PaiGowV2Impl.InvalidBetLimits.selector);
        game.setBetLimits(address(token), 2, 1);
    }

    function test_NewRoundWhilePreviousUnrevealed() public {
        _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).betDeadline);
        _bet(bob, 2, STAKE); // locks round 1 on the way
        assertTrue(game.getRound(1).lockBlock != 0);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Open));
        assertEq(game.getOpenRounds().length, 2);
    }

    // ========== lock / reveal ==========

    function test_Lock_NoDeadline() public {
        _bet(alice, 1, STAKE);
        vm.expectRevert(PaiGowV2Impl.BettingStillOpen.selector);
        game.lock(1);
        vm.warp(block.timestamp + 365 days);
        vm.expectEmit(address(game));
        emit IPaiGowV2.RoundLocked(1, block.number);
        game.lock(1);
        vm.expectRevert(PaiGowV2Impl.AlreadyLocked.selector);
        game.lock(1);
        vm.expectRevert(PaiGowV2Impl.RoundNotFound.selector);
        game.lock(2);
    }

    function test_Reveal_Rules() public {
        _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).revealTime);
        vm.expectRevert(PaiGowV2Impl.NotLocked.selector);
        game.reveal(1);
        game.lock(1);
        // Same block: the lock block's hash does not exist yet.
        vm.expectRevert(PaiGowV2Impl.EntropyUnavailable.selector);
        game.reveal(1);
        vm.roll(block.number + 1);
        bytes32 e = blockhash(block.number - 1);
        uint8[4] memory tiles = game.computeTiles(e);
        vm.expectEmit(address(game));
        emit IPaiGowV2.RoundRevealed(1, e, tiles, game.playerWins(tiles));
        game.reveal(1);
        IPaiGowV2.RoundView memory r = game.getRound(1);
        assertEq(r.entropy, e);
        assertEq(abi.encode(r.tiles), abi.encode(tiles));
        assertEq(r.playerScore, game.handScore(tiles[0], tiles[1]));
        assertEq(r.bankerScore, game.handScore(tiles[2], tiles[3]));
        assertEq(r.playerWins, r.playerScore > r.bankerScore);
        vm.expectRevert(PaiGowV2Impl.RoundNotOpen.selector);
        game.reveal(1);
    }

    function test_Reveal_TooEarly() public {
        _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).betDeadline);
        game.lock(1);
        vm.roll(block.number + 1);
        vm.expectRevert(PaiGowV2Impl.RevealTooEarly.selector);
        game.reveal(1);
        vm.warp(game.getRound(1).revealTime);
        game.reveal(1);
    }

    // ========== settlement ==========

    function test_Win_PaysDouble() public {
        uint256 a = _bet(alice, 1, STAKE);
        uint256 b = _bet(bob, 1, 3 * STAKE);
        _reveal(1, true);
        IPaiGowV2.RoundView memory r = game.getRound(1);
        assertTrue(r.playerWins);
        assertEq(r.owedBets, 2);
        assertEq(game.reservedLiquidity(address(token)), 8 * STAKE);
        IPaiGowV2.BetView memory v = game.getBet(a);
        assertEq(uint8(v.outcome), uint8(BetOutcome.Won));
        assertTrue(v.claimable);
        assertEq(v.claimAmount, 2 * STAKE);

        uint256 before = token.balanceOf(alice);
        // Anyone may claim; the money goes to the player.
        vm.prank(carol);
        vm.expectEmit(address(game));
        emit IPaiGowV2.BetClaimed(a, 1, alice, 2 * STAKE);
        assertEq(_claim(a), 1);
        assertEq(token.balanceOf(alice) - before, 2 * STAKE);
        assertEq(_claim(a), 0); // already claimed
        assertEq(game.getRound(1).owedBets, 1);

        before = token.balanceOf(bob);
        _claim(b);
        assertEq(token.balanceOf(bob) - before, 6 * STAKE);
        assertEq(game.reservedLiquidity(address(token)), 0);
        assertEq(game.roundReserved(1, address(token)), 0);
        // The house paid 4 * STAKE net.
        assertEq(game.availableLiquidity(address(token)), HOUSE - 4 * STAKE);
        _assertSolvent(address(token));
    }

    function test_Lose_HouseKeepsStake() public {
        uint256 a = _bet(alice, 1, STAKE);
        _reveal(1, false);
        assertFalse(game.getRound(1).playerWins);
        assertEq(game.getRound(1).owedBets, 0);
        assertEq(uint8(game.getBet(a).outcome), uint8(BetOutcome.Lost));
        assertEq(_claim(a), 0);
        assertEq(game.reservedLiquidity(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE + STAKE);
        _assertSolvent(address(token));
    }

    function test_Native_WinAndLose() public {
        uint256 a = _betNative(alice, 1, 1 ether);
        _reveal(1, true);
        uint256 before = alice.balance;
        _claim(a);
        assertEq(alice.balance - before, 2 ether);
        _betNative(bob, 2, 1 ether);
        _reveal(2, false);
        assertEq(game.availableLiquidity(NATIVE), HOUSE_NATIVE);
        _assertSolvent(NATIVE);
    }

    // Mixed tokens in one round: each token reserves and releases on its own.
    function test_TwoTokensOneRound() public {
        uint256 a = _bet(alice, 1, STAKE);
        uint256 b = _betNative(bob, 1, 1 ether);
        assertEq(game.reservedLiquidity(NATIVE), 2 ether);
        _reveal(1, true);
        uint256[] memory ids = new uint256[](2);
        ids[0] = a;
        ids[1] = b;
        assertEq(game.claim(ids), 2);
        assertEq(game.reservedLiquidity(NATIVE), 0);
        assertEq(game.reservedLiquidity(address(token)), 0);
        _assertSolvent(NATIVE);
        _assertSolvent(address(token));
    }

    // A new multiplier applies to new bets only; bounded by fair odds.
    function test_Multiplier() public {
        uint256 a = _bet(alice, 1, STAKE);
        vm.startPrank(owner);
        vm.expectRevert(PaiGowV2Impl.InvalidMultiplier.selector);
        game.setMultiplierBps(20_215);
        vm.expectRevert(PaiGowV2Impl.InvalidMultiplier.selector);
        game.setMultiplierBps(10_000);
        game.setMultiplierBps(20_214);
        vm.expectEmit(address(game));
        emit IPaiGowV2.MultiplierUpdated(19_500);
        game.setMultiplierBps(19_500);
        vm.stopPrank();
        uint256 b = _bet(bob, 1, STAKE);
        assertEq(game.getBet(a).payout, 2 * STAKE);
        assertEq(game.getBet(b).payout, STAKE * 195 / 100);
        assertEq(game.reservedLiquidity(address(token)), 2 * STAKE + STAKE * 195 / 100);
        _reveal(1, true);
        uint256 before = token.balanceOf(bob);
        _claim(b);
        assertEq(token.balanceOf(bob) - before, STAKE * 195 / 100);
    }

    // ========== house rake (SPEC D21) ==========

    function _setRake(address t, uint16 bps) internal {
        vm.prank(owner);
        game.setRakeBps(t, bps);
    }

    function test_Rake_OwnerOnlyAndCapped() public {
        assertEq(game.rakeBps(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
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
        uint256 betId = _bet(alice, 1, STAKE);
        uint256 net = STAKE + STAKE * 95 / 100;
        assertEq(game.getBet(betId).payout, net);
        assertEq(game.rakeOf(betId), STAKE * 5 / 100);
        assertEq(game.reservedLiquidity(address(token)), net);
        _reveal(1, true);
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

    function test_Rake_LoserNotCounted() public {
        _setRake(address(token), 500);
        uint256 betId = _bet(alice, 1, STAKE);
        _reveal(1, false);
        assertEq(_claim(betId), 0);
        assertEq(game.rakeTotal(address(token)), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE + STAKE);
    }

    // The rate is locked into each bet: changing it later changes neither payout nor rake.
    function test_Rake_LockedAtBetTime() public {
        uint256 before0 = _bet(alice, 1, STAKE);
        _setRake(address(token), 1_000);
        uint256 raked = _bet(bob, 1, STAKE);
        _setRake(address(token), 0);
        assertEq(game.getBet(before0).payout, 2 * STAKE);
        assertEq(game.rakeOf(before0), 0);
        assertEq(game.getBet(raked).payout, STAKE + STAKE * 9 / 10);
        assertEq(game.rakeOf(raked), STAKE / 10);
        _reveal(1, true);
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
        vm.prank(owner);
        game.setMultiplierBps(19_400);
        _setRake(address(token), 1_234);
        _bet(bob, 1, STAKE);
        uint256 m = HouseRakeLib.netMultiplier(19_400, 1_234);
        uint256 free = game.availableLiquidity(address(token));
        uint256 maxAmt = game.maxBetAmount(1, address(token));
        assertGt(maxAmt, free * 10_000 / 9_400, "raked bets need less house money");
        assertEq(maxAmt, ((free + 1) * 10_000 - 1) / (m - 10_000));
        vm.prank(alice);
        vm.expectRevert();
        game.placeBet(1, address(token), maxAmt + 1);
        _bet(alice, 1, maxAmt);
        _assertSolvent(address(token));
    }

    // ========== forfeit (hash no longer readable) ==========

    function _assertForfeited(uint256 id, uint256[] memory betIds) internal {
        IPaiGowV2.RoundView memory r = game.getRound(id);
        assertEq(uint8(r.status), uint8(RoundStatus.Revealed));
        assertEq(r.entropy, 0);
        assertFalse(r.playerWins);
        assertEq(abi.encode(r.tiles), abi.encode([uint8(0), 0, 0, 0]));
        assertEq(r.playerScore, 0);
        assertEq(r.bankerScore, 0);
        assertEq(r.owedBets, 0);
        for (uint256 i = 0; i < betIds.length; i++) {
            IPaiGowV2.BetView memory b = game.getBet(betIds[i]);
            assertEq(uint8(b.outcome), uint8(BetOutcome.Lost));
            assertFalse(b.claimable);
        }
        assertEq(game.claim(betIds), 0);
        IPaiGowV2.RoundView[] memory recent = game.getRecentResults(1);
        assertEq(recent[0].id, id);
        assertEq(recent[0].entropy, 0);
    }

    // No EIP-2935: blockhash() alone, 256 blocks.
    function test_Forfeit_NoHistory() public {
        uint256[] memory ids = new uint256[](2);
        ids[0] = _bet(alice, 1, STAKE);
        ids[1] = _betNative(bob, 1, 1 ether);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 257);
        vm.expectEmit(address(game));
        emit IPaiGowV2.RoundForfeited(1);
        game.reveal(1);
        assertEq(game.reservedLiquidity(address(token)), 0);
        assertEq(game.reservedLiquidity(NATIVE), 0);
        assertEq(game.availableLiquidity(address(token)), HOUSE + STAKE);
        _assertForfeited(1, ids);
        _assertSolvent(address(token));
    }

    function test_NoHistory_256BlocksStillReveals() public {
        _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        uint256 lockBlock = block.number;
        vm.roll(block.number + 256);
        assertTrue(blockhash(lockBlock) != 0);
        game.reveal(1);
        assertEq(game.getRound(1).entropy, blockhash(lockBlock));
    }

    function test_History_8191Reveals() public {
        vm.etch(HISTORY, type(PaiGowV2MockHistory).runtimeCode);
        _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        uint256 lockBlock = block.number;
        vm.roll(lockBlock + 8191);
        assertEq(blockhash(lockBlock), 0);
        game.reveal(1);
        bytes32 e = keccak256(abi.encode("history", lockBlock));
        assertEq(game.getRound(1).entropy, e);
        assertEq(abi.encode(game.getRound(1).tiles), abi.encode(game.computeTiles(e)));
    }

    function test_History_8192Forfeits() public {
        vm.etch(HISTORY, type(PaiGowV2MockHistory).runtimeCode);
        uint256[] memory ids = new uint256[](1);
        ids[0] = _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 8192);
        game.reveal(1);
        _assertForfeited(1, ids);
    }

    // ========== lazy advance ==========

    function test_Claim_AdvancesRound() public {
        uint256 betId = _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).revealTime);
        vm.expectEmit(address(game));
        emit IPaiGowV2.RoundLocked(1, block.number);
        assertEq(_claim(betId), 0);
        uint256 lockBlock = game.getRound(1).lockBlock;
        assertEq(lockBlock, block.number);
        assertEq(_claim(betId), 0); // same block: nothing more to do yet
        vm.roll(block.number + 1);
        vm.setBlockhash(lockBlock, _entropyFor(true));
        uint256 before = token.balanceOf(alice);
        assertEq(_claim(betId), 1);
        assertEq(token.balanceOf(alice) - before, 2 * STAKE);
    }

    function test_Claim_ForfeitsExpiredRound() public {
        uint256[] memory ids = new uint256[](1);
        ids[0] = _bet(alice, 1, STAKE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 300);
        assertEq(game.claim(ids), 0);
        _assertForfeited(1, ids);
    }

    // Nobody bothers to reveal a round everyone lost: the next bet does.
    function test_PlaceBet_AdvancesAllLoseRound() public {
        uint256 lost = _bet(alice, 1, STAKE);
        _lock(1, _entropyFor(false));
        vm.warp(game.getRound(1).revealTime);
        _bet(bob, 2, STAKE);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        assertEq(uint8(game.getBet(lost).outcome), uint8(BetOutcome.Lost));
        assertEq(game.openHead(), 2);
    }

    // Rounds pile up; placeBet advances at most two and never skips one still waiting.
    function test_PlaceBet_AdvanceLimitAndStop() public {
        vm.startPrank(owner);
        game.setRoundDuration(61);
        game.setBetCutoff(60);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        _bet(alice, 1, STAKE);
        vm.warp(t0 + 1);
        vm.roll(block.number + 1);
        _bet(alice, 2, STAKE); // locks round 1
        assertTrue(game.getRound(1).lockBlock != 0);
        vm.warp(t0 + 2);
        vm.roll(block.number + 1);
        _bet(alice, 3, STAKE);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Open));
        assertEq(game.getRound(2).lockBlock, 0);
        game.lock(2);
        vm.warp(t0 + 3);
        vm.roll(block.number + 1);
        game.lock(3);
        vm.warp(t0 + 100);
        vm.roll(block.number + 1);
        _bet(alice, 4, STAKE);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        assertEq(uint8(game.getRound(2).status), uint8(RoundStatus.Revealed));
        assertEq(uint8(game.getRound(3).status), uint8(RoundStatus.Open));
        assertEq(game.openHead(), 3);
        uint256[] memory due = game.getExpiredRounds();
        assertEq(due.length, 1);
        assertEq(due[0], 3);
    }

    function test_OutOfOrderReveal() public {
        vm.startPrank(owner);
        game.setRoundDuration(61);
        game.setBetCutoff(60);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        _bet(alice, 1, STAKE);
        vm.warp(t0 + 1);
        _bet(alice, 2, STAKE); // locks 1
        vm.warp(t0 + 2);
        game.lock(2);
        vm.roll(block.number + 1);
        vm.warp(t0 + 62);
        game.reveal(2);
        uint256[] memory open = game.getOpenRounds();
        assertEq(open.length, 1);
        assertEq(open[0], 1);
        vm.warp(t0 + 70);
        _bet(bob, 3, STAKE); // reveals 1, skips 2, stops at 3
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        assertEq(game.openHead(), 3);
        assertEq(game.getRecentResults(5).length, 2);
    }

    function test_Expire_IsAdvance() public {
        _bet(alice, 1, STAKE);
        vm.expectRevert(PaiGowV2Impl.RoundNotExpired.selector);
        game.expireRound(1);
        vm.expectRevert(PaiGowV2Impl.RoundNotFound.selector);
        game.expireRound(9);
        vm.warp(game.getRound(1).revealTime);
        assertEq(game.getExpiredRounds().length, 1);
        game.expireRound(1); // lock
        assertEq(game.getExpiredRounds().length, 0);
        uint256[] memory ids = new uint256[](3);
        ids[0] = 1;
        ids[1] = 1;
        ids[2] = 7;
        assertEq(game.expireRounds(ids), 0); // same block
        vm.roll(block.number + 1);
        assertEq(game.expireRounds(ids), 1);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
    }

    // ========== house liquidity (D7) ==========

    function test_D7_NoLiquidity_NoRound() public {
        vm.prank(owner);
        game.withdrawHouse(address(token), HOUSE, owner);
        assertEq(game.maxBetAmount(1, address(token)), 0);
        vm.expectRevert(abi.encodeWithSelector(PaiGowV2Impl.InsufficientLiquidity.selector, 0, STAKE));
        _bet(alice, 1, STAKE);
        assertEq(game.roundCount(), 0);
        // Another token still opens the round.
        _betNative(alice, 1, 1 ether);
        assertEq(game.roundCount(), 1);
    }

    function test_MaxBetAmount() public {
        assertEq(game.maxBetAmount(1, address(token)), HOUSE);
        assertEq(game.maxBetAmount(2, address(token)), 0);
        // Exactly the max fits, one more does not.
        _bet(alice, 1, HOUSE / 2);
        assertEq(game.maxBetAmount(1, address(token)), HOUSE / 2);
        // Reported as the house money free before the bet vs. what the bet needs of it.
        vm.expectRevert(abi.encodeWithSelector(PaiGowV2Impl.InsufficientLiquidity.selector, HOUSE / 2, HOUSE / 2 + 1));
        _bet(bob, 1, HOUSE / 2 + 1);
        _bet(bob, 1, HOUSE / 2);
        assertEq(game.availableLiquidity(address(token)), 0);
        assertEq(game.maxBetAmount(1, address(token)), 0);
        vm.warp(game.getRound(1).betDeadline);
        assertEq(game.maxBetAmount(1, address(token)), 0);
        // At 1.95x a bet needs only 0.95x of house money.
        vm.prank(owner);
        game.setMultiplierBps(19_500);
        vm.prank(owner);
        game.fundHouse(address(token), 95e6);
        // floor(0.95 x) <= 95e6 up to x = 100e6 + 1 (the payout floors in the house's favour).
        assertEq(game.maxBetAmount(2, address(token)), 100e6 + 1);
        _bet(carol, 2, 100e6 + 1);
        assertEq(game.availableLiquidity(address(token)), 0);
    }

    function test_D7_AdvanceReleasesThenOpens() public {
        _bet(alice, 1, HOUSE);
        assertEq(game.availableLiquidity(address(token)), 0);
        _lock(1, _entropyFor(false));
        vm.warp(game.getRound(1).revealTime);
        assertEq(game.maxBetAmount(2, address(token)), 0); // the view does not advance
        _bet(bob, 2, STAKE);
        assertEq(game.roundCount(), 2);
        assertEq(uint8(game.getRound(1).status), uint8(RoundStatus.Revealed));
        _assertSolvent(address(token));
    }

    function test_D7_ForfeitReleasesThenOpens() public {
        _bet(alice, 1, HOUSE);
        vm.warp(game.getRound(1).revealTime);
        game.lock(1);
        vm.roll(block.number + 257);
        _bet(bob, 2, STAKE);
        assertEq(game.getRound(1).entropy, 0);
        assertEq(game.availableLiquidity(address(token)), 2 * HOUSE - STAKE);
    }

    function test_WithdrawHouse_OnlyFreeLiquidity() public {
        _bet(alice, 1, STAKE);
        uint256 available = game.availableLiquidity(address(token));
        assertEq(available, HOUSE - STAKE);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(PaiGowV2Impl.InsufficientLiquidity.selector, available, available + 1));
        game.withdrawHouse(address(token), available + 1, owner);
        vm.prank(alice);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.withdrawHouse(address(token), 1, alice);
        vm.prank(owner);
        game.withdrawHouse(address(token), available, owner);
        _assertSolvent(address(token));
    }

    // ========== payouts ==========

    function test_BlockedWinner_PayoutParked() public {
        uint256 betId = _bet(alice, 1, STAKE);
        _reveal(1, true);
        token.setBlocked(alice, true);
        _claim(betId);
        assertEq(game.pendingWithdrawal(address(token), alice), 2 * STAKE);
        assertEq(game.reservedLiquidity(address(token)), 0);
        _assertSolvent(address(token));
        token.setBlocked(alice, false);
        vm.prank(alice);
        game.withdraw(address(token));
        assertEq(game.pendingWithdrawalTotal(address(token)), 0);
        vm.prank(alice);
        vm.expectRevert(PaiGowV2Impl.NothingToWithdraw.selector);
        game.withdraw(address(token));
    }

    function test_Reentrancy_Blocked() public {
        PaiGowV2Reenterer re = new PaiGowV2Reenterer(game);
        vm.deal(address(re), 1 ether);
        uint256 betId = re.bet(1, 1 ether);
        _reveal(1, true);
        _claim(betId);
        assertTrue(re.reentryFailed());
        assertEq(address(re).balance, 2 ether);
        _assertSolvent(NATIVE);
    }

    // ========== pause / admin / views ==========

    function test_Pause_BlocksBetsNotRounds() public {
        uint256 betId = _bet(alice, 1, STAKE);
        vm.prank(owner);
        game.pause();
        (IPaiGowV2.RoundView memory r, bool open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 1);
        vm.expectRevert(PaiGowV2Impl.GamePaused.selector);
        _bet(bob, 1, STAKE);
        vm.warp(game.getRound(1).betDeadline);
        (r, open) = game.getCurrentRound();
        assertFalse(open);
        assertEq(r.id, 1);
        _reveal(1, true);
        assertEq(_claim(betId), 1);
        vm.startPrank(owner);
        vm.expectRevert(PaiGowV2Impl.GameAlreadyPaused.selector);
        game.pause();
        game.unpause();
        vm.expectRevert(PaiGowV2Impl.GameNotPaused.selector);
        game.unpause();
        vm.stopPrank();
        (r, open) = game.getCurrentRound();
        assertTrue(open);
        assertEq(r.id, 2);
    }

    function test_RoundTiming_NextRoundOnly() public {
        _bet(alice, 1, STAKE);
        uint64 revealTime = game.getRound(1).revealTime;
        vm.startPrank(owner);
        vm.expectRevert(PaiGowV2Impl.InvalidDuration.selector);
        game.setRoundDuration(5); // <= betCutoff
        vm.expectRevert(PaiGowV2Impl.InvalidDuration.selector);
        game.setRoundDuration(1 days + 1);
        vm.expectRevert(PaiGowV2Impl.InvalidBetCutoff.selector);
        game.setBetCutoff(30); // >= roundDuration
        vm.expectRevert(PaiGowV2Impl.InvalidBetCutoff.selector);
        game.setBetCutoff(61);
        game.setRoundDuration(120);
        game.setBetCutoff(20);
        vm.stopPrank();
        assertEq(game.getRound(1).revealTime, revealTime);
        vm.warp(game.getRound(1).betDeadline);
        _bet(bob, 2, STAKE);
        assertEq(game.getRound(2).revealTime, block.timestamp + 120);
        assertEq(game.getRound(2).betDeadline, block.timestamp + 100);
    }

    function test_PlayerBets() public {
        _bet(alice, 1, STAKE);
        _bet(alice, 1, 2 * STAKE);
        assertEq(game.playerBetCount(alice), 2);
        uint256[] memory ids = game.getPlayerBetIds(alice, 0, 10);
        assertEq(ids[0], 2);
        assertEq(ids[1], 1);
        IPaiGowV2.BetView[] memory bets = game.getPlayerBets(alice, 1, 1);
        assertEq(bets[0].id, 1);
        assertEq(game.getPlayerBetIds(alice, 5, 10).length, 0);
        vm.expectRevert(PaiGowV2Impl.BetNotFound.selector);
        game.getBet(3);
    }

    function test_AdminOnlyOwner() public {
        vm.startPrank(alice);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setTokenAllowed(alice, true);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setBetLimits(address(token), 1, 2);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setMultiplierBps(19_000);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setRoundDuration(60);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.setBetCutoff(1);
        vm.expectRevert(PaiGowV2Impl.NotOwner.selector);
        game.pause();
        vm.stopPrank();
    }

    // ========== gas (run with --isolate for per-transaction numbers) ==========

    function _logGas(string memory name) internal view {
        console.log(name, vm.lastCallGas().gasTotalUsed, uint256(int256(vm.lastCallGas().gasRefunded)));
    }

    function test_Gas_Lifecycle() public {
        _bet(alice, 1, STAKE);
        _logGas("paigow.placeBet_open");
        _bet(bob, 1, STAKE);
        _logGas("paigow.placeBet_join");
        vm.warp(game.getRound(1).betDeadline);
        game.lock(1);
        _logGas("paigow.lock");
        vm.roll(block.number + 1);
        vm.setBlockhash(block.number - 1, _entropyFor(true));
        vm.warp(game.getRound(1).revealTime);
        game.reveal(1);
        _logGas("paigow.reveal");
        _claim(1);
        _logGas("paigow.claim_1bet");
    }

    function test_Gas_PlaceBetAdvancesTwoAndOpens() public {
        vm.startPrank(owner);
        game.setRoundDuration(61);
        game.setBetCutoff(60);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        _bet(alice, 1, STAKE);
        _betNative(bob, 1, 1 ether);
        vm.warp(t0 + 1);
        vm.roll(block.number + 1);
        _bet(alice, 2, STAKE);
        _betNative(bob, 2, 1 ether);
        vm.warp(t0 + 2);
        game.lock(2);
        vm.warp(t0 + 100);
        vm.roll(block.number + 1);
        _bet(carol, 3, STAKE);
        _logGas("paigow.placeBet_advance2_open");
        assertEq(uint8(game.getRound(2).status), uint8(RoundStatus.Revealed));
    }
}

// ========== invariants ==========

contract PaiGowV2Handler is Test {
    PaiGowV2Harness game;
    PaiGowV2Token token;
    address[3] actors;
    address constant NATIVE = address(0);

    uint256 public ts;
    uint256 public bn;

    mapping(uint256 => bool) public lockSeen;
    mapping(uint256 => bool) public finalSeen;
    mapping(uint256 => bytes32) public finalState;
    bool public lockBeforeDeadline;
    bool public badEntropy;
    bool public finalChanged;
    uint256 public reveals;
    uint256 public forfeits;
    uint256 public playerWinRounds;
    uint256 public wins;
    uint256 public nativeBets;
    uint256 public liquidityReverts;

    constructor(PaiGowV2Harness game_, PaiGowV2Token token_, address[3] memory actors_) {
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

    function bet(uint256 actorSeed, bool native, uint256 amount, uint8 idMode) external step {
        address who = actors[actorSeed % 3];
        (IPaiGowV2.RoundView memory cur,) = game.getCurrentRound();
        uint256 id = idMode % 8 == 0 ? cur.id + 1 : cur.id; // sometimes a wrong id
        address t = native ? NATIVE : address(token);
        amount = native ? _bound(amount, 0.01 ether, 1 ether) : _bound(amount, 1e6, 300e6);
        vm.prank(who);
        try game.placeBet{value: native ? amount : 0}(id, t, amount) {
            if (native) nativeBets++;
        } catch (bytes memory err) {
            if (bytes4(err) == PaiGowV2Impl.InsufficientLiquidity.selector) liquidityReverts++;
        }
    }

    function lock(uint256 idSeed) external step {
        uint256 n = game.roundCount();
        if (n == 0) return;
        try game.lock(idSeed % n + 1) {} catch {}
    }

    function reveal(uint256 idSeed) external step {
        uint256 n = game.roundCount();
        if (n == 0) return;
        uint256[] memory open = game.getOpenRounds();
        uint256 id = open.length != 0 && idSeed % 4 != 0 ? open[(idSeed >> 8) % open.length] : idSeed % n + 1;
        try game.reveal(id) {} catch {}
    }

    function claim(uint256 seed) external step {
        uint256 n = game.betCount();
        if (n == 0) return;
        uint256[] memory ids = new uint256[](3);
        for (uint256 i = 0; i < 3; i++) {
            ids[i] = uint256(keccak256(abi.encode(seed, i))) % (n + 1);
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

    function rollFar(uint256 blocks) external step {
        if (blocks % 4 != 0) return;
        bn += _bound(blocks >> 2, 257, 400);
        ts += 60;
    }

    function _observe() internal {
        vm.warp(ts);
        vm.roll(bn);
        uint256 n = game.roundCount();
        for (uint256 id = 1; id <= n; id++) {
            IPaiGowV2.RoundView memory r = game.getRound(id);
            if (r.lockBlock != 0 && !lockSeen[id]) {
                lockSeen[id] = true;
                if (r.lockBlock != block.number || block.timestamp < r.betDeadline) lockBeforeDeadline = true;
            }
            bytes32 state = keccak256(abi.encode(r.entropy, r.tiles, r.playerWins));
            if (r.status == RoundStatus.Revealed) {
                if (!finalSeen[id]) {
                    finalSeen[id] = true;
                    finalState[id] = state;
                    if (r.entropy != blockhash(r.lockBlock)) badEntropy = true;
                    if (r.entropy == 0) {
                        forfeits++;
                        if (r.playerWins) badEntropy = true;
                    } else {
                        reveals++;
                        uint8[4] memory t = game.computeTiles(r.entropy);
                        if (keccak256(abi.encode(t)) != keccak256(abi.encode(r.tiles))) badEntropy = true;
                        if (game.playerWins(t) != r.playerWins) badEntropy = true;
                        if (r.playerWins) playerWinRounds++;
                    }
                } else if (state != finalState[id]) {
                    finalChanged = true;
                }
            } else if (finalSeen[id]) {
                finalChanged = true;
            }
        }
    }
}

contract PaiGowV2InvariantTest is PaiGowV2Base {
    PaiGowV2Handler handler;

    function setUp() public {
        _deploy();
        vm.startPrank(owner);
        game.setRoundDuration(40);
        game.setBetCutoff(30);
        game.fundHouse(address(token), 4 * HOUSE);
        // House rake on the token, none on the native coin (SPEC D21): every invariant holds with both.
        game.setRakeBps(address(token), 700);
        vm.stopPrank();
        handler = new PaiGowV2Handler(game, token, [alice, bob, carol]);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 200
    function invariant_DrawGame() public view {
        address[2] memory tokens = [address(token), NATIVE];
        uint256 n = game.roundCount();
        uint256 bets = game.betCount();

        assertFalse(handler.lockBeforeDeadline(), "I3: lock before betDeadline");
        assertFalse(handler.badEntropy(), "entropy / deal mismatch");
        assertFalse(handler.finalChanged(), "I4: final round changed");

        for (uint256 id = 1; id <= n; id++) {
            IPaiGowV2.RoundView memory r = game.getRound(id);
            assertGt(r.betCount, 0, "I5a: empty round");
            if (r.status == RoundStatus.Revealed) assertGt(r.lockBlock, 0);
            if (r.status == RoundStatus.Open) assertEq(r.entropy, 0);
        }

        for (uint256 k = 0; k < 2; k++) {
            address t = tokens[k];
            uint256 bal = t == NATIVE ? address(game).balance : token.balanceOf(address(game));
            assertGe(bal, game.reservedLiquidity(t) + game.pendingWithdrawalTotal(t), "I1: insolvent");

            uint256 sumReserved;
            for (uint256 id = 1; id <= n; id++) {
                uint256 held = game.roundReserved(id, t);
                sumReserved += held;
                IPaiGowV2.RoundView memory r = game.getRound(id);
                uint256 owed;
                uint256[] memory ids = game.getRoundBetIds(id);
                for (uint256 i = 0; i < ids.length; i++) {
                    IPaiGowV2.BetView memory b = game.getBet(ids[i]);
                    if (b.token != t) continue;
                    // Open: every payout reserved (worst case); final: unclaimed winners only.
                    if (r.status == RoundStatus.Open || b.claimable) owed += b.payout;
                }
                assertEq(held, owed, "I5: reservation leak");
            }
            assertEq(sumReserved, game.reservedLiquidity(t), "reserved != sum of rounds");
        }

        for (uint256 b = 1; b <= bets; b++) {
            IPaiGowV2.BetView memory v = game.getBet(b);
            if (v.outcome == BetOutcome.Pending) {
                assertEq(uint8(game.getRound(v.roundId).status), uint8(RoundStatus.Open));
            }
        }
    }

    function afterInvariant() external view {
        console.log("rounds", game.roundCount());
        console.log("reveals", handler.reveals());
        console.log("forfeits", handler.forfeits());
        console.log("player-win rounds", handler.playerWinRounds());
        console.log("wins claimed", handler.wins());
        console.log("native bets", handler.nativeBets());
        console.log("liquidity reverts", handler.liquidityReverts());
    }
}
