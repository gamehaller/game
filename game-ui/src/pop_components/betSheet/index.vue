<template>
  <!--
    【补充说明】各游戏共用的下注设置抽屉（由底栏「设置」打开）：筹码在底栏上点，这里只收代币、自定义金额、上下限与细则。
    使用说明：开启方传 `view` getter 与 `update` / `connect` / `action` 回调；弹窗是另一个 app 实例，
      读 getter 才会跟着余额、上下限一起更新；改动经 update 直接写回游戏页，不必等关闭才回传。
      `extra` 可塞一个游戏专属区块（例如水果机的游戏余额充值），放在代币栏下方。
  -->
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <div class="px-5 pb-2 pt-4">
      <!-- 代币栏本身就写着代币与余额，不另加小标题。 -->
      <GameTokenField
        v-if="view.tokens"
        :tokens="view.tokens"
        :model-value="view.selectedToken || ''"
        :account="view.account ?? null"
        :disabled="view.locked || view.tokenLocked"
        @update:model-value="update({ selectedToken: $event })"
        @connect="call('connect')"
      />

      <component :is="extra.component" v-if="extra" v-bind="extra.props()" class="mt-3" />

      <!-- 合计是整张抽屉的主角，置中放大；caption 紧跟其下（保证金、可拿回等玩家实际在意的数）。 -->
      <div class="mt-5 flex flex-col items-center text-center">
        <div v-if="view.amountLabel" class="mb-1 text-3 text-#9fb6c9">{{ view.amountLabel }}</div>
        <div class="flex items-baseline space-x-1.5" role="status" aria-live="polite">
          <strong class="text-10 font-900 leading-none tabular-nums text-#f2d58d [text-shadow:0_2px_14px_rgba(242,213,141,.35)]">{{ view.amount || '0' }}</strong>
          <span class="text-4 font-700 text-#f2d58d/70">{{ view.unit }}</span>
        </div>
        <div v-if="view.caption" class="mt-2 text-3 text-#9fb6c9">{{ view.caption }}</div>
      </div>

      <!-- 自定义金额与清空同一行：筹码在底栏上点；这里打字即离开筹码，底栏的筹码状态随之归零。 -->
      <div v-if="view.custom" class="mt-5 flex items-center space-x-2">
        <input
          id="bet-sheet-custom-amount"
          :value="view.customValue"
          class="box-border min-h-11 min-w-0 flex-1 border border-solid border-#c69d4f/35 rounded-3 bg-#07182b px-3 text-3.5 text-#f5eddc outline-none focus:border-#f2d58d disabled:cursor-not-allowed disabled:opacity-45"
          :placeholder="t('自定义金额')"
          :aria-label="t('自定义金额')"
          type="text"
          inputmode="decimal"
          :disabled="view.locked"
          @input="onAmountInput"
        />
        <button
          class="min-h-11 shrink-0 border-none rounded-3 bg-transparent px-3 text-3.5 text-#9fb6c9 disabled:opacity-40"
          type="button"
          :disabled="view.locked || Number(view.amount || 0) <= 0"
          @click="update({ amount: '' , clear: true })"
        >{{ t('清空') }}</button>
      </div>

      <!-- 领取暂存款之类「有钱待拿」的动作：放进抽屉，不在盘面上常驻。 -->
      <div v-if="view.actions?.length" class="mt-4 flex flex-col space-y-2">
        <button
          v-for="item in view.actions"
          :key="item.key"
          class="nt-rail-button min-h-11 border-#c69d4f/60 rounded-3 px-4 text-3.5 font-800 text-#f2d58d disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :disabled="item.disabled"
          @click="call('action', item.key)"
        >{{ item.label }}</button>
      </div>

      <!-- 细则退到最底：上下限、庄家额度、净额算法只在需要时读。 -->
      <div v-if="view.notes?.length" class="mt-4 border-x-0 border-b-0 border-t border-solid border-#c69d4f/15 pt-3 text-3 leading-5 text-#8ea3b8">
        <div v-for="note in view.notes" :key="note">{{ note }}</div>
      </div>
    </div>
    <template #footer>
      <button class="nt-bet-button min-h-11 !rounded-3 text-3.75" type="button" @click="closePopup(popupProps, 1)">{{ t('完成') }}</button>
    </template>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import GameTokenField, { type FieldToken } from '@/components/GameTokenField/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

export type BetSheetView = {
  /** 不传就不显示代币栏（例如积分试玩的炸金花）。 */
  tokens?: FieldToken[];
  selectedToken?: string;
  account?: string | null;
  /** 只锁代币不锁金额（例如水果机有未结算注单时不能换代币）。 */
  tokenLocked?: boolean;
  amount: string;
  unit: string;
  amountLabel?: string;
  caption?: string;
  /** 是否提供自定义金额输入。 */
  custom?: boolean;
  /** 输入框里显示的值：金额由筹码叠出来时传空字串，免得玩家以为那是手打的。 */
  customValue?: string;
  locked?: boolean;
  notes?: string[];
  actions?: Array<{ key: string; label: string; disabled?: boolean }>;
};
/** clear：按了抽屉里的「清空」；游戏页据此把筹码一并归零。 */
export type BetSheetPatch = { selectedToken?: string; amount?: string; clear?: boolean };
export type BetSheetExtra = { component: Component; props: () => Record<string, unknown> };

const popupProps = defineProps<{
  props?: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();
const { t } = useI18n();

const EMPTY_VIEW: BetSheetView = { amount: '0', unit: '', locked: true };
const view = computed(() => (popupProps.props?.view as (() => BetSheetView) | undefined)?.() ?? EMPTY_VIEW);
const extra = popupProps.props?.extra as BetSheetExtra | undefined;
function update(patch: BetSheetPatch) { (popupProps.props?.update as ((patch: BetSheetPatch) => void) | undefined)?.(patch); }
function call(name: 'connect' | 'action', key?: string) { (popupProps.props?.[name] as ((key?: string) => void) | undefined)?.(key); }

/** 自定义下注仅接受非负数字，最多两位小数；与 BetForm 的规则一致，不改变交易参数。 */
function sanitizeAmount(raw: string) {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const decimalAt = cleaned.indexOf('.');
  const whole = decimalAt < 0 ? cleaned : cleaned.slice(0, decimalAt);
  const fraction = decimalAt < 0 ? '' : cleaned.slice(decimalAt + 1).replace(/\./g, '').slice(0, 2);
  return decimalAt < 0 ? whole : `${whole || '0'}.${fraction}`;
}

function onAmountInput(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = sanitizeAmount(input.value);
  if (input.value !== value) input.value = value;
  update({ amount: value });
}
</script>
