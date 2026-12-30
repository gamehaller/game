<template>
  <!-- 用途：九点半胜局庆祝弹窗外壳；内容：全幅庆祝舞台 -->
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <!-- 用途：在应用 550px 受控列内展示胜局庆祝；内容：光束、光晕、金额与加倍局关闭按钮。加倍局不自动关闭，长音效还在播。 -->
    <div
      class="win-stage"
      :class="{ 'is-jackpot': isJackpot }"
      role="status"
      :aria-label="ariaLabel"
      @click="isJackpot ? undefined : dismiss(true)"
    >
      <!-- 用途：铺庆祝底光；内容：旋转放射光束 -->
      <div class="win-rays" aria-hidden="true" />
      <!-- 用途：加倍局叠加反向光束；内容：第二层放射光网 -->
      <div v-if="isJackpot" class="win-rays win-rays--counter" aria-hidden="true" />
      <!-- 用途：衬托中奖金额；内容：金色光晕 -->
      <div class="win-halo" aria-hidden="true" />
      <!-- 用途：加倍局开场冲击；内容：扩散金环 -->
      <div v-if="isJackpot" class="win-burst" aria-hidden="true" />
      <!-- 用途：展示胜局文案与金额；内容：牌型徽章、获胜标题、盈利数字和关闭按钮 -->
      <div class="win-copy">
        <!-- 用途：标出九点半加倍；内容：9½ 与链上实际倍数 -->
        <span v-if="isJackpot" class="win-badge">9½<small v-if="showsMultiple" class="win-badge__x">×{{ multipleLabel }}</small></span>
        <!-- 用途：提示本局结果；内容：我方获胜文案 -->
        <span class="win-title">{{ t('我方获胜') }}</span>
        <!-- 用途：展示本局盈利；内容：已格式化金额 -->
        <strong class="win-amount">{{ amount }}</strong>
        <!-- 用途：加倍局由玩家手动收起；内容：关闭按钮 -->
        <button v-if="isJackpot" class="win-close" type="button" @click.stop="dismiss(true)">{{ t('关闭') }}</button>
      </div>
      <!-- 用途：点缀庆祝气氛；内容：固定位置的闪光点 -->
      <span v-for="spark in sparks" :key="spark.id" class="win-spark" :style="spark.style" aria-hidden="true" />
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

