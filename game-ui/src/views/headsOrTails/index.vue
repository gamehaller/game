<template>
  <!-- 【补充说明】整个画面就是桌面（与九点半同一套）：绒布铺满全屏，页首、开奖台、押注区与底栏都直接压在桌面上。 -->
  <section class="niu-game-screen" :style="{ ...feltScreenStyle(), '--coin-art': `url(${coinFaces})` }" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="niu-game-header">
      <GameBackButton />
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t('猜正反') }}</h1>
      </div>
      <div class="flex items-center justify-self-end space-x-2">
        <button class="niu-game-icon-button" type="button" :aria-label="t('记录')" aria-haspopup="dialog" @click="openHistory">
          <span class="i-mdi:history h-5 w-5" aria-hidden="true" />
        </button>
        <GameHeaderMenu :muted="isMuted" settings trigger-class="niu-game-icon-button" @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll relative min-h-0 flex flex-1 flex-col overflow-y-auto px-4 pb-4">
      <!--
        【补充说明】桌面从顶端排起、各区高度固定：开奖、换局、提醒出现时，押注区都不会上下跳。
        本期结果在上、历史在下：大的先看到，小的作注脚，和幸运数字的开奖台同一套顺序。
      -->
      <section class="relative flex justify-center flex-1 flex-col pb-2 pt-[clamp(.25rem,3vh,2rem)]" :aria-label="t('开奖结果')">
        <HouseRoundBar :game="game" variant="felt" />
        <div class="coin-stage mt-3" :aria-busy="drawing">
          <span class="stage-caption" role="status">{{ t(drawing ? '开奖中' : displayedRound ? '上期开奖结果' : '等待开奖') }}</span>
          <div v-if="drawing || displayedRound" class="draw-coin" :class="{ 'coin-flipping': drawing, 'coin-revealing': revealing, 'coin-tail': displayedRound?.result === 2 }" role="img" :aria-label="drawing ? t('开奖中') : t(displayedRound?.result === 1 ? '正面' : '反面')">
            <span class="coin-face coin-art coin-heads" aria-hidden="true" />
            <span class="coin-face coin-back coin-art coin-tails" aria-hidden="true" />
          </div>
          <div v-else class="idle-coin" aria-hidden="true"><span class="coin-face coin-art coin-heads" /></div>
          <!-- 自己这期的输赢压在硬币下缘（和牌桌的点数牌同一款），绝对定位，不推动版面；新一期开盘或满 5 秒就收起。 -->
          <span v-if="!drawing && myResult" class="hand-score-pill" :class="{ 'hand-score-pill--top': myResult.won }" role="status">{{ myResult.text }}</span>
        </div>
        <!-- 最近 7 期：整行高度常驻，第一期开奖前也不会推动版面。 -->
        <div class="recent-results">
          <span v-if="resultHistory.length" class="stage-caption">{{ t('最近7期开奖结果') }}</span>
          <div class="result-history">
            <span v-for="item in resultHistory" :key="item.id" class="result-history-item" role="img" :aria-label="item.result === 1 ? t('正面') : t('反面')">
              <span class="history-dot coin-art" :class="item.result === 1 ? 'coin-heads' : 'coin-tails'" aria-hidden="true" />
            </span>
          </div>
        </div>

        <div class="mt-4 flex items-center justify-center"><span class="felt-print">{{ t('选择下注') }}</span></div>
        <!-- 两块押注区像印在桌面上的格子：选中的那块描金，赔率写在格子里。 -->
        <div class="mt-3 grid grid-cols-2 gap-3" role="radiogroup" :aria-label="t('选择下注')">
          <button
            v-for="option in options"
            :key="option.value"
            class="side-spot"
            :class="{ 'side-spot--active': selectedSide === option.value }"
            type="button"
            role="radio"
            :aria-checked="selectedSide === option.value"
            :disabled="!game.canBet"
            @click="selectedSide = option.value"
          >
            <span class="option-coin coin-art" :class="option.value === 'heads' ? 'coin-heads' : 'coin-tails'" aria-hidden="true" />
            <span class="mt-2 text-4 font-900">{{ t(option.label) }}</span>
            <small class="mt-0.5 text-3 text-#c5d0dc">{{ game.odds(option.value) || '—' }}x</small>
          </button>
        </div>
      </section>

      <!-- 开奖进度、暂停、流局提醒等只在有事时出现；出现在桌面下方，不推动押注区。 -->
      <HouseGameNotices :game="game" class="mt-3" />
      <!-- 有奖金或暂存款待领时提醒一声，点了打开记录抽屉去领；钱不能藏在抽屉里没人知道。 -->
      <button v-if="game.claimable.length || game.state.withdrawals.length" class="nt-rail-button mt-3 min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d" type="button" @click="openHistory">
        {{ t('全部领取') }} ({{ game.claimable.length + game.state.withdrawals.length }})
      </button>
    </div>

    <!-- 下注底栏（共用 GameBetBar）：上行叠筹码与押了哪一面，下行「设置」打开下注设置与「确认下注」。 -->
    <GameBetBar
      :chips="betChips"
      :counts="chipCounts"
      :amount="betAmount"
      :unit="unit"
      :tokens="fieldTokens"
      :token="game.state.token"
      :token-locked="game.state.busy"
      @token="token => (game.state.token = token)"
      :label="selectedSide ? t(selectedLabel) : t('先选正面或反面')"
      :caption="potentialReturn ? `${t('中奖拿回')} ${potentialReturn}` : `${t('本局下注')} ${placedTotal}`"
      :can-clear="Number(betAmount || 0) > 0"
      :locked="!game.canBet || game.state.busy"
      :more-when-locked="true"
      :chip-disabled="chip => (chipCounts[chip] ?? 0) >= MAX_CHIPS_PER_DENOMINATION"
      @chip="stepChip"
      @clear="clearChips"
      @more="openBetSheet"
    >
      <button class="bet-bar-primary" type="button" :disabled="game.state.busy || (game.account ? !game.canBet || !selectedSide : false)" @click="startDraw">
        {{ t(game.state.busy ? '处理中' : !game.account ? '连接钱包' : !game.canBet ? '等待下一局' : '确认下注') }}
      </button>
    </GameBetBar>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import HouseRoundBar from '@/components/HouseRoundBar/index.vue';
