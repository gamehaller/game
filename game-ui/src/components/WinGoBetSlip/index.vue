<template>
  <!--
    【补充说明】幸运数字的下注单（底部抽屉）：颜色、数字、大小单双三组玩法；外框（代币、加注金额、细则、确认）由 BetSlipShell 提供。
    使用说明：由 lotteryDemo 经 openHistorySheet 打开，props 一律由页面 getter 提供（弹窗是另一个 app 实例）；
      shell 是共用外框的值与 on* 回调，点选项 emit add、删除待提交 emit remove，逻辑都留在页面。
  -->
  <BetSlipShell v-bind="shell">
    <div class="bet-category mt-3">
      <div class="bet-category-title"><strong>{{ t('颜色') }}</strong></div>
      <div class="grid grid-cols-3 -m-1 [&>*]:m-1">
        <button v-for="option in colorOptions" :key="option.value" class="color-option" :class="`color-${option.value}`" type="button" :disabled="!canBet || shell.busy" @click="emit('add', option)">
          {{ gameLabel(option.label) }}<small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
        </button>
      </div>
      <p class="bet-category-note">{{ t('0号为红紫组合色，5号为绿紫组合色') }}</p>
      <BetSlipLines :placed="placed.color" :pending="pending.color" :unit="shell.unit" :busy="shell.busy" @remove="bet => emit('remove', bet)" />
    </div>

    <div class="bet-category mt-3">
      <div class="bet-category-title"><strong>{{ t('幸运数字') }}</strong></div>
      <div class="grid grid-cols-5 -m-1 [&>*]:m-1 rounded-3 bg-#07182b p-2">
        <button v-for="option in numberOptions" :key="option.value" class="number-option" type="button" :disabled="!canBet || shell.busy" @click="emit('add', option)">
          <img :src="ballImages[Number(option.value)]" :alt="option.value" />
          <small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
        </button>
      </div>
      <BetSlipLines :placed="placed.number" :pending="pending.number" :unit="shell.unit" :busy="shell.busy" @remove="bet => emit('remove', bet)" />
    </div>

    <div class="bet-category mt-3">
      <div class="bet-category-title"><strong>{{ t('大小单双') }}</strong></div>
      <div class="grid grid-cols-4 -m-1 [&>*]:m-1">
        <button v-for="option in sizeOptions" :key="option.value" class="size-option" :class="`size-${option.value}`" type="button" :disabled="!canBet || shell.busy" @click="emit('add', option)">
          {{ gameLabel(option.label) }}<small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
        </button>
      </div>
      <BetSlipLines :placed="placed.size" :pending="pending.size" :unit="shell.unit" :busy="shell.busy" @remove="bet => emit('remove', bet)" />
    </div>
  </BetSlipShell>
</template>

<script setup lang="ts">
import { useGameLabel } from '@/composables/useGameLabel';
import BetSlipShell, { type BetSlipShellProps } from '@/components/BetSlipShell/index.vue';
import BetSlipLines, { type SlipLine, type SlipOption } from '@/components/BetSlipLines/index.vue';

type ByCategory = { color: SlipLine[]; number: SlipLine[]; size: SlipLine[] };

defineProps<{
  /** 共用外框的值与 on* 回调。 */
  shell: BetSlipShellProps & Record<string, unknown>;
  colorOptions: SlipOption[];
  numberOptions: SlipOption[];
  sizeOptions: SlipOption[];
  ballImages: string[];
  /** 已上链的注（同选项已合并）与待提交的注。 */
  placed: ByCategory;
  pending: ByCategory;
  canBet: boolean;
  /** historySheet 统一会传，这里用不到。 */
  bare?: boolean;
}>();
const emit = defineEmits<{ add: [SlipOption]; remove: [SlipLine] }>();
const { t, gameLabel } = useGameLabel();
</script>

<style scoped>
.color-option, .size-option { min-height: 3rem; border: 1px solid transparent; border-radius: 999px; color: #fff; font-size: 1.05rem; font-weight: 900; text-shadow: 0 1px 2px rgb(0 0 0 / 25%); }
.color-option small, .size-option small { display: block; margin-top: .15rem; font-size: .8rem; font-weight: 700; opacity: .9; }
.color-red { background: #d45658; } .color-green { background: #45b277; } .color-violet { background: #b476e3; }
.size-big { background: linear-gradient(180deg, #ffde78, #ffc25c); color: #713831; } .size-small { background: linear-gradient(180deg, #8bbaff, #6da7f4); }
.size-odd { background: linear-gradient(180deg, #ef8f8f, #d85d68); } .size-even { background: linear-gradient(180deg, #8bd4ba, #45b277); }
.number-option { display: grid; min-width: 0; place-items: center; row-gap: .2rem; border: 1px solid transparent; border-radius: .5rem; background: transparent; padding: .15rem 0 .35rem; }
.number-option img { width: 100%; max-width: 3.4rem; }
.number-option small { margin-top: 0; color: rgb(255 255 255 / 72%); font-size: .8rem; font-weight: 700; line-height: 1; }
.number-option:disabled, .color-option:disabled, .size-option:disabled { cursor: not-allowed; opacity: .58; }
.number-option:active:not(:disabled) img, .color-option:active:not(:disabled), .size-option:active:not(:disabled) { transform: scale(.96); }
.bet-category { border-radius: .75rem; background: rgb(17 26 38 / 72%); padding: .7rem; }
.bet-category-title { display: flex; align-items: center; justify-content: space-between; gap: .75rem; margin-bottom: .6rem; color: #f7c95d; font-size: .95rem; }
.bet-category-note { margin: .45rem 0 0; color: rgb(255 255 255 / 42%); font-size: .7rem; }
</style>
