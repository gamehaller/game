<template>
  <!-- 【补充说明】整个画面就是牌桌（与九点半同一套）：绒布铺满全屏，页首、牌局与底栏都直接压在桌面上。 -->
  <section class="niu-game-screen" :style="feltScreenStyle()" @pointerdown.capture="prepareAudio()" @keydown.capture="prepareAudio()">
    <header class="niu-game-header">
      <GameBackButton />
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t('二十一点') }}</h1>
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
        【补充说明】牌局本体从桌面区顶端排起、各区高度固定：提醒出现或消失、换阶段时，两手牌都不会上下跳。
        局号与倒计时那一行常驻（h-6）；点数签放在牌排正下方（pb-7 先留好位置）。
      -->
      <section class="relative flex justify-center flex-1 flex-col pb-2 pt-[clamp(.25rem,3vh,2rem)]" :aria-label="t('二十一点')">
        <div class="mb-2 h-6 flex items-center justify-center space-x-2">
          <span v-if="game.state.roundId" class="text-3 tabular-nums text-#e0bd72/70">#{{ game.state.roundId }}</span>
          <!-- 决定与结算都有期限，过了判输本金、不退款，所以倒数要一直看得到。 -->
          <span
            v-if="countdownText"
            role="timer"
            class="inline-flex shrink-0 items-center border border-#c69d4f/45 rounded-full border-solid bg-#0a2340/70 px-2.5 py-0.5 text-3 font-800 tabular-nums text-#f0dfae"
            :aria-label="`${t(phase === BJ_PHASE.PlayerTurn ? '决定剩余' : '结算剩余')} ${countdownText}`"
          >
            <span class="i-mdi:timer-outline mr-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{{ countdownText }}</span>
          </span>
        </div>

        <div class="flex items-center justify-center"><span class="felt-print">{{ t('庄家') }}</span></div>
        <!-- 庄家没有暗牌：玩家回合只有一张明牌，照原型多画一张背面；开局前摆两张淡淡的背面占位。 -->
        <div class="relative mt-1 flex min-h-28 items-center justify-center pb-7" :aria-label="t('庄家')">
          <div class="flex flex-wrap items-center justify-center [&>*]:m-1">
            <GameCard v-for="(card, index) in dealerCards" :key="`dealer-${index}-${card}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" :card="cardFace(card)" back-design="poker" />
            <GameCard v-if="showDealerBack" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" back back-design="poker" />
            <template v-if="!game.state.roundId">
              <GameCard v-for="index in 2" :key="`dealer-idle-${index}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" back back-design="poker" />
            </template>
          </div>
          <span v-if="dealerCards.length > 1 || settledPhase" class="hand-score-pill" :class="{ 'hand-score-pill--top': (game.state.table?.dealerPoints ?? 0) === 21 }">{{ game.state.table?.dealerPoints ?? 0 }} {{ t('点') }}</span>
        </div>

        <!-- 中央区固定高度：状态文案与结果铭牌在这里换，不会把下方的牌推上推下。 -->
        <div class="relative my-2 h-24 flex flex-col items-center justify-center text-center" role="status" aria-live="polite">
          <span v-if="!game.state.roundId" class="felt-print felt-print--light">{{ t('庄') }} VS {{ t('闲') }}</span>
          <span v-else-if="phase === BJ_PHASE.Drawing" class="text-4 font-800 text-#f0dfae">{{ t('正在发牌') }}</span>
          <span v-else-if="phase === BJ_PHASE.PlayerTurn" class="text-4 font-800 text-#f0dfae">{{ t('请选择要牌或停牌') }}</span>
          <span v-else-if="phase === BJ_PHASE.Settleable" class="nt-emboss border border-solid rounded-[0.7rem] px-4 py-2 text-4.5 font-900" :class="resultChipClass">{{ t(outcomeLabel) }} · {{ t('结算中') }}</span>
          <span v-else-if="phase === BJ_PHASE.Expired" class="nt-emboss border border-#ef9b9b/50 rounded-[0.7rem] border-solid bg-[linear-gradient(180deg,#5a1d1d,#361010)] px-4 py-2 text-4.5 font-900 text-#ffb3b3">{{ t('逾时判输') }}</span>
          <div v-else-if="phase === BJ_PHASE.Settled" class="nt-emboss max-w-full border border-solid rounded-[0.7rem] px-4 py-2 text-4.5 font-900" :class="resultChipClass">
            <span class="block">{{ t(outcomeLabel) }}</span>
            <span v-if="netText" class="mt-1 block break-all text-4 tabular-nums">{{ netText }}</span>
          </div>
        </div>

        <div class="relative flex min-h-28 items-center justify-center pb-7" :aria-label="t('玩家')">
          <div class="flex flex-wrap items-center justify-center [&>*]:m-1">
            <GameCard v-for="(card, index) in playerCards" :key="`player-${index}-${card}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" :card="cardFace(card)" back-design="poker" />
            <template v-if="!playerCards.length && phase === BJ_PHASE.Drawing">
              <GameCard v-for="index in 2" :key="`player-back-${index}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" back back-design="poker" />
            </template>
            <template v-if="!game.state.roundId">
              <GameCard v-for="index in 2" :key="`player-idle-${index}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" back back-design="poker" />
            </template>
          </div>
          <span v-if="playerCards.length" class="hand-score-pill" :class="{ 'hand-score-pill--top': (game.state.table?.playerPoints ?? 0) === 21 }">
            {{ game.state.table?.playerPoints ?? 0 }} {{ t('点') }}<template v-if="game.state.table?.playerSoft && (game.state.table?.playerPoints ?? 0) < 21"> · {{ t('软牌') }}</template>
          </span>
        </div>
        <div class="mt-2.5 flex items-center justify-center"><span class="felt-print">{{ t('玩家') }}</span></div>
        <!-- 庄家抽水不为 0 才出现：赢了实拿多少（已扣抽水）与费率；和局不抽。 -->
        <p v-if="houseRakeText" class="m-0 mt-2 text-center text-3 leading-5 tabular-nums text-#e0bd72/70">{{ houseRakeText }}</p>
      </section>

      <!-- 提醒区：只在有事时出现，没事不留空盒子。 -->
      <div v-if="hasNotice" class="mt-3 space-y-2">
        <p v-if="game.state.limits.paused" class="notice notice-warn"><span class="i-mdi:pause-circle-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('游戏暂停中，暂不接受新局') }}</span></p>
        <!-- 名单只挡开局：进行中那一局照常要牌 / 停牌 / 结算 / 领取。 -->
        <p v-if="!game.state.limits.canPlay" class="notice notice-warn"><span class="i-mdi:account-cancel-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('此账号暂时不能玩这款游戏') }}</span></p>
        <p v-if="game.houseBlocked" class="notice notice-warn"><span class="i-mdi:bank-off-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('庄家资金不足，暂时无法用此代币开局') }}</span></p>
        <p v-if="game.inProgress" class="notice" :class="game.state.shadow?.blocked ? 'notice-warn' : 'notice-info'">
          <span class="i-mdi:alert-outline notice-icon" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            {{ t('牌局进行中请勿关闭页面超过期限判输本金') }}
            <span v-if="game.state.shadow?.blocked" class="mt-1 block">{{ t('游戏手续费不足，自动结算已暂停') }}</span>
          </span>
        </p>
        <button v-if="game.state.signatureRefused" class="niu-button w-full" type="button" :disabled="game.state.busy" @click="game.signShadow()">{{ t('确认签章') }}</button>
        <p v-if="game.state.error" class="notice notice-error" role="alert">
          <span class="i-mdi:alert-circle-outline notice-icon" aria-hidden="true" />
          <span class="min-w-0 flex-1 break-words">{{ te(game.state.error) ? t(game.state.error) : game.state.error }}
            <button class="border-none bg-transparent text-#f7c95d underline" type="button" @click="game.refresh()">{{ t('重试') }}</button>
          </span>
        </p>
      </div>
      <!-- 暂存款是「有钱待拿」，不收进抽屉，出现就放在提醒下方。 -->
      <div v-if="game.state.withdrawals.length" class="mt-3 flex flex-col space-y-2">
        <button v-for="row in game.state.withdrawals" :key="row.token" class="nt-rail-button min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d disabled:cursor-not-allowed disabled:opacity-50" type="button" :disabled="game.state.busy" @click="game.withdraw(row.token)">{{ t('提领暂存款') }} {{ formatStake(row.amount, row.decimals) }} {{ row.symbol }}</button>
      </div>
    </div>

    <!-- 下注底栏（共用 GameBetBar）：上行叠筹码，下行「设置」打开下注设置与主操作；玩家回合换成要牌 / 停牌。 -->
    <GameBetBar
      :chips="betChips"
      :counts="chipCounts"
      :amount="betAmount"
      :unit="unit"
      :tokens="fieldTokens"
      :token="game.state.token"
      :token-locked="game.handOpen || game.state.busy"
      @token="token => (game.state.token = token)"
      :caption="`${t('押注范围')} ${game.limitText}`"
      :can-clear="Number(betAmount || 0) > 0"
      :locked="game.handOpen || game.state.busy"
      :chip-disabled="chip => (chipCounts[chip] ?? 0) >= MAX_CHIPS_PER_DENOMINATION"
      @chip="stepChip"
      @clear="clearChips"
      @more="openBetSheet"
    >
      <!-- 只有玩家回合才启用要牌 / 停牌；发牌中（同一个区块还没有牌）一定要停用。 -->
      <template v-if="phase === BJ_PHASE.PlayerTurn">
        <button class="bet-bar-primary" type="button" :disabled="!game.canAct" :aria-busy="game.state.acting === 'hit'" @click="game.act('hit')">{{ t(game.state.acting === 'hit' ? '处理中' : '要牌') }}</button>
        <button class="bet-bar-secondary" type="button" :disabled="!game.canAct" :aria-busy="game.state.acting === 'stand'" @click="game.act('stand')">{{ t(game.state.acting === 'stand' ? '处理中' : '停牌') }}</button>
      </template>
      <!-- 游戏钱包不能用或手续费不足时的退路：用主钱包结算。 -->
      <button v-else-if="canSettleByMain" class="bet-bar-secondary" type="button" :disabled="game.state.busy" @click="game.settleByMain()">{{ t('用主钱包结算') }}</button>
      <button v-else class="bet-bar-primary" type="button" :disabled="startDisabled" @click="onStart">{{ t(startLabel) }}</button>
    </GameBetBar>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import GameCard from '@/components/GameCard/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import BlackjackHistory from '@/components/BlackjackHistory/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import { useSoundStore } from '@/store';
