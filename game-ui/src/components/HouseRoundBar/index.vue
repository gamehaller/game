<template>
  <!--
    【补充说明】期号、状态与倒数是同一件事，排成一行；header 版本直接当卡片标题用，不再自己占一个盒子。
    使用说明：倒数每秒都在跳，aria-live 只挂在状态那一行，否则读屏会一秒念一次时间。
  -->
  <div v-if="variant === 'header'" class="flex items-center justify-between gap-3">
    <div class="min-w-0">
      <h2 v-if="title" class="m-0 text-4.5 font-900">{{ t(title) }}</h2>
      <span class="mt-1 block truncate text-3 text-#9eafc2" aria-live="polite">
        <span class="tabular-nums">#{{ roundId }}</span> · {{ t(game.statusLabel) }}
      </span>
    </div>
    <div class="shrink-0 text-right">
      <strong class="block text-7 font-900 leading-none tabular-nums" :class="game.state.virtual ? 'text-#9eafc2/60' : 'text-#f7c95d'" role="timer">{{ clockText }}</strong>
      <span v-if="game.state.virtual" class="mt-1 block text-3 text-#9eafc2">{{ windowText }}</span>
    </div>
  </div>
  <!-- felt：压在全屏绒布上的一行（与九点半的局号行同款）：局号与状态是淡金小字，倒数是一颗胶囊；高度固定，换局不推动牌桌。 -->
  <div v-else-if="variant === 'felt'" class="h-6 flex items-center justify-center space-x-2 text-3">
    <span class="tabular-nums text-#e0bd72/70" aria-live="polite">#{{ roundId }} · {{ t(game.statusLabel) }}</span>
    <span
      role="timer"
      class="inline-flex shrink-0 items-center border border-solid rounded-full px-2.5 py-0.5 font-800 tabular-nums"
      :class="game.state.virtual ? 'border-#8da8c7/30 bg-#0a2340/50 text-#9eafc2' : 'border-#c69d4f/45 bg-#0a2340/70 text-#f0dfae'"
      :title="game.state.virtual ? windowText : undefined"
    >
      <span class="i-mdi:timer-outline mr-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{{ clockText }}</span>
    </span>
  </div>
  <div v-else class="flex items-center justify-between rounded-3 bg-black/15 px-3 py-2 text-3.5">
    <div aria-live="polite">
      <strong>#{{ roundId }}</strong>
      <span class="ml-2">{{ t(game.statusLabel) }}</span>
    </div>
    <div class="shrink-0 space-x-2">
      <span v-if="game.state.virtual" class="text-3 text-#9eafc2">{{ windowText }}</span>
      <strong class="tabular-nums" :class="game.state.virtual ? 'text-#9eafc2/60' : 'text-#f7c95d'" role="timer">{{ clockText }}</strong>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { HouseGameController } from '@/composables/useHouseGame';

const props = withDefaults(defineProps<{
  game: HouseGameController;
  /** header：当卡片标题用的大倒数；bar：原本的一行胶囊；felt：全屏绒布上置中的一行。 */
  variant?: 'bar' | 'header' | 'felt';
  /** header 版本左上角的标题，传中文 i18n key。 */
  title?: string;
}>(), { variant: 'bar' });
const { t } = useI18n();

const roundId = computed(() => props.game.state.round?.id || '—');
/**
 * 【补充说明】虚拟局（还没有人下注的占位局）的 betDeadline 会随每个区块往后滑，不能倒数。
 * 使用说明：这时倒数位显示灰色的 --:-- 表示「还没开始计时」，旁边补一行完整下注时长；
 *   第一注把真实局开出来之后 virtual 转 false，这里才会真的开始跳秒。
 */
const clockText = computed(() => {
  if (props.game.state.virtual) return '--:--';
  const seconds = props.game.remaining;
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
});
/** 虚拟局用的说明：第一注开始后这一局能下注多久。 */
const windowText = computed(() => t('可下注{seconds}秒', { seconds: props.game.betWindow }));
</script>
