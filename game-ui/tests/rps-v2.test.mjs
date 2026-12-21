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

const ROUTER = '0xFc62c07A0118798f5491e22849450CDa14683214';
const PLAYER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const abi = load('../src/web3/rps/abi.ts', { '@/web3/houseRake': houseRake });
const iface = new ethers.utils.Interface(abi.RPS_GAME_ABI);
const budget = load('../src/web3/shadowWallet/budget.ts', { ethers: { ethers } });
const senderModule = load('../src/web3/shadowWallet/sender.ts', { ethers: { ethers }, './budget': budget });
const queueModule = load('../src/web3/shadowWallet/queue.ts', { './sender': senderModule });

/**
 * 载入开牌 handler，并把链上读取、vault 都换成测试替身。
 * state.status/head/createBlock 描述链上；vault 描述本机 seed。
 */
function handlerHarness(state) {
  const sent = [];
  const vault = state.vault === undefined
    ? { choice: 1, seed: `0x${'11'.repeat(32)}`, createBlock: state.createBlock ?? null, broken: false }
    : state.vault;
  const marks = { broken: 0, createBlock: [] };

  const shadowWalletStub = {
    openShadowWallet: async () => ({}),
    PreflightError: senderModule.PreflightError,
    shadowGasBattle: budget.shadowGasBattle,
    SHADOW_GAS_LIMIT_BATTLE: budget.SHADOW_GAS_LIMIT_BATTLE,
  };
  const battleRound = load('../src/web3/battleRound.ts', { ethers: { ethers }, '@/web3/shadowWallet': shadowWalletStub });

  const shadow = load('../src/web3/rps/shadow.ts', {
    ethers: { ethers },
    '@/web3/shadowWallet': shadowWalletStub,
    '@/web3/battleRound': battleRound,
    '@/web3/runtimeConfig': { getRuntimeWalletRpc: () => 'https://rpc.invalid' },
    './abi': abi,
    './config': { getRpsChainId: () => 31337, getRpsRouterAddress: () => ROUTER },
    './contract': {
      createRpsReader: () => ({ getBlockNumber: async () => state.head }),
      getRpsGameReader: () => ({ getRoundStatus: async () => ({ status: state.status }) }),
      findRpsCreateBlock: async () => state.logCreateBlock ?? null,
    },
    './vault': {
      getRpsVaultRound: () => vault,
      markRpsRoundBroken: () => { marks.broken += 1; vault.broken = true; },
      setRpsRoundCreateBlock: (_account, _id, block) => marks.createBlock.push(block),
    },
  });

  // 每次 send 依序取用 state.replies 里的结果：'ok' 或 revert 名字。
  const replies = [...(state.replies || [])];
  const ctx = {
    async send(request) {
      const decoded = iface.parseTransaction({ data: request.data });
      sent.push({ method: decoded.name, gasLimit: Number(request.gasLimit), args: decoded.args });
      const reply = replies.shift() || 'ok';
      if (reply === 'ok') return { status: 1 };
      throw new senderModule.PreflightError(`preflight reverted: ${reply}`, { name: reply, args: [] });
    },
  };
  return { handler: shadow.createRpsRoundHandler(PLAYER), ctx, sent, marks, shadow };
}

const task = { key: 'round:17', kind: 'round', args: { id: '17' } };

test('已结算的局直接结束待办', async () => {
  const { handler, ctx, sent } = handlerHarness({ status: 3, head: 100, createBlock: 90 });
  assert.equal(await handler(task, ctx), 'done');
  assert.equal(sent.length, 0);
});

test('开局那个区块内不能开牌：hash 还没产生，先等下一轮', async () => {
  const { handler, ctx, sent } = handlerHarness({ status: 2, head: 90, createBlock: 90 });
  assert.equal(await handler(task, ctx), 'wait');
  assert.equal(sent.length, 0, '当块送 reveal 一定 revert，不该浪费 gas');
});

test('下一个区块起用本机 seed 开牌，gas limit 固定 350000', async () => {
  const { handler, ctx, sent } = handlerHarness({ status: 2, head: 91, createBlock: 90 });
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(sent.map(item => item.method), ['reveal']);
  assert.equal(sent[0].gasLimit, 350_000);
  assert.equal(sent[0].args.id.toString(), '17');
  assert.equal(Number(sent[0].args.choice), 1);
});

test('vault 没记开局区块时从 RoundCreated 日志补回来并写回本机', async () => {
  const { handler, ctx, sent, marks } = handlerHarness({
    status: 2, head: 91, logCreateBlock: 90,
    vault: { choice: 2, seed: `0x${'22'.repeat(32)}`, createBlock: null, broken: false },
  });
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(marks.createBlock, [90]);
  assert.deepEqual(sent.map(item => item.method), ['reveal']);
});

