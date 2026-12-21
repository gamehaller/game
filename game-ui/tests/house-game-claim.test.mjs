import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as vue from 'vue';
import { ethers } from 'ethers';

const owner = '0x1111111111111111111111111111111111111111';
const native = ethers.constants.AddressZero;
const pb = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
function load(relative, dependencies, globals = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require(name) { assert.ok(name in dependencies, name); return dependencies[name]; }, ...globals });
  return module.exports;
}

// 庄家抽水的共用模组：ABI、contract 与 useHouseGame 都会 import。
const houseRake = load('../src/web3/houseRake.ts', { ethers: { ethers } });
const paiGowTiles = load('../src/web3/houseGame/paiGowTiles.ts', {});
const rules = load('../src/web3/houseGame/rules.ts', { ethers: { ethers }, './paiGowTiles': paiGowTiles });
const abi = load('../src/web3/houseGame/abi.ts', { '@/web3/houseRake': houseRake });
const drawRound = load('../src/web3/drawRound.ts', {
  ethers: { ethers },
  '@/web3/shadowWallet': {
    PreflightError: class PreflightError extends Error {},
    SHADOW_GAS_LIMIT_LOCK: 50000, SHADOW_GAS_LIMIT_REVEAL: 350000, shadowGasClaim: n => 21000 + 80000 * n,
  },
});
const row = (id, claimable = false, token = native) => ({
  id: String(id), roundId: '100', player: owner, token, amount: '10', payout: '20', pick: 1, side: 1, kind: 1, number: 0,
  outcome: claimable ? 1 : 2, claimed: false, claimable, claimAmount: claimable ? '20' : '0',
});

