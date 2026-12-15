import { ethers } from 'ethers';
import type { HouseGameKind } from '@/type/houseGame';
import {
  openShadowWallet, shadowGasDraw, type ShadowWallet,
} from '@/web3/shadowWallet';
import { createDrawRoundHandler, type DrawRoundSnapshot } from '@/web3/drawRound';
import { getRuntimeChainId, getRuntimeWalletRpc } from '@/web3/runtimeConfig';
import { getGameReader } from '@/web3/reader';
import { houseGameAbi } from './abi';
import { getHouseRouter } from './config';
import { getHouseGame, normalizeHouseBet } from './contract';

/**
 * 【补充说明】开奖类四款游戏（猜正反、幸运数字、骰宝、牌九）的游戏钱包与推进待办。
 *
 * 用途：V2 没有 daemon，下注之后的 `lock`、`reveal`、`claim` 都要有人送；
 *   没人送就会一直卡着，锁定区块的 hash 一过期就是流局、全部判输。
 * 使用场景：`composables/useHouseGame` 每次轮询把自己押过、还没结束的局 enqueue 进来。
 * 使用说明：四款游戏共用同一把游戏钱包（依主钱包地址与 chainId），玩过别款就不必再签。
 */

/** 一局要准备多少游戏手续费：lock + reveal + claim 的最坏情况。 */
export function houseGasPerRound(bets: number): number {
  return shadowGasDraw(bets);
}

/** 待办的幂等键。 */
export function houseRoundTaskKey(roundId: string): string {
  return `round:${roundId}`;
}

/** 【补充说明】建立某款游戏、某个账号的推进 handler。 */
export function createHouseRoundHandler(kind: HouseGameKind, account: string) {
  const game = () => getHouseGame(kind);
  return createDrawRoundHandler({
    router: getHouseRouter(kind),
    iface: new ethers.utils.Interface(houseGameAbi(kind)),
    async getRound(roundId): Promise<DrawRoundSnapshot> {
      const raw = await game().getRound(roundId);
      return {
        status: Number(raw.status),
        lockBlock: Number(raw.lockBlock),
        betDeadline: Number(raw.betDeadline),
        revealTime: Number(raw.revealTime),
        entropy: String(raw.entropy),
      };
    },
    async getHead() {
      const block = await getGameReader().getBlock('latest');
      return { number: block.number, timestamp: Number(block.timestamp) };
    },
    // 牌九的 reveal 只有一个参数；照猜正反带 seed 送，选择器不对会直接 revert。
    revealArgs: kind === 'paigow' ? (roundId: string) => [roundId] : undefined,
    async getClaimableBetIds(roundId) {
      // 只读最近 50 笔：推进中的局一定在前面，超过这个范围的注早就领完了。
      const raw = await game().getPlayerBets(account, 0, 50);
      return Array.from(raw as ethers.utils.Result[], normalizeHouseBet)
        .filter(bet => bet.roundId === roundId && bet.claimable && !bet.claimed)
        .map(bet => bet.id);
    },
  });
}

let current: { key: string; wallet: ShadowWallet } | undefined;
let opening: Promise<ShadowWallet> | undefined;

/**
 * 【补充说明】取得（必要时建立）这位玩家在这款游戏上的游戏钱包。
 * 使用说明：私钥本身与游戏无关（五款共用），但待办 handler 要绑定当前游戏的 router。
 */
export function ensureHouseShadowWallet(kind: HouseGameKind, account: string): Promise<ShadowWallet> {
  const chainId = getRuntimeChainId();
  const key = `${kind}:${chainId}:${account.toLowerCase()}`;
  if (current?.key === key) return Promise.resolve(current.wallet);
  if (opening) return opening;
  opening = openShadowWallet({
    account: ethers.utils.getAddress(account),
    chainId,
    rpcUrl: getRuntimeWalletRpc(),
    reader: getGameReader(),
    iface: new ethers.utils.Interface(houseGameAbi(kind)),
    handlers: { round: createHouseRoundHandler(kind, account) },
    requireSignature: true,
  }).then(wallet => {
    // 换游戏时丢掉旧的待办，避免拿 A 游戏的局号去打 B 游戏的 router。
    current?.wallet.dispose();
    current = { key, wallet };
    return wallet;
  }).finally(() => { opening = undefined; });
  return opening;
}

/** 已开启的游戏钱包；还没签章时为 null。 */
export function getHouseShadowWallet(kind: HouseGameKind, account: string): ShadowWallet | null {
  const key = `${kind}:${getRuntimeChainId()}:${account.toLowerCase()}`;
  return current?.key === key ? current.wallet : null;
}

export function disposeHouseShadowWallet(): void {
  current?.wallet.dispose();
  current = undefined;
}
