/**
 * 【补充说明】记录抽屉的交易哈希回查（`src/web3/txLookup.ts`）。
 * 用真的 ethers 对一个本机 JSON-RPC 服务查日志，数的是节点实际收到的 `eth_getLogs`（含 ethers 自己的重试）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import ts from 'typescript';
import { ethers } from 'ethers';
import * as vue from 'vue';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ROUTER = '0xFc62c07A0118798f5491e22849450CDa14683214';
const ROUTER_2 = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ZERO = ethers.constants.AddressZero;
const MAX = 10;
const hashOf = n => ethers.utils.hexZeroPad(ethers.utils.hexlify(n), 32);
const range = (from, count) => Array.from({ length: count }, (_, index) => String(from + index));

function load(relative, dependencies, globals = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require(name) { assert.ok(name in dependencies, name); return dependencies[name]; }, console, URL, URLSearchParams, AbortSignal, setTimeout, clearTimeout, ...globals });
  return module.exports;
}
const houseRake = load('../src/web3/houseRake.ts', { ethers: { ethers } });
const abiOf = (path, name) => load(path, { '@/web3/houseRake': houseRake })[name];
const NIUNIU = abiOf('../src/web3/niuniu/abi.ts', 'NIUNIU_GAME_ABI');
const BLACKJACK = abiOf('../src/web3/blackjack/abi.ts', 'BLACKJACK_GAME_ABI');
const FRUIT = abiOf('../src/web3/fruitMachine/abi.ts', 'FRUIT_GAME_ABI');
const RPS = abiOf('../src/web3/rps/abi.ts', 'RPS_GAME_ABI');
const { houseGameAbi } = load('../src/web3/houseGame/abi.ts', { '@/web3/houseRake': houseRake });

const zeroOf = type => type.baseType === 'array'
  ? Array.from({ length: Math.max(0, type.arrayLength) }, () => zeroOf(type.arrayChildren))
  : type.baseType === 'tuple' ? type.components.map(zeroOf)
    : type.type === 'address' ? ZERO : type.type === 'bool' ? false : type.type.startsWith('bytes') ? hashOf(0) : 0;

/** 假节点：`rounds` 是 局号/注单 → 区块；`onLogs(range, 第几次)` 回错误物件就拒绝；`ignoreFilters` 是故障节点，不管查什么都回全部日志；`hold` 是还没完成的 Promise 时先不回日志；`callDelay` 让读局变慢，`callHold(局号)` 回 Promise 就让那一局卡住，`maxCalls` 记同时有几个读局在等；`open` 是还没结束的请求数，浏览器取消连线也算结束。 */
async function chain(t, { head = 12_000_000, abi = NIUNIU, router = ROUTER, event = 'RoundCreated', view = 'getRound', viewField = 'pendingBlock' } = {}) {
  const iface = new ethers.utils.Interface(abi);
  const state = { head, logs: [], views: {}, getLogs: [], calls: [], onLogs: null, onCall: null, ignoreFilters: false, hold: null, callDelay: 0, callHold: null, onHead: null, open: 0, openCalls: 0, maxCalls: 0, url: '', iface, router };
  /** 上链一局；`viewBlock` 是 view 回的区块，缺省与事件同块。 */
  state.add = (id, block, { player = ME, viewBlock = block, viewPlayer = player, viewId = id, address = router } = {}) => {
    const args = iface.getEvent(event).inputs.map(input => input.name === 'id' || input.name === 'betId' ? id
      : input.name === 'roundId' ? viewId : ['player', 'creator'].includes(input.name) ? player : zeroOf(input));
    state.logs.push({ ...iface.encodeEventLog(iface.getEvent(event), args), address, blockNumber: block, transactionHash: hashOf(1_000_000 + Number(id)) });
    if (view) {
      const out = iface.getFunction(view).outputs[0];
      state.views[viewId] = iface.encodeFunctionResult(view, [out.components.map(part => part.name === viewField ? viewBlock
        : part.name === 'player' ? viewPlayer : zeroOf(part))]);
    }
  };
  const server = http.createServer(async (request, response) => {
    state.onRequest?.(request); state.open += 1; response.on('close', () => { state.open -= 1; });
    let body = ''; for await (const part of request) body += part;
    const { id, method, params } = JSON.parse(body);
    const reply = (value, status = 200) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify({ jsonrpc: '2.0', id, ...value })); };
    if (method === 'eth_chainId') return reply({ result: '0x1' });
    if (method === 'eth_blockNumber') await state.onHead?.();
    if (method === 'eth_blockNumber') return reply({ result: ethers.utils.hexValue(state.head) });
    if (method === 'eth_call') {
      state.calls.push(params[0].data);
      state.maxCalls = Math.max(state.maxCalls, ++state.openCalls);
      let ended = false; const end = () => { if (!ended) state.openCalls -= 1; ended = true; }; response.on('close', end);
      if (state.callDelay) await new Promise(resolve => setTimeout(resolve, state.callDelay));
      await state.callHold?.(iface.decodeFunctionData(view, params[0].data)[0].toString());
      end();
      const failure = state.onCall?.();
      if (failure) return reply({ error: failure }, failure.status);
      const found = state.views[iface.decodeFunctionData(view, params[0].data)[0].toString()];
      return found ? reply({ result: found }) : reply({ error: { code: 3, message: 'execution reverted', data: '0x' } });
    }
    assert.equal(method, 'eth_getLogs');
    const [from, to] = [Number(params[0].fromBlock), Number(params[0].toBlock)];
    state.getLogs.push({ from, to, size: to - from + 1 });
    const failure = state.onLogs?.({ from, to, size: to - from + 1 }, state.getLogs.length);
    if (failure) return reply({ error: { code: failure.code ?? -32000, message: failure.message } }, failure.status);
    await state.hold;
    const match = state.ignoreFilters ? state.logs : state.logs.filter(log => log.blockNumber >= from && log.blockNumber <= to && log.address.toLowerCase() === params[0].address.toLowerCase()
      && params[0].topics.every((topic, index) => topic == null || topic === log.topics[index]));
    reply({ result: match.map(log => ({ ...log, blockNumber: ethers.utils.hexValue(log.blockNumber), transactionIndex: '0x0', logIndex: '0x0', blockHash: hashOf(1), removed: false })) });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.contract = () => new ethers.Contract(state.router, abi, new ethers.providers.StaticJsonRpcProvider(state.url, 1));
  return state;
}

/** 载入一份全新的 txLookup（等于重新整理页面）。 */
function page(node, { explorer = '', post = globalThis.fetch, fetch = async () => { throw new Error('没有浏览器'); }, vault = {}, Date: clock = Date, configLoad = async () => ({}), ...globals } = {}) {
  const contract = () => node.contract();
  const router = () => node.router;
  return load('../src/web3/txLookup.ts', {
    ethers: { ethers },
    '@/web3/blackjack/contract': { getBlackjackGame: contract }, '@/web3/blackjack/config': { getBlackjackRouter: router },
    '@/web3/fruitMachine/contract': { getFruitGame: contract }, '@/web3/fruitMachine/config': { getFruitRouter: router },
    '@/web3/houseGame/contract': { getHouseGame: contract }, '@/web3/houseGame/config': { getHouseRouter: router },
    '@/web3/niuniu/contract': { getNiuniuGame: contract }, '@/web3/niuniu/config': { getNiuniuRouter: router },
    '@/web3/nineThirty/contract': { getNineThirtyGameReader: async () => contract() }, '@/web3/nineThirty/config': { getNineThirtyRouterAddress: router },
    '@/web3/nineThirty/vault': { getNineThirtyVaultRound: (_account, id) => vault[id] || null },
    '@/web3/rps/contract': { getRpsGameReader: contract }, '@/web3/rps/config': { getRpsRouterAddress: router },
    '@/web3/rps/vault': { getRpsVaultRound: (_account, id) => vault[id] || null },
    // 只有公开导出的副本会 import 这个模组。
    '@/web3/ownChain': { OWN_TESTNET: { explorer: '' } },
    '@/web3/runtimeConfig': { getRuntimeExplorerUrl: () => explorer, isMainnetBuild: false, loadGameRuntimeConfig: configLoad },
  }, { fetch: (url, init) => init?.method === 'POST' ? post(url, init) : fetch(url, init), AbortController, Headers, Date: clock, ...globals });
}
const plain = value => JSON.parse(JSON.stringify(value));
const expected = ids => Object.fromEntries(ids.map(id => [id, hashOf(1_000_000 + Number(id))]));
const refuse = limit => ({ size }) => size > limit ? { code: -32701, message: `exceed maximum block range: ${limit}` } : null;

