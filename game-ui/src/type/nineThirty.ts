import type { RpsOutcome, RpsRoundStatusCode, RpsTokenInfo } from './rps';

export type NineThirtyVaultRound = {
  seed: string;
  commitment: string;
  token: string;
  /** V2 只有开局；没有「加入对局」。 */
  role: 'create';
  /**
   * 开局交易所在的区块号。庄家的牌由这个区块的 hash 决定，
   * 而且要等到**下一个区块**才能开牌，所以必须记下来。
   */
  createBlock?: number;
  /** 本机 seed 与链上 commitment 不符：永远开不了牌，只能等逾时结算。 */
  broken?: boolean;
  amountWei?: string;
  depositWei?: string;
  amountDisplay?: string;
  payoutWei?: string;
  profitDisplay?: string;
  dealerPoints?: number;
  playerPoints?: number;
  at: number;
  /** 本账号最近一次开牌交易；旧版本 txHash 是开局/加入交易，保留兼容但不展示。 */
  revealTxHash?: string;
  txHash?: string;
  finished?: boolean;
  outcome?: RpsOutcome;
};

export type NineThirtyPending = {
  kind: 'create';
  seed: string;
  commitment: string;
  token: string;
  amountWei: string;
  /** 保证金 = amount × MAX_MULTIPLIER(2)，玩家实际付出的金额。 */
  depositWei?: string;
  amountDisplay: string;
  at: number;
  txHash?: string;
  roundId?: string;
};

export type NineThirtyVault = { rounds: Record<string, NineThirtyVaultRound>; pending: NineThirtyPending[] };

export type NineThirtyRoundStatus = {
  id: string;
  creator: string;
  token: string;
  amount: string;
  deadline: number;
  revealDeadline: number;
  maxPlayers: number;
  playerCount: number;
  revealCount: number;
  status: RpsRoundStatusCode;
  winningChoice: number;
  players: string[];
};

export type NineThirtyRoundResult = { outcome: RpsOutcome; choice: number; payout: string };
export type NineThirtyHands = { creatorCards: number[]; joinerCards: number[]; creatorPoints: number; joinerPoints: number };
export type NineThirtyToken = RpsTokenInfo;
