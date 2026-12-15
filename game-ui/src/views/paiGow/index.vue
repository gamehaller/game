<template>
  <section class="niu-game-screen pj-screen" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="pj-header">
      <button type="button" class="niu-game-icon-button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })"><span class="i-mdi:chevron-left h-6 w-6" /></button>
      <!-- 用途：显示简洁的牌九页标题；内容：当前语言下的游戏名称 -->
      <h1 class="m-0 font-serif text-6 font-800">{{ t('牌九') }}</h1>
      <div class="flex">
        <GameHeaderMenu :muted="isMuted" settings @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>
    <div class="page-scroll pj-content">
      <div class="pj-table" :aria-label="t('牌九牌桌')">
        <!-- 期号与倒数当牌桌抬头：整局共用一手闲牌，赔率一律读链上的 multiplierBps。 -->
        <HouseRoundBar :game="game" variant="bar" />
        <div class="pj-table-top mt-3"><span>{{ t('小牌九 · 两张比大小') }}</span><span>{{ t('闲赢拿回{multiplier}倍', { multiplier: multiplierText }) }}</span></div>
        <div v-for="side in (['banker', 'player'] as const)" :key="side" class="pj-seat">
          <div class="pj-seat-title">
            {{ t(side === 'banker' ? '庄家' : '你') }}
            <span v-if="hands">{{ t(side === 'banker' ? hands.bankerLabel : hands.playerLabel) }}</span>
          </div>
          <!-- 流局与开奖前 tiles 全是 0，而 0 号牌是「天」；一律只在 hands 有值时才翻牌。 -->
          <div class="pj-hand"><PaiGowTile v-for="index in 2" :key="index" :tile="hands ? tileFace(side === 'banker' ? hands.banker[index - 1]! : hands.player[index - 1]!) : undefined" :hidden="!hands" /></div>
          <div class="pj-names">{{ hands ? (side === 'banker' ? hands.banker : hands.player).map(id => t(tileName(id))).join(' · ') : t(stageText) }}</div>
          <div v-if="side === 'banker'" class="pj-status" role="status" aria-live="polite" data-testid="paigow-result">
            <strong>{{ t(resultTitle) }}</strong>
            <span>{{ resultDetail }}</span>
            <small v-if="hands" class="pj-verdict">{{ t(verdict) }}</small>
            <small v-if="game.state.verified !== null" class="pj-verdict">{{ t(game.state.verified ? '已用锁定区块重算结果，一致' : '结果与锁定区块不一致') }}</small>
          </div>
        </div>
        <!-- 最近结果：闲 / 庄 / 流，每局一格。 -->
        <div v-if="game.state.recent.length" class="pj-recent">
          <span v-for="round in game.state.recent.slice(0, 10)" :key="round.id" class="pj-recent-dot" :class="recentClass(round)" :title="`#${round.id}`">{{ t(recentLabel(round)) }}</span>
        </div>
      </div>

      <!-- 开奖进度、暂停、名单与流局提醒只在有事时出现。 -->
      <HouseGameNotices :game="game" />

      <section class="pj-controls" :aria-label="t('下注')">
        <div class="pj-control-title"><strong>{{ t('押闲') }}</strong><span>{{ t('同牌力庄赢') }}</span></div>
        <HouseGameWallet :game="game" />
        <div class="mt-3 flex items-center justify-between gap-3">
          <span class="text-3.5 text-#c5d0dc">{{ t('下注金额') }}</span>
          <strong class="text-4 text-#f5d58e">{{ betAmount || '—' }} {{ unit }}</strong>
        </div>
        <ChipTray v-model="betAmount" class="mt-2" :amounts="betAmounts" :disabled="!game.canBet" />
        <input v-model="betAmount" class="pj-amount mt-3" type="text" inputmode="decimal" :aria-label="t('自定义金额')" :placeholder="t('自定义金额')" :disabled="!game.canBet" />
        <p v-if="capText" class="m-0 mt-2 text-3 text-#a9bcb8">{{ t('单注上限') }} {{ capText }} {{ unit }}</p>
        <div class="pj-total"><span>{{ t('本局下注') }}</span><strong>{{ placedTotal }} {{ unit }}</strong></div>
        <button class="pj-primary mt-4" type="button" :disabled="game.state.busy || (game.account ? !game.canBet : false)" data-testid="paigow-start" @click="placeBet">
          {{ t(game.state.busy ? '处理中' : !game.account ? '连接钱包' : !game.canBet ? '等待下一局' : '押闲') }}
        </button>
        <p class="pj-note">{{ t('每局由锁定区块决定发牌 · 平手归庄 · 不抽水') }}</p>
      </section>

      <HouseGameHistory :game="game" />
      <HouseGameFairness :game="game" />
      <button type="button" class="pj-rule-link" @click="openRules">{{ t('查看完整规则与牌型顺序') }} →</button>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ethers } from 'ethers';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import PaiGowTile from '@/components/PaiGowTile/index.vue';
