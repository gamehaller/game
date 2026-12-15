/**
 * 【补充说明】开奖类（庄家就是 router 合约）四款游戏的共用型别。
 * 使用说明：`paigow` 的局没有 seed / seedHash / revealDeadline，改为四张骨牌与两手牌力分数；
 *   读 `tiles` / `playerScore` / `bankerScore` / `playerWins` 之前**一定要先判流局**
 *   （`status === 2 && entropy === 0`），因为 0 是合法牌号（天），会被画成四张天牌。
 */
export type HouseGameKind = 'coin' | 'lucky' | 'dice' | 'paigow';
export type HouseRound = {
  id: string; seedHash: string; seed: string; entropy: string;
  betDeadline: number; revealTime: number; revealDeadline: number; lockBlock: number;
  status: number; result: number; color: number; dice: number[]; betCount: string;
  /** 牌九：`[闲1, 闲2, 庄1, 庄2]` 牌号 0..31；其他玩法为空数组。 */
  tiles: number[];
  /** 牌九：两手的牌力分数（`handScore`）；开奖前与流局都是 0。 */
  playerScore: number;
  bankerScore: number;
  /** 牌九：闲**严格大于**庄才算赢；平手（含双方 0 点）归庄。 */
  playerWins: boolean;
};
export type HouseBet = {
  id: string; roundId: string; player: string; token: string; amount: string; payout: string;
  pick: number; kind: number; number: number; claimed: boolean; outcome: number;
  claimable: boolean; claimAmount: string;
};
export type HouseSelection = { value: string; label: string | number; code: number; pick: number; kind: number; number: number };
export type HouseBetLine = { value: string; amount: string };
