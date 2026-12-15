<template>
  <section class="niu-game-screen" :style="{ '--coin-art': `url(${coinFaces})` }" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="niu-game-header">
      <button class="niu-game-back" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })">
        ‹ {{ t('返回') }}
      </button>
      <div class="text-center">
        <h1 class="m-0 text-5.5 font-900">{{ t('猜正反') }}</h1>
      </div>
      <div class="flex items-center justify-self-end">
        <GameHeaderMenu :muted="isMuted" settings @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll px-4 pb-8">
      <!-- 【补充说明】期号与倒数并进开奖卡当标题：倒数是这页最常看的数字，不再单独占一个只有一行字的盒子。 -->
      <section class="niu-game-section p-4">
        <HouseRoundBar :game="game" variant="header" title="开奖结果" />
        <!-- 本期结果在上、历史在下：大的先看到，小的作注脚，和幸运数字的开奖台同一套顺序。 -->
        <div class="coin-stage mt-4" :aria-busy="drawing">
          <template v-if="drawing || displayedRound">
            <span class="stage-caption" role="status">{{ t(drawing ? '开奖中' : '上期开奖结果') }}</span>
            <div class="draw-coin" :class="{ 'coin-flipping': drawing, 'coin-revealing': revealing, 'coin-tail': displayedRound?.result === 2 }" role="img" :aria-label="drawing ? t('开奖中') : t(displayedRound?.result === 1 ? '正面' : '反面')">
              <span class="coin-face coin-art coin-heads" aria-hidden="true" />
              <span class="coin-face coin-back coin-art coin-tails" aria-hidden="true" />
            </div>
          </template>
          <span v-else class="py-4 text-3.5 text-#9eafc2">{{ t('等待开奖') }}</span>
          <div v-if="resultHistory.length" class="recent-results">
            <span class="stage-caption">{{ t('最近7期开奖结果') }}</span>
            <div class="result-history">
              <span v-for="item in resultHistory" :key="item.id" class="result-history-item" role="img" :aria-label="item.result === 1 ? t('正面') : t('反面')">
                <span class="history-dot coin-art" :class="item.result === 1 ? 'coin-heads' : 'coin-tails'" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>
      </section>

      <!-- 开奖进度、暂停、流局提醒等只在有事时出现，没事不留空盒子。 -->
      <HouseGameNotices :game="game" class="mt-3" />

      <section class="niu-game-section mt-4 p-4">
        <div class="flex items-center justify-between">
          <h2 class="m-0 text-4.5 font-900">{{ t('选择下注') }}</h2>
          <span class="text-3 text-#9eafc2">{{ t('中奖拿回') }} {{ game.odds('heads') || '—' }}x</span>
        </div>
        <HouseGameWallet :game="game" />
        <div class="mt-4 grid grid-cols-2 -m-1.5 [&>*]:m-1.5">
          <button v-for="option in options" :key="option.value" class="side-option flex min-h-26 flex-col items-center justify-center rounded-4 border border-solid border-#8da8c7/35 bg-#0c2948 px-3 py-4 text-3.5 font-800 text-#f8f0de transition-colors disabled:cursor-not-allowed disabled:opacity-55" :class="{ 'border-#e0bd72 bg-#49391d text-#f2d58d shadow-[0_0_0_1px_rgba(224,189,114,0.25)]': selectedSide === option.value }" type="button" :disabled="!game.canBet" @click="selectedSide = option.value">
            <span class="option-coin coin-art" :class="option.value === 'heads' ? 'coin-heads' : 'coin-tails'" aria-hidden="true" />
            <span>{{ t(option.label) }}</span>
            <small class="text-3 text-#c5d0dc">{{ game.odds(option.value) || '—' }}x</small>
          </button>
        </div>
        <!-- 金额区照着下注的顺序排：先看要押多少，再挑筹码或自己打，最后才是上限与本局合计。 -->
        <div class="mt-4 flex items-center justify-between gap-3">
          <span class="text-3.5 text-#c5d0dc">{{ t('下注金额') }}</span>
          <strong class="text-4 text-#f7c95d">{{ betAmount || '—' }} {{ unit }}</strong>
        </div>
        <ChipTray v-model="betAmount" class="mt-2" :amounts="betAmounts" :disabled="!game.canBet" />
        <input v-model="betAmount" class="mt-3 w-full box-border rounded-3 border border-white/20 bg-#07182b px-3 py-2 text-white" type="text" inputmode="decimal" :aria-label="t('自定义金额')" :placeholder="t('自定义金额')" :disabled="!game.canBet" />
        <p v-if="selectedSide && game.state.caps[selectedSide] !== undefined" class="mb-0 mt-2 text-3 text-#9eafc2">{{ t('单注上限') }} {{ formatStake(game.state.caps[selectedSide]!, game.state.tokenInfo?.decimals ?? 18) }} {{ unit }}</p>
        <div class="mt-3 flex items-center justify-between rounded-3 border border-#8da8c7/18 border-solid bg-#07182b px-3 py-2.5 text-3.5">
          <span class="text-#b9c8d8">{{ t('本局下注') }}</span>
          <strong class="text-#f7c95d">{{ placedTotal }} {{ unit }}</strong>
        </div>
        <button class="niu-button mt-4 w-full" type="button" :disabled="game.state.busy || (game.account ? !game.canBet || !selectedSide : false)" @click="startDraw">
          {{ t(game.state.busy ? '处理中' : !game.account ? '连接钱包' : !game.canBet ? '等待下一局' : '确认下注') }}
        </button>
      </section>

      <HouseGameHistory :game="game" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import HouseRoundBar from '@/components/HouseRoundBar/index.vue';
