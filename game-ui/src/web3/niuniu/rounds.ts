import { getRuntimeChainId } from '@/web3/runtimeConfig';
import { getNiuniuRouter } from './config';

/**
 * 【补充说明】本机只记「我开过哪些局号」。
 *
 * 用途：记录列表要有东西可查；真正的结果一律回链上读 `getRound(id)`——记录里的局
 *   可能在背后被别人、或被下一次 `createRound` 顺手结算掉。
 * 使用场景：`composables/useNiuniuGame`。
 * 使用说明：清掉浏览器资料**不影响游戏**：进行中的局用 `activeRoundOf(account)` 找回，
 *   派彩也不依赖本机资料。
 */

const LIMIT = 50;

function storageKey(account: string): string {
  return `nn_v2_rounds:${getRuntimeChainId()}:${getNiuniuRouter().toLowerCase()}:${account.toLowerCase()}`;
}

export function loadNiuniuRoundIds(account: string | null): string[] {
  if (!account) return [];
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(account)) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id)).slice(0, LIMIT);
  } catch { return []; }
}

export function rememberNiuniuRoundId(account: string | null, id: string): string[] {
  if (!account) return [];
  const next = [id, ...loadNiuniuRoundIds(account).filter(item => item !== id)].slice(0, LIMIT);
  try { localStorage.setItem(storageKey(account), JSON.stringify(next)); }
  catch { /* 存储不可用时只影响记录列表，不影响对局 */ }
  return next;
}
