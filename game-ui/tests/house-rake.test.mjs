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

const rake = load('../src/web3/houseRake.ts', { ethers: { ethers } });
const BN = ethers.BigNumber.from;
/** 以 1000 当 1 单位，方便表达 189.3 之类的示意金额（合约是 wei 整数运算、向下取整）。 */
const u = value => BN(Math.round(value * 1000));
const net = (bps, playerIn, gross) => rake.netPayout(bps, u(playerIn), u(gross)).toNumber() / 1000;

test('开奖类净赔率：与对接文档的例子一致（费率 5%）', () => {
  assert.equal(rake.netMultiplierBps(20000, 500), 19500);
  assert.equal(rake.netMultiplierBps(90000, 500), 86000);
  assert.equal(rake.netMultiplierBps(19400, 500), 18930);
  // 押 100 的可拿回 = 下注额 × 净赔率 / 10000
  assert.equal(u(100).mul(rake.netMultiplierBps(20000, 500)).div(10000).toNumber() / 1000, 195);
  assert.equal(u(100).mul(rake.netMultiplierBps(19400, 500)).div(10000).toNumber() / 1000, 189.3);
});

test('开奖类：费率 0、赔率不超过 1 倍（含 0 占位）时赔率不变', () => {
  assert.equal(rake.netMultiplierBps(20000, 0), 20000);
  assert.equal(rake.netMultiplierBps(10000, 500), 10000);
  assert.equal(rake.netMultiplierBps(0, 500), 0);
});

test('结算类实拿：与对接文档各游戏的例子一致（费率 5%）', () => {
  assert.equal(net(500, 100, 200), 195); // 剪刀石头布赢
  assert.equal(net(500, 100, 100), 100); // 剪刀石头布平手不抽
  assert.equal(net(500, 200, 300), 295); // 九点半赢 1 倍（保证金 2 × 100）
  assert.equal(net(500, 200, 400), 390); // 九点半赢 2 倍
  assert.equal(net(500, 100, 250), 242.5); // 二十一点天生 21 点
  assert.equal(net(500, 100, 200), 195); // 二十一点一般赢
  assert.equal(net(500, 500, 1000), 975); // 斗牛牛牛赢 5 倍（保证金 5 × 100）
  assert.equal(net(500, 10, 50), 48); // 水果机
});

test('结算类：输、平手、费率 0 都不抽；抽水向下取整', () => {
  assert.equal(rake.rakeCut(500, u(100), u(0)).toNumber(), 0);
  assert.equal(rake.rakeCut(500, u(100), u(100)).toNumber(), 0);
  assert.equal(rake.rakeCut(0, u(100), u(200)).toNumber(), 0);
  assert.equal(rake.rakeCut(500, BN(0), BN(19)).toNumber(), 0); // 19 × 500 / 10000 = 0.95 → 0
});

test('旧版合约没有 rakeBps / rakeBpsOf：读取失败当作 0', async () => {
  const legacy = { rakeBps: async () => { throw new Error('revert'); }, rakeBpsOf: async () => { throw new Error('revert'); } };
  assert.equal(await rake.readRakeBps(legacy, ethers.constants.AddressZero), 0);
  assert.equal(await rake.readRakeBpsOf(legacy, 1), 0);
  const upgraded = { rakeBps: async () => 500, rakeBpsOf: async () => 250 };
  assert.equal(await rake.readRakeBps(upgraded, ethers.constants.AddressZero), 500);
  assert.equal(await rake.readRakeBpsOf(upgraded, 1), 250);
});

test('ABI 片段的 selector 与对接文档相同', () => {
  const iface = new ethers.utils.Interface(rake.HOUSE_RAKE_ABI);
  assert.equal(iface.getSighash('rakeBps'), '0x3c0473ea');
  assert.equal(iface.getSighash('rakeBpsOf'), '0xb046f8e5');
  assert.equal(iface.getSighash('rakeOf'), '0x2a26fef3');
  assert.equal(iface.getSighash('rakeTotal'), '0x573a8a54');
  assert.equal(iface.getSighash('InvalidRakeBps'), '0xc08a2976');
});

test('费率显示：500 → 5、250 → 2.5、2000 → 20', () => {
  assert.equal(rake.rakePercentText(500), '5');
  assert.equal(rake.rakePercentText(250), '2.5');
  assert.equal(rake.rakePercentText(2000), '20');
});
