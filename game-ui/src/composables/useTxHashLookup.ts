import { onScopeDispose, ref, watch, type WatchSource } from 'vue';
import type { TxLookupTask } from '@/web3/txLookup';

/**
 * 【补充说明】记录列表的交易哈希表。
 *
 * 用途：列表 id 变化时向链上回查哈希，供 `TxHashDisplay` 展示。
 * 使用场景：各游戏 History 组件。
 * 使用说明：把 `task` 原样交给回查函数：找到一部分就先显示，列表换了或记录关掉就中止。
 *   过期请求的部分结果与最后结果都不会覆盖新的列表；`load` 失败时清空。
 *   `owner` 是这些哈希属于谁（账号，必要时加上玩法）：换人就在画面更新前清空；同一个人只是多一局时留着，不会闪。
 *   没给 `owner` 时，列表一变就清空。
 */
export function useTxHashLookup(source: WatchSource<string>, load: (task: TxLookupTask) => Promise<Record<string, string>>, owner?: () => string) {
  /** 当前列表的 id → 交易哈希；查不到的 id 不出现。 */
  const hashes = ref<Record<string, string>>({});
  /** 当前这一轮；中止后它晚到的结果都不收。 */
  let current: AbortController | undefined;
  let shownFor = owner?.();
  watch(source, async () => {
    current?.abort();
    const next = owner?.();
    if (next === undefined || next !== shownFor) hashes.value = {};
    shownFor = next;
    const { signal } = current = new AbortController();
    const show = (found: Record<string, string>) => {
      if (!signal.aborted) hashes.value = found;
    };
    try {
      show(await load({ signal, onFound: show }));
    } catch {
      show({});
    }
  }, { immediate: true });
  onScopeDispose(() => current?.abort());
  return hashes;
}