import { useBlackjackGame } from '@/composables/useBlackjackGame';
import { BJ_PHASE } from '@/type/blackjack';
import { blackjackCardFace } from '@/web3/blackjack/contract';
import { formatStake } from '@/web3/houseGame/rules';
import { netPayout, rakePercentText } from '@/web3/houseRake';
import { createGameAudioController, feltScreenStyle, GAME_AUDIO_UNLOCK_URL, GAME_AUDIO_URLS, loadMp3 } from '@/utils';

const { t, te } = useI18n();
const soundStore = useSoundStore();
const game = useBlackjackGame();
/**
 * 庄家抽水（结算时扣，只抽净利）：一般赢拿回 2 × 押注、天生 21 点拿回 2.5 × 押注，各扣「(拿回 − 押注) × 费率」。
 * 开局后合约用锁定的 rakeBpsOf(id)，派彩以链上结果为准（已是净额）。
 */
const houseRakeText = computed(() => {
  const bps = game.state.limits.rakeBps;
  if (!bps) return '';
  const note = t('已扣庄家抽水{rate}%（只抽赢的净利）', { rate: rakePercentText(bps) });
  let stake: ethers.BigNumber;
  try { stake = ethers.utils.parseUnits(betAmount.value || '0', game.decimals); } catch { return note; }
  if (stake.isZero()) return note;
  const win = formatStake(netPayout(bps, stake, stake.mul(2)), game.decimals);
  const blackjack = formatStake(netPayout(bps, stake, stake.mul(5).div(2)), game.decimals);
  return `${t('中奖拿回')} ${win}（${t('黑杰克')} ${blackjack}） · ${note}`;
});
const betChips = ['1', '5', '10', '50'] as const;
/** 单一面额最多 20 枚：与九点半一致，角标与合计才不会失控。 */
const MAX_CHIPS_PER_DENOMINATION = 20;
/** 底栏筹码组注结果（面额 -> 枚数）；一进来默认一枚最小注，表单就是可下注状态。 */
const chipCounts = ref<Record<string, number>>({ '1': 1 });
const betAmount = ref('1');
const OUTCOME_KEYS = ['待结算', '你赢了', '黑杰克', '和局', '你输了', '逾时判输'] as const;

