<template>
  <section class="niu-game-screen">
    <header class="flex shrink-0 items-center justify-between px-4 pb-3 pt-4">
      <button class="niu-game-icon-button h-11 w-11" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })"><span class="i-mdi:chevron-left h-6 w-6" aria-hidden="true" /></button>
      <!-- 用途：简化水果机页头；内容：只展示游戏名称 -->
      <h1 v-if="kind === 'fruit'" class="m-0 text-5 font-900 text-#f7e4b9">{{ t(game.definition.title) }}</h1>
      <!-- 用途：保留动物游戏原有页头；内容：街机副标题和游戏名称 -->
      <div v-else class="text-center"><div class="text-[.55rem] tracking-[.25em] text-#c9ad71">{{ t('怀旧街机') }}</div><h1 class="m-0 mt-1 text-5 font-900 text-#f7e4b9">{{ t(game.definition.title) }}</h1></div>
      <div class="flex">
        <GameHeaderMenu :muted="game.sound.muted" trigger-class="niu-game-icon-button h-11 w-11" @toggle-mute="game.toggleMute" @rules="openRules" />
      </div>
    </header>
    <div class="page-scroll px-3 pb-8 [&>*]:shrink-0 [&>*+*]:mt-4">
      <div v-if="kind !== 'fruit'" class="flex items-center justify-between rounded-3 border border-solid border-#c69d4f/25 bg-#0b2133 px-3 py-3">
        <div class="flex items-center space-x-2"><span class="i-noto:coin h-6 w-6" aria-hidden="true" /><div><div class="text-2.5 text-#b9c8d8">{{ t('体验积分') }}</div><strong class="text-5 font-900 tabular-nums text-#ffe1a1" data-testid="arcade-balance">{{ format(game.balance.value) }}</strong></div></div>
        <div class="text-right text-2.5 leading-5 text-#a6bac8"><span class="rounded-full border border-solid border-#70d6a3/25 bg-#70d6a3/8 px-2 py-1 text-#9be0bf">{{ t('免费试玩') }}</span><div class="mt-1">{{ t('不扣代币，无需钱包') }}</div></div>
      </div>
      <section class="rounded-5 border-2 border-solid border-#c4a465 bg-[linear-gradient(160deg,#284455,#102234_45%,#243b4e)] p-2 shadow-[0_12px_32px_#0005,inset_0_0_0_3px_#06121f]" :aria-label="t('街机跑灯盘')" :aria-busy="game.spinning.value">
        <!-- 用途：保留动物游戏的盘面标题；内容：动物主题名称和装饰灯，水果机不展示此行 -->
        <div v-if="kind === 'animal'" class="flex items-center justify-between px-2 pb-2 pt-1 text-2.5 font-800 tracking-widest text-#e2c78c"><span>{{ t('动物欢乐派对') }}</span><span class="flex space-x-1" aria-hidden="true"><i v-for="index in 5" :key="index" class="block h-1.5 w-1.5 rounded-full bg-#edc875" /></span></div>
        <div class="relative grid aspect-square rounded-3 bg-#040f1c p-1 [container-type:inline-size]" :style="{ gridTemplateColumns: `repeat(${game.definition.size}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${game.definition.size}, minmax(0, 1fr))` }">
          <div v-for="(cell, index) in game.definition.cells" :key="index" class="relative m-0.5 flex flex-col items-center justify-center overflow-hidden rounded-2 border border-solid transition-colors duration-75" :class="cellClass(index, cell.symbol)" :style="arcadeCellPosition(index, game.definition.size)" :data-cell="index" :data-active="game.activeCell.value === index || undefined" :data-lit="game.litCells.value.includes(index) || undefined" :data-moving="game.movingCells.value.includes(index) || undefined" :aria-label="cellLabel(index)">
            <ArcadeSymbol :kind="kind" :symbol="cell.symbol" :class="[kind === 'fruit' ? 'text-[7cqw]' : 'text-[10cqw]', cell.small ? 'scale-75 opacity-75' : '']" />
            <span v-if="cell.symbol !== 'luck'" class="mt-0.5 text-[2.4cqw] font-900 leading-none" :class="cell.small ? 'text-#8da9bf' : 'text-#e9d3a5'">{{ cell.multiplier }}×</span>
          </div>
          <div class="m-2 flex flex-col items-center justify-center overflow-hidden rounded-3 border border-solid border-#c69d4f/25 bg-[radial-gradient(ellipse_at_center,#16384b_0%,#071523_80%)] px-2 py-2 text-center [&>*]:shrink-0" :class="kind === 'animal' ? '[&>*+*]:mt-1' : ''" :style="{ gridArea: `2 / 2 / ${game.definition.size} / ${game.definition.size}` }">
            <div class="text-2.5 tracking-widest text-#b5a078">{{ t(game.phase.value === 'done' ? '本局结果' : '经典街机体验') }}</div>
            <div v-if="!game.spinning.value && game.lastResult.value" class="flex items-center justify-center space-x-2" :class="kind === 'animal' ? 'mt-3 text-8' : 'mt-[1.5cqw] text-[clamp(1.5rem,7cqw,2.5rem)]'" aria-hidden="true"><ArcadeSymbol v-for="symbol in resultSymbols" :key="symbol" :kind="kind" :symbol="symbol" /></div>
            <div v-else class="mt-3 flex items-center justify-center" :class="[game.spinning.value ? 'arcade-orbit' : '', kind === 'animal' ? 'text-9' : 'text-12']"><span :class="kind === 'fruit' ? 'i-noto:slot-machine' : 'i-noto:lion'" class="block h-[1em] w-[1em]" aria-hidden="true" /></div>
            <div class="font-900 leading-tight text-#ffe3a2" :class="kind === 'animal' ? 'mt-3 text-4' : game.phase.value === 'done' ? 'mt-[1.5cqw] text-[clamp(1rem,4.5cqw,1.25rem)]' : 'mt-3 text-5'" role="status" aria-live="polite" data-testid="arcade-result">{{ centerTitle }}</div>
            <template v-if="!game.spinning.value && game.lastResult.value">
              <div class="text-3 text-#bcd0dc" :class="kind === 'fruit' ? 'mt-[1cqw]' : 'mt-2'">{{ t('返回积分') }} <strong class="text-#ffe3a2">{{ format(arcadeRecordPayout(game.lastResult.value)) }}</strong></div>
              <div class="mt-1 text-3 font-800" :class="arcadeRecordPayout(game.lastResult.value) >= game.lastResult.value.stake ? 'text-#8fdbb5' : 'text-#c5d0dc'">{{ t('本局净变化') }} {{ signed(arcadeRecordPayout(game.lastResult.value) - game.lastResult.value.stake) }}</div>
              <!-- 用途：在开奖结果中直接再次开局；内容：当前注单或上局注单的单局开始入口，积分不足时禁用 -->
              <button v-if="kind === 'fruit'" class="niu-button mt-[2cqw] min-h-11 max-w-full px-4 py-1 text-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-#ffe09a" type="button" :disabled="!game.replayStake.value || game.replayStake.value > game.balance.value" data-testid="arcade-play-again" @click="game.playAgain">
                <!-- 用途：标明再次开局操作；内容：再来一局 -->
                <span>{{ t('再来一局') }}</span>
                <!-- 用途：解释不可再次开局的原因；内容：积分不足提示 -->
                <span v-if="game.replayStake.value > game.balance.value" class="block text-2.5 leading-4">{{ t('当前积分不足') }}</span>
              </button>
            </template>
            <div v-else class="mt-2 text-2.5 leading-5 text-#9ab2c5">{{ t(game.phase.value === 'announcing' ? '正在播报，随后开始跑灯' : game.spinning.value ? '注单已锁定，等待停灯' : '选择图案，按下开始') }}</div>
            <div v-if="kind === 'fruit' && !game.spinning.value && !game.lastResult.value" class="mt-3 rounded-full border border-solid border-#c69d4f/25 px-2 py-1 text-2.5 text-#d3b877">{{ t('四喜送福 · 火车连奖') }}</div>
          </div>
        </div>
        <!-- 用途：保留动物游戏的盘面提示；内容：飞禽走兽倍率与本金说明，水果机不展示此行 -->
        <div v-if="kind === 'animal'" class="flex justify-between px-2 pb-1 pt-3 text-2.5 text-#c3b692"><span>{{ t('飞禽6倍，走兽12倍') }}</span><span>{{ t('倍率含本金') }}</span></div>
      </section>
      <section class="niu-game-section p-3 [&>*+*]:mt-3" :aria-label="t('选择下注')">
        <div class="flex items-center justify-between"><h2 class="m-0 text-4 font-800">{{ t(kind === 'fruit' ? '选水果，加积分' : '选动物，加积分') }}</h2><button class="min-h-9 rounded-2 border-none bg-transparent px-2 text-3 text-#b9c8d8 disabled:opacity-40" type="button" :disabled="game.spinning.value || !game.total.value" @click="game.clearBets">{{ t('清空') }}</button></div>
        <!-- 用途：把水果机余额与试玩说明融入下注操作；内容：体验积分和无需钱包的提示 -->
        <div v-if="kind === 'fruit'" class="flex items-center justify-between space-x-3">
          <!-- 用途：组织可用积分信息；内容：金币标记、积分类型及实时余额 -->
          <div class="flex items-center space-x-2">
            <!-- 用途：标记积分余额；内容：装饰金币 -->
            <span class="i-noto:coin h-6 w-6 shrink-0" aria-hidden="true" />
            <!-- 用途：展示可用余额；内容：标签和按结算状态更新的积分数字 -->
            <div>
              <!-- 用途：说明余额类型；内容：体验积分 -->
              <div class="text-2.5 leading-5 text-#b9c8d8">{{ t('体验积分') }}</div>
              <!-- 用途：显示积分余额；内容：保留开局扣分和结算时的显示节奏 -->
              <strong class="block text-5 font-900 tabular-nums text-#ffe1a1" data-testid="arcade-balance">{{ format(game.balance.value) }}</strong>
            </div>
          </div>
          <!-- 用途：说明本场试玩方式；内容：免费试玩和不扣代币提示 -->
          <div class="space-y-1 text-right text-2.5 leading-5 text-#a6bac8">
            <!-- 用途：标记免费场；内容：免费试玩标签 -->
            <div class="text-#9be0bf">{{ t('免费试玩') }}</div>
            <!-- 用途：说明支付方式；内容：不扣代币且无需钱包 -->
            <div>{{ t('不扣代币，无需钱包') }}</div>
          </div>
        </div>
        <div class="flex space-x-2" role="group" :aria-label="t('选择积分面额')">
          <button v-for="amount in ARCADE_LIMITS.chips" :key="amount" class="min-h-11 flex-1 rounded-full border-2 border-dashed px-1 text-4 font-900 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-#ffe09a disabled:opacity-40" :class="game.chip.value === amount ? 'border-#ffe1a1 bg-#c69d4f/20 text-#ffe1a1' : 'border-#8da8c7/40 bg-#07182b text-#a8bacb'" type="button" :aria-pressed="game.chip.value === amount" :disabled="game.spinning.value" @click="game.chip.value = amount">{{ amount }}</button>
        </div>
        <div class="grid grid-cols-4 -m-1 [&>*]:m-1">
          <button v-for="symbol in game.definition.symbols" :key="symbol.id" class="relative flex min-h-24 flex-col items-center justify-center rounded-3 border border-solid px-1 py-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-#ffe09a disabled:cursor-not-allowed" :class="game.bets.value[symbol.id] ? 'border-#e8c27b bg-#3e3423 text-#ffe3a2' : 'border-#8da8c7/25 bg-#08192b text-#c5d0dc'" type="button" :disabled="game.spinning.value" :aria-label="t('为{symbol}增加{amount}积分', { symbol: t(symbol.label), amount: game.chip.value })" :data-bet="symbol.id" @click="game.addBet(symbol.id)">
            <ArcadeSymbol :kind="kind" :symbol="symbol.id" class="text-7" /><span class="mt-1 text-2.5 font-800">{{ t(symbol.label) }} <span class="text-#d3b777">{{ symbol.multiplier }}×</span></span><span class="mt-1 text-3 font-900 tabular-nums" :class="game.bets.value[symbol.id] ? 'text-#ffe3a2' : 'text-#758ea4'">{{ game.bets.value[symbol.id] || '—' }}</span>
          </button>
        </div>
        <div class="flex items-center justify-between text-3"><span class="text-#9db3c6">{{ t('本局合计') }} <strong class="ml-1 text-#ffe3a2">{{ game.total.value }} {{ t('积分') }}</strong></span><button class="min-h-9 rounded-2 border-none bg-transparent px-2 text-3 text-#d9c28f disabled:opacity-35" type="button" :disabled="game.spinning.value || !Object.keys(game.lastBets.value).length" @click="game.repeatBets">{{ t('重复上局') }}</button></div>
        <div v-if="game.error.value || (!game.spinning.value && game.total.value > game.balance.value)" class="rounded-2 bg-#ef7b7b/10 px-3 py-2 text-3 leading-5 text-#ffaca3" role="alert">{{ t(game.error.value || '当前积分不足') }}</div>
        <!-- 用途：手动开启本局；内容：当前注单合计，跑灯期间禁止重复开局 -->
        <button class="niu-button min-h-13 w-full text-4 tracking-wide" type="button" :disabled="!game.canStart.value" data-testid="arcade-start" @click="game.start">{{ t(game.spinning.value ? '跑灯中，请稍候' : '开始游戏') }}<span v-if="!game.spinning.value && game.total.value" class="ml-2 font-500">· {{ game.total.value }} {{ t('积分') }}</span></button>
        <button v-if="!game.spinning.value && game.balance.value < ARCADE_LIMITS.chips[0]" class="min-h-11 w-full rounded-2 border border-solid border-#c69d4f/40 bg-transparent text-3.5 text-#ffe3a2" type="button" @click="game.refillPoints">{{ t('免费补充1000体验积分') }}</button>
        <div class="text-center text-2.5 leading-5 text-#8099af">{{ t('每项上限500 · 每局上限2000') }}</div>
      </section>
      <section class="niu-game-section p-4">
        <div class="flex items-center justify-between"><h2 class="m-0 text-4 font-800">{{ t('最近对局') }}</h2><span class="text-2.5 text-#8da6bc">{{ t('仅本浏览器记录') }} · {{ t('共{count}局', { count: game.history.value.length }) }}</span></div>
        <div v-if="!game.history.value.length" class="py-6 text-center text-3 text-#91a9bd">{{ t('选好图案，开启第一局') }}</div>
        <!-- 【补充说明】记录不再只显示5局，本地保留的全部对局都在 DScroller 内滚动查看。 -->
        <DScroller v-else class="mt-2" :class="game.spinning.value ? 'opacity-50' : ''" :items="game.history.value" :min-item-size="68">
          <template #default="{ item: record }">
            <div class="flex items-center justify-between border-0 border-b border-solid border-#8da8c7/12 py-3"><div class="flex items-center space-x-2"><span class="text-6"><ArcadeSymbol :kind="kind" :symbol="(record.cells ?? game.definition.cells)[record.target]!.symbol" /></span><div><div class="text-3 font-800 text-#e1d4b6">{{ outcomeLabel(record) }}</div><div class="mt-1 text-2.5 text-#8da6bc">{{ time(record.at) }} · {{ t('投入积分') }} {{ record.stake }}</div></div></div><div class="text-right"><strong class="text-3.5 tabular-nums" :class="arcadeRecordPayout(record) >= record.stake ? 'text-#8fdbb5' : 'text-#b9c8d8'">{{ signed(arcadeRecordPayout(record) - record.stake) }}</strong><div class="mt-1 text-2.5 text-#8da6bc">{{ t('返回积分') }} {{ arcadeRecordPayout(record) }}</div></div></div>
          </template>
        </DScroller>
      </section>
      <div class="px-3 text-center text-2.5 leading-5 text-#7f98af">{{ t('本地积分仅供体验，不可兑换；两款游戏与大厅共用积分。') }}<br /><button class="min-h-10 border-none bg-transparent text-#cbb887 underline underline-offset-4" type="button" @click="openRules">{{ t('查看完整玩法与随机规则') }}</button></div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import type { ArcadeKind, ArcadeOutcome, ArcadeRecord } from '@/type';
