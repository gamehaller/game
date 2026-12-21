import { ethers } from 'ethers';

/**
 * 【补充说明】庄家抽水（SPEC D21）：十款 V2 游戏共用的读取与计算。
 *
 * 规则：只抽净利。抽水 =（派彩 − 玩家投入）× 费率；平手、退款、流局、输都不抽。
 *   费率 `rakeBps(token)` 单位万分之一，默认 0，最高 2000（20%）。
 * 使用说明：
 *   - 合约回传的派彩（getBet().payout、getRoundResult、previewSpin、Payout 事件…）已是净额，**不要**再扣一次。
 *   - 开奖类（猜正反、幸运数字、骰宝、牌九）下注时就扣：把赔率换成 `netMultiplierBps` 后照旧显示。
 *   - 其他款结算时扣：进行中的局用开局时锁定的 `rakeBpsOf(id)`，不要用目前的 `rakeBps(token)`。
 *   - 旧版合约没有这些函数，调用会 revert，一律当作 0。
 */

/** 加进各游戏既有 ABI 的片段（全部从 router 地址调用）。 */
export const HOUSE_RAKE_ABI = [
  'function rakeBps(address token) view returns (uint16)',
  'function rakeBpsOf(uint256 id) view returns (uint16)',
  'function rakeOf(uint256 id) view returns (uint256)',
  'function rakeTotal(address token) view returns (uint256)',
  'event RakeTaken(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event RakeBpsUpdated(address indexed token,uint16 bps)',
  'error InvalidRakeBps()',
];

const BPS = 10_000;

/** 这个代币目前的费率；旧版合约或读取失败当作 0。 */
export async function readRakeBps(game: ethers.Contract, token: string): Promise<number> {
  try { return Number(await game.rakeBps(token)); } catch { return 0; }
}

/** 这局 / 这次转盘开局时锁定的费率；旧版合约或读取失败当作 0。 */
export async function readRakeBpsOf(game: ethers.Contract, id: ethers.BigNumberish): Promise<number> {
  try { return Number(await game.rakeBpsOf(id)); } catch { return 0; }
}

/** 开奖类：扣抽水后的赔率（万分之一，含本金），与合约 HouseRakeLib.netMultiplier 相同（整数除法）。 */
export function netMultiplierBps(multiplierBps: number, rakeBps: number): number {
  if (!rakeBps || multiplierBps <= BPS) return multiplierBps;
  return BPS + Math.floor((multiplierBps - BPS) * (BPS - rakeBps) / BPS);
}

/** 结算类：这笔派彩会被抽多少（派彩毛额不超过玩家投入时不抽）。 */
export function rakeCut(rakeBps: number, playerIn: ethers.BigNumberish, gross: ethers.BigNumberish): ethers.BigNumber {
  const stake = ethers.BigNumber.from(playerIn);
  const payout = ethers.BigNumber.from(gross);
  if (!rakeBps || payout.lte(stake)) return ethers.constants.Zero;
  return payout.sub(stake).mul(rakeBps).div(BPS);
}

/** 结算类：扣完抽水的实拿。 */
export function netPayout(rakeBps: number, playerIn: ethers.BigNumberish, gross: ethers.BigNumberish): ethers.BigNumber {
  return ethers.BigNumber.from(gross).sub(rakeCut(rakeBps, playerIn, gross));
}

/** 费率显示用：500 → "5"，250 → "2.5"。 */
export function rakePercentText(rakeBps: number): string {
  return String(Number((rakeBps / 100).toFixed(2)));
}