test('都在最近 10 万块内：一次 getLogs 就找齐，不额外读局；重开不再查', async (t) => {
  const node = await chain(t); const ids = range(1, 20);
  ids.forEach((id, index) => node.add(id, node.head - index * 100));
  const { lookupNiuniuTxHashes } = page(node);
  assert.deepEqual(plain(await lookupNiuniuTxHashes(ME, ids)), expected(ids));
  assert.deepEqual([node.getLogs.length, node.calls.length], [1, 0]);
  assert.deepEqual(plain(await lookupNiuniuTxHashes(ME, ids)), expected(ids));
  assert.equal(node.getLogs.length, 1);
});

test('很久以前的局用局内记的区块号精准查：原本要扫上百段，现在两次就找到', async (t) => {
  const node = await chain(t);
  node.add('1', node.head - 11_500_000); node.add('2', node.head - 5);
  assert.deepEqual(plain(await page(node).lookupNiuniuTxHashes(ME, ['2', '1'])), expected(['1', '2']));
  assert.equal(node.getLogs.length, 2);
});

test('边界：刚好需要 10 次就查 10 次；第 11 局留到下次打开再查，不会记成找不到', async (t) => {
  const node = await chain(t);
  // 最近 10 万块 1 次，再加 9 个互相隔很远的旧局 = 刚好 10 次。
  range(1, 9).forEach((id, index) => node.add(id, node.head - 1_000_000 * (index + 1)));
  const exact = page(node);
  assert.deepEqual(plain(await exact.lookupNiuniuTxHashes(ME, range(1, 9))), expected(range(1, 9)));
  assert.equal(node.getLogs.length, MAX);

  node.getLogs.length = 0; node.add('10', 1_500_000);
  const over = page(node);
  const first = plain(await over.lookupNiuniuTxHashes(ME, range(1, 10)));
  assert.equal(node.getLogs.length, MAX);
  assert.deepEqual(first, expected(range(1, 9)), '先查新的');
  assert.deepEqual(plain(await over.lookupNiuniuTxHashes(ME, range(1, 10))), expected(range(1, 10)));
  assert.ok(node.getLogs.length <= MAX + 2);
});

test('没有区块号可用的局：最多 10 次就停，重开不再扫；有新的局只查新的', async (t) => {
  const node = await chain(t, { abi: RPS, view: null });
  node.add('1', 100);
  const { lookupRpsTxHashes } = page(node);
  assert.deepEqual(plain(await lookupRpsTxHashes(ME, ['1'])), {});
  assert.equal(node.getLogs.length, MAX);
  const spans = node.getLogs.map(item => `${item.from}`);
  assert.equal(new Set(spans).size, MAX, '每次都是不同的范围');
  await lookupRpsTxHashes(ME, ['1']);
  assert.equal(node.getLogs.length, MAX, '重开不再扫');
  node.add('2', node.head - 3);
  assert.deepEqual(plain(await lookupRpsTxHashes(ME, ['2', '1'])), expected(['2']));
  assert.equal(node.getLogs.length, MAX + 1);
});

test('本机记了开局区块的剪刀石头布 / 九点半：直接查那一块附近', async (t) => {
  const node = await chain(t, { abi: RPS, view: null });
  node.add('1', 100);
  const ui = page(node, { vault: { 1: { createBlock: 100 } } });
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), expected(['1']));
  assert.equal(node.getLogs.length, 2);
  assert.deepEqual(plain(await page(node, { vault: { 1: { createBlock: 100 } } }).lookupNineThirtyTxHashes(ME, ['1'])), expected(['1']));
});

test('不是自己的局（局内玩家不是我）不扫描，也不会再查', async (t) => {
  const node = await chain(t);
  node.add('1', node.head - 3_000_000, { player: OTHER });
  const { lookupNiuniuTxHashes } = page(node);
  assert.deepEqual(plain(await lookupNiuniuTxHashes(ME, ['1'])), {});
  assert.equal(node.getLogs.length, 1);
  await lookupNiuniuTxHashes(ME, ['1']);
  assert.equal(node.getLogs.length, 1);
});

test('链高小于回看范围：从创世块查起一次就停，范围不会是负的', async (t) => {
  const node = await chain(t, { head: 50, abi: RPS, view: null });
  node.add('1', 0);
  const ui = page(node);
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1', '2'])), expected(['1']));
  assert.deepEqual(node.getLogs, [{ from: 0, to: 50, size: 51 }]);
  await ui.lookupRpsTxHashes(ME, ['1', '2']);
  assert.equal(node.getLogs.length, 1);
});

test('空清单、没有账号：完全不打 RPC', async (t) => {
  const node = await chain(t); const { lookupNiuniuTxHashes, lookupHouseBetTxHashes } = page(node);
  assert.deepEqual(plain(await lookupNiuniuTxHashes(ME, [])), {});
  assert.deepEqual(plain(await lookupNiuniuTxHashes(null, ['1'])), {});
  assert.deepEqual(plain(await lookupHouseBetTxHashes('coin', ME, [])), {});
  assert.equal(node.getLogs.length + node.calls.length, 0);
});

test('换账号、换合约：找不到的记忆不共用', async (t) => {
  const node = await chain(t, { abi: RPS, view: null });
  node.add('1', node.head - 10, { player: OTHER });
  const ui = page(node);
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), {});
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(OTHER, ['1'])), expected(['1']));
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), {}, '不会拿到别人的哈希');
  node.router = ROUTER_2; node.add('1', node.head - 10, { player: ME, address: ROUTER_2 });
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), expected(['1']));
});

test('同时来两次查询（清单刚好变动）不会重复扫描', async (t) => {
  const node = await chain(t); node.add('1', node.head - 5); node.add('2', node.head - 6);
  const ui = page(node);
  const [a, b] = await Promise.all([ui.lookupNiuniuTxHashes(ME, ['1', '2']), ui.lookupNiuniuTxHashes(ME, ['1', '2'])]);
  assert.deepEqual([plain(a), plain(b)], [expected(['1', '2']), expected(['1', '2'])]);
  assert.equal(node.getLogs.length, 1);
});

// 2026-12-30 实测内建公共 RPC 的回应；没有一个收 10 万块。
for (const [name, limit, failure] of [
  ['publicnode', 50_000, { code: -32701, message: 'exceed maximum block range: 50000' }],
  ['OP 官方（HTTP 413）', 10_000, { code: -32614, status: 413, message: 'eth_getLogs is limited to a 10,000 range' }],
  ['drpc 免费（HTTP 400）', 100, { code: 35, status: 400, message: 'ranges over 100 blocks are not supported on free plan' }],
  ['1rpc', 50, { code: -32602, message: 'eth_getLogs is limited to 0 - 50 blocks range' }],
  ['Avalanche', 100, { code: -32602, message: 'block range too large: total block range in this request exceeds the maximum of 100 blocks' }],
  ['BNB dataseed（没写上限）', 1_000, { code: -32005, message: 'limit exceeded' }],
]) {
  test(`范围被拒：${name} 缩小范围后照样找得到，不会照原样往前送`, async (t) => {
    const node = await chain(t); const ids = range(1, 4);
    ids.forEach((id, index) => node.add(id, node.head - 2_000_000 * (index + 1)));
    node.onLogs = ({ size }) => size > limit ? failure : null;
    const ui = page(node);
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ids)), expected(ids));
    assert.ok(node.getLogs.length <= MAX, `${node.getLogs.length}`);
    const refused = node.getLogs.filter(item => item.size > limit).map(item => item.size);
    assert.equal(new Set(refused).size, refused.length, '被拒的大小不会再送一次');
    // 学到的上限下次直接用。
    node.getLogs.length = 0; node.add('9', node.head - 1);
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, [...ids, '9'])), expected([...ids, '9']));
    assert.equal(node.getLogs.length, 1);
  });
}

