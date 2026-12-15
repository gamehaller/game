<template>
  <section class="niu-game-screen tc-screen">
    <header class="niu-game-header">
      <button class="niu-game-back" type="button" @click="leave">‹ {{ t('返回') }}</button>
      <h1 class="m-0 text-5 font-900">{{ t('炸金花') }}</h1>
      <div class="flex items-center justify-self-end">
        <GameHeaderMenu :muted="sound.muted" @toggle-mute="sound.set_item('muted', !sound.muted)" @rules="openRules" />
      </div>
    </header>
    <div class="page-scroll tc-content">
      <div class="tc-summary"><span>{{ t('积分试玩') }} · {{ t('人机对局') }}</span><strong>{{ points.points.toLocaleString() }} {{ t('积分') }}</strong></div>
      <section class="tc-table" :aria-label="t('炸金花牌桌')">
        <div class="tc-seat-title">{{ t('电脑') }} <span v-if="phase !== 'settled'">{{ t(round ? '闷牌' : '等待发牌') }}</span></div>
        <div class="tc-hand"><GameCard v-for="i in 3" :key="i" :card="phase === 'settled' ? round?.opponent[i - 1] : undefined" :back="phase !== 'settled'" back-design="poker" /></div>
        <p v-if="phase === 'settled' && round" class="tc-hand-name">{{ t(evaluateThreeCard(round.opponent).name) }}</p>
        <div class="tc-pot"><span>{{ t('底池') }}</span><strong data-testid="three-card-pot">{{ pot }}</strong><small>{{ t('当前单注') }} {{ unit }} · {{ t('第{round}轮', { round: turn }) }} / 10</small></div>
        <div class="tc-status" role="status" aria-live="polite" data-testid="three-card-status">{{ t(status) }}</div>
        <div class="tc-hand"><GameCard v-for="i in 3" :key="i" :card="phase === 'settled' ? round?.player[i - 1] : undefined" :back="phase !== 'settled'" back-design="poker" /></div>
        <p v-if="phase === 'settled' && round" class="tc-hand-name">{{ t(evaluateThreeCard(round.player).name) }}</p>
        <div class="tc-seat-title mt-3">{{ t('你') }} <span>{{ t('已投入') }} {{ invested }} {{ t('积分') }}</span></div>
        <p v-if="phase === 'settled'" class="tc-profit" :class="profit > 0 ? 'tc-win' : 'tc-loss'">{{ profit > 0 ? '+' : '' }}{{ profit }} {{ t('积分') }}</p>
      </section>
      <section class="niu-game-section tc-controls">
        <template v-if="phase === 'waiting' || phase === 'settled'">
          <div class="tc-control-title"><strong>{{ t('底注') }}</strong><span>{{ t('不扣代币，无需钱包') }}</span></div>
          <div class="tc-chips"><button v-for="chip in chips" :key="chip" type="button" :aria-pressed="ante === chip" :class="{ selected: ante === chip }" @click="selectAnte(chip)">{{ chip }}</button></div>
          <button class="niu-button w-full" type="button" :disabled="points.points < ante" data-testid="three-card-start" @click="start">{{ t(phase === 'settled' ? '再来一局' : '洗牌发牌') }} · {{ ante }} {{ t('积分') }}</button>
          <p v-if="points.points < ante" class="tc-note">{{ t('积分不足，请选择更低底注') }}</p>
          <button v-if="points.points < 10" class="tc-refill" type="button" @click="points.set_item('points', 1000)">{{ t('免费补充至1000积分') }}</button>
        </template>
        <template v-else>
          <div class="tc-control-title"><strong>{{ t(phase === 'thinking' ? '电脑思考中' : phase === 'dealing' ? '正在发牌' : '轮到你操作') }}</strong><span>{{ t('全程暗牌') }}</span></div>
          <div class="tc-actions">
            <button type="button" :disabled="phase !== 'playing' || points.points < callCost" @click="act('call')">{{ t('跟注') }} · {{ callCost }}</button>
            <button type="button" :disabled="phase !== 'playing' || unit >= ante * 4 || points.points < callCost * 2" @click="act('raise')">{{ t('加注') }} · {{ callCost * 2 }}</button>
            <button type="button" :disabled="phase !== 'playing'" @click="act('reveal')">{{ t('开牌') }} · {{ Math.min(points.points, callCost * 2) }}</button>
            <button class="tc-fold" type="button" :disabled="phase !== 'playing'" @click="finish(false, '你已弃牌')">{{ t('弃牌') }}</button>
          </div>
          <p class="tc-note">{{ t('第一轮即可开牌；最多10轮，满10轮自动开牌。离桌按弃牌结算。') }}</p>
        </template>
      </section>
      <section class="niu-game-section tc-history">
        <div class="tc-control-title"><h2>{{ t('最近牌局') }}</h2><span>{{ t('共{count}局', { count: history.length }) }}</span></div>
        <DScroller v-if="history.length" class="mt-3" :items="history" :min-item-size="70">
          <template #default="{ item }"><div class="tc-history-row"><div><strong>{{ t(item.reason) }}</strong><small>{{ t(item.playerName) }} · {{ t('投入') }} {{ item.invested }}</small></div><strong :class="item.profit > 0 ? 'tc-win' : 'tc-loss'">{{ item.profit > 0 ? '+' : '' }}{{ item.profit }}</strong></div></template>
        </DScroller>
        <p v-else class="tc-note">{{ t('暂无记录') }}</p>
      </section>
      <p class="tc-note">{{ t('豹子＞顺金＞金花＞顺子＞对子＞单张') }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import GameCard from '@/components/GameCard/index.vue';
import DScroller from '@/components/DScroller/index.vue';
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
const chips = [10, 50, 100, 500], ante = ref(10), unit = ref(10), turn = ref(1);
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
function start() {
  if (active() || points.points < ante.value) return;
  window.clearTimeout(soundTimer); audio.stopAudio(); audio.ensureAudio();
  if (!sound.muted && sound.effects) void audio.unlockAudio([GAME_AUDIO_UNLOCK_URL]);
  round.value = dealThreeCard(); roundId = crypto.randomUUID();
  unit.value = ante.value; turn.value = 1; invested.value = 0; pot.value = ante.value; profit.value = 0;
  phase.value = 'dealing'; status.value = '正在发牌';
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
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'threeCard' }, ui: { header: { title: t('玩法介绍') } } }); }
onMounted(() => { audio.preloadAudio(GAME_AUDIO_URLS); window.addEventListener('pagehide', pageHide); });
onBeforeUnmount(() => { finish(false, '离桌弃牌', true); window.clearTimeout(timer); window.clearTimeout(soundTimer); window.removeEventListener('pagehide', pageHide); audio.stopAudio(); });
</script>