import HouseGameNotices from '@/components/HouseGameNotices/index.vue';
import ChipTray from '@/components/ChipTray/index.vue';
import HouseGameWallet from '@/components/HouseGameWallet/index.vue';
import HouseGameHistory from '@/components/HouseGameHistory/index.vue';
import { useHouseGame } from '@/composables/useHouseGame';
import { useHouseDraw } from '@/composables/useHouseDraw';
import { useHouseGameAudio } from '@/composables/useHouseGameAudio';
import { ethers } from 'ethers';
import { formatStake } from '@/web3/houseGame/rules';
import { isForfeitRound } from '@/web3/drawRound';
import { loadPng } from '@/utils';
const coinFaces = loadPng('coin_heads_tails');
const { t } = useI18n();
const router = useRouter();
const game = useHouseGame(() => 'coin');
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
const options = [{ value: 'heads', label: '正面' }, { value: 'tails', label: '反面' }];
const betAmounts = [10, 50, 100, 200];
const selectedSide = ref('');
const betAmount = ref('10');
const { displayedRound, drawing, revealing } = useHouseDraw(
  () => game.state.recent[0] ?? null,
  () => game.state.round?.status === 1 && game.state.round.revealTime <= game.now && game.state.round.id !== game.state.recent[0]?.id,
  // V2 不会出现作废；流局是「已开奖但没有熵」。
  () => Boolean(game.state.round && isForfeitRound(game.state.round)),
  () => game.state.kind,
);
const resultHistory = computed(() => game.state.recent.filter(round => displayedRound.value && BigInt(round.id) <= BigInt(displayedRound.value.id)).slice(0, 7));
const placedTotal = computed(() => formatStake(game.state.bets
  .filter(bet => bet.roundId === game.state.round?.id && bet.token.toLowerCase() === game.state.token.toLowerCase())
  .reduce((total, bet) => total.add(bet.amount), ethers.constants.Zero), game.state.tokenInfo?.decimals ?? 18));
const { isMuted, toggleMute, prepareAudio, betAccepted } = useHouseGameAudio(game, { displayedRound, drawing, revealing });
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
  betAmount.value = '10';
});
watch(() => [selectedSide.value, game.state.syncedAt], () => { if (selectedSide.value && game.canBet) void game.quote(selectedSide.value).catch(() => {}); });
</script>

<style scoped>
/* 开奖台沿用幸运数字那张：同一组圆角与金色辉光，两款游戏看起来是同一个厅。 */
.coin-stage { display: grid; min-height: 9rem; justify-items: center; align-content: center; gap: .85rem; border-radius: 1rem; background: radial-gradient(circle, rgb(247 201 93 / 12%), rgb(17 26 38 / 65%)); padding: 1rem .75rem 1.1rem; perspective: 800px; }
.stage-caption { color: rgb(255 255 255 / 55%); font-size: .7rem; }
.recent-results { display: grid; width: 100%; justify-items: center; gap: .35rem; }
.result-history { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .5rem; }
.result-history-item { display: grid; place-items: center; }
.history-outcome { font-size: .75rem; font-weight: 800; }
.result-win { color: #70d6a3; }
.result-loss { color: #ef7b7b; }
.coin-art { display: block; border-radius: 50%; background-image: var(--coin-art); background-repeat: no-repeat; background-size: 200% 100%; }
.coin-heads { background-position: left center; }
.coin-tails { background-position: right center; }
.option-coin { width: 2.25rem; height: 2.25rem; }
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
