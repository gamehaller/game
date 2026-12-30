<template>
  <!--
    【补充说明】开奖类游戏的注单。bare：放进 historySheet 抽屉用，不带外框与标题（抽屉已有标题），
      「全部领取」与开奖验证照样留着；不传 bare 时维持原本的整块面板。
      【补充说明】牌九记录不再展示开奖验证，抽屉里只留注单与领取。
  -->
  <!-- 用途：开奖类注单根节点；内容：领取入口、注单列表、暂存款与开奖验证 -->
  <!-- 【补充说明】开奖验证已从牌九记录拿掉，这里不再渲染。 -->
  <component :is="bare ? 'div' : 'section'" :class="bare ? '' : 'niu-game-section mt-4 p-4'">
    <!-- 用途：标题与全部领取；内容：「我的注单」、待领按钮 -->
    <div class="flex items-center justify-between" :class="{ hidden: bare && !game.claimable.length }">
      <!-- 用途：面板标题；内容：「我的注单」，抽屉里不显示 -->
      <h2 v-if="!bare" class="m-0 text-4.5 font-900">{{ t('我的注单') }}</h2>
      <!-- 用途：一次领取全部可领奖金；内容：「全部领取」与数量 -->
      <button v-if="game.claimable.length" class="rounded-full border border-#f7c95d/40 bg-#49391d px-3 py-2 text-3 text-#f7c95d disabled:cursor-not-allowed disabled:opacity-45" type="button" :disabled="game.state.busy" @click="game.claim()">{{ t('全部领取') }} ({{ game.claimable.length }})</button>
    </div>
    <!-- 用途：抽屉空态；内容：图标与提示 -->
    <div v-if="!game.state.bets.length && bare" class="flex flex-col items-center py-10 text-center">
      <!-- 用途：空态图标；内容：收据图标 -->
      <span class="i-mdi:receipt-text-outline h-10 w-10 text-#c69d4f/60" aria-hidden="true" />
      <!-- 用途：空态说明；内容：暂无记录或请先连接钱包 -->
      <div class="mt-3 text-3.5 text-#9fb6c9">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</div>
    </div>
    <!-- 用途：非抽屉空态；内容：暂无记录或请先连接钱包 -->
    <div v-else-if="!game.state.bets.length" class="mb-0 text-3.5 text-#9eafc2">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</div>
    <!-- 【补充说明】注单不再限条数：滚到底部自动续取下一页，行间距用 padding，margin 不计入虚拟列表测高。 -->
    <!-- 用途：滚动展示注单；内容：局号、金额、结果、交易哈希 -->
    <DScroller
      v-else
      :class="bare && game.claimable.length ? 'mt-3' : bare ? '' : 'mt-3'"
      :items="game.state.bets"
      :min-item-size="128"
      :loading="game.state.loadingMore"
      :is-end="isEnd"
      @load-more="game.more()"
    >
      <template #default="{ item: bet }">
        <!-- 用途：单条注单行间距；内容：注单卡片 -->
        <div class="pb-3">
          <!-- 用途：一注的记录卡片；内容：选项、金额、结果、领取、交易哈希 -->
          <div class="rounded-3 border border-white/10 bg-#07182b p-3 text-3.5">
            <!-- 用途：局号、选项与下注额；内容：#局号、选项名、金额与代币 -->
            <div class="flex items-center justify-between space-x-2">
              <!-- 用途：局号与选项；内容：#roundId · 选项 -->
              <strong class="min-w-0">#{{ bet.roundId }} · {{ gameLabel(game.label(bet)) }}</strong>
              <!-- 用途：下注金额；内容：数量与代币符号 -->
              <span class="shrink-0 text-#c5d0dc">{{ formatStake(bet.amount, game.tokenDecimals(bet.token)) }} {{ game.tokenLabel(bet.token) }}</span>
            </div>
            <!-- 用途：结果与领取操作；内容：中奖/未中奖、自动领取、领取按钮或已领取 -->
            <div class="mt-2 flex items-center justify-between space-x-2">
              <!-- 用途：开奖结果；内容：状态文案，中奖时附带派彩 -->
              <!-- 【补充说明】牌九这里改成闲庄牌型对比，不再写「中奖 / 未中奖」。 -->
              <span :class="bet.outcome === 1 ? 'text-#70d6a3' : bet.outcome === 2 ? 'text-#ef7b7b' : 'text-#c5d0dc'">{{ betResult(bet) }}<template v-if="bet.outcome === 1"> · {{ formatStake(bet.payout, game.tokenDecimals(bet.token)) }} {{ game.tokenLabel(bet.token) }}</template></span>
              <!-- 用途：游戏钱包自动领取进度；内容：转圈图标与「自动领取中」 -->
              <span v-if="bet.claimable && game.isAutoClaiming(bet)" class="flex items-center text-3 text-#c5d0dc"><span class="i-svg-spinners-bars-rotate-fade mr-1.5 h-3.5 w-3.5 text-#f2d58d" aria-hidden="true" />{{ t('自动领取中') }}</span>
              <!-- 用途：手动领取这一注；内容：领取金额 -->
              <button v-else-if="bet.claimable" class="rounded-full border border-#c69d4f/45 bg-#49391d px-3 py-1.5 text-#f7c95d" type="button" :disabled="game.state.busy" @click="game.claim([bet.id])">{{ t('领取') }} {{ formatStake(bet.claimAmount, game.tokenDecimals(bet.token)) }}</button>
              <!-- 用途：已领完的标记；内容：「已领取」 -->
              <span v-else-if="bet.claimed" class="text-3 text-#9eafc2">{{ t('已领取') }}</span>
            </div>
            <!-- 用途：这注的下注交易哈希，点击打开浏览器；内容：哈希、复制 -->
            <TxHashDisplay v-if="hashOf(bet.id)" :hash="hashOf(bet.id)" />
          </div>
        </div>
      </template>
      <template #footer>
        <!-- 用途：分页加载中提示；内容：「加载中」 -->
        <div v-if="game.state.loadingMore" class="py-2 text-center text-3 text-#9eafc2">{{ t('加载中') }}</div>
        <!-- 用途：列表到底提示；内容：「没有更多了」 -->
        <div v-else-if="isEnd && game.state.limit > 20" class="py-2 text-center text-3 text-#9eafc2">{{ t('没有更多了') }}</div>
      </template>
    </DScroller>
    <!-- 用途：提领暂存款；内容：每种代币一颗按钮 -->
    <button v-for="row in game.state.withdrawals" :key="row.token" class="niu-button mt-3 w-full" type="button" :disabled="game.state.busy" @click="game.withdraw(row.token)">{{ t('提领暂存款') }} {{ formatStake(row.amount, row.decimals) }} {{ row.symbol }}</button>
  </component>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useGameLabel } from '@/composables/useGameLabel';