<style scoped>
.tc-screen{background:radial-gradient(ellipse at top,#30213d,#091725 70%);color:#f9edda}.tc-content{padding:0 16px 28px}.tc-content>*+*{margin-top:14px}.tc-summary,.tc-control-title{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:13px}.tc-summary{padding:4px 0 2px;color:#bfcbd7}.tc-summary strong{color:#f5d28c}.tc-table{border:2px solid #a88a53;border-radius:24px;padding:20px 14px;background:radial-gradient(ellipse,#28574d,#102e31);box-shadow:inset 0 0 0 5px #132e30;text-align:center}.tc-seat-title{font-size:14px;font-weight:800}.tc-seat-title span{margin-left:8px;font-size:11px;font-weight:400;color:#b8cec7}.tc-hand{display:flex;justify-content:center;gap:12px;margin-top:12px}.tc-hand>*{width:clamp(54px,16vw,76px);height:auto;aspect-ratio:100/146;filter:drop-shadow(0 4px 5px #0004)}.tc-hand-name{margin:9px 0;font-size:12px;color:#f3d794;min-height:18px}.tc-pot{display:flex;flex-direction:column;align-items:center;margin:16px auto 8px;padding:10px;border:1px solid #c6a26155;border-radius:14px;background:#071b2680;max-width:240px}.tc-pot span,.tc-pot small{font-size:11px;color:#c2ceca}.tc-pot strong{font-size:32px;color:#ffdb8b;line-height:1.3}.tc-status{min-height:22px;margin:12px 0;color:#ffdea4;font-size:14px;font-weight:800}.tc-controls,.tc-history{padding:16px}.tc-control-title span{font-size:11px;color:#9eafc2}.tc-control-title h2{margin:0;font-size:16px}.tc-chips{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:14px 0}.tc-chips button,.tc-actions button{min-height:44px;border:1px solid #8da8c744;border-radius:10px;background:#142b3e;color:#eee2cc;font-weight:700;font-size:14px;padding:10px 4px}.tc-chips .selected{border-color:#e7c17b;background:#51422a;color:#ffe0a0}.tc-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}.tc-actions .tc-fold{color:#f2b0a5}.tc-actions button:disabled,.tc-controls button:disabled{opacity:.4;cursor:not-allowed}.tc-note{text-align:center;margin:12px 0 0;color:#aabcc6;font-size:11px;line-height:1.8}.tc-profit{margin:12px 0 0;font-size:22px;font-weight:900}.tc-win{color:#91ddb1}.tc-loss{color:#eeaca3}.tc-refill{display:block;margin:12px auto 0;border:0;background:transparent;color:#f5d28c;padding:10px}.tc-history-row{display:flex;align-items:center;justify-content:space-between;padding:14px 0;border-top:1px solid #ffffff12;font-size:13px}.tc-history-row small{display:block;margin-top:6px;color:#aabcc6;font-size:11px}button{cursor:pointer}button:focus-visible{outline:2px solid #ffe3a9;outline-offset:3px}@media(min-width:700px){.tc-content{max-width:660px;width:100%;box-sizing:border-box;margin:auto}}
</style>