async function harness(kind = 'lucky', rows = Array.from({ length: 53 }, (_, n) => row(53 - n, n === 23 || n === 51, n === 51 ? pb : native))) {
  const controls = { pageCap: 20, beforePage: async () => {}, changePage: page => page, kind: vue.ref(kind), canPlay: true };
  const transactions = [], pages = [], notices = [], cleanup = [], snapshots = new Map();
  const store = vue.reactive({ walletAddress: owner, paying: false });
  let block = 1000;
  const reader = {
    async getBlockNumber() { const number = ++block; snapshots.set(number, JSON.parse(JSON.stringify(rows))); return number; },
    async getBlock() { return { number: block, timestamp: Math.floor(Date.now() / 1000) }; },
  };
  const contract = {
    address: '0xrouter',
    async playerBetCount(account, options) { assert.equal(account, owner); return ethers.BigNumber.from(snapshots.get(options.blockTag).length); },
    async getPlayerBets(account, offset, limit, options) {
      assert.equal(account, owner);
      const start = Number(offset.toString()); pages.push({ start, limit, block: options.blockTag });
      await controls.beforePage(start);
      return controls.changePage(snapshots.get(options.blockTag).slice(start, start + Math.min(limit, controls.pageCap)), start);
    },
    getCurrentRound: async () => ({ round: { id: '101', status: 1, betDeadline: Date.now() / 1000 + 60, revealTime: Date.now() / 1000 + 70, betCount: '0' }, bettingOpen: true }),
    // V2：判断虚拟局用。101 == roundCount 代表这是真实局。
    roundCount: async () => ethers.BigNumber.from(101),
    getRound: async () => ({ id: '101', status: 1, lockBlock: 0, betDeadline: Date.now() / 1000 + 60, revealTime: Date.now() / 1000 + 70, entropy: ethers.constants.HashZero, betCount: '0' }),
    getRecentResults: async () => [], availableLiquidity: async () => ethers.constants.Zero,
    betLimits: async () => ({ minBet: '0', maxBet: '0' }), getMultipliers: async () => [], multiplierBps: async () => 20000,
    roundDuration: async () => 180, betCutoff: async () => 15, RESULT_DOMAIN: async () => '', isPaused: async () => false,
    isTokenAllowed: async () => true, pendingWithdrawal: async () => ethers.constants.Zero,
    // v1.1.0 黑白名单：轮询与下注前都会读；'throw' 用来模拟 RPC 读失败。
    canPlay: async () => { if (controls.canPlay === 'throw') throw new Error('rpc down'); return controls.canPlay; },
  };
  const realContract = load('../src/web3/houseGame/contract.ts', { '@/web3/houseRake': houseRake,
    ethers: { ethers }, '@/web3/reader': { getGameReader: () => reader }, './config': { getHouseRouter: () => contract.address }, './abi': abi,
  });
  const tokenInfo = address => ({ address, symbol: address === native ? 'ETH' : 'TT', decimals: 18 });
  const module = load('../src/composables/useHouseGame.ts', { '@/web3/houseRake': houseRake,
    vue: { ...vue, onMounted() {}, onBeforeUnmount: callback => cleanup.push(callback) },
    'vue-i18n': { useI18n: () => ({ t: key => key, te: () => true }) }, ethers: { ethers },
    '@/store': { useWeb3WalletStore: () => store },
    '@/web3/rps/config': { getRpsStakeTokens: () => [{ address: native, label: 'ETH' }, { address: pb, label: 'TT' }] },
    '@/web3/rps/contract': { getRpsTokenBalanceWei: async () => ethers.constants.Zero, resolveRpsToken: async address => tokenInfo(address) },
    '@/web3/reader': { getGameReader: () => reader },
    '@/web3/wallet': { restoreWalletAccount: async () => null, wallet: { async writeContract(params) {
      transactions.push(params);
      assert.equal(params.account, owner);
      for (const bet of rows) if (params.args[0].includes(bet.id)) { bet.claimed = true; bet.claimable = false; bet.claimAmount = '0'; }
    } } },
    '@/web3/approval': {}, '@/pop_components': { show_popup: (_name, options) => notices.push(options.props.message) },
    '@/web3/houseGame/contract': { ...realContract, getHouseGame: () => contract, normalizeHouseRound: raw => raw, houseErrorMessage: (_kind, error) => error.message },
    '@/web3/houseGame/abi': abi, '@/web3/houseGame/config': { getHouseRouter: () => contract.address }, '@/web3/houseGame/rules': rules,
    // 这个测试只关心领取流程，游戏钱包用不到：回传 null 代表「还没签章」，推进待办就不会排。
    '@/web3/houseGame/shadow': {
      ensureHouseShadowWallet: async () => { throw new Error('not needed in this test'); },
      getHouseShadowWallet: () => null,
      houseGasPerRound: () => 501000,
      houseRoundTaskKey: id => `round:${id}`,
    },
    '@/web3/drawRound': drawRound,
    '@/web3/shadowWallet': { SignatureRefusedError: class SignatureRefusedError extends Error {} },
  }, { document: { removeEventListener() {} }, window: { clearInterval() {}, addEventListener() {}, removeEventListener() {} } });
  const scope = vue.effectScope();
  const game = scope.run(() => module.useHouseGame(() => controls.kind.value));
  await game.refresh();
  return { game, rows, store, controls, transactions, pages, notices, close() { cleanup.forEach(callback => callback()); scope.stop(); } };
}

for (const kind of ['lucky', 'dice', 'coin']) {
  test(`${kind}: one transaction claims all history across tokens while the visible first page has no eligible bets`, async () => {
    const h = await harness(kind);
    try {
      assert.equal(h.game.state.bets.length, 20); assert.equal(h.game.state.betTotal, '53');
      assert.ok(h.game.state.bets.every(bet => !bet.claimable));
      assert.deepEqual([...h.game.claimable.map(bet => bet.id)], ['30', '2']);
      assert.equal(await h.game.claim(), true);
      assert.equal(h.transactions.length, 1);
      assert.equal(h.transactions[0].method, 'claim');
      assert.deepEqual([...h.transactions[0].args[0]], ['30', '2']);
      assert.equal(h.game.claimable.length, 0); assert.equal(h.game.state.bets.length, 20);
      assert.equal(h.game.state.limit, 20); assert.equal(h.game.state.busy, false);
    } finally { h.close(); }
  });
}

