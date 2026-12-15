<template>
  <section class="niu-game-screen" @pointerdown.capture="game.prepareAudio" @keydown.capture="game.prepareAudio">
    <header class="flex shrink-0 items-center justify-between px-4 pb-3 pt-4">
      <button class="niu-game-icon-button h-11 w-11" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })"><span class="i-mdi:chevron-left h-6 w-6" aria-hidden="true" /></button>
      <h1 class="m-0 text-5 text-#f7e4b9 font-900">{{ t(game.definition.title) }}</h1>
      <div class="flex">
        <GameHeaderMenu :muted="isMuted" settings trigger-class="niu-game-icon-button h-11 w-11" @toggle-mute="game.toggleMute" @rules="openRules" @settings="openSettings" />
      </div>
    </header>

    <div class="page-scroll px-3 pb-8 [&>*]:shrink-0 [&>*+*]:mt-4">
      <!-- 跑灯盘：24 格来自链上 board()，倍率含本金，LUCK 不计奖。 -->
      <section class="border-2 border-#c4a465 rounded-5 border-solid bg-[linear-gradient(160deg,#284455,#102234_45%,#243b4e)] p-2 shadow-[0_12px_32px_#0005,inset_0_0_0_3px_#06121f]" :aria-label="t('街机跑灯盘')" :aria-busy="game.state.spinning">
        <div class="relative grid aspect-square rounded-3 bg-#040f1c p-1 [container-type:inline-size]" :style="{ gridTemplateColumns: `repeat(${game.definition.size}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${game.definition.size}, minmax(0, 1fr))` }">
          <div v-for="(cell, index) in game.state.cells" :key="index" class="relative m-0.5 flex flex-col items-center justify-center overflow-hidden border border-solid rounded-2 transition-colors duration-75" :class="cellClass(index, cell.symbol)" :style="arcadeCellPosition(index, game.definition.size)" :data-cell="index" :data-active="game.state.activeCell === index || undefined" :data-lit="game.state.litCells.includes(index) || undefined" :data-moving="game.state.movingCells.includes(index) || undefined" :aria-label="cellLabel(index)">
            <ArcadeSymbol kind="fruit" :symbol="cell.symbol" :class="['text-[7cqw]', cell.small ? 'scale-75 opacity-75' : '']" />
            <span v-if="cell.symbol !== 'luck'" class="mt-0.5 text-[2.4cqw] leading-none font-900" :class="cell.small ? 'text-#8da9bf' : 'text-#e9d3a5'">{{ cell.multiplier }}×</span>
          </div>
          <div class="m-2 flex flex-col items-center justify-center overflow-hidden border border-#c69d4f/25 rounded-3 border-solid bg-[radial-gradient(ellipse_at_center,#16384b_0%,#071523_80%)] px-2 py-2 text-center [&>*]:shrink-0" :style="{ gridArea: `2 / 2 / ${game.definition.size} / ${game.definition.size}` }">
            <div class="text-2.5 tracking-widest text-#b5a078">{{ t(game.state.phase === 'done' ? '本局结果' : '经典街机体验') }}</div>
            <div v-if="!game.state.spinning && last" class="mt-[1.5cqw] flex items-center justify-center space-x-2 text-[clamp(1.5rem,7cqw,2.5rem)]" aria-hidden="true">
              <ArcadeSymbol v-for="symbol in resultSymbols" :key="symbol" kind="fruit" :symbol="symbol" />
            </div>
            <div v-else class="mt-3 flex items-center justify-center text-12" :class="game.state.spinning ? 'arcade-orbit' : ''"><span class="i-noto:slot-machine block h-[1em] w-[1em]" aria-hidden="true" /></div>
            <div class="leading-tight text-#ffe3a2 font-900" :class="game.state.phase === 'done' ? 'mt-[1.5cqw] text-[clamp(1rem,4.5cqw,1.25rem)]' : 'mt-3 text-5'" role="status" aria-live="polite" data-testid="arcade-result">{{ centerTitle }}</div>
            <template v-if="!game.state.spinning && last">
              <div class="mt-[1cqw] text-3 text-#bcd0dc">{{ t('派彩') }} <strong class="text-#ffe3a2">{{ formatStake(last.payout, game.decimals) }} {{ game.unit }}</strong></div>
              <div class="mt-1 text-3 font-800" :class="lastNet.isNegative() ? 'text-#c5d0dc' : 'text-#8fdbb5'">{{ t('本局净变化') }} {{ lastNetText }}</div>
              <div v-if="last.fromBalance" class="mt-1 text-2.5 text-#9ab2c5">{{ t('派彩已存入游戏余额') }}</div>
              <!-- 结果区直接再转一次：注单被清掉时会先还原上一转的，不必滚回下注区。 -->
              <button v-if="canSpinAgain" class="niu-button mt-[2cqw] min-h-11 max-w-full px-4 py-1 text-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-#ffe09a" type="button" :disabled="game.state.busy" data-testid="arcade-play-again" @click="game.spinAgain()">
                {{ t('再来一次') }}
              </button>
            </template>
            <div v-else class="mt-2 text-2.5 leading-5 text-#9ab2c5">{{ t(game.state.phase === 'announcing' ? '正在播报，随后开始跑灯' : game.state.spinning ? '注单已锁定，等待停灯' : '选择图案，按下开始') }}</div>
            <div v-if="!game.state.spinning && !last" class="mt-3 border border-#c69d4f/25 rounded-full border-solid px-2 py-1 text-2.5 text-#d3b877">{{ t('四喜送福 · 火车连奖') }}</div>
          </div>
        </div>
      </section>

      <!-- 提醒区：只在有事时出现。 -->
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

      <!-- 钱包与游戏余额：充值一次之后转盘不跳钱包，派彩记回余额。 -->
      <section class="niu-game-section p-3 [&>*+*]:mt-3" :aria-label="t('钱包')">
        <div class="flex items-center justify-between gap-3">
          <span class="text-3.5 text-#c5d0dc">{{ t('钱包') }}</span>
          <button class="min-w-0 border border-#c69d4f/45 rounded-full bg-#2a2418 px-3 py-2 text-3 text-#f7c95d disabled:opacity-50" type="button" :disabled="game.state.busy" :title="game.account || undefined" @click="game.connect()">
            <WalletAddress v-if="game.account" class="font-mono" :address="game.account" />
            <template v-else>{{ t('连接钱包') }}</template>
          </button>
        </div>
        <div class="grid grid-cols-2 gap-2" role="radiogroup" :aria-label="t('押注代币')">
          <button v-for="token in game.state.tokens" :key="token.address" class="min-w-0 flex flex-col justify-center border rounded-3 px-3 py-2.5 text-left disabled:opacity-45" :class="game.state.token === token.address ? 'border-#f7c95d bg-#49391d text-#f7c95d' : 'border-white/15 bg-#07182b text-white/70'" type="button" role="radio" :disabled="game.state.spinning || game.state.autoRunning" :aria-checked="game.state.token === token.address" @click="game.state.token = token.address">
            <span class="block w-full truncate text-3.5 font-700">{{ token.label }}</span>
            <span class="mt-1 block w-full truncate text-3" :class="game.state.token === token.address ? 'text-#f7c95d/75' : 'text-#9eafc2'">{{ balanceText(token.address) }}</span>
          </button>
        </div>
        <div class="flex items-center justify-between border border-#c69d4f/25 rounded-3 border-solid bg-#0b2133 px-3 py-2.5">
          <div>
            <div class="text-2.5 text-#b9c8d8">{{ t('游戏余额') }}</div>
            <strong class="block text-5 tabular-nums text-#ffe1a1 font-900" data-testid="arcade-balance">{{ game.gameBalanceText }} {{ game.unit }}</strong>
          </div>
          <button class="min-h-9 border border-#c69d4f/40 rounded-2 bg-transparent px-3 text-3 text-#ffe3a2 disabled:opacity-40" type="button" :disabled="game.state.busy || game.state.limits.balance === '0'" @click="game.withdrawAll()">{{ t('全部提领') }}</button>
        </div>
        <div class="flex items-center space-x-2">
          <input v-model="depositAmount" class="min-w-0 flex-1 box-border border border-white/20 rounded-3 bg-#07182b px-3 py-2 text-white" type="text" inputmode="decimal" :aria-label="t('充值金额')" :placeholder="t('充值金额')" :disabled="game.state.busy" />
          <button class="min-h-11 shrink-0 border border-#c69d4f/45 rounded-2 bg-transparent px-4 text-3.5 text-#f7c95d font-800 disabled:opacity-45" type="button" :disabled="game.state.busy || !game.state.limits.canPlay" @click="game.deposit(depositAmount)">{{ t('充值') }}</button>
        </div>
        <p class="m-0 text-2.5 leading-5 text-#9ab2c5">{{ t('只充值打算玩的金额；充值后转盘不跳钱包，派彩记回游戏余额，可随时全部提领。') }}</p>
      </section>

      <!-- 下注区：每格上限与合计上下限都以链上为准。 -->
      <section class="niu-game-section p-3 [&>*+*]:mt-3" :aria-label="t('选择下注')">
        <div class="flex items-center justify-between">
          <h2 class="m-0 text-4 font-800">{{ t('选水果，加注') }}</h2>
          <button class="min-h-9 border-none rounded-2 bg-transparent px-2 text-3 text-#b9c8d8 disabled:opacity-40" type="button" :disabled="game.state.spinning || game.state.autoRunning || !game.totalWei.gt(0)" @click="game.clearBets">{{ t('清空') }}</button>
        </div>
        <div class="flex space-x-2" role="group" :aria-label="t('选择面额')">
          <button v-for="amount in chips" :key="amount" class="min-h-11 flex-1 border-2 rounded-full border-dashed px-1 text-4 font-900 transition-colors disabled:opacity-40" :class="game.state.chip === String(amount) ? 'border-#ffe1a1 bg-#c69d4f/20 text-#ffe1a1' : 'border-#8da8c7/40 bg-#07182b text-#a8bacb'" type="button" :aria-pressed="game.state.chip === String(amount)" :disabled="game.state.spinning || game.state.autoRunning" @click="game.state.chip = String(amount)">{{ amount }}</button>
        </div>
        <div class="grid grid-cols-4 -m-1 [&>*]:m-1">
          <button v-for="symbol in game.definition.symbols" :key="symbol.id" class="relative min-h-24 flex flex-col items-center justify-center border border-solid rounded-3 px-1 py-2 transition-colors disabled:cursor-not-allowed" :class="game.state.bets[symbol.id] ? 'border-#e8c27b bg-#3e3423 text-#ffe3a2' : 'border-#8da8c7/25 bg-#08192b text-#c5d0dc'" type="button" :disabled="game.state.spinning || game.state.autoRunning" :aria-label="t('为{symbol}加注{amount}', { symbol: t(symbol.label), amount: game.state.chip })" :data-bet="symbol.id" @click="game.addBet(symbol.id)">
            <ArcadeSymbol kind="fruit" :symbol="symbol.id" class="text-7" />
            <span class="mt-1 text-2.5 font-800">{{ t(symbol.label) }} <span class="text-#d3b777">{{ symbol.multiplier }}×</span></span>
            <span class="mt-1 text-3 tabular-nums font-900" :class="game.state.bets[symbol.id] ? 'text-#ffe3a2' : 'text-#758ea4'">{{ game.state.bets[symbol.id] || '—' }}</span>
          </button>
        </div>
        <div class="flex items-center justify-between text-3">
          <span class="text-#9db3c6">{{ t('本局合计') }} <strong class="ml-1 text-#ffe3a2">{{ game.totalText }} {{ game.unit }}</strong></span>
          <button class="min-h-9 border-none rounded-2 bg-transparent px-2 text-3 text-#d9c28f disabled:opacity-35" type="button" :disabled="game.state.spinning || game.state.autoRunning || !game.state.history.length" @click="game.repeatBets">{{ t('重复上局') }}</button>
        </div>
        <div class="flex flex-wrap justify-between gap-2 text-2.5 text-#8099af">
          <span>{{ t('单项上限') }} {{ formatStake(game.state.limits.maxSymbolStake, game.decimals) }}</span>
          <span>{{ t('合计下限') }} {{ formatStake(game.state.limits.minStake, game.decimals) }}</span>
          <span v-if="game.state.limits.maxStakeCap !== '0'">{{ t('合计上限') }} {{ formatStake(game.state.limits.maxStakeCap, game.decimals) }}</span>
        </div>
        <!-- 原因写在按钮旁，不要等交易 revert 才告诉玩家。 -->
        <div v-if="game.state.blocker" class="rounded-2 bg-#ef7b7b/10 px-3 py-2 text-3 leading-5 text-#ffaca3" role="alert">{{ t(game.state.blocker) }}</div>
        <button class="niu-button min-h-13 w-full text-4 tracking-wide" type="button" :disabled="startDisabled" data-testid="arcade-start" @click="onStart">
          {{ t(startLabel) }}<span v-if="!game.state.spinning && game.totalWei.gt(0)" class="ml-2 font-500">· {{ game.totalText }} {{ game.unit }}</span>
        </button>
        <!-- 自动转只走游戏余额那条路，不会一直跳钱包。 -->
        <button class="min-h-11 w-full border border-#c69d4f/40 rounded-2 bg-transparent text-3.5 text-#ffe3a2 disabled:opacity-40" type="button" :disabled="!game.state.autoRunning && !game.canAuto" @click="game.toggleAuto()">
          {{ game.state.autoRunning ? t('停止（已转{count}）', { count: game.state.autoCount }) : t('自动转') }}
        </button>
        <p v-if="game.state.autoStopReason" class="m-0 text-center text-2.5 text-#9ab2c5">{{ t(game.state.autoStopReason) }}</p>
      </section>

      <section class="niu-game-section p-4">
        <div class="flex items-center justify-between"><h2 class="m-0 text-4 font-800">{{ t('最近对局') }}</h2><span class="text-2.5 text-#8da6bc">{{ t('共{count}局', { count: game.state.history.length }) }}</span></div>
        <div v-if="!game.state.history.length" class="py-6 text-center text-3 text-#91a9bd">{{ t(game.account ? '选好图案，开启第一局' : '连接钱包后查看注单') }}</div>
        <DScroller v-else class="mt-2" :items="game.state.history" :min-item-size="68">
          <template #default="{ item: row }">
            <div class="flex items-center justify-between border-0 border-b border-#8da8c7/12 border-solid py-3">
              <div class="flex items-center space-x-2">
                <span class="text-6"><ArcadeSymbol kind="fruit" :symbol="game.state.cells[row.target]?.symbol || 'luck'" /></span>
                <div>
                  <div class="text-3 text-#e1d4b6 font-800">{{ rowTitle(row) }}</div>
                  <div class="mt-1 text-2.5 text-#8da6bc">#{{ row.id }} · {{ t('投入') }} {{ formatStake(row.stake, game.tokenDecimals(row.token)) }} {{ game.tokenLabel(row.token) }}</div>
                </div>
              </div>
              <div class="text-right">
                <strong class="text-3.5 tabular-nums" :class="rowNet(row).isNegative() ? 'text-#b9c8d8' : 'text-#8fdbb5'">{{ rowNetText(row) }}</strong>
                <div class="mt-1 text-2.5 text-#8da6bc">{{ row.settled ? t('已结算') : t('待结算') }}</div>
              </div>
            </div>
          </template>
        </DScroller>
      </section>

      <div class="px-3 text-center text-2.5 leading-5 text-#7f98af">
        {{ t('盘面、开奖与派彩都在链上；结果只由下注交易所在区块的hash决定。') }}<br />
        <button class="min-h-10 border-none bg-transparent text-#cbb887 underline underline-offset-4" type="button" @click="openRules">{{ t('查看完整玩法与随机规则') }}</button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { ethers } from 'ethers';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';
