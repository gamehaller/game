<template>
  <section class="niu-game-screen" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="niu-game-header">
      <GameBackButton />
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t(config.title) }}</h1>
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
        【补充说明】开奖台直接摆在画面上（不再套面板），从顶端排起：提醒、注单出现时，开奖台与玩法区都不会上下跳。
        期号与倒数是置中的一行，和其他桌面游戏同一套。
      -->
      <section class="relative flex justify-center flex-1 flex-col pt-[clamp(.25rem,2vh,1.25rem)]" :aria-label="t('开奖结果')">
        <HouseRoundBar :game="game" variant="felt" />
        <div class="niu-contrast result-stage mt-3" :class="{ 'is-drawing': drawing, 'is-revealing': revealing, 'win-go-stage': config.kind === 'winGo', 'k3-stage': config.kind === 'k3', 'stage-idle': !hasStageResult }" :aria-busy="drawing" :style="config.kind === 'k3' ? { backgroundColor: '#0c2948', backgroundImage: `radial-gradient(circle at 50% 42%, rgba(247,201,93,0.16), rgba(7,26,49,0) 62%), linear-gradient(rgba(7,26,49,0.58), rgba(7,26,49,0.8)), url(${k3Panel})` } : undefined">
          <template v-if="config.kind === 'winGo' && (drawing || latestResult !== null)">
            <div class="current-result-block">
              <span>{{ t(drawing ? '开奖中' : '上期开奖结果') }}</span>
              <img class="result-ball" :src="ballImages[drawing ? rollingNumber : Number(latestResult)]" :alt="drawing ? t('开奖中') : String(latestResult)" />
            </div>
            <div v-if="recentResults.length" class="recent-results">
              <span>{{ t('历史前6期开奖结果') }}</span>
              <div class="recent-result-list">
                <img v-for="(result, index) in recentResults" :key="`${result}-${index}`" :src="ballImages[result]" :alt="String(result)" />
              </div>
            </div>
          </template>
          <template v-else-if="config.kind === 'k3' && (drawing || latestDice.length)">
            <div class="dice-tray">
              <div v-for="(die, index) in drawing ? rollingDice : latestDice" :key="index" class="die-wrap" :class="[`die-${index}`, { 'die-toss': drawing }]">
                <img class="die-image" :src="diceImages[die || 1]" :alt="`${t('骰子')} ${drawing ? '…' : die}`" />
              </div>
            </div>
            <div class="k3-result-footer">
              <!-- 【补充说明】把三颗点数摊开写成加式：立体骰子同时露出三面，不写出来玩家没办法核对和值。 -->
              <div v-if="!drawing && latestDice.length" class="dice-breakdown">{{ latestDice.join(' + ') }}</div>
              <div class="k3-result-copy" :class="{ 'is-rolling': drawing }">
                <template v-if="!drawing">
                  <span>{{ t('和值') }}</span>
                  <strong>{{ latestResult }}</strong>
                </template>
                <span v-else class="k3-rolling-label">{{ t('开奖中') }}</span>
              </div>
              <div v-if="!drawing" class="k3-result-tags">
                <span v-if="k3DistinctCount !== 1">{{ Number(latestResult) >= 11 ? t('大') : t('小') }}</span>
                <span v-if="k3DistinctCount !== 1">{{ Number(latestResult) % 2 ? t('单') : t('双') }}</span>
                <span>{{ t(k3ResultPattern) }}</span><span v-if="k3DistinctCount === 1">{{ t('豹子时大小单双皆输') }}</span>
              </div>
            </div>
          </template>
          <span v-else class="text-3.5 text-#9eafc2">{{ t('选择玩法并开始') }}</span>
          <!-- 自己这期的输赢压在开奖台下缘，绝对定位不推动版面；新一期开盘或满 5 秒就收起，奖金由游戏钱包自动领。 -->
          <span v-if="!drawing && myResult" class="hand-score-pill result-pill" :class="{ 'hand-score-pill--top': myResult.won }" role="status">{{ myResult.text }}</span>
        </div>
      </section>

      <!--
        【补充说明】玩法（幸运数字的颜色 / 数字 / 大小单双、骰宝的大小单双 / 和值 / 特殊玩法）都收进「下注单」抽屉，
        入口在底栏筹码行的位置；页面只把本期已上链的注列成小标签，没有就整块不显示。
      -->
      <section v-if="placedSummary.length" class="mt-4 flex flex-col items-center" :aria-label="t('本局下注')">
        <span class="felt-print">{{ t('本局下注') }}</span>
        <div class="mt-2 flex flex-wrap justify-center">
          <span v-for="bet in placedSummary" :key="bet.id" class="slip-tag">{{ gameLabel(bet.label) }} {{ bet.amount }}</span>
        </div>
      </section>

      <!-- 开奖进度、暂停、流局提醒等只在有事时出现；放在玩法区下方，出现或消失都不推动开奖台与选项。 -->
      <HouseGameNotices :game="game" class="mt-3" />
      <!-- 有奖金或暂存款待领时提醒一声，点了打开记录抽屉去领；钱不能藏在抽屉里没人知道。 -->
      <button v-if="game.claimable.length || game.state.withdrawals.length" class="nt-rail-button mt-3 min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d" type="button" @click="openHistory">
        {{ t('全部领取') }} ({{ game.claimable.length + game.state.withdrawals.length }})
      </button>
    </div>

    <!--
      下注底栏（共用 GameBetBar，select 模式）：上行选「每次加注的金额」，再去点玩法才真正加注；合计是待提交的注单。
      ⋯ 里可以改成自定义金额（这时没有筹码是选中状态）。
    -->
    <GameBetBar
      mode="select"
      :chips="betChips"
      :selected="chipAmount"
      :amount="sum(pending)"
      :unit="unit"
      :tokens="fieldTokens"
      :token="game.state.token"
      :token-locked="game.state.busy"
      @token="token => (game.state.token = token)"
      :label="t('待提交合计')"
      :caption="slipRisk ? `${t('最多可拿回')} ${formatStake(slipRisk.maxPayout, decimals)}` : `${t('每次加注')} ${chipAmount}`"
      :can-clear="pending.length > 0 && !game.state.busy"
      :locked="!game.canBet || game.state.busy"
      :more-when-locked="true"
      hide-more
      @chip="chip => (chipAmount = chip)"
      @clear="pending = []"
      @more="openBetSheet"
    >
      <!--
        筹码、代币与上下限都已在下注单里：底栏筹码行换成下注单入口（左：开下注单；右：待提交合计），也不放 ⋯。
        高度沿用 top 插槽的筹码行高，切换时底栏不跳。
      -->
      <template #top>
        <button class="slip-bar" type="button" aria-haspopup="dialog" @click="openSlip">
          <span class="min-w-0 flex-1 text-left leading-4">
            <strong class="flex items-center text-3.5 text-#f6e7c2">{{ t('下注单') }}<span class="i-mdi:chevron-up ml-0.5 h-4 w-4 text-#f2d58d/70" aria-hidden="true" /></strong>
            <span class="block truncate text-2.75 text-#8ea3b8">{{ pending.length ? `${pending.length} ${t('笔待提交')}` : placed.length ? `${t('本局下注')} ${winGoTotalBet} ${unit}` : t(config.kind === 'k3' ? '大小单双、和值、特殊玩法' : '颜色、数字、大小单双') }}</span>
          </span>
          <span class="ml-2 shrink-0 text-right leading-4">
            <strong class="block text-4 font-900 tabular-nums text-#f2d58d">{{ sum(pending) }} <span class="text-2.75 text-#f2d58d/65">{{ unit }}</span></strong>
            <span class="block text-2.75 text-#8ea3b8">{{ t('待提交合计') }}</span>
          </span>
        </button>
      </template>
      <!-- 没有待提交时，主键改成「选择下注」直接打开下注单。 -->
      <button v-if="game.account && game.canBet && !game.state.busy && !pending.length" class="bet-bar-primary" type="button" aria-haspopup="dialog" @click="openSlip">
        {{ primaryLabel }}
      </button>
      <button v-else class="bet-bar-primary" type="button" :disabled="game.state.busy || (game.account ? !pending.length || !game.canBet : false)" @click="handlePrimaryAction">
        {{ primaryLabel }}
      </button>
    </GameBetBar>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ethers } from 'ethers';
