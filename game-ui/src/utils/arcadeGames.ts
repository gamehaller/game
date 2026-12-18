import { ARCADE_PROGRAMS, FRUIT_TRAIN, FRUIT_MATH_SETTINGS } from '@/utils/arcadePrograms';
import { FRUIT_ODDS } from '@/utils/fruitMachineOdds';
import type { ArcadeCell, ArcadeDefinition, ArcadeKind, ArcadeOutcome, ArcadeRecord, ArcadeBonusMode } from '@/type';

/** 【补充说明】两款街机共享的本地试玩上限；整张注单一次结算，禁止浮点或负数下注。 */
export const ARCADE_LIMITS = { perSymbol: 500, total: 2000, chips: [1, 10, 50, 100] } as const;

/** 【补充说明】本地历史落盘条数上限：记录列表本身不再截断，但 localStorage 仍需一个封顶避免长期占满配额。 */
export const ARCADE_HISTORY_LIMIT = 200;

/** 【补充说明】积分试玩 LUCK 固定触发率：6000 / 10000 = 60%，独立于普通格权重；不按输赢或下注额调整。 */
/** 【补充说明】上行为旧版说明；当前由维护入口配置为3000/10000=30%，只在版本升级时改变。 */
export const FRUIT_LUCK_CHANCE_BPS = FRUIT_MATH_SETTINGS.luckChanceBps;

/** 【补充说明】用途：记录实际使用的赔率版本；使用场景：useArcadeGame新局快照；使用说明：旧对局无此字段时只保留旧派奖，不重新计算。 */
export const FRUIT_ODDS_VERSION = FRUIT_ODDS.version;

/** 【补充说明】进入 LUCK 后的节目权重，合计100；火车和幸运送灯各40%，规则说明共用本配置。 */
export const FRUIT_BONUS_CHANCES = Object.fromEntries(Object.entries(ARCADE_PROGRAMS).filter(([, program]) => program.weight > 0).map(([mode, program]) => [mode, program.weight / (Object.values(ARCADE_PROGRAMS).reduce((sum, item) => sum + item.weight, 0) / 100)])) as Record<Exclude<ArcadeBonusMode, 'barShoot'>, number>;

/** 【补充说明】用途：整数节目抽签顺序；使用场景：drawArcadeOutcome；使用说明：百分比只展示，实际用ARCADE_PROGRAMS中的整数票数抽签。 */
const fruitBonusModes = Object.keys(FRUIT_BONUS_CHANCES) as (keyof typeof FRUIT_BONUS_CHANCES)[];
/** 【补充说明】用途：保留每种节目的整数票数；使用场景：LUCK节目抽签；使用说明：顺序与fruitBonusModes一致，禁止将展示百分比直接用于整数随机数。 */
const fruitBonusTickets = fruitBonusModes.map(mode => ARCADE_PROGRAMS[mode].weight);

/** 【补充说明】第4版采用三BAR实机盘面；位置或倍率变动须升级版本，旧历史继续使用原盘面快照。 */
export const FRUIT_LAYOUT_VERSION = 4;

/** 【补充说明】跑灯和下注区共用大图标倍率；三BAR分别为100/50/25倍，其余小格2倍。 */
const fruitSymbols = [
  { id: 'apple', label: '苹果', icon: 'i-noto:red-apple', multiplier: 5, weight: 0 },
  { id: 'orange', label: '橙子', icon: 'i-noto:tangerine', multiplier: 10, weight: 0 },
  { id: 'mango', label: '芒果', icon: 'i-noto:mango', multiplier: 15, weight: 0 },
  { id: 'bell', label: '铃铛', icon: 'i-noto:bell', multiplier: 20, weight: 0 },
  { id: 'watermelon', label: '西瓜', icon: 'i-noto:watermelon', multiplier: 20, weight: 0 },
  { id: 'star', label: '双星', icon: 'i-noto:glowing-star', multiplier: 30, weight: 0 },
  { id: 'seven', label: '双7', text: '77', multiplier: 40, weight: 0 },
  { id: 'bar', label: 'BAR大奖', text: 'BAR', multiplier: 100, weight: 0 },
];

