<template>
  <section class="niu-game-screen" @pointerdown.capture="game.prepareAudio" @keydown.capture="game.prepareAudio">
    <header class="niu-game-header">
      <GameBackButton />
      <div class="text-center"><h1 class="m-0 text-5.5 font-900">{{ t(game.definition.title) }}</h1></div>
      <div class="flex items-center justify-self-end space-x-2">
        <button class="niu-game-icon-button" type="button" :aria-label="t('记录')" aria-haspopup="dialog" @click="openHistory">
          <span class="i-mdi:history h-5 w-5" aria-hidden="true" />
        </button>
        <GameHeaderMenu :muted="isMuted" settings trigger-class="niu-game-icon-button" @toggle-mute="game.toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll relative min-h-0 flex flex-1 flex-col overflow-y-auto px-3 pb-4 [&>*]:shrink-0 [&>*+*]:mt-4">
      <!-- 盘面在页首与底栏之间垂直置中，与其他游戏一致；放不下时照常捲动。 -->
      <div class="flex flex-1 flex-col justify-center pt-2">
      <!--
        跑灯盘：24 格来自链上 board()，倍率含本金，LUCK 不计奖；直式 5×9 一圈，LUCK 在左右栏正中。
        宽度一律撑满（左右不留白）；高度照 7:9 算，矮屏时最多 62vh；每列有最低高度（TILE_MIN_HEIGHT），再矮就让盘面变高、页面捲动。
      -->
      <section class="mx-auto box-border w-full border-2 [container-type:inline-size] border-#c4a465 rounded-5 border-solid bg-[linear-gradient(160deg,#284455,#102234_45%,#243b4e)] p-2 shadow-[0_12px_32px_#0005,inset_0_0_0_3px_#06121f]" :aria-label="t('街机跑灯盘')" :aria-busy="game.state.spinning">
        <div class="relative grid min-h-[min(calc(128.6cqw-1.6rem),62vh)] rounded-3 bg-#040f1c p-1 [container-type:inline-size]" :style="{ gridTemplateColumns: `repeat(${BOARD_COLS}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${BOARD_ROWS}, minmax(${TILE_MIN_HEIGHT}, 1fr))` }">
          <div v-for="(cell, index) in game.state.cells" :key="index" class="relative m-0.5 flex flex-col items-center justify-center overflow-hidden border border-solid rounded-2 transition-colors duration-75" :class="cellClass(index, cell.symbol)" :style="arcadeCellPosition(index, BOARD_COLS, BOARD_ROWS, RING_SHIFT)" :data-cell="index" :data-active="game.state.activeCell === index || undefined" :data-lit="game.state.litCells.includes(index) || undefined" :data-moving="game.state.movingCells.includes(index) || undefined" :aria-label="cellLabel(index)">
            <ArcadeSymbol kind="fruit" :symbol="cell.symbol" :class="['text-[7cqw]', cell.small ? 'scale-75 opacity-75' : '']" />
            <span v-if="cell.symbol !== 'luck'" class="mt-0.5 text-[2.4cqw] leading-none font-900" :class="cell.small ? 'text-#8da9bf' : 'text-#e9d3a5'">{{ cell.multiplier }}×</span>
          </div>
          <div class="m-2 flex flex-col items-center justify-center overflow-hidden border border-#c69d4f/25 rounded-3 border-solid bg-[radial-gradient(ellipse_at_center,#16384b_0%,#071523_80%)] px-2 py-2 text-center [&>*]:shrink-0" :style="{ gridArea: `2 / 2 / ${BOARD_ROWS} / ${BOARD_COLS}` }">
            <!-- 自动转进行中：标题换成醒目的「自动转中」徽章，附已转几次。 -->
            <div v-if="game.state.autoRunning" class="flex items-center border border-#f2d58d/50 rounded-full border-solid bg-#f2d58d/12 px-2.5 py-0.5 text-2.75 font-800 text-#ffe3a2" role="status" data-testid="arcade-auto-badge">
              <span class="auto-dot mr-1.5 h-1.5 w-1.5 rounded-full bg-#ffe3a2" aria-hidden="true" />
              {{ t('自动转中') }}<span class="ml-1 font-500 text-#ffe3a2/70">· {{ t('已转{count}', { count: game.state.autoCount }) }}</span>
            </div>
            <div v-if="!game.state.spinning && last" class="mt-[1.5cqw] flex items-center justify-center space-x-2 text-[clamp(1.5rem,7cqw,2.5rem)]" aria-hidden="true">
              <ArcadeSymbol v-for="symbol in resultSymbols" :key="symbol" kind="fruit" :symbol="symbol" />
            </div>
            <div v-else class="mt-3 flex items-center justify-center text-12" :class="game.state.spinning ? 'arcade-orbit' : ''"><span class="i-noto:slot-machine block h-[1em] w-[1em]" aria-hidden="true" /></div>
            <div class="leading-tight text-#ffe3a2 font-900" :class="game.state.phase === 'done' ? 'mt-[1.5cqw] text-[clamp(1rem,4.5cqw,1.25rem)]' : 'mt-3 text-5'" role="status" aria-live="polite" data-testid="arcade-result">{{ centerTitle }}</div>
            <template v-if="!game.state.spinning && last">
              <!-- 这一转拿回多少（派彩）与净输赢（本局净变化：赢绿、输灰）；入帐细节看记录。 -->
              <div class="mt-[1cqw] text-3 text-#bcd0dc">{{ t('派彩') }} <strong class="text-#ffe3a2">{{ formatStake(last.payout, game.decimals) }} {{ game.unit }}</strong></div>
              <div class="mt-1 text-3 font-800" :class="lastNet.isNegative() ? 'text-#c5d0dc' : 'text-#8fdbb5'">{{ t('本局净变化') }} {{ lastNetText }}</div>
              <!-- 结果区直接再转一次：注单被清掉时会先还原上一转的，不必滚回下注区。 -->
              <button v-if="canSpinAgain" class="niu-button mt-[2cqw] min-h-11 max-w-full px-4 py-1 text-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-#ffe09a" type="button" :disabled="game.state.busy" data-testid="arcade-play-again" @click="game.spinAgain()">
                {{ t('再来一次') }}
              </button>
            </template>
          </div>
        </div>
      </section>
      </div>


      <!-- 提醒只在有事时出现，放在盘面下方：出现或消失都不会推动盘面。 -->
      <div v-if="hasNotice" class="space-y-2">
        <p v-if="game.state.limits.paused" class="notice notice-warn"><span class="i-mdi:pause-circle-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('游戏暂停中') }}</span></p>
        <!-- 名单只挡充值与转盘；结算与提领照常，被拒的玩家也要能把余额领走。 -->
        <p v-if="!game.state.limits.canPlay" class="notice notice-warn"><span class="i-mdi:account-cancel-outline notice-icon" aria-hidden="true" /><span class="min-w-0 flex-1">{{ t('此账号暂时不能玩这款游戏') }}</span></p>
        <p v-if="game.delegateMismatch" class="notice notice-warn">
          <span class="i-mdi:key-alert-outline notice-icon" aria-hidden="true" />
          <span class="min-w-0 flex-1">{{ t(game.state.limits.delegate === ZERO_ADDRESS ? '游戏余额尚未授权这个游戏钱包' : '游戏余额授权给了另一个游戏钱包') }}
            <button class="border-none bg-transparent text-#f7c95d underline" type="button" :disabled="game.state.busy" @click="game.fixDelegate()">{{ t('重新授权') }}</button>
          </span>
        </p>
        <p v-if="game.state.pending.length" class="notice" :class="game.state.shadow?.blocked ? 'notice-warn' : 'notice-info'">
          <span class="i-mdi:alert-outline notice-icon" aria-hidden="true" />
          <span class="min-w-0 flex-1">{{ t('结算前请勿关闭页面逾时判输') }}
            <button v-if="game.state.shadow?.blocked || !game.state.shadow" class="ml-1 border-none bg-transparent text-#f7c95d underline" type="button" :disabled="game.state.busy" @click="game.settleByMain(game.state.pending)">{{ t('用主钱包结算') }}</button>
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

      <!-- 下注区：每格上限与合计上下限都以链上为准。 -->
    </div>

    <!--
      下注底栏：左边是下注单入口（押了几种水果、本局合计），右边是开始键（▶ 图示）；一行排完，底栏最矮。
      筹码、代币、游戏余额与上下限都在下注单里。无法开局的原因（blocker）写在这一行上方。
    -->
    <GameCommitBar soft>
      <p v-if="game.state.blocker" class="m-0 mb-2 text-3 leading-5 text-#ffaca3" role="alert">{{ t(game.state.blocker) }}</p>
      <div class="flex items-center">
        <button class="slip-bar min-w-0 flex-1" type="button" aria-haspopup="dialog" @click="openSlip">
          <span class="min-w-0 flex-1 text-left leading-4">
            <strong class="flex items-center text-3.5 text-#f6e7c2">{{ t('下注单') }}<span class="i-mdi:chevron-up ml-0.5 h-4 w-4 text-#f2d58d/70" aria-hidden="true" /></strong>
            <span class="block truncate text-2.75 text-#8ea3b8">{{ betTags.length ? `${betTags.length} ${t('种水果')}` : `${t('游戏余额')} ${game.gameBalanceText}` }}</span>
          </span>
          <strong class="ml-2 shrink-0 text-4.5 font-900 tabular-nums text-#f2d58d">{{ game.totalText }} <span class="text-2.75 text-#f2d58d/65">{{ game.unit }}</span></strong>
        </button>
        <!-- 自动转进行中：主键变成停止键（■ + 已转几次），下注单已收起，停止不必再打开抽屉。 -->
        <button
          v-if="game.state.autoRunning"
          class="bet-bar-primary ml-3 h-12 !flex-none !px-4"
          type="button"
          :disabled="autoStopping"
          :aria-label="autoStopping ? t('正在停止') : t('停止（已转{count}）', { count: game.state.autoCount })"
          data-testid="arcade-auto-stop"
          @click="stopAuto"
        >
          <span class="flex items-center justify-center">
            <span class="h-5 w-5" :class="autoStopping ? 'i-mdi:loading animate-spin' : 'i-mdi:stop'" aria-hidden="true" />
            <span class="ml-1 text-3.5 tabular-nums">{{ game.state.autoCount }}</span>
          </span>
        </button>
        <!-- 开始游戏只放 ▶；跑灯中转圈；连接钱包、确认签章这类说明性动作照样写字。 -->
        <button
          v-else
          class="bet-bar-primary ml-3 h-12 !flex-none"
          :class="startIcon ? 'w-16 !px-0' : '!px-4'"
          type="button"
          :disabled="startDisabled"
          :aria-label="t(startLabel)"
          data-testid="arcade-start"
          @click="onStart"
        >
          <span v-if="startIcon" class="mx-auto block h-7 w-7" :class="startIcon" aria-hidden="true" />
          <template v-else>{{ t(startLabel) }}</template>
        </button>
      </div>
    </GameCommitBar>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { popupController, show_popup } from '@/pop_components';
