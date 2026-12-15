import { ethers } from 'ethers';
import { openShadowWallet, shadowGasBattle, SHADOW_GAS_LIMIT_BATTLE, type ShadowWallet } from '@/web3/shadowWallet';
import { createBattleRoundHandler } from '@/web3/battleRound';
import { getRuntimeWalletRpc } from '@/web3/runtimeConfig';
import { RPS_GAME_ABI } from './abi';
import { getRpsChainId, getRpsRouterAddress } from './config';
import { createRpsReader, findRpsCreateBlock, getRpsGameReader } from './contract';
import { getRpsVaultRound, markRpsRoundBroken, setRpsRoundCreateBlock } from './vault';

/**
 * 【补充说明】剪刀石头布的游戏钱包与「自动开牌」待办。
 *
 * 用途：V2 没有服务器替玩家开牌，开局后要有人送 `reveal`，否则逾时判输、押注归庄家、不退款。
 * 使用场景：`views/rockPaperScissors` 连上钱包后开启，每次轮询把还在 Ready 的局 enqueue 进来。
 * 使用说明：handler 里所有「预期中」的 revert 都回 `wait`，丢错误会让这个待办退避最多 60 秒而错过期限。
 */

const rpsInterface = new ethers.utils.Interface(RPS_GAME_ABI);

/** 开牌 / 逾时结算的 gas limit 固定 350,000（实测 16.6～25.7 万）。 */
export const RPS_TASK_GAS_LIMIT = SHADOW_GAS_LIMIT_BATTLE;

/** 一局要准备多少游戏手续费：只要一笔 reveal（或 settleExpired）。 */
export const rpsGasPerRound = shadowGasBattle;

/** 待办的幂等键。 */
export function rpsRoundTaskKey(roundId: string): string {
  return `round:${roundId}`;
}

/**
 * 【补充说明】建立某个账号的开牌待办 handler。
 * 使用说明：决策树与九点半相同，共用 `web3/battleRound`。
 */
export function createRpsRoundHandler(account: string) {
  return createBattleRoundHandler({
    router: getRpsRouterAddress(),
    iface: rpsInterface,
    gasLimit: RPS_TASK_GAS_LIMIT,
    getBlockNumber: () => createRpsReader().getBlockNumber(),
    async getRoundStatus(roundId) {
      return Number((await getRpsGameReader(createRpsReader()).getRoundStatus(roundId)).status);
    },
    async resolveCreateBlock(roundId) {
      const local = getRpsVaultRound(account, roundId);
      if (local?.createBlock != null) return local.createBlock;
      const found = await findRpsCreateBlock(roundId);
      if (found != null && local) setRpsRoundCreateBlock(account, roundId, found);
      return found;
    },
    getLocalRound: roundId => getRpsVaultRound(account, roundId),
    markBroken: roundId => markRpsRoundBroken(account, roundId),
  });
}

let current: { account: string; chainId: number; wallet: ShadowWallet } | undefined;
let opening: Promise<ShadowWallet> | undefined;

/**
 * 【补充说明】取得（必要时建立）这位玩家的游戏钱包。
 * 使用说明：第一次会请玩家在主钱包签一次固定讯息；拒签时丢出 `SignatureRefusedError`。
 */
export function ensureRpsShadowWallet(account: string): Promise<ShadowWallet> {
  const chainId = getRpsChainId();
  if (current && current.account === account.toLowerCase() && current.chainId === chainId) {
    return Promise.resolve(current.wallet);
  }
  if (opening) return opening;
  opening = openShadowWallet({
    account: ethers.utils.getAddress(account),
    chainId,
    rpcUrl: getRuntimeWalletRpc(),
    reader: createRpsReader(),
    iface: rpsInterface,
    handlers: { round: createRpsRoundHandler(account) },
    requireSignature: true,
  }).then(wallet => {
    current = { account: account.toLowerCase(), chainId, wallet };
    return wallet;
  }).finally(() => { opening = undefined; });
  return opening;
}

/** 已开启的游戏钱包；还没签章时为 null。 */
export function getRpsShadowWallet(): ShadowWallet | null {
  return current?.wallet ?? null;
}

export function disposeRpsShadowWallet(): void {
  current?.wallet.dispose();
  current = undefined;
}