/**
 * 【补充说明】从左上角顺时针排列24格，参考MA68K三BAR实机照片：
 * https://www.ruten.com.tw/item/22129879310273/
 * 四角依次为橙、芒果、橙、芒果；四个苹果分布四边，LUCK位于左右正中。
 * 实机两侧印ONCE MORE；本试玩依产品设定保留LUCK节目入口，并非照搬原机续押流程。
 * 顶部50/100/25三个BAR、底部唯一大双7；格子顺序和倍率都是结算协议，变更须保留历史快照。
 */
const fruitCells: ArcadeCell[] = [
  { symbol: 'orange', multiplier: 10 }, { symbol: 'bell', multiplier: 20 }, { symbol: 'bar', small: true, multiplier: 50 },
  { symbol: 'bar', multiplier: 100 }, { symbol: 'bar', small: true, multiplier: 25 }, { symbol: 'apple', multiplier: 5 },
  { symbol: 'mango', multiplier: 15 }, { symbol: 'watermelon', multiplier: 20 }, { symbol: 'watermelon', small: true, multiplier: 2 },
  { symbol: 'luck', multiplier: 0 }, { symbol: 'apple', multiplier: 5 }, { symbol: 'orange', small: true, multiplier: 2 },
  { symbol: 'orange', multiplier: 10 }, { symbol: 'bell', multiplier: 20 }, { symbol: 'seven', small: true, multiplier: 2 },
  { symbol: 'seven', multiplier: 40 }, { symbol: 'apple', multiplier: 5 }, { symbol: 'mango', small: true, multiplier: 2 },
  { symbol: 'mango', multiplier: 15 }, { symbol: 'star', multiplier: 30 }, { symbol: 'star', small: true, multiplier: 2 },
  { symbol: 'luck', multiplier: 0 }, { symbol: 'apple', multiplier: 5 }, { symbol: 'bell', small: true, multiplier: 2 },
];

/** 【补充说明】水果机第3版补齐大小图标、左右中间LUCK及唯一大双7；旧历史保留原盘面快照。 */
/** 【补充说明】水果图标同时用于跑灯与下注区；小BAR50倍、其余小格2倍，大格按本表。 */
/** 【补充说明】顺时针 24 灯：四角为大苹果；LUCK 触发特殊节目，格子顺序是结果协议。 */
/** 【补充说明】以上为第3版旧备注；该盘面只用于恢复旧对局，不再用于新开奖。 */
const legacyFruitCellsV3: ArcadeCell[] = [
  { symbol: 'apple', multiplier: 5 }, { symbol: 'orange', multiplier: 10 }, { symbol: 'orange', small: true, multiplier: 2 },
  { symbol: 'bar', multiplier: 100 }, { symbol: 'bar', small: true, multiplier: 50 }, { symbol: 'mango', multiplier: 10 },
  { symbol: 'apple', multiplier: 5 }, { symbol: 'mango', small: true, multiplier: 2 }, { symbol: 'bell', multiplier: 10 },
  { symbol: 'luck', multiplier: 0 }, { symbol: 'bell', small: true, multiplier: 2 }, { symbol: 'apple', small: true, multiplier: 2 },
  { symbol: 'apple', multiplier: 5 }, { symbol: 'watermelon', multiplier: 20 }, { symbol: 'watermelon', small: true, multiplier: 2 },
  { symbol: 'seven', multiplier: 40 }, { symbol: 'seven', small: true, multiplier: 2 }, { symbol: 'apple', small: true, multiplier: 2 },
  { symbol: 'apple', multiplier: 5 }, { symbol: 'star', multiplier: 30 }, { symbol: 'star', small: true, multiplier: 2 },
  { symbol: 'luck', multiplier: 0 }, { symbol: 'apple', small: true, multiplier: 2 }, { symbol: 'apple', small: true, multiplier: 2 },
];

