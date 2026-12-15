<template>
  <section class="niu-game-screen" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="niu-game-header">
      <button
        class="niu-game-back"
        type="button"
        :aria-label="t('返回游戏大厅')"
        @click="router.push({ name: 'home' })"
      >
        ‹ {{ t('返回') }}
      </button>
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t(config.title) }}</h1>
      </div>
      <div class="flex items-center justify-self-end">
        <GameHeaderMenu :muted="isMuted" settings @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll px-4 pb-8">
      <!-- 【补充说明】期号与倒数并进开奖卡当标题：倒数是这页最常看的数字，不再单独占一个只有一行字的盒子。 -->
      <section class="niu-game-section p-4">
        <HouseRoundBar :game="game" variant="header" title="开奖结果" />
        <div class="niu-contrast result-stage mt-4" :class="{ 'is-drawing': drawing, 'is-revealing': revealing, 'win-go-stage': config.kind === 'winGo', 'k3-stage': config.kind === 'k3', 'stage-idle': !hasStageResult }" :aria-busy="drawing" :style="config.kind === 'k3' ? { backgroundColor: '#0c2948', backgroundImage: `radial-gradient(circle at 50% 42%, rgba(247,201,93,0.16), rgba(7,26,49,0) 62%), linear-gradient(rgba(7,26,49,0.58), rgba(7,26,49,0.8)), url(${k3Panel})` } : undefined">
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
        </div>
      </section>

      <!-- 开奖进度、暂停、流局提醒等只在有事时出现，没事不留空盒子。 -->
      <HouseGameNotices :game="game" class="mt-3" />

      <section class="niu-game-section mt-4 p-4">
        <div class="flex items-center justify-between">
          <h2 class="m-0 text-4.5 font-900">{{ t('选择玩法') }}</h2>
          <span v-if="config.kind === 'winGo' || config.kind === 'k3'" class="text-right text-3 text-#9eafc2">{{ t('一期内可多次下注') }}</span>
        </div>
        <HouseGameWallet :game="game" />
        <div v-if="config.kind === 'winGo'" class="mt-4">
          <div class="bet-category">
            <div class="bet-category-title"><strong>{{ t('颜色') }}</strong><button class="category-action" type="button" :disabled="!game.canBet" @click="openWinGoBet('color')">＋ {{ t('继续下注') }}</button></div>
            <div class="grid grid-cols-3 -m-1 [&>*]:m-1">
            <button v-for="option in winGoColorOptions" :key="option.value" class="color-option" :class="`color-${option.value}`" type="button" :disabled="!game.canBet" @click="openWinGoBet('color', option.value)">
              {{ gameLabel(option.label) }}<small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
            </button>
            </div>
            <p class="bet-category-note">{{ t('0号为红紫组合色，5号为绿紫组合色') }}</p>
            <div v-if="winGoPlacedColorBets.length" class="placed-bet-list">
              <div v-for="bet in winGoPlacedColorBets" :key="bet.id" class="placed-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></div>
            </div>
            <div v-if="winGoPendingColorBets.length" class="placed-bet-list pending-bet-list">
              <div v-for="bet in winGoPendingColorBets" :key="bet.id" class="placed-bet-row pending-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong><button class="placed-bet-remove" type="button" :aria-label="t('取消')" @click="removePendingWinGoBet(bet)">×</button></div>
            </div>
          </div>
          <div class="bet-category mt-3">
            <div class="bet-category-title"><strong>{{ t('幸运数字') }}</strong><button class="category-action" type="button" :disabled="!game.canBet" @click="openWinGoBet('number')">＋ {{ t('继续下注') }}</button></div>
            <div class="mt-2 grid grid-cols-5 -m-1 [&>*]:m-1 rounded-3 bg-#07182b p-2">
              <button v-for="option in winGoNumberOptions" :key="option.value" class="number-option" type="button" :disabled="!game.canBet" @click="openWinGoBet('number', option.value)">
                <img :src="ballImages[Number(option.value)]" :alt="option.value" />
                <small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
              </button>
            </div>
            <div v-if="winGoPlacedNumberBets.length" class="placed-bet-list">
              <div v-for="bet in winGoPlacedNumberBets" :key="bet.id" class="placed-bet-row space-x-2"><img class="placed-bet-ball shrink-0" :src="bet.image" :alt="gameLabel(bet.label)" /><span class="placed-bet-info"><span class="placed-bet-label">{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></span></div>
            </div>
            <div v-if="winGoPendingNumberBets.length" class="placed-bet-list pending-bet-list">
              <div v-for="bet in winGoPendingNumberBets" :key="bet.id" class="placed-bet-row pending-bet-row space-x-2"><img class="placed-bet-ball shrink-0" :src="bet.image" :alt="gameLabel(bet.label)" /><span class="placed-bet-info"><span class="placed-bet-label">{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></span><button class="placed-bet-remove" type="button" :aria-label="t('取消')" @click="removePendingWinGoBet(bet)">×</button></div>
            </div>
          </div>
          <div class="bet-category mt-3">
            <div class="bet-category-title"><strong>{{ t('大小单双') }}</strong><button class="category-action" type="button" :disabled="!game.canBet" @click="openWinGoBet('size')">＋ {{ t('继续下注') }}</button></div>
            <div class="mt-2 grid grid-cols-4 -m-1 [&>*]:m-1">
              <button v-for="option in winGoSizeOptions" :key="option.value" class="size-option" :class="`size-${option.value}`" type="button" :disabled="!game.canBet" @click="openWinGoBet('size', option.value)">
                {{ gameLabel(option.label) }}<small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
              </button>
            </div>
            <div v-if="winGoPlacedSizeBets.length" class="placed-bet-list">
              <div v-for="bet in winGoPlacedSizeBets" :key="bet.id" class="placed-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></div>
            </div>
            <div v-if="winGoPendingSizeBets.length" class="placed-bet-list pending-bet-list">
              <div v-for="bet in winGoPendingSizeBets" :key="bet.id" class="placed-bet-row pending-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong><button class="placed-bet-remove" type="button" :aria-label="t('取消')" @click="removePendingWinGoBet(bet)">×</button></div>
            </div>
          </div>
          <div class="win-go-total mt-3"><span>{{ t('本局下注') }}</span><strong>{{ winGoTotalBet }} {{ unit }}</strong></div>
        </div>
        <div v-else-if="config.kind === 'k3'" class="k3-bet-layout mt-4">
          <div class="k3-bet-group">
            <div class="k3-group-heading"><div><strong>{{ t('大小单双') }}</strong></div><button class="category-action" type="button" :disabled="!game.canBet" @click="openK3Bet('quick')">＋ {{ t('继续下注') }}</button></div>
            <div class="quick-bet-grid">
              <button v-for="option in k3QuickOptions" :key="option.value" class="quick-bet-option" :class="`quick-${option.value}`" type="button" :disabled="!game.canBet" @click="openK3Bet('quick', option.value)">
                <strong>{{ gameLabel(option.label) }}</strong><small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
              </button>
            </div>
            <div v-if="k3PlacedByCategory(['quick']).length" class="placed-bet-list"><div v-for="bet in k3PlacedByCategory(['quick'])" :key="bet.id" class="placed-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></div></div>
            <div v-if="k3QuickPendingBets.length" class="placed-bet-list pending-bet-list"><div v-for="bet in k3QuickPendingBets" :key="bet.id" class="placed-bet-row pending-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong><button class="placed-bet-remove" type="button" :aria-label="t('取消')" @click="removePendingK3Bet(bet)">×</button></div></div>
          </div>
          <div class="k3-bet-group">
            <div class="k3-group-heading"><div><strong>{{ t('和值') }}</strong><span>{{ t('不同点数对应不同赔率') }}</span></div><button class="category-action" type="button" :disabled="!game.canBet" @click="openK3Bet('sum')">＋ {{ t('继续下注') }}</button></div>
            <div class="sum-grid"><button v-for="option in k3SumOptions" :key="option.value" class="sum-option" type="button" :disabled="!game.canBet" @click="openK3Bet('sum', option.value)"><strong>{{ gameLabel(option.label) }}</strong><small>{{ option.odds ? `${option.odds}x` : '—' }}</small></button></div>
            <div v-if="k3PlacedByCategory(['sum']).length" class="placed-bet-list"><div v-for="bet in k3PlacedByCategory(['sum'])" :key="bet.id" class="placed-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></div></div>
            <div v-if="k3SumPendingBets.length" class="placed-bet-list pending-bet-list"><div v-for="bet in k3SumPendingBets" :key="bet.id" class="placed-bet-row pending-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong><button class="placed-bet-remove" type="button" :aria-label="t('取消')" @click="removePendingK3Bet(bet)">×</button></div></div>
          </div>
          <div v-for="section in k3SpecialSections" :key="section.key" class="k3-bet-group">
            <div class="k3-group-heading"><div><strong>{{ t(section.title) }}</strong></div><button class="category-action" type="button" :disabled="!game.canBet" @click="openK3Bet(section.key)">＋ {{ t('继续下注') }}</button></div>
            <div class="combo-grid"><button v-for="option in section.options" :key="option.value" class="combo-option" type="button" :disabled="!game.canBet" @click="openK3Bet(section.key, option.value)"><strong>{{ gameLabel(option.label) }}</strong><small>{{ option.odds ? `${option.odds}x` : '—' }}</small></button></div>
            <div v-if="k3PlacedByCategory(section.categories).length" class="placed-bet-list"><div v-for="bet in k3PlacedByCategory(section.categories)" :key="bet.id" class="placed-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong></div></div>
            <div v-if="k3PendingByCategory(section.categories).length" class="placed-bet-list pending-bet-list"><div v-for="bet in k3PendingByCategory(section.categories)" :key="bet.id" class="placed-bet-row pending-bet-row"><span>{{ gameLabel(bet.label) }} · {{ bet.odds }}x</span><strong>{{ bet.amount }} {{ unit }}</strong><button class="placed-bet-remove" type="button" :aria-label="t('取消')" @click="removePendingK3Bet(bet)">×</button></div></div>
          </div>
          <div v-if="k3PlacedBets.length" class="k3-placed-note"><span>{{ t('已确认下注') }}</span><strong>{{ k3PlacedTotal }} {{ unit }}</strong></div>
        </div>
        <div v-if="pending.length" class="win-go-total mt-3"><span>{{ t('待提交合计') }}</span><strong>{{ sum(pending) }} {{ unit }}</strong></div>
        <p v-if="slipRisk" class="text-3 text-#c5d0dc">{{ t('最多可拿回') }} {{ formatStake(slipRisk.maxPayout, decimals) }} {{ unit }}</p>
        <p v-if="slipRisk && slipRisk.worst.sub(slipRisk.total).gt(game.state.liquidity)" class="text-3 text-#f7c95d">{{ t('注单可能超过庄家额度，提交前将试算') }}</p>
        <button class="niu-button mt-4 w-full" type="button" :disabled="game.state.busy || (game.account ? !pending.length || !game.canBet : false)" @click="handlePrimaryAction">
          {{ t(game.state.busy ? '处理中' : !game.account ? '连接钱包' : !game.canBet ? '等待下一局' : '确认下注') }}
        </button>
      </section>

      <HouseGameHistory :game="game" />

    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ethers } from 'ethers';
import { useGameLabel } from '@/composables/useGameLabel';
import { useRoute, useRouter } from 'vue-router';
import { popupController, show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import HouseRoundBar from '@/components/HouseRoundBar/index.vue';
import HouseGameNotices from '@/components/HouseGameNotices/index.vue';
import HouseGameWallet from '@/components/HouseGameWallet/index.vue';
import HouseGameHistory from '@/components/HouseGameHistory/index.vue';
import { useHouseGame } from '@/composables/useHouseGame';
import { useHouseDraw } from '@/composables/useHouseDraw';
import { useHouseGameAudio } from '@/composables/useHouseGameAudio';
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
const router = useRouter();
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
function openBet(category: BetCategory | 'special', options: DemoOption[], initialValue?: string) {
  if (!game.canBet) return;
  prepareAudio();
  const token = game.state.token;
  const kind = game.state.kind;
  const roundId = game.state.round?.id;
  const account = game.account;
  void show_popup('winGoBet', {
    props: { category: category === 'quick' ? 'size' : category === 'sum' ? 'k3-sum' : category === 'streaks' || category === 'different' || category === 'special' ? 'k3-combo' : category,
      options: options.map(option => ({ ...option, image: category === 'number' ? ballImages[Number(option.value)] : undefined })), currentValue: initialValue, unit: unit.value, decimals: decimals.value, quote: game.quote },
    ui: { mode: 'center', header: { title: t('选择下注') }, closeButton: { visible: true } },
    callback: (code, data) => {
      if (code !== 1 || !data || typeof data !== 'object' || !game.canBet || token !== game.state.token || kind !== game.state.kind || roundId !== game.state.round?.id || account !== game.account) return;
      const payload = data as { value: string; amount: string };
      const option = options.find(item => item.value === payload.value);
      if (!option || !/^\d+(\.\d+)?$/.test(String(payload.amount))) return;
      const old = pending.value.find(item => item.value === option.value);
      const amount = ethers.utils.parseUnits(String(payload.amount), decimals.value);
      if (old) old.amount = ethers.utils.formatUnits(ethers.utils.parseUnits(old.amount, decimals.value).add(amount), decimals.value);
      else pending.value.push({ ...option, id: option.value, amount: String(payload.amount), category: categoryFor(option.value), image: category === 'number' ? ballImages[Number(option.value)] : undefined });
    },
  });
}
function openWinGoBet(category: WinGoCategory, initialValue?: string) { openBet(category, category === 'color' ? winGoColorOptions.value : category === 'number' ? winGoNumberOptions.value : winGoSizeOptions.value, initialValue); }
function openK3Bet(category: K3Category | 'special', initialValue?: string) { openBet(category, category === 'quick' ? k3QuickOptions.value : category === 'sum' ? k3SumOptions.value : category === 'special' ? k3SpecialSections.value[0]!.options : category === 'streaks' ? [...k3PairOptions.value, ...k3TripleOptions.value, ...k3StraightOptions.value] : k3Different3Options.value, initialValue); }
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
  void popupController.closeByName('winGoBet', { immediate: true });
});
</script>

