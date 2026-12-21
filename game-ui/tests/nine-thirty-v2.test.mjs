import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { ethers } from 'ethers';

function load(relative, dependencies, globals = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require(name) { assert.ok(name in dependencies, name); return dependencies[name]; }, console, ...globals });
  return module.exports;
}

// 庄家抽水的共用模组：ABI、contract 与 useHouseGame 都会 import。
const houseRake = load('../src/web3/houseRake.ts', { ethers: { ethers } });

const ROUTER = '0x1A064701CbB7F572dbF816FD3da6842E297b0EEE';
// 模块在 vm context 里载入，回传阵列的 prototype 与本文件不同，比较前先正规化。
const plain = (value) => Array.from(value, Number);
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const abi = load('../src/web3/nineThirty/abi.ts', { '@/web3/houseRake': houseRake });
const iface = new ethers.utils.Interface(abi.NINE_THIRTY_GAME_ABI);
const contract = load('../src/web3/nineThirty/contract.ts', { '@/web3/houseRake': houseRake,
  ethers: { ethers },
  '@/web3/reader': { getGameReader: () => ({}) },
  '@/web3/rps/config': { RPS_NATIVE_ADDRESS: ethers.constants.AddressZero },
  '@/web3/runtimeConfig': { loadGameRuntimeConfig: async () => ({}) },
  '@/web3/battleRound': { findCreateBlock: async () => null, revealSecondsLeft: async () => 0 },
  './config': {
    getNineThirtyRouterAddress: () => ROUTER,
    getNineThirtyRpcUrl: () => 'https://rpc.invalid',
    isNineThirtyNativeToken: (a) => a === ethers.constants.AddressZero,
  },
  './abi': abi,
});

test('牌面点数：A～9 = 2～18（半点）、10 = 0、J/Q/K = 1', () => {
  // 第一副花色的 13 张：A,2,…,9,10,J,Q,K
  assert.deepEqual(Array.from({ length: 13 }, (_, r) => contract.nineThirtyCardPoints(r)),
    [2, 4, 6, 8, 10, 12, 14, 16, 18, 0, 1, 1, 1]);
  // 花色不影响点数。
  for (let suit = 0; suit < 4; suit += 1) {
    assert.equal(contract.nineThirtyCardPoints(suit * 13 + 8), 18, '9 点');
    assert.equal(contract.nineThirtyCardPoints(suit * 13 + 9), 0, '10 是 0 点');
  }
});

test('半点转显示点数：19 → 9.5、6 → 3、0 → 0', () => {
  assert.equal(contract.formatNineThirtyPoints(19), '9.5');
  assert.equal(contract.formatNineThirtyPoints(18), '9');
  assert.equal(contract.formatNineThirtyPoints(6), '3');
  assert.equal(contract.formatNineThirtyPoints(1), '0.5');
  assert.equal(contract.formatNineThirtyPoints(0), '0');
});

test('牌面文字含花色与点数序', () => {
  assert.equal(contract.nineThirtyCardFace(0), '♠A');
  assert.equal(contract.nineThirtyCardFace(12), '♠K');
  assert.equal(contract.nineThirtyCardFace(13), '♥A');
  assert.equal(contract.nineThirtyCardFace(51), '♣K');
});

test('文档的点数例子：9+K = 9.5、8+5 = 3、K+Q = 1', () => {
  const points = (a, b) => (contract.nineThirtyCardPoints(a) + contract.nineThirtyCardPoints(b)) % 20;
  assert.equal(points(8, 12), 19, '9 + K = 18 + 1 = 19 → 9.5');
  assert.equal(contract.formatNineThirtyPoints(points(8, 12)), '9.5');
  assert.equal(points(7, 4), 6, '8 + 5 = 16 + 10 = 26 % 20 = 6 → 3 点');
  assert.equal(contract.formatNineThirtyPoints(points(7, 4)), '3');
  assert.equal(points(12, 11), 2, 'K + Q = 2 → 1 点');
  assert.equal(contract.formatNineThirtyPoints(points(12, 11)), '1');
});

