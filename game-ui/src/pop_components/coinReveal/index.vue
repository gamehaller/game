<template>
  <!-- 用途：硬币开奖弹窗外壳；内容：居中飞币舞台 -->
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <!-- 用途：在应用 550px 受控列内播放硬币开奖；内容：光晕、旋转硬币、落点阴影与结果文案 -->
    <div class="coin-reveal" role="status" :aria-label="t('硬币开奖中')">
      <!-- 用途：衬托飞行中的硬币；内容：金色光晕 -->
      <div class="coin-halo" />
      <!-- 用途：承载硬币飞起与落地动画；内容：可旋转的硬币模型 -->
      <div class="coin-flight" :class="{ 'coin-flight-active': !landed, 'coin-flight-settled': landed }">
        <!-- 用途：让硬币在空中翻面；内容：正反两面 -->
        <div class="coin-spin" :class="{ 'coin-spin-active': !landed }">
          <!-- 用途：展示硬币正反结果；内容：正面与反面 -->
          <div class="coin" :class="result === 'heads' ? 'result-heads' : 'result-tails'">
          <!-- 用途：硬币正面；内容：正字与正面说明 -->
          <div class="coin-face coin-front"><span>{{ t('正') }}</span><small>{{ t('正面') }}</small></div>
          <!-- 用途：硬币反面；内容：反字与反面说明 -->
          <div class="coin-face coin-back"><span>{{ t('反') }}</span><small>{{ t('反面') }}</small></div>
          </div>
        </div>
      </div>
      <!-- 用途：提示硬币落地位置；内容：地面投影 -->
      <div class="coin-shadow" />
      <!-- 用途：说明开奖进度；内容：开奖中或落地结果文案 -->
      <div class="coin-copy">
        <!-- 用途：显示当前开奖状态标题；内容：开奖中或正反结果 -->
        <strong>{{ landed ? resultLabel : t('开奖中') }}</strong>
        <!-- 用途：补充开奖进度说明；内容：旋转中或已落地提示 -->
        <span>{{ landed ? t('硬币已落地') : t('硬币正在空中旋转') }}</span>
      </div>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

type CoinSide = 'heads' | 'tails';
const popupProps = defineProps<{
  props: { result: CoinSide };
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();
const { t } = useI18n();
const result = popupProps.props?.result;
const landed = ref(false);
let landTimer: number | undefined;
let closeTimer: number | undefined;
const resultLabel = result === 'heads' ? t('正面') : t('反面');

onMounted(() => {
  landTimer = window.setTimeout(() => { landed.value = true; }, 2700);
  closeTimer = window.setTimeout(() => void closePopup(popupProps, 1, { result }), 3400);
});

onBeforeUnmount(() => {
  if (landTimer) window.clearTimeout(landTimer);
  if (closeTimer) window.clearTimeout(closeTimer);
});
</script>

<style scoped>
/* 【补充说明】开奖层是 position:fixed，必须自行锁在应用 550px 受控列内，不能按 100vw 铺满桌面。 */
.coin-reveal { position: fixed; top: 0; bottom: 0; left: 50%; z-index: 2; display: flex; width: min(100vw, 550px); height: 100vh; transform: translateX(-50%); box-sizing: border-box; flex-direction: column; align-items: center; justify-content: center; overflow: hidden; color: #fff; pointer-events: none; }
.coin-halo { position: absolute; width: 15rem; height: 15rem; border: 1px solid rgb(247 201 93 / 28%); border-radius: 50%; box-shadow: 0 0 0 2rem rgb(247 201 93 / 5%), 0 0 70px rgb(247 201 93 / 18%); animation: halo-breathe 1.1s ease-in-out infinite alternate; }
.coin-flight { position: relative; z-index: 2; transform: translateY(0); }
.coin-flight-active { animation: coin-flight 2.7s cubic-bezier(.22,.8,.25,1) both; }
.coin-flight-settled { animation: coin-land .55s cubic-bezier(.2,.85,.3,1) both; }
.coin-spin { transform-style: preserve-3d; }
.coin-spin-active { animation: coin-spin 2.7s cubic-bezier(.16,.65,.3,1) both; }
.coin { position: relative; width: 9rem; height: 9rem; transform-style: preserve-3d; }
.coin.result-heads { transform: rotateY(0deg); }
.coin.result-tails { transform: rotateY(180deg); }
.coin-face { position: absolute; inset: .28rem; display: flex; flex-direction: column; align-items: center; justify-content: center; border: .55rem solid #f3b735; border-radius: 50%; backface-visibility: hidden; color: #ffe89a; background: radial-gradient(circle at 35% 25%, #ffe89a, #d88b21 50%, #8b4b12 100%); box-shadow: inset 0 0 0 .2rem rgb(255 244 179 / 60%), inset 0 0 1.4rem rgb(125 56 8 / 65%), 0 14px 30px rgb(0 0 0 / 48%); text-shadow: 0 2px 5px rgb(99 43 7 / 65%); }
.coin-face::before { position: absolute; inset: .45rem; border: 1px dashed rgb(255 240 159 / 70%); border-radius: 50%; content: ''; }
.coin-face span { position: relative; font-size: 4rem; font-weight: 900; line-height: 1; }
.coin-face small { position: relative; margin-top: .55rem; font-size: .75rem; font-weight: 900; letter-spacing: .26em; }
.coin-back { transform: rotateY(180deg) translateZ(.32rem); background: radial-gradient(circle at 35% 25%, #ffe89a, #d88b21 50%, #8b4b12 100%); border-color: #f3b735; color: #ffe89a; }
.coin-front { transform: translateZ(.32rem); }
.coin-shadow { position: absolute; top: calc(50% + 5rem); width: 8rem; height: 1rem; border-radius: 50%; background: rgb(0 0 0 / 45%); filter: blur(8px); }
.coin-copy { position: absolute; top: calc(50% + 7rem); z-index: 3; display: grid; gap: .35rem; justify-items: center; text-shadow: 0 2px 10px rgb(0 0 0 / 70%); }
.coin-copy strong { color: #f7c95d; font-size: 1.35rem; }
.coin-copy span { color: rgb(255 255 255 / 65%); font-size: .85rem; }
@keyframes coin-flight { 0% { transform: translateY(4rem) scale(.8); } 20% { transform: translateY(-7rem) scale(1.08); } 58% { transform: translateY(-8rem) scale(1.04); } 82% { transform: translateY(-1.4rem) scale(1); } 100% { transform: translateY(0) scale(1); } }
@keyframes coin-spin { 0% { transform: rotateY(0) rotateZ(-8deg); } 35% { transform: rotateY(720deg) rotateZ(5deg); } 72% { transform: rotateY(1440deg) rotateZ(-3deg); } 100% { transform: rotateY(2160deg) rotateZ(0); } }
@keyframes coin-land { 0% { transform: translateY(-.7rem) scale(1.05); } 65% { transform: translateY(.35rem) scale(.96); } 100% { transform: translateY(0) scale(1); } }
@keyframes halo-breathe { from { opacity: .65; transform: scale(.94); } to { opacity: 1; transform: scale(1.06); } }
@media (prefers-reduced-motion: reduce) { .coin-flight-active, .coin-spin-active, .coin-flight-settled, .coin-halo { animation: none; } }
</style>
