<template>
  <!--
    【补充说明】斗牛注单：由页首记录键经 historySheet 抽屉打开。
    使用说明：只记局号在本机，结果一律回链上读（局可能被别人的开局顺手结算掉）；bare 由抽屉传入，本来就不带外框与标题。
    记录展示基本押注和闲庄牌型，不展示 5 倍保证金。
  -->
  <!-- 用途：斗牛注单根节点；内容：记录列表或空态 -->
  <div>
    <!-- 用途：滚动展示斗牛记录；内容：局号、下注金额、闲庄牌型、盈亏、交易哈希 -->
    <DScroller v-if="game.state.history.length" :items="game.state.history" :min-item-size="132">
      <template #default="{ item }">
        <!-- 用途：单局行间距；内容：记录卡片 -->
        <div class="pb-2">
          <!-- 用途：一局记录卡片；内容：结果、下注金额、闲庄牌型、盈亏、交易哈希 -->
          <div class="border border-#8da8c7/18 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-3.5">
            <!-- 用途：局号与结果；内容：#N、胜负文案 -->
            <div class="flex items-center justify-between">
              <!-- 用途：局号；内容：#N -->
              <strong class="text-white/85">#{{ item.id }}</strong>
              <!-- 用途：结算结果；内容：你赢了 / 你输了 / 待结算 -->
              <span class="text-#b9c8d8">{{ t(OUTCOME_KEYS[item.outcome] || '待结算') }}</span>
            </div>
            <!-- 用途：自己的下注金额与净盈亏；内容：基本押注、带符号盈亏 -->
            <div class="mt-1 flex items-center justify-between">
              <!-- 用途：本局自己下的基本押注；内容：「下注金额」+ 金额，不含 5 倍保证金 -->
              <span class="text-#b9c8d8">{{ t('下注金额') }} {{ formatStake(item.amount, game.tokenDecimals(item.token)) }}</span>
              <!-- 用途：本局净盈亏；内容：带符号金额 -->
              <strong :class="toneOf(item)">{{ historyLabel(item) }}</strong>
            </div>
            <!-- 用途：闲庄牌型对比；牌还没出来时不画这一行 -->
            <div v-if="item.playerHand && item.bankerHand" class="mt-1 text-#b9c8d8">{{ handMatchup(item) }}</div>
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
import type { useNiuniuGame } from '@/composables/useNiuniuGame';
import { formatStake } from '@/web3/houseGame/rules';
import { lookupNiuniuTxHashes } from '@/web3/txLookup';

type HistoryRow = { id: string; outcome: number; amount: string; deposit: string; payout: string; token: string; settled: boolean; playerHand: string; bankerHand: string };

const props = defineProps<{ game: ReturnType<typeof useNiuniuGame>; bare?: boolean }>();
const { t } = useI18n();
const OUTCOME_KEYS = ['待结算', '你赢了', '你输了', '逾时没收'] as const;
/** 当前记录局号，变化时重新回查开局交易。 */
const roundIds = computed(() => props.game.state.history.map(row => row.id));
const hashes = useTxHashLookup(
  () => `${props.game.account || ''}:${roundIds.value.join(',')}`,
  task => lookupNiuniuTxHashes(props.game.account, roundIds.value, task),
  () => props.game.account || '',
);

/** 已回查到的开局哈希；还没查到时回空串。 */
function hashOf(id: string): string {
  return hashes.value[id] || '';
}
/** 【补充说明】闲家牌型对庄家牌型；记录行在牌已写出时调用。 */
function handMatchup(row: HistoryRow) {
  return `${t('闲')} ${t(row.playerHand)} VS ${t('庄家')} ${t(row.bankerHand)}`;
}
function historyNet(row: HistoryRow) {
  return row.settled ? ethers.BigNumber.from(row.payout).sub(row.deposit) : ethers.constants.Zero;
}
function toneOf(row: HistoryRow) {
  const net = historyNet(row);
  return net.isNegative() ? 'text-#ef7b7b' : net.isZero() ? 'text-#b9c8d8' : 'text-#70d6a3';
}
function historyLabel(row: HistoryRow) {
  if (!row.settled) return t('待结算');
  const value = historyNet(row);
  const text = formatStake(value.abs(), props.game.tokenDecimals(row.token));
  return `${value.isNegative() ? '−' : value.isZero() ? '' : '+'}${text} ${props.game.tokenLabel(row.token)}`;
}
</script>