import GameBackButton from '@/components/GameBackButton/index.vue';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import GameCommitBar from '@/components/GameCommitBar/index.vue';
import FruitBetSlip from '@/components/FruitBetSlip/index.vue';
import FruitHistory from '@/components/FruitHistory/index.vue';
import { useGameSheets } from '@/composables/useGameSheets';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';
import { useSoundStore } from '@/store';
import { useFruitMachine } from '@/composables/useFruitMachine';
import { arcadeCellPosition } from '@/utils/arcadeGames';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';
import { formatStake } from '@/web3/houseGame/rules';
import { rakePercentText } from '@/web3/houseRake';
import { fruitModeLabel, litCellsOf } from '@/web3/fruitMachine/contract';

/** 还没授权过任何游戏钱包时 `delegateOf` 回 0；这时提示要说「尚未授权」而不是「授权给了别人」。 */
const ZERO_ADDRESS = ethers.constants.AddressZero;

const { t, te } = useI18n();
/**
 * 直式跑灯盘 5 宽 × 9 高：一圈 2 × (5 + 9) − 4 = 24 格，与链上 board() 相同，跑灯顺序不变。
 * 起点往回挪一格（RING_SHIFT），两格 LUCK（索引 9 / 21）才会落在左右栏正中，三格 BAR 也刚好在上排正中。
 */
