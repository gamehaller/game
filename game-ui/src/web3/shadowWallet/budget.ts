import { ethers } from 'ethers';

/**
 * 【补充说明】游戏手续费（gas）预算计算。
 *
 * 用途：决定「补足」要转多少、以及这一局够不够送推进交易。
 * 使用场景：下注 / 开局按钮按下时、设置页显示余额。
 * 使用说明：每次都用当下的 gas price 与注数重算，不要写死金额。
 */

/** 对战类（剪刀石头布、九点半）：一局只要一笔 reveal 或 settleExpired。 */
export const SHADOW_GAS_BATTLE = 350_000;

/** 对战类推进交易的固定 gas limit。 */
export const SHADOW_GAS_LIMIT_BATTLE = 350_000;

/** 开奖类（猜正反、幸运数字、骰宝、牌九）推进交易的固定 gas limit。 */
export const SHADOW_GAS_LIMIT_LOCK = 50_000;
export const SHADOW_GAS_LIMIT_REVEAL = 350_000;
export const SHADOW_GAS_LIMIT_CLAIM_BASE = 21_000;
/** 赢的注有庄家抽水时 claim 要多记一笔抽水（这个代币第一次约多 2.7 万 gas），所以从 80,000 提高到 130,000。 */
export const SHADOW_GAS_LIMIT_CLAIM_PER_BET = 130_000;

/** 每局要准备多少 gas：一局最坏情况是 lock + reveal + claim 全部自己送。 */
export function shadowGasBattle(): number {
  return SHADOW_GAS_BATTLE;
}

/** 开奖类一局（期）的 gas 预算；`bets` 是自己在这一局的注数（含正要下的）。 */
export function shadowGasDraw(bets: number): number {
  const count = Math.max(1, Math.floor(bets));
  return SHADOW_GAS_LIMIT_LOCK + SHADOW_GAS_LIMIT_REVEAL + SHADOW_GAS_LIMIT_CLAIM_BASE + SHADOW_GAS_LIMIT_CLAIM_PER_BET * count;
}

/** 牌桌类推进交易的固定 gas limit（二十一点的要牌 / 停牌、各款的结算、水果机的代转）。 */
export const SHADOW_GAS_LIMIT_ACTION = 250_000;
export const SHADOW_GAS_LIMIT_SETTLE = 400_000;
export const SHADOW_GAS_LIMIT_SPIN = 350_000;
export const SHADOW_GAS_LIMIT_SETTLE_SPIN = 250_000;

/**
 * 二十一点一局的 gas 预算：结算 + 3 个动作（要牌 / 停牌）。
 * 要牌超过 3 次的局会多用一点，但 `target` 补的是 20 局，余额通常够。
 */
export function shadowGasBlackjack(): number {
  return SHADOW_GAS_LIMIT_SETTLE + SHADOW_GAS_LIMIT_ACTION * 3;
}

/** 斗牛一局只有一次结算（玩家不做决定，没有 delegate）。 */
export function shadowGasNiuniu(): number {
  return SHADOW_GAS_LIMIT_SETTLE;
}

/** 水果机用游戏余额转一次：`spinFor` + `settleSpins`。只用主钱包 spin 时只要结算那一段。 */
export function shadowGasFruitSpin(): number {
  return SHADOW_GAS_LIMIT_SPIN + SHADOW_GAS_LIMIT_SETTLE_SPIN;
}

/** 领奖交易的 gas limit。 */
export function shadowGasClaim(bets: number): number {
  return SHADOW_GAS_LIMIT_CLAIM_BASE + SHADOW_GAS_LIMIT_CLAIM_PER_BET * Math.max(1, Math.floor(bets));
}

/** 签章推导出来的钱包可在其他装置还原，补满 20 局；仅限此装置的只补 5 局。 */
export const SHADOW_TOPUP_ROUNDS_RECOVERABLE = 20;
export const SHADOW_TOPUP_ROUNDS_DEVICE_ONLY = 5;

export type ShadowBudget = {
  /** 这一局的 gas 用量估计（G_round）。 */
  gasPerRound: ethers.BigNumber;
  /** 计价用的 gas price：EIP-1559 链是 maxFeePerGas。 */
  gasPrice: ethers.BigNumber;
  /** 一局所需（含 1.5 倍缓冲）。 */
  perRound: ethers.BigNumber;
  /** 补满后的目标余额。 */
  target: ethers.BigNumber;
  /** 还要补多少（已足够时为 0）。 */
  topUp: ethers.BigNumber;
  balance: ethers.BigNumber;
  /** 余额够不够送这一局。 */
  enough: boolean;
  rounds: number;
};

/** 读 gas price：EIP-1559 链用 maxFeePerGas，legacy 链用 gasPrice。 */
export async function readGasPrice(provider: ethers.providers.Provider): Promise<ethers.BigNumber> {
  const fee = await provider.getFeeData();
  const price = fee.maxFeePerGas || fee.gasPrice;
  // 节点没回报费用时给 1 gwei 的下限，避免预算算成 0 而误判「余额足够」。
  return price && price.gt(0) ? price : ethers.utils.parseUnits('1', 'gwei');
}

/**
 * 【补充说明】算出这一局的游戏手续费预算。
 * @param gasPerRound `shadowGasBattle()` 或 `shadowGasDraw(注数)`。
 * @param rounds 要补满几局（可还原 20、仅限此装置 5）。
 */
export async function computeShadowBudget(params: {
  provider: ethers.providers.Provider;
  address: string;
  gasPerRound: number;
  rounds: number;
}): Promise<ShadowBudget> {
  const [gasPrice, balance] = await Promise.all([
    readGasPrice(params.provider),
    params.provider.getBalance(params.address),
  ]);
  const gasPerRound = ethers.BigNumber.from(Math.ceil(params.gasPerRound));
  const perRound = gasPerRound.mul(gasPrice).mul(3).div(2);
  const target = perRound.mul(params.rounds);
  const topUp = target.gt(balance) ? target.sub(balance) : ethers.constants.Zero;
  return { gasPerRound, gasPrice, perRound, target, topUp, balance, enough: balance.gte(perRound), rounds: params.rounds };
}