import { useArcadeGame } from '@/composables/useArcadeGame';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';
import { ARCADE_LIMITS, arcadeCellPosition, arcadeRecordPayout } from '@/utils/arcadeGames';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';
import DScroller from '@/components/DScroller/index.vue';

/**
 * 【补充说明】本地体验机台（飞禽走兽）：盘面、开奖与积分全在浏览器里。
 * 使用说明：**经典水果机已经接链**，由 `views/fruitMachine` + `composables/useFruitMachine`
 *   负责（盘面与开奖都来自合约）。这个组件只留给还没接链的 `kind: 'animal'`，
 *   不要再拿它画水果机，否则画面会用本机随机数而不是链上结果。
 */
const props = defineProps<{ kind: ArcadeKind }>();
const { t, locale } = useI18n();
const router = useRouter();
const game = useArcadeGame(props.kind);
const modeKeys = Object.fromEntries(Object.entries(ARCADE_PROGRAMS).map(([mode, program]) => [mode, program.label]));

/** 结果标题来自真实快照；动画阶段不会提前显示积分或开奖结果。 */
function outcomeLabel(outcome: ArcadeOutcome & Partial<Pick<ArcadeRecord, 'cells'>>) {
  // 旧的随机送灯局仍沿用旧名称，避免把已完成对局显示成新版BAR互送规则。
  if (outcome.mode === 'barShoot' && (outcome.winners.length !== 2 || outcome.winners.some(index => (outcome.cells ?? game.definition.cells)[index]?.symbol !== 'bar'))) return t('BAR追加送灯');
  if (outcome.mode !== 'normal') return t(modeKeys[outcome.mode]!);
  const cell = (outcome.cells ?? game.definition.cells)[outcome.target]!;
  const symbol = game.definition.symbols.find(item => item.id === cell.symbol);
  return `${t(symbol?.label || '幸运奖励')}${cell.small ? ` · ${t('小图标')}` : ''}`;
}
const centerTitle = computed(() => ['bonus', 'announcing'].includes(game.phase.value) ? t(modeKeys[game.bonusMode.value] || '幸运奖励') : game.spinning.value ? t('好运转动中') : game.lastResult.value ? outcomeLabel(game.lastResult.value) : t('好运，即刻启程'));
const resultSymbols = computed(() => [...new Set((game.lastResult.value?.winners || []).map(index => (game.lastResult.value?.cells ?? game.definition.cells)[index]!.symbol))].filter(id => id !== 'luck').slice(0, 3));

