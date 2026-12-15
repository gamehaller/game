<template>
  <main class="niu-game-screen min-h-0 p-4">
    <header class="niu-game-header">
      <button class="niu-game-back" type="button" :aria-label="t('返回游戏大厅')" @click="leaveTable">‹ {{ t('返回') }}</button>
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t('斗牛') }}</h1>
      </div>
      <div class="flex items-center justify-self-end">
        <GameHeaderMenu :muted="isMuted" settings @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="min-h-0 flex flex-1 flex-col overflow-y-auto">
      <section class="niu-contrast niu-game-table min-h-[26rem] flex-1 px-3 py-4">
        <div class="pointer-events-none absolute inset-3 rounded-5 border border-white/10" />

        <!-- 庄家 -->
        <div class="absolute inset-x-0 top-4 flex flex-col items-center">
          <div class="flex items-center justify-center space-x-2">
            <div class="h-12 w-12 flex items-center justify-center border-2 border-#f7c95d rounded-full bg-#0c2948 text-5 text-#f7c95d">{{ t('庄') }}</div>
            <div v-if="dealt" class="rounded-full bg-black/25 px-3 py-1 text-3.5 font-800 text-#f7c95d">{{ t(handName(table!.banker)) }} · {{ table!.banker.multiplier }}x</div>
          </div>
          <div class="mt-3 flex items-center space-x-1">
            <GameCard
              v-for="(card, index) in seatCards(table?.bankerCards)"
              :key="`banker-${index}`"
              class="h-[clamp(72px,19vw,98px)] w-[clamp(50px,13.5vw,68px)] shrink-0 rounded-1"
              :class="{ 'card-dealing': !dealt, 'card-reveal': dealt, 'bull-card': dealt && isBullCard(table!.banker, index) }"
              :card="card === null ? undefined : cardFace(card)"
              :back="card === null"
            />
          </div>
        </div>

        <!-- 中央：阶段与结果 -->
        <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div v-if="!game.state.roundId && !game.state.seriesRunning" class="waiting-scene">
            <div class="waiting-card"><span>♠</span><strong>1 <em>VS</em> 1</strong><span>♦</span></div>
            <p>{{ t(waitingHint) }}</p>
          </div>
          <div v-else-if="phase === NIU_PHASE.Drawing" class="dealing-stage"><div class="dealing-rays" /><div class="dealing-icon">♠</div><span>{{ t('正在发牌') }}</span></div>
          <div v-else class="settlement-copy settlement-stage">
            <span class="settlement-winner text-5 font-900" :class="netClass">{{ t(resultLabel) }}<template v-if="netText"> · {{ netText }}</template></span>
            <!-- 出牌后要在区块 hash 过期前结算，否则没收全部保证金，即使这手牌是赢的。 -->
            <small v-if="settleHint" class="mt-1 block text-3 text-#f0b36a">{{ settleHint }}</small>
          </div>
        </div>

        <!-- 闲家（我） -->
        <div class="absolute inset-x-0 bottom-4 flex flex-col items-center">
          <div class="flex items-center space-x-1">
            <GameCard
              v-for="(card, index) in seatCards(table?.playerCards)"
              :key="`player-${index}`"
              class="h-[clamp(72px,19vw,98px)] w-[clamp(50px,13.5vw,68px)] shrink-0 rounded-1"
              :class="{ 'card-dealing': !dealt, 'card-reveal': dealt, 'bull-card': dealt && isBullCard(table!.player, index) }"
              :card="card === null ? undefined : cardFace(card)"
              :back="card === null"
            />
          </div>
          <div class="mt-3 flex items-center justify-center space-x-2">
            <div class="h-12 w-12 flex items-center justify-center border-2 border-white/80 rounded-full bg-#f7c95d text-5 text-#101722 font-900">{{ t('我') }}</div>
            <div v-if="dealt" class="rounded-full bg-black/25 px-3 py-1 text-3.5 font-800 text-#f7c95d">{{ t(handName(table!.player)) }} · {{ table!.player.multiplier }}x</div>
          </div>
        </div>
      </section>

      <!-- 提醒区：只在有事时出现。 -->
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

      <section class="niu-game-controls niu-game-section mt-3 px-4 py-3">
        <!-- 5 连发的 5 格：每局净输赢，全部结算后显示合计。 -->
        <div v-if="isFiveRound" class="mb-3 overflow-hidden rounded-2 bg-#07182b px-2 py-2">
          <div class="min-h-7 flex items-center justify-center space-x-2">
            <span v-for="row in seriesRows" :key="row.id" class="shrink-0 rounded-full px-2.5 py-1 text-3 font-800" :class="row.pending ? 'bg-white/10 text-#c5d0dc' : row.net.isNegative() ? 'bg-#ef7b7b/15 text-#ef7b7b' : 'bg-#70d6a3/15 text-#70d6a3'">{{ row.label }}</span>
            <span v-if="!seriesRows.length" class="text-3 text-#9eafc2">{{ t('等待第一局结果') }}</span>
          </div>
          <div v-if="seriesTotal" class="mt-2 text-center text-3 text-#f7c95d">{{ t('合计') }} {{ seriesTotal }}</div>
          <div v-if="game.state.seriesStoppedAt" class="mt-1 text-center text-3 text-#f0b36a">{{ t('停在第{round}/{total}局', { round: game.state.seriesStoppedAt, total: game.seriesRounds }) }}</div>
        </div>

        <div class="relative mb-3 flex items-center justify-center text-3.5 font-700 text-white/80">
          <span>{{ isFiveRound ? t('5连发') : t('单局场') }}<template v-if="game.state.roundId"> · #{{ game.state.roundId }}</template></span>
        </div>

        <!-- 钱包与代币：押注与派彩都在链上。 -->
        <div class="mb-3 flex items-center justify-between border-b border-white/8 pb-3">
          <span class="text-3.5 text-#b9c8d8">{{ t('钱包') }}</span>
          <button class="min-w-0 rounded-full border border-#c69d4f/45 bg-#2a2418 px-3 py-2 text-3 text-#f7c95d disabled:opacity-50" type="button" :disabled="game.state.busy" :title="game.account || undefined" @click="game.connect()">
            <WalletAddress v-if="game.account" class="font-mono" :address="game.account" />
            <template v-else>{{ t('连接钱包') }}</template>
          </button>
        </div>
        <div class="grid grid-cols-2 gap-2" role="radiogroup" :aria-label="t('押注代币')">
          <button v-for="token in game.state.tokens" :key="token.address" class="min-w-0 flex flex-col justify-center rounded-3 border px-3 py-2.5 text-left disabled:opacity-45" :class="game.state.token === token.address ? 'border-#f7c95d bg-#49391d text-#f7c95d' : 'border-white/15 bg-#07182b text-white/70'" type="button" role="radio" :disabled="game.state.busy || game.state.seriesRunning" :aria-checked="game.state.token === token.address" @click="game.state.token = token.address">
            <span class="block w-full truncate text-3.5 font-700">{{ token.label }}</span>
            <span class="mt-1 block w-full truncate text-3" :class="game.state.token === token.address ? 'text-#f7c95d/75' : 'text-#9eafc2'">{{ balanceText(token.address) }}</span>
          </button>
        </div>
        <div class="mt-2 flex flex-wrap justify-between gap-2 text-3 text-#9eafc2">
          <span>{{ t('基本押注范围') }} {{ game.limitText }}</span>
          <span>{{ t('庄家可用额度') }} {{ formatStake(game.state.limits.available, game.decimals) }}</span>
        </div>

        <div class="mt-3 flex items-center space-x-2 text-3.5 text-white/70">
          <span class="shrink-0">{{ t('基本押注') }}</span>
          <div class="grid min-w-0 flex-1 grid-cols-4 -m-1 [&>*]:m-1">
            <button v-for="amount in betAmounts" :key="amount" class="bet-amount" :class="{ selected: betAmount === String(amount) }" type="button" :disabled="game.state.seriesRunning" @click="betAmount = String(amount)">{{ amount }}</button>
          </div>
        </div>
        <input v-model="betAmount" class="mt-3 box-border w-full rounded-3 border border-white/20 bg-#07182b px-3 py-2 text-white" type="text" inputmode="decimal" :aria-label="t('自定义金额')" :placeholder="t('自定义金额')" :disabled="game.state.seriesRunning" />
        <!-- 玩家实际付的是保证金，不是基本押注；这行必须一直看得到。 -->
        <p class="m-0 mt-2 text-3 text-#f0b36a">{{ t('需锁{multiplier}倍保证金：每局{amount}', { multiplier: NIU_DEPOSIT_MULTIPLIER, amount: `${depositText} ${unit}` }) }}</p>

        <button v-if="game.state.seriesRunning" class="mt-3 w-full border border-#c69d4f/45 rounded-2 bg-transparent p-3 text-3.5 text-#f7c95d font-800" type="button" @click="game.stopSeries()">{{ t('停止连发') }} ({{ game.state.series.length }}/{{ game.seriesRounds }})</button>
        <button v-else class="niu-button mt-3 w-full text-3.5" type="button" :disabled="startDisabled" @click="onStart">{{ t(startLabel) }}</button>
        <button v-if="canSettleByMain" class="mt-2 w-full border border-#c69d4f/45 rounded-2 bg-transparent p-3 text-3.5 text-#f7c95d font-800 disabled:opacity-50" type="button" :disabled="game.state.busy" @click="game.settleByMain()">{{ t('用主钱包结算') }}</button>
        <p v-if="game.account && !game.state.shadow" class="m-0 mt-2 text-center text-3 text-#f0b36a">{{ t('连接钱包后即可开始游戏') }}</p>
        <button v-for="row in game.state.withdrawals" :key="row.token" class="niu-button mt-2 w-full" type="button" :disabled="game.state.busy" @click="game.withdraw(row.token)">{{ t('提领暂存款') }} {{ formatStake(row.amount, row.decimals) }} {{ row.symbol }}</button>
      </section>

      <section class="niu-game-history niu-game-section mt-3 px-4 py-3">
        <div class="flex items-center justify-between"><h2 class="m-0 text-4 font-800">{{ t('记录') }}</h2><span class="text-3 text-#9eafc2">{{ t('共{count}局', { count: game.state.history.length }) }}</span></div>
        <!-- 【补充说明】只记局号在本机，结果一律回链上读：局可能被别人的开局顺手结算掉。 -->
        <DScroller v-if="game.state.history.length" class="mt-3" :items="game.state.history" :min-item-size="76">
          <template #default="{ item }">
            <div class="pb-2">
              <div class="rounded-3 border border-#8da8c7/18 bg-#07182b px-3 py-2.5 text-3.5">
                <div class="flex items-center justify-between"><strong class="text-white/85">#{{ item.id }}</strong><span class="text-#b9c8d8">{{ t(OUTCOME_KEYS[item.outcome] || '待结算') }}</span></div>
                <div class="mt-1 flex items-center justify-between">
                  <span class="text-#b9c8d8">{{ t('保证金') }} {{ formatStake(item.deposit, game.tokenDecimals(item.token)) }}</span>
                  <strong :class="historyNet(item).isNegative() ? 'text-#ef7b7b' : historyNet(item).isZero() ? 'text-#b9c8d8' : 'text-#70d6a3'">{{ historyLabel(item) }}</strong>
                </div>
              </div>
            </div>
          </template>
        </DScroller>
        <p v-else class="m-0 mt-3 text-3.5 text-#9eafc2">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</p>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ethers } from 'ethers';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import GameCard from '@/components/GameCard/index.vue';