test('多小的范围都被拒：几次就停，重开不再送；拒绝解除后（10 分钟）找得回来', async (t) => {
  const node = await chain(t); node.add('1', node.head - 2_000_000);
  node.onLogs = () => ({ code: -32602, status: 403, message: 'Archive requests require a personal token.' });
  const clock = { now: 1_000_000 };
  const ui = page(node, { Date: { now: () => clock.now } });
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), {});
  const sent = node.getLogs.length; assert.ok(sent <= 5, `${sent}`);
  await ui.lookupNiuniuTxHashes(ME, ['1']);
  assert.equal(node.getLogs.length, sent);
  node.onLogs = null; clock.now += 11 * 60_000;
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
});

for (const [name, failure] of [
  ['HTTP 429', { code: -32011, status: 429, message: 'request limit reached' }],
  ['限流（HTTP 200）', { code: -32005, message: 'daily request count exceeded, request rate limited' }],
  ['HTTP 429，RPC 网址里有 archive 字样', { status: 429, message: 'request limit reached', path: '/archive/block-range' }],
  ['HTTP 500', { status: 500, message: 'internal error' }],
  ['节点还没同步到', { code: -32000, message: 'block range extends beyond current head block' }],
]) {
  test(`暂时性失败（${name}）：很快停手，不记成找不到；恢复后重开就找得到`, async (t) => {
    const node = await chain(t); node.add('1', node.head - 2_000_000); node.add('2', node.head - 1);
    node.onLogs = () => failure; node.url += failure.path || '';
    const ui = page(node);
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['2', '1'])), {});
    assert.ok(node.getLogs.length <= 2, `${node.getLogs.length}`);
    node.onLogs = null; node.getLogs.length = 0;
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['2', '1'])), expected(['1', '2']));
    assert.deepEqual(node.getLogs[0].size, 100_000, '暂时性失败不会缩小范围');
  });
}

test('没有区块号的局，中途一次失败：不算扫完，重开会再查', async (t) => {
  const node = await chain(t, { abi: RPS, view: null }); node.add('1', node.head - 950_000);
  node.onLogs = (_range, nth) => nth >= 5 ? { status: 500, message: 'internal error' } : null;
  const ui = page(node);
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), {});
  node.onLogs = null;
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), expected(['1']));
});

test('读局暂时失败：不拿没有区块号当理由记成找不到', async (t) => {
  const node = await chain(t); node.add('1', node.head - 5_000_000);
  node.onCall = () => ({ code: -32603, status: 500, message: 'internal error' });
  const ui = page(node);
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), {});
  node.onCall = null;
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
});

test('节点高度落后于刚开的局：这次查不到不算数，跟上后重开就找得到', async (t) => {
  const node = await chain(t); node.add('1', node.head + 2);
  node.onLogs = ({ to }) => { assert.ok(to <= node.head); return null; };
  const logs = node.logs.splice(0);
  const ui = page(node);
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), {});
  node.logs.push(...logs); node.head += 3;
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
});

test('查询失败时，先前找到的哈希照样回传', async (t) => {
  const node = await chain(t); node.add('1', node.head - 5);
  const ui = page(node); await ui.lookupNiuniuTxHashes(ME, ['1']);
  node.onLogs = () => ({ status: 500, message: 'internal error' });
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['2', '1'])), expected(['1']));
});

test('二十一点：最后一张牌的区块可能晚于开局，从那里往前查', async (t) => {
  const node = await chain(t, { abi: BLACKJACK });
  node.add('1', 5_000_000, { viewBlock: 5_000_060 });
  assert.deepEqual(plain(await page(node).lookupBlackjackTxHashes(ME, ['1'])), expected(['1']));
  assert.equal(node.getLogs.length, 2);
  node.onLogs = refuse(100);
  assert.deepEqual(plain(await page(node).lookupBlackjackTxHashes(ME, ['1'])), expected(['1']), '只收 100 块也找得到');
});

test('水果机用 spinBlock 精准查', async (t) => {
  const node = await chain(t, { abi: FRUIT, event: 'SpinPlaced', view: 'getSpin', viewField: 'spinBlock' });
  node.add('1', 5_000_000); node.onLogs = refuse(50);
  assert.deepEqual(plain(await page(node).lookupFruitTxHashes(ME, ['1'])), expected(['1']));
});

for (const kind of ['coin', 'lucky', 'dice', 'paigow']) {
  test(`${kind}：注单用所属那一局的锁定区块往前查，同一局只读一次`, async (t) => {
    const node = await chain(t, { abi: houseGameAbi(kind), event: 'BetPlaced', viewField: 'lockBlock' });
    for (const id of ['1', '2']) node.add(id, 5_000_000 + Number(id), { viewId: '7', viewBlock: 5_000_090 });
    const bets = ['1', '2'].map(id => ({ id, roundId: '7' }));
    assert.deepEqual(plain(await page(node).lookupHouseBetTxHashes(kind, ME, bets)), expected(['1', '2']));
    assert.deepEqual([node.getLogs.length, node.calls.length], [2, 1]);
  });
}

test('锁定很晚的旧局：一段找不到会继续往前，仍在 10 次以内', async (t) => {
  const node = await chain(t, { abi: houseGameAbi('coin'), event: 'BetPlaced', viewField: 'lockBlock' });
  node.add('1', 5_000_000, { viewId: '7', viewBlock: 5_250_000 });
  assert.deepEqual(plain(await page(node).lookupHouseBetTxHashes('coin', ME, [{ id: '1', roundId: '7' }])), expected(['1']));
  assert.equal(node.getLogs.length, 4);
});

const json = (value, ok = true) => async () => ({ ok, json: async () => value });
const fromExplorer = (log, change = {}) => ({ address: log.address, topics: log.topics, data: log.data, transactionHash: log.transactionHash, ...change });

test('浏览器查得到就不打 getLogs；Blockscout 补的 null topic 也认得', async (t) => {
  const node = await chain(t); node.add('1', 5);
  const ui = page(node, { explorer: 'https://scan.example', fetch: json({ status: '1', result: [fromExplorer(node.logs[0], { topics: [...node.logs[0].topics, null] })] }) });
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
  assert.equal(node.getLogs.length, 0);
});

test('浏览器回错格式、别人的日志或失败：不显示错的哈希，改走 RPC 找到对的', async (t) => {
  const node = await chain(t); node.add('1', node.head - 5); node.add('2', node.head - 6, { player: OTHER });
  const [mine, theirs] = node.logs; const wrong = hashOf(666);
  const bodies = {
    'etherscan NOTOK': json({ status: '0', message: 'NOTOK', result: 'Invalid API URL endpoint, use api.bscscan.com' }),
    'null': json(null), '阵列': json([]), 'result 是物件': json({ result: { a: 1 } }), 'result 有杂物': json({ result: [null, 1, 'x', {}, { topics: 'abc', transactionHash: wrong }] }),
    '哈希不是 32 字节': json({ result: [fromExplorer(mine, { transactionHash: '0x1234' })] }),
    '哈希是网页': json({ result: [fromExplorer(mine, { transactionHash: '<b>hi</b>' })] }),
    '别的合约': json({ result: [fromExplorer(mine, { address: ROUTER_2, transactionHash: wrong })] }),
    '别人的局，局号被改成我的': json({ result: [fromExplorer(theirs, { topics: [theirs.topics[0], mine.topics[1], theirs.topics[2], theirs.topics[3]], transactionHash: wrong })] }),
    'HTTP 403': json('x', false), '不是 JSON': async () => ({ ok: true, json: async () => { throw new SyntaxError('html'); } }),
    '跨域被挡': async () => { throw new TypeError('Failed to fetch'); },
  };
  for (const [name, fetch] of Object.entries(bodies)) {
    const ui = page(node, { explorer: 'https://scan.example', fetch });
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']), name);
  }
});

