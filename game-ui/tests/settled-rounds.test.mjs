/**
 * 【补充说明】已结束的局不必每轮重读：数合约函数被读了几次，也确认不该冻结的都还会更新。
 * 使用说明：走正式的 composable、合约读取与 provider，只有链是假的（见 helpers/chain-harness）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ethers } from 'ethers';
import { nextTick } from 'vue';
import { ALICE, BOB, FakeChain, OTHER_ROUTERS, ROUTERS, TOKEN, createLoader, openGame } from './helpers/chain-harness.mjs';

const abis = createLoader();
const ABI = {
  blackjack: abis('@/web3/blackjack/abi').BLACKJACK_GAME_ABI,
  niuniu: abis('@/web3/niuniu/abi').NIUNIU_GAME_ABI,
  fruit: abis('@/web3/fruitMachine/abi').FRUIT_GAME_ABI,
};
/** 每款「读一局」用到的函数，以及结算后的样子。 */
const TABLES = {
  blackjack: { reads: ['getRound', 'getTable'], settledPhase: 5, waitingPhase: 3 },
  niuniu: { reads: ['getRound', 'getTable'], settledPhase: 4, waitingPhase: 2 },
  fruit: { reads: ['getSpin', 'previewSpin'], settledPhase: 4, waitingPhase: 2 },
};
const settled = (payout, extra = {}) => ({ status: 2, payout, amount: 10, stake: 10, bets: [10, 0, 0, 0, 0, 0, 0, 0], outcome: 1, points: 20, ...extra });
const waiting = (extra = {}) => ({ status: 1, payout: 0, amount: 10, stake: 10, bets: [10, 0, 0, 0, 0, 0, 0, 0], outcome: 0, points: 20, ...extra });

/** 一条假链上的牌桌类合约；`rounds` 直接改就是链上状态变了。 */
function tableContract(chain, kind, rounds, address = ROUTERS[kind]) {
  const active = {};
  const read = id => rounds[id] ?? null;
  const phase = row => row.phase ?? (row.status === 2 ? TABLES[kind].settledPhase : TABLES[kind].waitingPhase);
  const round = id => { const row = read(id); return row && { ...row, player: row.player ?? ALICE }; };
  const table = id => { const row = read(id); return row && { ...row, phase: phase(row), playerPoints: row.points }; };
  chain.add(address, ABI[kind], {
    isTokenAllowed: () => true, canPlay: () => true, minStake: () => 1, maxStake: () => 1000, availableLiquidity: () => 100000,
    activeRoundOf: player => active[player] ?? 0, getRound: round, getTable: table, getSpin: round, previewSpin: table,
  });
  return active;
}
async function setup(kind, rounds, ids = Object.keys(rounds).reverse()) {
  const chain = new FakeChain();
  await chain.listen();
  const active = tableContract(chain, kind, rounds);
  const page = await openGame(kind, { chain });
  page.remember(ids);
  const reads = async () => {
    await chain.idle();
    const before = chain.count(...TABLES[kind].reads);
    await page.game.refresh();
    await chain.idle();
    assert.equal(page.game.state.error, '');
    return chain.count(...TABLES[kind].reads) - before;
  };
  return { chain, page, active, reads, history: () => page.game.state.history, close() { page.close(); chain.close(); } };
}
const scenario = (name, kinds, run) => { for (const kind of kinds) test(`${kind}：${name}`, () => run(kind)); };
const ALL = Object.keys(TABLES);

scenario('20 局都结算后，确认过就不再重读，画面不变', ALL, async kind => {
  const h = await setup(kind, Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, settled(100 + i)])));
  try {
    const all = 20 * TABLES[kind].reads.length;
    assert.equal(await h.reads(), all);
    const first = JSON.stringify(h.history());
    assert.equal(h.history().length, 20);
    h.chain.head += 50;
    assert.equal(await h.reads(), all, '隔了够多区块要再读一次确认');
    for (let i = 0; i < 3; i++) { h.chain.head += 5; assert.equal(await h.reads(), 0, '确认后不该再读'); }
    assert.equal(JSON.stringify(h.history()), first);
  } finally { h.close(); }
});

scenario('刚结算、区块还不够深时每轮都重读；重组改掉结果或退回未结算，画面跟着改', ALL, async kind => {
  const rounds = { 1: settled(100) };
  const h = await setup(kind, rounds);
  const n = TABLES[kind].reads.length;
  try {
    assert.equal(await h.reads(), n);
    h.chain.head += 3;
    rounds[1] = settled(0, { outcome: 2 });
    assert.equal(await h.reads(), n);
    assert.equal(h.history()[0].payout, '0');
    // 结果换过，确认要从头算：离第一次看到够远、离换结果不够远，仍要重读。
    h.chain.head += 18;
    assert.equal(await h.reads(), n);
    h.chain.head += 1;
    assert.equal(await h.reads(), n);
    rounds[1] = waiting();
    assert.equal(await h.reads(), n);
    h.chain.head += 100;
    assert.equal(await h.reads(), n);
    rounds[1] = settled(77);
    assert.equal(await h.reads(), n);
    assert.equal(h.history()[0].payout, '77');
    assert.equal(await h.reads(), n, '退回未结算之后，新结果也要重新确认');
  } finally { h.close(); }
});