test('canPlay 为 false 只停用下注，领奖照常；读失败当作可玩', async () => {
  const h = await harness();
  try {
    assert.equal(h.game.state.playerAllowed, true);
    assert.equal(h.game.canBet, true);

    // 名单挡下这个账号：只有下注要停，已押的注仍要领得回来。
    h.controls.canPlay = false;
    await h.game.refresh();
    assert.equal(h.game.state.playerAllowed, false);
    assert.equal(h.game.canBet, false);
    assert.equal(await h.game.claim(), true);
    assert.deepEqual([...h.transactions[0].args[0]], ['30', '2']);

    // 读失败（RPC 错误、旧版 router 没这个函数）不能把所有人挡住。
    h.controls.canPlay = 'throw';
    await h.game.refresh();
    assert.equal(h.game.state.playerAllowed, true);
    assert.equal(h.game.canBet, true);
  } finally { h.close(); }
});

test('a fresh click includes newly eligible historical bets and skips already claimed or losing bets', async () => {
  const h = await harness();
  try {
    h.rows[52].claimable = true; h.rows[52].outcome = 3; h.rows[52].claimAmount = '12';
    h.rows[23].claimed = true;
    assert.equal(await h.game.claim(), true);
    assert.deepEqual([...h.transactions[0].args[0]], ['2', '1']);
  } finally { h.close(); }
});

test('all pages share one block even when new bets arrive, including providers returning shorter pages', async () => {
  const h = await harness();
  try {
    h.controls.pageCap = 7;
    let inserted = false;
    h.controls.beforePage = async start => { if (!start && !inserted) { inserted = true; h.rows.unshift(row(54)); } };
    h.pages.length = 0;
    assert.equal(await h.game.claim(), true);
    const snapshotBlock = h.pages[0].block;
    const scan = h.pages.filter(page => page.block === snapshotBlock);
    assert.deepEqual(scan.map(page => page.start), [0, 7, 14, 21, 28, 35, 42, 49]);
    assert.deepEqual([...h.transactions[0].args[0]], ['30', '2']);
  } finally { h.close(); }
});

test('empty or overlapping historical pages abort before submitting any partial claim', async () => {
  for (const broken of [() => [], page => [page[0], page[0], ...page.slice(2)]]) {
    const h = await harness();
    try {
      h.controls.changePage = (page, offset) => offset === 20 ? broken(page) : page;
      assert.equal(await h.game.claim(), false); assert.equal(h.transactions.length, 0);
      assert.ok(h.notices.includes('注单查询不完整，请重试')); assert.equal(h.game.state.busy, false);
    } finally { h.close(); }
  }
});

test('repeated clicks cannot start a second scan or transaction while the first is pending', async () => {
  const h = await harness();
  try {
    const first = h.game.claim();
    assert.equal(h.game.state.busy, true);
    assert.equal(await h.game.claim(), false);
    assert.equal(await first, true); assert.equal(h.transactions.length, 1);
  } finally { h.close(); }
});

test('switching wallets, switching games or leaving during a scan prevents a stale claim', async () => {
  for (const change of [h => { h.store.walletAddress = '0x2222222222222222222222222222222222222222'; }, h => { h.controls.kind.value = 'coin'; }, h => h.close()]) {
    const h = await harness();
    try {
      let changed = false;
      h.controls.beforePage = async offset => { if (offset === 20 && !changed) { changed = true; change(h); await vue.nextTick(); } };
      assert.equal(await h.game.claim(), false); assert.equal(h.transactions.length, 0);
    } finally { h.close(); }
  }
});

test('explicit single-bet claims stay single, and no eligible bets means no wallet transaction', async () => {
  const h = await harness();
  try {
    assert.equal(await h.game.claim(['30', '30']), true);
    assert.deepEqual([...h.transactions[0].args[0]], ['30']);
    assert.deepEqual([...h.game.claimable.map(bet => bet.id)], ['2']);
    assert.equal(await h.game.claim(), true); assert.equal(h.transactions.length, 2);
    assert.equal(await h.game.claim(), true); assert.equal(h.transactions.length, 2);
    assert.equal(h.game.claimable.length, 0); assert.ok(h.notices.includes('没有可领取的款项'));
    assert.equal(h.game.label({ pick: 1 }), 0, 'zero remains a valid lucky-number label');
  } finally { h.close(); }
});