import WalletAddress from '@/components/WalletAddress/index.vue';
import DScroller from '@/components/DScroller/index.vue';
import { useSoundStore } from '@/store';
import { useNiuniuGame } from '@/composables/useNiuniuGame';
import { NIU_DEPOSIT_MULTIPLIER, NIU_PHASE, type NiuHand } from '@/type/niuniu';
import { niuHandName, niuniuCardFace } from '@/web3/niuniu/contract';
import { formatStake } from '@/web3/houseGame/rules';
import { createGameAudioController, GAME_AUDIO_URLS, loadMp3, loadRandomWinAudio } from '@/utils';

type HistoryRow = { id: string; outcome: number; amount: string; deposit: string; payout: string; token: string; settled: boolean };

const { t, te } = useI18n();
const router = useRouter();
const soundStore = useSoundStore();
const game = useNiuniuGame();
const betAmounts = [1, 5, 10, 50];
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

function balanceText(address: string): string {
  if (!game.account) return `${t('余额')} —`;
  const amount = game.state.tokenBalances[address.toLowerCase()];
  return amount === null || amount === undefined ? `${t('余额')} …` : `${t('余额')} ${amount}`;
}
function historyNet(row: HistoryRow) {
  return row.settled ? ethers.BigNumber.from(row.payout).sub(row.deposit) : ethers.constants.Zero;
}
function historyLabel(row: HistoryRow) {
  if (!row.settled) return t('待结算');
  const value = historyNet(row);
  const text = formatStake(value.abs(), game.tokenDecimals(row.token));
  return `${value.isNegative() ? '−' : value.isZero() ? '' : '+'}${text} ${game.tokenLabel(row.token)}`;
}
function toggleMute() { soundStore.set_item('muted', !soundStore.muted); gameAudio.syncSettings(); }
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'niuniu' }, ui: { header: { title: t('玩法介绍') } } }); }
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在开局时自动补足，这里不放「补足」。 */
function openSettings() { void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } }); }
async function onStart() {
  if (!game.account) { await game.connect(); return; }
  if (game.state.signatureRefused) { await game.signShadow(); return; }
  gameAudio.ensureAudio();
  if (isFiveRound.value) await game.startSeries(betAmount.value);
  else await game.start(betAmount.value);
}
function leaveTable() { void router.replace({ name: 'niuniuHome' }); }
// 牌出来时播一次输赢声；phase 2 就已经知道结果，不必等结算交易。
watch(() => [game.state.roundId, game.phase] as const, ([, next], [, previous]) => {
  if (next === NIU_PHASE.Settleable && previous === NIU_PHASE.Drawing && !document.hidden) gameAudio.playStageSound('settlement');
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
.dealing-stage { position: relative; display: flex; width: 180px; height: 140px; flex-direction: column; align-items: center; justify-content: center; color: rgb(255 255 255 / 72%); font-size: 14px; font-weight: 700; }
.dealing-icon { position: relative; z-index: 2; display: flex; width: 56px; height: 72px; align-items: center; justify-content: center; border: 2px solid rgb(247 201 93 / 75%); border-radius: 8px; color: #f7c95d; background: linear-gradient(145deg, #30465d, #142235); box-shadow: 0 0 24px rgb(247 201 93 / 28%); font-size: 30px; animation: dealing-card 900ms ease-in-out infinite alternate; }
.dealing-stage span { position: absolute; bottom: 2px; }
.dealing-rays { position: absolute; width: 120px; height: 120px; border: 1px dashed rgb(247 201 93 / 45%); border-radius: 50%; animation: dealing-rays 2.2s linear infinite; }
.settlement-copy { display: flex; flex-direction: column; align-items: center; text-align: center; }
.settlement-stage { animation: settlement-stage 700ms cubic-bezier(0.2, 0.9, 0.25, 1) both; }
.settlement-winner { text-shadow: 0 0 18px rgb(247 201 93 / 80%); }
.waiting-scene { position: relative; display: flex; width: 180px; height: 180px; align-items: center; justify-content: center; }
.waiting-card { display: flex; width: 100px; height: 120px; flex-direction: column; align-items: center; justify-content: space-between; padding: 12px; border: 2px solid rgb(247 201 93 / 70%); border-radius: 12px; color: #f7c95d; background: linear-gradient(145deg, #30465d, #101b2a); box-shadow: 0 0 30px rgb(247 201 93 / 18%); animation: waiting-card-float 2.6s ease-in-out infinite; }
.waiting-card strong { position: absolute; top: 50%; font-size: 21px; transform: translateY(-50%); } .waiting-card em { margin: 0 3px; color: #fff; font-size: 11px; font-style: normal; }
.waiting-scene p { position: absolute; bottom: -24px; margin: 0; color: rgb(255 255 255 / 68%); font-size: 13px; font-weight: 700; white-space: nowrap; }
@keyframes card-deal { 0% { opacity: .65; transform: translateY(-6px) rotate(-2deg) scale(.96); } 100% { opacity: 1; transform: translateY(0) rotate(0) scale(1); } }
@keyframes card-flip { 0% { opacity: 0; transform: perspective(600px) rotateY(90deg) scale(.82); } 70% { opacity: 1; transform: perspective(600px) rotateY(-8deg) scale(1.04); } 100% { opacity: 1; transform: perspective(600px) rotateY(0) scale(1); } }
@keyframes dealing-card { 0% { transform: translateX(-14px) rotateY(-18deg) rotateZ(-4deg); } 100% { transform: translateX(14px) rotateY(18deg) rotateZ(4deg); } }
@keyframes dealing-rays { from { transform: rotate(0deg) scale(.82); opacity: .35; } to { transform: rotate(360deg) scale(1.08); opacity: .9; } }
@keyframes settlement-stage { 0% { opacity: 0; transform: scale(.72); } 70% { opacity: 1; transform: scale(1.08); } 100% { opacity: 1; transform: scale(1); } }
@keyframes waiting-card-float { 0%, 100% { transform: translateY(4px) rotate(-3deg); } 50% { transform: translateY(-7px) rotate(3deg); } }
@media (prefers-reduced-motion: reduce) { .card-dealing, .card-reveal, .dealing-icon, .dealing-rays, .settlement-stage, .waiting-card { animation: none; } }
</style>