scenario('没结算的局永远重读，结算后马上显示结果', ALL, async kind => {
  const rounds = { 1: waiting() };
  const h = await setup(kind, rounds);
  const n = TABLES[kind].reads.length;
  try {
    for (let i = 0; i < 4; i++) { assert.equal(await h.reads(), n); h.chain.head += 100; }
    rounds[1] = settled(55);
    assert.equal(await h.reads(), n);
    assert.equal(h.history()[0].payout, '55');
  } finally { h.close(); }
});

scenario('读取失败不留下结果，恢复后读到正确的局', ALL, async kind => {
  const h = await setup(kind, { 1: settled(100), 2: settled(200) });
  const n = TABLES[kind].reads.length;
  try {
    h.chain.fail = call => TABLES[kind].reads.includes(call.name) && call.args[0].eq(1);
    await h.reads(); h.chain.head += 100; await h.reads();
    assert.deepEqual(h.history().map(row => row.id), ['2'], '读不到的局不显示，和以前一样');
    h.chain.fail = () => false;
    assert.equal(await h.reads(), n, '只有读失败的那局要重读');
    assert.deepEqual(h.history().map(row => row.payout), ['200', '100']);
    // 确认那一次读失败，也不能当成确认过。
    h.chain.head += 100;
    h.chain.fail = call => call.name === TABLES[kind].reads[0];
    await h.reads();
    h.chain.fail = () => false;
    assert.equal(await h.reads(), n);
    assert.equal(await h.reads(), 0);
  } finally { h.close(); }
});

scenario('区块高度读不到就不定案，但画面照常', ALL, async kind => {
  const h = await setup(kind, { 1: settled(100) });
  const n = TABLES[kind].reads.length;
  try {
    h.chain.fail = call => call.method === 'eth_blockNumber';
    for (let i = 0; i < 3; i++) { assert.equal(await h.reads(), n); assert.equal(h.history()[0].payout, '100'); h.chain.head += 100; }
  } finally { h.close(); }
});

scenario('切帐号、换合约、换链都不会看到别人的或旧的局', ALL, async kind => {
  const own = { 1: settled(100) };
  const h = await setup(kind, own);
  const settle = async () => { await h.reads(); h.chain.head += 50; await h.reads(); };
  try {
    await settle();
    assert.equal(h.history()[0].payout, '100');
    // 同一个局号在另一个帐号底下要重新读：链上内容换成别的值才看得出有没有拿到旧的。
    own[1] = settled(101);
    h.page.remember([1], { owner: BOB });
    h.page.store.walletAddress = BOB;
    await nextTick();
    await settle();
    assert.equal(h.history()[0].payout, '101');
    h.page.store.walletAddress = ALICE;
    await nextTick();
    await h.reads();
    assert.equal(h.history()[0].payout, '100', '换回来用自己确认过的结果');

    tableContract(h.chain, kind, { 1: settled(300) }, OTHER_ROUTERS[kind]);
    h.page.routersV2[kind] = OTHER_ROUTERS[kind];
    h.page.remember([1], { address: OTHER_ROUTERS[kind] });
    await settle();
    assert.equal(h.history()[0].payout, '300');

    h.chain.contracts.clear();
    tableContract(h.chain, kind, { 1: settled(400) }, OTHER_ROUTERS[kind]);
    h.chain.chainId = h.page.runtime.chainId = 4242;
    h.page.remember([1], { address: OTHER_ROUTERS[kind] });
    await settle();
    assert.equal(h.history()[0].payout, '400');
  } finally { h.close(); }
});

for (const [kind, half] of [['blackjack', { status: 2, phase: 3 }], ['blackjack', { status: 1, phase: 5 }], ['niuniu', { status: 2, phase: 2 }], ['niuniu', { status: 1, phase: 4 }], ['fruit', { status: 2, phase: 2 }], ['fruit', { status: 1, phase: 4 }]]) {
  test(`${kind}：两个读取只有一个说结算了（落在不同节点）不算数 ${JSON.stringify(half)}`, async () => {
    const h = await setup(kind, { 1: { ...settled(100), ...half } });
    try {
      for (let i = 0; i < 4; i++) { assert.equal(await h.reads(), 2); h.chain.head += 100; }
    } finally { h.close(); }
  });
}

test('斗牛：牌型只在写上牌的局显示，逾时没收的局永远是空的；定案后都不变也不再读', async () => {
  const cards = { playerCards: [0, 1, 2, 3, 4], bankerCards: [5, 6, 7, 8, 9] };
  const bull = { bull: true, points: 7, multiplier: 2, highCard: 4 };
  const rounds = {
    1: settled(100, { dealt: true, ...cards, player: ALICE, hands: { player: bull, banker: { multiplier: 1 } } }),
    2: settled(0, { outcome: 3 }),
    3: waiting(),
  };
  const h = await setup('niuniu', rounds);
  const table = h.chain.contracts.get(ROUTERS.niuniu.toLowerCase()).views;
  const plain = table.getTable;
  table.getTable = id => ({ ...plain(id), ...rounds[id].hands });
  const hands = () => h.history().map(row => [row.id, row.playerHand !== '', row.bankerHand !== '']);
  try {
    await h.reads(); h.chain.head += 50; await h.reads();
    const first = JSON.stringify(h.history());
    assert.deepEqual(hands(), [['3', false, false], ['2', false, false], ['1', true, true]]);
    assert.equal(await h.reads(), 2, '只剩还没结算的第 3 局要读');
    assert.equal(JSON.stringify(h.history()), first);
    // 待结算的局还没写牌；结算后牌型要马上出现，不能停在空的。
    rounds[3] = { ...rounds[1], payout: 5 };
    assert.equal(await h.reads(), 2);
    assert.deepEqual(hands()[0], ['3', true, true]);
  } finally { h.close(); }
});

