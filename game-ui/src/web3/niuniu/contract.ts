import { readRakeBps } from '@/web3/houseRake';
import { ethers } from 'ethers';
import type { NiuHand, NiuLimits, NiuRound, NiuTable } from '@/type/niuniu';
import { getGameReader } from '@/web3/reader';
import { getNiuniuRouter } from './config';
import { NIUNIU_GAME_ABI } from './abi';

/**
 * 【补充说明】斗牛 V2 的链上读取。
 *
 * 用途：牌桌状态、押注范围、进行中的局。
 * 使用场景：`composables/useNiuniuGame`、游戏钱包待办。
 * 使用说明：牌一律从 `getTable` 读；`getRound` 的牌要先看 `dealt`，否则会把全是 0
 *   的数组画成 5 张 ♦2。
 */

export function getNiuniuGame(provider?: ethers.providers.Provider): ethers.Contract {
  return new ethers.Contract(getNiuniuRouter(), NIUNIU_GAME_ABI, provider ?? getGameReader());
}

function normalizeHand(raw: ethers.utils.Result): NiuHand {
  return {
    bull: Boolean(raw.bull), points: Number(raw.points), multiplier: Number(raw.multiplier),
    highCard: Number(raw.highCard), bullMask: Number(raw.bullMask),
  };
}

export function normalizeNiuTable(raw: ethers.utils.Result): NiuTable {
  return {
    phase: Number(raw.phase), outcome: Number(raw.outcome), payout: raw.payout.toString(),
    playerCards: Array.from(raw.playerCards as ArrayLike<number>, Number),
    bankerCards: Array.from(raw.bankerCards as ArrayLike<number>, Number),
    player: normalizeHand(raw.player), banker: normalizeHand(raw.banker),
  };
}

export function normalizeNiuRound(raw: ethers.utils.Result): NiuRound {
  return {
    player: String(raw.player), token: String(raw.token),
    amount: raw.amount.toString(), deposit: raw.deposit.toString(), payout: raw.payout.toString(),
    status: Number(raw.status), outcome: Number(raw.outcome), pendingBlock: Number(raw.pendingBlock),
    dealt: Boolean(raw.dealt),
    playerCards: Array.from(raw.playerCards as ArrayLike<number>, Number),
    bankerCards: Array.from(raw.bankerCards as ArrayLike<number>, Number),
  };
}

/**
 * 【补充说明】开局前要读的全部限制（每次开局前重读，5 连发的每一局也要）。
 * 使用说明：`minStake` / `maxStake` 是**基本押注**，实际付的保证金是 5 倍。
 *   `canPlay` 读失败当作可玩：合约仍会把关，不要因为 RPC 抖动把所有人挡住。
 */
export async function fetchNiuniuLimits(token: string, account: string | null): Promise<NiuLimits> {
  const game = getNiuniuGame();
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

/** 从开局交易的 receipt 取出局号（同一笔里可能还有上一局的结算事件）。 */
export function niuniuRoundIdFromReceipt(receipt: ethers.providers.TransactionReceipt, game: ethers.Contract, account: string): string {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== game.address.toLowerCase()) continue;
    try {
      const parsed = game.interface.parseLog(log);
      if (parsed.name === 'RoundCreated' && String(parsed.args.player).toLowerCase() === account.toLowerCase()) {
        return parsed.args.id.toString();
      }
    } catch { /* 顺手结算的事件解不出来就跳过 */ }
  }
  throw new Error('交易成功但找不到对局事件');
}

/** 牌面：`rank = card % 13`（0 = 2、…、8 = 10、9 = J、10 = Q、11 = K、12 = A）。 */
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
/** 花色顺序 ♦ ♣ ♥ ♠，与 `GameCard` 的索引一致，不必再换。 */
const SUIT_LABELS = ['♦', '♣', '♥', '♠'] as const;

/**
 * 【补充说明】把链上的牌号转成 `GameCard` 要的形状。
 * 使用说明：斗牛的 `card % 13` 是 **0 = 2**、12 = A（A 最小），与二十一点（0 = A）不同，
 *   两款的画牌函数不能共用。原型的牌 id 是这里的牌号 + 1。
 */
export function niuniuCardFace(card: number): { label: string; rank: number; suit: number } {
  const index = Number(card);
  const rank = index % 13;
  const suit = Math.floor(index / 13);
  return {
    label: `${SUIT_LABELS[suit] ?? '?'}${RANKS[rank] ?? '?'}`,
    // GameCard 的 rank 是 1 = A、2…10、11 = J、12 = Q、13 = K。
    rank: rank === 12 ? 1 : rank + 2,
    suit,
  };
}

/** 牌型文字：牛牛 / 牛一～牛九 / 无牛。 */
const BULL_NAMES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
export function niuHandName(hand: NiuHand): string {
  if (!hand.bull) return '无牛';
  return hand.points === 0 ? '牛牛' : `牛${BULL_NAMES[hand.points - 1] ?? hand.points}`;
}
