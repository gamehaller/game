<template>
  <!--
    【补充说明】水果机的下注单（底部抽屉）：游戏余额、选水果加注、重复上局与自动转；外框由 BetSlipShell 提供。
    使用说明：由 fruitMachine 经 openHistorySheet 打开；押注本来就记在 game.state.bets，这里直接呼叫 game 的方法，
      不必再回传页面。shell 是共用外框（代币、筹码、细则、开始键）的值与 on* 回调。
  -->
  <BetSlipShell v-bind="shell">
    <template #extra>
      <FruitBalancePanel :game="game" class="mt-3" />
    </template>

    <div class="mt-3 grid grid-cols-4 -m-1 [&>*]:m-1">
      <button
        v-for="symbol in game.definition.symbols"
        :key="symbol.id"
        class="relative min-h-22 flex flex-col items-center justify-center border border-solid rounded-3 px-1 py-2 transition-colors disabled:cursor-not-allowed"
        :class="game.state.bets[symbol.id] ? 'border-#e8c27b bg-#3e3423 text-#ffe3a2' : 'border-#8da8c7/25 bg-#08192b text-#c5d0dc'"
        type="button"
        :disabled="game.state.spinning || game.state.autoRunning"
        :aria-label="t('为{symbol}加注{amount}', { symbol: t(symbol.label), amount: game.state.chip })"
        :data-bet="symbol.id"
        @click="game.addBet(symbol.id)"
      >
        <ArcadeSymbol kind="fruit" :symbol="symbol.id" class="text-7" />
        <span class="mt-1 text-2.5 font-800">{{ t(symbol.label) }} <span class="text-#d3b777">{{ symbol.multiplier }}×</span></span>
        <span class="mt-1 text-3 tabular-nums font-900" :class="game.state.bets[symbol.id] ? 'text-#ffe3a2' : 'text-#758ea4'">{{ game.state.bets[symbol.id] || '—' }}</span>
      </button>
    </div>
    <div class="mt-2 grid grid-cols-3 gap-2">
      <button class="bet-bar-secondary min-h-10 !text-3" type="button" :disabled="game.state.spinning || game.state.autoRunning || !game.state.history.length" @click="game.repeatBets">{{ t('重复上局') }}</button>
      <button class="bet-bar-secondary min-h-10 !text-3" type="button" :disabled="game.state.spinning || game.state.autoRunning || game.totalWei.isZero()" @click="game.clearBets">{{ t('清空') }}</button>
      <button class="bet-bar-secondary min-h-10 !text-3 !text-#ffe3a2" type="button" :disabled="!game.state.autoRunning && !game.canAuto" @click="onAuto">
        {{ game.state.autoRunning ? t('停止（已转{count}）', { count: game.state.autoCount }) : t('自动转') }}
      </button>
    </div>
    <p v-if="game.state.autoStopReason" class="m-0 mt-2 text-center text-2.5 text-#9ab2c5">{{ t(game.state.autoStopReason) }}</p>
  </BetSlipShell>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { popupController } from '@/pop_components';
import ArcadeSymbol from '@/components/ArcadeSymbol/index.vue';
import FruitBalancePanel from '@/components/FruitBalancePanel/index.vue';
import BetSlipShell, { type BetSlipShellProps } from '@/components/BetSlipShell/index.vue';
import type { useFruitMachine } from '@/composables/useFruitMachine';

const props = defineProps<{
  shell: BetSlipShellProps & Record<string, unknown>;
  game: ReturnType<typeof useFruitMachine>;
  bare?: boolean;
}>();
const { t } = useI18n();

/** 开始自动转时收起下注单，让玩家看到跑灯；页面会显示「自动转中」，底栏主键就是停止键。停止时抽屉留着。 */
function onAuto() {
  const starting = !props.game.state.autoRunning && props.game.canAuto;
  void props.game.toggleAuto();
  if (starting) void popupController.closeByName('historySheet');
}
</script>
