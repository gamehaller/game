<template>
  <!-- 【补充说明】整个画面就是牌桌（与九点半同一套）：绒布铺满全屏，页首、牌局与底栏都直接压在桌面上。 -->
  <section class="niu-game-screen pj-screen" :style="feltScreenStyle()" @pointerdown.capture="prepareAudio" @keydown.capture="prepareAudio">
    <header class="niu-game-header">
      <GameBackButton />
      <!-- 用途：显示简洁的牌九页标题；内容：当前语言下的游戏名称 -->
      <div class="text-center"><h1 class="m-0 text-5.5 font-900">{{ t('牌九') }}</h1></div>
      <div class="flex items-center justify-self-end space-x-2">
        <button class="niu-game-icon-button" type="button" :aria-label="t('记录')" aria-haspopup="dialog" @click="openHistory">
          <span class="i-mdi:history h-5 w-5" aria-hidden="true" />
        </button>
        <GameHeaderMenu :muted="isMuted" settings trigger-class="niu-game-icon-button" @toggle-mute="toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>
    <div class="page-scroll relative min-h-0 flex flex-1 flex-col overflow-y-auto px-4 pb-4">
      <!--
        【补充说明】牌局本体从桌面区顶端排起、各区高度固定：提醒出现或消失、开奖换阶段时，两手牌都不会上下跳。
        期号与倒数当牌桌抬头：整局共用一手闲牌，赔率一律读链上的 multiplierBps。
      -->
      <section class="relative flex justify-center flex-1 flex-col pb-2 pt-[clamp(.25rem,3vh,2rem)]" :aria-label="t('牌九牌桌')">
        <HouseRoundBar :game="game" variant="felt" />
        <p class="m-0 mb-2 mt-1 text-center text-2.75 text-#dbc796/70">{{ t('小牌九 · 两张比大小') }} · {{ t('闲赢拿回{multiplier}倍', { multiplier: multiplierText }) }}</p>

        <template v-for="side in (['banker', 'player'] as const)" :key="side">
          <div v-if="side === 'banker'" class="flex items-center justify-center"><span class="felt-print">{{ t('庄家') }}</span></div>
          <!-- 流局与开奖前 tiles 全是 0，而 0 号牌是「天」；一律只在 hands 有值时才翻牌。牌型放在牌排正下方的点数签里。 -->
          <div class="relative flex min-h-24 items-center justify-center pb-7" :class="side === 'banker' ? 'mt-1' : ''">
            <div class="pj-hand"><PaiGowTile v-for="index in 2" :key="index" :tile="hands ? tileFace(side === 'banker' ? hands.banker[index - 1]! : hands.player[index - 1]!) : undefined" :hidden="!hands" /></div>
            <span v-if="hands" class="hand-score-pill" :class="{ 'hand-score-pill--top': (side === 'banker' ? hands.bankerLabel : hands.playerLabel) === '至尊宝' }">{{ t(side === 'banker' ? hands.bankerLabel : hands.playerLabel) }}</span>
          </div>
          <div class="pj-names">{{ hands ? (side === 'banker' ? hands.banker : hands.player).map(id => t(tileName(id))).join(' · ') : '' }}</div>

          <!-- 中央区固定高度：等待、开牌、结果三种画面在这里换，不会把下方的牌推上推下。 -->
          <div v-if="side === 'banker'" class="relative my-1 h-24 flex flex-col items-center justify-center text-center" role="status" aria-live="polite" data-testid="paigow-result">
            <span v-if="!hands && !drawing" class="felt-print felt-print--light">{{ t('庄') }} VS {{ t('闲') }}</span>
            <strong v-else class="pj-result">{{ t(resultTitle) }}</strong>
            <span class="mt-2 text-3 text-#c8d9c9">{{ hands || drawing ? resultDetail : t(stageText) }}</span>
            <small v-if="hands" class="pj-verdict">{{ t(verdict) }}</small>
            <small v-if="hands && game.state.verified !== null" class="pj-verdict">{{ t(game.state.verified ? '已用锁定区块重算结果，一致' : '结果与锁定区块不一致') }}</small>
          </div>
        </template>
        <div class="mt-2.5 flex items-center justify-center"><span class="felt-print">{{ t('你') }}</span></div>

        <!-- 最近结果：闲 / 庄 / 流，每局一格；整行高度常驻，第一局开奖前也不会推动版面。 -->
        <!-- 【补充说明】牌桌不再展示最近庄闲记录，这一行已拿掉。 -->
      </section>

      <!-- 开奖进度、暂停、名单与流局提醒只在有事时出现；出现在牌桌下方，不推动牌局。 -->
      <HouseGameNotices :game="game" class="mt-3" />
      <!-- 有奖金或暂存款待领时提醒一声，点了打开记录抽屉去领；钱不能藏在抽屉里没人知道。 -->
      <button v-if="game.claimable.length || game.state.withdrawals.length" class="nt-rail-button mt-3 min-h-11 border-#c69d4f/60 rounded-full px-5 py-3 text-3.5 font-800 text-#f2d58d" type="button" @click="openHistory">
        {{ t('全部领取') }} ({{ game.claimable.length + game.state.withdrawals.length }})
      </button>
    </div>

    <!-- 下注底栏（共用 GameBetBar）：上行叠筹码，下行「设置」打开下注设置与「开始」。牌九仍然只能押闲，按钮改叫开始是为了和其它牌桌一致。 -->
    <GameBetBar
      :chips="betChips"
      :counts="chipCounts"
      :amount="betAmount"
      :unit="unit"
      :tokens="fieldTokens"
      :token="game.state.token"
      :token-locked="game.state.busy"
      @token="token => (game.state.token = token)"
      :caption="`${t('本局下注')} ${placedTotal}`"
      :can-clear="Number(betAmount || 0) > 0"
      :locked="!game.canBet || game.state.busy"
      :more-when-locked="true"
      :chip-disabled="chip => (chipCounts[chip] ?? 0) >= MAX_CHIPS_PER_DENOMINATION"
      @chip="stepChip"
      @clear="clearChips"
      @more="openBetSheet"
    >
      <button class="bet-bar-primary" type="button" :disabled="game.state.busy || (game.account ? !game.canBet : false)" data-testid="paigow-start" @click="placeBet">
        <span v-if="startLabel === '开始'" class="i-mdi:play mr-1 inline-block h-5 w-5 align-[-0.3em]" aria-hidden="true" />{{ t(startLabel) }}
      </button>
    </GameBetBar>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ethers } from 'ethers';