test('同点算庄家赢（包括双方都是 9.5）', () => {
  assert.equal(contract.nineThirtyPlayerWins(19, 18), true);
  assert.equal(contract.nineThirtyPlayerWins(18, 19), false);
  assert.equal(contract.nineThirtyPlayerWins(19, 19), false, '双方 9.5 也是庄家赢');
  assert.equal(contract.nineThirtyPlayerWins(0, 0), false);
});

test('赢家是 9.5 且双方不同点才赔 2 倍', () => {
  assert.equal(contract.nineThirtyTransferMultiplier(19, 10), 2);
  assert.equal(contract.nineThirtyTransferMultiplier(10, 19), 2);
  assert.equal(contract.nineThirtyTransferMultiplier(18, 10), 1);
  assert.equal(contract.nineThirtyTransferMultiplier(19, 19), 1, '同点没有加倍');
});

test('发牌：只洗前 4 张的部分 Fisher-Yates，交替发给玩家与庄家', () => {
  const seedA = `0x${'11'.repeat(32)}`;
  const seedB = `0x${'22'.repeat(32)}`;
  const deal = contract.dealNineThirtyHands(seedA, seedB);

  // 与文档的参考实作独立复算一次。
  const master = ethers.utils.solidityKeccak256(['bytes32', 'bytes32'], [seedA, seedB]);
  const deck = Array.from({ length: 52 }, (_, k) => k);
  for (let i = 0; i < 4; i += 1) {
    const h = BigInt(ethers.utils.solidityKeccak256(['bytes32', 'uint256'], [master, i]));
    const j = i + Number(h % BigInt(52 - i));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  assert.deepEqual(plain(deal.creatorCards), [deck[0], deck[2]]);
  assert.deepEqual(plain(deal.joinerCards), [deck[1], deck[3]]);

  const cardPts = (c) => { const r = c % 13; return r < 9 ? 2 * (r + 1) : r === 9 ? 0 : 1; };
  assert.equal(deal.creatorPoints, (cardPts(deck[0]) + cardPts(deck[2])) % 20);
  assert.equal(deal.joinerPoints, (cardPts(deck[1]) + cardPts(deck[3])) % 20);
});

test('发牌永远给出 4 张不重复、范围合法的牌，点数在 0～19', () => {
  for (let n = 0; n < 300; n += 1) {
    const seedA = ethers.utils.keccak256(ethers.utils.toUtf8Bytes(`player-${n}`));
    const seedB = ethers.utils.keccak256(ethers.utils.toUtf8Bytes(`house-${n}`));
    const deal = contract.dealNineThirtyHands(seedA, seedB);
    const cards = [...deal.creatorCards, ...deal.joinerCards];
    assert.equal(new Set(cards).size, 4, `重复发牌 ${cards}`);
    for (const card of cards) assert.ok(Number.isInteger(card) && card >= 0 && card < 52, `牌号越界 ${card}`);
    for (const points of [deal.creatorPoints, deal.joinerPoints]) {
      assert.ok(points >= 0 && points <= 19, `点数越界 ${points}`);
    }
  }
});

test('换任一个 seed 就是完全不同的一局', () => {
  const base = contract.dealNineThirtyHands(`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`);
  const other = contract.dealNineThirtyHands(`0x${'11'.repeat(32)}`, `0x${'23'.repeat(32)}`);
  assert.notDeepEqual(plain(base.creatorCards), plain(other.creatorCards));
  // 两个 seed 的顺序有意义（玩家、庄家不可互换）。
  const swapped = contract.dealNineThirtyHands(`0x${'22'.repeat(32)}`, `0x${'11'.repeat(32)}`);
  assert.notDeepEqual(plain(base.creatorCards), plain(swapped.creatorCards));
});

test('庄家 seed = keccak256(abi.encode(HOUSE_DOMAIN, 开局区块 hash, 局号))', () => {
  assert.equal(contract.NINE_THIRTY_HOUSE_DOMAIN, ethers.utils.id('game.nine-and-half.v2.house'));
  const blockHash = ethers.utils.keccak256(ethers.utils.toUtf8Bytes('block'));
  assert.equal(contract.computeNineThirtyHouseSeed(blockHash, '17'),
    ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
      ['bytes32', 'bytes32', 'uint256'], [contract.NINE_THIRTY_HOUSE_DOMAIN, blockHash, '17'])));
  // 换局号就换 seed：同一个区块里的两局不会拿到一样的牌。
  assert.notEqual(contract.computeNineThirtyHouseSeed(blockHash, '17'), contract.computeNineThirtyHouseSeed(blockHash, '18'));
});