import { useGameLabel } from '@/composables/useGameLabel';
import { useRoute } from 'vue-router';
import { popupController, show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import HouseRoundBar from '@/components/HouseRoundBar/index.vue';
import HouseGameNotices from '@/components/HouseGameNotices/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import HouseGameHistory from '@/components/HouseGameHistory/index.vue';
import WinGoBetSlip from '@/components/WinGoBetSlip/index.vue';
import K3BetSlip from '@/components/K3BetSlip/index.vue';
import { useHouseGame } from '@/composables/useHouseGame';
import { useHouseDraw } from '@/composables/useHouseDraw';
import { useHeldRoundResult } from '@/composables/useHeldRoundResult';
import { useHouseGameAudio } from '@/composables/useHouseGameAudio';
import { useGameSheets } from '@/composables/useGameSheets';
import { useHouseFieldTokens } from '@/composables/useHouseFieldTokens';
import { diceSlipWorstCase, formatStake, houseSelections } from '@/web3/houseGame/rules';
import { isForfeitRound } from '@/web3/drawRound';
import { loadPng } from '@/utils';

type DemoKind = 'winGo' | 'k3';
type DemoOption = { value: string; label: string | number; odds: number };
type WinGoCategory = 'color' | 'number' | 'size';
type K3Category = 'quick' | 'sum' | 'streaks' | 'different';
type BetCategory = WinGoCategory | K3Category;
type SlipLine = DemoOption & { id: string; category: BetCategory; amount: string; image?: string };
const { t, gameLabel } = useGameLabel();
const route = useRoute();
const game = useHouseGame(() => route.meta.demoKind === 'k3' ? 'dice' : 'lucky');
const ballImages = Array.from({ length: 10 }, (_, n) => loadPng(String(10366 + n)));
const diceImages = ['', ...Array.from({ length: 6 }, (_, n) => loadPng(String(10378 + n)))];
const k3Panel = loadPng('10784');
const config = computed(() => ({
  kind: (game.state.kind === 'dice' ? 'k3' : 'winGo') as DemoKind,
  title: game.state.kind === 'dice' ? '骰宝' : '幸运数字',
  options: houseSelections(game.state.kind).map(item => ({ value: item.value, label: item.kind === 9 ? item.number : item.label, odds: game.odds(item.value) })),
}));
const winGoColorOptions = computed(() => config.value.options.filter(option => ['red', 'green', 'violet'].includes(option.value)));
const winGoNumberOptions = computed(() => config.value.options.filter(option => /^\d$/.test(option.value)));
const winGoSizeOptions = computed(() => config.value.options.filter(option => ['big', 'small', 'odd', 'even'].includes(option.value)));
const k3QuickOptions = computed(() => config.value.options.filter(option => ['big', 'small', 'odd', 'even'].includes(option.value)));
const k3SumOptions = computed(() => config.value.options.filter(option => option.value.startsWith('sum-')));
const k3PairOptions = computed(() => config.value.options.filter(option => option.value === 'pair-any'));
const k3TripleOptions = computed(() => config.value.options.filter(option => option.value === 'triple-any'));
const k3StraightOptions = computed(() => config.value.options.filter(option => option.value === 'straight'));
const k3Different3Options = computed(() => config.value.options.filter(option => option.value === 'different3'));
/**
 * 【补充说明】对子 / 豹子 / 顺子 / 三不同合成一组「特殊玩法」。
 * 使用说明：拆成两组时「选不同」只有一颗按钮，独自占掉一整个区块还空着三分之二行；
 *   合并后刚好四颗，和上面的「大小单双」对齐，注单仍按 streaks / different 两种分类记录。
 */
const k3SpecialSections = computed(() => [
  { key: 'special' as const, title: '特殊玩法', categories: ['streaks', 'different'] as K3Category[], options: [...k3PairOptions.value, ...k3TripleOptions.value, ...k3StraightOptions.value, ...k3Different3Options.value] },
]);
const pending = ref<SlipLine[]>([]);
function categoryFor(value: string): BetCategory {
  if (game.state.kind === 'dice') return value.startsWith('sum-') ? 'sum' : ['big', 'small', 'odd', 'even'].includes(value) ? 'quick' : value === 'different3' ? 'different' : 'streaks';
  return /^\d$/.test(value) ? 'number' : ['red', 'green', 'violet'].includes(value) ? 'color' : 'size';
}
function sum(bets: SlipLine[]) {
  return formatStake(bets.reduce((total, bet) => total.add(ethers.utils.parseUnits(bet.amount, decimals.value)), ethers.constants.Zero), decimals.value);
}
function summarizeBets(bets: SlipLine[]) {
  const result = new Map<string, SlipLine>();
  for (const bet of bets) {
    const old = result.get(bet.value);
    result.set(bet.value, old ? { ...old, amount: ethers.utils.formatUnits(ethers.utils.parseUnits(old.amount, decimals.value).add(ethers.utils.parseUnits(bet.amount, decimals.value)), decimals.value) } : { ...bet });
  }
  return [...result.values()];
}
const decimals = computed(() => game.state.tokenInfo?.decimals ?? 18);
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
const stakeDecimals = computed(() => game.state.tokenInfo?.decimals ?? 18);
const placed = computed<SlipLine[]>(() => game.state.bets.filter(bet => bet.roundId === game.state.round?.id && bet.token.toLowerCase() === game.state.token.toLowerCase()).map(bet => {
  const item = houseSelections(game.state.kind).find(item => game.state.kind === 'dice' ? item.kind === bet.kind && item.number === bet.number : item.pick === bet.pick)!;
  return { id: bet.id, value: item.value, label: item.label, category: categoryFor(item.value), amount: ethers.utils.formatUnits(bet.amount, decimals.value), odds: ethers.BigNumber.from(bet.payout).mul(10000).div(bet.amount).toNumber() / 10000, image: /^\d$/.test(item.value) ? ballImages[Number(item.value)] : undefined };
}));
const winGoPlacedBets = computed(() => placed.value);
const k3PlacedBets = computed(() => placed.value);
const winGoPendingBets = computed(() => pending.value);
const k3PendingBets = computed(() => pending.value);
const winGoPlacedColorBets = computed(() => summarizeBets(placed.value.filter(bet => bet.category === 'color')));
const winGoPlacedNumberBets = computed(() => summarizeBets(placed.value.filter(bet => bet.category === 'number')));
const winGoPlacedSizeBets = computed(() => summarizeBets(placed.value.filter(bet => bet.category === 'size')));
const winGoPendingColorBets = computed(() => pending.value.filter(bet => bet.category === 'color'));
const winGoPendingNumberBets = computed(() => pending.value.filter(bet => bet.category === 'number'));
const winGoPendingSizeBets = computed(() => pending.value.filter(bet => bet.category === 'size'));
const k3QuickPendingBets = computed(() => pending.value.filter(bet => bet.category === 'quick'));
const k3SumPendingBets = computed(() => pending.value.filter(bet => bet.category === 'sum'));
const k3PendingByCategory = (categories: K3Category[]) => pending.value.filter(bet => categories.includes(bet.category as K3Category));
const k3PlacedByCategory = (categories: K3Category[]) => summarizeBets(placed.value.filter(bet => categories.includes(bet.category as K3Category)));
const k3PlacedTotal = computed(() => sum(placed.value));
const winGoTotalBet = computed(() => sum([...placed.value, ...pending.value]));
/** 页面上的小标签：本期已上链的注，同选项合并。 */
const placedSummary = computed(() => summarizeBets(placed.value));
const winGoLocked = computed(() => !game.canBet);
const winGoBettingOpen = computed(() => game.canBet);
// V2 只有 Open(1) 与 Revealed(2)；虚拟局不走倒数，所以仍算 ready。
const phase = computed(() => game.state.round?.status === 2 ? 'settled'
  : game.state.round?.status === 1 && !game.state.virtual && game.state.round.betDeadline <= game.now
    ? game.state.round.revealTime <= game.now ? 'drawing' : 'waiting'
    : 'ready');
const { displayedRound, drawing, revealing, rollingNumber, rollingDice } = useHouseDraw(
  () => game.state.recent[0] ?? null,
  () => phase.value === 'drawing' && game.state.round?.id !== game.state.recent[0]?.id,
  // V2 不会出现作废；流局是「已开奖但没有熵」。
  () => Boolean(game.state.round && isForfeitRound(game.state.round)),
  () => game.state.kind,
);
const latestResult = computed(() => displayedRound.value ? game.state.kind === 'dice' ? displayedRound.value.dice.reduce((sum, n) => sum + n, 0) : displayedRound.value.result : null);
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
const recentResults = computed(() => game.state.recent.filter(round => displayedRound.value && BigInt(round.id) < BigInt(displayedRound.value.id)).slice(0, 6).map(round => round.result));
const latestDice = computed(() => displayedRound.value?.dice || []);
/** 还没有结果可show时把开奖台收矮，不要留一大块空背景图。 */
const hasStageResult = computed(() => drawing.value || (config.value.kind === 'k3' ? latestDice.value.length > 0 : latestResult.value !== null));
const k3DistinctCount = computed(() => new Set(latestDice.value).size);
const k3IsStraightResult = computed(() => k3DistinctCount.value === 3 && Math.max(...latestDice.value) - Math.min(...latestDice.value) === 2);
const k3ResultPattern = computed(() => k3DistinctCount.value === 1 ? '豹子（三连）' : k3DistinctCount.value === 2 ? '二连' : k3IsStraightResult.value ? '顺子' : '三不同');
const slipRisk = computed(() => {
  if (game.state.kind !== 'dice' || !pending.value.length || !game.state.multipliers.length) return null;
  return diceSlipWorstCase(pending.value.map(line => {
    const item = houseSelections('dice').find(item => item.value === line.value)!;
    return { kind: item.kind, number: item.number, amount: ethers.utils.parseUnits(line.amount, decimals.value) };
  }), game.state.multipliers);
});
const { isMuted, toggleMute, prepareAudio, betAccepted } = useHouseGameAudio(game, { displayedRound, drawing, revealing });
function openRules() {
  void show_popup('gameIntroduction', { props: { gameKey: config.value.kind === 'k3' ? 'k3Demo' : 'winGoDemo', duration: game.state.duration, cutoff: game.state.cutoff }, ui: { header: { title: t('玩法介绍') } } });
}
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在下注时自动补足，这里不放「补足」。 */
function openSettings() {
  void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } });
}
const betChips = ['10', '50', '100', '200'] as const;
/** 每次点选项加注的金额：预设一枚 10；在下注设置抽屉里改成自定义金额时，底栏没有筹码是选中状态。 */
const chipAmount = ref('10');
const fieldTokens = useHouseFieldTokens(game);
/**
 * 【补充说明】点一个选项就加一注「每次加注」的金额；同一选项再点就累加，和原本弹窗里加注的规则一样。
 * 使用说明：不能下注时直接忽略；金额不合法时不加。
 */
