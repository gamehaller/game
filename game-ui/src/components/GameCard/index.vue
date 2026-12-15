<template>
  <!-- 扑克牌背：留白卡纸边 + 深色底版 + 菱形网纹，牌背上不印游戏名。 -->
  <svg v-if="back && backDesign === 'poker'" class="game-card block max-h-full max-w-full overflow-visible" viewBox="0 0 100 146" role="img" :aria-label="t('牌背')">
    <defs>
      <!-- 同页会同时渲染多张牌背，pattern id 必须逐实例唯一，否则 SVG 引用会串到第一张。 -->
      <pattern :id="latticeId" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="10" height="10" fill="#15314f" />
        <path d="M5 0v10M0 5h10" stroke="#27537f" stroke-width="1.1" />
        <circle cx="5" cy="5" r="1.3" fill="#c69d4f" opacity=".55" />
      </pattern>
    </defs>
    <rect x="1" y="1" width="98" height="144" rx="8" fill="#f2ecdd" stroke="#cfd3cb" stroke-width="2" />
    <rect x="7.5" y="7.5" width="85" height="131" rx="5" :fill="`url(#${latticeId})`" />
    <rect x="7.5" y="7.5" width="85" height="131" rx="5" fill="none" stroke="#c69d4f" stroke-width="1.2" />
    <g fill="none" stroke="#d8ad61" stroke-width="1.3" opacity=".92">
      <rect x="38" y="61" width="24" height="24" transform="rotate(45 50 73)" />
      <rect x="42.5" y="65.5" width="15" height="15" transform="rotate(45 50 73)" />
    </g>
  </svg>
  <!-- 暗牌分支：只显示牌背，发牌阶段附加发牌动画。 -->
  <svg v-else-if="back" class="game-card block max-h-full max-w-full overflow-visible" viewBox="0 0 100 146" role="img" :aria-label="t('牌背')">
    <rect x="1" y="1" width="98" height="144" rx="8" fill="#1c3047" stroke="#f7c95d" stroke-width="2" />
    <rect x="8" y="8" width="84" height="130" rx="5" fill="none" stroke="#5d7690" stroke-width="1.5" stroke-dasharray="3 3" />
    <path d="M10 118L90 28M10 138L90 48M10 98L80 18" fill="none" stroke="#3a526b" stroke-width="7" opacity=".65" />
    <text v-if="backLabel" x="50" y="79" fill="#f7c95d" text-anchor="middle" style="font: 800 30px Arial, sans-serif">{{ backLabel }}</text>
  </svg>
  <!-- 明牌分支：根据牌面数据显示数字、花色与颜色。 -->
  <svg v-else class="game-card block max-h-full max-w-full overflow-visible" viewBox="0 0 100 146" role="img" :aria-label="card?.label">
    <rect x="1" y="1" width="98" height="144" rx="8" fill="#f7f8f7" stroke="#d9e0e2" stroke-width="2" />
    <path d="M5 5H95L5 105Z" fill="#eef0f0" opacity=".85" />
    <path d="M5 141L95 51V141Z" fill="#ffffff" opacity=".55" />
    <text x="9" y="29" :fill="suitColor" style="font: 900 29px Arial, sans-serif">{{ rankLabel }}</text>
    <text x="50" y="78" :fill="suitColor" text-anchor="middle" dominant-baseline="middle" style="font: 58px Arial, sans-serif">{{ suitSymbol }}</text>
    <text x="91" y="137" :fill="suitColor" text-anchor="end" style="font: 900 29px Arial, sans-serif">{{ rankLabel }}</text>
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';

const props = withDefaults(defineProps<{
  card?: { label: string; rank: number; suit: number };
  back?: boolean;
  backLabel?: string;
  /** 牌背样式：'stripes' 沿用斜纹加游戏名，'poker' 为常见扑克牌的菱形网纹牌背。 */
  backDesign?: 'stripes' | 'poker';
}>(), { backDesign: 'stripes' });

const { t } = useI18n();
const latticeId = useId();
const suitSymbols = ['♦', '♣', '♥', '♠', '★', '☆'];
const backLabel = computed(() => props.backLabel ?? t('斗牛'));
// 牌桌组件会从牌背切换到牌面，字段必须跟随 prop 更新，不能只在 setup 时读取一次。
const rankLabel = computed(() => props.card ? ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K', 14: t('小王'), 15: t('大王') }[props.card.rank] ?? String(props.card.rank)) : '');
const suitSymbol = computed(() => props.card ? suitSymbols[props.card.suit] : '');
const suitColor = computed(() => props.card && (props.card.suit === 0 || props.card.suit === 2 || props.card.suit >= 4) ? '#c51f3a' : '#0d1117');
</script>