import WalletAddress from '@/components/WalletAddress/index.vue';
import DScroller from '@/components/DScroller/index.vue';
import { useSoundStore } from '@/store';
import { useFruitMachine } from '@/composables/useFruitMachine';
import { arcadeCellPosition } from '@/utils/arcadeGames';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';
import { formatStake } from '@/web3/houseGame/rules';
import { fruitModeLabel, litCellsOf } from '@/web3/fruitMachine/contract';

/** 还没授权过任何游戏钱包时 `delegateOf` 回 0；这时提示要说「尚未授权」而不是「授权给了别人」。 */
const ZERO_ADDRESS = ethers.constants.AddressZero;

type HistoryRow = { id: string; stake: string; payout: string; token: string; mode: number; target: number; lit: number; settled: boolean; forfeited: boolean; fromBalance: boolean };

const { t, te } = useI18n();
const router = useRouter();
const soundStore = useSoundStore();
const game = useFruitMachine();
const chips = [1, 2, 5, 10];
const depositAmount = ref('10');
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
function rowTitle(row: HistoryRow) {
  if (row.forfeited) return t('过期判输');
  if (!row.settled) return t('待结算');
  return modeTitle(row.mode, row.target);
}
function rowNet(row: HistoryRow) { return ethers.BigNumber.from(row.payout).sub(row.stake); }
function rowNetText(row: HistoryRow) {
  const value = rowNet(row);
  return `${value.isNegative() ? '−' : '+'}${formatStake(value.abs(), game.tokenDecimals(row.token))}`;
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
function balanceText(address: string): string {
  if (!game.account) return `${t('余额')} —`;
  const amount = game.state.tokenBalances[address.toLowerCase()];
  return amount === null || amount === undefined ? `${t('余额')} …` : `${t('余额')} ${amount}`;
}
async function onStart() {
  if (!game.account) { await game.connect(); return; }
  if (game.state.signatureRefused) { await game.signShadow(); return; }
  await game.spin();
}
function openRules() {
  void show_popup('gameIntroduction', { props: { gameKey: 'fruitMachine', odds: game.state.odds }, ui: { header: { title: t('玩法介绍') } } });
}
/** 设置弹窗：游戏钱包的余额与备份；游戏手续费会在充值时自动补足，这里不放「补足」。 */
function openSettings() { void show_popup('houseGameSettings', { props: { game }, ui: { header: { title: t('游戏钱包') } } }); }
</script>

<style scoped>
.notice { display: flex; align-items: flex-start; gap: .5rem; margin: 0; border-left: 3px solid; border-radius: .5rem; padding: .55rem .75rem; font-size: .78rem; line-height: 1.45; }
.notice-icon { flex: 0 0 auto; width: .95rem; height: .95rem; margin-top: .1rem; }
.notice-info { border-color: rgb(141 168 199 / 55%); background: rgb(10 32 57 / 70%); color: #b9c8d8; }
.notice-warn { border-color: #f0b36a; background: rgb(58 42 18 / 65%); color: #f0b36a; }
.notice-error { border-color: #ef7b7b; background: rgb(58 22 32 / 65%); color: #ef7b7b; }
/* 【补充说明】仅保留机台中心的轻微浮动关键帧，布局和配色均由 UnoCSS utility 承担。 */
.arcade-orbit { animation: arcade-float .8s ease-in-out infinite alternate; }
@keyframes arcade-float { from { transform: translateY(-3px) rotate(-4deg); } to { transform: translateY(3px) rotate(4deg); } }
@media (prefers-reduced-motion: reduce) { .arcade-orbit { animation: none; } }
</style>
