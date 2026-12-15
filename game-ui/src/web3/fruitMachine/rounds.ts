import { getRuntimeChainId } from '@/web3/runtimeConfig';
import { getFruitRouter } from './config';

/**
 * 【补充说明】本机只记「我转过哪些编号」。
 *
 * 用途：记录列表要有东西可查；结果一律回链上读 `getSpin(id)`——转盘常被下一转
 *   （任何人的）顺手结算掉，不能只看结算交易的 receipt。
 * 使用场景：`composables/useFruitMachine`。
 * 使用说明：清掉浏览器资料**不影响游戏**：未结算的转盘可以从 `SpinPlaced` 事件找回，
 *   游戏余额也记在链上。
 */

const LIMIT = 50;

function storageKey(account: string): string {
  return `fruit_v2_spins:${getRuntimeChainId()}:${getFruitRouter().toLowerCase()}:${account.toLowerCase()}`;
}

export function loadFruitSpinIds(account: string | null): string[] {
  if (!account) return [];
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(account)) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id)).slice(0, LIMIT);
  } catch { return []; }
}

export function rememberFruitSpinId(account: string | null, id: string): string[] {
  if (!account) return [];
  const next = [id, ...loadFruitSpinIds(account).filter(item => item !== id)].slice(0, LIMIT);
  try { localStorage.setItem(storageKey(account), JSON.stringify(next)); }
  catch { /* 存储不可用时只影响记录列表，不影响对局 */ }
  return next;
}
