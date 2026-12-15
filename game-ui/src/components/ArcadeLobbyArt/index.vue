<template>
  <div class="absolute inset-0 flex flex-col items-center justify-start overflow-hidden bg-[radial-gradient(ellipse_at_top,#284d62_0%,#091c2b_65%)] pt-3" aria-hidden="true">
    <div class="absolute inset-x-3 top-2 h-26 rounded-4 border-2 border-solid border-#e7c16c/45 bg-#071626 [transform:rotate(-8deg)]" />
    <div class="relative flex items-center space-x-2 rounded-3 border-2 border-solid border-#d7ae58 bg-#122b3d px-3 py-4 shadow-[0_8px_20px_#0008] [transform:rotate(-8deg)]">
      <div v-for="symbol in symbols" :key="symbol" class="flex h-12 w-10 items-center justify-center rounded-2 border border-solid border-#b99b54/40 bg-#081522 text-8"><ArcadeSymbol :kind="kind" :symbol="symbol" /></div>
    </div>
    <div class="relative mt-3 flex space-x-2"><span v-for="index in 9" :key="index" class="h-1 w-1 rounded-full bg-#ffd98d shadow-[0_0_6px_#f9bc57]" /></div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ArcadeKind } from '@/type';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';

/** 【补充说明】两款新游戏的大厅插画复用正式盘面图标，避免占用其它游戏的封面。 */
const props = defineProps<{ kind: ArcadeKind }>();
const symbols = computed(() => props.kind === 'fruit' ? ['watermelon', 'seven', 'bell'] : ['eagle', 'lion', 'panda']);
</script>
