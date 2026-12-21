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

const budget = load('../src/web3/shadowWallet/budget.ts', { ethers: { ethers } });
const senderModule = load('../src/web3/shadowWallet/sender.ts', { ethers: { ethers }, './budget': budget });
const draw = load('../src/web3/drawRound.ts', {
  ethers: { ethers },
  '@/web3/shadowWallet': {
    PreflightError: senderModule.PreflightError,
    SHADOW_GAS_LIMIT_LOCK: budget.SHADOW_GAS_LIMIT_LOCK,
    SHADOW_GAS_LIMIT_REVEAL: budget.SHADOW_GAS_LIMIT_REVEAL,
    shadowGasClaim: budget.shadowGasClaim,
  },
});
const paiGowTiles = load('../src/web3/houseGame/paiGowTiles.ts', {});
const rules = load('../src/web3/houseGame/rules.ts', { ethers: { ethers }, './paiGowTiles': paiGowTiles });
const abi = load('../src/web3/houseGame/abi.ts', { '@/web3/houseRake': houseRake });

const ZERO = ethers.constants.HashZero;
const ENTROPY = ethers.utils.keccak256(ethers.utils.toUtf8Bytes('lock-block'));
const ROUTER = '0x2728e79F74F045a728e6293372704A4C78471C74';

test('流局 = 已开奖但没有熵；必须先判流局再读 result', () => {
  assert.equal(draw.isForfeitRound({ status: 2, entropy: ZERO }), true);
  assert.equal(draw.isForfeitRound({ status: 2, entropy: ENTROPY }), false);
  assert.equal(draw.isForfeitRound({ status: 1, entropy: ZERO }), false, '还没开奖不是流局');
  // 正常开奖才有结果可显示。
  assert.equal(draw.isDrawnRound({ status: 2, entropy: ENTROPY }), true);
  assert.equal(draw.isDrawnRound({ status: 2, entropy: ZERO }), false);
  assert.equal(draw.isDrawnRound({ status: 1, entropy: ENTROPY }), false);
});

test('虚拟局：id 大于 roundCount 就还不存在', () => {
  assert.equal(draw.isVirtualRound('8', '7'), true);
  assert.equal(draw.isVirtualRound('7', '7'), false);
  assert.equal(draw.isVirtualRound('1', '0'), true, '还没开过任何局');
  // 大数也要正确（局号是 uint256）。
  assert.equal(draw.isVirtualRound('100000000000000000000', '99999999999999999999'), true);
});

/** 推进 handler 的测试替身。 */
function handlerHarness(round, options = {}) {
  const sent = [];
  const iface = new ethers.utils.Interface(abi.houseGameAbi('coin'));
  const handler = draw.createDrawRoundHandler({
    router: ROUTER,
    iface,
    getRound: async () => round,
    getHead: async () => options.head || { number: 1000, timestamp: 2000 },
    getClaimableBetIds: async () => options.claimable || [],
  });
  const replies = [...(options.replies || [])];
  const ctx = {
    async send(request) {
      const decoded = iface.parseTransaction({ data: request.data });
      sent.push({ method: decoded.name, gasLimit: Number(request.gasLimit), args: decoded.args });
      const reply = replies.shift() || 'ok';
      if (reply === 'ok') return { status: 1 };
      throw new senderModule.PreflightError(`reverted: ${reply}`, { name: reply, args: [] });
    },
  };
  return { handler, ctx, sent, iface };
}

const task = { key: 'round:5', kind: 'round', args: { id: '5' } };

test('还没到下注截止：什么都不送，等下一轮', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 1, lockBlock: 0, betDeadline: 3000, revealTime: 3600, entropy: ZERO },
  );
  assert.equal(await handler(task, ctx), 'wait');
  assert.equal(sent.length, 0);
});

test('截止后送 lock，gas limit 固定 50000', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 1, lockBlock: 0, betDeadline: 1500, revealTime: 3600, entropy: ZERO },
  );
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(sent.map(i => i.method), ['lock']);
  assert.equal(sent[0].gasLimit, 50_000);
});