const BOARD_COLS = 5;
const BOARD_ROWS = 9;
const RING_SHIFT = -1;
/** 每列最低高度（含 m-0.5 上下各 2px，格子本身约 48px）：矮屏时盘面改成变高、页面捲动，不把格子压扁。 */
const TILE_MIN_HEIGHT = '3.25rem';
const soundStore = useSoundStore();
const game = useFruitMachine();
const chips = ['1', '2', '5', '10'] as const;
const isMuted = computed(() => soundStore.muted);

const last = computed(() => game.state.last);
const lastNet = computed(() => {
  const row = last.value;
  if (!row) return ethers.constants.Zero;
  return ethers.BigNumber.from(row.payout).sub(row.stake);
});
const lastNetText = computed(() => {
  const value = lastNet.value;
  return `${value.isNegative() ? '−' : '+'}${formatStake(value.abs(), game.decimals)} ${game.unit}`;
});
const resultSymbols = computed(() => {
  const row = last.value;
  if (!row) return [];
  return [...new Set(litCellsOf(row.lit).map(index => game.state.cells[index]?.symbol))]
    .filter((id): id is string => Boolean(id) && id !== 'luck').slice(0, 3);
});
const centerTitle = computed(() => {
  if (game.state.phase === 'bonus' || game.state.phase === 'announcing') {
    return game.state.bonusMode ? t(ARCADE_PROGRAMS[game.state.bonusMode].label) : t('幸运奖励');
  }
  if (game.state.spinning) return t('好运转动中');
  const row = last.value;
  if (!row) return t('好运，即刻启程');
  return modeTitle(row.mode, row.target);
});
/**
 * 「再来一次」能不能出现。
 * 使用说明：用的是**这一转**的押注，不看下方押注区；所以代币换过就不显示
 *   （那一转的金额对不上现在选的代币），转盘中与自动转中也不显示。
 */