/** 【补充说明】保留第2版布局快照，只用于旧历史显示，不用于新开奖。 */
const legacyFruitCells: ArcadeCell[] = [
  { symbol: 'apple', multiplier: 5 }, { symbol: 'orange', multiplier: 10 }, { symbol: 'luck', multiplier: 0 },
  { symbol: 'bar', multiplier: 100 }, { symbol: 'seven', small: true, multiplier: 2 }, { symbol: 'mango', multiplier: 10 },
  { symbol: 'apple', multiplier: 5 }, { symbol: 'bell', multiplier: 10 }, { symbol: 'bell', small: true, multiplier: 2 },
  { symbol: 'watermelon', multiplier: 20 }, { symbol: 'watermelon', small: true, multiplier: 2 }, { symbol: 'star', multiplier: 30 },
  { symbol: 'apple', multiplier: 5 }, { symbol: 'orange', multiplier: 10 }, { symbol: 'luck', multiplier: 0 },
  { symbol: 'seven', multiplier: 40 }, { symbol: 'seven', multiplier: 40 }, { symbol: 'mango', multiplier: 10 },
  { symbol: 'apple', multiplier: 5 }, { symbol: 'bell', multiplier: 10 }, { symbol: 'apple', small: true, multiplier: 2 },
  { symbol: 'watermelon', multiplier: 20 }, { symbol: 'star', small: true, multiplier: 2 }, { symbol: 'star', multiplier: 30 },
];

/** 【补充说明】动物盘每个图案两格；飞禽各权重 2、走兽各权重 1，与格数无关。 */
const animalSymbols = [
  { id: 'eagle', label: '老鹰', icon: 'i-noto:eagle', multiplier: 6, weight: 2 },
  { id: 'parrot', label: '鹦鹉', icon: 'i-noto:parrot', multiplier: 6, weight: 2 },
  { id: 'peacock', label: '孔雀', icon: 'i-noto:peacock', multiplier: 6, weight: 2 },
  { id: 'dove', label: '鸽子', icon: 'i-noto:dove', multiplier: 6, weight: 2 },
  { id: 'lion', label: '狮子', icon: 'i-noto:lion', multiplier: 12, weight: 1 },
  { id: 'panda', label: '熊猫', icon: 'i-noto:panda', multiplier: 12, weight: 1 },
  { id: 'monkey', label: '猴子', icon: 'i-noto:monkey-face', multiplier: 12, weight: 1 },
  { id: 'rabbit', label: '兔子', icon: 'i-noto:rabbit-face', multiplier: 12, weight: 1 },
];