test('已锁定但还在同一个区块：不能开奖，熵还不存在', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 1, lockBlock: 1000, betDeadline: 1500, revealTime: 1800, entropy: ZERO },
    { head: { number: 1000, timestamp: 2000 } },
  );
  assert.equal(await handler(task, ctx), 'wait');
  assert.equal(sent.length, 0, '同一区块送 reveal 一定 revert EntropyUnavailable');
});

test('还没到 revealTime 也不能开奖', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 1, lockBlock: 999, betDeadline: 1500, revealTime: 5000, entropy: ZERO },
    { head: { number: 1001, timestamp: 2000 } },
  );
  assert.equal(await handler(task, ctx), 'wait');
  assert.equal(sent.length, 0);
});

test('条件齐备后送 reveal(id, 0x00…00)，seed 一律是零', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 1, lockBlock: 999, betDeadline: 1500, revealTime: 1800, entropy: ZERO },
    { head: { number: 1001, timestamp: 2000 } },
  );
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(sent.map(i => i.method), ['reveal']);
  assert.equal(sent[0].gasLimit, 350_000);
  assert.equal(sent[0].args.seed, ZERO, 'V2 没有 seed');
  assert.equal(sent[0].args.id.toString(), '5');
});

test('开奖后领取中奖注，gas 随注数增加', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 2, lockBlock: 999, betDeadline: 1500, revealTime: 1800, entropy: ENTROPY },
    { claimable: ['11', '12', '13'] },
  );
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(sent.map(i => i.method), ['claim']);
  assert.equal(sent[0].gasLimit, 21_000 + 130_000 * 3);
  assert.deepEqual(Array.from(sent[0].args.betIds, String), ['11', '12', '13']);
});

test('流局：没有中奖注，直接收工不送交易', async () => {
  const { handler, ctx, sent } = handlerHarness(
    { status: 2, lockBlock: 999, betDeadline: 1500, revealTime: 1800, entropy: ZERO },
    { claimable: [] },
  );
  assert.equal(await handler(task, ctx), 'done');
  assert.equal(sent.length, 0);
});

test('已领完也收工', async () => {
  const { handler, ctx } = handlerHarness(
    { status: 2, lockBlock: 999, betDeadline: 1500, revealTime: 1800, entropy: ENTROPY },
    { claimable: [] },
  );
  assert.equal(await handler(task, ctx), 'done');
});

test('「别人已经做了 / 还不能做」的 revert 一律当成等待，不是错误', async () => {
  for (const name of ['AlreadyLocked', 'RoundNotOpen', 'NotLocked', 'EntropyUnavailable', 'RevealTooEarly', 'BettingStillOpen']) {
    const { handler, ctx } = handlerHarness(
      { status: 1, lockBlock: 0, betDeadline: 1500, revealTime: 1800, entropy: ZERO },
      { replies: [name] },
    );
    assert.equal(await handler(task, ctx), 'wait', name);
  }
});

test('非预期错误往外丢，由队列退避重试', async () => {
  const { handler, ctx } = handlerHarness(
    { status: 1, lockBlock: 0, betDeadline: 1500, revealTime: 1800, entropy: ZERO },
    { replies: ['InsufficientLiquidity'] },
  );
  await assert.rejects(() => handler(task, ctx), { name: 'PreflightError' });
});

// ── 结果重算与验证 ───────────────────────────────────────────────────────────

const DOMAINS = {
  coin: '0xa6f1c51ef6e2594e59f34c6d74273a09452a23331a82dc1d3e31d2200be43bcd',
  lucky: '0x587cb3a5467a467ddca1bcc6b550f45d6392c904da758adbee1c1a6cadf6cb96',
  dice: '0xac86aefb18f6f09495c02e348073b7fb250b47662d8c471430de6cdd8f730ced',
};

test('三款游戏的 RESULT_DOMAIN 与文档一致', () => {
  for (const [kind, expected] of Object.entries(DOMAINS)) {
    assert.equal(rules.resultDomain(kind), expected, kind);
  }
});

/** 文档的结果公式：keccak256(abi.encodePacked(RESULT_DOMAIN, bytes32(0), entropy))。 */
function resultHash(kind, entropy) {
  return ethers.BigNumber.from(ethers.utils.solidityKeccak256(
    ['bytes32', 'bytes32', 'bytes32'], [DOMAINS[kind], ZERO, entropy]));
}