import ChipTray from '@/components/ChipTray/index.vue';
import HouseRoundBar from '@/components/HouseRoundBar/index.vue';
import HouseGameNotices from '@/components/HouseGameNotices/index.vue';
import HouseGameWallet from '@/components/HouseGameWallet/index.vue';
import HouseGameHistory from '@/components/HouseGameHistory/index.vue';
import HouseGameFairness from '@/components/HouseGameFairness/index.vue';
import { useHouseGame } from '@/composables/useHouseGame';
import { useHouseDraw } from '@/composables/useHouseDraw';
import { useHouseGameAudio } from '@/composables/useHouseGameAudio';
import { formatStake } from '@/web3/houseGame/rules';
import { paiGowHandLabel, paiGowTileFace, paiGowTileName } from '@/web3/houseGame/paiGowTiles';
import { isDrawnRound, isForfeitRound } from '@/web3/drawRound';
import type { HouseRound } from '@/type/houseGame';

const router = useRouter();
const { t } = useI18n();
const game = useHouseGame(() => 'paigow');
const betAmounts = [10, 50, 100, 500];
const betAmount = ref('10');
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
/** 赔率一律读链上的 `multiplierBps()`，不要写死 2 倍（营运方已定为 1.94）。 */
const multiplierText = computed(() => {
  const odds = game.odds('player');
  return odds ? String(Math.round(odds * 10000) / 10000) : '—';
});
const { displayedRound, drawing, revealing } = useHouseDraw(
  () => game.state.recent[0] ?? null,
  () => game.state.round?.status === 1 && game.state.round.revealTime <= game.now && game.state.round.id !== game.state.recent[0]?.id,
  // V2 不会出现作废；流局是「已开奖但没有熵」。
  () => Boolean(game.state.round && isForfeitRound(game.state.round)),
  () => game.state.kind,
);
const { isMuted, toggleMute, prepareAudio, betAccepted } = useHouseGameAudio(game, { displayedRound, drawing, revealing });

/**
 * 【补充说明】可以翻牌的那一手。
 * 使用说明：只有「已开奖且有熵」才给值；开奖前与流局都回 null，让模板画牌背。
 *   流局时 `tiles` 是 `[0,0,0,0]`，而 0 号牌是「天」，直接画会变成四张天牌。
 */
const hands = computed(() => {
  const round = displayedRound.value;
  if (!round || drawing.value || !isDrawnRound(round) || round.tiles.length !== 4) return null;
  return {
    player: [round.tiles[0]!, round.tiles[1]!],
    banker: [round.tiles[2]!, round.tiles[3]!],
    playerLabel: paiGowHandLabel(round.playerScore),
    bankerLabel: paiGowHandLabel(round.bankerScore),
    playerWins: round.playerWins,
    tie: round.playerScore === round.bankerScore,
  };
});
const stageText = computed(() => {
  if (drawing.value) return '自动开牌中';
  const round = displayedRound.value;
  if (round && isForfeitRound(round)) return '流局未在期限内开奖';
  return '等待发牌';
});
const resultTitle = computed(() => {
  const hand = hands.value;
  if (!hand) return stageText.value === '自动开牌中' ? '自动开牌中' : '两张定胜负';
  if (hand.playerWins) return '闲赢';
  return hand.tie ? '平手归庄' : '庄赢';
});
const resultDetail = computed(() => {
  const round = displayedRound.value;
  if (!round) return t('对子优先，其余比点数');
  if (!hands.value) return t('本局积分已锁定');
  const bets = game.state.bets.filter(bet => bet.roundId === round.id);
  if (!bets.length) return `#${round.id}`;
  const net = bets.reduce((total, bet) => total.sub(bet.amount).add(bet.outcome === 1 ? bet.payout : 0), ethers.constants.Zero);
  const decimals = game.tokenDecimals(bets[0]!.token);
  return `${net.isNegative() ? '−' : '+'}${formatStake(net.abs(), decimals)} ${game.tokenLabel(bets[0]!.token)}`;
});
const verdict = computed(() => {
  const hand = hands.value;
  if (!hand) return '';
  if (hand.playerLabel.includes('对') || hand.bankerLabel.includes('对') || hand.playerLabel === '至尊宝' || hand.bankerLabel === '至尊宝') return '对子优先，按牌型顺序比较';
  if (hand.tie) return '同牌力，庄家胜';
  return '点数较大的一方获胜';
});
const capText = computed(() => {
  const cap = game.state.caps.player;
  return cap === undefined ? '' : formatStake(cap, game.state.tokenInfo?.decimals ?? 18);
});
const placedTotal = computed(() => formatStake(game.state.bets
  .filter(bet => bet.roundId === game.state.round?.id && bet.token.toLowerCase() === game.state.token.toLowerCase())
  .reduce((total, bet) => total.add(bet.amount), ethers.constants.Zero), game.state.tokenInfo?.decimals ?? 18));

