/**
 * 【补充说明】斗牛牌局领域类型，供牌面组件与单人牌桌共享。
 *
 * 用途：集中承载牌、牌手结果与牌局阶段的契约。
 * 应用场景：`views/singlePlayer/index.vue` 生成、计算和展示单人牌局。
 * 使用说明：这里只放类型，不放运行时逻辑；新增牌局字段先更新本文件，再同步计算函数。
 */
export type Card = { id: number; value: number; rank: number; suit: number; label: string; image: string };

/** 九点半将花牌单独标记为 0 点牌，rank 14/15 预留给大小王。 */
export type NineThirtyCard = Card & { isFaceCard: boolean };

export type NineThirtyHand = {
  cards: NineThirtyCard[];
  points: number;
  isNineHalf: boolean;
  isFacePair: boolean;
};

export type HandResult = {
  left: Card[];
  right: Card[];
  hasBull: boolean;
  highestCard: Card | null;
  result: { label: string; points: number; multiplier: number };
};

export type Phase = 'waiting' | 'dealing' | 'revealed' | 'settled';
export type Step = 1 | 2 | 3 | 4 | 5;

export type SoundMode = 'default1' | 'default2';
export type SoundState = { backgroundMusic: boolean; effects: boolean; muted: boolean; mode: SoundMode };

/** 斗牛今日战绩快照（体验积分 + 真实代币合计字段预留）。 */
export type DailyStats = {
  address: string;
  day: string;
  rounds: number;
  wins: number;
  losses: number;
  simulationProfit: number;
  realProfit: number;
};