test('V2 的验证不再检查 keccak256(seed) == seedHash（那在 V2 一定失败）', () => {
  // 一个正常开奖的 V2 局：seed 与 seedHash 都是 0。
  const bit = resultHash('coin', ENTROPY).mod(2).toNumber();
  const round = {
    status: 2, entropy: ENTROPY, seed: ZERO, seedHash: ZERO,
    result: bit === 0 ? 1 : 2, color: 0, dice: [], lockBlock: 10,
  };
  assert.equal(rules.verifyHouseRound('coin', round, DOMAINS.coin), true);
  // 结果对不上就是验证失败。
  assert.equal(rules.verifyHouseRound('coin', { ...round, result: bit === 0 ? 2 : 1 }, DOMAINS.coin), false);
});

test('流局与未开奖都不通过验证（呼叫方要先挡掉流局）', () => {
  const base = { status: 2, entropy: ZERO, seed: ZERO, seedHash: ZERO, result: 1, color: 0, dice: [], lockBlock: 10 };
  assert.equal(rules.verifyHouseRound('coin', base, DOMAINS.coin), false, '流局没有结果');
  assert.equal(rules.verifyHouseRound('coin', { ...base, status: 1, entropy: ENTROPY }, DOMAINS.coin), false);
});

test('读到 V1 的局（seed 非 0）不当成验证通过', () => {
  const seed = ethers.utils.keccak256(ethers.utils.toUtf8Bytes('v1-seed'));
  const round = {
    status: 2, entropy: ENTROPY, seed, seedHash: ethers.utils.keccak256(seed),
    result: 1, color: 0, dice: [], lockBlock: 10,
  };
  assert.equal(rules.verifyHouseRound('coin', round, DOMAINS.coin), false);
});

test('domain 不符一律失败（防止打到别款游戏的 router）', () => {
  const bit = resultHash('coin', ENTROPY).mod(2).toNumber();
  const round = { status: 2, entropy: ENTROPY, seed: ZERO, seedHash: ZERO, result: bit === 0 ? 1 : 2, color: 0, dice: [], lockBlock: 10 };
  assert.equal(rules.verifyHouseRound('coin', round, DOMAINS.dice), false);
});

test('猜正反：位元 0 → 正面(1)、位元 1 → 反面(2)', () => {
  let heads = 0, tails = 0;
  for (let n = 0; n < 200; n += 1) {
    const entropy = ethers.utils.keccak256(ethers.utils.toUtf8Bytes(`coin-${n}`));
    const expected = resultHash('coin', entropy).mod(2).toNumber() === 0 ? 1 : 2;
    const round = { status: 2, entropy, seed: ZERO, seedHash: ZERO, result: expected, color: 0, dice: [], lockBlock: 1 };
    assert.equal(rules.verifyHouseRound('coin', round, DOMAINS.coin), true, `entropy ${n}`);
    if (expected === 1) heads += 1; else tails += 1;
  }
  assert.ok(heads > 60 && tails > 60, `两面都要出现 (${heads}/${tails})`);
});

test('幸运数字：号码 = hash % 10，颜色 0 红紫 / 5 绿紫 / 偶红 / 奇绿', () => {
  const seen = new Set();
  for (let n = 0; n < 400; n += 1) {
    const entropy = ethers.utils.keccak256(ethers.utils.toUtf8Bytes(`lucky-${n}`));
    const number = resultHash('lucky', entropy).mod(10).toNumber();
    const color = number === 0 ? 3 : number === 5 ? 4 : number % 2 === 0 ? 1 : 2;
    const round = { status: 2, entropy, seed: ZERO, seedHash: ZERO, result: number, color, dice: [], lockBlock: 1 };
    assert.equal(rules.verifyHouseRound('lucky', round, DOMAINS.lucky), true, `entropy ${n}`);
    // 颜色算错就要验证失败。
    assert.equal(rules.verifyHouseRound('lucky', { ...round, color: color === 1 ? 2 : 1 }, DOMAINS.lucky), false);
    seen.add(number);
  }
  assert.equal(seen.size, 10, '0–9 都要出现过');
});