function addChip(option: DemoOption) {
  if (!game.canBet || game.state.busy || !/^\d+(\.\d+)?$/.test(chipAmount.value) || Number(chipAmount.value) <= 0) return;
  prepareAudio();
  const amount = ethers.utils.parseUnits(chipAmount.value, decimals.value);
  const old = pending.value.find(item => item.value === option.value);
  if (old) old.amount = ethers.utils.formatUnits(ethers.utils.parseUnits(old.amount, decimals.value).add(amount), decimals.value);
  else pending.value.push({ ...option, id: option.value, amount: chipAmount.value, category: categoryFor(option.value), image: categoryFor(option.value) === 'number' ? ballImages[Number(option.value)] : undefined });
}

const { openBetSheet: showBetSheet, openHistorySheet } = useGameSheets();
/** 单注上下限、庄家额度：下注设置抽屉与幸运数字的下注单共用。 */
const limitNotes = computed(() => [
  !game.limitsReady || game.state.minBet !== '0' ? `${t('单注最低')} ${game.limitsReady ? formatStake(game.state.minBet, stakeDecimals.value) : '—'}` : '',
  game.limitsReady && game.state.maxBet !== '0' ? `${t('单注最高')} ${formatStake(game.state.maxBet, stakeDecimals.value)}` : '',
  `${t('庄家可用额度')} ${game.limitsReady ? formatStake(game.state.liquidity, stakeDecimals.value) : '—'}`,
  t('一期内可多次下注'),
].filter(Boolean));
/** 下注设置抽屉：代币、每次加注的自定义金额、单注上下限与庄家额度。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      tokens: fieldTokens.value,
      selectedToken: game.state.token,
      account: game.account,
      amountLabel: t('每次加注'),
      amount: chipAmount.value,
      unit: unit.value,
      caption: pending.value.length ? `${t('待提交合计')} ${sum(pending.value)} ${unit.value}` : undefined,
      custom: true,
      customValue: (betChips as readonly string[]).includes(chipAmount.value) ? '' : chipAmount.value,
      locked: game.state.busy,
      notes: limitNotes.value,
    }),
    update: (patch) => {
      if (patch.selectedToken !== undefined) game.state.token = patch.selectedToken;
      if (patch.clear) { chipAmount.value = '10'; return; }
      if (patch.amount !== undefined) chipAmount.value = patch.amount;
    },
    connect: () => void game.connect(),
  });
}
function openHistory() { openHistorySheet(HouseGameHistory, () => ({ game })); }
/** 主键文字：没连钱包、不能下注、处理中、有待提交时各有说法；幸运数字没有待提交时引导去开下注单。 */
const primaryLabel = computed(() => t(game.state.busy ? '处理中' : !game.account ? '连接钱包' : !game.canBet ? '等待下一局' : !pending.value.length ? '选择下注' : '确认下注'));
/** 下注单共用外框（BetSlipShell）的值与回调；幸运数字与骰宝共用。 */
function slipShell() {
  const canConfirm = game.account && game.canBet && !game.state.busy;
  return {
    tokens: fieldTokens.value,
    selectedToken: game.state.token,
    account: game.account,
    chips: betChips,
    chipAmount: chipAmount.value,
    custom: true,
    customValue: (betChips as readonly string[]).includes(chipAmount.value) ? '' : chipAmount.value,
    unit: unit.value,
    notes: [
      ...limitNotes.value,
      slipRisk.value && slipRisk.value.worst.sub(slipRisk.value.total).gt(game.state.liquidity) ? t('注单可能超过庄家额度，提交前将试算') : '',
    ].filter(Boolean),
    totalLabel: t('待提交合计'),
    totalValue: sum(pending.value),
    totalCaption: slipRisk.value ? `${t('最多可拿回')} ${formatStake(slipRisk.value.maxPayout, decimals.value)}` : `${t('本局下注')} ${winGoTotalBet.value} ${unit.value}`,
    // 抽屉里的主键就是送出；没有待提交时停用（不必再「选择下注」，人已经在下注单里）。
    primaryLabel: canConfirm ? t('确认下注') : primaryLabel.value,
    primaryDisabled: game.state.busy || (game.account ? !pending.value.length || !game.canBet : false),
    busy: game.state.busy,
    onChip: (chip: string) => { chipAmount.value = chip; },
    // 清空输入框就回到预设的 10 筹码，免得「每次加注」变成 0。
    onAmount: (value: string) => { chipAmount.value = value || '10'; },
    onToken: (token: string) => { game.state.token = token; },
    onConnect: () => void game.connect(),
    onConfirm: () => void confirmFromSlip(),
  };
}
/** 下注单里按「确认下注」：先收起抽屉让玩家看到开奖盘，再送出；连接钱包时抽屉留着。 */
function confirmFromSlip() {
  if (game.account && game.canBet && !game.state.busy && pending.value.length) void popupController.closeByName('historySheet');
  void handlePrimaryAction();
}
/**
 * 【补充说明】打开下注单抽屉：幸运数字用 WinGoBetSlip，骰宝用 K3BetSlip。
 * 使用说明：弹窗是另一个 app 实例，内容一律经 getter 读页面状态；点选、删除、换筹码与确认都回到页面处理。
 */
