<template>
  <!--
    【补充说明】下注单抽屉的共用外框：代币 → 每次加注（筹码 / 自定义）→ 各游戏玩法（默认插槽）→ 细则 → 钉底的合计与确认。
    使用说明：幸运数字、骰宝、水果机的下注单都套这一层；页面把共用的值与 on* 回调组成一个 shell 物件，
      各游戏的下注单元件 v-bind="shell" 传进来即可（on* 会自动变成事件监听）。
      extra 插槽放在代币下方（例如水果机的游戏余额）。
  -->
  <div>
    <!-- 押哪一枚代币（原生币 / ERC-20 …）：换代币会清掉未提交的注（金额单位不同）。 -->
    <GameTokenField
      v-if="tokens.length"
      :tokens="tokens"
      :model-value="selectedToken"
      :account="account"
      :disabled="busy || tokenLocked"
      @update:model-value="token => emit('token', token)"
      @connect="emit('connect')"
    />
    <slot name="extra" />

    <!-- 每次点选项加注的金额。 -->
    <div class="flex items-center justify-between" :class="{ 'mt-3': tokens.length || $slots.extra }">
      <span class="text-3 text-#9eafc2">{{ t('每次加注') }} <strong class="text-#f2d58d">{{ chipAmount }} {{ unit }}</strong></span>
      <div class="flex space-x-2" role="group" :aria-label="t('下注金额')">
        <button
          v-for="chip in chips"
          :key="chip"
          class="relative h-9 w-9 shrink-0 rounded-full border-none bg-transparent p-0 transition-transform active:scale-92 disabled:cursor-not-allowed"
          :class="{ '-translate-y-1': chipAmount === chip }"
          type="button"
          :disabled="busy || chipsLocked"
          :aria-label="t('筹码{value}', { value: chip })"
          :aria-pressed="chipAmount === chip"
          @click="typed = ''; emit('chip', chip)"
        >
          <GameChip class="h-full w-full" :class="chipAmount === chip ? 'drop-shadow-[0_0_8px_rgba(242,213,141,.4)]' : 'opacity-55'" :value="Number(chip)" />
        </button>
      </div>
    </div>
    <!-- 不用筹码时直接打金额；打字即离开筹码。 -->
    <input
      v-if="custom"
      :value="typed"
      class="mt-3 box-border min-h-11 w-full border border-solid border-#c69d4f/35 rounded-3 bg-#07182b px-3 text-3.5 text-#f5eddc outline-none focus:border-#f2d58d disabled:cursor-not-allowed disabled:opacity-45"
      :placeholder="t('自定义金额')"
      :aria-label="t('自定义金额')"
      type="text"
      inputmode="decimal"
      :disabled="busy || chipsLocked"
      @input="onAmountInput"
    />

    <slot />

    <!-- 细则：单注上下限、庄家额度等，原本收在底栏「设置」。 -->
    <div v-if="notes.length" class="mt-3 text-3 leading-5 text-#8ea3b8">
      <div v-for="note in notes" :key="note">{{ note }}</div>
    </div>

    <!-- 合计与确认钉在抽屉底部：选项再多，确认键都看得到。 -->
    <div class="slip-footer">
      <p v-if="notice" class="m-0 mb-2 w-full text-3 leading-5 text-#ffaca3" role="alert">{{ notice }}</p>
      <div class="flex items-center justify-between">
        <div class="min-w-0">
          <div class="text-2.75 text-#8ea3b8">{{ totalLabel }}</div>
          <strong class="text-4.5 font-900 tabular-nums text-#f2d58d">{{ totalValue }} <span class="text-3 text-#f2d58d/65">{{ unit }}</span></strong>
          <div v-if="totalCaption" class="truncate text-2.75 text-#8ea3b8">{{ totalCaption }}</div>
        </div>
        <button class="bet-bar-primary ml-3 h-11 max-w-50 flex-1" type="button" :disabled="primaryDisabled" @click="emit('confirm')">{{ primaryLabel }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import GameChip from '@/components/GameChip/index.vue';
import GameTokenField, { type FieldToken } from '@/components/GameTokenField/index.vue';

export type BetSlipShellProps = {
  tokens: FieldToken[];
  selectedToken: string;
  account: string | null;
  /** 转盘中等情况不许换代币。 */
  tokenLocked?: boolean;
  chips: readonly string[];
  chipAmount: string;
  chipsLocked?: boolean;
  /** 要不要给自定义金额输入框；customValue 是选中筹码以外的金额（选中筹码时为空）。 */
  custom?: boolean;
  customValue?: string;
  unit: string;
  notes: string[];
  totalLabel: string;
  totalValue: string;
  totalCaption?: string;
  primaryLabel: string;
  primaryDisabled: boolean;
  /** 无法下注的原因等，写在合计上方。 */
  notice?: string;
  busy: boolean;
};

const props = defineProps<BetSlipShellProps>();
const emit = defineEmits<{ token: [string]; connect: []; chip: [string]; amount: [string]; confirm: [] }>();
const { t } = useI18n();

/** 只收非负数字、最多两位小数；与下注设置抽屉同一套规则。 */
function sanitizeAmount(raw: string) {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const decimalAt = cleaned.indexOf('.');
  const whole = decimalAt < 0 ? cleaned : cleaned.slice(0, decimalAt);
  const fraction = decimalAt < 0 ? '' : cleaned.slice(decimalAt + 1).replace(/\./g, '').slice(0, 2);
  return decimalAt < 0 ? whole : `${whole || '0'}.${fraction}`;
}
/**
 * 输入框自己记打了什么：打到刚好等于某枚筹码（例如 10）时，页面会把它当成选中筹码、customValue 变空，
 * 若直接绑 customValue，字会在打字途中被清掉。点筹码时才清空。
 */
const typed = ref(props.customValue ?? '');
function onAmountInput(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = sanitizeAmount(input.value);
  if (input.value !== value) input.value = value;
  typed.value = value;
  emit('amount', value);
}
</script>

<style scoped>
.slip-footer { position: sticky; bottom: 0; z-index: 2; margin: .75rem -1rem -1.25rem; border-top: 1px solid rgb(198 157 79 / 25%); background: linear-gradient(180deg, #0a2034, #061626); padding: .75rem 1rem; }
</style>
