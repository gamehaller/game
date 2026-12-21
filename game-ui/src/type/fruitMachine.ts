import type { ArcadeBonusMode } from '@/type/arcade';

/**
 * 【补充说明】经典水果机 V2 的链上型别。
 *
 * 使用说明：押注是 8 个金额组成的数组，顺序固定（苹果、橙子、芒果、铃铛、西瓜、双星、双 7、BAR），
 *   与 `ARCADE_GAMES.fruit.symbols` 的顺序一致；`board()` 里 8 = LUCK（不计奖）。
 */

/** `previewSpin().phase`：1 开奖中、2 可结算、3 已过期（结算判输）、4 已结算。 */
export const FM_PHASE = { None: 0, Drawing: 1, Settleable: 2, Expired: 3, Settled: 4 } as const;

/** 押注数组的索引顺序；与合约 `bets` 的顺序完全一致，不要重排。 */
export const FRUIT_SYMBOL_IDS = ['apple', 'orange', 'mango', 'bell', 'watermelon', 'star', 'seven', 'bar'] as const;
export type FruitSymbolId = typeof FRUIT_SYMBOL_IDS[number];

/**
 * 合约的 `FmMode` 0..16 对到页面既有的节目名称。
 * 使用说明：顺序与动画、语音、规则说明共用的 `ARCADE_PROGRAMS` 一一对应，不要改。
 */
export const FRUIT_MODES: readonly ('normal' | ArcadeBonusMode)[] = [
  'normal', 'barShoot', 'train', 'luckyLight', 'smallFour', 'bigFour', 'bigThree', 'smallThree',
  'scatter', 'sixLuck', 'fourSeas', 'eightTreasures', 'nineLamps', 'smallSlam', 'fortune', 'lightning', 'grandSlam',
];

/** 一次转盘的链上结果。 */
export type FruitSpin = {
  player: string;
  token: string;
  stake: string;
  houseStake: string;
  payout: string;
  bets: string[];
  status: number;
  mode: number;
  target: number;
  /** 第 c 位是 1 表示第 c 格亮。 */
  lit: number;
  /** 区块 hash 过期判输：押注归庄家。 */
  forfeited: boolean;
  spinBlock: number;
  /** `spinFor` 从游戏余额下注；派彩记回游戏余额，不进主钱包。 */
  fromBalance: boolean;
  /** 下注时的机率表版本；结算照它开奖，所以改表不影响已下注的转盘。 */
  oddsId: number;
};

export type FruitPreview = { phase: number; mode: number; target: number; lit: number; payout: string };

/** 送出前要检查的全部限制。 */
export type FruitLimits = {
  allowed: boolean;
  paused: boolean;
  canPlay: boolean;
  /** 每次转盘的合计下限。 */
  minStake: string;
  /** 每次转盘的合计上限，'0' = 不限。 */
  maxStakeCap: string;
  /** 单一图案上限（开放的代币一定 > 0）。 */
  maxSymbolStake: string;
  /** 庄家可用资金。 */
  available: string;
  /** 游戏余额（`pendingWithdrawal`）。 */
  balance: string;
  /** 能替玩家 `spinFor` 的游戏钱包，0 = 没有。 */
  delegate: string;
  /** 这个代币目前的庄家抽水费率（万分之一）；结算时只抽赢的净利，进行中的局用开局时锁定的费率。 */
  rakeBps: number;
};

/** 规则说明用的机率表（营运方可调，不要写死 30% 与节目权重）。 */
export type FruitOdds = {
  id: number;
  /** 进 LUCK 的机率（%）。 */
  luck: number;
  /** 每个节目占全部转盘的机率（%）。 */
  modes: Array<{ mode: ArcadeBonusMode; percent: number }>;
  /** 8 种押注各自的长期返还率（%）。 */
  rtp: number[];
};
