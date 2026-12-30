<template>
  <!--
    【补充说明】剪刀石头布的对局记录：由页首记录键经 historySheet 抽屉打开（与其他游戏同一套）。
    使用说明：items 由页面算好（本机 vault 的局号 + 待确认交易），抽屉开着时有新局结算也会跟着刷新；
      bare 由抽屉传入，本来就不带外框与标题。
  -->
  <!-- 用途：剪刀石头布对局记录根节点；内容：局数、虚拟列表或空态 -->
  <div>
    <!-- 用途：显示当前记录条数；内容：「共 N 局」 -->
    <div v-if="items.length" class="mb-2 text-right text-3 text-#8ea3b8">{{ t('共{count}局', { count: items.length }) }}</div>
    <!-- 用途：滚动展示对局；内容：每局标题、输赢与交易哈希 -->
    <DScroller v-if="items.length" :items="items" :min-item-size="108">
      <template #default="{ item }">
        <!-- 用途：单条记录的行间距；内容：对局卡片 -->
        <div class="pb-2">
          <!-- 用途：一局的记录卡片；内容：标题、下注、盈亏、交易哈希 -->
          <div class="border border-#8da8c7/18 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-3.5" :class="{ 'opacity-70': item.pending }">
            <!-- 用途：局名与结果标签；内容：标题、胜负/进行中标签 -->
            <div class="flex items-center justify-between">
              <!-- 用途：对局标题；内容：局号或「确认中的对局」 -->
              <strong class="min-w-0 truncate text-white/85">{{ item.title }}</strong>
              <!-- 用途：结果标签；内容：等待交易 / 胜负 / 进行中 -->
              <span class="niu-rps-record-tag ml-2 shrink-0 rounded-full px-2 py-0.5 text-3 font-700" :class="`niu-rps-record-tag--${item.tone}`">{{ item.tag }}</span>
            </div>
            <!-- 用途：下注与盈亏行；内容：下注金额、盈亏 -->
            <div v-if="item.amountDisplay || item.profitDisplay" class="mt-1 flex items-center justify-between">
              <!-- 用途：下注金额；内容：「下注」+ 金额，没有下注时为空 -->
              <span class="text-#b9c8d8">{{ item.amountDisplay ? `${t('下注')} ${item.amountDisplay}` : '' }}</span>
              <!-- 用途：本局盈亏；内容：带符号的金额 -->
              <strong v-if="item.profitDisplay" :class="item.profitClass">{{ item.profitDisplay }}</strong>
            </div>
            <!-- 用途：本局开局交易哈希，点击打开浏览器；内容：哈希、复制 -->
            <TxHashDisplay v-if="hashOf(item)" :hash="hashOf(item)" />
          </div>
        </div>
      </template>
    </DScroller>
    <!-- 用途：没有记录时的空态；内容：图标与提示文案 -->
    <div v-else class="flex flex-col items-center py-10 text-center">
      <!-- 用途：空态图标；内容：手势图标 -->
      <span class="i-mdi:hand-back-left-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
      <!-- 用途：空态说明；内容：暂无记录或请先连接钱包 -->
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(hasAccount ? '暂无记录' : '连接钱包后查看注单') }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useWeb3WalletStore } from '@/store';
import { useTxHashLookup } from '@/composables/useTxHashLookup';
import DScroller from '@/components/DScroller/index.vue';
import TxHashDisplay from '@/components/TxHashDisplay/index.vue';
import { lookupRpsTxHashes } from '@/web3/txLookup';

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

const props = defineProps<{ items: RpsHistoryItem[]; hasAccount: boolean; bare?: boolean }>();
const { t } = useI18n();
const store = useWeb3WalletStore();
/** 本机没记下哈希的已上链局号，用来向链上回查 RoundCreated。 */
const missingIds = computed(() => props.items.filter(item => !item.pending && !item.txHash).map(item => item.id));
const hashes = useTxHashLookup(
  () => `${store.walletAddress || ''}:${missingIds.value.join(',')}`,
  task => lookupRpsTxHashes(store.walletAddress, missingIds.value, task),
  () => store.walletAddress || '',
);

/** 优先用本机记下的开局哈希，没有再回查链上。 */
function hashOf(item: RpsHistoryItem): string {
  return item.txHash || hashes.value[item.id] || '';
}
</script>
