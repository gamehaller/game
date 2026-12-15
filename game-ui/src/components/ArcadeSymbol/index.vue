<template>
  <span v-if="symbol === 'luck'" class="flex flex-col items-center justify-center font-900 leading-none text-#ffe09a" aria-hidden="true"><span class="i-mdi:clover h-[.65em] w-[.65em]" /><span class="mt-1 text-[.4em] tracking-wide">LUCK</span></span>
  <span v-else-if="symbol === 'star'" class="relative block h-[1em] w-[1em]" aria-hidden="true"><span class="i-noto:glowing-star absolute left-0 top-0 h-[.7em] w-[.7em]" /><span class="i-noto:glowing-star absolute bottom-0 right-0 h-[.7em] w-[.7em]" /></span>
  <span v-else-if="item?.icon" class="block h-[1em] w-[1em] shrink-0" :class="item.icon" aria-hidden="true" />
  <span v-else class="flex h-[1em] w-[1em] shrink-0 items-center justify-center" aria-hidden="true"><span class="font-900 italic leading-none tracking-tighter" :class="symbol === 'bar' ? 'rounded border border-solid border-current px-[.08em] py-[.05em] text-[.42em] text-#ffdc85' : 'text-[.8em] text-#ff6f6f'">{{ item?.text }}</span></span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ArcadeKind } from '@/type';
import { ARCADE_GAMES } from '@/utils/arcadeGames';

/** 【补充说明】跑灯、下注、大厅共用矢量图标，缩放不模糊；无外部图片请求。 */
const props = defineProps<{ kind: ArcadeKind; symbol: string }>();
const item = computed(() => ARCADE_GAMES[props.kind].symbols.find(symbol => symbol.id === props.symbol));
</script>