const popupProps = defineProps<{
  /**
   * amount 为已格式化的盈利文案（如 “+120 ETH”）；
   * jackpot 由调用方按玩法规则判定（九点半）；multiple 是链上实际到账倍数，仅用于展示。
   */
  props: { amount: string; jackpot?: boolean; multiple?: number };
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();
const { t } = useI18n();
const amount = popupProps.props?.amount ?? '';
const multiple = popupProps.props?.multiple ?? 1;
const isJackpot = popupProps.props?.jackpot === true;
/** 只有链上确实多付时才标倍数；否则徽章只写牌型，不声称拿不到的赔率。 */
const showsMultiple = computed(() => isJackpot && multiple >= 1.5);
const multipleLabel = computed(() => Number.isInteger(multiple) ? String(multiple) : multiple.toFixed(1));
const ariaLabel = computed(() => {
  if (!isJackpot) return `${t('我方获胜')} ${amount}`;
  const bonus = showsMultiple.value ? ` ${t('{value}倍奖励', { value: multipleLabel.value })}` : '';
  return `${t('九点半')}${bonus} ${t('我方获胜')} ${amount}`;
});

/** 闪光点位置与节奏固定，避免每次渲染跳动；加倍局再加一圈。 */
const BASE_SPARKS = [
  { top: '34%', left: '22%', size: '12px', delay: '0ms' },
  { top: '28%', left: '74%', size: '9px', delay: '220ms' },
  { top: '62%', left: '18%', size: '8px', delay: '430ms' },
  { top: '66%', left: '79%', size: '13px', delay: '150ms' },
  { top: '44%', left: '88%', size: '7px', delay: '620ms' },
  { top: '52%', left: '9%', size: '10px', delay: '340ms' },
];
const JACKPOT_SPARKS = [
  { top: '20%', left: '44%', size: '11px', delay: '90ms' },
  { top: '76%', left: '56%', size: '12px', delay: '500ms' },
  { top: '24%', left: '13%', size: '8px', delay: '710ms' },
  { top: '72%', left: '88%', size: '9px', delay: '280ms' },
  { top: '38%', left: '62%', size: '7px', delay: '830ms' },
  { top: '58%', left: '34%', size: '8px', delay: '400ms' },
];
const sparks = computed(() => [...BASE_SPARKS, ...(isJackpot ? JACKPOT_SPARKS : [])].map((spark, index) => ({
  id: index,
  style: { top: spark.top, left: spark.left, width: spark.size, height: spark.size, animationDelay: spark.delay },
})));

let closeTimer: number | undefined;
/** code 1 = 计时自动收起（音效继续播完）；code 2 = 玩家主动关闭（调用方会停掉音效）。 */
function dismiss(manual: boolean) { void closePopup(popupProps, manual ? 2 : 1); }

onMounted(() => {
  // 普通胜局自动收起；加倍局等玩家操作，长音效才有时间播完。
  if (!isJackpot) closeTimer = window.setTimeout(() => dismiss(false), 2600);
});
onBeforeUnmount(() => { if (closeTimer) window.clearTimeout(closeTimer); });
</script>

<style scoped>
/* 【补充说明】庆祝层是 position:fixed，必须自行锁在应用 550px 受控列内，不能按 100vw 铺满桌面。 */
.win-stage { position: fixed; top: 0; bottom: 0; left: 50%; z-index: 2; display: flex; width: min(100vw, 550px); height: 100vh; transform: translateX(-50%); align-items: center; justify-content: center; overflow: hidden; background: radial-gradient(circle at 50% 46%, rgb(16 43 75 / 52%) 0%, rgb(5 12 22 / 78%) 62%, rgb(3 8 15 / 90%) 100%); cursor: pointer; animation: win-stage-fade .22s ease-out both; }
/* 加倍局底色更暗，让金色与光束拉开更大反差。 */
.win-stage.is-jackpot { background: radial-gradient(circle at 50% 46%, rgb(26 58 96 / 58%) 0%, rgb(4 10 19 / 86%) 58%, rgb(2 5 10 / 96%) 100%); cursor: default; }
/* 放射光束缓慢旋转，给金额一个“中奖”的底衬。 */
.win-rays { position: absolute; width: 150vmax; height: 150vmax; background: conic-gradient(from 0deg, rgb(247 201 93 / 13%) 0 3deg, transparent 3deg 18deg); animation: win-rays-spin 14s linear infinite; }
.is-jackpot .win-rays { background: conic-gradient(from 0deg, rgb(247 201 93 / 20%) 0 4deg, transparent 4deg 15deg); animation-duration: 9s; }
/* 第二层反向旋转，交错出闪动的光网，只给加倍局。 */
.win-rays--counter { background: conic-gradient(from 8deg, rgb(255 236 170 / 11%) 0 2deg, transparent 2deg 22deg); animation: win-rays-spin 13s linear infinite reverse; }
.win-halo { position: absolute; width: 20rem; height: 20rem; border-radius: 50%; background: radial-gradient(circle, rgb(247 201 93 / 26%) 0%, rgb(247 201 93 / 8%) 42%, transparent 70%); animation: win-halo-breathe 1.2s ease-in-out infinite alternate; }
.is-jackpot .win-halo { width: 26rem; height: 26rem; background: radial-gradient(circle, rgb(255 229 150 / 34%) 0%, rgb(247 201 93 / 12%) 44%, transparent 72%); animation-duration: .85s; }
/* 金色圆环一次性扩散，给加倍局一个开场冲击。 */
.win-burst { position: absolute; width: 8rem; height: 8rem; border: 3px solid rgb(255 236 170 / 85%); border-radius: 50%; animation: win-burst-expand 1.1s cubic-bezier(.2,.75,.3,1) .1s 2 both; }
.win-copy { position: relative; z-index: 3; display: grid; gap: .4rem; justify-items: center; animation: win-pop .52s cubic-bezier(.2,.9,.25,1.1) both; }
.win-badge__x { margin-left: .4rem; padding-left: .4rem; border-left: 1px solid rgb(255 236 170 / 40%); font-size: .85em; }
.win-badge { padding: .18rem .7rem; border: 1px solid rgb(255 236 170 / 70%); border-radius: 999px; background: linear-gradient(145deg, #7a5c24, #3a2a12); color: #ffeab0; font-size: 1.05rem; font-weight: 900; letter-spacing: .06em; text-shadow: 0 1px 3px rgb(0 0 0 / 70%); box-shadow: 0 0 18px rgb(247 201 93 / 45%); animation: win-badge-pulse .9s ease-in-out infinite alternate; }
.win-title { color: #f8edcf; font-size: .95rem; font-weight: 800; letter-spacing: .3em; text-shadow: 0 2px 10px rgb(0 0 0 / 70%); }
/* 金额用渐变裁切到文字上，再平移渐变形成扫光；drop-shadow 代替 text-shadow（文字本身透明）。 */
.win-amount {
  background: linear-gradient(100deg, #e8bd62 0%, #f6dda0 18%, #fffdf2 30%, #ffffff 36%, #fffdf2 42%, #f6dda0 58%, #e8bd62 100%);
  background-size: 300% 100%;
  background-clip: text;
  -webkit-background-clip: text;
  color: transparent;
  font-size: clamp(2.6rem, 14vw, 4.2rem);
  font-weight: 900;
  line-height: 1.05;
  letter-spacing: .01em;
  filter: drop-shadow(0 3px 10px rgb(0 0 0 / 55%)) drop-shadow(0 0 18px rgb(247 201 93 / 45%));
  animation: win-shine 1.7s linear infinite;
}
.is-jackpot .win-amount { font-size: clamp(3.1rem, 17vw, 5.2rem); filter: drop-shadow(0 4px 12px rgb(0 0 0 / 60%)) drop-shadow(0 0 26px rgb(255 221 130 / 70%)); animation: win-shine 1s linear infinite, win-amount-throb 1.1s ease-in-out infinite alternate; }
.win-close { margin-top: 1.1rem; padding: .62rem 2.4rem; border: 1px solid #fff0c3; border-radius: .5rem; background: linear-gradient(110deg, #f4dfaa, #cfa45c); color: #1b2635; font-size: .95rem; font-weight: 800; cursor: pointer; box-shadow: 0 3px 14px rgb(0 0 0 / 38%); }
.win-spark { position: absolute; z-index: 2; background: radial-gradient(circle, #fffdf2 0%, rgb(247 201 93 / 85%) 38%, transparent 70%); border-radius: 50%; opacity: 0; animation: win-spark-twinkle 1.3s ease-in-out infinite; }
.is-jackpot .win-spark { animation-duration: .95s; }
@keyframes win-stage-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes win-rays-spin { to { transform: rotate(360deg); } }
@keyframes win-halo-breathe { from { opacity: .6; transform: scale(.9); } to { opacity: 1; transform: scale(1.08); } }
@keyframes win-burst-expand { from { opacity: .95; transform: scale(.35); } to { opacity: 0; transform: scale(3.4); } }
@keyframes win-pop { 0% { opacity: 0; transform: scale(.72); } 70% { opacity: 1; transform: scale(1.06); } 100% { opacity: 1; transform: scale(1); } }
@keyframes win-shine { from { background-position: 150% 0; } to { background-position: -150% 0; } }
@keyframes win-amount-throb { from { transform: scale(1); } to { transform: scale(1.045); } }
@keyframes win-badge-pulse { from { transform: scale(.96); box-shadow: 0 0 12px rgb(247 201 93 / 35%); } to { transform: scale(1.04); box-shadow: 0 0 26px rgb(247 201 93 / 60%); } }
@keyframes win-spark-twinkle { 0%, 100% { opacity: 0; transform: scale(.4); } 50% { opacity: 1; transform: scale(1); } }
@media (prefers-reduced-motion: reduce) {
  .win-rays, .win-halo, .win-amount, .win-spark, .win-copy, .win-stage, .win-burst, .win-badge { animation: none; }
  /* 关闭扫光后仍需让金额可读，退回纯金色。 */
  .win-amount { background: none; color: #f6dda0; -webkit-text-fill-color: #f6dda0; }
  .win-burst { display: none; }
}
</style>