/** 【补充说明】页面、首页说明弹窗、规则测试共用这份定义，避免说明与结算发生偏差。 */
export const ARCADE_GAMES: Record<ArcadeKind, ArcadeDefinition> = {
  fruit: {
    kind: 'fruit', title: '经典水果机', subtitle: '一圈跑灯，重温街机时光', size: 7, symbols: fruitSymbols, cells: fruitCells,
    rules: [
      { title: '选图案，加注', description: '选择面额后点击图案加注，可同时押多个图案；押注是8个金额（苹果、橙子、芒果、铃铛、西瓜、双星、双7、BAR），合计就是这一转的押注。单一图案上限、合计上下限都以链上设定为准，超过会在按钮旁说明，不会送出注定失败的交易。' },
      { title: '大小图标与倍率', description: '盘面与倍率都读链上的board()：顶部三个BAR从左到右为50、100、25倍，100倍为大图标；四角交替为橙子和芒果，四个5倍苹果分散在四边，其余小图标2倍。倍率含本金，仅对已下注图案派奖，LUCK不计奖。默认盘面大图标：苹果5倍、橙子10倍、芒果15倍、铃铛20倍、西瓜20倍、双星30倍、双7 40倍。', formula: 'payout = sum over lit cells c (LUCK excluded): bets[symbol(c)] * mult(c)\nif mode == Lightning: payout *= 2' },
      { title: '先报节目，再跑灯', description: '进入LUCK后先播报节目名称，播报结束再跑圈和逐格打点；静音时跳过语音。结果在下注交易的回执回来时就已经由链上算定，动画不会改变它；灯停下来之前不显示结果。' },
      ...Object.values(ARCADE_PROGRAMS).map(program => ({ title: program.label, description: program.description })),
      { title: '结果由区块决定', description: '每一转的结果只由这笔下注交易所在区块的hash决定。送出时这个hash还不存在，所以没人能预知；下一个区块起任何人都能重算出同样的结果。页面用链上的computeResult取得结果，不在本机抽奖。' },
      { title: '机率与返还率', description: '进入LUCK的机率、每格停灯权重与节目权重都由营运方在链上设定，规则说明读当前生效的那一版（见下方「本局机率」）。每一转照下注时的版本开奖，所以调整机率不影响已下注、还没结算的转盘。' },
      { title: '两种付款方式', description: '可以每转都由钱包付款，也可以先充值到「游戏余额」并授权游戏钱包：之后转盘不跳钱包，派彩记回游戏余额，随时可以全部提领。建议只充值打算玩的金额。' },
      { title: '结算与期限', description: '出结果后要有人送结算才会派彩，平常由游戏钱包自动送。结算有期限：下注区块的hash还读得到（256个区块，时间依链的出块速度而定）；过期就判输、押注归庄家，所以有未结算的转盘时请勿关闭页面。' },
      { title: '比倍不开放', description: '链上版没有比倍（猜大小），派彩一律直接结算。' },
      { title: '怀旧合集规则', description: '盘面和BAR牵BAR参照MA68K三BAR机商品说明；本页火车固定3节。参考实机两侧为ONCE MORE，本页使用LUCK入口。四喜等扩展节目采用本页规则，尚未核实为该机原始规则。' },
      { title: '音效还原说明', description: '当前语音和电子音效为本地合成，保留先报奖、双汽笛、行进与停灯分段播放；尚未取得MA68K原机录音，音色与旋律为近似复刻。' },
      { title: '公平性前提', description: '结果只由区块hash决定，出块的验证者可以在封块前调整区块内容来影响hash，所以公平性等同于「信任验证者不参与下注」。每转的损失上限由单一图案上限与合计上限决定。' },
    ],
  },
  animal: {
    kind: 'animal', title: '飞禽走兽', subtitle: '飞禽走兽，各有所中', size: 5, symbols: animalSymbols,
    cells: [...animalSymbols, ...animalSymbols].map(symbol => ({ symbol: symbol.id, multiplier: symbol.multiplier })),
    rules: [
      { title: '选择心仪的动物', description: '选择积分面额后点击动物加注，可同时选择多个动物。每项最多500积分，每局合计最多2000积分；开始后不能修改本局选择。' },
      { title: '一局一个结果', description: '跑灯结束后只开出一个动物，只有对应动物中奖。每个动物在盘面出现两次，仅为跑灯布局，不代表出现概率。' },
      { title: '飞禽与走兽', description: '老鹰、鹦鹉、孔雀、鸽子各有1/6概率，中奖返回6倍积分；狮子、熊猫、猴子、兔子各有1/12概率，中奖返回12倍积分。倍率均包含本次押入的积分。' },
      { title: '简明结算', description: '本版只猜单个动物，不设飞禽通押、走兽通押、连环奖或浮动大奖。多项注单一起结算，未中奖项不返还积分。' },
      { title: '体验积分说明', description: '本游戏仅使用本浏览器的体验积分，不连接钱包、不扣代币，也不支持兑换。结果由浏览器随机生成，不代表链上赔率或收益；开奖动画不改变结果。' },
    ],
  },
};

/** 【补充说明】拒绝取模偏差；只用于本地试玩随机选择，不作为链上公平性证明。 */
export function arcadeRandomInt(bound: number): number {
  if (!Number.isSafeInteger(bound) || bound <= 0 || bound > 0x100000000) throw new Error('Invalid random bound');
  const words = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / bound) * bound;
  do { globalThis.crypto.getRandomValues(words); } while (words[0]! >= limit);
  return words[0]! % bound;
}