const phase = computed(() => game.phase);
const settledPhase = computed(() => phase.value >= BJ_PHASE.Settleable);
const playerCards = computed(() => game.state.table?.playerCards ?? []);
const dealerCards = computed(() => game.state.table?.dealerCards ?? []);
/** 庄家没有暗牌：玩家回合只有一张明牌，照原型补一张背面当未知牌。 */
const showDealerBack = computed(() => Boolean(game.state.roundId)
  && (phase.value === BJ_PHASE.Drawing || phase.value === BJ_PHASE.PlayerTurn || (phase.value === BJ_PHASE.Expired && dealerCards.value.length <= 1)));
const outcomeLabel = computed(() => OUTCOME_KEYS[game.state.table?.outcome ?? 0] ?? '待结算');
/** 结算铭牌：赢用深绿、输用深红、和局与结算中用金棕，与九点半同一套。 */
const resultChipClass = computed(() => {
  const outcome = game.state.table?.outcome ?? 0;
  if (outcome === 1 || outcome === 2) return 'border-#8fe3b5/55 bg-[linear-gradient(180deg,#14543a,#0a3324)] text-#9ff0c4';
  if (outcome === 4 || outcome === 5) return 'border-#ef9b9b/50 bg-[linear-gradient(180deg,#5a1d1d,#361010)] text-#ffb3b3';
  return 'border-#c69d4f/60 bg-[linear-gradient(180deg,#6a5121,#3a2a12)] text-#ffe9b0';
});
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
const netText = computed(() => {
  const round = game.state.round;
  if (!round) return '';
  const net = ethers.BigNumber.from(round.payout).sub(round.amount);
  if (net.isZero()) return '';
  return `${net.isNegative() ? '−' : '+'}${formatStake(net.abs(), game.tokenDecimals(round.token))} ${game.tokenLabel(round.token)}`;
});
const countdownText = computed(() => {
  const seconds = game.state.secondsLeft;
  if (seconds === null || !game.inProgress) return '';
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
});
const startDisabled = computed(() => {
  if (!game.account) return game.state.busy;
  if (game.state.signatureRefused) return game.state.busy;
  return !game.canStart;
});
const startLabel = computed(() => {
  if (game.state.busy) return '处理中';
  if (!game.account) return '连接钱包';
  if (game.state.signatureRefused) return '确认签章';
  if (phase.value === BJ_PHASE.Drawing) return '正在发牌';
  if (phase.value === BJ_PHASE.Settleable || phase.value === BJ_PHASE.Expired) return '结算中';
  if (game.state.limits.paused) return '游戏暂停中';
  if (!game.state.limits.canPlay) return '此账号暂时不能玩这款游戏';
  if (game.houseBlocked) return '庄家资金不足';
  return game.state.roundId ? '再来一局' : '开始牌局';
});
/** 自动结算被手续费挡住时才提供主钱包结算，不要常驻一颗多余的按钮。 */
const canSettleByMain = computed(() => (phase.value === BJ_PHASE.Settleable || phase.value === BJ_PHASE.Expired)
  && (game.state.shadow?.blocked || !game.state.shadow));