test('浏览器一直不回应：到时间就放弃，改走 RPC', async (t) => {
  const node = await chain(t); node.add('1', node.head - 5);
  let signal;
  const ui = page(node, { explorer: 'https://scan.example', fetch: (_url, options) => new Promise((_resolve, reject) => {
    signal = options?.signal; signal?.addEventListener('abort', () => reject(signal.reason));
    if (!signal) setTimeout(() => reject(new Error('没有超时')), 9_000);
  }) });
  // AbortSignal.timeout 的计时器不会撑住 process，测试自己撑着。
  const keep = setInterval(() => {}, 1_000); t.after(() => clearInterval(keep));
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
  assert.ok(signal?.aborted, '要带超时');
});

// ---------- 外部来源的日志逐笔核对：RPC 与浏览器走同一个入口 ----------

/** 把一笔正确的日志改坏一个地方；其余都对，才知道是哪个核对挡下来的。 */
const SPOILED = {
  别的玩家: log => ({ ...log, topics: log.topics.map(topic => topic === ethers.utils.hexZeroPad(ME, 32).toLowerCase() ? ethers.utils.hexZeroPad(OTHER, 32).toLowerCase() : topic) }),
  别的合约: log => ({ ...log, address: ROUTER_2 }),
  别的事件: (log, iface) => ({ ...log, topics: [iface.getEventTopic('RoundSettled'), ...log.topics.slice(1, 3)], data: ethers.utils.hexZeroPad('0x', 64) }),
  少了玩家: log => ({ ...log, topics: log.topics.slice(0, 1) }),
  哈希不是32字节: log => ({ ...log, transactionHash: '0x1234' }),
  没有哈希: log => ({ ...log, transactionHash: null }),
};
for (const [name, spoil] of Object.entries(SPOILED)) {
  for (const source of ['RPC', '浏览器']) {
    test(`${source}回传的日志不符（${name}）：丢掉，不显示也不记住`, async (t) => {
      const node = await chain(t); node.add('1', node.head - 5);
      const good = node.logs[0];
      const bad = { ...spoil(good, node.iface), transactionHash: spoil(good, node.iface).transactionHash === good.transactionHash ? hashOf(666) : spoil(good, node.iface).transactionHash };
      const rpc = source === 'RPC';
      if (rpc) { node.ignoreFilters = true; node.logs = [bad]; }
      const ui = page(node, rpc ? {} : { explorer: 'https://scan.example', fetch: async () => ({ ok: true, json: async () => ({ result: [bad] }) }) });
      assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), rpc ? {} : expected(['1']), rpc ? '' : '浏览器的不能用，要改走 RPC');
    });
  }
}

test('故障 RPC 把对的和不符的混在一起回：只留对的，不管先后', async (t) => {
  for (const order of [logs => logs, logs => [...logs].reverse()]) {
    const node = await chain(t); node.add('1', node.head - 5); node.add('1', node.head - 4, { player: OTHER, address: ROUTER_2, viewPlayer: ME });
    node.logs[1].transactionHash = hashOf(666); node.logs = order(node.logs); node.ignoreFilters = true;
    assert.deepEqual(plain(await page(node).lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
  }
});

for (const kind of ['coin', 'lucky', 'dice', 'paigow']) {
  test(`${kind}：故障 RPC 回别的玩家的注单，不会当成自己的`, async (t) => {
    const node = await chain(t, { abi: houseGameAbi(kind), event: 'BetPlaced', viewField: 'lockBlock' });
    node.add('7', node.head - 5, { player: OTHER, viewId: '3' }); node.ignoreFilters = true;
    assert.deepEqual(plain(await page(node).lookupHouseBetTxHashes(kind, ME, [{ id: '7', roundId: '3' }])), {});
  });
}

for (const [name, change] of [['缺少', ({ address: _, ...log }) => log], ['null', log => ({ ...log, address: null })], ['空字串', log => ({ ...log, address: '' })]]) {
  test(`浏览器日志的合约地址${name}：不接受，改走 RPC`, async (t) => {
    const node = await chain(t); node.add('1', node.head - 5);
    const fake = { ...change(node.logs[0]), transactionHash: hashOf(666) };
    const ui = page(node, { explorer: 'https://scan.example', fetch: async () => ({ ok: true, json: async () => ({ result: [fake] }) }) });
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
    assert.equal(node.getLogs.length, 1);
  });
}

// ---------- 记忆与排队要分 RPC、分链 ----------

test('同一页换 RPC：找不到、找到的记忆都不沿用，换回来也不会拿错', async (t) => {
  const a = await chain(t, { abi: RPS, view: null, head: 50 }); const b = await chain(t, { abi: RPS, view: null, head: 50 });
  const node = { router: ROUTER, contract: () => a.contract() }; const ui = page(node);
  a.add('2', 20); b.add('1', 20); b.add('2', 20); b.logs[1].transactionHash = hashOf(777);
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1', '2'])), expected(['2']));
  node.contract = () => b.contract();
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1', '2'])), { ...expected(['1']), 2: hashOf(777) });
  node.contract = () => a.contract();
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1', '2'])), expected(['2']));
  assert.deepEqual([a.getLogs.length, b.getLogs.length], [1, 1], '换回来不用重查');
});

test('RPC 网址相同但链不同：记忆不共用', async (t) => {
  const node = await chain(t, { abi: RPS, view: null, head: 50 }); const ui = page(node);
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), {});
  node.add('1', 20);
  node.contract = () => new ethers.Contract(ROUTER, RPS, new ethers.providers.StaticJsonRpcProvider(node.url, 2));
  assert.deepEqual(plain(await ui.lookupRpsTxHashes(ME, ['1'])), expected(['1']));
});

test('旧 RPC 还没回应时换 RPC：不用排在它后面，旧的晚回来也不会写进新的', { timeout: 10_000 }, async (t) => {
  const a = await chain(t); const b = await chain(t); let release;
  a.add('1', a.head - 5); a.logs[0].transactionHash = hashOf(666); b.add('1', b.head - 5); a.hold = new Promise(resolve => { release = resolve; });
  const node = { router: ROUTER, contract: () => a.contract() }; const ui = page(node);
  const old = ui.lookupNiuniuTxHashes(ME, ['1']);
  while (!a.getLogs.length) await new Promise(resolve => setTimeout(resolve, 5));
  node.contract = () => b.contract();
  const fresh = await Promise.race([ui.lookupNiuniuTxHashes(ME, ['1']), new Promise(resolve => setTimeout(resolve, 3000, '还在等旧的 RPC'))]);
  release(); await old;
  assert.deepEqual(plain(fresh), expected(['1']));
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1']));
});

// ---------- 「找不到」只能来自真的扫过：提示区块往下没扫过的，下次要接着查 ----------

const HOUSE_COIN = { abi: houseGameAbi('coin'), event: 'BetPlaced', viewField: 'lockBlock' };
const openCoin = async (ui, ids) => plain(await ui.lookupHouseBetTxHashes('coin', ME, ids.map(id => ({ id, roundId: id }))));
/** 每注相隔 20 万块，都在最近 10 万块之外；`gap` 是下注比锁定早几块。 */
const addOldBets = (node, count, gap = 5) => range(1, count).map((id) => { const lock = node.head - 200_000 * Number(id); node.add(id, lock - gap, { viewBlock: lock }); return id; });
/** 同一个区块不可以在两次请求里都查过。 */
const assertNoOverlap = (ranges) => {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  sorted.slice(1).forEach((item, index) => assert.ok(item.from > sorted[index].to, `重查了 ${item.from}～${sorted[index].to}`));
};
const TWICE_429 = (_range, nth) => nth > 1 ? { status: 429, message: 'Too Many Requests' } : null;