const canSpinAgain = computed(() => Boolean(last.value)
  && !game.state.spinning && !game.state.autoRunning
  && last.value!.token.toLowerCase() === game.state.token.toLowerCase());
const startDisabled = computed(() => {
  if (!game.account) return game.state.busy;
  if (game.state.signatureRefused) return game.state.busy;
  return !game.canStart;
});
const startLabel = computed(() => {
  if (game.state.spinning) return '跑灯中，请稍候';
  if (!game.account) return '连接钱包';
  if (game.state.signatureRefused) return '确认签章';
  return '开始游戏';
});
/** 开始键的图示：开始游戏是 ▶、跑灯中转圈；其余（连接钱包、确认签章）回空字串，改写文字。 */
const startIcon = computed(() => {
  if (game.state.spinning) return 'i-mdi:loading animate-spin';
  return startLabel.value === '开始游戏' ? 'i-mdi:play' : '';
});
const hasNotice = computed(() => Boolean(game.state.limits.paused || !game.state.limits.canPlay
  || game.delegateMismatch || game.state.pending.length || game.state.signatureRefused || game.state.error));

/** 节目名称；一般盘显示停在哪个图案。 */
function modeTitle(mode: number, target: number): string {
  const label = fruitModeLabel(mode);
  if (label) return t(label);
  const cell = game.state.cells[target];
  const symbol = game.definition.symbols.find(item => item.id === cell?.symbol);
  return `${t(symbol?.label || '幸运奖励')}${cell?.small ? ` · ${t('小图标')}` : ''}`;
}
function cellClass(index: number, symbol: string) {
  if (game.state.litCells.includes(index)) return 'border-#fff0b5 bg-#79602b shadow-[inset_0_0_12px_#ffda7666,0_0_8px_#ffda7655]';
  if (game.state.activeCell === index) return 'border-#ffe7ad bg-#47616e shadow-[inset_0_0_10px_#ffe3a266]';
  if (game.state.movingCells.includes(index)) return 'border-#ffd36e bg-#665020 shadow-[inset_0_0_10px_#ffda7666]';
  return symbol === 'luck' ? 'border-#c69d4f/45 bg-#292618' : 'border-#31516a/60 bg-[linear-gradient(160deg,#1b3449,#0c1c2c)]';
}
function cellLabel(index: number) {
  const cell = game.state.cells[index];
  if (!cell) return '';
  const label = game.definition.symbols.find(symbol => symbol.id === cell.symbol)?.label || '幸运奖励';
  return `${t(label)}${cell.small ? ` ${t('小图标')}` : ''} ${cell.multiplier}×`;
}
/** 抽屉用的代币清单；水果机没有名单限制，全部可选。 */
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
/** 按下停止后要等这一转跑完才真的停，先把键改成「正在停止」，免得玩家以为没按到。 */
const autoStopping = ref(false);
watch(() => game.state.autoRunning, running => { if (!running) autoStopping.value = false; });
function stopAuto() {
  if (!game.state.autoRunning || autoStopping.value) return;
  autoStopping.value = true;
  void game.toggleAuto();
}
async function onStart() {
  if (!game.account) { await game.connect(); return; }
  if (game.state.signatureRefused) { await game.signShadow(); return; }
  await game.spin();
}
const { openHistorySheet } = useGameSheets();
/** 这一转押了哪些水果（页面小标签与底栏摘要用）。 */
const betTags = computed(() => game.definition.symbols
  .filter(symbol => game.state.bets[symbol.id])
  .map(symbol => ({ id: symbol.id, amount: game.state.bets[symbol.id]! })));