import HouseGameNotices from '@/components/HouseGameNotices/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import { useHouseFieldTokens } from '@/composables/useHouseFieldTokens';
import HouseGameHistory from '@/components/HouseGameHistory/index.vue';
import { useHouseGame } from '@/composables/useHouseGame';
import { useHouseDraw } from '@/composables/useHouseDraw';
import { useHeldRoundResult } from '@/composables/useHeldRoundResult';
import { useHouseGameAudio } from '@/composables/useHouseGameAudio';
import { ethers } from 'ethers';
import { formatStake } from '@/web3/houseGame/rules';
import { isForfeitRound } from '@/web3/drawRound';
import { feltScreenStyle, loadPng } from '@/utils';
const coinFaces = loadPng('coin_heads_tails');
const { t } = useI18n();
const game = useHouseGame(() => 'coin');
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
const decimals = computed(() => game.state.tokenInfo?.decimals ?? 18);
const options = [{ value: 'heads', label: '正面' }, { value: 'tails', label: '反面' }];
const betChips = ['10', '50', '100', '200'] as const;
/** 单一面额最多 20 枚：与九点半一致，角标与合计才不会失控。 */
const MAX_CHIPS_PER_DENOMINATION = 20;
const selectedSide = ref('');
/** 底栏筹码组注结果（面额 -> 枚数）；一进来默认一枚最小注，表单就是可下注状态。 */
const chipCounts = ref<Record<string, number>>({ '10': 1 });
const betAmount = ref('10');
const fieldTokens = useHouseFieldTokens(game);
const { displayedRound, drawing, revealing } = useHouseDraw(
  () => game.state.recent[0] ?? null,
  () => game.state.round?.status === 1 && game.state.round.revealTime <= game.now && game.state.round.id !== game.state.recent[0]?.id,
  // V2 不会出现作废；流局是「已开奖但没有熵」。
  () => Boolean(game.state.round && isForfeitRound(game.state.round)),
  () => game.state.kind,
);
/** 开奖台结算条：新一期开盘立刻收起；下一期还没开时最多挂 5 秒。 */
const myResult = useHeldRoundResult(
  () => game.roundResult(displayedRound.value?.id),
  () => displayedRound.value?.id,
  () => {
    const current = game.state.round;
    const shownId = displayedRound.value?.id;
    // 虚拟局只是占位，还没开始倒数，不算新一期已经开盘。
    return Boolean(current && shownId && current.id !== shownId && !game.state.virtual);
  },
);
const resultHistory = computed(() => game.state.recent.filter(round => displayedRound.value && BigInt(round.id) <= BigInt(displayedRound.value.id)).slice(0, 7));
const placedTotal = computed(() => formatStake(game.state.bets
  .filter(bet => bet.roundId === game.state.round?.id && bet.token.toLowerCase() === game.state.token.toLowerCase())
  .reduce((total, bet) => total.add(bet.amount), ethers.constants.Zero), game.state.tokenInfo?.decimals ?? 18));