test('骰宝：dice[i] = h % 6 + 1，之后 h /= 6', () => {
  for (let n = 0; n < 200; n += 1) {
    const entropy = ethers.utils.keccak256(ethers.utils.toUtf8Bytes(`dice-${n}`));
    let h = resultHash('dice', entropy);
    const dice = [];
    for (let i = 0; i < 3; i += 1) { dice.push(h.mod(6).toNumber() + 1); h = h.div(6); }
    const round = { status: 2, entropy, seed: ZERO, seedHash: ZERO, result: 0, color: 0, dice, lockBlock: 1 };
    assert.equal(rules.verifyHouseRound('dice', round, DOMAINS.dice), true, `entropy ${n}`);
    for (const die of dice) assert.ok(die >= 1 && die <= 6, `骰子越界 ${die}`);
    // 顺序有意义：掷出顺序改了就不该通过。只在反转后真的不同时才比对
    // （例如 [3,5,3] 反转后一样，不能拿来当反例）。
    if (dice[0] !== dice[2]) {
      assert.equal(rules.verifyHouseRound('dice', { ...round, dice: [...dice].reverse() }, DOMAINS.dice), false);
    }
  }
});

test('骰宝中奖判定：穷举 216 种组合，与文档的「中奖组合/216」完全相同', () => {
  const counts = new Map();
  for (let a = 1; a <= 6; a += 1) {
    for (let b = 1; b <= 6; b += 1) {
      for (let c = 1; c <= 6; c += 1) {
        const dice = [a, b, c];
        for (let kind = 1; kind <= 8; kind += 1) {
          if (rules.diceWins(kind, 0, dice)) counts.set(kind, (counts.get(kind) || 0) + 1);
        }
        for (let sum = 3; sum <= 18; sum += 1) {
          if (rules.diceWins(9, sum, dice)) counts.set(`sum${sum}`, (counts.get(`sum${sum}`) || 0) + 1);
        }
      }
    }
  }
  // 文档 §3 的表格。
  assert.equal(counts.get(1), 105, '大');
  assert.equal(counts.get(2), 105, '小');
  assert.equal(counts.get(3), 105, '单');
  assert.equal(counts.get(4), 105, '双');
  assert.equal(counts.get(5), 90, '二连（恰好两颗相同）');
  assert.equal(counts.get(6), 6, '三连（豹子）');
  assert.equal(counts.get(7), 24, '顺子');
  assert.equal(counts.get(8), 120, '三不同（含顺子）');
  const sums = { 3: 1, 4: 3, 5: 6, 6: 10, 7: 15, 8: 21, 9: 25, 10: 27, 11: 27, 12: 25, 13: 21, 14: 15, 15: 10, 16: 6, 17: 3, 18: 1 };
  for (const [sum, expected] of Object.entries(sums)) {
    assert.equal(counts.get(`sum${sum}`), expected, `和值 ${sum}`);
  }
  // 和值涵盖全部 216 种组合。
  assert.equal(Object.values(sums).reduce((a, b) => a + b, 0), 216);
  // 大 + 小 = 210 = 216 − 6 个豹子（豹子不算大小）。
  assert.equal(counts.get(1) + counts.get(2), 210);
  assert.equal(counts.get(3) + counts.get(4), 210);
  // 二连 + 三连 + 三不同 = 216（三种型态互斥且穷尽）。
  assert.equal(counts.get(5) + counts.get(6) + counts.get(8), 216);
  // 顺子是三不同的子集。
  assert.ok(counts.get(7) < counts.get(8));
});

test('骰宝豹子只中「和值」与「三连」', () => {
  for (let face = 1; face <= 6; face += 1) {
    const dice = [face, face, face];
    assert.equal(rules.diceWins(6, 0, dice), true, '三连');
    assert.equal(rules.diceWins(9, face * 3, dice), true, '和值');
    for (const kind of [1, 2, 3, 4, 5, 7, 8]) {
      assert.equal(rules.diceWins(kind, 0, dice), false, `豹子不该中 kind ${kind}`);
    }
  }
});

