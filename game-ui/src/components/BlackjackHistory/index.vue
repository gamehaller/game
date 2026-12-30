<template>
  <!--
    【补充说明】二十一点注单：由页首记录键经 historySheet 抽屉打开。
    使用说明：只记局号在本机，结果一律回链上读（局可能被别人的开局顺手结算掉）；bare 由抽屉传入，本来就不带外框与标题。
  -->
  <!-- 用途：二十一点注单根节点；内容：记录列表或空态 -->
  <div>
    <!-- 用途：滚动展示二十一点记录；内容：点数、盈亏、交易哈希 -->
    <DScroller v-if="game.state.history.length" :items="game.state.history" :min-item-size="140">
      <template #default="{ item }">
        <!-- 用途：单局行间距；内容：记录卡片 -->
        <div class="pb-2">
          <!-- 用途：一局记录卡片；内容：结果、点数、盈亏、交易哈希 -->
          <div class="border border-#8da8c7/18 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-3.5">
            <!-- 用途：局号与结果；内容：#N、胜负文案 -->
            <div class="flex items-center justify-between">
              <!-- 用途：局号；内容：#N -->
              <strong class="text-white/85">#{{ item.id }}</strong>
              <!-- 用途：结算结果；内容：你赢了 / 黑杰克 / 你输了 等 -->
              <span :class="toneOf(item)">{{ t(OUTCOME_KEYS[item.outcome] || '待结算') }}</span>
            </div>
            <!-- 用途：双方点数；内容：庄家点数、玩家点数 -->
            <div class="mt-2 flex items-center justify-between text-#c5d0dc">
              <!-- 用途：庄家点数；内容：「庄家 N 点」 -->
              <span>{{ t('庄家') }} {{ item.dealerPoints }} {{ t('点') }}</span>
              <!-- 用途：玩家点数；内容：「玩家 N 点」 -->
              <span>{{ t('玩家') }} {{ item.playerPoints }} {{ t('点') }}</span>
            </div>
            <!-- 用途：本局盈亏；内容：「盈亏」与带符号金额 -->
            <div class="mt-2 flex items-center justify-between">
              <!-- 用途：盈亏标签；内容：「盈亏」 -->
              <span class="text-#c5d0dc">{{ t('盈亏') }}</span>
              <!-- 用途：净盈亏数字；内容：带符号金额与代币 -->
              <strong :class="toneOf(item)">{{ netLabel(item) }}</strong>
            </div>
            <!-- 用途：本局开局交易哈希，点击打开浏览器；内容：哈希、复制 -->
            <TxHashDisplay v-if="hashOf(item.id)" :hash="hashOf(item.id)" />
          </div>
        </div>
      </template>
    </DScroller>
    <!-- 用途：没有记录时的空态；内容：图标与提示 -->
    <div v-else class="flex flex-col items-center py-10 text-center">
      <!-- 用途：空态图标；内容：扑克牌图标 -->
      <span class="i-mdi:cards-playing-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
      <!-- 用途：空态说明；内容：暂无记录或请先连接钱包 -->
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ethers } from 'ethers';
import { useI18n } from 'vue-i18n';
import { useTxHashLookup } from '@/composables/useTxHashLookup';
import DScroller from '@/components/DScroller/index.vue';
import TxHashDisplay from '@/components/TxHashDisplay/index.vue';
import type { useBlackjackGame } from '@/composables/useBlackjackGame';
import { formatStake } from '@/web3/houseGame/rules';
import { lookupBlackjackTxHashes } from '@/web3/txLookup';

type HistoryRow = { id: string; outcome: number; amount: string; payout: string; token: string; playerPoints: number; dealerPoints: number };

const props = defineProps<{ game: ReturnType<typeof useBlackjackGame>; bare?: boolean }>();
const { t } = useI18n();
const OUTCOME_KEYS = ['待结算', '你赢了', '黑杰克', '和局', '你输了', '逾时判输'] as const;
/** 当前记录局号，变化时重新回查开局交易。 */
const roundIds = computed(() => props.game.state.history.map(row => row.id));
const hashes = useTxHashLookup(
  () => `${props.game.account || ''}:${roundIds.value.join(',')}`,
  task => lookupBlackjackTxHashes(props.game.account, roundIds.value, task),
  () => props.game.account || '',
);

/** 已回查到的开局哈希；还没查到时回空串。 */
function hashOf(id: string): string {
  return hashes.value[id] || '';
}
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
