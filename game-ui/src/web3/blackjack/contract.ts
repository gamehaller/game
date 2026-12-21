import { readRakeBps } from '@/web3/houseRake';
import { ethers } from 'ethers';
import type { BlackjackLimits, BlackjackRound, BlackjackTable } from '@/type/blackjack';
import { getGameReader } from '@/web3/reader';
import { getBlackjackRouter } from './config';
import { BLACKJACK_GAME_ABI } from './abi';

/**
 * 【补充说明】二十一点 V2 的链上读取。
 *
 * 用途：牌桌状态、押注范围、进行中的局。
 * 使用场景：`composables/useBlackjackGame`、游戏钱包待办。
 * 使用说明：牌一律从 `getTable` 读；不要自己洗牌，也不要信任本机快照。
 */

export function getBlackjackGame(provider?: ethers.providers.Provider): ethers.Contract {
  return new ethers.Contract(getBlackjackRouter(), BLACKJACK_GAME_ABI, provider ?? getGameReader());
}

export function normalizeBlackjackTable(raw: ethers.utils.Result): BlackjackTable {
  return {
    phase: Number(raw.phase), outcome: Number(raw.outcome),
    playerPoints: Number(raw.playerPoints), playerSoft: Boolean(raw.playerSoft), dealerPoints: Number(raw.dealerPoints),
    seen: String(raw.seen),
    playerCards: Array.from(raw.playerCards as ArrayLike<number>, Number),
    dealerCards: Array.from(raw.dealerCards as ArrayLike<number>, Number),
  };
}

export function normalizeBlackjackRound(raw: ethers.utils.Result): BlackjackRound {
  return {
    player: String(raw.player), token: String(raw.token), delegate: String(raw.delegate),
    amount: raw.amount.toString(), houseStake: raw.houseStake.toString(), payout: raw.payout.toString(),
    status: Number(raw.status), pending: Number(raw.pending), outcome: Number(raw.outcome),
    pendingBlock: Number(raw.pendingBlock), deadline: Number(raw.deadline),
    playerCards: Array.from(raw.playerCards as ArrayLike<number>, Number),
    dealerCards: Array.from(raw.dealerCards as ArrayLike<number>, Number),
  };
}

/**
 * 【补充说明】开局前要读的全部限制（每次开局前重读，owner 随时可改）。
 * 使用说明：能开局 = `canPlay && allowed && !paused && maxStake >= minStake && maxStake > 0`。
 *   `canPlay` 读失败当作可玩：合约仍会把关，不要因为 RPC 抖动把所有人挡住。
 */
export async function fetchBlackjackLimits(token: string, account: string | null): Promise<BlackjackLimits> {
  const game = getBlackjackGame();
  const [allowed, paused, minStake, maxStake, available, canPlay, rakeBps] = await Promise.all([
    game.isTokenAllowed(token) as Promise<boolean>,
    game.isPaused() as Promise<boolean>,
    game.minStake(token) as Promise<ethers.BigNumber>,
    game.maxStake(token) as Promise<ethers.BigNumber>,
    game.availableLiquidity(token) as Promise<ethers.BigNumber>,
    account ? (game.canPlay(account) as Promise<boolean>).catch(() => true) : Promise.resolve(true),
    readRakeBps(game, token),
  ]);
  return {
    allowed: Boolean(allowed), paused: Boolean(paused), canPlay: Boolean(canPlay),
    minStake: minStake.toString(), maxStake: maxStake.toString(), available: available.toString(), rakeBps,
  };
}

/** 从开局交易的 receipt 取出局号。 */
export function blackjackRoundIdFromReceipt(receipt: ethers.providers.TransactionReceipt, game: ethers.Contract): string {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== game.address.toLowerCase()) continue;
    try {
      const parsed = game.interface.parseLog(log);
      if (parsed.name === 'RoundCreated') return parsed.args.id.toString();
    } catch { /* 同一笔交易里还有上一局的结算事件，解不出来就跳过 */ }
  }
  throw new Error('交易成功但找不到对局事件');
}

/** 牌面：`rank = card % 13`（0 = A、1～8 = 2～9、9 = 10、10 = J、11 = Q、12 = K）。 */
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
/** 二十一点的花色显示顺序是 ♠ ♥ ♦ ♣；`GameCard` 的花色索引是 ♦ ♣ ♥ ♠，所以要换一次。 */
const SUIT_TO_CARD = [3, 2, 0, 1] as const;
const SUIT_LABELS = ['♠', '♥', '♦', '♣'] as const;

/**
 * 【补充说明】把链上的牌号转成 `GameCard` 要的形状。
 * 使用说明：二十一点的 `card % 13` 是 **0 = A**、12 = K，花色顺序 ♠ ♥ ♦ ♣；
 *   斗牛的编号完全不同（0 = 2、12 = A，♦ ♣ ♥ ♠），两款的画牌函数不能共用。
 */
export function blackjackCardFace(card: number): { label: string; rank: number; suit: number } {
  const index = Number(card);
  const rank = index % 13;
  const suit = Math.floor(index / 13);
  return {
    label: `${SUIT_LABELS[suit] ?? '?'}${RANKS[rank] ?? '?'}`,
    // GameCard 的 rank 是 1 = A … 13 = K。
    rank: rank + 1,
    suit: SUIT_TO_CARD[suit] ?? 0,
  };
}