test('二十一点：旧局都定案后，进行中的局结算时牌桌仍停在结算画面（结算音靠它）', async () => {
  const rounds = { 1: settled(100) };
  const h = await setup('blackjack', rounds);
  const { state } = h.page.game;
  try {
    await h.reads(); h.chain.head += 50; await h.reads();
    rounds[2] = waiting(); h.active[ALICE] = 2;
    await h.reads();
    assert.deepEqual([state.roundId, state.table.phase], ['2', TABLES.blackjack.waitingPhase]);
    rounds[2] = settled(20); h.active[ALICE] = 0;
    for (let i = 0; i < 4; i++) {
      await h.reads();
      assert.deepEqual([state.roundId, state.table.phase, state.round.payout], ['2', TABLES.blackjack.settledPhase, '20']);
      h.chain.head += 50;
    }
  } finally { h.close(); }
});

test('水果机：待结算的转盘每轮都排自动结算；重组退回未结算会重新排', async () => {
  const rounds = { 1: waiting(), 2: settled(100) };
  const h = await setup('fruit', rounds);
  const log = () => h.page.shadow.splice(0).join(' ');
  try {
    for (let i = 0; i < 3; i++) {
      await h.reads();
      assert.deepEqual([...h.page.game.state.pending], ['1']);
      assert.match(log(), /^enqueue:\S*1 pump$/);
      h.chain.head += 100;
    }
    rounds[1] = settled(50);
    await h.reads();
    assert.equal(log(), '');
    h.chain.head += 3;
    rounds[1] = waiting();
    await h.reads();
    assert.deepEqual([...h.page.game.state.pending], ['1']);
    assert.match(log(), /^enqueue:\S*1 pump$/);
  } finally { h.close(); }
});

for (const kind of ['blackjack', 'niuniu']) {
  test(`${kind}：旧局都确认后，进行中的局仍每轮重读并排自动结算，待领金额也照常更新`, async () => {
    const rounds = { 1: settled(100) };
    const h = await setup(kind, rounds);
    try {
      await h.reads(); h.chain.head += 50; await h.reads();
      rounds[2] = waiting(); h.active[ALICE] = 2;
      for (let i = 0; i < 3; i++) {
        h.page.shadow.length = 0;
        assert.ok(await h.reads() >= TABLES[kind].reads.length);
        assert.match(h.page.shadow.join(' '), /^enqueue:\S*2 pump$/);
        h.chain.head += 50;
      }
      h.chain.contracts.get(ROUTERS[kind].toLowerCase()).views.pendingWithdrawal = () => 9;
      rounds[2] = settled(20); h.active[ALICE] = 0;
      await h.reads();
      assert.equal(h.history()[0].payout, '20');
      assert.equal(h.page.game.state.withdrawals[0].amount, '9');
    } finally { h.close(); }
  });
}

// ---------- 定案不是永久的：资料源后来变了，20 秒内要跟上 ----------

const TRUST_LIMIT_MS = 20_000;
/** 页面最慢的轮询间隔（水果机 4 秒，加上半秒的计时器误差）。 */
const POLL_MS = 4_500;
/** 闲置时每隔多久轮询一次。 */
const IDLE_POLL_MS = { blackjack: 3000, niuniu: 3000, fruit: 4000 };
/** 照页面的节奏轮询 20 秒，每轮都过一遍 `step`。 */
async function pollFor(h, step, ms = TRUST_LIMIT_MS, every = POLL_MS) {
  for (let passed = every; passed <= ms; passed += every) { h.chain.skew += every; await step(passed); }
}
async function confirmed(kind, rounds) {
  const h = await setup(kind, rounds);
  await h.reads(); h.chain.head += 50; await h.reads();
  assert.equal(await h.reads(), 0);
  return h;
}

scenario('定案后资料源退回未结算（深度重组、节点落后），20 秒内画面跟着改', ALL, async kind => {
  const rounds = { 1: settled(100) };
  const h = await confirmed(kind, rounds);
  try {
    rounds[1] = waiting();
    await pollFor(h, () => h.reads());
    assert.equal(kind === 'fruit' ? h.history()[0].settled : h.history()[0].outcome, kind === 'fruit' ? false : 0);
  } finally { h.close(); }
});

scenario('定案后内容改变（合约升级改写旧局），20 秒内换成新值，而且重新确认', ALL, async kind => {
  const rounds = { 1: settled(100) };
  const h = await confirmed(kind, rounds);
  const n = TABLES[kind].reads.length;
  try {
    rounds[1] = settled(777);
    await pollFor(h, () => h.reads());
    assert.equal(h.history()[0].payout, '777');
    assert.equal(await h.reads(), n, '新内容还没隔 20 块，每轮都要重读');
    h.chain.head += 20;
    assert.equal(await h.reads(), n);
    assert.equal(await h.reads(), 0);
  } finally { h.close(); }
});

