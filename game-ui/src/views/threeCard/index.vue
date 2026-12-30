<template>
  <!-- 【补充说明】整个画面就是牌桌（与九点半同一套）：绒布铺满全屏，页首、牌局与底栏都直接压在桌面上。 -->
  <section class="niu-game-screen tc-screen" :style="feltScreenStyle()" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="niu-game-header">
      <GameBackButton :back="leave" />
      <div class="text-center"><h1 class="m-0 text-5.5 font-900">{{ t('炸金花') }}</h1></div>
      <div class="flex items-center justify-self-end space-x-2">
        <button class="niu-game-icon-button" type="button" :aria-label="t('记录')" aria-haspopup="dialog" @click="openHistory">
          <span class="i-mdi:history h-5 w-5" aria-hidden="true" />
        </button>
        <GameHeaderMenu :muted="sound.muted" trigger-class="niu-game-icon-button" @toggle-mute="sound.set_item('muted', !sound.muted)" @rules="openRules" />
      </div>
    </header>
    <div class="page-scroll relative min-h-0 flex flex-1 flex-col overflow-y-auto px-4 pb-4">
      <!--
        【补充说明】牌局本体从桌面区顶端排起、各区高度固定：换阶段、补积分提示出现时，两手牌都不会上下跳。
        抬头那一行常驻：积分试玩、剩余积分与第几轮。
      -->
      <section class="relative flex justify-center flex-1 flex-col pb-2 pt-[clamp(.25rem,3vh,2rem)]" :aria-label="t('炸金花牌桌')">
        <div class="mb-2 h-6 flex items-center justify-center space-x-2 text-3 tabular-nums text-#e0bd72/70">
          <span>{{ t('积分试玩') }} · {{ t('人机对局') }}</span>
          <span class="inline-flex shrink-0 items-center border border-#c69d4f/45 rounded-full border-solid bg-#0a2340/70 px-2.5 py-0.5 font-800 text-#f0dfae">{{ points.points.toLocaleString() }} {{ t('积分') }}</span>
        </div>

        <div class="flex items-center justify-center"><span class="felt-print">{{ t('电脑') }}</span></div>
        <div class="relative mt-1 flex min-h-28 items-center justify-center pb-7" :aria-label="t('电脑')">
          <div class="flex items-center space-x-2"><GameCard v-for="i in 3" :key="i" class="h-[clamp(68px,21vw,98px)] w-[clamp(46px,14.5vw,67px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" :card="phase === 'settled' ? round?.opponent[i - 1] : undefined" :back="phase !== 'settled'" back-design="poker" /></div>
          <span v-if="phase === 'settled' && round" class="hand-score-pill">{{ t(evaluateThreeCard(round.opponent).name) }}</span>
        </div>

        <!-- 中央区固定高度：底池、局势与本局盈亏在这里换，不会把下方的牌推上推下。 -->
        <div class="relative my-2 h-30 flex flex-col items-center justify-center text-center">
          <span class="text-2.75 text-#c2ceca">{{ t('底池') }}</span>
          <strong class="text-8 font-900 leading-tight tabular-nums text-#ffdb8b" data-testid="three-card-pot">{{ pot }}</strong>
          <small class="text-2.75 text-#c2ceca">{{ t('当前单注') }} {{ unit }} · {{ t('第{round}轮', { round: turn }) }} / 10</small>
          <div class="mt-2 min-h-5 text-3.5 font-800" role="status" aria-live="polite" data-testid="three-card-status">
            <span v-if="phase === 'settled'" :class="profit > 0 ? 'text-#91ddb1' : 'text-#eeaca3'">{{ t(status) }} · {{ profit > 0 ? '+' : '' }}{{ profit }} {{ t('积分') }}</span>
            <span v-else class="text-#ffdea4">{{ t(status) }}</span>
          </div>
        </div>

        <div class="relative flex min-h-28 items-center justify-center pb-7" :aria-label="t('你')">
          <div class="flex items-center space-x-2"><GameCard v-for="i in 3" :key="i" class="h-[clamp(68px,21vw,98px)] w-[clamp(46px,14.5vw,67px)] shrink-0 drop-shadow-[0_8px_16px_rgba(0,0,0,.45)]" :card="phase === 'settled' ? round?.player[i - 1] : undefined" :back="phase !== 'settled'" back-design="poker" /></div>
          <span v-if="phase === 'settled' && round" class="hand-score-pill">{{ t(evaluateThreeCard(round.player).name) }}</span>
        </div>
        <div class="mt-2.5 flex flex-col items-center">
          <span class="felt-print">{{ t('你') }}</span>
          <span class="mt-1 text-2.75 text-#b8cec7">{{ t('已投入') }} {{ invested }} {{ t('积分') }}</span>
        </div>
      </section>

      <!-- 积分不足时的提醒与免费补充：出现在牌桌下方，不推动牌局。 -->
      <p v-if="!active() && points.points < ante" class="m-0 mt-3 text-center text-3 text-#f0b36a">{{ t('积分不足，请选择更低底注') }}</p>
      <button v-if="!active() && points.points < 10" class="nt-rail-button mx-auto mt-3 min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d" type="button" @click="points.set_item('points', 1000)">{{ t('免费补充至1000积分') }}</button>
    </div>

    <!--
      下注底栏（共用 GameBetBar）：开局前上行选底注；对局中上行换成跟注 / 加注 / 弃牌，主操作是开牌。
      底注是「选一枚」而不是叠筹码，所以用 select 模式。
    -->
    <GameBetBar
      mode="select"
      :chips="anteChips"
      :selected="String(ante)"
      :amount="String(ante)"
      :unit="t('积分')"
      :label="t('底注')"
      :caption="`${t('剩余')} ${points.points}`"
      :locked="active()"
      :chip-disabled="chip => Number(chip) > points.points"
      @chip="chip => selectAnte(Number(chip))"
      @more="openBetSheet"
    >
      <template v-if="active()" #top>
        <button class="bet-bar-secondary" type="button" :disabled="phase !== 'playing' || points.points < callCost" @click="act('call')">{{ t('跟注') }} · {{ callCost }}</button>
        <button class="bet-bar-secondary" type="button" :disabled="phase !== 'playing' || unit >= ante * 4 || points.points < callCost * 2" @click="act('raise')">{{ t('加注') }} · {{ callCost * 2 }}</button>
        <button class="bet-bar-secondary !text-#f2b0a5" type="button" :disabled="phase !== 'playing'" @click="finish(false, '你已弃牌')">{{ t('弃牌') }}</button>
      </template>
      <button v-if="active()" class="bet-bar-primary" type="button" :disabled="phase !== 'playing'" @click="act('reveal')">{{ t(phase === 'thinking' ? '电脑思考中' : phase === 'dealing' ? '正在发牌' : '开牌') }}<template v-if="phase === 'playing'"> · {{ Math.min(points.points, callCost * 2) }}</template></button>
      <button v-else class="bet-bar-primary" type="button" :disabled="points.points < ante" data-testid="three-card-start" @click="start">{{ t(phase === 'settled' ? '再来一局' : '洗牌发牌') }} · {{ ante }} {{ t('积分') }}</button>
    </GameBetBar>
  </section>