const hasNotice = computed(() => Boolean(game.state.limits.paused || !game.state.limits.canPlay
  || game.houseBlocked || game.inProgress || game.state.signatureRefused || game.state.error));

const isMuted = computed(() => soundStore.muted);
const gameAudio = createGameAudioController({
  getSettings: () => soundStore.$state,
  getComparison: () => {
    const outcome = game.state.table?.outcome ?? 0;
    return outcome === 1 || outcome === 2 ? 1 : outcome === 4 || outcome === 5 ? -1 : 0;
  },
  outcomeAudio: (_mode, result) => result === 0 ? undefined : loadMp3(result > 0 ? 'success_02' : 'failure_01'),
  outcomeAudioInAllModes: true,
  speechLines: () => ({ dealing: '', reveal: '', settlement: () => '' }),
});
gameAudio.preloadAudio(GAME_AUDIO_URLS);

function cardFace(card: number) { return blackjackCardFace(card); }
/** 抽屉用的代币清单。 */
const fieldTokens = computed(() => game.state.tokens.map(token => ({
  address: token.address,
  label: token.label,
  balance: balanceText(token.address),
})));
function balanceText(address: string): string {
  if (!game.account) return `${t('余额')} —`;
  const amount = game.state.tokenBalances[address.toLowerCase()];
  return amount === null || amount === undefined ? `${t('余额')} …` : `${t('余额')} ${amount}`;
}
/** 底栏筹码：点一下叠一枚；下注额始终由枚数算出，避免两份真相。 */
function stepChip(denomination: string) {
  const counts = { ...chipCounts.value, [denomination]: Math.min((chipCounts.value[denomination] ?? 0) + 1, MAX_CHIPS_PER_DENOMINATION) };
  chipCounts.value = counts;
  betAmount.value = String(betChips.reduce((total, value) => total + Number(value) * (counts[value] ?? 0), 0));
}
function clearChips() { chipCounts.value = {}; betAmount.value = '0'; }