function openSlip() {
  if (config.value.kind === 'k3') {
    openHistorySheet(K3BetSlip, () => ({
      shell: slipShell(),
      quickOptions: k3QuickOptions.value,
      sumOptions: k3SumOptions.value,
      specialOptions: k3SpecialSections.value[0]!.options,
      placed: { quick: k3PlacedByCategory(['quick']), sum: k3PlacedByCategory(['sum']), special: k3PlacedByCategory(['streaks', 'different']) },
      pending: { quick: k3QuickPendingBets.value, sum: k3SumPendingBets.value, special: k3PendingByCategory(['streaks', 'different']) },
      canBet: game.canBet,
      onAdd: addChip,
      onRemove: removePendingK3Bet,
    }), '下注单');
    return;
  }
  openHistorySheet(WinGoBetSlip, () => ({
    shell: slipShell(),
    colorOptions: winGoColorOptions.value,
    numberOptions: winGoNumberOptions.value,
    sizeOptions: winGoSizeOptions.value,
    ballImages,
    placed: { color: winGoPlacedColorBets.value, number: winGoPlacedNumberBets.value, size: winGoPlacedSizeBets.value },
    pending: { color: winGoPendingColorBets.value, number: winGoPendingNumberBets.value, size: winGoPendingSizeBets.value },
    canBet: game.canBet,
    onAdd: addChip,
    onRemove: removePendingWinGoBet,
  }), '下注单');
}
function removePendingK3Bet(bet: SlipLine) { if (!game.state.busy) pending.value = pending.value.filter(item => item.id !== bet.id); }
const removePendingWinGoBet = removePendingK3Bet;
async function handlePrimaryAction() {
  if (game.state.busy) return;
  prepareAudio();
  if (!game.account) { await game.connect(); return; }
  const account = game.account;
  const roundId = game.state.round?.id;
  const lines = pending.value.map(line => ({ value: line.value, amount: line.amount }));
  await game.place(lines, value => {
    pending.value = pending.value.filter(item => item.value !== value);
    if (roundId) betAccepted(roundId, account);
  });
}
watch([() => game.state.token, () => game.state.kind, () => game.account, () => game.state.round?.id], () => {
  pending.value = [];
});
</script>

