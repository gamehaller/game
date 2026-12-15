import { ethers } from 'ethers';
import { gameCommitment } from '@/web3/commitment';
import { getRuntimeChainId } from '@/web3/runtimeConfig';
import { getNineThirtyRouterAddress } from './config';
import { getNineThirtyGameReader } from './contract';

/** 九点半唯一有效的 Choice.Play = 1。 */
export const NINE_THIRTY_CHOICE = 1 as const;

export function randomNineThirtySeed(): string {
  return ethers.utils.hexlify(ethers.utils.randomBytes(32));
}

export function nineThirtyCommitment(seed: string, player: string): string {
  return gameCommitment(getRuntimeChainId(), getNineThirtyRouterAddress(), player, NINE_THIRTY_CHOICE, seed);
}

/**
 * 【补充说明】本地算 commitment 并与合约 `computeCommitment` 比对一次。
 * 使用场景：开局前；比对不过代表链上 chainId / Router 与本机认知不一致，不可送交易。
 */
export async function checkedNineThirtyCommitment(seed: string, player: string): Promise<string> {
  const local = nineThirtyCommitment(seed, player);
  const game = await getNineThirtyGameReader();
  const onChain: string = await game.computeCommitment(player, NINE_THIRTY_CHOICE, seed);
  if (onChain.toLowerCase() !== local.toLowerCase()) throw new Error('commitment 计算与合约不一致');
  return local;
}
