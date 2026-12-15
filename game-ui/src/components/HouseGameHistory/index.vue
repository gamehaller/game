<template>
  <section class="niu-game-section mt-4 p-4">
    <div class="flex items-center justify-between"><h2 class="m-0 text-4.5 font-900">{{ t('我的注单') }}</h2><button v-if="game.claimable.length" class="rounded-full border border-#f7c95d/40 bg-#49391d px-3 py-2 text-3 text-#f7c95d disabled:cursor-not-allowed disabled:opacity-45" type="button" :disabled="game.state.busy" @click="game.claim()">{{ t('全部领取') }} ({{ game.claimable.length }})</button></div>
    <p v-if="!game.state.bets.length" class="mb-0 text-3.5 text-#9eafc2">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</p>
    <!-- 【补充说明】注单不再限条数：滚到底部自动续取下一页，行间距用 padding，margin 不计入虚拟列表测高。 -->
    <DScroller
      v-else
      class="mt-3"
      :items="game.state.bets"
      :min-item-size="96"
      :loading="game.state.loadingMore"
      :is-end="isEnd"
      @load-more="game.more()"
    >
      <template #default="{ item: bet }">
        <div class="pb-3">
          <div class="rounded-3 border border-white/10 bg-#07182b p-3 text-3.5">
            <div class="flex items-center justify-between gap-2"><strong>#{{ bet.roundId }} · {{ gameLabel(game.label(bet)) }}</strong><span class="text-#c5d0dc">{{ formatStake(bet.amount, game.tokenDecimals(bet.token)) }} {{ game.tokenLabel(bet.token) }}</span></div>
            <div class="mt-2 flex items-center justify-between gap-2">
              <span :class="bet.outcome === 1 ? 'text-#70d6a3' : bet.outcome === 2 ? 'text-#ef7b7b' : 'text-#c5d0dc'">{{ t(betLabel(bet)) }}<template v-if="bet.outcome === 1"> · {{ formatStake(bet.payout, game.tokenDecimals(bet.token)) }} {{ game.tokenLabel(bet.token) }}</template></span>
              <button v-if="bet.claimable" class="rounded-full border border-#c69d4f/45 bg-#49391d px-3 py-1.5 text-#f7c95d" type="button" :disabled="game.state.busy" @click="game.claim([bet.id])">{{ t('领取') }} {{ formatStake(bet.claimAmount, game.tokenDecimals(bet.token)) }}</button>
              <span v-else-if="bet.claimed" class="text-3 text-#9eafc2">{{ t('已领取') }}</span>
            </div>
          </div>
        </div>
      </template>
      <template #footer>
        <div v-if="game.state.loadingMore" class="py-2 text-center text-3 text-#9eafc2">{{ t('加载中') }}</div>
        <div v-else-if="isEnd && game.state.limit > 20" class="py-2 text-center text-3 text-#9eafc2">{{ t('没有更多了') }}</div>
      </template>
    </DScroller>
    <button v-for="row in game.state.withdrawals" :key="row.token" class="niu-button mt-3 w-full" type="button" :disabled="game.state.busy" @click="game.withdraw(row.token)">{{ t('提领暂存款') }} {{ formatStake(row.amount, row.decimals) }} {{ row.symbol }}</button>
  </section>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useGameLabel } from '@/composables/useGameLabel';
import type { HouseGameController } from '@/composables/useHouseGame';
import { formatStake } from '@/web3/houseGame/rules';
import DScroller from '@/components/DScroller/index.vue';
import type { HouseBet } from '@/type/houseGame';
import { isForfeitRound } from '@/web3/drawRound';
const props = defineProps<{ game: HouseGameController }>();
const { t, gameLabel } = useGameLabel();

/**
 * 【补充说明】注单结果文案。
 * 使用说明：流局时合约把注判成 Lost，但画面要标成「流局」而不是「未中奖」，
 *   否则玩家会以为自己押错了。V2 不会出现 Refunded(3)。
 */
function betLabel(bet: HouseBet): string {
  if (bet.outcome === 0) return '待开奖';
  const round = props.game.state.recent.find(item => item.id === bet.roundId);
  if (round && isForfeitRound(round)) return '流局本局全部判输';
  return bet.outcome === 1 ? '中奖' : '未中奖';
}
/** 链上注单总数与已取回条数相等即到底，滚动不再续取下一页。 */
const isEnd = computed(() => props.game.state.bets.length >= Number(props.game.state.betTotal));
</script>
