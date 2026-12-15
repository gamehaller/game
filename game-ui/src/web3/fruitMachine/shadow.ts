import { ethers } from 'ethers';
import {
  openShadowWallet, shadowGasFruitSpin, SHADOW_GAS_LIMIT_SETTLE_SPIN, type ShadowWallet,
} from '@/web3/shadowWallet';
import { createTableSettleHandler, tableSettleTaskKey } from '@/web3/tableRound';
import { getRuntimeChainId, getRuntimeWalletRpc } from '@/web3/runtimeConfig';
import { getGameReader } from '@/web3/reader';
import { FM_PHASE } from '@/type/fruitMachine';
import { FRUIT_GAME_ABI } from './abi';
import { getFruitRouter } from './config';
import { getFruitGame } from './contract';

/**
 * 【补充说明】经典水果机的游戏钱包：代转（`spinFor`）与自动结算（`settleSpins`）。
 *
 * 用途：充值到游戏余额并授权这把钱包之后，转盘就不必每次跳钱包确认；结算也由它送。
 * 使用场景：`composables/useFruitMachine`。
 * 使用说明：结算一律用 `settleSpins([id])`，不要用 `settle(id)`——下一转（任何人的）
 *   常会顺手结算它，`settle` 会 revert `NothingToSettle`，`settleSpins` 会略过。
 *   私钥外泄时最多损失整笔游戏余额（可以一直转、或转了故意不结算让 hash 过期），
 *   派彩只会记回玩家，所以页面要建议「只充值打算玩的金额」。
 */

/** 用游戏余额转一次要准备多少游戏手续费：`spinFor` + `settleSpins`。 */
export function fruitGasPerSpin(): number {
  return shadowGasFruitSpin();
}

export { tableSettleTaskKey as fruitSettleTaskKey };

/** 【补充说明】建立结算待办 handler。 */
export function createFruitSettleHandler() {
  return createTableSettleHandler({
    router: getFruitRouter(),
    iface: new ethers.utils.Interface(FRUIT_GAME_ABI),
    gasLimit: SHADOW_GAS_LIMIT_SETTLE_SPIN,
    settledPhase: FM_PHASE.Settled,
    // 已过期（3）也要送交易才会写进链上并放掉庄家锁住的钱。
    settleablePhases: [FM_PHASE.Settleable, FM_PHASE.Expired],
    encodeSettle: id => ({ method: 'settleSpins', args: [[id]] }),
    async getPhase(id) {
      try { return Number((await getFruitGame().previewSpin(id)).phase); }
      catch { return null; }
    },
  });
}

let current: { key: string; wallet: ShadowWallet } | undefined;
let opening: Promise<ShadowWallet> | undefined;

/** 取得（必要时建立）这位玩家的游戏钱包；私钥与其他 V2 游戏共用。 */
export function ensureFruitShadowWallet(account: string): Promise<ShadowWallet> {
  const chainId = getRuntimeChainId();
  const key = `fruit:${chainId}:${account.toLowerCase()}`;
  if (current?.key === key) return Promise.resolve(current.wallet);
  if (opening) return opening;
  opening = openShadowWallet({
    account: ethers.utils.getAddress(account),
    chainId,
    rpcUrl: getRuntimeWalletRpc(),
    reader: getGameReader(),
    iface: new ethers.utils.Interface(FRUIT_GAME_ABI),
    handlers: { settle: createFruitSettleHandler() },
    requireSignature: true,
  }).then(wallet => {
    current?.wallet.dispose();
    current = { key, wallet };
    return wallet;
  }).finally(() => { opening = undefined; });
  return opening;
}

/** 已开启的游戏钱包；还没签章时为 null。 */
export function getFruitShadowWallet(account: string | null): ShadowWallet | null {
  if (!account) return null;
  return current?.key === `fruit:${getRuntimeChainId()}:${account.toLowerCase()}` ? current.wallet : null;
}

export function disposeFruitShadowWallet(): void {
  current?.wallet.dispose();
  current = undefined;
}