function tileFace(id: number) { return paiGowTileFace(id); }
function tileName(id: number) { return paiGowTileName(id); }
function recentLabel(round: HouseRound) { return isForfeitRound(round) ? '流' : round.playerWins ? '闲' : '庄'; }
function recentClass(round: HouseRound) {
  return isForfeitRound(round) ? 'pj-recent-void' : round.playerWins ? 'pj-recent-player' : 'pj-recent-banker';
}

async function placeBet() {
  if (game.state.busy) return;
  prepareAudio();
  if (!game.account) { await game.connect(); return; }
  const account = game.account;
  const roundId = game.state.round?.id;
  await game.place([{ value: 'player', amount: betAmount.value }], () => {
    if (roundId) betAccepted(roundId, account);
  });
}
function openRules() {
  void show_popup('gameIntroduction', { props: { gameKey: 'paiGow', duration: game.state.duration, cutoff: game.state.cutoff, multiplier: game.odds('player') }, ui: { header: { title: t('玩法介绍') } } });
}
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在下注时自动补足，这里不放「补足」。 */
function openSettings() {
  void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } });
}
watch([() => game.state.round?.id, () => game.state.token, () => game.account], () => { betAmount.value = '10'; });
watch(() => [betAmount.value, game.state.syncedAt], () => { if (game.canBet) void game.quote('player').catch(() => {}); });
</script>
<style scoped>
.pj-screen{background:radial-gradient(ellipse at top,#123c3b,#071b25 65%);color:#f5e8cc}.pj-header{display:flex;align-items:center;justify-content:space-between;padding:16px;flex-shrink:0}.pj-header button{width:44px;height:44px}.pj-content{padding:0 14px 28px}.pj-content>*+*{margin-top:16px}.pj-table{border:2px solid #a58a54;border-radius:22px;padding:14px;background:radial-gradient(ellipse,#21574d,#10392f);box-shadow:inset 0 0 0 5px #102d2d,0 8px 24px #0004}.pj-table-top{display:flex;justify-content:space-between;gap:8px;color:#dbc796;font-size:10px;border-bottom:1px solid #d2b97933;padding:0 0 12px}.pj-seat{text-align:center;padding-top:14px}.pj-seat-title{font-size:14px;color:#eee1ba}.pj-seat-title span{font-size:12px;color:#9fd4be;margin-left:8px}.pj-hand{display:flex;justify-content:center;gap:16px;margin:12px 0}.pj-names{font-size:11px;min-height:16px;color:#c0d0be}.pj-status{margin:16px 0 0;padding:12px;border-top:1px solid #b49a5c44;border-bottom:1px solid #b49a5c44;background:#061f2466}.pj-status strong{display:block;color:#ffe0a0;font:700 19px serif}.pj-status span{display:block;margin-top:6px;font-size:12px;color:#c8d9c9}.pj-verdict{display:block;margin-top:7px;font-size:11px;color:#b7ccbc}.pj-controls{padding:16px;border:1px solid #b49a5c44;border-radius:16px;background:#0a202b}.pj-control-title{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px}.pj-control-title span{font-size:11px;color:#b4beb9}.pj-amount{width:100%;box-sizing:border-box;border:1px solid #6b827b;border-radius:10px;background:#07182b;color:#f5eddc;padding:10px 12px;font-size:14px}.pj-amount:disabled{opacity:.45;cursor:not-allowed}.pj-total{display:flex;align-items:center;justify-content:space-between;margin-top:12px;border:1px solid #b49a5c33;border-radius:10px;background:#07182b;padding:10px 12px;font-size:13px}.pj-total strong{color:#f5d58e}.pj-primary{width:100%;padding:14px 6px;border:1px solid #f7e0a4;border-radius:10px;background:linear-gradient(110deg,#f6dfaa,#c89d54);color:#182d30;font-size:16px;font-weight:800}.pj-primary:disabled{opacity:.45;cursor:not-allowed}.pj-note{text-align:center;font-size:11px;color:#a9bcb8;line-height:1.8;margin:12px 0 0}.pj-rule-link{display:block;border:0;background:transparent;color:#ebcc89;font-size:13px;padding:12px;margin-left:auto;margin-right:auto}
/* 最近结果：一局一格，闲 / 庄 / 流各一个颜色。 */
.pj-recent{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin-top:14px}
.pj-recent-dot{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;font-size:11px;font-weight:800}
.pj-recent-player{background:#1e5a43;color:#9ee1b5}.pj-recent-banker{background:#5a2b26;color:#e5ae9f}.pj-recent-void{background:#3a3a30;color:#c9c3a8}
button{cursor:pointer}button:focus-visible{outline:2px solid #fff2b6;outline-offset:3px}@media(min-width:700px){.pj-content{max-width:660px;width:100%;box-sizing:border-box;margin:auto}.pj-table{padding:20px}.pj-hand{gap:24px}}
</style>