test('找不到开局区块就等下一轮，不要盲送', async () => {
  const { handler, ctx, sent } = handlerHarness({
    status: 2, head: 91, logCreateBlock: null,
    vault: { choice: 1, seed: `0x${'11'.repeat(32)}`, createBlock: null, broken: false },
  });
  assert.equal(await handler(task, ctx), 'wait');
  assert.equal(sent.length, 0);
});

test('别人已经开了牌或结算了：当作 wait，不是错误', async () => {
  for (const name of ['RoundNotReady', 'AlreadyRevealed']) {
    const { handler, ctx, sent } = handlerHarness({ status: 2, head: 91, createBlock: 90, replies: [name] });
    assert.equal(await handler(task, ctx), 'wait', name);
    assert.deepEqual(sent.map(item => item.method), ['reveal'], `${name} 不该接着送 settleExpired`);
  }
});

test('本机 seed 与链上承诺不符：标记 broken 并改送逾时结算', async () => {
  const { handler, ctx, sent, marks } = handlerHarness({
    status: 2, head: 91, createBlock: 90, replies: ['CommitmentMismatch', 'ok'],
  });
  assert.equal(await handler(task, ctx), 'again');
  assert.equal(marks.broken, 1);
  assert.deepEqual(sent.map(item => item.method), ['reveal', 'settleExpired']);
});

test('已逾时（reveal 回 RevealDeadlinePassed）就改送结算，不标 broken', async () => {
  const { handler, ctx, sent, marks } = handlerHarness({
    status: 2, head: 91, createBlock: 90, replies: ['RevealDeadlinePassed', 'ok'],
  });
  assert.equal(await handler(task, ctx), 'again');
  assert.equal(marks.broken, 0, 'seed 没坏，只是来不及');
  assert.deepEqual(sent.map(item => item.method), ['reveal', 'settleExpired']);
});

test('标记过 broken 的局不再尝试开牌，直接送结算', async () => {
  const { handler, ctx, sent } = handlerHarness({
    status: 2, head: 91, createBlock: 90,
    vault: { choice: 1, seed: `0x${'11'.repeat(32)}`, createBlock: 90, broken: true },
  });
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(sent.map(item => item.method), ['settleExpired']);
});

test('本机没有 seed（换浏览器）时只能等逾时结算', async () => {
  const { handler, ctx, sent } = handlerHarness({ status: 2, head: 91, createBlock: 90, vault: null, logCreateBlock: 90, replies: ['ok'] });
  assert.equal(await handler(task, ctx), 'again');
  assert.deepEqual(sent.map(item => item.method), ['settleExpired']);
});

test('还没逾时的局送结算会被拒，当作 wait', async () => {
  const { handler, ctx } = handlerHarness({
    status: 2, head: 91, createBlock: 90, vault: null, logCreateBlock: 90, replies: ['RoundNotExpired'],
  });
  assert.equal(await handler(task, ctx), 'wait');
});

test('非预期错误往外丢，由队列退避重试', async () => {
  const { handler, ctx } = handlerHarness({
    status: 2, head: 91, createBlock: 90, vault: null, logCreateBlock: 90, replies: ['UnsupportedToken'],
  });
  await assert.rejects(() => handler(task, ctx), { name: 'PreflightError' });
});

test('开牌成功后下一轮读到 Settled 就收工，整局只送一笔', async () => {
  const state = { status: 2, head: 91, createBlock: 90, replies: ['ok'] };
  const { handler, ctx, sent } = handlerHarness(state);
  assert.equal(await handler(task, ctx), 'again');
  state.status = 3;
  assert.equal(await handler(task, ctx), 'done');
  assert.deepEqual(sent.map(item => item.method), ['reveal']);
});

const contractGlobals = { window: { location: new URL('https://example.com/') }, localStorage: { getItem: () => null, setItem: () => {} } };

test('庄家出拳 = 1 + keccak256(abi.encode(domain, 开局区块 hash, 局号)) % 3，恒为 1～3', () => {
  const contract = load('../src/web3/rps/contract.ts', { '@/web3/houseRake': houseRake,
    ethers: { ethers },
    '@/web3/reader': { getGameReader: () => ({}) },
    '@/web3/battleRound': { findCreateBlock: async () => null, revealSecondsLeft: async () => 0 },
    './abi': abi,
    './config': {
      getRpsNativeSymbol: () => 'ETH', getRpsRouterAddress: () => ROUTER,
      getRpsRpcUrl: () => 'https://rpc.invalid', isRpsNativeToken: (a) => a === ethers.constants.AddressZero,
    },
  }, contractGlobals);

  assert.equal(contract.RPS_HOUSE_DOMAIN, '0xea138c4137b0897fc4c98189763bf498b1a7b64d89c475eafbc32ec9c34f79f7');

  const seen = new Set();
  for (let id = 1; id <= 60; id += 1) {
    const hash = ethers.utils.keccak256(ethers.utils.toUtf8Bytes(`block-${id}`));
    const choice = contract.computeRpsHouseChoice(hash, String(id));
    assert.ok([1, 2, 3].includes(choice), `choice ${choice} out of range`);
    seen.add(choice);
    // 与合约公式独立复算一次。
    const expected = ethers.BigNumber.from(ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
      ['bytes32', 'bytes32', 'uint256'], [contract.RPS_HOUSE_DOMAIN, hash, String(id)]))).mod(3).add(1).toNumber();
    assert.equal(choice, expected);
  }
  assert.equal(seen.size, 3, '三种出拳都要出现过');
});