import { feltScreenStyle } from '@/utils';
import { useI18n } from 'vue-i18n';
import { show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import PaiGowTile from '@/components/PaiGowTile/index.vue';
import HouseRoundBar from '@/components/HouseRoundBar/index.vue';
import HouseGameNotices from '@/components/HouseGameNotices/index.vue';
import GameBetBar from '@/components/GameBetBar/index.vue';
import HouseGameHistory from '@/components/HouseGameHistory/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import { useHouseFieldTokens } from '@/composables/useHouseFieldTokens';
import { useHouseGame } from '@/composables/useHouseGame';
import { useHouseDraw } from '@/composables/useHouseDraw';
import { useHouseGameAudio } from '@/composables/useHouseGameAudio';
import { formatStake } from '@/web3/houseGame/rules';
import { rakePercentText } from '@/web3/houseRake';
import { paiGowHandLabel, paiGowTileFace, paiGowTileName } from '@/web3/houseGame/paiGowTiles';
import { isDrawnRound, isForfeitRound } from '@/web3/drawRound';

const { t } = useI18n();
const game = useHouseGame(() => 'paigow');
const betChips = ['10', '50', '100', '500'] as const;
/** 单一面额最多 20 枚：与九点半一致，角标与合计才不会失控。 */
const MAX_CHIPS_PER_DENOMINATION = 20;
/** 底栏筹码组注结果（面额 -> 枚数）；一进来默认一枚最小注，表单就是可下注状态。 */
const chipCounts = ref<Record<string, number>>({ '10': 1 });
const betAmount = ref('10');
const fieldTokens = useHouseFieldTokens(game);
const unit = computed(() => game.state.tokenInfo?.symbol || game.tokenLabel(game.state.token));
const stakeDecimals = computed(() => game.state.tokenInfo?.decimals ?? 18);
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
 * 【补充说明】点「开始」后先收起的上一局局号。
 * 使用场景：牌桌翻牌与中央结果；`placeBet` 在真正送注前写入。
 * 使用说明：只挡住这一局的展示。下一局开奖后 `displayedRound` 换成新局号，牌会再翻开。连接钱包那一次不清牌。
 */
const clearedRoundId = ref('');
/** 【补充说明】底栏主按钮文案。使用场景：牌九下注栏。使用说明：能下注时写「开始」，不再写「押闲」。 */
const startLabel = computed(() => {
  if (game.state.busy) return '处理中';
  if (!game.account) return '连接钱包';
  if (!game.canBet) return '等待下一局';
  return '开始';
});

/**
 * 【补充说明】可以翻牌的那一手。
 * 使用说明：只有「已开奖且有熵」才给值；开奖前与流局都回 null，让模板画牌背。
 *   流局时 `tiles` 是 `[0,0,0,0]`，而 0 号牌是「天」，直接画会变成四张天牌。
 */
const hands = computed(() => {
  const round = displayedRound.value;
  if (!round || round.id === clearedRoundId.value || drawing.value || !isDrawnRound(round) || round.tiles.length !== 4) return null;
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
  if (round && round.id !== clearedRoundId.value && isForfeitRound(round)) return '流局未在期限内开奖';
  return '等待发牌';
});
const resultTitle = computed(() => {
  const hand = hands.value;
  if (!hand) return stageText.value === '自动开牌中' ? '自动开牌中' : '两张定胜负';
  if (hand.playerWins) return '闲赢';
  return hand.tie ? '平手归庄' : '庄赢';
});
/**
 * 【补充说明】牌桌中央的本局金额，跟记录抽屉「中奖」用同一口径。
 * 【补充说明】记录抽屉不再写「中奖」，这里仍按链上 payout 显示本局拿回。
 * 使用说明：链上 `payout` 是闲赢拿回的总额（含本金），押 10、1.94 倍显示 19.4，不要减本金变成净利 9.4。
 *   输局没有派彩，仍显示扣掉的本金。没押这一局就只显示局号。
 */
const resultDetail = computed(() => {
  const round = displayedRound.value;
  if (!round) return t('对子优先，其余比点数');
  if (!hands.value) return t('本局积分已锁定');
  const bets = game.state.bets.filter(bet => bet.roundId === round.id);
  if (!bets.length) return `#${round.id}`;
  const decimals = game.tokenDecimals(bets[0]!.token);
  const unit = game.tokenLabel(bets[0]!.token);
  const payout = bets.reduce((total, bet) => total.add(bet.outcome === 1 ? bet.payout : 0), ethers.constants.Zero);
  if (payout.gt(0)) return `${formatStake(payout, decimals)} ${unit}`;
  const stake = bets.reduce((total, bet) => total.add(bet.amount), ethers.constants.Zero);
  return `−${formatStake(stake, decimals)} ${unit}`;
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

async function placeBet() {
  if (game.state.busy) return;
  prepareAudio();
  if (!game.account) { await game.connect(); return; }
  // 开始这一局时先把上一局翻开的牌收回去，避免旧结果还压在新注上面。
  if (displayedRound.value?.id) clearedRoundId.value = displayedRound.value.id;
  const account = game.account;
  const roundId = game.state.round?.id;
  await game.place([{ value: 'player', amount: betAmount.value }], () => {
    if (roundId) betAccepted(roundId, account);
  });
}
/** 底栏筹码：点一下叠一枚；下注额始终由枚数算出，避免两份真相。 */
function stepChip(denomination: string) {
  const counts = { ...chipCounts.value, [denomination]: Math.min((chipCounts.value[denomination] ?? 0) + 1, MAX_CHIPS_PER_DENOMINATION) };
  chipCounts.value = counts;
  betAmount.value = String(betChips.reduce((total, value) => total + Number(value) * (counts[value] ?? 0), 0));
}
function clearChips() { chipCounts.value = {}; betAmount.value = '0'; }
function resetChips() { chipCounts.value = { '10': 1 }; betAmount.value = '10'; }

const { openBetSheet: showBetSheet, openHistorySheet } = useGameSheets();
/** 下注设置抽屉：代币、自定义金额、单注上下限与庄家额度；筹码在底栏上点。 */
function openBetSheet() {
  showBetSheet({
    view: () => ({
      tokens: fieldTokens.value,
      selectedToken: game.state.token,
      account: game.account,
      amount: betAmount.value,
      unit: unit.value,
      caption: `${t('本局下注')} ${placedTotal.value} ${unit.value}`,
      custom: true,
      customValue: Object.keys(chipCounts.value).length ? '' : betAmount.value,
      locked: !game.canBet || game.state.busy,
      notes: [
        capText.value ? `${t('单注上限')} ${capText.value} ${unit.value}` : '',
        !game.limitsReady || game.state.minBet !== '0' ? `${t('单注最低')} ${game.limitsReady ? formatStake(game.state.minBet, stakeDecimals.value) : '—'}` : '',
        game.limitsReady && game.state.maxBet !== '0' ? `${t('单注最高')} ${formatStake(game.state.maxBet, stakeDecimals.value)}` : '',
        `${t('庄家可用额度')} ${game.limitsReady ? formatStake(game.state.liquidity, stakeDecimals.value) : '—'}`,
        t('每局由锁定区块决定发牌 · 平手归庄'),
        // 庄家抽水不为 0 才列出；画面上的「闲赢拿回 X 倍」已经是扣完的净赔率。
        game.state.rakeBps ? t('赔率已扣庄家抽水{rate}%（只抽赢的净利）', { rate: rakePercentText(game.state.rakeBps) }) : '',
      ].filter(Boolean),
    }),
    update: (patch) => {
      if (patch.selectedToken !== undefined) game.state.token = patch.selectedToken;
      if (patch.clear) { clearChips(); return; }
      if (patch.amount !== undefined) { chipCounts.value = {}; betAmount.value = patch.amount; }
    },
    connect: () => void game.connect(),
  });
}
/** 记录抽屉：注单、全部领取与开奖验证（原本放在页尾）。 */
/** 【补充说明】牌九记录只留注单，不再附开奖验证。 */
function openHistory() { openHistorySheet(HouseGameHistory, () => ({ game })); }
function openRules() {
  void show_popup('gameIntroduction', { props: { gameKey: 'paiGow', duration: game.state.duration, cutoff: game.state.cutoff, multiplier: game.odds('player') }, ui: { header: { title: t('玩法介绍') } } });
}
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在下注时自动补足，这里不放「补足」。 */
function openSettings() {
  void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } });
}
watch([() => game.state.round?.id, () => game.state.token, () => game.account], resetChips);
watch(() => [betAmount.value, game.state.syncedAt], () => { if (game.canBet) void game.quote('player').catch(() => {}); });
</script>
<style scoped>
.pj-screen{color:#f5e8cc}.pj-hand{display:flex;justify-content:center;gap:16px;margin:4px 0}.pj-names{font-size:11px;min-height:16px;color:#c0d0be;text-align:center}.pj-result{display:block;color:#ffe0a0;font:700 19px serif}.pj-verdict{display:block;margin-top:7px;font-size:11px;color:#b7ccbc}
/* 最近结果：一局一格，闲 / 庄 / 流各一个颜色。 */
/* 【补充说明】最近庄闲色点已从牌桌拿掉，对应样式一并去掉。 */
button{cursor:pointer}button:focus-visible{outline:2px solid #fff2b6;outline-offset:3px}@media(min-width:700px){.pj-hand{gap:24px}}
</style>
