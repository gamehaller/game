/**
 * 【补充说明】剪刀石头布链上对局相关类型。
 *
 * 用途：页面、vault、合约封装共用，避免在 store/views 内散落 type。
 * 使用场景：`@/web3/rps/**`、`views/rockPaperScissors`、`event/rps`。
 */

/** 链上出拳：1 石头 / 2 布 / 3 剪刀（与合约 uint8 一致）。 */
export type RpsChoice = 1 | 2 | 3;

/**
 * 合约 getRoundStatus.status 枚举。
 * V2 只会出现 2 `Ready`（庄家已入局，等开牌）与 3 `Settled`；
 * 1 `Open`（等对手加入）与 4 `Cancelled` 是 V1 概念，V2 不会出现。
 */
export type RpsRoundStatusCode = 0 | 1 | 2 | 3 | 4;

/**
 * 合约 getRoundResult.outcome：0 未结束 / 1 赢 / 2 输（含逾时未开牌）/ 3 平手。
 * 4 `Refunded` 是 V1 概念，V2 不退款、不会出现。
 */
export type RpsOutcome = 0 | 1 | 2 | 3 | 4;

/** 押注代币配置项（env `VITE_RPS_TOKENS` 解析结果）。 */
export type RpsStakeTokenConfig = {
  address: string;
  label: string;
  disabled?: boolean;
};

/** 解析后的代币元数据（含 decimals / symbol）。 */
export type RpsTokenInfo = {
  address: string;
  symbol: string;
  decimals: number;
};

/** 本地 vault 中一笔待确认开局（交易尚未拿到 roundId）。 */
export type RpsPendingEntry = {
  /** V2 只有开局；没有「加入对局」。 */
  kind: 'create';
  choice: RpsChoice;
  seed: string;
  commitment: string;
  token: string;
  /** 押注数量（wei 十进制字符串），用于记录展示。 */
  amountWei: string;
  /** 押注展示文案，如 `10 ETH`。 */
  amountDisplay: string;
  at: number;
  txHash?: string;
  roundId?: string;
  /** 开牌预计由谁送：游戏钱包或主钱包。 */
  via?: 'shadow' | 'main';
};

/** 本地 vault 中已绑定 roundId 的对局（seed 用于 reveal）。 */
export type RpsVaultRound = {
  choice: RpsChoice;
  seed: string;
  commitment: string;
  token: string;
  role: 'create';
  /**
   * 开局交易所在的区块号。庄家出拳由这个区块的 hash 决定，
   * 而且要等到**下一个区块**才能开牌，所以这个值必须记下来。
   */
  createBlock?: number;
  /** 本机 seed 与链上 commitment 不符：永远开不了牌，只能等逾时结算。 */
  broken?: boolean;
  /** 押注数量（wei 十进制字符串）。 */
  amountWei?: string;
  /** 押注展示文案，如 `10 ETH`。 */
  amountDisplay?: string;
  /** 创建或加入本局时提交的链上交易哈希。 */
  txHash?: string;
  /** 已广播的开牌交易，刷新后先查回执，避免重复发送。 */
  revealTxHash?: string;
  /** 开牌交易由谁送：游戏钱包或主钱包。 */
  via?: 'shadow' | 'main';
  /** 结算后链上 payout（wei）；未结算为空。 */
  payoutWei?: string;
  /** 盈亏展示文案，如 `+10 ETH` / `-10 ETH`。 */
  profitDisplay?: string;
  at: number;
  finished?: boolean;
  outcome?: RpsOutcome;
};

/** 按账号+链+Router 隔离的本地对局仓。 */
export type RpsVault = {
  rounds: Record<string, RpsVaultRound>;
  pending: RpsPendingEntry[];
};

/** getRoundStatus 读模型（页面轮询用）。 */
export type RpsRoundStatus = {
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

/** getRoundResult 读模型。 */
export type RpsRoundResult = {
  outcome: RpsOutcome;
  choice: number;
  payout: string;
};
