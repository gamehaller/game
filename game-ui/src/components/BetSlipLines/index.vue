<template>
  <!--
    【补充说明】下注单里一组玩法下方的注：实线是已上链（同选项已合并），虚线是待提交（可删）。数字注带球图。
    使用说明：幸运数字与骰宝的下注单共用；没有任何注时整块不渲染。
  -->
  <div v-if="placed.length" class="placed-bet-list">
    <div v-for="bet in placed" :key="bet.id" class="placed-bet-row" :class="{ 'space-x-2': bet.image }">
      <img v-if="bet.image" class="placed-bet-ball shrink-0" :src="bet.image" :alt="gameLabel(bet.label)" />
      <span class="placed-bet-info"><span class="placed-bet-label">{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></span>
    </div>
  </div>
  <div v-if="pending.length" class="placed-bet-list">
    <div v-for="bet in pending" :key="bet.id" class="placed-bet-row pending-bet-row" :class="{ 'space-x-2': bet.image }">
      <img v-if="bet.image" class="placed-bet-ball shrink-0" :src="bet.image" :alt="gameLabel(bet.label)" />
      <span class="placed-bet-info"><span class="placed-bet-label">{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></span>
      <button class="placed-bet-remove" type="button" :disabled="busy" :aria-label="t('取消')" @click="emit('remove', bet)">×</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useGameLabel } from '@/composables/useGameLabel';

export type SlipOption = { value: string; label: string | number; odds: number };
export type SlipLine = SlipOption & { id: string; category: string; amount: string; image?: string };

defineProps<{ placed: SlipLine[]; pending: SlipLine[]; unit: string; busy?: boolean }>();
const emit = defineEmits<{ remove: [SlipLine] }>();
const { t, gameLabel } = useGameLabel();
</script>

<style scoped>
.placed-bet-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .35rem; margin-top: .55rem; }
.placed-bet-row { display: flex; align-items: center; justify-content: space-between; gap: .35rem; min-height: 1.8rem; border: 1px solid rgb(247 201 93 / 18%); border-radius: .5rem; background: linear-gradient(90deg, rgb(247 201 93 / 10%), rgb(17 26 38 / 80%)); padding: .25rem .35rem .25rem .45rem; color: rgb(255 255 255 / 78%); font-size: .7rem; }
.placed-bet-row strong { color: #f7c95d; white-space: nowrap; font-size: .7rem; }
.pending-bet-row { border-style: dashed; border-color: rgb(247 201 93 / 45%); }
.placed-bet-remove { display: grid; width: 1.2rem; height: 1.2rem; flex: 0 0 auto; place-items: center; border: 0; border-radius: 50%; background: rgb(255 255 255 / 10%); color: rgb(255 255 255 / 62%); font-size: .95rem; line-height: 1; }
.placed-bet-ball { width: 1.65rem; height: 1.65rem; object-fit: contain; }
.placed-bet-info { display: flex; min-width: 0; flex: 1 1 auto; align-items: center; justify-content: space-between; gap: .35rem; }
.placed-bet-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