scenario('刚续期完链上就变了（最坏情况），页面自己的轮询 20 秒内更正：换新值、退回待结算、整局消失', ALL, async kind => {
  const [first] = TABLES[kind].reads;
  // 每次都信任到最久；时间一次走半秒，和页面的计时器一样。
  const { random } = Math;
  Math.random = () => 0;
  try {
    await Promise.all([() => settled(777), () => waiting(), () => null].map(async change => {
      const rounds = { 1: settled(100) };
      const h = await setup(kind, rounds);
      try {
        const row = () => JSON.stringify(h.history());
        await h.page.mount();
        h.chain.head += 50; await h.page.tick(POLL_MS); await h.page.tick(POLL_MS);
        const before = row(), count = () => h.chain.count(first), seen = count();
        for (let i = 0; count() === seen; i++) { assert.ok(i < 200, '一直没有续期'); await h.page.tick(500); }
        rounds[1] = change();
        let passed = 0;
        while (row() === before && passed < 90_000) { await h.page.tick(500); passed += 500; }
        // 测试里读取不花时间，所以要留 2 秒给真正的网路。
        assert.ok(passed <= TRUST_LIMIT_MS - 2000, `${passed / 1000} 秒才更正`);
      } finally { h.close(); }
    }));
  } finally { Math.random = random; }
});

/** 闲置时下一轮最慢隔多久：间隔，加上半秒一次的计时器误差。 */
const SLOWEST_POLL_MS = { blackjack: 3500, niuniu: 3500, fruit: 4500 };
/** 读取会花时间的页面：20 局、两种代币、水果机已押注（每次都要多试算一次），游戏钱包的手续费预算也读链。 */
async function slowPage(kind, latency, slots) {
  const rounds = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, settled(100 + i)]));
  const chain = new FakeChain();
  await chain.listen();
  const active = tableContract(chain, kind, rounds);
  chain.add(TOKEN, ['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'],
    { symbol: () => 'USD', decimals: () => 18, balanceOf: () => 1000 });
  const page = await openGame(kind, { chain, tokens: [{ address: ethers.constants.AddressZero, label: 'ETH' }, { address: TOKEN, label: 'USD' }] });
  const ids = Object.keys(rounds).reverse();
  page.remember(ids);
  if (kind === 'fruit') page.game.state.bets = { bar: '0.1' };
  chain.useClock(latency, slots);
  await page.mount();
  await page.run(() => page.game.state.history.length === 20);
  // 等第一次确认的区块高度读回来，再让区块往前走。
  await page.run(() => false, { limit: 5000 });
  chain.head += 50;
  await page.run(() => false, { limit: 20_000 });
  const [row] = ids;
  const reads = () => chain.calls.filter(call => TABLES[kind].reads.includes(call.name) && String(call.args[0]) === row);
  const limits = () => chain.count('isPaused');
  /** 等到这一局刚重读完，立刻改掉链上的值；回传那次重读什么时候送出。 */
  const changeAfterRenewal = async () => {
    const before = reads().length;
    await page.run(() => reads().length === before + 2);
    rounds[row] = settled(777);
    return reads().at(-1).at - latency / 2;
  };
  const corrected = () => page.game.state.history.find(item => item.id === row)?.payout === '777';
  return { chain, page, rounds, active, ids, reads, limits, changeAfterRenewal, corrected, close() { page.close(); chain.close(); } };
}
async function longestTrust(run) {
  const { random } = Math;
  Math.random = () => 0;
  try { return await run(); } finally { Math.random = random; }
}
/**
 * 刚续期完就变；到期前 1 毫秒刚好轮询，还拿得到旧值；下一轮又等到最久，而且是来回最多的那种：
 * 要先读限额，二十一点、斗牛还刚好发现新的一局（例如在别的分页开的），要多读牌桌与期限。
 */
async function worstCorrection(kind, latency, slots) {
  const h = await slowPage(kind, latency, slots);
  try {
    const renewedAt = await h.changeAfterRenewal();
    const changedAt = h.chain.clock;
    // 二十一点、斗牛每轮先读一次有没有进行中的局，才读记录。
    const lastHit = renewedAt + h.page.load('@/web3/settledRounds').SETTLED_TRUST_MS - 1 - (kind === 'fruit' ? 0 : latency);
    const until = time => h.page.run(() => false, { every: null, limit: time - h.chain.clock });
    // 先读一次限额，只为了让「下一轮」刚好又轮到要读。
    await until(lastHit - (kind === 'fruit' ? 4000 : 7000));
    void h.page.game.refresh();
    await until(lastHit);
    const seen = h.reads().length, limits = h.limits();
    h.page.ring();
    await until(lastHit + SLOWEST_POLL_MS[kind]);
    assert.deepEqual([h.reads().length, h.limits()], [seen, limits], '到期前那一轮应该还拿旧值，也不读限额');
    if (kind !== 'fruit') {
      h.rounds[21] = waiting({ pendingBlock: h.chain.head });
      h.active[ALICE] = 21;
    }
    h.page.ring();
    const pollAt = h.chain.clock;
    await h.page.run(h.corrected, { every: null });
    assert.equal(h.limits(), limits + 1, '更正的那一轮要先读限额');
    return { total: h.chain.clock - changedAt, trips: (h.chain.clock - pollAt) / latency };
  } finally { h.close(); }
}
/** 刚续期完就变，玩家接着又玩一局：轮询先变快，结算完再回到闲置；`wait` 是续期后多久开局。 */
async function correctionAfterPlaying(kind, latency, slots, wait) {
  const h = await slowPage(kind, latency, slots);
  try {
    await h.changeAfterRenewal();
    const changedAt = h.chain.clock;
    let total;
    const watch = (done, limit) => h.page.run(() => { if (h.corrected()) total ??= h.chain.clock - changedAt; return done(); }, { limit });
    await watch(() => false, wait);
    h.rounds[21] = waiting();
    h.active[ALICE] = 21;
    // 水果机由页面在转盘后记下编号；二十一点、斗牛由轮询自己发现进行中的局。
    if (kind === 'fruit') h.page.remember([21, ...h.ids]);
    const found = () => h.page.shadow.some(item => item.startsWith('enqueue:'));
    await watch(found, 8000);
    assert.ok(found(), '页面没有发现新的一局');
    await watch(() => false, 1500);
    h.rounds[21] = settled(5);
    h.active[ALICE] = 0;
    await watch(() => total !== undefined && h.page.game.state.history[0].payout === '5');
    assert.equal(h.page.game.state.history[0].payout, '5', '新的一局也要显示结果');
    assert.ok(total !== undefined, '一直没有更正');
    return total;
  } finally { h.close(); }
}