const { isMuted, toggleMute, prepareAudio, betAccepted } = useHouseGameAudio(game, { displayedRound, drawing, revealing });
const selectedLabel = computed(() => options.find(option => option.value === selectedSide.value)?.label ?? '');
/** 下注栏的「中奖拿回」：倍率含本金，金额或倍率还没有就留空，不占位。 */
const potentialReturn = computed(() => {
  const amount = Number(betAmount.value);
  const multiplier = selectedSide.value ? game.odds(selectedSide.value) : 0;
  if (!Number.isFinite(amount) || amount <= 0 || !multiplier) return '';
  return String(Number((amount * multiplier).toFixed(4)));
});

/** 底栏筹码：点一下叠一枚；下注额始终由枚数算出，避免两份真相。 */
function stepChip(denomination: string) {
  const counts = { ...chipCounts.value, [denomination]: Math.min((chipCounts.value[denomination] ?? 0) + 1, MAX_CHIPS_PER_DENOMINATION) };
  chipCounts.value = counts;
  betAmount.value = String(betChips.reduce((total, value) => total + Number(value) * (counts[value] ?? 0), 0));
}
function clearChips() { chipCounts.value = {}; betAmount.value = '0'; }

const { openBetSheet: showBetSheet, openHistorySheet } = useGameSheets();
/** 下注设置抽屉：代币、自定义金额、单注上下限与庄家额度；筹码在底栏上点。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      tokens: fieldTokens.value,
      selectedToken: game.state.token,
      account: game.account,
      amountLabel: selectedSide.value ? t(selectedLabel.value) : undefined,
      amount: betAmount.value,
      unit: unit.value,
      caption: potentialReturn.value ? `${t('中奖拿回')} ${potentialReturn.value} ${unit.value}` : `${t('本局下注')} ${placedTotal.value} ${unit.value}`,
      custom: true,
      customValue: Object.keys(chipCounts.value).length ? '' : betAmount.value,
      locked: !game.canBet || game.state.busy,
      notes: [
        selectedSide.value && game.state.caps[selectedSide.value] !== undefined ? `${t('单注上限')} ${formatStake(game.state.caps[selectedSide.value]!, decimals.value)}` : '',
        !game.limitsReady || game.state.minBet !== '0' ? `${t('单注最低')} ${game.limitsReady ? formatStake(game.state.minBet, decimals.value) : '—'}` : '',
        game.limitsReady && game.state.maxBet !== '0' ? `${t('单注最高')} ${formatStake(game.state.maxBet, decimals.value)}` : '',
        `${t('庄家可用额度')} ${game.limitsReady ? formatStake(game.state.liquidity, decimals.value) : '—'}`,
      ].filter(Boolean),
    }),
    update: (patch) => {
      if (patch.selectedToken !== undefined) game.state.token = patch.selectedToken;
      if (patch.clear) { clearChips(); return; }
      if (patch.amount !== undefined) { chipCounts.value = {}; betAmount.value = patch.amount; }
    },
    connect: () => void game.connect(),
  });
}
function openHistory() { openHistorySheet(HouseGameHistory, () => ({ game })); }
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'headsOrTails', duration: game.state.duration, cutoff: game.state.cutoff, multiplier: game.odds('heads') }, ui: { header: { title: t('玩法介绍') } } }); }
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在下注时自动补足，这里不放「补足」。 */
function openSettings() {
  void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } });
}
async function startDraw() {
  if (game.state.busy) return;
  prepareAudio();
  if (!game.account) { await game.connect(); return; }
  const account = game.account;
  const roundId = game.state.round?.id;
  await game.place([{ value: selectedSide.value, amount: betAmount.value }], () => {
    if (roundId) betAccepted(roundId, account);
  });
}
watch([() => game.state.round?.id, () => game.state.token, () => game.account], () => {
  selectedSide.value = '';
  chipCounts.value = { '10': 1 };
  betAmount.value = '10';
});
watch(() => [selectedSide.value, game.state.syncedAt], () => { if (selectedSide.value && game.canBet) void game.quote(selectedSide.value).catch(() => {}); });
</script>

