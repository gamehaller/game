<template>
  <section class="niu-game-screen">
    <header class="niu-game-header">
      <button class="niu-game-back" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })">‹ {{ t('返回') }}</button>
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t('二十一点') }}</h1>
      </div>
      <div class="flex items-center justify-self-end">
        <GameHeaderMenu :muted="isMuted" settings @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll px-4 pb-8">
      <section class="niu-contrast niu-game-table px-3 py-4">
        <div class="pointer-events-none absolute inset-3 rounded-5 border border-white/10" />
        <div class="relative flex items-center justify-between text-3.5">
          <span class="rounded-full bg-black/20 px-3 py-1 text-white/70">{{ t('押注') }} <strong class="text-#f7c95d">{{ stakeText }}</strong></span>
          <span v-if="game.state.roundId" class="rounded-full bg-black/20 px-3 py-1 text-white/70">#{{ game.state.roundId }}</span>
        </div>

        <!-- 庄家：没有暗牌。玩家回合只有一张明牌，照原型多画一张背面。 -->
        <div class="relative mt-5 flex min-h-26 flex-col items-center">
          <div class="flex items-center space-x-2">
            <span class="rounded-full bg-black/22 px-3 py-1 text-3.5 font-800 text-white/78">{{ t('庄家') }}</span>
            <span v-if="dealerCards.length > 1 || settledPhase" class="text-4.5 font-900 text-#f7c95d">{{ game.state.table?.dealerPoints ?? 0 }}</span>
          </div>
          <div class="mt-3 flex min-h-28 flex-wrap items-center justify-center [&>*]:m-1">
            <GameCard v-for="(card, index) in dealerCards" :key="`dealer-${index}-${card}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0" :card="cardFace(card)" back-design="poker" />
            <GameCard v-if="showDealerBack" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0" back back-design="poker" />
          </div>
        </div>

        <div class="relative my-3 min-h-10 flex flex-col items-center justify-center text-center">
          <span v-if="!game.state.roundId" class="text-3.5 text-#b9c8d8">{{ t('选择下注金额后开始牌局') }}</span>
          <span v-else-if="phase === BJ_PHASE.Drawing" class="text-4 font-800 text-#f7c95d">{{ t('正在发牌') }}</span>
          <span v-else-if="phase === BJ_PHASE.PlayerTurn" class="text-3.5 text-#b9c8d8">{{ t('请选择要牌或停牌') }}</span>
          <span v-else-if="phase === BJ_PHASE.Settleable" class="rounded-full bg-black/25 px-4 py-2 text-4 font-900" :class="outcomeClass">{{ t(outcomeLabel) }} · {{ t('结算中') }}</span>
          <span v-else-if="phase === BJ_PHASE.Expired" class="rounded-full bg-black/25 px-4 py-2 text-4 font-900 text-#ef7b7b">{{ t('逾时判输') }}</span>
          <span v-else-if="phase === BJ_PHASE.Settled" class="rounded-full bg-black/25 px-4 py-2 text-4 font-900" :class="outcomeClass">{{ t(outcomeLabel) }} {{ netText }}</span>
          <!-- 决定与结算都有期限，过了判输本金、不退款，所以倒数要一直看得到。 -->
          <span v-if="countdownText" class="mt-1 text-3 tabular-nums text-#f0b36a">{{ t(phase === BJ_PHASE.PlayerTurn ? '决定剩余' : '结算剩余') }} {{ countdownText }}</span>
        </div>

        <div class="relative min-h-30 flex flex-col items-center">
          <div class="min-h-28 flex flex-wrap items-center justify-center [&>*]:m-1">
            <GameCard v-for="(card, index) in playerCards" :key="`player-${index}-${card}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0" :card="cardFace(card)" back-design="poker" />
            <template v-if="!playerCards.length && phase === BJ_PHASE.Drawing">
              <GameCard v-for="index in 2" :key="`player-back-${index}`" class="h-[clamp(64px,20vw,94px)] w-[clamp(44px,14vw,64px)] shrink-0" back back-design="poker" />
            </template>
          </div>
          <div class="mt-2 flex items-center space-x-2">
            <span class="rounded-full bg-black/22 px-3 py-1 text-3.5 font-800 text-white/78">{{ t('玩家') }}</span>
            <span v-if="playerCards.length" class="text-4.5 font-900 text-#f7c95d">{{ game.state.table?.playerPoints ?? 0 }}</span>
            <span v-if="game.state.table?.playerSoft && (game.state.table?.playerPoints ?? 0) < 21" class="text-3 text-#b9c8d8">{{ t('软牌') }}</span>
          </div>
        </div>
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

      <section class="niu-game-section mt-3 px-4 py-3">
        <!-- 钱包与代币：押注与派彩都在链上，不再使用体验积分。 -->
        <div class="flex items-center justify-between gap-3">
          <span class="text-3.5 text-#c5d0dc">{{ t('钱包') }}</span>
          <button class="min-w-0 rounded-full border border-#c69d4f/45 bg-#2a2418 px-3 py-2 text-3 text-#f7c95d disabled:opacity-50" type="button" :disabled="game.state.busy" :title="game.account || undefined" @click="game.connect()">
            <WalletAddress v-if="game.account" class="font-mono" :address="game.account" />
            <template v-else>{{ t('连接钱包') }}</template>
          </button>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-2" role="radiogroup" :aria-label="t('押注代币')">
          <button v-for="token in game.state.tokens" :key="token.address" class="min-w-0 flex flex-col justify-center rounded-3 border px-3 py-2.5 text-left disabled:opacity-45" :class="game.state.token === token.address ? 'border-#f7c95d bg-#49391d text-#f7c95d' : 'border-white/15 bg-#07182b text-white/70'" type="button" role="radio" :disabled="game.state.busy || game.handOpen" :aria-checked="game.state.token === token.address" @click="game.state.token = token.address">
            <span class="block w-full truncate text-3.5 font-700">{{ token.label }}</span>
            <span class="mt-1 block w-full truncate text-3" :class="game.state.token === token.address ? 'text-#f7c95d/75' : 'text-#9eafc2'">{{ balanceText(token.address) }}</span>
          </button>
        </div>
        <div class="mt-2 flex flex-wrap justify-between gap-2 text-3 text-#9eafc2">
          <span>{{ t('押注范围') }} {{ game.limitText }}</span>
          <span>{{ t('庄家可用额度') }} {{ formatStake(game.state.limits.available, game.decimals) }}</span>
        </div>

        <div class="mt-3 flex items-center space-x-2 text-3.5 text-white/70">
          <span class="shrink-0">{{ t('下注金额') }}</span>
          <div class="grid min-w-0 flex-1 grid-cols-4 -m-1 [&>*]:m-1">
            <button v-for="amount in betAmounts" :key="amount" class="bet-amount" :class="{ selected: betAmount === String(amount) }" type="button" :disabled="game.handOpen" @click="betAmount = String(amount)">{{ amount }}</button>
          </div>
        </div>
        <input v-model="betAmount" class="mt-3 box-border w-full rounded-3 border border-white/20 bg-#07182b px-3 py-2 text-white" type="text" inputmode="decimal" :aria-label="t('自定义金额')" :placeholder="t('自定义金额')" :disabled="game.handOpen" />

        <!-- 只有玩家回合才启用要牌 / 停牌；发牌中（同一个区块还没有牌）一定要停用。 -->
        <div v-if="phase === BJ_PHASE.PlayerTurn" class="mt-3 grid grid-cols-2 -m-1 [&>*]:m-1">
          <button class="niu-button text-3.5" type="button" :disabled="!game.canAct" @click="game.act('hit')">{{ t('要牌') }}</button>
          <button class="rounded-2 border border-white/14 bg-transparent p-3 text-3.5 font-800 text-white disabled:cursor-not-allowed disabled:opacity-50" type="button" :disabled="!game.canAct" @click="game.act('stand')">{{ t('停牌') }}</button>
        </div>
        <button v-else class="niu-button mt-3 w-full text-3.5" type="button" :disabled="startDisabled" @click="onStart">{{ t(startLabel) }}</button>
        <!-- 游戏钱包不能用或手续费不足时的退路：用主钱包结算。 -->
        <button v-if="canSettleByMain" class="mt-2 w-full rounded-2 border border-#c69d4f/45 bg-transparent p-3 text-3.5 font-800 text-#f7c95d disabled:opacity-50" type="button" :disabled="game.state.busy" @click="game.settleByMain()">{{ t('用主钱包结算') }}</button>
        <p v-if="game.account && !game.state.shadow" class="m-0 mt-2 text-center text-3 text-#f0b36a">{{ t('连接钱包后即可开始游戏') }}</p>
        <button v-for="row in game.state.withdrawals" :key="row.token" class="niu-button mt-2 w-full" type="button" :disabled="game.state.busy" @click="game.withdraw(row.token)">{{ t('提领暂存款') }} {{ formatStake(row.amount, row.decimals) }} {{ row.symbol }}</button>
      </section>

      <section class="niu-game-section mt-3 px-4 py-4">
        <div class="flex items-center justify-between"><h2 class="m-0 text-4.5 font-900">{{ t('记录') }}</h2><span class="text-3 text-#9eafc2">{{ t('共{count}局', { count: game.state.history.length }) }}</span></div>
        <!-- 【补充说明】只记局号在本机，结果一律回链上读：局可能被别人的开局顺手结算掉。 -->
        <DScroller v-if="game.state.history.length" class="mt-3" :items="game.state.history" :min-item-size="108">
          <template #default="{ item }">
            <div class="pb-2">
              <div class="rounded-3 border border-#8da8c7/18 bg-#07182b px-3 py-2.5 text-3.5">
                <div class="flex items-center justify-between"><strong class="text-white/85">#{{ item.id }}</strong><span :class="netOf(item).isNegative() ? 'text-#ef7b7b' : netOf(item).isZero() ? 'text-#c5d0dc' : 'text-#70d6a3'">{{ t(OUTCOME_KEYS[item.outcome] || '待结算') }}</span></div>
                <div class="mt-2 flex items-center justify-between text-#c5d0dc"><span>{{ t('庄家') }} {{ item.dealerPoints }} {{ t('点') }}</span><span>{{ t('玩家') }} {{ item.playerPoints }} {{ t('点') }}</span></div>
                <div class="mt-2 flex items-center justify-between"><span class="text-#c5d0dc">{{ t('盈亏') }}</span><strong :class="netOf(item).isNegative() ? 'text-#ef7b7b' : netOf(item).isZero() ? 'text-#c5d0dc' : 'text-#70d6a3'">{{ netLabel(item) }}</strong></div>
              </div>
            </div>
          </template>
        </DScroller>
        <p v-else class="m-0 mt-3 text-3.5 text-#9eafc2">{{ t(game.account ? '暂无记录' : '连接钱包后查看注单') }}</p>
      </section>
    </div>
  </section>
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
import { useBlackjackGame } from '@/composables/useBlackjackGame';
import { BJ_PHASE } from '@/type/blackjack';
import { blackjackCardFace } from '@/web3/blackjack/contract';
import { formatStake } from '@/web3/houseGame/rules';
import { createGameAudioController, GAME_AUDIO_URLS, loadMp3 } from '@/utils';