/** 色彩区分当前跑灯、已亮奖励和普通格；不将普通停灯误标为押中。 */
function cellClass(index: number, symbol: string) {
  if (game.litCells.value.includes(index)) return 'border-#fff0b5 bg-#79602b shadow-[inset_0_0_12px_#ffda7666,0_0_8px_#ffda7655]';
  if (game.activeCell.value === index) return 'border-#ffe7ad bg-#47616e shadow-[inset_0_0_10px_#ffe3a266]';
  if (game.movingCells.value.includes(index)) return 'border-#ffd36e bg-#665020 shadow-[inset_0_0_10px_#ffda7666]';
  return symbol === 'luck' ? 'border-#c69d4f/45 bg-#292618' : 'border-#31516a/60 bg-[linear-gradient(160deg,#1b3449,#0c1c2c)]';
}
function cellLabel(index: number) {
  const cell = game.definition.cells[index]!;
  const label = game.definition.symbols.find(symbol => symbol.id === cell.symbol)?.label || '幸运奖励';
  return `${t(label)}${cell.small ? ` ${t('小图标')}` : ''} ${cell.multiplier}×`;
}
function format(value: number) { return new Intl.NumberFormat(locale.value).format(value); }
function signed(value: number) { return `${value > 0 ? '+' : ''}${format(value)}`; }
function time(value: number) { return new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }).format(value); }
function openRules() { void show_popup('gameIntroduction', { props: { gameKey: props.kind === 'fruit' ? 'fruitMachine' : 'flyingBeasts' }, ui: { header: { title: t('玩法介绍') } } }); }
</script>

<style scoped>
/* 【补充说明】仅保留机台中心的轻微浮动关键帧，布局和配色均由 UnoCSS utility 承担。 */
.arcade-orbit { animation: arcade-float .8s ease-in-out infinite alternate; }
@keyframes arcade-float { from { transform: translateY(-3px) rotate(-4deg); } to { transform: translateY(3px) rotate(4deg); } }
@media (prefers-reduced-motion: reduce) { .arcade-orbit { animation: none; } }
</style>
