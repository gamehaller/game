/** 【补充说明】牌九 V2：ABI 形状、error selector、骨牌表、牌力分数与本机重算的回归。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { ethers } from 'ethers';

function load(relative, dependencies) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require(name) { assert.ok(name in dependencies, name); return dependencies[name]; }, console });
  return module.exports;
}

// 庄家抽水的共用模组：ABI、contract 与 useHouseGame 都会 import。
const houseRake = load('../src/web3/houseRake.ts', { ethers: { ethers } });

const abi = load('../src/web3/houseGame/abi.ts', { '@/web3/houseRake': houseRake });
const tiles = load('../src/web3/houseGame/paiGowTiles.ts', {});
const rules = load('../src/web3/houseGame/rules.ts', { ethers: { ethers }, './paiGowTiles': tiles });
const iface = new ethers.utils.Interface(abi.houseGameAbi('paigow'));

test('牌九的 ABI 用自己那一组签名：placeBet 没有 pick、reveal 只有一个参数', () => {
  const text = abi.houseGameAbi('paigow').join('\n');
  assert.ok(text.includes('function placeBet(uint256 roundId,address token,uint256 amount) payable'));
  assert.ok(text.includes('function reveal(uint256 id)'));
  assert.ok(!text.includes('function reveal(uint256 id,bytes32 seed)'));
  assert.ok(text.includes('function maxBetAmount(uint256 roundId,address token)'));
  assert.ok(text.includes('function multiplierBps()'));
  assert.ok(text.includes('function fairMultiplierBps()'));
  assert.ok(text.includes('function canPlay(address player)'));
  // 局里没有 seed / seedHash / revealDeadline，改为四张骨牌与两手分数。
  assert.ok(text.includes('uint8[4] tiles,uint16 playerScore,uint16 bankerScore,bool playerWins'));
  assert.ok(!text.includes('bytes32 seedHash'));
  // 牌九只能押闲，注单里没有 side / pick / kind / number。
  const bet = iface.getFunction('getBet').outputs[0].components.map(item => item.name);
  assert.deepEqual(bet, ['id', 'roundId', 'player', 'token', 'amount', 'payout', 'claimed', 'outcome', 'claimable', 'claimAmount']);
});

test('其他开奖类的 reveal 仍带 seed，而且牌九的选择器与它们不同', () => {
  for (const kind of ['coin', 'lucky', 'dice']) {
    assert.ok(abi.houseGameAbi(kind).join('\n').includes('function reveal(uint256 id,bytes32 seed)'), kind);
  }
  assert.equal(iface.getSighash(iface.getFunction('reveal')), ethers.utils.id('reveal(uint256)').slice(0, 10));
  assert.notEqual(
    ethers.utils.id('reveal(uint256)').slice(0, 10),
    ethers.utils.id('reveal(uint256,bytes32)').slice(0, 10),
  );
});

test('文档列出的 error selector 必须解得出来，否则推进时判断不了该等待还是报错', () => {
  const selectors = {
    BettingClosed: '0x61c54c4a', RoundNotFound: '0x666710f4', RoundNotOpen: '0x402bc007',
    GamePaused: '0x379a7ed9', PlayerNotAllowed: '0x8ff1720c', NotInitialized: '0x87138d5c',
    InvalidAmount: '0x2c5211c6', InvalidValue: '0xaa7feadc', TokenNotAllowed: '0x94403b70',
    BetBelowMin: '0xe4930220', BetAboveMax: '0x58b0d224', InsufficientLiquidity: '0xa17e11d5',
    UnsupportedToken: '0x6a172882', SafeERC20FailedOperation: '0x5274afe7', AlreadyLocked: '0x5f0ccd7c',
    BettingStillOpen: '0xc0bb38b2', NotLocked: '0x1834e265', RevealTooEarly: '0xc349402d',
    EntropyUnavailable: '0x5008f3a3', RoundNotExpired: '0x002900a9', NothingToWithdraw: '0xd0d04f60',
    NativeTransferFailed: '0xf4b3b1bc', BetNotFound: '0x469bfa91', InvalidTile: '0xb80c9707',
    Reentrancy: '0xab143c06', NotOwner: '0x30cd7471',
  };
  for (const [name, selector] of Object.entries(selectors)) {
    assert.equal(iface.getSighash(iface.getError(name)), selector, name);
  }
});

test('32 张骨牌与牌级：对子编号是 id >> 1，天最大、丁三与二四牌级 0', () => {
  assert.equal(tiles.PAI_GOW_TILES.length, 32);
  assert.deepEqual([...tiles.PAI_GOW_TILES[0]], ['天', 6, 6]);
  assert.deepEqual([...tiles.PAI_GOW_TILES[31]], ['二四', 2, 4]);
  assert.equal(tiles.paiGowTileFace(0).rank, 15);
  assert.equal(tiles.paiGowTileFace(28).rank, 1);
  assert.equal(tiles.paiGowTileFace(30).rank, 0);
  assert.equal(tiles.paiGowTileFace(31).rank, 0);
  // 两张同对子编号才是对子：22 与 23 都是杂九。
  assert.equal(tiles.paiGowTileFace(22).pair, tiles.paiGowTileFace(23).pair);
  assert.notEqual(tiles.paiGowTileFace(22).pair, tiles.paiGowTileFace(24).pair);
  assert.equal(tiles.paiGowTileFace(32), undefined);
  assert.equal(tiles.isPaiGowTile(31), true);
  assert.equal(tiles.isPaiGowTile(32), false);
});

test('牌力分数与牌型文字：至尊宝最大、对子大于点数、0 点为 0 分', () => {
  // 丁三 + 二四 = 至尊宝 = 272，最大。
  assert.equal(tiles.paiGowHandScore(30, 31), 272);
  assert.equal(tiles.paiGowHandLabel(272), '至尊宝');
  // 天对 = 256 + 15；杂五对 = 256 + 1。
  assert.equal(tiles.paiGowHandScore(0, 1), 271);
  assert.equal(tiles.paiGowHandLabel(271), '天对');
  assert.equal(tiles.paiGowHandScore(28, 29), 257);
  assert.equal(tiles.paiGowHandLabel(257), '杂五对');
  // 任何对子都大于任何非对子。
  assert.ok(tiles.paiGowHandScore(28, 29) > tiles.paiGowHandScore(0, 10));
  // 文档 §8 的测试网实例：第 1 局 [24, 28, 5, 17]，第 2 局 [23, 29, 3, 14]。
  assert.equal(tiles.paiGowHandScore(24, 28), 51);
  assert.equal(tiles.paiGowHandScore(5, 17), 141);
  assert.equal(tiles.paiGowHandScore(23, 29), 68);
  assert.equal(tiles.paiGowHandScore(3, 14), 62);
  // 天 + 地 = 12 + 2 = 14 → 4 点，较大单牌是天（牌级 15）。
  assert.equal(tiles.paiGowHandScore(0, 2), 4 * 16 + 15);
  // 点数 0 的那一手分数是 0，输给一切：天 + 人 = 12 + 8 = 20。
  assert.equal(tiles.paiGowHandScore(0, 4), 0);
  assert.equal(tiles.paiGowHandLabel(0), '0 点');
  assert.equal(tiles.paiGowHandLabel(68), '4 点');
});

test('牌九只有一种注（押闲），赔率放在 multipliers[0]', () => {
  assert.equal(JSON.stringify(rules.houseSelections('paigow')), JSON.stringify([
    { value: 'player', label: '闲', code: 0, pick: 0, kind: 0, number: 0 },
  ]));
});

test('RESULT_DOMAIN 与本机重算的四张牌对得上测试网实例', () => {
  const domain = rules.resultDomain('paigow');
  assert.equal(domain, '0x0753b60ec495ec6e5aa0f2f88cc58f96451a8c1890f3265ef63b255c75e51427');
  // 第 1 局与第 2 局的 entropy（= 锁定区块 hash）。
  assert.deepEqual([...rules.computePaiGowTiles(domain, '0x31ea064a3187245bcbd757a20f9fd6a706745ed0798e58a19c76251ccc2d703b')], [24, 28, 5, 17]);
  assert.deepEqual([...rules.computePaiGowTiles(domain, '0xaa3b7ed9ebdfccd54ebe2570d28964393e936c87010fe7a379ef85d1ab4c9802')], [23, 29, 3, 14]);
});

test('verifyHouseRound 核对牌、分数与「闲赢」，流局与 V1 的局都不验证', () => {
  const domain = rules.resultDomain('paigow');
  const base = {
    id: '2', seedHash: ethers.constants.HashZero, seed: ethers.constants.HashZero,
    entropy: '0xaa3b7ed9ebdfccd54ebe2570d28964393e936c87010fe7a379ef85d1ab4c9802',
    betDeadline: 0, revealTime: 0, revealDeadline: 0, lockBlock: 10, status: 2,
    result: 0, color: 0, dice: [], betCount: '1',
    tiles: [23, 29, 3, 14], playerScore: 68, bankerScore: 62, playerWins: true,
  };
  assert.equal(rules.verifyHouseRound('paigow', base, domain), true);
  // 牌被改过、分数不符、或「闲赢」与分数矛盾都要验不过。
  assert.equal(rules.verifyHouseRound('paigow', { ...base, tiles: [23, 29, 3, 15] }, domain), false);
  assert.equal(rules.verifyHouseRound('paigow', { ...base, playerScore: 69 }, domain), false);
  assert.equal(rules.verifyHouseRound('paigow', { ...base, playerWins: false }, domain), false);
  // 流局没有结果可验证（entropy 为 0），不能当成验证失败之外的任何东西。
  assert.equal(rules.verifyHouseRound('paigow', { ...base, entropy: ethers.constants.HashZero }, domain), false);
  // 还没开奖。
  assert.equal(rules.verifyHouseRound('paigow', { ...base, status: 1 }, domain), false);
  // 另一款游戏的 domain 不能用来验牌九。
  assert.equal(rules.verifyHouseRound('paigow', base, rules.resultDomain('coin')), false);
});
