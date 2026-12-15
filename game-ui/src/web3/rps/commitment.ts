import { ethers } from 'ethers';
import type { RpsChoice } from '@/type';
import { gameCommitment } from '@/web3/commitment';
import { getRpsChainId, getRpsRouterAddress } from './config';
import { getRpsGameReader } from './contract';

/**
 * 【补充说明】剪刀石头布 commit-reveal 承诺计算。
 *
 * 用途：与合约 `computeCommitment(address,uint8,bytes32)` 对齐。
 * 使用场景：开局/加入前在浏览器生成 seed 与 commitment。
 * 使用说明：承诺绑定 chainId、Router、玩家、出拳和 seed。
 */

/**
 * 【补充说明】生成 32 字节随机 seed（hex）。
 * 使用说明：必须在发交易前写入 vault，否则无法 reveal。
 */
export function randomRpsSeed(): string {
  return ethers.utils.hexlify(ethers.utils.randomBytes(32));
}

/**
 * 【补充说明】本地计算 commitment。
 * @param choice 1/2/3
 * @param seed bytes32 hex
 */
export function commitmentOf(choice: RpsChoice, seed: string, player: string): string {
  return gameCommitment(getRpsChainId(), getRpsRouterAddress(), player, choice, seed);
}

/**
 * 【补充说明】本地算 commitment 并与合约 `computeCommitment` 比对一次。
 * 使用场景：开局前；比对不过代表链上 chainId / Router 与本机认知不一致，不可送交易。
 */
export async function checkedRpsCommitment(choice: RpsChoice, seed: string, player: string): Promise<string> {
  const local = commitmentOf(choice, seed, player);
  const onChain: string = await getRpsGameReader().computeCommitment(player, choice, seed);
  if (onChain.toLowerCase() !== local.toLowerCase()) throw new Error('commitment 计算与合约不一致');
  return local;
}