/** 【补充说明】从非负整数权重选中一项；注入随机函数只用于确定性规则测试。 */
function weightedIndex(weights: readonly number[], random: (bound: number) => number): number {
  let ticket = random(weights.reduce((sum, weight) => sum + weight, 0));
  return weights.findIndex(weight => (ticket -= weight) < 0);
}

/** 【补充说明】无放回抽取计奖格，确保散花、射灯等节目不重复计同一格。 */
function sampleCells(pool: number[], count: number, random: (bound: number) => number) {
  const available = [...pool];
  return Array.from({ length: Math.min(count, pool.length) }, () => available.splice(random(available.length), 1)[0]!);
}

/** 【补充说明】沿外圈选择指定数量计奖格，跳过LUCK，不触发新节目。 */
/** 【补充说明】用途：开奖和火车动画共用连续灯组；使用场景：drawArcadeOutcome及useArcadeGame；使用说明：仅水果机盘面，最多22格，返回新数组，不参与派彩。 */
export function arcadeConsecutiveCells(start: number, count: number) {
  if (!Number.isInteger(start) || !Number.isInteger(count) || count < 1 || count > 22) throw new Error('Invalid lamp group');
  const winners: number[] = [];
  for (let offset = 0; winners.length < count; offset++) {
    const index = ((start + offset) % fruitCells.length + fruitCells.length) % fruitCells.length;
    if (fruitCells[index]!.symbol !== 'luck') winners.push(index);
  }
  return winners;
}

/** 【补充说明】一次生成节目和所有奖格；语音、动画与刷新都不能重新抽奖。 */
export function drawArcadeOutcome(kind: ArcadeKind, random = arcadeRandomInt): ArcadeOutcome {
  const definition = ARCADE_GAMES[kind];
  if (kind === 'animal') {
    const symbol = weightedIndex(definition.symbols.map(item => item.weight), random);
    const target = symbol + random(2) * 8;
    return { target, winners: [target], mode: 'normal' };
  }
  const paying = fruitCells.flatMap((cell, index) => cell.symbol !== 'luck' ? [index] : []);
  const large = paying.filter(index => !fruitCells[index]!.small);
  const target = random(10000) < FRUIT_LUCK_CHANCE_BPS ? [9, 21][random(2)]!
    : weightedIndex(FRUIT_ODDS.normal, random);
  if (fruitCells[target]!.symbol !== 'luck') {
    if (fruitCells[target]!.symbol === 'bar') {
      // MA68K的BAR牵BAR只追加另一大小的BAR；50/25的二选一概率为试玩设定，商品说明未给出概率。
      const linked = paying.filter(index => fruitCells[index]!.symbol === 'bar' && !!fruitCells[index]!.small !== !!fruitCells[target]!.small);
      return { target, mode: 'barShoot', winners: [target, ...sampleCells(linked, 1, random)] };
    }
    return { target, winners: [target], mode: 'normal' };
  }
  const mode = fruitBonusModes[weightedIndex(fruitBonusTickets, random)]!;
  let winners: number[];
  switch (mode) {
    case 'bigFour': winners = large.filter(index => fruitCells[index]!.symbol === 'apple'); break;
    case 'smallFour': winners = sampleCells(paying.filter(index => fruitCells[index]!.small && fruitCells[index]!.symbol !== 'bar'), 4, random); break;
    case 'bigThree': winners = large.filter(index => ['watermelon', 'star', 'seven'].includes(fruitCells[index]!.symbol)); break;
    case 'smallThree': winners = ['orange', 'mango', 'bell'].map(symbol => sampleCells(large.filter(index => fruitCells[index]!.symbol === symbol), 1, random)[0]!); break;
    case 'grandSlam': winners = paying; break;
    case 'smallSlam': winners = paying.filter(index => fruitCells[index]!.small); break;
    case 'luckyLight': winners = [weightedIndex(FRUIT_ODDS.luckyLight, random)]; break;
    case 'scatter': winners = sampleCells(paying, 5, random); break;
    case 'fortune': winners = sampleCells(paying, 8, random); break;
    case 'sixLuck': winners = arcadeConsecutiveCells(random(24), 6); break;
    case 'nineLamps': winners = arcadeConsecutiveCells(random(24), 9); break;
    case 'fourSeas': winners = [0, 1, 2, 3].map(side => sampleCells(paying.filter(index => Math.floor(index / 6) === side), 1, random)[0]!); break;
    case 'eightTreasures': winners = definition.symbols.map(symbol => sampleCells(large.filter(index => fruitCells[index]!.symbol === symbol.id), 1, random)[0]!); break;
    case 'lightning': winners = sampleCells(paying, 1, random); break;
    default: {
      winners = arcadeConsecutiveCells(weightedIndex(FRUIT_ODDS.trainStarts, random), FRUIT_TRAIN.lights);
    }
  }
  return { target, winners, mode, ...(mode === 'lightning' ? { multiplier: 2 } : {}) };
}