type HistoryRow = { id: string; outcome: number; amount: string; payout: string; token: string; playerPoints: number; dealerPoints: number };

const { t, te } = useI18n();
const router = useRouter();
const soundStore = useSoundStore();
const game = useBlackjackGame();
const betAmounts = [1, 5, 10, 50];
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
const outcomeClass = computed(() => {
  const outcome = game.state.table?.outcome ?? 0;
  if (outcome === 1 || outcome === 2) return 'text-#70d6a3';
  if (outcome === 4 || outcome === 5) return 'text-#ef7b7b';
  return 'text-#f7c95d';
});
const stakeText = computed(() => {
  const round = game.state.round;
  if (!round) return `${betAmount.value || '—'} ${unit.value}`;
  return `${formatStake(round.amount, game.tokenDecimals(round.token))} ${game.tokenLabel(round.token)}`;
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
function balanceText(address: string): string {
  if (!game.account) return `${t('余额')} —`;
  const amount = game.state.tokenBalances[address.toLowerCase()];
  return amount === null || amount === undefined ? `${t('余额')} …` : `${t('余额')} ${amount}`;
}
function netOf(row: HistoryRow) { return ethers.BigNumber.from(row.payout).sub(row.amount); }
function netLabel(row: HistoryRow) {
  const net = netOf(row);
  const text = formatStake(net.abs(), game.tokenDecimals(row.token));
  return `${net.isNegative() ? '−' : net.isZero() ? '' : '+'}${text} ${game.tokenLabel(row.token)}`;
}
function toggleMute() { soundStore.set_item('muted', !soundStore.muted); gameAudio.syncSettings(); }
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: 'blackjack' }, ui: { header: { title: t('玩法介绍') } } }); }
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在开局时自动补足，这里不放「补足」。 */
function openSettings() { void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } }); }
async function onStart() {
  if (!game.account) { await game.connect(); return; }
  if (game.state.signatureRefused) { await game.signShadow(); return; }
  gameAudio.ensureAudio();
  await game.start(betAmount.value);
}
// 牌局结束时播一次输赢声；phase 回到 5 才算最终结果。
watch(() => [game.state.roundId, game.phase], ([, next], [, previous]) => {
  if (next === BJ_PHASE.Settled && previous !== BJ_PHASE.Settled && !document.hidden) gameAudio.playStageSound('settlement');
});
</script>

<style scoped>
.notice { display: flex; align-items: flex-start; gap: .5rem; margin: 0; border-left: 3px solid; border-radius: .5rem; padding: .55rem .75rem; font-size: .78rem; line-height: 1.45; }
.notice-icon { flex: 0 0 auto; width: .95rem; height: .95rem; margin-top: .1rem; }
.notice-info { border-color: rgb(141 168 199 / 55%); background: rgb(10 32 57 / 70%); color: #b9c8d8; }
.notice-warn { border-color: #f0b36a; background: rgb(58 42 18 / 65%); color: #f0b36a; }
.notice-error { border-color: #ef7b7b; background: rgb(58 22 32 / 65%); color: #ef7b7b; }
</style>
