import { computed, onBeforeUnmount, ref, watch } from 'vue';

/** 【补充说明】下一期还没开盘时，个人结算条最多停留的毫秒数。使用场景：幸运数字 / 骰宝 / 猜正反开奖台。 */
const ROUND_RESULT_HOLD_MS = 5000;

/** 开奖台上的个人输赢，与 useHouseGame.roundResult 返回值一致。 */
export type HeldRoundResult = { won: boolean; text: string } | null;

/**
 * 【补充说明】控制开奖台个人结算条的停留时间。
 * 使用场景：lotteryDemo、headsOrTails 在 displayedRound 上展示「未中奖 / 你赢了」。
 * 使用说明：下一期已经开盘就立刻收起；下一期还没开时最多挂 5 秒。上期开奖号码不受影响。
 */
export function useHeldRoundResult(
  getResult: () => HeldRoundResult,
  getResultRoundId: () => string | undefined,
  nextRoundStarted: () => boolean,
) {
  /** 当前这条结算是否已经到期或被新一期顶掉。 */
  const expired = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heldRoundId: string | undefined;

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = undefined;
  }

  watch(
    () => [getResultRoundId(), Boolean(getResult()), nextRoundStarted()] as const,
    ([roundId, hasResult, started]) => {
      if (!hasResult || !roundId) {
        clearTimer();
        heldRoundId = undefined;
        expired.value = false;
        return;
      }
      if (started) {
        clearTimer();
        heldRoundId = roundId;
        expired.value = true;
        return;
      }
      if (heldRoundId === roundId) return;
      heldRoundId = roundId;
      expired.value = false;
      clearTimer();
      timer = setTimeout(() => { expired.value = true; }, ROUND_RESULT_HOLD_MS);
    },
    { immediate: true },
  );

  onBeforeUnmount(clearTimer);

  return computed(() => {
    if (expired.value || nextRoundStarted()) return null;
    return getResult();
  });
}
