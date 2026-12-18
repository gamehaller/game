<template>
  <!--
    【补充说明】水果机最近对局：由页首记录键经 historySheet 抽屉打开。
    使用说明：bare 由抽屉传入，本来就不带外框与标题。
  -->
  <div>
    <DScroller v-if="game.state.history.length" :items="game.state.history" :min-item-size="68">
      <template #default="{ item: row }">
        <div class="flex items-center justify-between border-0 border-b border-#8da8c7/12 border-solid py-3">
          <div class="flex items-center space-x-2">
            <span class="text-6"><ArcadeSymbol kind="fruit" :symbol="game.state.cells[row.target]?.symbol || 'luck'" /></span>
            <div>
              <div class="text-3 font-800 text-#e1d4b6">{{ rowTitle(row) }}</div>
              <div class="mt-1 text-2.5 text-#8da6bc">#{{ row.id }} · {{ t('投入') }} {{ formatStake(row.stake, game.tokenDecimals(row.token)) }} {{ game.tokenLabel(row.token) }}</div>
            </div>
          </div>
          <div class="text-right">
            <strong class="text-3.5 tabular-nums" :class="rowNet(row).isNegative() ? 'text-#b9c8d8' : 'text-#8fdbb5'">{{ rowNetText(row) }}</strong>
            <div class="mt-1 text-2.5 text-#8da6bc">{{ row.settled ? t('已结算') : t('待结算') }}</div>
          </div>
        </div>
      </template>
    </DScroller>
    <div v-else class="flex flex-col items-center py-10 text-center">
      <span class="i-noto:slot-machine h-10 w-10 opacity-60" aria-hidden="true" />
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(game.account ? '选好图案，开启第一局' : '连接钱包后查看注单') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ethers } from 'ethers';
import { useI18n } from 'vue-i18n';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';
import DScroller from '@/components/DScroller/index.vue';
import type { useFruitMachine } from '@/composables/useFruitMachine';
import { formatStake } from '@/web3/houseGame/rules';
import { fruitModeLabel } from '@/web3/fruitMachine/contract';

type HistoryRow = { id: string; stake: string; payout: string; token: string; mode: number; target: number; lit: number; settled: boolean; forfeited: boolean; fromBalance: boolean };

const props = defineProps<{ game: ReturnType<typeof useFruitMachine>; bare?: boolean }>();
const { t } = useI18n();

/** 节目名称；一般盘显示停在哪个图案（与盘面中央的标题同一套规则）。 */
function modeTitle(mode: number, target: number): string {
  const label = fruitModeLabel(mode);
  if (label) return t(label);
  const cell = props.game.state.cells[target];
  const symbol = props.game.definition.symbols.find(item => item.id === cell?.symbol);
  return `${t(symbol?.label || '幸运奖励')}${cell?.small ? ` · ${t('小图标')}` : ''}`;
}
function rowTitle(row: HistoryRow) {
  if (row.forfeited) return t('过期判输');
  if (!row.settled) return t('待结算');
  return modeTitle(row.mode, row.target);
}
function rowNet(row: HistoryRow) { return ethers.BigNumber.from(row.payout).sub(row.stake); }
function rowNetText(row: HistoryRow) {
  const value = rowNet(row);
  return `${value.isNegative() ? '−' : '+'}${formatStake(value.abs(), props.game.tokenDecimals(row.token))}`;
}
</script>
