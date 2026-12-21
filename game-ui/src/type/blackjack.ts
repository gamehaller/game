/**
 * 【补充说明】二十一点 V2 的链上型别。
 *
 * 使用说明：画面一律看 `BlackjackTable.phase`（`getTable`），不要看 `BlackjackRound.status`：
 *   `getTable` 已经把「区块已出、还没写进 storage」的牌算好了，而 `getRound` 里的牌可能更少。
 */

/** `getTable().phase`：1 发牌中、2 玩家回合、3 待结算、4 逾时、5 已结算。 */
export const BJ_PHASE = { None: 0, Drawing: 1, PlayerTurn: 2, Settleable: 3, Expired: 4, Settled: 5 } as const;

/** `outcome`：1 赢、2 黑杰克、3 和局、4 输、5 逾时判输。 */
export const BJ_OUTCOME = { None: 0, Win: 1, Blackjack: 2, Push: 3, Lose: 4, Forfeit: 5 } as const;

export type BlackjackTable = {
  phase: number;
  outcome: number;
  playerPoints: number;
  /** 还有 A 算 11 点（软牌）。 */
  playerSoft: boolean;
  /** 玩家回合时只有明牌那一张的点数。 */
  dealerPoints: number;
  /** 送 hit / stand 要带上的牌面指纹；牌面变了合约会 revert `StaleAction`。 */
  seen: string;
  playerCards: number[];
  /** 玩家回合时只有 1 张（明牌）；庄家没有暗牌。 */
  dealerCards: number[];
};

export type BlackjackRound = {
  player: string;
  token: string;
  /** 可代送 hit / stand 的地址（游戏钱包），0 = 没有。 */
  delegate: string;
  amount: string;
  /** 庄家为这局锁的钱 = `ceil(amount × 1.5)`，不是玩家要付的。 */
  houseStake: string;
  payout: string;
  status: number;
  pending: number;
  outcome: number;
  /** 上一个动作的区块号；它的 hash 决定 pending 的那张牌。 */
  pendingBlock: number;
  /** 这个决定的时间期限（unix 秒）。 */
  deadline: number;
  playerCards: number[];
  dealerCards: number[];
};

/** 这个代币现在能不能开局，以及押注范围。 */
export type BlackjackLimits = {
  allowed: boolean;
  paused: boolean;
  canPlay: boolean;
  minStake: string;
  maxStake: string;
  available: string;
  /** 这个代币目前的庄家抽水费率（万分之一）；结算时只抽赢的净利，进行中的局用开局时锁定的费率。 */
  rakeBps: number;
};
