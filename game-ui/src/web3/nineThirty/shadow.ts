import { ethers } from 'ethers';
import { openShadowWallet, shadowGasBattle, SHADOW_GAS_LIMIT_BATTLE, type ShadowWallet } from '@/web3/shadowWallet';
import { createBattleRoundHandler } from '@/web3/battleRound';
import { getRuntimeChainId, getRuntimeWalletRpc } from '@/web3/runtimeConfig';
import { NINE_THIRTY_GAME_ABI } from './abi';
import { NINE_THIRTY_CHOICE } from './commitment';
import { getNineThirtyRouterAddress } from './config';
import { createNineThirtyReader, findNineThirtyCreateBlock, getNineThirtyGameReader } from './contract';
import { getNineThirtyVaultRound, markNineThirtyRoundBroken, setNineThirtyRoundCreateBlock } from './vault';

/**
 * 【补充说明】九点半的游戏钱包与「自动开牌」待办。
 *
 * 用途：V2 没有服务器替玩家开牌，开局后要有人送 `reveal`，否则逾时判输、保证金归庄家、不退款。
 * 使用场景：`views/nineThirty` 连上钱包后开启，每次轮询把还在 Ready 的局 enqueue 进来。
 * 使用说明：决策树与剪刀石头布相同，共用 `web3/battleRound`。
 */

const nineThirtyInterface = new ethers.utils.Interface(NINE_THIRTY_GAME_ABI);

/** 开牌 / 逾时结算的 gas limit 固定 350,000。 */
export const NINE_THIRTY_TASK_GAS_LIMIT = SHADOW_GAS_LIMIT_BATTLE;

/** 一局要准备多少游戏手续费：只要一笔 reveal（或 settleExpired）。 */
export const nineThirtyGasPerRound = shadowGasBattle;

/** 待办的幂等键。 */
export function nineThirtyRoundTaskKey(roundId: string): string {
  return `round:${roundId}`;
}

/** 【补充说明】建立某个账号的开牌待办 handler。 */
export function createNineThirtyRoundHandler(account: string) {
  return createBattleRoundHandler({
    router: getNineThirtyRouterAddress(),
    iface: nineThirtyInterface,
    gasLimit: NINE_THIRTY_TASK_GAS_LIMIT,
    getBlockNumber: async () => (await createNineThirtyReader()).getBlockNumber(),
    async getRoundStatus(roundId) {
      return Number((await (await getNineThirtyGameReader()).getRoundStatus(roundId)).status);
    },
    async resolveCreateBlock(roundId) {
      const local = getNineThirtyVaultRound(account, roundId);
      if (local?.createBlock != null) return local.createBlock;
      const found = await findNineThirtyCreateBlock(roundId);
      if (found != null && local) setNineThirtyRoundCreateBlock(account, roundId, found);
      return found;
    },
    // 九点半只有 Choice.Play = 1，vault 不存 choice。
    getLocalRound: (roundId) => {
      const local = getNineThirtyVaultRound(account, roundId);
      return local ? { choice: NINE_THIRTY_CHOICE, seed: local.seed, broken: local.broken } : null;
    },
    markBroken: roundId => markNineThirtyRoundBroken(account, roundId),
  });
}

let current: { account: string; chainId: number; wallet: ShadowWallet } | undefined;
let opening: Promise<ShadowWallet> | undefined;

/**
 * 【补充说明】取得（必要时建立）这位玩家的游戏钱包。
 * 使用说明：五款游戏共用同一把（依主钱包地址与 chainId），所以玩过别的游戏就不必再签。
 */
export function ensureNineThirtyShadowWallet(account: string): Promise<ShadowWallet> {
  const chainId = getRuntimeChainId();
  if (current && current.account === account.toLowerCase() && current.chainId === chainId) {
    return Promise.resolve(current.wallet);
  }
  if (opening) return opening;
  opening = (async () => {
    const wallet = await openShadowWallet({
      account: ethers.utils.getAddress(account),
      chainId,
      rpcUrl: getRuntimeWalletRpc(),
      reader: await createNineThirtyReader(),
      iface: nineThirtyInterface,
      handlers: { round: createNineThirtyRoundHandler(account) },
      requireSignature: true,
    });
    current = { account: account.toLowerCase(), chainId, wallet };
    return wallet;
  })().finally(() => { opening = undefined; });
  return opening;
}

/** 已开启的游戏钱包；还没签章时为 null。 */
export function getNineThirtyShadowWallet(): ShadowWallet | null {
  return current?.wallet ?? null;
}

export function disposeNineThirtyShadowWallet(): void {
  current?.wallet.dispose();
  current = undefined;
}
