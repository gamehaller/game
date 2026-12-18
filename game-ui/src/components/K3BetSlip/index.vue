<template>
  <!--
    【补充说明】骰宝的下注单（底部抽屉）：大小单双、和值、特殊玩法；外框由 BetSlipShell 提供。
    使用说明：与幸运数字的下注单同一套接法（shell + add / remove），由 lotteryDemo 经 openHistorySheet 打开。
  -->
  <BetSlipShell v-bind="shell">
    <div class="k3-bet-group mt-3">
      <div class="k3-group-heading"><strong>{{ t('大小单双') }}</strong></div>
      <div class="quick-bet-grid">
        <button v-for="option in quickOptions" :key="option.value" class="quick-bet-option" :class="`quick-${option.value}`" type="button" :disabled="!canBet || shell.busy" @click="emit('add', option)">
          <strong>{{ gameLabel(option.label) }}</strong><small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
        </button>
      </div>
      <BetSlipLines :placed="placed.quick" :pending="pending.quick" :unit="shell.unit" :busy="shell.busy" @remove="bet => emit('remove', bet)" />
    </div>

    <div class="k3-bet-group mt-3">
      <div class="k3-group-heading"><strong>{{ t('和值') }}</strong><span>{{ t('不同点数对应不同赔率') }}</span></div>
      <div class="sum-grid">
        <button v-for="option in sumOptions" :key="option.value" class="sum-option" type="button" :disabled="!canBet || shell.busy" @click="emit('add', option)">
          <strong>{{ gameLabel(option.label) }}</strong><small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
        </button>
      </div>
      <BetSlipLines :placed="placed.sum" :pending="pending.sum" :unit="shell.unit" :busy="shell.busy" @remove="bet => emit('remove', bet)" />
    </div>

    <div class="k3-bet-group mt-3">
      <div class="k3-group-heading"><strong>{{ t('特殊玩法') }}</strong></div>
      <div class="sum-grid">
        <button v-for="option in specialOptions" :key="option.value" class="sum-option" type="button" :disabled="!canBet || shell.busy" @click="emit('add', option)">
          <strong>{{ gameLabel(option.label) }}</strong><small>{{ option.odds ? `${option.odds}x` : '—' }}</small>
        </button>
      </div>
      <BetSlipLines :placed="placed.special" :pending="pending.special" :unit="shell.unit" :busy="shell.busy" @remove="bet => emit('remove', bet)" />
    </div>
  </BetSlipShell>
</template>

<script setup lang="ts">
import { useGameLabel } from '@/composables/useGameLabel';
import BetSlipShell, { type BetSlipShellProps } from '@/components/BetSlipShell/index.vue';
import BetSlipLines, { type SlipLine, type SlipOption } from '@/components/BetSlipLines/index.vue';

type ByGroup = { quick: SlipLine[]; sum: SlipLine[]; special: SlipLine[] };

defineProps<{
  shell: BetSlipShellProps & Record<string, unknown>;
  quickOptions: SlipOption[];
  sumOptions: SlipOption[];
  /** 对子 / 豹子 / 顺子 / 三不同合成一组。 */
  specialOptions: SlipOption[];
  placed: ByGroup;
  pending: ByGroup;
  canBet: boolean;
  bare?: boolean;
}>();
const emit = defineEmits<{ add: [SlipOption]; remove: [SlipLine] }>();
const { t, gameLabel } = useGameLabel();
</script>

<style scoped>
.k3-bet-group { border: 1px solid rgb(141 168 199 / 14%); border-radius: .9rem; background: linear-gradient(145deg, rgb(7 24 43 / 94%), rgb(12 41 72 / 70%)); padding: .75rem; }
.k3-group-heading { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: .65rem; }
.k3-group-heading strong { color: #f7c95d; font-size: .95rem; }
.k3-group-heading span { color: rgb(255 255 255 / 42%); font-size: .68rem; }
.quick-bet-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .45rem; }
.quick-bet-option { min-height: 3.5rem; border: 1px solid transparent; border-radius: .7rem; color: #fff; font-size: .88rem; font-weight: 800; }
.quick-bet-option small { display: block; margin-top: .15rem; color: rgb(255 255 255 / 65%); font-size: .67rem; }
.quick-big { background: linear-gradient(160deg, #b78348, #76512f); } .quick-small { background: linear-gradient(160deg, #426c9b, #294a70); }
.quick-odd { background: linear-gradient(160deg, #88566d, #56384e); } .quick-even { background: linear-gradient(160deg, #477d79, #2a514f); }
.sum-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .38rem; }
.sum-option { min-height: 3.1rem; border: 1px solid rgb(141 168 199 / 22%); border-radius: .55rem; background: #07182b; color: #f8f0de; }
.sum-option strong { color: rgb(255 255 255 / 88%); font-size: .95rem; }
.sum-option small { display: block; margin-top: .15rem; color: #e0bd72; font-size: .67rem; }
.quick-bet-option:disabled, .sum-option:disabled { cursor: not-allowed; opacity: .55; }
.quick-bet-option:active:not(:disabled), .sum-option:active:not(:disabled) { transform: scale(.96); }
</style>