test('穷举全部 6,497,400 种发牌顺序，机率与赔付结构符合文档', () => {
  const pts = Array.from({ length: 52 }, (_, c) => { const r = c % 13; return r < 9 ? 2 * (r + 1) : r === 9 ? 0 : 1; });
  let playerJackpot = 0, playerPlain = 0, houseJackpot = 0, housePlain = 0, total = 0;
  for (let a = 0; a < 52; a += 1) {
    for (let b = 0; b < 52; b += 1) {
      if (b === a) continue;
      for (let c = 0; c < 52; c += 1) {
        if (c === a || c === b) continue;
        for (let d = 0; d < 52; d += 1) {
          if (d === a || d === b || d === c) continue;
          // 交替发牌：玩家拿第 1、3 张，庄家拿第 2、4 张。
          const mine = (pts[a] + pts[c]) % 20;
          const house = (pts[b] + pts[d]) % 20;
          total += 1;
          if (mine > house) { if (mine === 19) playerJackpot += 1; else playerPlain += 1; }
          else if (house === 19 && mine !== 19) houseJackpot += 1;
          else housePlain += 1;
        }
      }
    }
  }
  assert.equal(total, 6_497_400, '52 × 51 × 50 × 49');
  const pct = (n) => Math.round((n / total) * 10000) / 100;
  assert.equal(pct(playerJackpot), 3.52, '玩家 9.5 点赢');
  assert.equal(pct(playerPlain), 43.86, '玩家其他点数赢');
  assert.equal(pct(houseJackpot), 3.52, '庄家 9.5 点赢');
  assert.equal(pct(housePlain), 49.09, '庄家其他点数赢或同点');

  // 玩家期望值 −5.23%（庄家优势 5.23%），赔付倍数取自 §3 的表。
  const ev = (2 * playerJackpot + 1 * playerPlain - 2 * houseJackpot - 1 * housePlain) / total;
  assert.equal(Math.round(ev * 10000) / 100, -5.23);
});

test('保证金 = 基本押注 × MAX_MULTIPLIER(2)，玩家实际付这个金额', () => {
  const amount = ethers.utils.parseUnits('10', 18);
  assert.equal(ethers.utils.formatUnits(amount.mul(2), 18), '20.0');
  // 赢 1 倍拿回 3 × amount、9.5 赢拿回 4 × amount；净额都是 payout − deposit。
  const deposit = amount.mul(2);
  assert.equal(ethers.utils.formatUnits(amount.mul(3).sub(deposit), 18), '10.0', '普通赢净 +1 倍');
  assert.equal(ethers.utils.formatUnits(amount.mul(4).sub(deposit), 18), '20.0', '9.5 赢净 +2 倍');
  assert.equal(ethers.utils.formatUnits(amount.mul(1).sub(deposit), 18), '-10.0', '普通输净 −1 倍');
  assert.equal(ethers.utils.formatUnits(ethers.constants.Zero.sub(deposit), 18), '-20.0', '9.5 输 / 逾时净 −2 倍');
});