/** 【补充说明】校验并结算整张积分注单；多个中奖格的倍率累加，未押中的项目不会得到奖励。 */
export function settleArcadeBets(kind: ArcadeKind, bets: Record<string, number>, outcome: ArcadeOutcome, balance: number) {
  const definition = ARCADE_GAMES[kind];
  if (!Number.isSafeInteger(balance) || balance < 0) throw new Error('当前积分不足');
  const entries = Object.entries(bets);
  if (entries.some(([id, amount]) => !definition.symbols.some(symbol => symbol.id === id) || !Number.isSafeInteger(amount) || amount < 0 || amount > ARCADE_LIMITS.perSymbol)) throw new Error('注单内容无效');
  const stake = entries.reduce((total, [, amount]) => total + amount, 0);
  if (!stake) throw new Error('请先选择下注项目');
  if (stake > ARCADE_LIMITS.total) throw new Error('超过本局积分上限');
  if (stake > balance) throw new Error('当前积分不足');
  if (!outcome.winners.length || new Set(outcome.winners).size !== outcome.winners.length || outcome.winners.some(index => !Number.isInteger(index) || !definition.cells[index])) throw new Error('注单内容无效');
  if (![1, 2].includes(outcome.multiplier ?? 1)) throw new Error('注单内容无效');
  const payout = outcome.winners.reduce((total, index) => {
    const cell = definition.cells[index]!;
    return total + (bets[cell.symbol] || 0) * cell.multiplier * (outcome.multiplier ?? 1);
  }, 0);
  if (!Number.isSafeInteger(balance - stake + payout)) throw new Error('积分余额超过上限');
  return { stake, payout, balance: balance - stake + payout };
}

/**
 * 【补充说明】把顺时针索引转换为 CSS grid 行列；外圈围绕中央展示区。
 * cols × rows 可以不是正方形（一圈 2 × (cols + rows) − 4 格）；shift 把起点沿顺时针挪几格，
 * 用来让特定格子（例如 LUCK）落在左右栏正中，跑灯顺序不变。
 */
export function arcadeCellPosition(index: number, cols: number, rows = cols, shift = 0) {
  const ring = 2 * (cols + rows) - 4;
  const at = ((index + shift) % ring + ring) % ring;
  const right = cols + rows - 2;
  const bottom = cols * 2 + rows - 3;
  if (at < cols) return { gridRow: 1, gridColumn: at + 1 };
  if (at <= right) return { gridRow: at - cols + 2, gridColumn: cols };
  if (at <= bottom) return { gridRow: rows, gridColumn: cols - (at - right) };
  return { gridRow: rows - (at - bottom), gridColumn: 1 };
}

