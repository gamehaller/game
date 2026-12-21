/**
 * 【补充说明】斗牛 V2 的链上型别。
 *
 * 使用说明：phase 的编号与二十一点**不同**（这里 1 发牌中、2 待结算、3 逾时、4 已结算），
 *   牌的编号也不同（`card % 13` 0 = 2 … 12 = A，`card / 13` 0 = ♦ … 3 = ♠），
 *   两款游戏的 phase 判断与画牌函数都不要共用。
 */

/** `getTable().phase`：1 发牌中、2 待结算（牌与结果已知）、3 逾时没收、4 已结算。 */
export const NIU_PHASE = { None: 0, Drawing: 1, Settleable: 2, Expired: 3, Settled: 4 } as const;

/** `outcome`：1 赢、2 输、3 逾时没收（整笔 5 倍保证金归庄）。 */
export const NIU_OUTCOME = { None: 0, Win: 1, Lose: 2, Forfeit: 3 } as const;

/** 玩家付的保证金 = 基本押注 × 5（合约的 `MAX_MULTIPLIER`，也是牛牛的倍率）。 */
export const NIU_DEPOSIT_MULTIPLIER = 5;

/** 一手牌的牌型。 */
export type NiuHand = {
  /** 5 张里有 3 张点数和是 10 的倍数。 */
  bull: boolean;
  /** 牛点 1～9；牛牛与无牛都是 0。 */
  points: number;
  /** 这手牌赢（或让对方输）的倍率 1～5。 */
  multiplier: number;
  /** 最大的那张牌（牌号 0..51）。 */
  highCard: number;
  /** bit i = 第 i 张是组成牛的 3 张之一；无牛为 0。 */
  bullMask: number;
};

export type NiuTable = {
  phase: number;
  outcome: number;
  /** 玩家会拿回（或已拿回）的**总额**，含保证金；净输赢 = `payout − deposit`。 */
  payout: string;
  /** 5 张；发牌中与逾时没收的局是空数组。 */
  playerCards: number[];
  bankerCards: number[];
  player: NiuHand;
  banker: NiuHand;
};

export type NiuRound = {
  player: string;
  token: string;
  /** 基本押注。 */
  amount: string;
  /** 玩家付的保证金 = 5 × amount。 */
  deposit: string;
  payout: string;
  status: number;
  outcome: number;
  /** 开局区块号；它的 hash 决定两手共 10 张牌。 */
  pendingBlock: number;
  /** 结算时牌已写入；false 时下面两个数组全是 0，不能拿来画。 */
  dealt: boolean;
  playerCards: number[];
  bankerCards: number[];
};

export type NiuLimits = {
  allowed: boolean;
  paused: boolean;
  canPlay: boolean;
  /** 最低 / 最高**基本押注**；实际要付的保证金是 5 倍。 */
  minStake: string;
  maxStake: string;
  available: string;
  /** 这个代币目前的庄家抽水费率（万分之一）；结算时只抽赢的净利，进行中的局用开局时锁定的费率。 */
  rakeBps: number;
};
