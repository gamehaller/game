<template>
  <!--
    【补充说明】九点半对局记录：由页首记录键经 historySheet 抽屉打开，让整个画面都留给牌桌。
    使用说明：行与汇总的算法都留在牌桌页（与本地 vault、代币 decimals 绑在一起），这里只负责显示；
      bare 由抽屉传入，这个元件本来就不带外框与标题。
  -->
  <div>
      <template v-if="view.rounds.length">
        <!-- 汇总条：净额只在同一代币内相加，代币符号随净额一起显示，混币时不会算出一个假的总数。 -->
        <div class="flex items-center justify-between border border-solid border-#c69d4f/28 rounded-3 bg-#0a2039 px-3 py-2.5">
          <div class="min-w-0">
            <div class="text-3.5 font-800 tabular-nums text-#f0dfae">{{ t('{win}胜{lose}负', view.summary) }} · {{ t('共{count}局', { count: view.rounds.length }) }}</div>
            <div class="mt-1.5 flex items-center space-x-1" aria-hidden="true">
              <span v-for="item in view.rounds.slice(0, 10)" :key="`dot-${item.round}`" class="h-1.5 w-1.5 rounded-full" :class="item.dotClass" />
            </div>
          </div>
          <div class="shrink-0 pl-2 text-right">
            <div class="text-3 text-#9fb6c9">{{ t('净盈亏') }}</div>
            <div class="text-4.5 font-900 tabular-nums" :class="view.summary.netClass">{{ view.summary.net }}</div>
          </div>
        </div>

        <!-- 记录保留全部局数，超过抽屉高度后由 DScroller 内部滚动；行间距用 padding，margin 不计入虚拟列表测高。 -->
        <DScroller class="mt-2" :items="view.rounds" :min-item-size="42" max-height="55vh">
          <template #default="{ item }">
            <div class="pb-1.5">
              <div
                class="flex items-center space-x-1.5 overflow-hidden border border-solid border-#c69d4f/14 rounded-2 bg-#07182b/70 py-2 pr-2.5 text-3"
                :title="item.title"
              >
                <span class="h-7 w-0.75 shrink-0 rounded-full" :class="item.barClass" aria-hidden="true" />
                <strong class="min-w-9 shrink-0 tabular-nums text-#e7dcbe">#{{ item.round }}</strong>
                <span class="min-w-0 flex-1 truncate tabular-nums text-#cfdcea">{{ item.matchup }}</span>
                <span v-if="view.tokensMixed" class="shrink-0 text-#8ea3b8">{{ item.tokenLabel }}</span>
                <span class="shrink-0 font-800 tabular-nums" :class="item.profitClass">{{ item.profit }}</span>
                <span class="min-w-10 shrink-0 text-right text-#8ea3b8">{{ item.when }}</span>
                <a
                  v-if="item.txUrl"
                  class="h-3.5 w-3.5 shrink-0 text-#c69d4f"
                  :href="item.txUrl"
                  :aria-label="t('查看交易')"
                  target="_blank"
                  rel="noopener noreferrer"
                ><span class="i-mdi:open-in-new block h-3.5 w-3.5" aria-hidden="true" /></a>
                <span v-else class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </div>
            </div>
          </template>
        </DScroller>
      </template>
      <div v-else class="flex flex-col items-center py-10 text-center">
        <span class="i-mdi:cards-playing-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
        <div class="mt-3 text-3.5 text-#9fb6c9">{{ t('暂无记录') }}</div>
      </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import DScroller from '@/components/DScroller/index.vue';

export type NineThirtyHistoryRow = {
  id: string;
  round: string;
  tokenLabel: string;
  matchup: string;
  profit: string;
  profitClass: string;
  barClass?: string;
  dotClass?: string;
  when: string;
  txUrl: string;
  title: string;
};
export type NineThirtyHistoryView = {
  rounds: NineThirtyHistoryRow[];
  summary: { win: number; lose: number; net: string; netClass: string };
  tokensMixed: boolean;
};

const view = defineProps<NineThirtyHistoryView & { bare?: boolean }>();
const { t } = useI18n();
</script>
