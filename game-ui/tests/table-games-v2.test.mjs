/**
 * 【补充说明】牌桌类三款（二十一点、斗牛、经典水果机）V2：ABI 签名与 selector、
 *   牌面编号、水果机的 mode / 押注顺序，以及共用结算 handler 的等待语义。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { ethers } from 'ethers';

function load(relative, dependencies = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require(name) { assert.ok(name in dependencies, name); return dependencies[name]; }, console });
  return module.exports;
}

// 庄家抽水的共用模组：ABI、contract 与 useHouseGame 都会 import。
const houseRake = load('../src/web3/houseRake.ts', { ethers: { ethers } });

const blackjackAbi = load('../src/web3/blackjack/abi.ts', { '@/web3/houseRake': houseRake });
const niuniuAbi = load('../src/web3/niuniu/abi.ts', { '@/web3/houseRake': houseRake });
const fruitAbi = load('../src/web3/fruitMachine/abi.ts', { '@/web3/houseRake': houseRake });
const blackjack = new ethers.utils.Interface(blackjackAbi.BLACKJACK_GAME_ABI);
const niuniu = new ethers.utils.Interface(niuniuAbi.NIUNIU_GAME_ABI);
const fruit = new ethers.utils.Interface(fruitAbi.FRUIT_GAME_ABI);

const blackjackTypes = load('../src/type/blackjack.ts');
const niuniuTypes = load('../src/type/niuniu.ts');
const arcadeTypes = load('../src/type/arcade.ts');
const fruitTypes = load('../src/type/fruitMachine.ts', { '@/type/arcade': arcadeTypes });

test('二十一点的 ABI 带上画面与代打需要的函数，delegate 在 createRound 上', () => {
  const text = blackjackAbi.BLACKJACK_GAME_ABI.join('\n');
  for (const required of [
    'function createRound(address token,uint256 amount,address delegate) payable',
    'function hit(uint256 id,bytes32 seen)', 'function stand(uint256 id,bytes32 seen)',
    'function settle(uint256 id)', 'function activeRoundOf(address player)',
    'function getTable(uint256 id)', 'function canPlay(address player)', 'function actionWindow()',
  ]) assert.ok(text.includes(required), required);
  // 画面以 getTable 为准：它要带 seen（送 hit / stand 的牌面指纹）与已算好的牌。
  const table = blackjack.getFunction('getTable').outputs[0].components.map(item => item.name);
  assert.deepEqual([...table], ['phase', 'outcome', 'playerPoints', 'playerSoft', 'dealerPoints', 'seen', 'playerCards', 'dealerCards']);
});

test('斗牛的 ABI 没有 hit / stand / delegate，createRound 只收代币与基本押注', () => {
  const text = niuniuAbi.NIUNIU_GAME_ABI.join('\n');
  assert.ok(text.includes('function createRound(address token,uint256 amount) payable'));
  assert.ok(!text.includes('function hit('));
  assert.ok(!text.includes('function stand('));
  assert.ok(!text.includes('address delegate'));
  for (const required of ['function settle(uint256 id)', 'function dealHands(', 'function evaluateHand(', 'function MAX_MULTIPLIER()', 'function canPlay(address player)']) {
    assert.ok(text.includes(required), required);
  }
  // getRound 要带 dealt：false 时牌全是 0，不能拿来画。
  const round = niuniu.getFunction('getRound').outputs[0].components.map(item => item.name);
  assert.ok([...round].includes('dealt'));
  assert.ok([...round].includes('deposit'));
});

test('水果机的 ABI 带上两条下注路径、结算批次版与机率表', () => {
  const text = fruitAbi.FRUIT_GAME_ABI.join('\n');
  for (const required of [
    'function spin(address token,uint128[8] bets) payable',
    'function spinFor(address player,address token,uint128[8] bets)',
    'function deposit(address token,uint256 amount,address delegate) payable',
    'function setDelegate(address delegate)', 'function settleSpins(uint256[] ids)',
    'function previewSpin(uint256 id)', 'function worstCase(uint128[8] bets)',
    'function payoutOf(uint128[8] bets,uint8 mode,uint32 lit)', 'function board()',
    'function odds(uint256 oddsId)', 'function currentOddsId()', 'function canPlay(address player)',
  ]) assert.ok(text.includes(required), required);
  // getSpin 的回传在 v1.2.0 多了 oddsId；用旧 ABI 解会错位。
  const spin = fruit.getFunction('getSpin').outputs[0].components.map(item => item.name);
  assert.equal([...spin].at(-1), 'oddsId');
  assert.ok([...spin].includes('fromBalance'));
});

test('文档列出的函数 selector 必须一致，否则打到 router 上根本不是那个函数', () => {
  const expected = {
    niuniu: {
      getTable: '0x195e251f', getRound: '0x8f1327c0', activeRoundOf: '0x03081d28', roundCount: '0x127f0b3f',
      getSettleableRounds: '0x2bc0767f', settleCursor: '0xb42b7467', dealHands: '0x90ed2093',
      evaluateHand: '0x82e58f9e', availableLiquidity: '0x181f37c8', maxStake: '0xba9a2624',
      maxStakeCap: '0x4f8aa07e', minStake: '0x0dde896c', isTokenAllowed: '0xf9eaee0d', isPaused: '0xb187bd26',
      canPlay: '0x0823d5f3', pendingWithdrawal: '0x889de79c', version: '0x54fd4d50',
      createRound: '0xe9a81221', withdraw: '0x51cff8d9', settle: '0x8df82800', settleRounds: '0xb581c5fa',
    },
    fruit: {
      spin: '0x283b33ab', spinFor: '0x6794008d', deposit: '0xf45346dc', setDelegate: '0xca5eb5e1',
      withdraw: '0x51cff8d9', settle: '0x8df82800', settleSpins: '0x058a9c8a', previewSpin: '0x8b487c37',
      getSpin: '0x96d0e0a8', computeResult: '0x3be8ed69', computeResultWith: '0xcab45a67',
      currentOddsId: '0x6e801f07', odds: '0x46156ea0', payoutOf: '0xd3e31c62', worstCase: '0xd018756b',
      board: '0x7cd3229a', delegateOf: '0x8d22ea2a', maxSymbolStake: '0xb429c4b1', spinCount: '0x2dea805b',
      getSettleableSpins: '0xd556d269', canPlay: '0x0823d5f3',
    },
  };
  for (const [name, selectors] of Object.entries(expected)) {
    const iface = name === 'niuniu' ? niuniu : fruit;
    for (const [fn, selector] of Object.entries(selectors)) {
      assert.equal(iface.getSighash(iface.getFunction(fn)), selector, `${name}.${fn}`);
    }
  }
});

test('文档列出的 error selector 必须解得出来，包含黑白名单的 PlayerNotAllowed', () => {
  const shared = {
    PlayerNotAllowed: '0x8ff1720c', InsufficientLiquidity: '0xa17e11d5', StakeBelowMinimum: '0x6338ce2c',
    StakeAboveMaximum: '0x57553c90', TokenNotAllowed: '0x94403b70', InvalidAmount: '0x2c5211c6',
    InvalidValue: '0xaa7feadc', UnsupportedToken: '0x6a172882', GamePaused: '0x379a7ed9',
    NothingToWithdraw: '0xd0d04f60', NativeTransferFailed: '0xf4b3b1bc',
    SafeERC20FailedOperation: '0x5274afe7', Reentrancy: '0xab143c06', NotInitialized: '0x87138d5c',
    NotOwner: '0x30cd7471', InvalidAccessList: '0xa122d3f5',
  };
  const perGame = [
    [blackjack, {
      ...shared, RoundInProgress: '0x86101ca4', MinStakeNotSet: '0x9de1d8a1', RoundNotFound: '0x666710f4',
      RoundNotActive: '0x3df07da5', NotPlayerOrDelegate: '0xfe5f8bfb', CardsNotDealt: '0xbb43aac5',
      ActionDeadlinePassed: '0x3d85fc08', CardsExpired: '0x7ad44fbf', HandOver: '0xd8138ea0',
      StaleAction: '0x5d91de85', NothingToSettle: '0x618104e8', InvalidActionWindow: '0xc92f1215',
    }],
    [niuniu, {
      ...shared, RoundInProgress: '0x86101ca4', MinStakeNotSet: '0x9de1d8a1', RoundNotFound: '0x666710f4',
      NothingToSettle: '0x618104e8',
      // 代币自己的错误：授权 / 余额不足时回的是这两个，不在 impl 的 ABI 里。
      ERC20InsufficientAllowance: '0xfb8f41b2', ERC20InsufficientBalance: '0xe450d38c',
    }],
    [fruit, {
      ...shared, SymbolStakeAboveMaximum: '0x6e7e2f65', InsufficientBalance: '0xcf479181',
      NotPlayerOrDelegate: '0xfe5f8bfb', SpinNotFound: '0x5ceb2073', NothingToSettle: '0x618104e8',
      OddsNotFound: '0x3a5adebc', MinStakeNotSet: '0x9de1d8a1', MaxSymbolStakeNotSet: '0xf1b8667a',
      InvalidMaxSymbolStake: '0x8691c513', InvalidOdds: '0xfdfffca7', RtpAboveMaximum: '0xb49f863e',
    }],
  ];
  for (const [iface, selectors] of perGame) {
    for (const [name, selector] of Object.entries(selectors)) {
      assert.equal(iface.getSighash(iface.getError(name)), selector, name);
    }
  }
});

test('两款游戏的 phase 编号不同，不能共用判断', () => {
  assert.equal(blackjackTypes.BJ_PHASE.PlayerTurn, 2);
  assert.equal(blackjackTypes.BJ_PHASE.Settleable, 3);
  assert.equal(blackjackTypes.BJ_PHASE.Settled, 5);
  // 斗牛没有玩家回合：2 就是「待结算」，终态是 4。
  assert.equal(niuniuTypes.NIU_PHASE.Settleable, 2);
  assert.equal(niuniuTypes.NIU_PHASE.Expired, 3);
  assert.equal(niuniuTypes.NIU_PHASE.Settled, 4);
  assert.notEqual(blackjackTypes.BJ_PHASE.Settled, niuniuTypes.NIU_PHASE.Settled);
  assert.equal(niuniuTypes.NIU_DEPOSIT_MULTIPLIER, 5);
});

test('牌的编号两款完全不同：二十一点 0 = A、斗牛 0 = 2 且 A 最小', () => {
  const bj = load('../src/web3/blackjack/contract.ts', { '@/web3/houseRake': houseRake,
    ethers: { ethers }, '@/web3/reader': {}, './config': {}, './abi': blackjackAbi,
  });
  const nn = load('../src/web3/niuniu/contract.ts', { '@/web3/houseRake': houseRake,
    ethers: { ethers }, '@/web3/reader': {}, './config': {}, './abi': niuniuAbi,
  });
  // 二十一点：♠ ♥ ♦ ♣，0 = ♠A、12 = ♠K、13 = ♥A、51 = ♣K。
  assert.equal(bj.blackjackCardFace(0).label, '♠A');
  assert.equal(bj.blackjackCardFace(12).label, '♠K');
  assert.equal(bj.blackjackCardFace(13).label, '♥A');
  assert.equal(bj.blackjackCardFace(51).label, '♣K');
  // 斗牛：♦ ♣ ♥ ♠，0 = ♦2、12 = ♦A、13 = ♣2、51 = ♠A。
  assert.equal(nn.niuniuCardFace(0).label, '♦2');
  assert.equal(nn.niuniuCardFace(12).label, '♦A');
  assert.equal(nn.niuniuCardFace(13).label, '♣2');
  assert.equal(nn.niuniuCardFace(51).label, '♠A');
  // 同一个牌号在两款里是不同的牌，画牌函数不能共用。
  assert.notEqual(bj.blackjackCardFace(0).label, nn.niuniuCardFace(0).label);
  // GameCard 的 rank 都是 1 = A … 13 = K。
  assert.equal(bj.blackjackCardFace(0).rank, 1);
  assert.equal(nn.niuniuCardFace(12).rank, 1);
  assert.equal(nn.niuniuCardFace(0).rank, 2);
  assert.equal(nn.niuniuCardFace(11).rank, 13);
  // 牌型文字：牛牛 / 牛七 / 无牛。
  assert.equal(nn.niuHandName({ bull: true, points: 0 }), '牛牛');
  assert.equal(nn.niuHandName({ bull: true, points: 7 }), '牛七');
  assert.equal(nn.niuHandName({ bull: false, points: 0 }), '无牛');
});

test('水果机的押注顺序与 mode 编号对得上合约与既有节目名称', () => {
  assert.deepEqual([...fruitTypes.FRUIT_SYMBOL_IDS], ['apple', 'orange', 'mango', 'bell', 'watermelon', 'star', 'seven', 'bar']);
  const modes = [...fruitTypes.FRUIT_MODES];
  assert.equal(modes.length, 17);
  assert.equal(modes[0], 'normal');
  assert.equal(modes[1], 'barShoot');
  assert.equal(modes[2], 'train');
  assert.equal(modes[15], 'lightning');
  assert.equal(modes[16], 'grandSlam');
  // 每一个 mode（除了 normal）都要在节目表里找得到，否则动画与语音会对不到。
  const programs = load('../src/utils/arcadePrograms.ts', { '@/type': arcadeTypes }).ARCADE_PROGRAMS;
  for (const mode of modes.slice(1)) assert.ok(programs[mode], mode);
});

test('lit 位图摊成格子索引，mode 对到节目名称', () => {
  const contract = load('../src/web3/fruitMachine/contract.ts', { '@/web3/houseRake': houseRake,
    ethers: { ethers }, '@/type/fruitMachine': fruitTypes,
    '@/utils/arcadePrograms': load('../src/utils/arcadePrograms.ts', { '@/type': arcadeTypes }),
    '@/web3/reader': {}, './config': {}, './abi': fruitAbi,
  });
  // 文档 §8 第 1 转：开火车点亮第 20、22、23 格。
  assert.deepEqual([...contract.litCellsOf((1 << 20) | (1 << 22) | (1 << 23))], [20, 22, 23]);
  assert.deepEqual([...contract.litCellsOf(0)], []);
  assert.equal(contract.fruitModeOf(2), 'train');
  assert.equal(contract.fruitModeLabel(2), '开火车');
  // 一般盘没有节目名称。
  assert.equal(contract.fruitModeLabel(0), '');
});

test('游戏余额那条路：93 的余额配 8 的押注能走，走不通时要讲对原因', () => {
  const contract = load('../src/web3/fruitMachine/contract.ts', { '@/web3/houseRake': houseRake,
    ethers: { ethers }, '@/type/fruitMachine': fruitTypes,
    '@/utils/arcadePrograms': load('../src/utils/arcadePrograms.ts', { '@/type': arcadeTypes }),
    '@/web3/reader': {}, './config': {}, './abi': fruitAbi,
  });
  const wallet = '0x1111111111111111111111111111111111111111';
  const other = '0x2222222222222222222222222222222222222222';
  const unit = ethers.BigNumber.from(10).pow(18);
  const base = { shadowAddress: wallet, blocked: false, delegate: wallet, balance: unit.mul(93), stake: unit.mul(8) };

  // 余额 93 配押注 8：授权对得上就一定要走得通，不能说余额不足。
  assert.equal(contract.fruitBalanceRouteBlocker(base), '');
  // 大小写不同的地址也算同一把钱包。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, delegate: wallet.toUpperCase().replace('0X', '0x') }), '');
  // 真的不够才讲余额。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, balance: unit.mul(7) }), '游戏余额不足，请先充值');
  // 刚好够要能走。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, balance: unit.mul(8) }), '');

  // 有余额但没授权过（撤销过、充值时没带 delegate、或余额来自 PayoutDeferred 的退款）：
  // 这是授权问题，不是余额问题，而且要能引导去送 setDelegate。
  assert.equal(
    contract.fruitBalanceRouteBlocker({ ...base, delegate: ethers.constants.AddressZero }),
    '游戏余额尚未授权这个游戏钱包',
  );
  // 授权给了别台装置的游戏钱包。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, delegate: other }), '游戏余额授权给了另一个游戏钱包');
  // 游戏手续费不足与还没签章也都有自己的说法。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, blocked: true }), '游戏手续费不足');
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, shadowAddress: null }), '需要签章才能建立游戏钱包');
  // 还没押注时不要说余额不足。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, stake: 0 }), '请先押注');

  // 「只差手续费」要分得出来：余额够、delegate 对，就该先补一次手续费再走 spinFor，
  // 而不是退回主钱包 spin（那样要确认两次，也没用到玩家充进去的游戏余额）。
  assert.equal(contract.fruitBalanceReady(base), true);
  assert.equal(contract.fruitBalanceReady({ ...base, blocked: true }), true, '手续费不足不影响「余额已备妥」');
  assert.equal(contract.fruitBalanceReady({ ...base, balance: unit.mul(7) }), false);
  assert.equal(contract.fruitBalanceReady({ ...base, delegate: other }), false);
  assert.equal(contract.fruitBalanceReady({ ...base, delegate: ethers.constants.AddressZero }), false);
  assert.equal(contract.fruitBalanceReady({ ...base, shadowAddress: null }), false);
  assert.equal(contract.fruitBalanceReady({ ...base, stake: 0 }), false);

  // 手续费不足不能只看待办的 blocked：余额已经不够一转、但还没失败过时也要算不足，
  // 否则 spinFor 会先白送失败一次。
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, blocked: false }), '');
  assert.equal(contract.fruitBalanceRouteBlocker({ ...base, blocked: true }), '游戏手续费不足');

  // 「授权游戏钱包」横幅会送一笔 setDelegate，所以只在真的有用时才出现。
  const banner = { shadowAddress: wallet, delegate: wallet, balance: unit.mul(93) };
  // 授权对得上：不用出。
  assert.equal(contract.fruitNeedsDelegateFix(banner), false);
  // 有余额但授权给了别台装置、或从来没授权过：那笔钱花不掉，要出。
  assert.equal(contract.fruitNeedsDelegateFix({ ...banner, delegate: other }), true);
  assert.equal(contract.fruitNeedsDelegateFix({ ...banner, delegate: ethers.constants.AddressZero }), true);
  // 刚连上钱包、还没充值过：delegateOf 本来就是 0，这时叫他去授权是纯噪音
  // （没有余额可花，而且 deposit 自己就会把 delegate 设好）。
  assert.equal(contract.fruitNeedsDelegateFix({ ...banner, delegate: ethers.constants.AddressZero, balance: 0 }), false);
  assert.equal(contract.fruitNeedsDelegateFix({ ...banner, delegate: other, balance: 0 }), false);
  // 还没签章就没有游戏钱包可授权。
  assert.equal(contract.fruitNeedsDelegateFix({ ...banner, shadowAddress: null, delegate: other }), false);
});

test('共用的结算 handler：终态收工、还不能结算就等、被别人抢先也只是等', async () => {
  const shadow = {
    PreflightError: class PreflightError extends Error {
      constructor(revert) { super('preflight'); this.revert = revert; }
    },
  };
  const tableRound = load('../src/web3/tableRound.ts', {
    ethers: { ethers }, '@/web3/battleRound': { getBlockHashWindow: async () => 8191, estimateBlockSeconds: async () => 1 },
    '@/web3/shadowWallet': shadow,
  });
  const sent = [];
  const iface = niuniu;
  let phase = 1;
  const handler = tableRound.createTableSettleHandler({
    router: '0xrouter', iface, gasLimit: 400000,
    settledPhase: 4, settleablePhases: [2, 3],
    encodeSettle: id => ({ method: 'settle', args: [id] }),
    getPhase: async () => phase,
  });
  const ctx = { send: async request => { sent.push(request); } };
  const task = { key: 'settle:7', kind: 'settle', args: { id: '7' } };

  // 还在发牌：不能结算，回 wait（不要丢错误，否则待办会退避最多 60 秒而错过期限）。
  assert.equal(await handler(task, ctx), 'wait');
  assert.equal(sent.length, 0);
  // 可结算：送一笔，回 again 让队列立刻再看一次。
  phase = 2;
  assert.equal(await handler(task, ctx), 'again');
  assert.equal(sent.length, 1);
  assert.match(sent[0].data, /^0x8df82800/);
  // 逾时也要送交易才会写进链上并放掉庄家锁住的钱。
  phase = 3;
  assert.equal(await handler(task, ctx), 'again');
  // 终态：删掉待办。
  phase = 4;
  assert.equal(await handler(task, ctx), 'done');

  // 被下一次开局顺手结算掉：预检回 NothingToSettle，当成等待。
  phase = 2;
  const stale = tableRound.createTableSettleHandler({
    router: '0xrouter', iface, gasLimit: 400000, settledPhase: 4, settleablePhases: [2, 3],
    encodeSettle: id => ({ method: 'settle', args: [id] }), getPhase: async () => 2,
  });
  const refuse = { send: async () => { throw new shadow.PreflightError({ name: 'NothingToSettle' }); } };
  assert.equal(await stale(task, refuse), 'wait');
  // 其他错误要丢出去，不能默默吞掉。
  const broken = { send: async () => { throw new shadow.PreflightError({ name: 'GamePaused' }); } };
  await assert.rejects(() => stale(task, broken));
  // 局读不到（换了 router）：收工，不要一直重试。
  const gone = tableRound.createTableSettleHandler({
    router: '0xrouter', iface, gasLimit: 400000, settledPhase: 4, settleablePhases: [2, 3],
    encodeSettle: id => ({ method: 'settle', args: [id] }), getPhase: async () => null,
  });
  assert.equal(await gone(task, ctx), 'done');
});

test('区块 hash 的剩余时间按 EIP-2935 的可读范围换算，没有 pendingBlock 回 0', async () => {
  const tableRound = load('../src/web3/tableRound.ts', {
    ethers: { ethers },
    '@/web3/battleRound': { getBlockHashWindow: async () => 8191, estimateBlockSeconds: async () => 0.45 },
    '@/web3/shadowWallet': { PreflightError: class extends Error {} },
  });
  const provider = { getBlockNumber: async () => 1000 };
  const fresh = await tableRound.hashExpiry(provider, 900);
  assert.equal(fresh.blocksLeft, 8091);
  assert.equal(fresh.secondsLeft, Math.round(8091 * 0.45));
  // 已经过期：pendingBlock + 8191 已经小于最新区块号。
  const expired = await tableRound.hashExpiry({ getBlockNumber: async () => 20_000 }, 900);
  assert.equal(expired.blocksLeft, 0);
  assert.equal(expired.secondsLeft, 0);
  // 还没开局。
  assert.deepEqual({ ...await tableRound.hashExpiry(provider, 0) }, { blocksLeft: 0, secondsLeft: 0 });
  assert.equal(tableRound.tableSettleTaskKey('12'), 'settle:12');
});