<style scoped>
/* 开奖台沿用幸运数字那张：同一组圆角与金色辉光，两款游戏看起来是同一个厅。 */
/* 开奖台直接画在绒布上（不再套一个盒子），高度固定，开奖前后押注区不会跳。 */
.coin-stage { position: relative; display: grid; height: 8.5rem; justify-items: center; align-content: center; gap: .85rem; perspective: 800px; }
.idle-coin { position: relative; width: 5rem; height: 5rem; opacity: .35; filter: grayscale(.4); }
/* 押注格：像印在桌面上的格子，金色细框；选中的那块描金加底色。 */
.side-spot { display: flex; min-height: 7.5rem; flex-direction: column; align-items: center; justify-content: center; border: 1px solid rgb(224 189 114 / 35%); border-radius: 1rem; background: rgb(4 17 31 / 35%); color: #f8f0de; padding: .75rem; cursor: pointer; transition: border-color 160ms ease, background-color 160ms ease, box-shadow 160ms ease; }
.side-spot--active { border-color: #e0bd72; background: rgb(73 57 29 / 70%); color: #f2d58d; box-shadow: 0 0 0 1px rgb(224 189 114 / 35%), 0 0 18px rgb(242 213 141 / 18%); }
.side-spot:disabled { cursor: not-allowed; opacity: .55; }
.stage-caption { color: rgb(255 255 255 / 55%); font-size: .7rem; }
.recent-results { display: grid; min-height: 3.6rem; margin-top: .875rem; width: 100%; justify-items: center; align-content: start; gap: .35rem; }
.result-history { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .5rem; }
.result-history-item { display: grid; place-items: center; }
.history-outcome { font-size: .75rem; font-weight: 800; }
.result-win { color: #70d6a3; }
.result-loss { color: #ef7b7b; }
.coin-art { display: block; border-radius: 50%; background-image: var(--coin-art); background-repeat: no-repeat; background-size: 200% 100%; }
.coin-heads { background-position: left center; }
.coin-tails { background-position: right center; }
.option-coin { width: 2.75rem; height: 2.75rem; }
.history-dot { width: 2rem; height: 2rem; }
.draw-coin { --coin-angle: 0deg; position: relative; width: 5rem; height: 5rem; transform-style: preserve-3d; transform: rotateY(var(--coin-angle)); }
.draw-coin.coin-tail { --coin-angle: 180deg; }
.coin-face { position: absolute; inset: 0; filter: drop-shadow(0 6px 8px rgb(0 0 0 / 24%)); backface-visibility: hidden; }
.coin-back { transform: rotateY(180deg); }
.coin-flipping { animation: coin-spin .8s linear infinite; }
.coin-revealing { animation: coin-land 650ms cubic-bezier(.2, .8, .3, 1) both; }
@keyframes coin-spin { 0% { transform: translateY(0) rotateY(0deg); } 50% { transform: translateY(-.75rem) rotateY(180deg); } 100% { transform: translateY(0) rotateY(360deg); } }
@keyframes coin-land { 0% { transform: translateY(-1.4rem) rotateY(calc(var(--coin-angle) - 360deg)) scale(.8); } 60% { transform: translateY(.2rem) rotateY(var(--coin-angle)) scale(1.08); } 100% { transform: translateY(0) rotateY(var(--coin-angle)) scale(1); } }
@media (prefers-reduced-motion: reduce) { .coin-flipping, .coin-revealing { animation: none; } }
</style>