for (const [name, options, open] of [
  ['二十一点', { abi: BLACKJACK }, (ui, ids) => ui.lookupBlackjackTxHashes(ME, ids)],
  ...['coin', 'lucky', 'dice', 'paigow'].map(kind => [kind, { ...HOUSE_COIN, abi: houseGameAbi(kind) }, (ui, ids) => ui.lookupHouseBetTxHashes(kind, ME, ids.map(id => ({ id, roundId: id })))]),
]) {
  test(`${name}：查提示区块时连续两次 429，恢复后重开全部找得到`, async (t) => {
    const node = await chain(t, options); const ids = addOldBets(node, 5); node.onLogs = TWICE_429;
    const ui = page(node);
    assert.deepEqual(plain(await open(ui, ids)), {}); assert.equal(node.getLogs.length, 3);
    node.onLogs = null; node.getLogs.length = 0;
    assert.deepEqual(plain(await open(ui, ids)), expected(ids));
    assert.equal(node.getLogs.length, 5, '最近 10 万块查过了，不用重查');
  });
}

test('健康节点 14 注、每注相隔 20 万块：第一次 9 注，重开接着查完；查过的不重查，再开不查', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 14); const ui = page(node);
  assert.deepEqual(await openCoin(ui, ids), expected(range(1, 9))); assert.equal(node.getLogs.length, MAX);
  const reads = node.calls.length;
  assert.deepEqual(await openCoin(ui, ids), expected(ids)); assert.equal(node.getLogs.length, MAX + 5);
  assert.equal(node.calls.length, reads, '提示区块读过了，不用重读');
  assertNoOverlap(node.getLogs);
  await openCoin(ui, ids); assert.equal(node.getLogs.length, MAX + 5);
});

for (const message of ['Archive requests require a personal token', 'limit exceeded']) {
  test(`旧区段被拒（${message}）：暂停期间不送，10 分钟后恢复全部找得到`, async (t) => {
    const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 2); const clock = { now: 1_000_000 };
    node.onLogs = (_range, nth) => nth > 1 ? { status: 403, message } : null;
    const ui = page(node, { Date: { now: () => clock.now } });
    assert.deepEqual(await openCoin(ui, ids), {}); const sent = node.getLogs.length; assert.ok(sent <= MAX);
    node.onLogs = null;
    assert.deepEqual(await openCoin(ui, ids), {}); assert.equal(node.getLogs.length, sent);
    clock.now += 11 * 60_000;
    assert.deepEqual(await openCoin(ui, ids), expected(ids));
  });
}

test('边界：锁定在最近 10 万块内、下注在范围外，还没往下查就停了，重开要找得到', async (t) => {
  const node = await chain(t, HOUSE_COIN); node.add('1', node.head - 150_000, { viewBlock: node.head - 99_990 }); node.onLogs = TWICE_429;
  const ui = page(node);
  assert.deepEqual(await openCoin(ui, ['1']), {});
  node.onLogs = null;
  assert.deepEqual(await openCoin(ui, ['1']), expected(['1']));
  assertNoOverlap(node.getLogs.filter((_item, index) => index === 0 || index > 2));
});

test('边界：每注都要查两段才找得到，第一次只来得及各查一段，重开从停下的地方接着查', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = range(1, 9).map((id) => { const lock = node.head - 400_000 * Number(id); node.add(id, lock - 150_000, { viewBlock: lock }); return id; });
  const ui = page(node);
  assert.deepEqual(await openCoin(ui, ids), {}); assert.equal(node.getLogs.length, MAX);
  assert.deepEqual(await openCoin(ui, ids), expected(ids)); assert.equal(node.getLogs.length, MAX + 9);
  assertNoOverlap(node.getLogs);
});

for (const [name, limit] of [['收 10 万块', Infinity], ['只收 100 块', 100]]) {
  test(`真的没有日志的注单（RPC ${name}）：提示往下扫满 10 段就记成找不到，之后不再查`, async (t) => {
    const node = await chain(t, HOUSE_COIN); addOldBets(node, 1); node.logs.length = 0; node.onLogs = refuse(limit);
    const ui = page(node); const sent = [];
    for (let open = 0; open < 4; open += 1) { const before = node.getLogs.length; assert.deepEqual(await openCoin(ui, ['1']), {}); sent.push(node.getLogs.length - before); }
    assert.ok(sent.every(count => count <= MAX), `${sent}`);
    assert.deepEqual(sent.slice(2), [0, 0], `${sent}`);
    const scanned = node.getLogs.filter(item => item.size <= limit && item.to < node.head);
    assert.equal(scanned.length, 10, `${sent}`); assertNoOverlap(scanned);
  });
}

test('读局一次只读 1 个，不会占满下注也在用的连线', async (t) => {
  const node = await chain(t); const ids = range(1, 12); ids.forEach(id => node.add(id, node.head - 200_000 - Number(id))); node.callDelay = 20;
  assert.deepEqual(plain(await page(node).lookupNiuniuTxHashes(ME, ids)), expected(ids));
  assert.equal(node.calls.length, 12); assert.equal(node.maxCalls, 1);
});

test('开奖类读局也一次只读 1 个；其中一个失败不影响其他', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 6); node.callDelay = 20; let nth = 0;
  node.onCall = () => ++nth === 1 ? { code: -32603, status: 500, message: 'internal error' } : null;
  const ui = page(node); const first = await openCoin(ui, ids);
  assert.equal(Object.keys(first).length, 5); assert.equal(node.maxCalls, 1);
  assert.deepEqual(await openCoin(ui, ids), expected(ids));
});

test('中间查了别的清单：先前没查完的进度还在，不会重查', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 14); const ui = page(node);
  await openCoin(ui, ids); assert.equal(node.getLogs.length, MAX);
  assert.deepEqual(await openCoin(ui, ['10']), expected(['10'])); assert.equal(node.getLogs.length, MAX + 1);
  assert.deepEqual(await openCoin(ui, ids), expected(ids)); assert.equal(node.getLogs.length, MAX + 5);
  assertNoOverlap(node.getLogs);
});

// ---------- 已找到的先回给画面；卡住的读局、关掉记录、节点落后 ----------

/** `useTxHashLookup` 用真的 Vue 跑；`stop` 等于关掉记录（组件卸载）。 */
const { useTxHashLookup } = load('../src/composables/useTxHashLookup.ts', { vue }, { AbortController });
function drawer(source, lookup, owner) {
  const scope = vue.effectScope();
  const hashes = scope.run(() => useTxHashLookup(source, lookup, owner));
  return { get shown() { return plain(hashes.value); }, stop: () => scope.stop() };
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
/** 链高前进（或倒退）几块；ethers 同一毫秒内会沿用上一次读到的链高，所以隔几毫秒。 */
const advance = async (node, blocks) => { node.head += blocks; await sleep(5); };
const until = async (done, ms = 5_000) => { const end = Date.now() + ms; while (!done()) { assert.ok(Date.now() < end, '等太久'); await sleep(5); } };
const coinBets = ids => ids.map(id => ({ id, roundId: id }));
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
/** 把 10 秒以上的逾时缩成 150 毫秒，测试不用真的等。 */
const SHORT = { setTimeout: (run, ms) => setTimeout(run, ms >= 10_000 ? 150 : ms) };
const NEVER = new Promise(() => {});

test('已找到的先回：最近的哈希不用等旧局的区块号读完；最后全部都有', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = ['100', ...addOldBets(node, 5)]; node.add('100', node.head - 50, { viewBlock: node.head - 40 });
  const gate = deferred(); node.callHold = () => gate.promise;
  const found = []; const lookup = page(node).lookupHouseBetTxHashes('coin', ME, coinBets(ids), { onFound: hashes => found.push(plain(hashes)) });
  await until(() => node.calls.length === 1); await sleep(50);
  assert.deepEqual(found.at(-1), expected(['100'])); assert.equal(node.calls.length, 1);
  gate.resolve(); assert.deepEqual(plain(await lookup), expected(ids)); assert.deepEqual(found.at(-1), expected(ids)); assert.equal(node.maxCalls, 1);
});