const { openBetSheet: showBetSheet, openHistorySheet } = useGameSheets();
/** 下注设置抽屉：代币、自定义金额、押注范围与庄家额度；筹码在底栏上点。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      tokens: fieldTokens.value,
      selectedToken: game.state.token,
      account: game.account,
      amount: betAmount.value,
      unit: unit.value,
      custom: true,
      customValue: Object.keys(chipCounts.value).length ? '' : betAmount.value,
      locked: game.handOpen || game.state.busy,
      notes: [`${t('押注范围')} ${game.limitText}`, `${t('庄家可用额度')} ${formatStake(game.state.limits.available, game.decimals)}`, houseRakeText.value].filter(Boolean),
    }),
    update: (patch) => {
      if (patch.selectedToken !== undefined) game.state.token = patch.selectedToken;
      if (patch.clear) { clearChips(); return; }
      if (patch.amount !== undefined) { chipCounts.value = {}; betAmount.value = patch.amount; }
    },
    connect: () => void game.connect(),
  });
}
function openHistory() { openHistorySheet(BlackjackHistory, () => ({ game })); }
function toggleMute() {
  soundStore.set_item('muted', !soundStore.muted);
  if (!soundStore.muted) prepareAudio(false);
  gameAudio.syncSettings();
}
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'blackjack' }, ui: { header: { title: t('玩法介绍') } } }); }
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在开局时自动补足，这里不放「补足」。 */
function openSettings() { void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } }); }
/**
 * 【补充说明】这一页点过开始或进页时牌局仍在进行，才播发牌、亮牌、结算和末五秒倒数。
 * 使用场景：`playRoundAudio` 判断要不要出声；`onStart` 在点击里打开。
 */
let audioArmed = false;
/** 【补充说明】已播过发牌音的局号；轮询会反复读到同一局。 */
let dealingRoundId = '';
/** 【补充说明】已播过亮牌音的局号；发牌阶段可能被下一次轮询跳过。 */
let revealRoundId = '';
/** 【补充说明】已播过结算音的局号；结算后 activeRoundOf 会归 0，要靠留下的 phase 5 播一次。 */
let resultRoundId = '';
/** 【补充说明】末五秒倒数已经响过的「局号:秒数」，避免同一秒重复响。 */
const countdownTicks = new Set<string>();
/**
 * 【补充说明】在真实点击里恢复 AudioContext，并解锁持久 `<audio>`。
 * 使用场景：牌桌 pointerdown/keydown、开始按钮、取消静音。
 * 使用说明：`silent` 为 true 时只拿播放权限；开始按钮用非静音解锁。已解锁则不再播。
 */