for (const [name, slots] of [['HTTP/2', Infinity], ['HTTP/1.1，最多 6 条连线', 6]]) {
  scenario(`最坏情况，每次读取来回 0.034、0.1、0.3 秒（${name}）：20 秒内更正`, ALL, kind => longestTrust(() => Promise.all([34, 100, 300].map(async latency => {
    const { total, trips } = await worstCorrection(kind, latency, slots);
    if (process.env.SHOW) console.log(`最坏 ${kind} ${name} ${latency}ms：${total / 1000} 秒，那一轮 ${trips} 个来回`);
    assert.ok(total <= TRUST_LIMIT_MS, `来回 ${latency} 毫秒：${total / 1000} 秒才更正`);
  }))));
}
scenario('续期后又玩一局、结算完回到闲置，每次读取来回 0.3 秒、最多 6 条连线：不论何时开局，20 秒内更正', ALL, kind => longestTrust(async () => {
  const waits = Array.from({ length: 10 }, (_, i) => 500 + i * 900);
  const totals = await Promise.all(waits.map(wait => correctionAfterPlaying(kind, 300, 6, wait)));
  if (process.env.SHOW) console.log(`再玩 ${kind} 300ms：${totals.map(total => total / 1000)}`);
  assert.ok(Math.max(...totals) <= TRUST_LIMIT_MS, `${totals.map(total => total / 1000)} 秒才更正`);
}));

scenario('到期重读内容相同就续用：20 局每分钟各重读 4～8 次，不会挤在同一轮，也不必重新确认', ALL, async kind => {
  const h = await confirmed(kind, Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, settled(100 + i)])));
  const n = TABLES[kind].reads.length;
  const first = JSON.stringify(h.history());
  // 时间与随机数都固定，结果才不会因为电脑忙或运气而变。
  h.chain.freeze();
  const { random } = Math;
  let turn = 0;
  Math.random = () => (turn += 0.618) % 1;
  try {
    const perPoll = [];
    await pollFor(h, async () => { perPoll.push(await h.reads() / n); }, 60_000, IDLE_POLL_MS[kind]);
    const total = perPoll.reduce((sum, count) => sum + count, 0);
    assert.ok(total >= 80 && total <= 160, `${perPoll}`);
    assert.ok(Math.max(...perPoll) < 20, `不该挤在同一轮：${perPoll}`);
    assert.equal(JSON.stringify(h.history()), first);
  } finally { Math.random = random; h.close(); }
});

scenario('定案后连线失败：信任期内照常显示；到期后和没有快取时一样少显示那一列、每轮再试，恢复后马上回来', ALL, async kind => {
  const rounds = { 1: settled(100) };
  const h = await confirmed(kind, rounds);
  const n = TABLES[kind].reads.length;
  try {
    h.chain.fail = call => TABLES[kind].reads.includes(call.name);
    await pollFor(h, async passed => {
      const count = await h.reads();
      assert.deepEqual(h.history().map(row => row.payout), count ? [] : ['100'], '读不到就不可以再拿旧值');
      if (passed > 10_000) assert.equal(count, n, '到期后每轮都要再试');
    });
    h.chain.fail = () => false;
    assert.equal(await h.reads(), n);
    assert.equal(h.history()[0].payout, '100');
    assert.equal(await h.reads(), 0, '断线前后内容相同，不必重新确认');
    h.chain.fail = call => TABLES[kind].reads.includes(call.name);
    h.chain.skew += TRUST_LIMIT_MS;
    await h.reads();
    rounds[1] = settled(777);
    h.chain.fail = () => false;
    assert.equal(await h.reads(), n);
    assert.equal(h.history()[0].payout, '777');
  } finally { h.close(); }
});

scenario('定案后链上那一局消失（重组移掉开局，读取 revert）：20 秒内那一列跟着消失，不会再出现', ALL, async kind => {
  const rounds = { 1: settled(100), 2: settled(200) };
  const h = await confirmed(kind, rounds);
  const ids = () => h.history().map(row => row.id);
  try {
    delete rounds[1];
    await pollFor(h, () => h.reads());
    assert.deepEqual(ids(), ['2']);
    for (let i = 0; i < 3; i++) { h.chain.skew += 600_000; await h.reads(); assert.deepEqual(ids(), ['2']); }
    rounds[1] = settled(300);
    await h.reads();
    assert.deepEqual(h.history().map(row => row.payout), ['200', '300'], '重新上链后显示新的内容');
  } finally { h.close(); }
});

