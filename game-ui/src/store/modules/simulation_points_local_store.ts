import { defineStore } from 'pinia';

const STORAGE_KEY = 'niuniu:simulation-points';

function loadPoints() {
  if (typeof window === 'undefined') return 1000;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === null) return 1000;
  const value = Number(stored);
  return Number.isFinite(value) && value >= 0 ? value : 1000;
}

function savePoints(points: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(Math.max(0, points)));
  } catch {
    // 存储不可用时保留内存中的积分，不影响体验场。
  }
}

const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_simulation_points_local_store`;

/**
 * 【补充说明】本地体验积分余额仓。
 * 用途：斗牛/九点半/猜正反等共用积分；跨会话持久化。
 * 使用场景：各玩法页读写；禁止新增第三 action。
 * 使用说明：持久化介质为 localStorage（产品要求跨会话保留积分）。
 */
export const useSimulationPointsStore = defineStore(storeId, {
  state: () => ({ points: loadPoints() }),
  actions: {
    set_item(name: 'points', value: number) {
      this[name] = Math.max(0, value);
      savePoints(this[name]);
    },
    update_item(values: { points?: number }) {
      if (values.points !== undefined) this.set_item('points', values.points);
    },
  },
});
