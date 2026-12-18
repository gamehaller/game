<template>
  <!--
    【补充说明】二十一点注单：由页首记录键经 historySheet 抽屉打开。
    使用说明：只记局号在本机，结果一律回链上读（局可能被别人的开局顺手结算掉）；bare 由抽屉传入，本来就不带外框与标题。
  -->
  <div>
    <DScroller v-if="game.state.history.length" :items="game.state.history" :min-item-size="108">
      <template #default="{ item }">
        <div class="pb-2">
          <div class="border border-#8da8c7/18 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-3.5">
            <div class="flex items-center justify-between"><strong class="text-white/85">#{{ item.id }}</strong><span :class="toneOf(item)">{{ t(OUTCOME_KEYS[item.outcome] || '待结算') }}</span></div>
            <div class="mt-2 flex items-center justify-between text-#c5d0dc"><span>{{ t('庄家') }} {{ item.dealerPoints }} {{ t('点') }}</span><span>{{ t('玩家') }} {{ item.playerPoints }} {{ t('点') }}</span></div>
            <div class="mt-2 flex items-center justify-between"><span class="text-#c5d0dc">{{ t('盈亏') }}</span><strong :class="toneOf(item)">{{ netLabel(item) }}</strong></div>
          </div>
        </div>
      </template>
    </DScroller>
    <div v-else class="flex flex-col items-center py-10 text-center">
      <span class="i-mdi:cards-playing-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ethers } from 'ethers';
import { useI18n } from 'vue-i18n';
import DScroller from '@/components/DScroller/index.vue';
import type { useBlackjackGame } from '@/composables/useBlackjackGame';
import { formatStake } from '@/web3/houseGame/rules';

type HistoryRow = { id: string; outcome: number; amount: string; payout: string; token: string; playerPoints: number; dealerPoints: number };

const props = defineProps<{ game: ReturnType<typeof useBlackjackGame>; bare?: boolean }>();
const { t } = useI18n();
const OUTCOME_KEYS = ['待结算', '你赢了', '黑杰克', '和局', '你输了', '逾时判输'] as const;

function netOf(row: HistoryRow) { return ethers.BigNumber.from(row.payout).sub(row.amount); }
function toneOf(row: HistoryRow) {
  const net = netOf(row);
  return net.isNegative() ? 'text-#ef7b7b' : net.isZero() ? 'text-#c5d0dc' : 'text-#70d6a3';
}
function netLabel(row: HistoryRow) {
  const net = netOf(row);
  const text = formatStake(net.abs(), props.game.tokenDecimals(row.token));
  return `${net.isNegative() ? '−' : net.isZero() ? '' : '+'}${text} ${props.game.tokenLabel(row.token)}`;
}
</script>
