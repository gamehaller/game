<template>
  <!-- 【补充说明】筹码为纯矢量绘制：面额决定底色与字号，边缘色块与内圈沿用常见粘土筹码的识别特征。 -->
  <svg class="game-chip block max-h-full max-w-full" viewBox="0 0 100 100" role="img" :aria-label="t('筹码{value}', { value })">
    <circle cx="50" cy="50" r="48" :fill="palette.base" stroke="rgba(0,0,0,.42)" stroke-width="2" />
    <g :fill="palette.accent">
      <rect v-for="spot in 6" :key="spot" x="43" y="2" width="14" height="15" rx="4" :transform="`rotate(${(spot - 1) * 60} 50 50)`" />
    </g>
    <circle cx="50" cy="50" r="33" fill="rgba(0,0,0,.14)" />
    <circle cx="50" cy="50" r="30" :fill="palette.base" :stroke="palette.accent" stroke-width="2" />
    <text x="50" y="50" text-anchor="middle" dominant-baseline="central" :fill="palette.label" :style="`font: 800 ${labelSize}px Arial, sans-serif`">{{ value }}</text>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

const props = defineProps<{ value: number }>();

const { t } = useI18n();
/** 面额配色沿用常见筹码习惯（白一、红五、蓝十、橙五十、黑百、紫伍百），便于玩家凭颜色读注。 */
const CHIP_PALETTE: Record<number, { base: string; accent: string; label: string }> = {
  1: { base: '#e6ebf1', accent: '#93a5b8', label: '#1b2635' },
  5: { base: '#c3303c', accent: '#f6e4e3', label: '#fff4f3' },
  10: { base: '#2a6cb3', accent: '#dbeaf8', label: '#f2f8ff' },
  25: { base: '#2d8a58', accent: '#dcf2e5', label: '#f1fff6' },
  50: { base: '#d4812a', accent: '#fdeed8', label: '#2b1b06' },
  100: { base: '#1f2733', accent: '#e4c877', label: '#f7e4a8' },
  200: { base: '#6b3fa8', accent: '#e9dcfa', label: '#f8f2ff' },
  500: { base: '#8e2f6d', accent: '#f6dcee', label: '#fff0fa' },
  1000: { base: '#b8902f', accent: '#fdf2cf', label: '#2a1d02' },
  5000: { base: '#5a4636', accent: '#e8d9c4', label: '#fff6e8' },
};
const FALLBACK_PALETTE = { base: '#3a301d', accent: '#e0bd72', label: '#f2d58d' };

const palette = computed(() => CHIP_PALETTE[props.value] ?? FALLBACK_PALETTE);
// 面额位数越多字号越小，避免长数字溢出内圈。
const labelSize = computed(() => String(props.value).length >= 4 ? 18 : String(props.value).length === 3 ? 23 : 28);
</script>
