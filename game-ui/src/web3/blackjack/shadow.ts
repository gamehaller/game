import { ethers } from 'ethers';
import {
  openShadowWallet, shadowGasBlackjack, SHADOW_GAS_LIMIT_SETTLE, type ShadowWallet,
} from '@/web3/shadowWallet';
import { createTableSettleHandler, tableSettleTaskKey } from '@/web3/tableRound';
import { getRuntimeChainId, getRuntimeWalletRpc } from '@/web3/runtimeConfig';
import { getGameReader } from '@/web3/reader';
import { BJ_PHASE } from '@/type/blackjack';
import { BLACKJACK_GAME_ABI } from './abi';
import { getBlackjackRouter } from './config';
import { getBlackjackGame } from './contract';

/**
 * 【补充说明】二十一点的游戏钱包：这一局的 delegate，代送要牌 / 停牌，并自动送结算。
 *
 * 用途：V2 没有 daemon。要牌、停牌、结算都是链上交易；全部让主钱包送就要一直跳钱包确认。
 *   把游戏钱包登记成开局时的 `delegate`，整手牌只跳一次钱包视窗（开局）。
 * 使用场景：`composables/useBlackjackGame`。
 * 使用说明：待办队列**只有结算**——要牌、停牌一律由玩家按下才送，前端不替玩家做决定。
 *   手牌结束后要尽快结算：超过区块 hash 的可读范围（约 61 分钟）就判输、不退本金。
 *   合约不依赖它：`delegate = 0` 时主钱包照样可以自己送每一步。
 */

/** 一局要准备多少游戏手续费：结算 + 3 个动作。 */
export function blackjackGasPerRound(): number {
  return shadowGasBlackjack();
}

export { tableSettleTaskKey as blackjackSettleTaskKey };

/** 【补充说明】建立某个账号的结算待办 handler。 */
export function createBlackjackSettleHandler() {
  return createTableSettleHandler({
    router: getBlackjackRouter(),
    iface: new ethers.utils.Interface(BLACKJACK_GAME_ABI),
    gasLimit: SHADOW_GAS_LIMIT_SETTLE,
    settledPhase: BJ_PHASE.Settled,
    // 逾时（4）也要送交易才会写进链上并放掉庄家锁住的钱。
    settleablePhases: [BJ_PHASE.Settleable, BJ_PHASE.Expired],
    encodeSettle: id => ({ method: 'settle', args: [id] }),
    async getPhase(id) {
      // 局不存在（例如换了 router）时回 null，让待办直接收工，不要一直重试。
      try { return Number((await getBlackjackGame().getTable(id)).phase); }
      catch { return null; }
    },
  });
}

let current: { key: string; wallet: ShadowWallet } | undefined;
let opening: Promise<ShadowWallet> | undefined;

/**
 * 【补充说明】取得（必要时建立）这位玩家的游戏钱包。
 * 使用说明：私钥本身与游戏无关（所有 V2 游戏共用），但待办 handler 要绑定二十一点的 router。
 */
export function ensureBlackjackShadowWallet(account: string): Promise<ShadowWallet> {
  const chainId = getRuntimeChainId();
  const key = `blackjack:${chainId}:${account.toLowerCase()}`;
  if (current?.key === key) return Promise.resolve(current.wallet);
  if (opening) return opening;
  opening = openShadowWallet({
    account: ethers.utils.getAddress(account),
    chainId,
    rpcUrl: getRuntimeWalletRpc(),
    reader: getGameReader(),
    iface: new ethers.utils.Interface(BLACKJACK_GAME_ABI),
    handlers: { settle: createBlackjackSettleHandler() },
    requireSignature: true,
  }).then(wallet => {
    current?.wallet.dispose();
    current = { key, wallet };
    return wallet;
  }).finally(() => { opening = undefined; });
  return opening;
}

/** 已开启的游戏钱包；还没签章时为 null。 */
export function getBlackjackShadowWallet(account: string | null): ShadowWallet | null {
  if (!account) return null;
  return current?.key === `blackjack:${getRuntimeChainId()}:${account.toLowerCase()}` ? current.wallet : null;
}

export function disposeBlackjackShadowWallet(): void {
  current?.wallet.dispose();
  current = undefined;
}