function prepareAudio(silent = true) {
  if (soundStore.muted || !soundStore.effects) return;
  gameAudio.ensureAudio();
  void gameAudio.unlockAudio([GAME_AUDIO_UNLOCK_URL], silent);
}
/**
 * 【补充说明】按当前局号与阶段补齐发牌、亮牌、结算音。
 * 使用场景：`roundId` / `phase` / 手牌张数变化时由 watch 调用。
 * 使用说明：同一局每种阶段只播一次；页面在后台时先不播，回到前台再叫一次。刷新后看到的已结算局不播。
 */
function playRoundAudio() {
  const roundId = game.state.roundId;
  const next = game.phase;
  if (!roundId || document.hidden) return;
  if (!audioArmed) {
    if (next === BJ_PHASE.Drawing || next === BJ_PHASE.PlayerTurn || next === BJ_PHASE.Settleable || next === BJ_PHASE.Expired) audioArmed = true;
    else return;
  }
  if (next === BJ_PHASE.Drawing && dealingRoundId !== roundId) {
    dealingRoundId = roundId;
    gameAudio.playStageSound('dealing');
  }
  const cardsOut = playerCards.value.length > 0 && next !== BJ_PHASE.Drawing && next !== BJ_PHASE.None;
  if (cardsOut && revealRoundId !== roundId) {
    if (dealingRoundId !== roundId) {
      dealingRoundId = roundId;
      gameAudio.playStageSound('dealing');
    }
    revealRoundId = roundId;
    gameAudio.playStageSound('reveal');
  }
  if (next !== BJ_PHASE.Settled || resultRoundId === roundId) return;
  resultRoundId = roundId;
  gameAudio.playStageSound('settlement');
}
async function onStart() {
  prepareAudio(false);
  if (!game.account) { await game.connect(); return; }
  if (game.state.signatureRefused) { await game.signShadow(); return; }
  audioArmed = true;
  gameAudio.stopTransientAudio();
  await game.start(betAmount.value);
}
// 牌局结束时播一次输赢声；phase 回到 5 才算最终结果。
/** 【补充说明】发牌、亮牌、结算都走 `playRoundAudio`，避免只认 phase 从 4 跳到 5。 */
watch(() => [game.state.roundId, game.phase, playerCards.value.length] as const, playRoundAudio);
watch(() => [game.state.roundId, game.state.secondsLeft, game.phase] as const, () => {
  const seconds = game.state.secondsLeft;
  if (!audioArmed || !game.state.roundId || seconds === null || seconds <= 0 || seconds > 5 || document.hidden) return;
  const key = `${game.state.roundId}:${seconds}`;
  if (countdownTicks.has(key)) return;
  countdownTicks.add(key);
  gameAudio.playCountdownSound(seconds);
});
watch(() => [soundStore.muted, soundStore.effects, soundStore.backgroundMusic, soundStore.mode] as const, () => {
  if (soundStore.muted || !soundStore.effects) gameAudio.stopTransientAudio();
  gameAudio.syncSettings();
});
/** 【补充说明】切回前台时补播刚才因为页面隐藏而跳过的阶段音。 */
function onAudioVisibility() { if (!document.hidden) playRoundAudio(); }
onMounted(() => { document.addEventListener('visibilitychange', onAudioVisibility); });
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onAudioVisibility);
  gameAudio.stopAudio();
});
</script>

<style scoped>
.notice { display: flex; align-items: flex-start; gap: .5rem; margin: 0; border-left: 3px solid; border-radius: .5rem; padding: .55rem .75rem; font-size: .78rem; line-height: 1.45; }
.notice-icon { flex: 0 0 auto; width: .95rem; height: .95rem; margin-top: .1rem; }
.notice-info { border-color: rgb(141 168 199 / 55%); background: rgb(10 32 57 / 70%); color: #b9c8d8; }
.notice-warn { border-color: #f0b36a; background: rgb(58 42 18 / 65%); color: #f0b36a; }
.notice-error { border-color: #ef7b7b; background: rgb(58 22 32 / 65%); color: #ef7b7b; }
</style>