test('排在别的查询后面时，记得的哈希马上回，不用等前一轮', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 3); node.add('100', node.head - 50, { viewBlock: node.head - 40 });
  const ui = page(node); await openCoin(ui, ['100']); const gate = deferred(); node.callHold = () => gate.promise;
  const first = openCoin(ui, ids); await until(() => node.calls.length === 1);
  let shown; const second = ui.lookupHouseBetTxHashes('coin', ME, coinBets(['100', '1']), { onFound: (hashes) => { shown ??= plain(hashes); } });
  await until(() => shown); assert.deepEqual(shown, expected(['100']));
  gate.resolve(); await first; assert.deepEqual(plain(await second), expected(['1', '100']));
});

test('查最近 10 万块途中换了清单：前一轮找到的，轮到时马上回给新清单，不等旧局读完', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = ['100', ...addOldBets(node, 3)]; node.add('100', node.head - 50, { viewBlock: node.head - 40 });
  const ui = page(node); const logs = deferred(); const gate = deferred(); node.hold = logs.promise; node.callHold = () => gate.promise; const stop = new AbortController(); const found = [];
  const first = ui.lookupHouseBetTxHashes('coin', ME, coinBets(ids), { signal: stop.signal }); await until(() => node.getLogs.length === 1); stop.abort();
  const second = ui.lookupHouseBetTxHashes('coin', ME, coinBets([...ids, '9']), { onFound: hashes => found.push(plain(hashes)) }); logs.resolve();
  await until(() => node.calls.length === 1); await sleep(50); assert.deepEqual(found.at(-1), expected(['100']));
  gate.resolve(); await first; assert.deepEqual(plain(await second), expected(ids));
});

test('换账号：前一个账号晚到的部分结果与最后结果都不写进画面，旧账号的哈希立刻拿掉', async () => {
  const account = vue.ref('A'); const tasks = {};
  const ui = drawer(() => account.value, (task) => { const done = deferred(); tasks[account.value] = { ...task, ...done }; task?.onFound({}); return done.promise; });
  tasks.A.onFound?.({ 1: 'A 的' }); assert.deepEqual(ui.shown, { 1: 'A 的' });
  account.value = 'B'; await vue.nextTick();
  assert.deepEqual(ui.shown, {}); assert.equal(tasks.A.signal?.aborted, true); assert.equal(tasks.B.signal.aborted, false);
  tasks.A.onFound({ 1: 'A 的', 2: 'A 晚到的' }); tasks.A.resolve({ 1: 'A 的', 3: 'A 最后的' }); await sleep(5);
  assert.deepEqual(ui.shown, {});
  tasks.B.onFound({ 4: 'B 的' }); assert.deepEqual(ui.shown, { 4: 'B 的' });
  tasks.B.resolve({ 4: 'B 的', 5: 'B 的' }); await sleep(5); assert.deepEqual(ui.shown, { 4: 'B 的', 5: 'B 的' }); ui.stop();
});

test('换账号（接真的回查）：两个账号的清单局号相同，也不会显示前一个账号的哈希', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = ['100', ...addOldBets(node, 3)]; node.add('100', node.head - 50, { viewBlock: node.head - 40 });
  const gate = deferred(); node.callHold = () => gate.promise; const lib = page(node); const account = vue.ref(ME);
  const ui = drawer(() => account.value, task => lib.lookupHouseBetTxHashes('coin', account.value, coinBets(ids), task));
  await until(() => ui.shown['100']); account.value = OTHER; await vue.nextTick(); await sleep(20);
  assert.deepEqual(ui.shown, {}); gate.resolve(); await sleep(300); assert.deepEqual(ui.shown, {});
  account.value = ME; await until(() => Object.keys(ui.shown).length === 4); assert.deepEqual(ui.shown, expected(ids)); ui.stop();
});

test('卡住的一局：到时间就跳过，后面的照样找到；不记成找不到，恢复后重开就有', { timeout: 10_000 }, async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 4); node.callHold = id => id === '1' ? NEVER : null;
  const ui = page(node, SHORT);
  assert.deepEqual(await openCoin(ui, ids), expected(['2', '3', '4'])); assert.equal(node.calls.length, 4);
  node.callHold = null; assert.deepEqual(await openCoin(ui, ids), expected(ids)); assertNoOverlap(node.getLogs);
});

test('同一局的好几注只等一次；整个节点都卡住时最多留 2 个没回来的读局', { timeout: 10_000 }, async (t) => {
  const node = await chain(t, HOUSE_COIN); addOldBets(node, 4); node.callHold = id => id === '1' ? NEVER : null;
  const bets = [{ id: '1', roundId: '1' }, { id: '11', roundId: '1' }, { id: '12', roundId: '1' }, ...coinBets(['2', '3', '4'])];
  assert.deepEqual(plain(await page(node, SHORT).lookupHouseBetTxHashes('coin', ME, bets)), expected(['2', '3', '4'])); assert.equal(node.calls.length, 4);
  node.calls.length = 0; node.callHold = () => NEVER;
  assert.deepEqual(await openCoin(page(node, SHORT), range(1, 4)), {}); assert.equal(node.calls.length, 2);
});

test('一直卡住的两局不会让后面的永远轮不到：下次先读别的', { timeout: 10_000 }, async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 5); node.callHold = id => ['1', '2'].includes(id) ? NEVER : null;
  const ui = page(node, SHORT); await openCoin(ui, ids);
  assert.deepEqual(await openCoin(ui, ids), expected(['3', '4', '5']));
});

test('读区块号途中关掉记录：不再读局、不再送 getLogs；重开接着读，读过的不重读', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 5); const lib = page(node); const gate = deferred();
  node.callHold = id => id === '2' ? gate.promise : null;
  const open = () => drawer(() => 'x', task => lib.lookupHouseBetTxHashes('coin', ME, coinBets(ids), task));
  const first = open(); await until(() => node.calls.length === 2); first.stop(); gate.resolve(); await sleep(200);
  assert.deepEqual([node.calls.length, node.getLogs.length], [2, 1]);
  const again = open(); await until(() => Object.keys(again.shown).length === 5); again.stop();
  assert.deepEqual([node.calls.length, node.getLogs.length], [6, 6], '第 1 局不重读，第 2 局途中被取消要重读，最近 10 万块不重查'); assertNoOverlap(node.getLogs);
});

test('往回扫途中关掉记录：扫过的进度留着，重开从停下的地方接着查', async (t) => {
  const node = await chain(t, HOUSE_COIN); const lock = node.head - 1_000_000; node.add('1', lock - 750_000, { viewBlock: lock }); const lib = page(node); const stop = new AbortController();
  node.onLogs = (_range, nth) => { if (nth === 4) stop.abort(); return null; };
  await lib.lookupHouseBetTxHashes('coin', ME, coinBets(['1']), { signal: stop.signal }); await sleep(100);
  assert.equal(node.getLogs.length, 4);
  assert.deepEqual(await openCoin(lib, ['1']), expected(['1'])); assert.equal(node.getLogs.length, 10);
  assert.deepEqual(node.getLogs[4], node.getLogs[3], '第 4 段途中被取消，只有它重查'); assertNoOverlap(node.getLogs.toSpliced(3, 1));
});

test('读链高途中关掉记录：不送 getLogs', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 2); const stop = new AbortController(); node.onHead = () => stop.abort();
  await page(node).lookupHouseBetTxHashes('coin', ME, coinBets(ids), { signal: stop.signal }); assert.deepEqual([node.calls.length, node.getLogs.length], [0, 0]);
});

test('还在排队就关掉记录：轮到时什么都不送', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 2); const ui = page(node); const gate = deferred(); node.callHold = () => gate.promise;
  const first = openCoin(ui, ['1']); await until(() => node.calls.length === 1); const stop = new AbortController();
  const second = ui.lookupHouseBetTxHashes('coin', ME, coinBets(ids), { signal: stop.signal }); stop.abort(); gate.resolve();
  await first; const sent = [node.calls.length, node.getLogs.length]; await second; assert.deepEqual([node.calls.length, node.getLogs.length], sent);
});