/** 【补充说明】读取本地历史（最多 ARCADE_HISTORY_LIMIT 局）；解析和结构校验失败时忽略，不据历史重新派发积分。 */
export function readArcadeHistory(kind: ArcadeKind): ArcadeRecord[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(`arcade:${kind}:history`) || '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((item): item is ArcadeRecord => {
      if (!item || typeof item !== 'object') return false;
      const row = item as ArcadeRecord;
      const validCells = row.cells === undefined || Array.isArray(row.cells) && row.cells.length === ARCADE_GAMES[kind].cells.length && row.cells.every(cell => cell && (cell.symbol === 'luck' || ARCADE_GAMES[kind].symbols.some(symbol => symbol.id === cell.symbol)) && Number.isSafeInteger(cell.multiplier) && cell.multiplier >= 0 && cell.multiplier <= 100);
      const validDoubleUps = row.doubleUps === undefined || Array.isArray(row.doubleUps) && row.doubleUps.length <= 3 && row.doubleUps.every((entry, index, entries) => entry && ['big', 'small'].includes(entry.pick) && Number.isInteger(entry.roll) && entry.roll >= 1 && entry.roll <= 12 && Number.isSafeInteger(entry.stake) && entry.stake > 0 && entry.stake === (index ? entries[index - 1]!.payout : row.payout) && entry.payout === ((entry.roll >= 7 ? 'big' : 'small') === entry.pick ? entry.stake * 2 : 0));
      return typeof row.id === 'string' && Number.isFinite(row.at) && Number.isSafeInteger(row.stake) && row.stake > 0
        && validCells && validDoubleUps && [undefined, 1, 2].includes(row.multiplier) && (row.collected === undefined || typeof row.collected === 'boolean')
        && Number.isSafeInteger(row.payout) && row.payout >= 0 && Number.isInteger(row.target) && !!ARCADE_GAMES[kind].cells[row.target]
        && (row.mode === 'normal' || Object.prototype.hasOwnProperty.call(ARCADE_PROGRAMS, row.mode)) && Array.isArray(row.winners)
        && row.winners.length > 0 && row.winners.every(index => Number.isInteger(index) && !!ARCADE_GAMES[kind].cells[index])
        && !!row.bets && typeof row.bets === 'object' && !Array.isArray(row.bets)
        && Object.entries(row.bets).every(([id, amount]) => ARCADE_GAMES[kind].symbols.some(symbol => symbol.id === id) && Number.isSafeInteger(amount) && amount >= 0 && amount <= ARCADE_LIMITS.perSymbol);
    }).slice(0, ARCADE_HISTORY_LIMIT).map(row => {
      if (kind !== 'fruit' || row.cells) return row;
      const source = row.layoutVersion === FRUIT_LAYOUT_VERSION ? fruitCells : row.layoutVersion === 3 ? legacyFruitCellsV3 : legacyFruitCells;
      const cells = source.map(cell => ({ ...cell }));
      if ((row.layoutVersion ?? 1) === 1) [cells[3], cells[16]] = [cells[16]!, cells[3]!];
      return { ...row, cells };
    });
  } catch { return []; }
}

/** 【补充说明】返回包含比倍结果的本局累计奖励；历史展示不重新计算或发放余额。 */
export function arcadeRecordPayout(record: ArcadeRecord) { return record.doubleUps?.length ? record.doubleUps[record.doubleUps.length - 1]!.payout : record.payout; }

/** 【补充说明】积分比倍：用已入账奖励下注，原子计算扣分与返还，刷新不会多发一次奖励。 */
export function settleArcadeDoubleUp(amount: number, pick: 'big' | 'small', roll: number, balance: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(balance) || amount > balance || !Number.isInteger(roll) || roll < 1 || roll > 12 || !['big', 'small'].includes(pick)) throw new Error('当前积分不足');
  const payout = (roll >= 7 ? 'big' : 'small') === pick ? amount * 2 : 0;
  if (!Number.isSafeInteger(balance - amount + payout)) throw new Error('积分余额超过上限');
  return { payout, balance: balance - amount + payout };
}