</template>
<script setup lang="ts">
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import ThreeCardHistory from '@/components/ThreeCardHistory/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import { feltScreenStyle } from '@/utils/loadResource';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import GameCard from '@/components/GameCard/index.vue';
import { useSimulationPointsStore, useSoundStore } from '@/store';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import { createGameAudioController } from '@/utils/gameAudio';
import { GAME_AUDIO_URLS, GAME_AUDIO_UNLOCK_URL, loadMp3, loadRandomWinAudio } from '@/utils/loadResource';
import { compareThreeCard, dealThreeCard, evaluateThreeCard, randomThreeCardInt } from '@/utils/threeCard';

type Phase = 'waiting' | 'dealing' | 'playing' | 'thinking' | 'settled';
interface HistoryRow { id: string; reason: string; playerName: string; invested: number; profit: number }
const router = useRouter(), { t } = useI18n(), points = useSimulationPointsStore(), sound = useSoundStore();
const historyKey = 'three-card:history:v1', pendingKey = 'three-card:pending:v1';
const anteChips = ['10', '50', '100', '500'] as const, ante = ref(10), unit = ref(10), turn = ref(1);
const phase = ref<Phase>('waiting'), round = ref<ReturnType<typeof dealThreeCard> | null>(null);
const invested = ref(0), pot = ref(0), profit = ref(0), status = ref('选择底注，开始炸金花');
const history = ref<HistoryRow[]>(readHistory());
let timer: number | undefined, soundTimer: number | undefined, roundId = '';
const callCost = computed(() => unit.value);
const active = () => phase.value !== 'waiting' && phase.value !== 'settled';
const audio = createGameAudioController({
  getSettings: () => sound.$state,
  getComparison: () => profit.value > 0 ? 1 : -1,
  speechLines: () => ({ dealing: '', reveal: '', settlement: () => '' }),
  outcomeAudio: (_mode, comparison) => comparison > 0 ? loadRandomWinAudio() : loadMp3('failure_01'),
  outcomeAudioInAllModes: true,
});
watch(() => [sound.muted, sound.effects, sound.backgroundMusic, sound.mode], () => audio.syncSettings());
function validHistory(value: unknown): value is HistoryRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as HistoryRow;
  return typeof row.id === 'string' && typeof row.reason === 'string' && typeof row.playerName === 'string' && Number.isFinite(row.invested) && row.invested >= 0 && Number.isFinite(row.profit);
}
function readHistory(): HistoryRow[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(historyKey) || '[]');
    const rows = Array.isArray(saved) ? saved.filter(validHistory).slice(0, 200) : [];
    const pending: unknown = JSON.parse(localStorage.getItem(pendingKey) || 'null');
    if (validHistory(pending) && !rows.some(row => row.id === pending.id)) rows.unshift(pending);
    localStorage.setItem(historyKey, JSON.stringify(rows.slice(0, 200)));
    localStorage.removeItem(pendingKey);
    return rows.slice(0, 200);
  } catch { return []; }
}
function savePending() {
  try { localStorage.setItem(pendingKey, JSON.stringify({ id: roundId, reason: '离桌弃牌', playerName: '未开牌', invested: invested.value, profit: -invested.value })); } catch { /* 存储不可用时继续当前对局。 */ }
}
function pay(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > points.points) return false;
  points.set_item('points', points.points - amount);
  invested.value += amount; pot.value += amount; savePending();
  audio.playEffect(loadMp3('pokerchips_bet'), 0.55);
  return true;
}
function selectAnte(value: number) { ante.value = value; audio.playEffect(loadMp3('pokerchips_bet'), 0.5); }
/** 【补充说明】在点击里解锁炸金花音效。使用场景：牌桌 pointerdown/keydown、选底注。 */
function prepareAudio() {
  if (sound.muted || !sound.effects) return;
  audio.ensureAudio();
  void audio.unlockAudio([GAME_AUDIO_UNLOCK_URL], true);
}
function start() {
  if (active() || points.points < ante.value) return;
  window.clearTimeout(soundTimer); audio.stopTransientAudio(); audio.ensureAudio();
  if (!sound.muted && sound.effects) void audio.unlockAudio([GAME_AUDIO_UNLOCK_URL]);
  round.value = dealThreeCard(); roundId = crypto.randomUUID();
  unit.value = ante.value; turn.value = 1; invested.value = 0; pot.value = ante.value; profit.value = 0;
  phase.value = 'dealing'; status.value = '正在发牌';
  // 发牌阶段只有 650ms，开局当下就要出声，不能等开牌。
  audio.playStageSound('dealing');
  pay(ante.value);
  timer = window.setTimeout(() => {
    timer = undefined; phase.value = 'playing'; status.value = '轮到你操作';
    if (points.points === 0) showdown();
  }, 650);
}
function act(action: 'call' | 'raise' | 'reveal') {
  if (phase.value !== 'playing' || !round.value) return;
  if (action === 'reveal') {
    if (pay(Math.min(points.points, callCost.value * 2))) showdown();
    return;
  }
  if (action === 'raise' && unit.value >= ante.value * 4) return;
  const cost = callCost.value * (action === 'raise' ? 2 : 1);
  if (!pay(cost)) return;
  if (action === 'raise') unit.value *= 2;
  phase.value = 'thinking'; status.value = '电脑思考中';
  timer = window.setTimeout(opponentTurn, 700);
}
function opponentTurn() {
  timer = undefined;
  if (!active() || !round.value) return;
  // 双方全程暗牌，电脑只按轮次和独立随机数行动，不读取任何一方牌力。
  const decision = turn.value >= 3 ? randomThreeCardInt(100) : 99;
  if (decision < 20) {
    finish(true, '电脑弃牌，你获胜'); return;
  }
  const raised = decision < 45 && unit.value < ante.value * 4;
  if (raised) unit.value *= 2;
  pot.value += unit.value;
  audio.playEffect(loadMp3('pokerchips_bet'), 0.45);
  if (turn.value >= 10 || points.points === 0) { showdown(); return; }
  turn.value++; phase.value = 'playing'; status.value = raised ? '电脑加注，轮到你' : '电脑跟注，轮到你';
}
function showdown() { if (round.value) finish(compareThreeCard(round.value.player, round.value.opponent) > 0, '开牌结束'); }
function finish(won: boolean, reason: string, silent = false) {
  if (!active() || !round.value) return;
  phase.value = 'settled'; window.clearTimeout(timer); timer = undefined;
  profit.value = (won ? pot.value : 0) - invested.value;
  status.value = won ? reason === '电脑弃牌，你获胜' ? reason : '本局获胜' : reason === '开牌结束' ? '本局电脑胜' : reason;
  const row: HistoryRow = { id: roundId, reason: status.value, playerName: evaluateThreeCard(round.value.player).name, invested: invested.value, profit: profit.value };
  history.value = [row, ...history.value].slice(0, 200);
  try { localStorage.setItem(historyKey, JSON.stringify(history.value)); localStorage.removeItem(pendingKey); } catch { /* 当前会话仍保留记录。 */ }
  if (won) points.set_item('points', points.points + pot.value);
  if (!silent) {
    audio.playStageSound('reveal');
    soundTimer = window.setTimeout(() => { soundTimer = undefined; audio.playStageSound('settlement'); }, 700);
  }
}
function leave() { finish(false, '离桌弃牌', true); void router.push({ name: 'home' }); }
function pageHide() { finish(false, '离桌弃牌', true); audio.stopAudio(); }
const { openBetSheet: showBetSheet, openHistorySheet } = useGameSheets();
/** 下注设置抽屉：积分试玩没有代币与自定义金额，只放底注、规则提示与免费补充积分。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      amountLabel: t('底注'),
      amount: String(ante.value),
      unit: t('积分'),
      caption: `${t('剩余')} ${points.points} ${t('积分')}`,
      locked: active(),
      notes: [t('不扣代币，无需钱包'), t('第一轮即可开牌；最多10轮，满10轮自动开牌。离桌按弃牌结算。'), t('豹子＞顺金＞金花＞顺子＞对子＞单张')],
      actions: points.points < 10 ? [{ key: 'refill', label: t('免费补充至1000积分') }] : [],
    }),
    update: () => {},
    action: (key) => { if (key === 'refill') points.set_item('points', 1000); },
  });
}
function openHistory() { openHistorySheet(ThreeCardHistory, () => ({ history: history.value }), '最近牌局'); }
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'threeCard' }, ui: { header: { title: t('玩法介绍') } } }); }
onMounted(() => { audio.preloadAudio(GAME_AUDIO_URLS); window.addEventListener('pagehide', pageHide); });
onBeforeUnmount(() => { finish(false, '离桌弃牌', true); window.clearTimeout(timer); window.clearTimeout(soundTimer); window.removeEventListener('pagehide', pageHide); audio.stopAudio(); });
</script>

<style scoped>
.tc-screen{color:#f9edda}button{cursor:pointer}button:focus-visible{outline:2px solid #ffe3a9;outline-offset:3px}
</style>