test('刚下的注还没读区块号就关掉记录，而且节点落后：重开要找得到', async (t) => {
  const node = await chain(t); const block = node.head + 2; node.add('1', block); const log = node.logs.pop(); const ui = page(node); const stop = new AbortController();
  node.callHold = async () => stop.abort(); node.add('2', node.head - 500_000);
  await ui.lookupNiuniuTxHashes(ME, ['2', '1'], { signal: stop.signal }); assert.equal(node.calls.length, 1);
  node.callHold = null; await advance(node, 30); node.logs.push(log);
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['2', '1'])), expected(['1', '2']));
});

for (const behind of [3, 9]) {
  test(`未锁定的局，节点落后 ${behind} 块：第一次没找到不算数，跟上后重开就有，而且只多查 1 次`, async (t) => {
    const node = await chain(t, HOUSE_COIN); node.add('1', node.head + behind, { viewBlock: 0 }); const ui = page(node);
    assert.deepEqual(await openCoin(ui, ['1']), {}); assert.equal(node.getLogs.length, MAX);
    await advance(node, 400_000); assert.deepEqual(await openCoin(ui, ['1']), expected(['1'])); assert.equal(node.getLogs.length, MAX + 1);
  });
}

test('未锁定的局落后没找到，之后才锁定：重开用新的区块号也找得到', async (t) => {
  const node = await chain(t, HOUSE_COIN); const block = node.head + 4; node.add('1', block, { viewBlock: 0 }); const ui = page(node);
  await openCoin(ui, ['1']); await advance(node, 500); node.logs.length = 0; node.add('1', block, { viewBlock: block + 60 });
  assert.deepEqual(await openCoin(ui, ['1']), expected(['1'])); assert.equal(node.getLogs.length, MAX + 1);
});

test('未锁定而且真的没有日志：会收敛。高度没变不送，前进后每次最多补 1 次，超过起点 10 块就不再查', async (t) => {
  for (const [step, pattern] of [[0, [MAX, 0, 0, 0, 0, 0]], [20, [MAX, 1, 0, 0, 0, 0]], [4, [MAX, 1, 1, 1, 0, 0]]]) {
    const node = await chain(t, HOUSE_COIN); node.add('1', 1, { viewBlock: 0 }); node.logs.length = 0; const ui = page(node); const sent = [];
    for (let open = 0; open < 6; open += 1) { const before = node.getLogs.length; assert.deepEqual(await openCoin(ui, ['1']), {}); sent.push(node.getLogs.length - before); await advance(node, step); }
    assert.deepEqual(sent, pattern, `每次前进 ${step} 块`);
    if (step) { const reads = node.calls.length; await openCoin(ui, ['1']); assert.equal(node.calls.length, reads, '记成找不到后也不再读局'); }
  }
});

test('补查时节点只收 50 块、或刚好失败：失败不算查过，之后仍找得到', async (t) => {
  const node = await chain(t, HOUSE_COIN); node.add('1', node.head + 9, { viewBlock: 0 }); node.onLogs = refuse(50); const ui = page(node);
  for (let open = 0; open < 3; open += 1) await openCoin(ui, ['1']);
  await advance(node, 1_000); node.onLogs = () => ({ status: 429, message: 'Too Many Requests' }); assert.deepEqual(await openCoin(ui, ['1']), {});
  node.onLogs = refuse(50); const before = node.getLogs.length;
  assert.deepEqual(await openCoin(ui, ['1']), expected(['1'])); assert.equal(node.getLogs.length, before + 1);
});

for (const limit of [10, 7, 1]) {
  test(`节点一次只收 ${limit} 块：未锁定的局补查也会收敛，落后的也找得到`, async (t) => {
    const node = await chain(t, HOUSE_COIN); node.add('1', node.head + 9, { viewBlock: 0 }); node.add('2', 1, { viewBlock: 0 }); node.logs.length = 1; node.onLogs = refuse(limit); const ui = page(node); const sent = []; let got;
    for (let open = 0; open < 12; open += 1) { const before = node.getLogs.length; got = await openCoin(ui, ['1', '2']); sent.push(node.getLogs.length - before); await advance(node, 20); }
    assert.deepEqual(got, expected(['1'])); assert.ok(sent.every(count => count <= MAX), `${sent}`); assert.deepEqual(sent.slice(-4), [0, 0, 0, 0], `${sent}`);
  });
}

test('换到更落后的节点、链高倒退：不补查，也不空转；追上后才补', async (t) => {
  const node = await chain(t, HOUSE_COIN); const block = node.head + 2; node.add('1', block, { viewBlock: 0 }); const ui = page(node); await openCoin(ui, ['1']);
  await advance(node, -3); await openCoin(ui, ['1']); assert.equal(node.getLogs.length, MAX);
  await advance(node, 30); assert.deepEqual(await openCoin(ui, ['1']), expected(['1'])); assert.equal(node.getLogs.length, MAX + 1);
});

test('别的注单的区段只盖到一半，不算进这注的 10 段', async (t) => {
  const node = await chain(t, HOUSE_COIN); const [a, b] = [node.head - 250_000, node.head - 300_000];
  node.add('1', a - 5, { viewBlock: a }); node.add('2', b - 970_000, { viewBlock: b }); const ui = page(node); let got;
  for (let open = 0; open < 4; open += 1) got = await openCoin(ui, ['1', '2']);
  assert.deepEqual(got, expected(['1', '2']));
});

test('有准确区块号却没有日志的局：那一块查过就记成找不到，不往回扫', async (t) => {
  const node = await chain(t); node.add('1', node.head - 500_000); node.logs.length = 0; const ui = page(node);
  for (let open = 0; open < 2; open += 1) { assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), {}); assert.equal(node.getLogs.length, 2); }
});

// ---------- 等不到就真的取消传输；链高很低；换账号立刻清空 ----------

const HANG = { 读局: (node) => { node.callHold = () => NEVER; }, 查日志: (node) => { node.hold = NEVER; }, 读链高: (node) => { node.onHead = () => NEVER; } };
for (const [name, hang] of Object.entries(HANG)) {
  test(`${name}一直不回应：逾时后连线放掉，重开 5 次也不会越积越多`, { timeout: 20_000 }, async (t) => {
    const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 8); const lib = page(node, SHORT); hang(node); const left = [];
    for (let open = 0; open < 5; open += 1) { assert.deepEqual(await openCoin(lib, ids), {}); await sleep(30); left.push(node.open); }
    assert.deepEqual(left, [0, 0, 0, 0, 0]);
    node.callHold = null; node.hold = null; node.onHead = null; assert.deepEqual(await openCoin(lib, ids), expected(ids));
  });

  test(`${name}途中关掉记录：不用等逾时，连线马上放掉，重开不用排在它后面`, { timeout: 10_000 }, async (t) => {
    const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 3); const lib = page(node); hang(node);
    const open = () => drawer(() => 'x', task => lib.lookupHouseBetTxHashes('coin', ME, coinBets(ids), task));
    for (let round = 0; round < 3; round += 1) { const ui = open(); await until(() => node.open === 1); await sleep(60); ui.stop(); await until(() => node.open === 0, 500); }
    node.callHold = null; node.hold = null; node.onHead = null; const ui = open(); await until(() => Object.keys(ui.shown).length === 3, 1_000); ui.stop();
  });
}

test('连续换账号，每次都卡在读局：同一时间最多 1 条连线', { timeout: 10_000 }, async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 3); const lib = page(node); node.callHold = () => NEVER; const account = vue.ref(ME);
  const ui = drawer(() => account.value, task => lib.lookupHouseBetTxHashes('coin', account.value, coinBets(ids), task));
  for (let n = 1; n <= 8; n += 1) { await until(() => node.calls.length === n); await sleep(20); assert.equal(node.open, 1); account.value = ethers.utils.hexZeroPad(ethers.utils.hexlify(n), 20); await vue.nextTick(); }
  ui.stop(); await until(() => node.open === 0, 500);
});

