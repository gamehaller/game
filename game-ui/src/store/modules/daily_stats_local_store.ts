import { defineStore } from 'pinia';
import type { DailyStats } from '@/type';

const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_daily_stats_local_store`;

/** 空战绩快照：切换地址或重置日统计时使用。 */
function emptyStats(address = ''): DailyStats {
  return { address, day: '', rounds: 0, wins: 0, losses: 0, simulationProfit: 0, realProfit: 0 };
}

/**
 * 【补充说明】斗牛今日战绩本地仓。
 * 用途：首页展示局数/胜负/净收益；当前仅体验积分场读取。
 * 使用场景：`views/niuniuHome` 只读；写入须走 `set_item` / `update_item`（由 event 调用）。
 * 使用说明：禁止在 actions 增加第三方法；地址切换等业务副作用放 `src/event/**`。
 */
export const useDailyStatsStore = defineStore(storeId, {
  state: (): DailyStats => emptyStats(),
  getters: {
    /** 胜率百分比；无对局时为 0。 */
    winRate: state => (state.rounds > 0 ? Math.round((state.wins / state.rounds) * 100) : 0),
  },
  actions: {
    set_item<K extends keyof DailyStats>(name: K, data: DailyStats[K]) {
      this.$state[name] = data;
    },
    update_item(values: Partial<DailyStats>) {
      Object.assign(this.$state, values);
    },
  },
});