scenario('同一条链、同一个合约换 RPC，立刻重读；换回来也不会拿错', ALL, async kind => {
  const h = await confirmed(kind, { 1: settled(100) });
  const lagging = new FakeChain();
  await lagging.listen();
  tableContract(lagging, kind, { 1: waiting() });
  const before = h.page.runtime.rpcUrl;
  try {
    h.page.runtime.rpcUrl = lagging.url;
    await h.page.game.refresh();
    assert.equal(lagging.count(...TABLES[kind].reads), TABLES[kind].reads.length);
    assert.equal(kind === 'fruit' ? h.history()[0].settled : h.history()[0].outcome, kind === 'fruit' ? false : 0);
    h.page.runtime.rpcUrl = before;
    await h.reads();
    assert.equal(h.history()[0].payout, '100');
  } finally { h.close(); lagging.close(); }
});

test('水果机：定案的转盘退回待结算，20 秒内重新排自动结算；中间读取失败过也一样', async () => {
  for (const outage of [false, true]) {
    const rounds = { 1: settled(100) };
    const h = await confirmed('fruit', rounds);
    try {
      rounds[1] = waiting();
      h.page.shadow.length = 0;
      if (outage) h.chain.fail = call => call.name === 'previewSpin';
      await pollFor(h, async () => { await h.reads(); });
      if (outage) {
        assert.deepEqual(h.page.shadow, [], '读不到就不知道要结算，和没有快取时一样');
        h.chain.fail = () => false;
        await h.reads();
      }
      assert.deepEqual([...h.page.game.state.pending], ['1']);
      assert.match(h.page.shadow.join(' '), /^enqueue:\S*1 pump/);
    } finally { h.close(); }
  }
});

// ---------- 水果机：hash 期限前后都不信任，退回待结算才来得及重送 ----------

const { SETTLED_DANGER_BLOCKS: DANGER } = createLoader({ stubs: { '@/web3/shadowWallet': {} } })('@/web3/settledRounds');
const HASH_WINDOWS = [256, 8191];
/** [剩余区块, 可不可以信任]；负数是已过期几块，节点高度退回时还可能回到期限前。 */
const EDGES = [
  [DANGER + 1, true], [DANGER, false], [DANGER - 1, false], [1, false],
  [0, false], [-1, false], [1 - DANGER, false], [-DANGER, false], [-1 - DANGER, true],
];

test('水果机：危险区间固定是 188 块，不跟着信任时间变小（它也用来防高度退回）', () => {
  assert.equal(DANGER, 188);
});

test('水果机：危险区间的边界，定案与续期都一样（256 块与 8191 块两种期限）', async () => {
  // 一个边界接一个边界，两种期限一起跑：同时开太多页，电脑忙时背景读取会来不及。
  for (const [left, trusted] of EDGES) await Promise.all(HASH_WINDOWS.map(async window => {
    const head = 20_000, label = `期限 ${window}，剩 ${left} 块`;
    const h = await setup('fruit', { 1: settled(100, { spinBlock: head + left - window }) });
    try {
      h.chain.head = head - 20;
      await h.reads();
      h.chain.head = head;
      assert.equal(await h.reads(), 2);
      assert.equal(await h.reads(), trusted ? 0 : 2, `定案：${label}`);
    } finally { h.close(); }
    const renew = await setup('fruit', { 1: settled(100, { spinBlock: head + left - window }) });
    try {
      // 先在离期限还远的地方定案（开局后第 21～41 块），再让区块走到边界。
      renew.chain.head = head + left - window + 21;
      await renew.reads(); renew.chain.head += 20; await renew.reads();
      assert.equal(await renew.reads(), 0, label);
      renew.chain.head = head;
      renew.chain.skew += TRUST_LIMIT_MS;
      assert.equal(await renew.reads(), 2);
      assert.equal(await renew.reads(), trusted ? 0 : 2, `续期：${label}`);
    } finally { renew.close(); }
  }));
});

test('水果机：定案后区块高度读不到就不续期，恢复后再续', async () => {
  const h = await confirmed('fruit', { 1: settled(100, { spinBlock: 1000 }) });
  try {
    h.chain.fail = call => call.method === 'eth_blockNumber';
    h.chain.skew += TRUST_LIMIT_MS;
    for (let i = 0; i < 3; i++) { assert.equal(await h.reads(), 2); assert.equal(h.history()[0].payout, '100'); }
    h.chain.fail = () => false;
    assert.equal(await h.reads(), 2);
    assert.equal(await h.reads(), 0);
  } finally { h.close(); }
});

test('水果机：危险区间内退回待结算，页面自己的下一轮轮询就重新排结算', async () => {
  const rounds = { 1: settled(100, { spinBlock: 1000 }) };
  const h = await setup('fruit', rounds);
  try {
    await h.page.mount();
    h.chain.head += 40; await h.page.tick(POLL_MS);
    let before = h.chain.count('getSpin');
    await h.page.tick(POLL_MS);
    assert.equal(h.chain.count('getSpin'), before, '离期限还远，已定案');
    h.chain.head = 1000 + 256 - 60; await h.page.tick(TRUST_LIMIT_MS);
    for (let i = 0; i < 3; i++) {
      before = h.chain.count('getSpin');
      await h.page.tick(POLL_MS);
      assert.equal(h.chain.count('getSpin'), before + 1, '危险区间每轮都要重读');
    }
    h.page.shadow.length = 0;
    rounds[1] = waiting({ spinBlock: 1000 });
    await h.page.tick(POLL_MS);
    assert.match(h.page.shadow.join(' '), /^enqueue:\S*1 pump/);
  } finally { h.close(); }
});

