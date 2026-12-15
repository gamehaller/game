import { ethers } from 'ethers';
import {
  openShadowWallet, shadowGasNiuniu, SHADOW_GAS_LIMIT_SETTLE, type ShadowWallet,
} from '@/web3/shadowWallet';
import { createTableSettleHandler, tableSettleTaskKey } from '@/web3/tableRound';
import { getRuntimeChainId, getRuntimeWalletRpc } from '@/web3/runtimeConfig';
import { getGameReader } from '@/web3/reader';
import { NIU_PHASE } from '@/type/niuniu';
import { NIUNIU_GAME_ABI } from './abi';
import { getNiuniuRouter } from './config';
import { getNiuniuGame } from './contract';

/**
 * 【补充说明】斗牛的游戏钱包：出牌后自动送结算。
 *
 * 用途：斗牛每局两笔交易（开局、结算）。结算也让主钱包送的话，5 连发就要跳 10 次钱包。
 * 使用场景：`composables/useNiuniuGame`。
 * 使用说明：游戏钱包能送的只有「任何人都能送」的 `settle`，所以私钥外泄最多损失里面的 gas，
 *   碰不到保证金与派彩。结算有期限：开局区块的 hash 过期就判没收**全部 5 倍保证金**，
 *   即使那手牌是赢的，所以 handler 的预期 revert 一律回 `wait`，不要丢错误。
 */

/** 一局要准备多少游戏手续费：只有一次结算。 */
export function niuniuGasPerRound(): number {
  return shadowGasNiuniu();
}

export { tableSettleTaskKey as niuniuSettleTaskKey };

/** 【补充说明】建立结算待办 handler。 */
export function createNiuniuSettleHandler() {
  return createTableSettleHandler({
    router: getNiuniuRouter(),
    iface: new ethers.utils.Interface(NIUNIU_GAME_ABI),
    gasLimit: SHADOW_GAS_LIMIT_SETTLE,
    settledPhase: NIU_PHASE.Settled,
    // 逾时（3）也要送交易才会写进链上并放掉庄家锁住的钱。
    settleablePhases: [NIU_PHASE.Settleable, NIU_PHASE.Expired],
    encodeSettle: id => ({ method: 'settle', args: [id] }),
    async getPhase(id) {
      try { return Number((await getNiuniuGame().getTable(id)).phase); }
      catch { return null; }
    },
  });
}

let current: { key: string; wallet: ShadowWallet } | undefined;
let opening: Promise<ShadowWallet> | undefined;

/** 取得（必要时建立）这位玩家的游戏钱包；私钥与其他 V2 游戏共用。 */
export function ensureNiuniuShadowWallet(account: string): Promise<ShadowWallet> {
  const chainId = getRuntimeChainId();
  const key = `niuniu:${chainId}:${account.toLowerCase()}`;
  if (current?.key === key) return Promise.resolve(current.wallet);
  if (opening) return opening;
  opening = openShadowWallet({
    account: ethers.utils.getAddress(account),
    chainId,
    rpcUrl: getRuntimeWalletRpc(),
    reader: getGameReader(),
    iface: new ethers.utils.Interface(NIUNIU_GAME_ABI),
    handlers: { settle: createNiuniuSettleHandler() },
    requireSignature: true,
  }).then(wallet => {
    current?.wallet.dispose();
    current = { key, wallet };
    return wallet;
  }).finally(() => { opening = undefined; });
  return opening;
}

/** 已开启的游戏钱包；还没签章时为 null。 */
export function getNiuniuShadowWallet(account: string | null): ShadowWallet | null {
  if (!account) return null;
  return current?.key === `niuniu:${getRuntimeChainId()}:${account.toLowerCase()}` ? current.wallet : null;
}

export function disposeNiuniuShadowWallet(): void {
  current?.wallet.dispose();
  current = undefined;
}
