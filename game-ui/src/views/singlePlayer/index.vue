<template>
  <!-- 【补充说明】整个画面就是牌桌（与九点半同一套）：绒布铺满全屏，页首、牌局与底栏都直接压在桌面上。 -->
  <main class="niu-game-screen min-h-0" :style="feltScreenStyle()" @pointerdown.capture="prepareAudio()" @keydown.capture="prepareAudio()">
    <header class="niu-game-header">
      <GameBackButton :back="leaveTable" />
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t('斗牛') }}</h1>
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
        场次与局号那一行常驻；5 连发的战绩条只在 5 连发模式出现（模式进页面就定了，不会中途推动版面）。
      -->
      <section class="relative flex justify-center flex-1 flex-col pb-2 pt-[clamp(.25rem,3vh,2rem)]" :aria-label="t('斗牛')">
        <div class="mb-2 h-6 flex items-center justify-center text-3 tabular-nums text-#e0bd72/70">
          {{ isFiveRound ? t('5连发') : t('单局场') }}<template v-if="game.state.roundId"> · #{{ game.state.roundId }}</template>
        </div>
        <!-- 5 连发的 5 格：每局净输赢，全部结算后显示合计。 -->
        <div v-if="isFiveRound" class="mb-2 h-7 flex items-center justify-center space-x-1.5">
          <span v-for="row in seriesRows" :key="row.id" class="shrink-0 rounded-full px-2.5 py-0.5 text-3 font-800 tabular-nums" :class="row.pending ? 'bg-white/10 text-#c5d0dc' : row.net.isNegative() ? 'bg-#ef7b7b/15 text-#ef7b7b' : 'bg-#70d6a3/15 text-#70d6a3'">{{ row.label }}</span>
          <span v-if="!seriesRows.length" class="text-3 text-#9eafc2">{{ t('等待第一局结果') }}</span>
          <span v-if="seriesTotal" class="pl-1 text-3 font-800 text-#f7c95d">{{ t('合计') }} {{ seriesTotal }}</span>
        </div>

        <div class="flex items-center justify-center"><span class="felt-print">{{ t('庄家') }}</span></div>
        <!-- 组成牛的那 3 张加金框；牌型与倍数放在牌排正下方的点数签里。 -->
        <div class="relative mt-1 flex min-h-26 items-center justify-center pb-7" :aria-label="t('庄家')">
          <div class="flex items-center space-x-1">
            <GameCard
              v-for="(card, index) in seatCards(table?.bankerCards)"
              :key="`banker-${index}`"
              class="h-[clamp(62px,17vw,92px)] w-[clamp(43px,12vw,64px)] shrink-0 rounded-1 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]"
              :class="{ 'card-dealing': phase === NIU_PHASE.Drawing && !dealt, 'card-reveal': dealt, 'bull-card': dealt && isBullCard(table!.banker, index) }"
              :card="card === null ? undefined : cardFace(card)"
              :back="card === null"
            />
          </div>
          <span v-if="dealt" class="hand-score-pill">{{ t(handName(table!.banker)) }} · {{ table!.banker.multiplier }}x</span>
        </div>

        <!-- 中央区固定高度：等待、发牌、结算三种画面在这里换，不会把下方的牌推上推下。 -->
        <div class="pointer-events-none relative my-2 h-32 flex flex-col items-center justify-center text-center">
          <template v-if="!game.state.roundId && !game.state.seriesRunning">
            <span class="felt-print felt-print--light">{{ t('庄') }} VS {{ t('闲') }}</span>
            <p class="m-0 mt-3 text-3 text-#9fb6c9">{{ t(waitingHint) }}</p>
          </template>
          <div v-else-if="phase === NIU_PHASE.Drawing" class="dealing-stage"><div class="dealing-rays" /><div class="dealing-icon">♠</div><span>{{ t('正在发牌') }}</span></div>
          <div v-else class="settlement-copy settlement-stage">
            <span class="settlement-winner text-5 font-900" :class="netClass">{{ t(resultLabel) }}<template v-if="netText"> · {{ netText }}</template></span>
            <!-- 出牌后要在区块 hash 过期前结算，否则没收全部保证金，即使这手牌是赢的。 -->
            <small v-if="settleHint" class="mt-1 block text-3 text-#f0b36a">{{ settleHint }}</small>
          </div>
        </div>

        <div class="relative flex min-h-26 items-center justify-center pb-7" :aria-label="t('我')">
          <div class="flex items-center space-x-1">
            <GameCard
              v-for="(card, index) in seatCards(table?.playerCards)"
              :key="`player-${index}`"
              class="h-[clamp(62px,17vw,92px)] w-[clamp(43px,12vw,64px)] shrink-0 rounded-1 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]"
              :class="{ 'card-dealing': phase === NIU_PHASE.Drawing && !dealt, 'card-reveal': dealt, 'bull-card': dealt && isBullCard(table!.player, index) }"
              :card="card === null ? undefined : cardFace(card)"
              :back="card === null"
            />
          </div>
          <span v-if="dealt" class="hand-score-pill" :class="{ 'hand-score-pill--top': table!.player.bull && table!.player.points === 0 }">{{ t(handName(table!.player)) }} · {{ table!.player.multiplier }}x</span>
        </div>
        <div class="mt-2.5 flex items-center justify-center"><span class="felt-print">{{ t('我') }}</span></div>
        <!-- 庄家抽水不为 0 才出现：赢的派彩依牌型倍率而定，结算时扣净利的费率；输不抽。 -->
        <p v-if="houseRakeText" class="m-0 mt-2 text-center text-3 leading-5 tabular-nums text-#e0bd72/70">{{ houseRakeText }}</p>
      </section>

      <div v-if="hasNotice" class="mt-3 space-y-2">
        <p v-if="game.state.limits.paused" class="notice notice-warn"><span class="i-mdi:pause-circle-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('游戏暂停中，暂不接受新局') }}</span></p>
        <p v-if="!game.state.limits.canPlay" class="notice notice-warn"><span class="i-mdi:account-cancel-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('此账号暂时不能玩这款游戏') }}</span></p>
        <p v-if="game.houseBlocked" class="notice notice-warn"><span class="i-mdi:bank-off-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('庄家资金不足，暂时无法用此代币开局') }}</span></p>
        <p v-if="game.awaitingSettle" class="notice" :class="game.state.shadow?.blocked ? 'notice-warn' : 'notice-info'">
          <span class="i-mdi:alert-outline notice-icon" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            {{ t('等待结算请勿关闭页面逾时没收保证金') }}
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

    <!-- 下注底栏（共用 GameBetBar）：上行叠基本押注，下行「设置」打开下注设置与主操作；玩家实际锁的是保证金，所以合计下方常驻保证金。 -->
    <GameBetBar
      :chips="betChips"
      :counts="chipCounts"
      :amount="betAmount"
      :unit="unit"
      :tokens="fieldTokens"
      :token="game.state.token"
      :token-locked="game.state.seriesRunning || game.state.busy"
      @token="token => (game.state.token = token)"
      :caption="`${t('保证金')} ${depositText}`"
      :can-clear="Number(betAmount || 0) > 0"
      :locked="game.state.seriesRunning || game.state.busy"
      :chip-disabled="chip => (chipCounts[chip] ?? 0) >= MAX_CHIPS_PER_DENOMINATION"
      @chip="stepChip"
      @clear="clearChips"
      @more="openBetSheet"
    >
      <button v-if="game.state.seriesRunning" class="bet-bar-secondary" type="button" @click="game.stopSeries()">{{ t('停止连发') }} ({{ game.state.series.length }}/{{ game.seriesRounds }})</button>
      <!-- 游戏钱包不能用或手续费不足时的退路：用主钱包结算。 -->
      <button v-else-if="canSettleByMain" class="bet-bar-secondary" type="button" :disabled="game.state.busy" @click="game.settleByMain()">{{ t('用主钱包结算') }}</button>
      <button v-else class="bet-bar-primary" type="button" :disabled="startDisabled" @click="onStart"><span v-if="startLabel === '开始'" class="i-mdi:play mr-1 inline-block h-5 w-5 align-[-0.3em]" aria-hidden="true" />{{ t(startLabel) }}</button>
    </GameBetBar>
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ethers } from 'ethers';
import { show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import GameCard from '@/components/GameCard/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import NiuniuHistory from '@/components/NiuniuHistory/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import { useSoundStore } from '@/store';
import { useNiuniuGame } from '@/composables/useNiuniuGame';
import { NIU_DEPOSIT_MULTIPLIER, NIU_PHASE, type NiuHand } from '@/type/niuniu';
import { niuHandName, niuniuCardFace } from '@/web3/niuniu/contract';
import { formatStake } from '@/web3/houseGame/rules';
import { rakePercentText } from '@/web3/houseRake';
import { createGameAudioController, feltScreenStyle, GAME_AUDIO_UNLOCK_URL, GAME_AUDIO_URLS, loadMp3, loadRandomWinAudio } from '@/utils';

const { t, te } = useI18n();
const router = useRouter();
const soundStore = useSoundStore();
const game = useNiuniuGame();
/** 庄家抽水（结算时扣，只抽净利）：斗牛派彩依牌型倍率而定，这里只说明费率；派彩以链上结果为准（已是净额）。 */
const houseRakeText = computed(() => (game.state.limits.rakeBps
  ? t('已扣庄家抽水{rate}%（只抽赢的净利）', { rate: rakePercentText(game.state.limits.rakeBps) }) : ''));
const betChips = ['1', '5', '10', '50'] as const;
/** 单一面额最多 20 枚：与九点半一致，角标与合计才不会失控。 */
const MAX_CHIPS_PER_DENOMINATION = 20;
/** 底栏筹码组注结果（面额 -> 枚数）；一进来默认一枚最小注，表单就是可下注状态。 */
const chipCounts = ref<Record<string, number>>({ '1': 1 });
const betAmount = ref('1');
const OUTCOME_KEYS = ['待结算', '你赢了', '你输了', '逾时没收'] as const;

const isFiveRound = computed(() => router.currentRoute.value.query?.mode === 'series');
const phase = computed(() => game.phase);
const table = computed(() => game.state.table);
const dealt = computed(() => game.dealt);
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
const depositText = computed(() => formatStake(game.depositOf(betAmount.value), game.decimals));
const isMuted = computed(() => soundStore.muted);

/** 没发牌时画 5 张背面，发牌后画真正的牌。 */
function seatCards(cards: number[] | undefined): Array<number | null> {
  if (!cards || cards.length !== 5) return [null, null, null, null, null];
  return cards;
}
function cardFace(card: number) { return niuniuCardFace(card); }
function handName(hand: NiuHand) { return niuHandName(hand); }
/** 组成牛的那 3 张加框显示（`bullMask` 的 bit i）。 */
function isBullCard(hand: NiuHand, index: number) { return (hand.bullMask & (1 << index)) !== 0; }

const waitingHint = computed(() => {
  if (!game.account) return '连接钱包后即可开始游戏';
  if (game.state.signatureRefused) return '需要签章才能建立游戏钱包';
  return isFiveRound.value ? '点击5连发开启牌局' : '点击开始开启牌局';
});
const resultLabel = computed(() => {
  if (phase.value === NIU_PHASE.Expired) return '逾时没收';
  const outcome = table.value?.outcome ?? 0;
  return OUTCOME_KEYS[outcome] || '待结算';
});
const net = computed(() => {
  const round = game.state.round;
  const view = table.value;
  if (!round || !view || phase.value === NIU_PHASE.Drawing) return null;
  return ethers.BigNumber.from(view.payout).sub(round.deposit);
});
const netText = computed(() => {
  const value = net.value;
  const round = game.state.round;
  if (!value || !round) return '';
  const symbol = game.tokenLabel(round.token);
  return `${value.isNegative() ? '−' : '+'}${formatStake(value.abs(), game.tokenDecimals(round.token))} ${symbol}`;
});
const netClass = computed(() => {
  const value = net.value;
  if (!value) return 'text-white/80';
  return value.isNegative() ? 'text-#ef7b7b' : value.isZero() ? 'text-white/80' : 'text-#70d6a3';
});
const settleHint = computed(() => {
  if (!game.awaitingSettle || phase.value === NIU_PHASE.Drawing) return '';
  if (phase.value === NIU_PHASE.Expired) return t('开局区块已过期，结算时没收全部保证金');
  if (game.state.blocksLeft === null) return '';
  return t('{blocks}个区块内要结算，否则没收保证金', { blocks: game.state.blocksLeft });
});

const seriesRows = computed(() => game.state.series.map(id => {
  const row = game.state.history.find(item => item.id === id);
  if (!row || !row.settled) return { id, pending: true, net: ethers.constants.Zero, label: '…' };
  const value = ethers.BigNumber.from(row.payout).sub(row.deposit);
  const text = formatStake(value.abs(), game.tokenDecimals(row.token));
  return { id, pending: false, net: value, label: `${value.isNegative() ? '−' : '+'}${text}` };
}));
const seriesTotal = computed(() => {
  const rows = seriesRows.value;
  if (!rows.length || rows.some(row => row.pending)) return '';
  const total = rows.reduce((sum, row) => sum.add(row.net), ethers.constants.Zero);
  const token = game.state.history.find(item => item.id === rows[0]!.id)?.token ?? game.state.token;
  return `${total.isNegative() ? '−' : '+'}${formatStake(total.abs(), game.tokenDecimals(token))} ${game.tokenLabel(token)}`;
});

const startDisabled = computed(() => {
  if (!game.account || game.state.signatureRefused) return game.state.busy;
  return !game.canStart;
});
const startLabel = computed(() => {
  if (game.state.busy) return '处理中';
  if (!game.account) return '连接钱包';
  if (game.state.signatureRefused) return '确认签章';
  if (game.dealing) return '正在发牌';
  if (game.state.limits.paused) return '游戏暂停中';
  if (!game.state.limits.canPlay) return '此账号暂时不能玩这款游戏';
  if (game.houseBlocked) return '庄家资金不足';
  if (isFiveRound.value) return game.state.series.length ? '再来5局' : '5连发';
  return game.state.roundId ? '再来一局' : '开始';
});
/** 自动结算被手续费挡住时才提供主钱包结算。 */
const canSettleByMain = computed(() => (phase.value === NIU_PHASE.Settleable || phase.value === NIU_PHASE.Expired)
  && (game.state.shadow?.blocked || !game.state.shadow));
const hasNotice = computed(() => Boolean(game.state.limits.paused || !game.state.limits.canPlay
  || game.houseBlocked || game.awaitingSettle || game.state.signatureRefused || game.state.error));

const gameAudio = createGameAudioController({
  getSettings: () => soundStore.$state,
  getComparison: () => {
    const value = net.value;
    return !value || value.isZero() ? 0 : value.isNegative() ? -1 : 1;
  },
  outcomeAudio: (_mode, result) => {
    if (result === 0) return undefined;
    if (result < 0) return loadMp3('failure_01');
    return table.value?.player.bull && table.value.player.points === 0 ? loadMp3('bull_bull_01') : loadRandomWinAudio();
  },
  outcomeAudioInAllModes: true,
  speechLines: () => ({ dealing: '', reveal: '', settlement: () => '' }),
});
gameAudio.preloadAudio(GAME_AUDIO_URLS);

/**
 * 【补充说明】这一页点过「开始」或进页时牌局仍在进行，才播发牌/亮牌/结算。
 * 使用场景：`playRoundAudio` 判断要不要出声；`onStart` 在点击里打开。
 * 使用说明：刷新后留在链上的已结算局不会再显示，所以进页时 phase 已是 Settled 的不播。
 */
let audioArmed = false;
/** 【补充说明】点「开始」时桌上若还挂着上一局，等新局号出现再播，避免把上一局结算重播一次。 */
let heldRoundId = '';
/** 【补充说明】已播过发牌音的局号；轮询会反复读到同一局。 */
let dealingRoundId = '';
/** 【补充说明】已播过亮牌/结算音的局号；游戏钱包常在下一秒直接结完，不能只认「发牌中 → 待结算」。 */
let resultRoundId = '';

/**
 * 【补充说明】在真实点击里恢复 AudioContext，并解锁持久 `<audio>`。
 * 使用场景：牌桌 pointerdown/keydown、开始按钮、取消静音。
 * 使用说明：`silent` 为 true 时只拿播放权限，避免点筹码就响起解锁音；开始按钮用非静音解锁。已解锁则不再播。
 */
function prepareAudio(silent = true) {
  if (soundStore.muted || !soundStore.effects) return;
  gameAudio.ensureAudio();
  void gameAudio.unlockAudio([GAME_AUDIO_UNLOCK_URL], silent);
}

/**
 * 【补充说明】按当前局号与阶段补齐发牌、亮牌、结算音。
 * 使用场景：`roundId` / `phase` / `dealt` 变化时由 watch 调用。
 * 使用说明：同一局每种阶段只播一次；页面在后台时先不播，回到前台由 visibility 再叫一次。
 */
function playRoundAudio() {
  const roundId = game.state.roundId;
  const next = game.phase;
  if (!roundId || document.hidden) return;
  if (!audioArmed) {
    if (next === NIU_PHASE.Drawing || next === NIU_PHASE.Settleable || next === NIU_PHASE.Expired) audioArmed = true;
    else return;
  }
  if (roundId === heldRoundId && next === NIU_PHASE.Settled) return;
  if (next === NIU_PHASE.Drawing && dealingRoundId !== roundId) {
    dealingRoundId = roundId;
    gameAudio.playStageSound('dealing');
  }
  const resultReady = next === NIU_PHASE.Settleable || next === NIU_PHASE.Settled || next === NIU_PHASE.Expired;
  if (!resultReady || resultRoundId === roundId) return;
  resultRoundId = roundId;
  if (game.dealt) gameAudio.playStageSound('reveal');
  gameAudio.playStageSound('settlement');
}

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
/** 下注设置抽屉：代币、自定义金额、押注范围与庄家额度；玩家实际锁的保证金放在合计下方。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      tokens: fieldTokens.value,
      selectedToken: game.state.token,
      account: game.account,
      amountLabel: t('基本押注'),
      amount: betAmount.value,
      unit: unit.value,
      caption: t('需锁{multiplier}倍保证金：每局{amount}', { multiplier: NIU_DEPOSIT_MULTIPLIER, amount: `${depositText.value} ${unit.value}` }),
      custom: true,
      customValue: Object.keys(chipCounts.value).length ? '' : betAmount.value,
      locked: game.state.seriesRunning || game.state.busy,
      notes: [`${t('基本押注范围')} ${game.limitText}`, `${t('庄家可用额度')} ${formatStake(game.state.limits.available, game.decimals)}`, houseRakeText.value].filter(Boolean),
    }),
    update: (patch) => {
      if (patch.selectedToken !== undefined) game.state.token = patch.selectedToken;
      if (patch.clear) { clearChips(); return; }
      if (patch.amount !== undefined) { chipCounts.value = {}; betAmount.value = patch.amount; }
    },
    connect: () => void game.connect(),
  });
}
function openHistory() { openHistorySheet(NiuniuHistory, () => ({ game })); }
function toggleMute() {
  soundStore.set_item('muted', !soundStore.muted);
  if (!soundStore.muted) prepareAudio(false);
  gameAudio.syncSettings();
}
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'niuniu' }, ui: { header: { title: t('玩法介绍') } } }); }
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在开局时自动补足，这里不放「补足」。 */
function openSettings() { void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } }); }
async function onStart() {
  prepareAudio(false);
  if (!game.account) { await game.connect(); return; }
  if (game.state.signatureRefused) { await game.signShadow(); return; }
  // 上一局结果还挂在桌上时，先按住这个局号，等新局开出来再播发牌和结算。
  heldRoundId = game.phase === NIU_PHASE.Settled ? game.state.roundId : '';
  audioArmed = true;
  gameAudio.stopTransientAudio();
  if (isFiveRound.value) await game.startSeries(betAmount.value);
  else await game.start(betAmount.value);
}
function leaveTable() { void router.replace({ name: 'niuniuHome' }); }
watch(() => [game.state.roundId, game.phase, game.dealt] as const, playRoundAudio);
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
.card-dealing { animation: card-deal 700ms ease-in-out infinite alternate; }
.card-reveal { transform-origin: center; animation: card-flip 600ms cubic-bezier(0.2, 0.8, 0.25, 1) both; }
/* 组成牛的那 3 张加一圈金框，和原型一样一眼看出牛怎么凑出来的。 */
.bull-card { outline: 2px solid #f7c95d; outline-offset: 1px; border-radius: .25rem; }
.dealing-stage { position: relative; display: flex; width: 180px; height: 128px; flex-direction: column; align-items: center; justify-content: center; color: rgb(255 255 255 / 72%); font-size: 14px; font-weight: 700; }
.dealing-icon { position: relative; z-index: 2; display: flex; width: 56px; height: 72px; align-items: center; justify-content: center; border: 2px solid rgb(247 201 93 / 75%); border-radius: 8px; color: #f7c95d; background: linear-gradient(145deg, #30465d, #142235); box-shadow: 0 0 24px rgb(247 201 93 / 28%); font-size: 30px; animation: dealing-card 900ms ease-in-out infinite alternate; }
.dealing-stage span { position: absolute; bottom: 2px; }
.dealing-rays { position: absolute; width: 120px; height: 120px; border: 1px dashed rgb(247 201 93 / 45%); border-radius: 50%; animation: dealing-rays 2.2s linear infinite; }
.settlement-copy { display: flex; flex-direction: column; align-items: center; text-align: center; }
.settlement-stage { animation: settlement-stage 700ms cubic-bezier(0.2, 0.9, 0.25, 1) both; }
.settlement-winner { text-shadow: 0 0 18px rgb(247 201 93 / 80%); }
@keyframes card-deal { 0% { opacity: .65; transform: translateY(-6px) rotate(-2deg) scale(.96); } 100% { opacity: 1; transform: translateY(0) rotate(0) scale(1); } }
@keyframes card-flip { 0% { opacity: 0; transform: perspective(600px) rotateY(90deg) scale(.82); } 70% { opacity: 1; transform: perspective(600px) rotateY(-8deg) scale(1.04); } 100% { opacity: 1; transform: perspective(600px) rotateY(0) scale(1); } }
@keyframes dealing-card { 0% { transform: translateX(-14px) rotateY(-18deg) rotateZ(-4deg); } 100% { transform: translateX(14px) rotateY(18deg) rotateZ(4deg); } }
@keyframes dealing-rays { from { transform: rotate(0deg) scale(.82); opacity: .35; } to { transform: rotate(360deg) scale(1.08); opacity: .9; } }
@keyframes settlement-stage { 0% { opacity: 0; transform: scale(.72); } 70% { opacity: 1; transform: scale(1.08); } 100% { opacity: 1; transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { .card-dealing, .card-reveal, .dealing-icon, .dealing-rays, .settlement-stage { animation: none; } }
</style>