test('水果机：刚过期时已结算，节点高度退回期限前又变回待结算，页面自己的下一轮轮询就重新排结算', async () => {
  for (const window of HASH_WINDOWS) {
    const deadline = 1000 + window;
    const rounds = { 1: settled(100, { spinBlock: 1000 }) };
    const h = await setup('fruit', rounds);
    try {
      h.chain.head = deadline - 10;
      await h.page.mount();
      // 只走一轮就退回：如果过期后给了信任，这时才刚给，下一轮一定还没到期。
      h.chain.head = deadline + 10;
      await h.page.tick(POLL_MS);
      h.page.shadow.length = 0;
      h.chain.head = deadline - 30;
      rounds[1] = waiting({ spinBlock: 1000 });
      await h.page.tick(POLL_MS);
      assert.match(h.page.shadow.join(' '), /^enqueue:\S*1 pump/, `期限 ${window} 块`);
    } finally { h.close(); }
  }
});

// ---------- 快取本身 ----------

function rounds(options = {}) {
  const chain = { head: 100, wait: null, now: 1_000_000, url: 'https://a.example/Key', random: 0.5 };
  const makeReader = () => ({ getBlockNumber: async () => { const { late } = chain; await chain.wait; return late ?? chain.head; } });
  const first = makeReader();
  const readers = new Map();
  /** `chain.reader` 换成别的物件就等于换了连线。 */
  const reader = () => {
    if (!chain.reader) return first;
    if (!readers.has(chain.reader)) readers.set(chain.reader, makeReader());
    return readers.get(chain.reader);
  };
  const module = createLoader({ globals: { Date: { now: () => chain.now }, Math: { random: () => chain.random, ceil: Math.ceil, abs: Math.abs } }, stubs: { '@/web3/runtimeConfig': { getRuntimeChainId: () => 1, getRuntimeReadRpcUrl: () => chain.url }, '@/web3/reader': { getGameReader: reader }, '@/web3/shadowWallet': {} } })('@/web3/settledRounds');
  const cache = module.createSettledRounds(value => value.done, options.limit, options.hashBlock);
  let loads = 0;
  const flush = () => new Promise(resolve => setTimeout(resolve));
  const read = async (key, value = { done: true }) => {
    const before = loads;
    const got = await cache.read(key, async () => { loads++; return value; });
    await flush();
    return { got, loads: loads - before };
  };
  return { chain, cache, read, module, flush };
}

test('定案的界线：隔 19 块不算，隔 20 块才算', async () => {
  const { chain, read, module } = rounds();
  assert.equal(module.SETTLED_CONFIRMATIONS, 20);
  await read('a'); chain.head += 19;
  assert.equal((await read('a')).loads, 1);
  chain.head += 1;
  assert.equal((await read('a')).loads, 1, '上一次只隔 19 块，这次还要读');
  assert.equal((await read('a')).loads, 0);
});

test('快取有上限，挤掉最久没用到的；被挤掉的重新读、重新确认', async () => {
  const { chain, cache, read, module } = rounds({ limit: 3 });
  for (const key of ['a', 'b', 'c']) await read(key);
  chain.head += 20;
  for (const key of ['a', 'b', 'c']) await read(key);
  assert.equal((await read('a')).loads, 0);
  await read('d');
  assert.equal(cache.size, 3);
  assert.equal((await read('a')).loads, 0, '刚用过的留着');
  assert.equal((await read('b')).loads, 1, '最久没用到的被挤掉');
  assert.equal((await read('b')).loads, 1);
  for (let i = 0; i < 500; i++) await read(`k${i}`);
  assert.equal(cache.size, 3);
  assert.ok(module.SETTLED_LIMIT >= 100 && module.SETTLED_LIMIT <= 1000);
});

test('区块高度晚到时，局已经退回未结算就作废，不会拿旧的来定案', async () => {
  const { chain, cache, read, flush } = rounds();
  let release;
  chain.wait = new Promise(resolve => { release = resolve; });
  await read('a');
  assert.equal((await read('a', { done: false })).loads, 1);
  assert.equal(cache.size, 0);
  release(); await flush();
  chain.head += 50;
  assert.equal((await read('a')).loads, 1);
  assert.equal((await read('a')).loads, 1, '要从这次重新算起');
});

test('读取丢出的错误原样传出去，不留下任何东西', async () => {
  const { cache } = rounds();
  await assert.rejects(cache.read('a', async () => { throw new Error('rpc down'); }), /rpc down/);
  assert.equal(cache.size, 0);
});

test('信任时间：每次 7～10 秒，从送出读取那一刻起算；电脑时钟往回调就当作到期', async () => {
  for (const [random, trust] of [[1, 7_000], [0, 10_000]]) {
    const { chain, cache, read } = rounds();
    chain.random = random;
    await read('a'); chain.head += 20;
    // 确认与每次续用的读取都花了 7 秒：7 秒要算在信任时间里。
    const slow = async () => {
      const startedAt = chain.now;
      let loaded = false;
      await cache.read('a', async () => { loaded = true; chain.now += 7000; return { done: true }; });
      await new Promise(resolve => setTimeout(resolve));
      assert.ok(loaded, '到期就要重读');
      chain.now = startedAt + trust - 1000;
      assert.equal((await read('a')).loads, 0, '还在信任时间内');
      chain.now = startedAt + trust;
    };
    await slow();
    await slow();
    assert.equal((await read('a')).loads, 1);
    assert.equal((await read('a')).loads, 0, '内容相同就续用');
    chain.now -= 1;
    assert.equal((await read('a')).loads, 1);
  }
});