<style scoped>
.result-stage { display: flex; min-height: 5.5rem; align-items: center; justify-content: center; border-radius: 1rem; background: radial-gradient(circle, rgb(247 201 93 / 12%), rgb(17 26 38 / 65%)); box-shadow: inset 0 0 0 1px rgb(198 157 79 / 14%), inset 0 -22px 38px rgb(3 12 24 / 32%); }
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
.k3-bet-layout { display: grid; gap: .75rem; }
.k3-bet-group { border: 1px solid rgb(141 168 199 / 14%); border-radius: .9rem; background: linear-gradient(145deg, rgb(7 24 43 / 94%), rgb(12 41 72 / 70%)); padding: .75rem; }
.k3-group-heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: .65rem; }
.k3-group-heading > div { display: grid; gap: .16rem; }
.k3-group-heading strong { color: #f7c95d; font-size: .95rem; }
.k3-group-heading span { color: rgb(255 255 255 / 42%); font-size: .68rem; }
.k3-group-heading > small { border-radius: 999px; background: rgb(247 201 93 / 12%); padding: .25rem .5rem; color: #f7c95d; font-size: .68rem; font-weight: 800; }
.quick-bet-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .45rem; }
.quick-bet-option { min-height: 3.5rem; border: 1px solid transparent; border-radius: .7rem; color: #fff; font-size: .88rem; font-weight: 800; transition: transform 160ms ease, box-shadow 160ms ease; }
.quick-bet-option small { display: block; margin-top: .15rem; color: rgb(255 255 255 / 65%); font-size: .67rem; }
.sum-option small, .combo-option small { display: block; margin-top: .15rem; color: #e0bd72; font-size: .67rem; }
.quick-big { background: linear-gradient(160deg, #b78348, #76512f); } .quick-small { background: linear-gradient(160deg, #426c9b, #294a70); }
.quick-odd { background: linear-gradient(160deg, #88566d, #56384e); } .quick-even { background: linear-gradient(160deg, #477d79, #2a514f); }
.quick-bet-option.selected, .sum-option.selected { border-color: #ffe28a; box-shadow: 0 0 0 2px rgb(255 226 138 / 22%), 0 8px 16px rgb(0 0 0 / 18%); transform: translateY(-1px); }
.sum-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .38rem; }
.sum-option, .combo-option { min-height: 3.1rem; border: 1px solid rgb(141 168 199 / 22%); border-radius: .55rem; background: #07182b; color: #f8f0de; }
.sum-option strong, .combo-option strong { color: rgb(255 255 255 / 88%); font-size: .95rem; }
.sum-option.selected strong, .combo-option.selected strong { color: #ffe28a; }
.combo-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .38rem; }
.combo-option:disabled { cursor: not-allowed; opacity: .55; }
.k3-placed-note { display: flex; align-items: center; justify-content: space-between; border: 1px solid rgb(112 214 163 / 22%); border-radius: .7rem; background: rgb(112 214 163 / 7%); padding: .65rem .75rem; color: rgb(255 255 255 / 62%); font-size: .78rem; }
.k3-placed-note strong { color: #70d6a3; }
.color-option, .size-option { min-height: 3rem; border: 1px solid transparent; border-radius: 999px; color: #fff; font-size: 1.05rem; font-weight: 900; text-shadow: 0 1px 2px rgb(0 0 0 / 25%); }
.color-option small, .size-option small { display: block; margin-top: .15rem; font-size: .8rem; font-weight: 700; opacity: .9; }
.color-red { background: #d45658; } .color-green { background: #45b277; } .color-violet { background: #b476e3; }
.size-big { background: linear-gradient(180deg, #ffde78, #ffc25c); color: #713831; } .size-small { background: linear-gradient(180deg, #8bbaff, #6da7f4); }
.size-odd { background: linear-gradient(180deg, #ef8f8f, #d85d68); } .size-even { background: linear-gradient(180deg, #8bd4ba, #45b277); }
.color-option.selected, .size-option.selected { border-color: #fde170; box-shadow: 0 0 0 2px rgb(253 225 112 / 35%); transform: translateY(-1px); }
.number-option { display: grid; min-width: 0; place-items: center; row-gap: .2rem; border: 1px solid transparent; border-radius: .5rem; background: transparent; padding: .15rem 0 .35rem; }
.number-option img { width: 100%; max-width: 3.4rem; transition: transform 180ms ease, filter 180ms ease; }
.number-option small { margin-top: 0; color: rgb(255 255 255 / 72%); font-size: .8rem; font-weight: 700; line-height: 1; }
.number-option.selected { border-color: #fde170; background: rgb(253 225 112 / 15%); }
.number-option.selected img { transform: scale(1.08); filter: drop-shadow(0 0 8px rgb(253 225 112 / 65%)); }
.number-option:disabled, .color-option:disabled, .size-option:disabled { cursor: not-allowed; opacity: .58; }
.bet-panel { border: 1px solid rgb(247 201 93 / 25%); border-radius: .75rem; background: rgb(247 201 93 / 5%); padding: .75rem; }
.bet-category { border-radius: .75rem; background: rgb(17 26 38 / 72%); padding: .7rem; }
.bet-category-title { display: flex; align-items: center; justify-content: space-between; gap: .75rem; margin-bottom: .6rem; color: #f7c95d; font-size: .95rem; }
.bet-category-title span { color: rgb(255 255 255 / 42%); font-size: .7rem; font-weight: 400; }
.category-action { display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; white-space: nowrap; border: 0; border-radius: 999px; background: rgb(247 201 93 / 12%); color: #f7c95d; font-size: .72rem; padding: .35rem .6rem; }
.category-action:disabled { cursor: not-allowed; opacity: .5; }
.bet-category-note { margin: .45rem 0 0; color: rgb(255 255 255 / 42%); font-size: .7rem; }
.placed-bet-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .35rem; margin-top: .55rem; container-type: inline-size; }
.placed-bet-row { display: flex; align-items: center; justify-content: space-between; gap: .35rem; min-height: 1.8rem; border: 1px solid rgb(247 201 93 / 18%); border-radius: .5rem; background: linear-gradient(90deg, rgb(247 201 93 / 10%), rgb(17 26 38 / 80%)); padding: .25rem .35rem .25rem .45rem; color: rgb(255 255 255 / 78%); font-size: .7rem; }
.placed-bet-row strong { color: #f7c95d; white-space: nowrap; font-size: .7rem; }
.placed-bet-row strong small { color: rgb(255 255 255 / 60%); font-size: .65rem; }
.pending-bet-row { border-style: dashed; border-color: rgb(247 201 93 / 45%); }
.placed-bet-remove { display: grid; width: 1.2rem; height: 1.2rem; flex: 0 0 auto; place-items: center; border: 0; border-radius: 50%; background: rgb(255 255 255 / 10%); color: rgb(255 255 255 / 62%); font-size: .95rem; line-height: 1; }
.placed-bet-remove:hover { background: rgb(239 123 123 / 22%); color: #ef7b7b; }
.placed-bet-ball { width: 1.65rem; height: 1.65rem; object-fit: contain; }
/* 球图与文字的间距交给 space-x-2，避免再叠一层 column-gap。 */
.placed-bet-row:has(.placed-bet-ball) { column-gap: 0; }
.placed-bet-info { display: flex; min-width: 0; flex: 1 1 auto; align-items: center; justify-content: space-between; gap: .35rem; }
.placed-bet-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 【补充说明】幸运数字注单含球图，两列卡片在窄屏放不下一行：玩法与金额改为上下两行，球图加大到两行高并竖向居中。 */
@container (max-width: 360px) {
  .placed-bet-info { flex-direction: column; align-items: flex-start; justify-content: center; gap: .1rem; }
  .placed-bet-ball { width: 2.15rem; height: 2.15rem; }
}
.win-go-total { display: flex; align-items: center; justify-content: space-between; border-top: 1px solid rgb(255 255 255 / 8%); padding: .7rem .2rem 0; color: rgb(255 255 255 / 58%); font-size: .8rem; }
.win-go-total strong { color: #f7c95d; font-size: 1rem; }
.quick-bet-option:disabled, .sum-option:disabled { cursor: not-allowed; opacity: .55; }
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