test('HandsNotDealt 能从 revert data、错误名与讯息三种形状辨识出来', () => {
  assert.equal(contract.isHandsNotDealt({ data: '0xf68f8cb7' }), true);
  assert.equal(contract.isHandsNotDealt({ error: { data: '0xF68F8CB7' } }), true);
  assert.equal(contract.isHandsNotDealt({ errorName: 'HandsNotDealt' }), true);
  assert.equal(contract.isHandsNotDealt({ message: 'execution reverted: HandsNotDealt()' }), true);
  assert.equal(contract.isHandsNotDealt({ data: '0x666710f4' }), false, 'RoundNotFound 不是没发牌');
  assert.equal(contract.isHandsNotDealt(new Error('network error')), false);
});

test('V2 的 ABI 不提供 joinRound / cancelRound，并带上庄家额度与九点半专属读取', () => {
  const text = abi.NINE_THIRTY_GAME_ABI.join('\n');
  assert.ok(!text.includes('function joinRound'));
  assert.ok(!text.includes('function cancelRound'));
  for (const required of [
    'availableLiquidity', 'maxStake', 'maxStakeCap', 'computeCommitment', 'settleRounds',
    'getRoundHands', 'dealHands', 'getRoundDeposit', 'MAX_MULTIPLIER', 'HOUSE_DOMAIN',
    // v1.1.0 黑白名单：开局前要预检，revert 也要解得出名字。
    'canPlay', 'error PlayerNotAllowed(address player)',
  ]) assert.ok(text.includes(required), required);
});

test('文档列出的 error selector 必须解得出来，否则 handler 判断不了「别人已经做过」', () => {
  const selectors = {
    InsufficientLiquidity: '0xa17e11d5', StakeBelowMinimum: '0x6338ce2c', StakeAboveMaximum: '0x57553c90',
    TooManyActiveRounds: '0x617b1840', TokenNotAllowed: '0x94403b70', MinStakeNotSet: '0x9de1d8a1',
    InvalidAmount: '0x2c5211c6', InvalidDeadline: '0x769d11e4', InvalidValue: '0xaa7feadc',
    UnsupportedToken: '0x6a172882', InvalidCommitment: '0xc06789fa', CommitmentAlreadyUsed: '0xb7c01e1e',
    GamePaused: '0x379a7ed9', RoundNotFound: '0x666710f4', RoundNotReady: '0x3eb3aec0',
    RevealDeadlinePassed: '0x7357176d', AlreadyRevealed: '0xa89ac151', InvalidChoice: '0x9c454001',
    CommitmentMismatch: '0x5054097b', RoundNotExpired: '0x002900a9', HandsNotDealt: '0xf68f8cb7',
    RoundNotOpen: '0x402bc007', NotCreator: '0x93687c0b', NothingToWithdraw: '0xd0d04f60',
    NativeTransferFailed: '0xf4b3b1bc', SafeERC20FailedOperation: '0x5274afe7',
    Reentrancy: '0xab143c06', NotInitialized: '0x87138d5c',
    PlayerNotAllowed: '0x8ff1720c',
  };
  for (const [name, selector] of Object.entries(selectors)) {
    assert.equal(iface.getSighash(iface.getError(name)), selector, name);
  }
});

test('九点半只有 Choice.Play = 1', () => {
  const commitment = load('../src/web3/nineThirty/commitment.ts', {
    ethers: { ethers },
    '@/web3/commitment': { gameCommitment: (chainId, router, player, choice, seed) => JSON.stringify([chainId, router, player, choice, seed]) },
    '@/web3/runtimeConfig': { getRuntimeChainId: () => 31337 },
    './config': { getNineThirtyRouterAddress: () => ROUTER },
    './contract': { getNineThirtyGameReader: async () => ({}) },
  });
  assert.equal(commitment.NINE_THIRTY_CHOICE, 1);
  assert.deepEqual(JSON.parse(commitment.nineThirtyCommitment('0xseed', PLAYER)), [31337, ROUTER, PLAYER, 1, '0xseed']);
  assert.match(commitment.randomNineThirtySeed(), /^0x[0-9a-f]{64}$/);
});
