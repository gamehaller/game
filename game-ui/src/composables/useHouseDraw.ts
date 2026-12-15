import { onBeforeUnmount, ref, watch } from 'vue';
import type { HouseRound } from '@/type/houseGame';

/**
 * 【补充说明】先滚动、后展示链上结果，兼容开奖和下一期开期在同一次轮询内发生。
 * @param isForfeited V2 的流局（锁定区块 hash 过期、全部判输）；要立刻停掉滚动动画，
 *   因为流局没有号码可以展示。V1 的「作废退款」在 V2 不会出现。
 */
export function useHouseDraw(
  getLatest: () => HouseRound | null,
  isAwaiting: () => boolean,
  isForfeited: () => boolean,
  getKind: () => string,
) {
  const displayedRound = ref<HouseRound | null>(null);
  const drawing = ref(false);
  const revealing = ref(false);
  const rollingNumber = ref(0);
  const rollingDice = ref([1, 2, 3]);
  let lastResultId: string | undefined;
  let startedAt = 0;
  let rollTimer: ReturnType<typeof setInterval> | undefined;
  let revealTimer: ReturnType<typeof setTimeout> | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  function clearTimers() {
    clearInterval(rollTimer);
    clearTimeout(revealTimer);
    clearTimeout(settleTimer);
  }

  function start() {
    if (drawing.value) return;
    clearTimers();
    drawing.value = true;
    revealing.value = false;
    startedAt = Date.now();
    rollTimer = setInterval(() => {
      rollingNumber.value = (rollingNumber.value + 1) % 10;
      rollingDice.value = rollingDice.value.map(die => die % 6 + 1);
    }, 90);
  }

  watch(getKind, () => {
    clearTimers();
    displayedRound.value = null;
    lastResultId = undefined;
    drawing.value = false;
    revealing.value = false;
  }, { flush: 'sync' });

  watch(() => getLatest()?.id, id => {
    const round = getLatest();
    if (!id || !round || id === lastResultId) return;
    // 首次载入只展示已有结果，避免把历史开奖当作新开奖播放。
    if (!lastResultId && !drawing.value) {
      lastResultId = id;
      displayedRound.value = round;
      return;
    }
    lastResultId = id;
    start();
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => {
      clearInterval(rollTimer);
      displayedRound.value = round;
      drawing.value = false;
      revealing.value = true;
      settleTimer = setTimeout(() => { revealing.value = false; }, 650);
    }, Math.max(0, 1600 - (Date.now() - startedAt)));
  }, { immediate: true });

  watch(isAwaiting, awaiting => { if (awaiting) start(); }, { immediate: true });
  watch(isForfeited, forfeited => {
    if (!forfeited) return;
    clearTimers();
    drawing.value = false;
    revealing.value = false;
  });
  onBeforeUnmount(clearTimers);
  return { displayedRound, drawing, revealing, rollingNumber, rollingDice };
}
