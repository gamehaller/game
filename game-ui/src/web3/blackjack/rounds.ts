import { getRuntimeChainId } from '@/web3/runtimeConfig';
import { getBlackjackRouter } from './config';

/**
 * 【补充说明】本机只记「我开过哪些局号」。
 *
 * 用途：记录列表要有东西可查；真正的结果一律回链上读 `getRound(id)`。
 * 使用场景：`composables/useBlackjackGame`。
 * 使用说明：清掉浏览器资料**不影响游戏**：进行中的局用 `activeRoundOf(account)` 就能找回，
 *   派彩也不依赖本机资料。所以这里不存任何牌或金额，避免和链上出现两份真相。
 */

const LIMIT = 50;

function storageKey(account: string): string {
  return `bj_v2_rounds:${getRuntimeChainId()}:${getBlackjackRouter().toLowerCase()}:${account.toLowerCase()}`;
}

export function loadBlackjackRoundIds(account: string | null): string[] {
  if (!account) return [];
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(account)) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id)).slice(0, LIMIT);
  } catch { return []; }
}

export function rememberBlackjackRoundId(account: string | null, id: string): string[] {
  if (!account) return [];
  const next = [id, ...loadBlackjackRoundIds(account).filter(item => item !== id)].slice(0, LIMIT);
  try { localStorage.setItem(storageKey(account), JSON.stringify(next)); }
  catch { /* 存储不可用时只影响记录列表，不影响对局 */ }
  return next;
}