import { useTxHashLookup } from '@/composables/useTxHashLookup';
import type { HouseGameController } from '@/composables/useHouseGame';
import { formatStake } from '@/web3/houseGame/rules';
import { fetchHouseRounds } from '@/web3/houseGame/contract';
import { lookupHouseBetTxHashes } from '@/web3/txLookup';
import DScroller from '@/components/DScroller/index.vue';
import TxHashDisplay from '@/components/TxHashDisplay/index.vue';
import type { HouseBet, HouseRound } from '@/type/houseGame';
import { isDrawnRound, isForfeitRound } from '@/web3/drawRound';
import { paiGowHandLabel } from '@/web3/houseGame/paiGowTiles';
/** fairness：在注单下方附上开奖验证（牌九把它从页尾搬进记录抽屉）。 */
/** 【补充说明】记录抽屉不再接收 fairness，开奖验证不进注单。 */
const props = defineProps<{ game: HouseGameController; bare?: boolean }>();
const { t, gameLabel } = useGameLabel();
/** 当前页注单 id，变化时重新回查下注交易。 */
const betIds = computed(() => props.game.state.bets.map(bet => bet.id));
const hashes = useTxHashLookup(
  () => `${props.game.state.kind}:${props.game.account || ''}:${betIds.value.join(',')}`,
  task => lookupHouseBetTxHashes(props.game.state.kind, props.game.account, props.game.state.bets, task),
  () => `${props.game.state.kind}:${props.game.account || ''}`,
);
/**
 * 【补充说明】牌九记录里 recent 之外的历史局。
 * 使用场景：HouseGameHistory 在 kind 为 paigow 时补读注单对应的局。
 * 使用说明：只缓存读到的局；其它玩法不写这里。
 */
const historyRounds = ref<Record<string, HouseRound>>({});
/** 【补充说明】防止注单列表快速变化时，旧的补读结果覆盖新结果。 */
let historyRoundSeq = 0;
/** 【补充说明】当前注单涉及的局号；牌九用它决定要不要补读历史局。 */
const historyRoundKey = computed(() => props.game.state.kind === 'paigow'
  ? [...new Set(props.game.state.bets.map(bet => bet.roundId))].join(',')
  : '');

watch(historyRoundKey, async (key) => {
  if (!key) return;
  const known = new Set([
    ...props.game.state.recent.map(round => round.id),
    ...Object.keys(historyRounds.value),
  ]);
  const missing = key.split(',').filter(id => id && !known.has(id));
  if (!missing.length) return;
  const current = ++historyRoundSeq;
  const rows = await fetchHouseRounds('paigow', missing);
  if (current !== historyRoundSeq) return;
  const next = { ...historyRounds.value };
  for (const row of rows) next[row.id] = row;
  historyRounds.value = next;
}, { immediate: true });

/**
 * 【补充说明】注单对应的局。
 * 使用场景：流局判断，以及牌九记录的闲庄牌型。
 * 使用说明：优先用最近开奖，没有再看补读缓存。
 */
function roundOf(roundId: string): HouseRound | undefined {
  return props.game.state.recent.find(item => item.id === roundId) || historyRounds.value[roundId];
}

/**
 * 【补充说明】注单结果文案。
 * 使用说明：流局时合约把注判成 Lost，但画面要标成「流局」而不是「未中奖」，
 *   否则玩家会以为自己押错了。V2 不会出现 Refunded(3)。
 *   【补充说明】牌九已开奖时改显示闲庄牌型对比，不再写「中奖 / 未中奖」。
 */
function betResult(bet: HouseBet): string {
  if (bet.outcome === 0) return t('待开奖');
  const round = roundOf(bet.roundId);
  if (round && isForfeitRound(round)) return t('流局本局全部判输');
  if (props.game.state.kind === 'paigow') {
    if (!round || !isDrawnRound(round)) return '—';
    return t('点数对比', {
      mine: t(paiGowHandLabel(round.playerScore)),
      theirs: t(paiGowHandLabel(round.bankerScore)),
    });
  }
  return t(bet.outcome === 1 ? '中奖' : '未中奖');
}
/** 链上注单总数与已取回条数相等即到底，滚动不再续取下一页。 */
const isEnd = computed(() => props.game.state.bets.length >= Number(props.game.state.betTotal));
/** 已回查到的下注哈希；还没查到时回空串。 */
function hashOf(id: string): string {
  return hashes.value[id] || '';
}
</script>
