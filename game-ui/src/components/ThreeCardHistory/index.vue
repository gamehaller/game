<template>
  <!--
    【补充说明】炸金花（积分试玩）最近牌局：由页首记录键经 historySheet 抽屉打开。
    使用说明：记录只存在本机 localStorage，由游戏页读好传进来；bare 由抽屉传入，本来就不带外框与标题。
  -->
  <div>
    <DScroller v-if="history.length" :items="history" :min-item-size="70">
      <template #default="{ item }">
        <div class="flex items-center justify-between border-0 border-t border-solid border-white/7 py-3.5 text-3.25">
          <div>
            <strong>{{ t(item.reason) }}</strong>
            <small class="mt-1.5 block text-2.75 text-#aabcc6">{{ t(item.playerName) }} · {{ t('投入') }} {{ item.invested }}</small>
          </div>
          <strong :class="item.profit > 0 ? 'text-#91ddb1' : 'text-#eeaca3'">{{ item.profit > 0 ? '+' : '' }}{{ item.profit }}</strong>
        </div>
      </template>
    </DScroller>
    <div v-else class="flex flex-col items-center py-10 text-center">
      <span class="i-mdi:cards-playing-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t('暂无记录') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import DScroller from '@/components/DScroller/index.vue';

defineProps<{ history: Array<{ id: string; reason: string; playerName: string; invested: number; profit: number }>; bare?: boolean }>();
const { t } = useI18n();
</script>
