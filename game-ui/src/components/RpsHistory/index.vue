<template>
  <!--
    【补充说明】剪刀石头布的对局记录：由页首记录键经 historySheet 抽屉打开（与其他游戏同一套）。
    使用说明：items 由页面算好（本机 vault 的局号 + 待确认交易），抽屉开着时有新局结算也会跟着刷新；
      bare 由抽屉传入，本来就不带外框与标题。
  -->
  <div>
    <div v-if="items.length" class="mb-2 text-right text-3 text-#8ea3b8">{{ t('共{count}局', { count: items.length }) }}</div>
    <DScroller v-if="items.length" :items="items" :min-item-size="76">
      <template #default="{ item }">
        <div class="pb-2">
          <div class="border border-#8da8c7/18 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-3.5" :class="{ 'opacity-70': item.pending }">
            <div class="flex items-center justify-between">
              <strong class="min-w-0 truncate text-white/85">{{ item.title }}</strong>
              <span class="niu-rps-record-tag ml-2 shrink-0 rounded-full px-2 py-0.5 text-3 font-700" :class="`niu-rps-record-tag--${item.tone}`">{{ item.tag }}</span>
            </div>
            <div v-if="item.amountDisplay || item.profitDisplay" class="mt-1 flex items-center justify-between">
              <span class="text-#b9c8d8">{{ item.amountDisplay ? `${t('下注')} ${item.amountDisplay}` : '' }}</span>
              <strong v-if="item.profitDisplay" :class="item.profitClass">{{ item.profitDisplay }}</strong>
            </div>
            <TxHashDisplay v-if="item.txHash" :hash="item.txHash" />
          </div>
        </div>
      </template>
    </DScroller>
    <div v-else class="flex flex-col items-center py-10 text-center">
      <span class="i-mdi:hand-back-left-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(hasAccount ? '暂无记录' : '连接钱包后查看注单') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import DScroller from '@/components/DScroller/index.vue';
import TxHashDisplay from '@/components/TxHashDisplay/index.vue';

export type RpsHistoryItem = {
  id: string;
  title: string;
  tag: string;
  tone: string;
  amountDisplay: string;
  profitDisplay: string;
  profitClass: string;
  txHash: string;
  pending: boolean;
};

defineProps<{ items: RpsHistoryItem[]; hasAccount: boolean; bare?: boolean }>();
const { t } = useI18n();
</script>
