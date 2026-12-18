<template>
  <!--
    【补充说明】水果机的游戏余额：充值一次之后转盘不跳钱包，派彩记回余额，可随时全部提领。
    使用说明：放在下注设置抽屉（betSheet 的 extra 区块）里，代币栏下方；不再在盘面下方常驻一整块。
  -->
  <div class="space-y-3">
    <div class="flex items-center justify-between border border-#c69d4f/25 rounded-3 border-solid bg-#0b2133 px-3 py-2.5">
      <div>
        <div class="text-2.5 text-#b9c8d8">{{ t('游戏余额') }}</div>
        <strong class="block text-5 font-900 tabular-nums text-#ffe1a1" data-testid="arcade-balance">{{ game.gameBalanceText }} {{ game.unit }}</strong>
      </div>
      <button class="min-h-11 border border-#c69d4f/40 rounded-2 border-solid bg-transparent px-3 text-3 text-#ffe3a2 disabled:opacity-40" type="button" :disabled="game.state.busy || game.state.limits.balance === '0'" @click="game.withdrawAll()">{{ t('全部提领') }}</button>
    </div>
    <div class="flex items-center space-x-2">
      <input id="fruit-deposit-amount" v-model="depositAmount" class="box-border min-h-11 min-w-0 flex-1 border border-#c69d4f/35 rounded-3 border-solid bg-#07182b px-3 text-3.5 text-#f5eddc outline-none focus:border-#f2d58d" type="text" inputmode="decimal" :aria-label="t('充值金额')" :placeholder="t('充值金额')" :disabled="game.state.busy" />
      <button class="min-h-11 shrink-0 border border-#c69d4f/45 rounded-2 border-solid bg-transparent px-4 text-3.5 font-800 text-#f7c95d disabled:opacity-45" type="button" :disabled="game.state.busy || !game.state.limits.canPlay" @click="game.deposit(depositAmount)">{{ t('充值') }}</button>
    </div>
    <p class="m-0 text-2.5 leading-5 text-#9ab2c5">{{ t('只充值打算玩的金额；充值后转盘不跳钱包，派彩记回游戏余额，可随时全部提领。') }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { useFruitMachine } from '@/composables/useFruitMachine';

defineProps<{ game: ReturnType<typeof useFruitMachine> }>();
const { t } = useI18n();
const depositAmount = ref('10');
</script>
