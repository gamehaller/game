<template>
  <!--
    【补充说明】九点半对局记录：由页首记录键经 historySheet 抽屉打开，让整个画面都留给牌桌。
    使用说明：行与汇总的算法都留在牌桌页（与本地 vault、代币 decimals 绑在一起），这里只负责显示；
      bare 由抽屉传入，这个元件本来就不带外框与标题。
  -->
  <!-- 用途：九点半对局记录根节点；内容：汇总、记录列表或空态 -->
  <!-- 【补充说明】记录顶部的胜负汇总、色点与净盈亏已拿掉，只留逐局列表。 -->
  <div>
      <template v-if="view.rounds.length">
        <!-- 汇总条：净额只在同一代币内相加，代币符号随净额一起显示，混币时不会算出一个假的总数。 -->
        <!-- 【补充说明】汇总条不再显示。 -->

        <!-- 记录保留全部局数，超过抽屉高度后由 DScroller 内部滚动；行间距用 padding，margin 不计入虚拟列表测高。 -->
        <!-- 用途：滚动展示全部局；内容：对阵、盈亏、时间与交易哈希 -->
        <DScroller :items="view.rounds" :min-item-size="86" max-height="55vh">
          <template #default="{ item }">
            <!-- 用途：单局行间距；内容：对局行 -->
            <div class="pb-1.5">
              <!-- 用途：一局记录；内容：点数对比、盈亏、时间、交易哈希 -->
              <div
                class="overflow-hidden border border-solid border-#c69d4f/14 rounded-2 bg-#07182b/70 px-2.5 py-2 text-3"
                :title="item.title"
              >
                <!-- 用途：局信息行；内容：色条、局号、点数、盈亏、时间 -->
                <div class="flex items-center space-x-1.5">
                  <!-- 用途：胜负色条；内容：左侧细条 -->
                  <span class="h-7 w-0.75 shrink-0 rounded-full" :class="item.barClass" aria-hidden="true" />
                  <!-- 用途：局号；内容：#N -->
                  <strong class="min-w-9 shrink-0 tabular-nums text-#e7dcbe">#{{ item.round }}</strong>
                  <!-- 用途：点数对比；内容：玩家与庄家点数 -->
                  <span class="min-w-0 flex-1 truncate tabular-nums text-#cfdcea">{{ item.matchup }}</span>
                  <!-- 用途：混币时补代币符号；内容：代币名 -->
                  <span v-if="view.tokensMixed" class="shrink-0 text-#8ea3b8">{{ item.tokenLabel }}</span>
                  <!-- 用途：本局盈亏或进行中；内容：金额或状态 -->
                  <span class="shrink-0 font-800 tabular-nums" :class="item.profitClass">{{ item.profit }}</span>
                  <!-- 用途：相对时间；内容：多久以前 -->
                  <span class="min-w-10 shrink-0 text-right text-#8ea3b8">{{ item.when }}</span>
                </div>
                <!-- 用途：本局开局交易哈希，点击打开浏览器；内容：哈希、复制 -->
                <TxHashDisplay v-if="hashOf(item)" :hash="hashOf(item)" />
              </div>
            </div>
          </template>
        </DScroller>
      </template>
      <!-- 用途：没有记录时的空态；内容：图标与「暂无记录」 -->
      <div v-else class="flex flex-col items-center py-10 text-center">
        <!-- 用途：空态图标；内容：扑克牌图标 -->
        <span class="i-mdi:cards-playing-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
        <!-- 用途：空态说明；内容：「暂无记录」 -->
        <div class="mt-3 text-3.5 text-#9fb6c9">{{ t('暂无记录') }}</div>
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
import { lookupNineThirtyTxHashes } from '@/web3/txLookup';

export type NineThirtyHistoryRow = {
  id: string;
  round: string;
  tokenLabel: string;
  matchup: string;
  profit: string;
  profitClass: string;
  barClass?: string;
  when: string;
  txHash: string;
  title: string;
};
export type NineThirtyHistoryView = {
  rounds: NineThirtyHistoryRow[];
  tokensMixed: boolean;
};

const view = defineProps<NineThirtyHistoryView & { bare?: boolean }>();
const { t } = useI18n();
const store = useWeb3WalletStore();
/** 本机没记下开局哈希的局号，用来向链上回查 RoundCreated。 */
const missingIds = computed(() => view.rounds.filter(item => !item.txHash).map(item => item.round));
const hashes = useTxHashLookup(
  () => `${store.walletAddress || ''}:${missingIds.value.join(',')}`,
  task => lookupNineThirtyTxHashes(store.walletAddress, missingIds.value, task),
  () => store.walletAddress || '',
);

/** 优先用本机开局哈希，没有再回查链上。 */
function hashOf(item: NineThirtyHistoryRow): string {
  return item.txHash || hashes.value[item.round] || '';
}
</script>