/**
 * 【补充说明】下注单抽屉：代币、游戏余额与充值、筹码、选水果、重复上局 / 自动转、各项上下限与开始键。
 * 使用说明：押注直接写进 game.state.bets（抽屉里呼叫 game 的方法）；shell 是共用外框的值与回调，经 getter 跟着页面更新。
 */
function openSlip() {
  openHistorySheet(FruitBetSlip, () => ({
    game,
    shell: {
      tokens: fieldTokens.value,
      selectedToken: game.state.token,
      account: game.account,
      tokenLocked: game.state.spinning || game.state.autoRunning,
      chips,
      chipAmount: game.state.chip,
      chipsLocked: game.state.spinning || game.state.autoRunning,
      unit: game.unit,
      notes: [
        `${t('单项上限')} ${formatStake(game.state.limits.maxSymbolStake, game.decimals)}`,
        `${t('合计下限')} ${formatStake(game.state.limits.minStake, game.decimals)}`,
        game.state.limits.maxStakeCap !== '0' ? `${t('合计上限')} ${formatStake(game.state.limits.maxStakeCap, game.decimals)}` : '',
        t('盘面、开奖与派彩都在链上；结果只由下注交易所在区块的hash决定。'),
        // 盘面上的「×N」仍是赔率表（毛额）；派彩结算时只扣净利的抽水。
        game.state.limits.rakeBps ? t('已扣庄家抽水{rate}%（只抽赢的净利）', { rate: rakePercentText(game.state.limits.rakeBps) }) : '',
      ].filter(Boolean),
      totalLabel: t('本局合计'),
      totalValue: game.totalText,
      totalCaption: `${t('游戏余额')} ${game.gameBalanceText}`,
      primaryLabel: t(startLabel.value),
      primaryDisabled: startDisabled.value,
      notice: game.state.blocker ? t(game.state.blocker) : '',
      busy: game.state.busy,
      onChip: (chip: string) => { game.state.chip = chip; },
      onToken: (token: string) => { game.state.token = token; },
      onConnect: () => void game.connect(),
      onConfirm: () => void startFromSlip(),
    },
  }), '下注单');
}
/** 下注单里按「开始游戏」：先收起抽屉让玩家看到跑灯，再开转；连接钱包、确认签章时抽屉留着。 */
function startFromSlip() {
  if (game.account && !game.state.signatureRefused && game.canStart) void popupController.closeByName('historySheet');
  void onStart();
}
function openHistory() { openHistorySheet(FruitHistory, () => ({ game }), '最近对局'); }
function openRules() {
  void show_popup('gameIntroduction', { props: { gameKey: 'fruitMachine', odds: game.state.odds }, ui: { header: { title: t('玩法介绍') } } });
}
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在充值时自动补足，这里不放「补足」。 */
function openSettings() { void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } }); }
</script>

<style scoped>
.slip-bar { display: flex; width: 100%; box-sizing: border-box; align-items: center; border: 0; background: transparent; padding: 0; color: inherit; -webkit-tap-highlight-color: transparent; }
.slip-bar:active { opacity: .75; }
.notice { display: flex; align-items: flex-start; gap: .5rem; margin: 0; border-left: 3px solid; border-radius: .5rem; padding: .55rem .75rem; font-size: .78rem; line-height: 1.45; }
.notice-icon { flex: 0 0 auto; width: .95rem; height: .95rem; margin-top: .1rem; }
.notice-info { border-color: rgb(141 168 199 / 55%); background: rgb(10 32 57 / 70%); color: #b9c8d8; }
.notice-warn { border-color: #f0b36a; background: rgb(58 42 18 / 65%); color: #f0b36a; }
.notice-error { border-color: #ef7b7b; background: rgb(58 22 32 / 65%); color: #ef7b7b; }
/* 【补充说明】仅保留机台中心的轻微浮动关键帧，布局和配色均由 UnoCSS utility 承担。 */
.arcade-orbit { animation: arcade-float .8s ease-in-out infinite alternate; }
@keyframes arcade-float { from { transform: translateY(-3px) rotate(-4deg); } to { transform: translateY(3px) rotate(4deg); } }
/* 自动转徽章的小灯：一闪一闪表示还在跑。 */
.auto-dot { animation: auto-dot .9s ease-in-out infinite alternate; }
@keyframes auto-dot { from { opacity: .35; } to { opacity: 1; box-shadow: 0 0 6px #ffe3a2; } }
@media (prefers-reduced-motion: reduce) { .arcade-orbit, .auto-dot { animation: none; } }
</style>