test('commitment 用 abi.encode 绑定 chainId / router / 玩家，换任一项就不同', () => {
  const commitment = load('../src/web3/commitment.ts', {
    ethers: { ethers },
    '@/plugin/i18n': { i18n: { global: { t: (key) => key } } },
  });
  const seed = `0x${'ab'.repeat(32)}`;
  const base = commitment.gameCommitment(31337, ROUTER, PLAYER, 1, seed);
  assert.equal(base, ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
    ['uint256', 'address', 'address', 'uint8', 'bytes32'], [31337, ROUTER, PLAYER, 1, seed])));
  const variants = [
    commitment.gameCommitment(1, ROUTER, PLAYER, 1, seed),
    commitment.gameCommitment(31337, PLAYER, PLAYER, 1, seed),
    commitment.gameCommitment(31337, ROUTER, ROUTER, 1, seed),
    commitment.gameCommitment(31337, ROUTER, PLAYER, 2, seed),
    commitment.gameCommitment(31337, ROUTER, PLAYER, 1, `0x${'cd'.repeat(32)}`),
  ];
  assert.equal(new Set([base, ...variants]).size, 6);
});

test('V2 的 deadline 参数：开局区块时间 + min(3600, maxJoinWindow)', () => {
  const commitment = load('../src/web3/commitment.ts', {
    ethers: { ethers },
    '@/plugin/i18n': { i18n: { global: { t: (key) => key } } },
  });
  assert.equal(commitment.createRoundDeadline(1_000_000, 86_400), 1_003_600);
  // maxJoinWindow 比 1 小时短时要跟着缩，否则合约会 revert InvalidDeadline。
  assert.equal(commitment.createRoundDeadline(1_000_000, 600), 1_000_600);
});

test('V2 的 ABI 不提供 joinRound / cancelRound，并带上庄家额度与新错误', () => {
  const names = abi.RPS_GAME_ABI.join('\n');
  assert.ok(!names.includes('function joinRound'));
  assert.ok(!names.includes('function cancelRound'));
  for (const required of ['availableLiquidity', 'maxStake', 'maxStakeCap', 'computeCommitment', 'settleRounds', 'revealWindow',
    // v1.1.0 黑白名单：开局前要预检，revert 也要解得出名字。
    'canPlay', 'error PlayerNotAllowed(address player)']) {
    assert.ok(names.includes(required), required);
  }
  // 合约回传的 selector 必须解得出来，否则 handler 判断不了「别人已经做过」。
  const selectors = {
    InsufficientLiquidity: '0xa17e11d5', StakeBelowMinimum: '0x6338ce2c', StakeAboveMaximum: '0x57553c90',
    TooManyActiveRounds: '0x617b1840', RevealDeadlinePassed: '0x7357176d', CommitmentMismatch: '0x5054097b',
    RoundNotReady: '0x3eb3aec0', AlreadyRevealed: '0xa89ac151', RoundNotExpired: '0x002900a9',
    CommitmentAlreadyUsed: '0xb7c01e1e', RoundNotFound: '0x666710f4', RoundNotOpen: '0x402bc007',
    PlayerNotAllowed: '0x8ff1720c',
  };
  for (const [name, selector] of Object.entries(selectors)) {
    assert.equal(iface.getSighash(iface.getError(name)), selector, name);
  }
});

test('文档列出的事件 topic0 与 ABI 一致，否则取不到 roundId', () => {
  const topics = {
    'RoundCreated(uint256,address,uint8,address,uint256)': '0xcf2354509761695d8a7aaabab0321a063f7f2f48ef529ea2cad0e7467463345c',
    'RoundReady(uint256)': '0x4fe563749cbb44da569b42a75398fb2c853315dea56421c7898b4fd5de49f332',
    'RoundRevealed(uint256,address,uint8)': '0x1fd0f30cd4c92918e0048d0e477ba1dbc2cbe176b73ed08d6ccc12bfa8a7dc8a',
    'RoundSettled(uint256,uint8,uint256)': '0x5dde9027f8f0377b1fa9c9940178dc74b62d725373ea8ba371525b260697aa71',
    'Payout(uint256,address,address,uint256)': '0x7a34b3aeac454a250d55c01d10f874b506fc247cbc7d5aecd6ddaeb60e591bf4',
  };
  for (const [signature, topic] of Object.entries(topics)) {
    assert.equal(ethers.utils.id(signature), topic, signature);
    assert.ok(iface.getEvent(signature.split('(')[0]), signature);
  }
});