test('幸运数字的下注项目与文档的中奖遮罩一致', () => {
  const selections = rules.houseSelections('lucky');
  // Pick 1–10 对应号码 0–9。
  for (let n = 0; n <= 9; n += 1) {
    const item = selections.find(s => s.value === String(n));
    assert.equal(item.pick, n + 1, `数字 ${n}`);
  }
  // 文档 §3 的遮罩：第 n 位为 1 表示开出 n 时中奖。
  const masks = { red: 0x155, green: 0x2AA, violet: 0x021, big: 0x3E0, small: 0x01F, odd: 0x2AA, even: 0x155 };
  const picks = { red: 11, green: 12, violet: 13, big: 14, small: 15, odd: 16, even: 17 };
  for (const [value, mask] of Object.entries(masks)) {
    const item = selections.find(s => s.value === value);
    assert.equal(item.pick, picks[value], value);
    // 用遮罩推出中奖号码集合，和项目名称的语义对照。
    const winners = [];
    for (let n = 0; n <= 9; n += 1) if (mask & (1 << n)) winners.push(n);
    const expected = {
      red: [0, 2, 4, 6, 8], green: [1, 3, 5, 7, 9], violet: [0, 5],
      big: [5, 6, 7, 8, 9], small: [0, 1, 2, 3, 4], odd: [1, 3, 5, 7, 9], even: [0, 2, 4, 6, 8],
    }[value];
    assert.deepEqual(winners, expected, value);
  }
});

test('V2 的 ABI 带上推进与虚拟局判断需要的函数，以及新增的错误与事件', () => {
  for (const kind of ['coin', 'lucky', 'dice']) {
    const text = abi.houseGameAbi(kind).join('\n');
    for (const required of [
      'function lock(uint256 id)', 'function reveal(uint256 id,bytes32 seed)',
      'function canPlay(address player) view returns (bool)', 'error PlayerNotAllowed(address player)',
      'function roundCount()', 'function getExpiredRounds()', 'function getRoundBetIds',
      'error AlreadyLocked()', 'error NotLocked()', 'error RevealTooEarly()',
      'error EntropyUnavailable()', 'error BettingStillOpen()', 'error OperatorRoundsDisabled()',
      'event RoundForfeited(uint256 indexed id)', 'event RoundLocked', 'event BetClaimed',
    ]) assert.ok(text.includes(required), `${kind}: ${required}`);
  }
  // 骰宝用 placeBets（一张注单多项），另外两款用 placeBet。
  assert.ok(abi.houseGameAbi('dice').join('\n').includes('function placeBets('));
  assert.ok(abi.houseGameAbi('coin').join('\n').includes('function placeBet('));
});

test('文档列出的 error selector 必须解得出来，否则推进时判断不了该等待还是报错', () => {
  const iface = new ethers.utils.Interface(abi.houseGameAbi('coin'));
  const selectors = {
    BettingClosed: '0x61c54c4a', RoundNotFound: '0x666710f4', RoundNotOpen: '0x402bc007',
    GamePaused: '0x379a7ed9', NotInitialized: '0x87138d5c', InvalidSide: '0x0dfa289a',
    InvalidAmount: '0x2c5211c6', InvalidValue: '0xaa7feadc', TokenNotAllowed: '0x94403b70',
    BetBelowMin: '0xe4930220', BetAboveMax: '0x58b0d224', InsufficientLiquidity: '0xa17e11d5',
    UnsupportedToken: '0x6a172882', AlreadyLocked: '0x5f0ccd7c', BettingStillOpen: '0xc0bb38b2',
    NotLocked: '0x1834e265', RevealTooEarly: '0xc349402d', EntropyUnavailable: '0x5008f3a3',
    RoundNotExpired: '0x002900a9', NothingToWithdraw: '0xd0d04f60', NativeTransferFailed: '0xf4b3b1bc',
    BetNotFound: '0x469bfa91', OperatorRoundsDisabled: '0x87df0207', Reentrancy: '0xab143c06',
    SafeERC20FailedOperation: '0x5274afe7', NotOwner: '0x30cd7471',
    // v1.1.0 黑白名单：解不出来就只会显示一个看不懂的失败。
    PlayerNotAllowed: '0x8ff1720c',
  };
  for (const [name, selector] of Object.entries(selectors)) {
    assert.equal(iface.getSighash(iface.getError(name)), selector, name);
  }
});
