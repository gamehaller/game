import { ethers } from 'ethers';
import { i18n } from '@/plugin/i18n';

/** Domain-bound commitment used by both player-created games (abi.encode, not packed). */
export function gameCommitment(chainId: number, router: string, player: string, choice: number, seed: string): string {
  return ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
    ['uint256', 'address', 'address', 'uint8', 'bytes32'],
    [chainId, router, player, choice, seed],
  ));
}

/**
 * 【补充说明】V2 `createRound` 的 deadline 参数。
 * 使用说明：V2 只验证这个值、不使用它（对手永远是庄家，没有等待加入）。
 *   合约要求 `block.timestamp < deadline <= block.timestamp + maxJoinWindow`。
 */
export function createRoundDeadline(blockTimestamp: number, maxWindow: number): number {
  const window = Math.min(3600, Math.max(1, Math.floor(maxWindow)));
  return Math.floor(blockTimestamp) + window;
}

export function joinDeadline(blockTimestamp: number, waitSeconds: number, maxWindow: number, wall = Math.floor(Date.now() / 1000)): number {
  if (!Number.isSafeInteger(waitSeconds) || waitSeconds <= 0 || waitSeconds > maxWindow) {
    throw new Error(i18n.global.t('等待时间须在1至{max}秒内', { max: maxWindow }));
  }
  const deadline = Math.min(Math.max(wall, blockTimestamp) + waitSeconds, blockTimestamp + maxWindow);
  if (deadline <= blockTimestamp) throw new Error('链上时间异常，请稍后重试');
  return deadline;
}