test('读局遇到 429：同一次打开内会等一下再试，恢复了就找得到', async (t) => {
  const node = await chain(t, HOUSE_COIN); const ids = addOldBets(node, 2); let nth = 0; node.onCall = () => ++nth <= 2 ? { status: 429, message: 'Too Many Requests' } : null;
  assert.deepEqual(await openCoin(page(node), ids), expected(ids)); assert.equal(node.calls.length, 4);
});

for (const head of [0, 2, 9, 10]) {
  for (const limit of [1, 7, Infinity]) {
    test(`链高 ${head}、一次收 ${limit} 块，节点又落后：补查不会停在负的区块，找得到也会收敛`, async (t) => {
      const node = await chain(t, { ...HOUSE_COIN, head }); node.add('1', head + 3, { viewBlock: 0 }); node.add('2', 1, { viewBlock: 0 }); node.logs.length = 1; node.onLogs = refuse(limit);
      const ui = page(node); const sent = []; let got;
      for (let open = 0; open < 8; open += 1) { const before = node.getLogs.length; got = await openCoin(ui, ['1', '2']); sent.push(node.getLogs.length - before); await advance(node, 20); }
      assert.deepEqual(got, expected(['1'])); assert.ok(sent.every(count => count <= MAX), `${sent}`); assert.deepEqual(sent.slice(-3), [0, 0, 0], `${sent}`);
      assert.ok(node.getLogs.every(item => item.from >= 0 && item.to >= item.from));
    });
  }
}

/** 每次画面更新后（flush: 'post'）看到的账号与哈希。 */
function rendered(t, ui, state) {
  const seen = []; const stop = vue.watchEffect(() => seen.push({ ...state(), hashes: ui.shown }), { flush: 'post' });
  t.after(() => { stop(); ui.stop(); }); return seen;
}
for (const withOwner of [false, true]) {
  test(`换账号（${withOwner ? '有' : '没有'}标明 owner）：读设定还没好，画面也一次都不会出现前一个账号的哈希`, async (t) => {
    const node = await chain(t, HOUSE_COIN); node.add('1', node.head - 50); let gate = null; const lib = page(node, { configLoad: () => gate ? gate.promise : Promise.resolve({}) });
    const account = vue.ref(ME); const ui = drawer(() => `${account.value}:1`, task => lib.lookupHouseBetTxHashes('coin', account.value, coinBets(['1']), task), withOwner ? () => account.value : undefined);
    await until(() => ui.shown['1']); const seen = rendered(t, ui, () => ({ account: account.value })); gate = deferred();
    account.value = OTHER; await vue.nextTick(); assert.deepEqual(ui.shown, {}); gate.resolve(); await sleep(50);
    assert.ok(seen.every(item => item.account !== OTHER || !item.hashes['1']), JSON.stringify(seen));
  });
}

test('同一账号清单多一局：已显示的哈希一次都不闪掉', async (t) => {
  const node = await chain(t, HOUSE_COIN); node.add('1', node.head - 50); node.add('2', node.head - 40); let gate = null; const lib = page(node, { configLoad: () => gate ? gate.promise : Promise.resolve({}) });
  const ids = vue.ref(['1']); const ui = drawer(() => `${ME}:${ids.value}`, task => lib.lookupHouseBetTxHashes('coin', ME, coinBets(ids.value), task), () => ME);
  await until(() => ui.shown['1']); const seen = rendered(t, ui, () => ({ count: ids.value.length })); gate = deferred();
  ids.value = ['2', '1']; await vue.nextTick(); await sleep(20); gate.resolve(); await until(() => ui.shown['2']);
  assert.ok(seen.length > 1 && seen.every(item => item.hashes['1']), JSON.stringify(seen)); assert.deepEqual(ui.shown, expected(['1', '2']));
});

test('先回的部分结果只含这次清单里的局', async (t) => {
  const node = await chain(t); node.add('1', node.head - 10); node.add('2', node.head - 20); const ui = page(node); await ui.lookupNiuniuTxHashes(ME, ['1', '2']);
  const seen = []; await ui.lookupNiuniuTxHashes(ME, ['1'], { onFound: hashes => seen.push(plain(hashes)) }); assert.deepEqual(seen, [expected(['1'])]);
});

test('账号大小写不同也认得是自己的局', async (t) => {
  const node = await chain(t); node.add('1', node.head - 500_000);
  assert.deepEqual(plain(await page(node).lookupNiuniuTxHashes(ME.toLowerCase(), ['1'])), expected(['1']));
});

test('节点回的链高倒退：不补查、不记成找不到，恢复后照样查到', async (t) => {
  const node = await chain(t, { abi: RPS, view: null }); node.add('1', node.head + 10); const lib = page(node); const open = () => lib.lookupRpsTxHashes(ME, ['1']);
  await open(); const before = node.getLogs.length; await advance(node, -20); await open(); assert.equal(node.getLogs.length, before);
  await advance(node, 30); assert.deepEqual(plain(await open()), expected(['1']));
});

test('来源自订的标头照用，内容类型不重复；没订时是 JSON', async (t) => {
  for (const [headers, type] of [[{ 'Content-Type': 'text/plain', 'X-Key': 'k' }, 'text/plain'], [undefined, 'application/json']]) {
    const node = await chain(t); node.add('1', node.head - 500_000); const seen = [];
    node.contract = () => new ethers.Contract(node.router, NIUNIU, new ethers.providers.StaticJsonRpcProvider({ url: node.url, headers }, 1));
    const ui = page(node); node.onRequest = request => seen.push([request.headers['content-type'], request.headers['x-key']]);
    assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1'])); assert.ok(seen.length >= 3);
    assert.ok(seen.every(item => item[0] === type && item[1] === headers?.['X-Key']), JSON.stringify(seen));
  }
});

test('取消请求的讯息不管怎么写，都不会被当成节点说范围太大', { timeout: 10_000 }, async (t) => {
  const node = await chain(t); node.add('1', node.head - 5); node.hold = NEVER; const sizes = () => node.getLogs.map(item => item.size);
  // 有些浏览器的取消错误带数字 code；讯息写成像节点的拒绝也一样。
  const ui = page(node, { ...SHORT, AbortController: class extends AbortController { abort(reason = Object.assign(new Error('block range is too large, max 7 blocks'), { code: 20 })) { super.abort(reason); } } });
  await ui.lookupNiuniuTxHashes(ME, ['1']); node.hold = null; assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1'])); assert.deepEqual(sizes(), [100_000, 100_000]);
});

test('排队等前一轮（没被取消）时，它新找到的在轮到时马上回，不等旧局读完', async (t) => {
  const node = await chain(t, HOUSE_COIN); const old = addOldBets(node, 1); node.add('100', node.head - 50, { viewBlock: node.head - 40 });
  const ui = page(node); const logs = deferred(); const gate = deferred(); node.hold = logs.promise; const found = []; const stop = new AbortController();
  const first = openCoin(ui, ['100']); await until(() => node.getLogs.length === 1); node.callHold = () => gate.promise;
  const second = ui.lookupHouseBetTxHashes('coin', ME, coinBets(['100', ...old]), { signal: stop.signal, onFound: hashes => found.push(plain(hashes)) }); node.hold = NEVER; logs.resolve(); await first;
  await until(() => node.getLogs.length === 2); assert.deepEqual(found, [{}, expected(['100'])]);
  stop.abort(); gate.resolve(); await second;
});

test('连线失败的讯息里刚好有 archive 字样：是暂时性失败，不缩小范围', async (t) => {
  const node = await chain(t); node.add('1', node.head - 5); let broken = true;
  const ui = page(node, { post: async (url, init) => {
    if (broken && JSON.parse(init.body).method === 'eth_getLogs') throw Object.assign(new Error('connect failed https://archive.example/rpc'), { code: 'ECONNRESET' });
    return globalThis.fetch(url, init);
  } });
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), {}); broken = false;
  assert.deepEqual(plain(await ui.lookupNiuniuTxHashes(ME, ['1'])), expected(['1'])); assert.deepEqual(node.getLogs.map(item => item.size), [100_000]);
});