<style scoped>
.result-pill { bottom: -.75rem; }
.slip-bar { display: flex; width: 100%; box-sizing: border-box; align-items: center; border: 0; background: transparent; padding: 0; color: inherit; -webkit-tap-highlight-color: transparent; }
.slip-bar:active { opacity: .75; }
.slip-tag { margin: .2rem; border: 1px solid rgb(247 201 93 / 25%); border-radius: 999px; background: rgb(247 201 93 / 8%); padding: .125rem .6rem; color: #f2d58d; font-size: .75rem; }
/* 骰宝台面 overflow: hidden（骰子翻滚不出框），挂在下缘会被切半，改钉在台面上缘。 */
.k3-stage .result-pill { top: .6rem; bottom: auto; }
.result-stage { position: relative; display: flex; min-height: 5.5rem; align-items: center; justify-content: center; border-radius: 1rem; background: radial-gradient(circle, rgb(247 201 93 / 12%), rgb(17 26 38 / 65%)); box-shadow: inset 0 0 0 1px rgb(198 157 79 / 14%), inset 0 -22px 38px rgb(3 12 24 / 32%); }
.result-stage.k3-stage { position: relative; display: grid; min-height: 13rem; grid-template-rows: 1fr auto; align-items: center; justify-items: center; gap: .35rem; overflow: hidden; padding: .9rem .8rem 1rem; background-color: #0a2039; background-position: center; background-size: cover; box-shadow: inset 0 0 0 1px rgb(198 157 79 / 16%), inset 0 -26px 44px rgb(3 12 24 / 42%); }
.result-stage.k3-stage.is-drawing { animation: none; }
.result-stage.k3-stage.is-drawing::before { position: absolute; inset: 0; z-index: 0; background: linear-gradient(110deg, transparent 25%, rgb(166 244 255 / 16%) 48%, transparent 70%); content: ''; transform: translateX(-120%); animation: dice-light-sweep 1.25s ease-in-out infinite; }
.k3-result-copy { position: relative; z-index: 1; display: flex; min-height: 2.6rem; align-items: center; justify-content: center; gap: .5rem; border: 1px solid rgb(224 189 114 / 30%); border-radius: 999px; background: linear-gradient(180deg, rgb(13 44 76 / 88%), rgb(6 21 38 / 88%)); padding: .25rem 1.15rem; color: rgb(255 255 255 / 58%); font-size: .72rem; box-shadow: inset 0 1px 0 rgb(255 255 255 / 10%), 0 6px 16px rgb(0 0 0 / 32%); }
.k3-result-copy strong { color: #ffe28a; font-size: 2.15rem; line-height: 1; text-shadow: 0 3px 10px rgb(0 0 0 / 25%); }
.k3-result-copy.is-rolling { color: #d8f9ff; letter-spacing: .16em; text-shadow: 0 0 14px rgb(135 238 255 / 70%); }
.dice-tray { position: relative; z-index: 1; display: flex; min-height: 5.5rem; align-items: center; justify-content: center; gap: clamp(.8rem, 5vw, 1.6rem); width: 100%; perspective: 900px; }
.dice-tray::after { position: absolute; bottom: .15rem; left: 50%; width: min(62%, 15rem); height: 1rem; border-radius: 50%; background: radial-gradient(ellipse, rgb(2 10 20 / 55%), rgb(2 10 20 / 0) 70%); content: ''; transform: translateX(-50%); }
.k3-result-footer { position: relative; z-index: 1; display: grid; justify-items: center; gap: .45rem; }
.dice-breakdown { color: rgb(255 255 255 / 52%); font-size: .72rem; font-weight: 700; letter-spacing: .08em; font-variant-numeric: tabular-nums; }
.k3-result-tags { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .35rem; width: 100%; }
.k3-result-tags span { border: 1px solid rgb(255 226 138 / 26%); border-radius: 999px; background: rgb(6 21 38 / 55%); padding: .18rem .6rem; color: rgb(255 226 138 / 88%); font-size: .68rem; font-weight: 700; }
.result-stage.win-go-stage { min-height: 9rem; flex-direction: column; gap: .75rem; padding: 1rem .75rem 1.1rem; }
.result-stage.is-drawing { animation: stage-breathe 1800ms ease-in-out infinite alternate; }
.result-stage.stage-idle { min-height: 7rem; }
.current-result-block { position: relative; display: grid; justify-items: center; gap: .35rem; color: rgb(255 255 255 / 55%); font-size: .7rem; }
.current-result-block::after { position: absolute; bottom: -.35rem; left: 50%; width: 4.6rem; height: .85rem; border-radius: 50%; background: radial-gradient(ellipse, rgb(2 10 20 / 50%), rgb(2 10 20 / 0) 70%); content: ''; transform: translateX(-50%); }
.result-ball { width: 5rem; height: 5rem; object-fit: contain; filter: drop-shadow(0 8px 12px rgb(0 0 0 / 28%)); }
.is-drawing .result-ball { animation: ball-roll 420ms linear infinite; }
.is-revealing .result-ball { animation: ball-land 650ms cubic-bezier(.2, .8, .3, 1) both; }
.recent-results { display: grid; width: 100%; gap: .35rem; justify-items: center; border-top: 1px solid rgb(255 255 255 / 8%); padding-top: .6rem; color: rgb(255 255 255 / 48%); font-size: .65rem; }
.recent-result-list { display: flex; justify-content: center; gap: .35rem; width: 100%; }
.recent-result-list img { width: 2rem; height: 2rem; object-fit: contain; filter: drop-shadow(0 3px 5px rgb(0 0 0 / 24%)); }
.die-wrap { position: relative; width: clamp(3.6rem, 18vw, 5rem); height: clamp(3.6rem, 18vw, 5rem); display: grid; place-items: center; transform-origin: 50% 82%; }
.die-wrap::after { position: absolute; bottom: -.08rem; left: 50%; width: 2.2rem; height: .42rem; border-radius: 50%; background: rgb(4 35 46 / 48%); content: ''; opacity: .8; transform: translateX(-50%) scale(.92); filter: blur(2px); }
.die-image { position: relative; z-index: 1; max-width: 100%; max-height: 100%; object-fit: contain; transform-origin: 50% 72%; filter: drop-shadow(0 5px 7px rgb(0 0 0 / 30%)); }
.die-hidden { opacity: .24; transform: translateY(-1rem) scale(.84); filter: saturate(.35); }
.die-drop { animation: die-fall 940ms cubic-bezier(.16, .84, .24, 1) both; }
.die-drop .die-image { animation: die-tumble 940ms cubic-bezier(.18, .72, .2, 1) both; }
.die-drop::after { animation: die-shadow 940ms cubic-bezier(.2, .8, .2, 1) both; }
.die-1.die-drop, .die-1.die-drop .die-image, .die-1.die-drop::after { animation-delay: .07s; }
.die-2.die-drop, .die-2.die-drop .die-image, .die-2.die-drop::after { animation-delay: .14s; }
.die-toss { animation: die-roll-hop 900ms ease-in-out infinite; }
.die-toss .die-image { animation: die-roll-spin 700ms linear infinite; }
.die-1.die-toss, .die-1.die-toss .die-image { animation-delay: .07s; }
.die-2.die-toss, .die-2.die-toss .die-image { animation-delay: .14s; }
.is-revealing .die-wrap { animation: die-land 650ms cubic-bezier(.2, .8, .3, 1) both; }
.digit-result-wrap { position: relative; padding: .9rem .45rem; }
.digit-result { position: relative; z-index: 1; display: flex; gap: .35rem; padding: .35rem .65rem; background-image: linear-gradient(90deg, rgb(29 87 84 / 85%), rgb(191 200 225 / 85%)); border-radius: .8rem; box-shadow: inset 0 0 0 2px rgb(255 255 255 / 10%), 0 8px 18px rgb(0 0 0 / 22%); }
.digit-result span { display: grid; width: 2.45rem; height: 2.45rem; place-items: center; border-radius: 50%; background: #bfc8e1; color: #29324a; font-size: 1.5rem; font-weight: 900; }
.digit-result span:first-child { background: #1d5754; color: #fff; }
.digit-decoration { position: absolute; z-index: 2; left: 0; width: 100%; pointer-events: none; }
.digit-decoration.top { top: 0; } .digit-decoration.bottom { bottom: 0; }
.demo-option { min-height: 3.8rem; border: 1px solid rgb(255 255 255 / 10%); border-radius: .6rem; background: #111a26; color: #fff; font-size: .9rem; font-weight: 800; }
.demo-option small { display: block; margin-top: .2rem; color: rgb(255 255 255 / 68%); font-size: .8rem; font-weight: 700; }
.demo-option.selected { border-color: #f7c95d; background: rgb(247 201 93 / 15%); color: #f7c95d; box-shadow: 0 0 0 1px rgb(247 201 93 / 20%); }
.demo-option:disabled { cursor: not-allowed; opacity: .55; }
.bet-panel { border: 1px solid rgb(247 201 93 / 25%); border-radius: .75rem; background: rgb(247 201 93 / 5%); padding: .75rem; }
@keyframes stage-breathe { from { transform: scale(.992); } to { transform: scale(1.008); } }
@keyframes ball-roll { 0% { transform: translateY(0) rotate(-18deg) scale(.9); } 50% { transform: translateY(-.7rem) rotate(18deg) scale(1.05); } 100% { transform: translateY(0) rotate(-18deg) scale(.9); } }
@keyframes ball-land { 0% { transform: translateY(-1.5rem) scale(.75); opacity: .4; } 55% { transform: translateY(.2rem) scale(1.12); opacity: 1; } 80% { transform: translateY(-.15rem) scale(.98); } 100% { transform: translateY(0) scale(1); } }
@keyframes die-fall { 0% { opacity: 0; transform: translate3d(0, -5.2rem, 0) rotateZ(-24deg) rotateX(-20deg) scale(.52); } 24% { opacity: 1; transform: translate3d(-.15rem, -2.2rem, 0) rotateZ(82deg) rotateX(75deg) scale(.78); } 55% { opacity: 1; transform: translate3d(.12rem, .45rem, 0) rotateZ(214deg) rotateX(130deg) scale(1.08); } 72% { transform: translate3d(-.06rem, -.18rem, 0) rotateZ(286deg) rotateX(174deg) scale(1.03); } 86% { transform: translate3d(0, .1rem, 0) rotateZ(344deg) rotateX(190deg) scale(.98); } 100% { opacity: 1; transform: translate3d(0, 0, 0) rotateZ(360deg) rotateX(180deg) scale(1); } }
@keyframes die-tumble { 0% { transform: rotateX(0) rotateY(0) rotateZ(-12deg); } 34% { transform: rotateX(175deg) rotateY(118deg) rotateZ(36deg); } 68% { transform: rotateX(330deg) rotateY(260deg) rotateZ(-18deg); } 100% { transform: rotateX(360deg) rotateY(360deg) rotateZ(0); } }
@keyframes die-shadow { 0% { opacity: 0; transform: translateX(-50%) scale(.25); } 55% { opacity: .9; transform: translateX(-50%) scale(1.12); } 78% { opacity: .72; transform: translateX(-50%) scale(.84); } 100% { opacity: .8; transform: translateX(-50%) scale(.92); } }
@keyframes die-roll-hop { 0%, 100% { transform: translateY(.1rem) scale(.95); } 50% { transform: translateY(-1.8rem) scale(1.08); } }
@keyframes die-roll-spin { to { transform: rotateZ(360deg); } }
@keyframes die-land { 0% { transform: translateY(-1.2rem) scale(.8); opacity: .5; } 60% { transform: translateY(.2rem) scale(1.08); opacity: 1; } 100% { transform: translateY(0) scale(1); } }
@keyframes dice-light-sweep { 0% { transform: translateX(-120%); } 100% { transform: translateX(120%); } }
@media (prefers-reduced-motion: reduce) { .die-toss, .die-toss .die-image, .is-revealing .die-wrap, .result-stage.k3-stage.is-drawing::before, .is-drawing .result-ball, .is-revealing .result-ball, .result-stage.is-drawing { animation: none; } }
</style>
