<template>
  <!--
    【补充说明】水果机最近对局：由页首记录键经 historySheet 抽屉打开。
    使用说明：bare 由抽屉传入，本来就不带外框与标题。
  -->
  <!-- 用途：水果机记录根节点；内容：最近对局列表或空态 -->
  <div>
    <!-- 用途：滚动展示最近对局；内容：图案、投入、净额、交易哈希 -->
    <DScroller v-if="game.state.history.length" :items="game.state.history" :min-item-size="108">
      <template #default="{ item: row }">
        <!-- 用途：单局记录行；内容：结果摘要与交易哈希 -->
        <div class="border-transparent border-b border-#8da8c7/12 border-solid py-3">
          <!-- 用途：结果摘要；内容：图案、局号、投入、净额与结算状态 -->
          <div class="flex items-center justify-between">
            <!-- 用途：左侧结果；内容：图案、节目名、局号与投入 -->
            <div class="flex items-center space-x-2">
              <!-- 用途：本局图案；内容：停轮符号 -->
              <span class="text-6"><ArcadeSymbol kind="fruit" :symbol="game.state.cells[row.target]?.symbol || 'luck'" /></span>
              <!-- 用途：节目与投入；内容：节目名、局号、投入金额 -->
              <div>
                <!-- 用途：节目或结算文案；内容：停在哪个图案 / 待结算 / 过期判输 -->
                <div class="text-3 font-800 text-#e1d4b6">{{ rowTitle(row) }}</div>
                <!-- 用途：局号与投入；内容：#N、投入金额 -->
                <div class="mt-1 text-2.5 text-#8da6bc">#{{ row.id }} · {{ t('投入') }} {{ formatStake(row.stake, game.tokenDecimals(row.token)) }} {{ game.tokenLabel(row.token) }}</div>
              </div>
            </div>
            <!-- 用途：右侧净额；内容：本局净输赢与结算状态 -->
            <div class="text-right">
              <!-- 用途：本局净额；内容：带符号金额 -->
              <strong class="text-3.5 tabular-nums" :class="rowNet(row).isNegative() ? 'text-#b9c8d8' : 'text-#8fdbb5'">{{ rowNetText(row) }}</strong>
              <!-- 用途：结算状态；内容：「已结算」或「待结算」 -->
              <div class="mt-1 text-2.5 text-#8da6bc">{{ row.settled ? t('已结算') : t('待结算') }}</div>
            </div>
          </div>
          <!-- 用途：本局开转交易哈希，点击打开浏览器；内容：哈希、复制 -->
          <TxHashDisplay v-if="hashOf(row.id)" :hash="hashOf(row.id)" />
        </div>
      </template>
    </DScroller>
    <!-- 用途：没有记录时的空态；内容：图标与提示 -->
    <div v-else class="flex flex-col items-center py-10 text-center">
      <!-- 用途：空态图标；内容：老虎机图标 -->
      <span class="i-noto:slot-machine h-10 w-10 opacity-60" aria-hidden="true" />
      <!-- 用途：空态说明；内容：引导开第一局或请先连接钱包 -->
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(game.account ? '选好图案，开启第一局' : '连接钱包后查看注单') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ethers } from 'ethers';
import { useI18n } from 'vue-i18n';
import { useTxHashLookup } from '@/composables/useTxHashLookup';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';
import DScroller from '@/components/DScroller/index.vue';
import TxHashDisplay from '@/components/TxHashDisplay/index.vue';
import type { useFruitMachine } from '@/composables/useFruitMachine';
import { formatStake } from '@/web3/houseGame/rules';
import { fruitModeLabel } from '@/web3/fruitMachine/contract';
import { lookupFruitTxHashes } from '@/web3/txLookup';

type HistoryRow = { id: string; stake: string; payout: string; token: string; mode: number; target: number; lit: number; settled: boolean; forfeited: boolean; fromBalance: boolean };

const props = defineProps<{ game: ReturnType<typeof useFruitMachine>; bare?: boolean }>();
const { t } = useI18n();
/** 当前记录局号，变化时重新回查开转交易。 */
const spinIds = computed(() => props.game.state.history.map(row => row.id));
const hashes = useTxHashLookup(
  () => `${props.game.account || ''}:${spinIds.value.join(',')}`,
  task => lookupFruitTxHashes(props.game.account, spinIds.value, task),
  () => props.game.account || '',
);

/** 已回查到的开转哈希；还没查到时回空串。 */
function hashOf(id: string): string {
  return hashes.value[id] || '';
}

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