test('到期后读取失败就原样丢出，不拿旧值；失败不算数，内容变了照样重新确认', async () => {
  const { chain, cache, read } = rounds();
  const down = async () => { throw new Error('rpc down'); };
  await read('a'); chain.head += 20; await read('a');
  assert.deepEqual(await cache.read('a', down), { done: true }, '信任期内不会送读取');
  chain.now += 60_000;
  for (let i = 0; i < 3; i++) await assert.rejects(cache.read('a', down), /rpc down/);
  assert.deepEqual((await read('a', { done: false })).got, { done: false });
  await assert.rejects(cache.read('a', down), /rpc down/);
  assert.equal((await read('a')).loads, 1);
  assert.equal((await read('a')).loads, 1, '要从头确认');
});

test('最快的链（0.45 秒一块、只有 256 块）：不论何时退回未结算，发现时都还有 70 秒可以重送', async () => {
  const BLOCK_MS = 450, STEP = 10;
  for (let rollback = 5; rollback * STEP < 256; rollback++) {
    const { chain, read } = rounds({ hashBlock: value => value.block });
    chain.random = 0;
    const start = chain.now, secondsLeft = () => (256 - (chain.head - 100)) * BLOCK_MS / 1000;
    let found = null, atRollback = 0;
    for (let poll = 0; found === null; poll++) {
      chain.head = 100 + poll * STEP; chain.now = start + poll * STEP * BLOCK_MS;
      if (poll === rollback) atRollback = secondsLeft();
      const { got } = await read('a', { done: poll < rollback, block: 100 });
      if (!got.done) found = secondsLeft();
    }
    assert.ok(found >= Math.min(70, atRollback - 5), `第 ${rollback} 轮退回时剩 ${atRollback} 秒，发现时只剩 ${found} 秒`);
  }
});

test('期限区块读不出数字，就当作在危险区间', async () => {
  const { chain, read } = rounds({ hashBlock: () => NaN });
  for (let i = 0; i < 4; i++) { assert.equal((await read('a')).loads, 1); chain.head += 30; }
});

test('改动拿到的物件，不影响之后拿到的内容', async () => {
  const { chain, read } = rounds();
  const value = () => ({ done: true, payout: '1', cards: [1, 2] });
  const spoil = got => { got.payout = '999'; got.cards.push(3); };
  spoil((await read('a', value())).got);
  chain.head += 20;
  spoil((await read('a', value())).got);
  for (let i = 0; i < 2; i++) {
    const { got, loads } = await read('a', value());
    assert.equal(loads, 0);
    assert.deepEqual(got, value());
    spoil(got);
  }
});

test('键带 RPC 网址，网址大小写不同算不同；换 RPC 前还没回来的区块高度不可以拿来算新的', async () => {
  const { chain, read, module, flush } = rounds();
  const key = () => module.settledRoundKey('0xAB', '1', '0xCD');
  const first = key();
  chain.url = 'https://a.example/key';
  assert.notEqual(key(), first);
  chain.url = 'https://a.example/Key';
  assert.equal(key(), first);
  // 旧 RPC 的高度 80 一直没回来；新 RPC 已经在 100。
  let release;
  chain.wait = new Promise(resolve => { release = resolve; });
  chain.late = 80;
  await read('old');
  chain.wait = null; chain.late = undefined; chain.reader = {};
  await read('new');
  release(); await flush();
  await read('new');
  assert.equal((await read('new')).loads, 1, '两次高度都是 100，不算隔了 20 块');
});

// ---------- 连线 ----------

test('三个 RPC 连线都交给浏览器预设的快取策略，跨网域预检才不会每次重送', async () => {
  const made = [];
  class Provider { constructor(connection, chainId) { made.push({ connection, chainId }); } }
  const stubs = {
    ethers: { ethers: { ...ethers, providers: { ...ethers.providers, StaticJsonRpcProvider: Provider }, Contract: class { symbol() { return Promise.resolve('TT'); } } } },
    '@/web3/wallet': { wallet: {} }, vue: {}, '@/store': {},
  };
  const key = ethers.utils.id('test-only');
  stubs['@/web3/shadowWallet/storage'] = { shadowKeyId: () => 'id', readShadowKey: async () => ({ privateKey: key, recoverable: true }), writeShadowKey: async () => {} };
  const config = { chainId: 56, rpcUrl: 'https://wallet.example', readRpc: 'https://read.example', tokens: [ROUTERS.coin] };
  const load = createLoader({ stubs, globals: { fetch: async () => ({ ok: true, json: async () => config }) } });
  await load('@/web3/runtimeConfig').loadGameRuntimeConfig();
  const reader = load('@/web3/reader').getGameReader();
  assert.equal(load('@/web3/reader').getGameReader(), reader, '同一个网址共用一个连线');
  await load('@/web3/shadowWallet').openShadowWallet({ account: ALICE, chainId: 56, rpcUrl: 'https://wallet.example', reader, iface: new ethers.utils.Interface([]), handlers: {} });
  assert.deepEqual(made.map(item => [item.connection.url, item.connection.skipFetchSetup, item.chainId]), [
    ['https://read.example', true, 56], ['https://read.example', true, 56], ['https://wallet.example', true, 56],
  ]);
});
