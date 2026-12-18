<template>
  <!--
    【补充说明】押注代币的统一样式：整行的选择栏 + 右侧地址，点开在栏位下方展开代币清单。
    使用说明：猜正反与经典水果机共用这一份，两页的代币选单看起来、点起来都一样；
      未连钱包时右侧不放「连接钱包」，由钉在底部的下注栏当主操作，同一页不出现两颗。
      只有一种代币时整行停用，但仍然显示余额。
      清单预设就地下拉（不另叠一层抽屉），点外面或选好就收起；:dropdown="false" 才改回底部抽屉。
  -->
  <div ref="root" class="relative flex items-center gap-2" role="group" :aria-label="t('钱包')">
    <button
      class="min-h-11 min-w-0 flex flex-1 items-center justify-between gap-2 border border-#8da8c7/22 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-left disabled:opacity-50"
      :class="{ '!border-#c69d4f/60': open }"
      type="button"
      :disabled="disabled || tokens.length < 2"
      :aria-label="t('押注代币')"
      :aria-expanded="dropdown ? open : undefined"
      :aria-haspopup="dropdown ? 'listbox' : 'dialog'"
      @click="openPicker"
    >
      <span class="flex shrink-0 items-center gap-1">
        <span class="text-3.5 text-#f7c95d font-700">{{ currentLabel }}</span>
        <span v-if="tokens.length > 1" class="i-mdi:chevron-down h-4 w-4 text-#c69d4f transition-transform" :class="{ 'rotate-180': open }" aria-hidden="true" />
      </span>
      <span class="min-w-0 truncate text-3 text-#9eafc2">{{ currentBalance }}</span>
    </button>
    <!-- 下拉清单：盖在下方内容之上，不推动版面；未开放的代币照样列出但停用。 -->
    <ul
      v-if="dropdown && open"
      class="absolute left-0 right-0 top-[calc(100%+.375rem)] z-10 m-0 box-border list-none overflow-hidden border border-#c69d4f/45 rounded-3 border-solid bg-#0a2034 p-1 shadow-[0_12px_28px_rgba(0,0,0,.55)]"
      role="listbox"
      :aria-label="t('押注代币')"
    >
      <li v-for="token in tokens" :key="token.address">
        <button
          class="min-h-11 w-full flex items-center justify-between border-none rounded-2 px-3 text-left disabled:cursor-not-allowed disabled:opacity-40"
          :class="isCurrent(token) ? 'bg-#c69d4f/15' : 'bg-transparent'"
          type="button"
          role="option"
          :aria-selected="isCurrent(token)"
          :disabled="token.disabled"
          @click="pick(token.address)"
        >
          <span class="flex items-center">
            <span class="text-3.5 font-700" :class="isCurrent(token) ? 'text-#f2d58d' : 'text-#f5edda'">{{ token.label }}</span>
            <span v-if="token.disabled" class="ml-2 text-2.75 text-#8ea3b8">{{ t('未开放') }}</span>
          </span>
          <span class="flex items-center">
            <span class="text-3 text-#9eafc2">{{ token.balance }}</span>
            <span v-if="isCurrent(token)" class="i-mdi:check ml-2 h-4 w-4 text-#f2d58d" aria-hidden="true" />
          </span>
        </button>
      </li>
    </ul>
    <!-- max-w 是给 WalletAddress 的省略留的余地：不设上限它会撑到 200px，把代币栏挤成一小块。 -->
    <button
      v-if="account"
      class="min-h-11 min-w-0 max-w-36 flex items-center border border-#8da8c7/22 rounded-3 border-solid bg-#07182b px-3 py-2.5 text-3 text-#f7c95d disabled:opacity-50"
      type="button"
      :disabled="disabled"
      :title="account"
      @click="emit('connect')"
    >
      <WalletAddress class="font-mono" :address="account" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import WalletAddress from '@/components/WalletAddress/index.vue';
import { show_popup } from '@/pop_components';

/** 一枚可选代币；balance 由调用页算好，因为各款游戏的余额文案不完全一样。 */
export type FieldToken = { address: string; label: string; balance: string; disabled?: boolean };

const props = withDefaults(defineProps<{
  tokens: FieldToken[];
  /** 目前选用的代币地址。 */
  modelValue: string;
  account: string | null;
  /** 交易进行中或盘面转动中要停用。 */
  disabled?: boolean;
  /** 在栏位下方展开清单（预设）；传 false 改回另开底部抽屉（tokenPicker）。 */
  dropdown?: boolean;
}>(), { dropdown: true });
const emit = defineEmits<{ 'update:modelValue': [string]; connect: [] }>();
const { t } = useI18n();

const current = computed(() => props.tokens.find(token => token.address.toLowerCase() === props.modelValue.toLowerCase()));
const currentLabel = computed(() => current.value?.label || '—');
const currentBalance = computed(() => current.value?.balance || '');

const open = ref(false);
const root = ref<HTMLElement | null>(null);
function isCurrent(token: FieldToken) { return token.address.toLowerCase() === props.modelValue.toLowerCase(); }
function pick(address: string) {
  open.value = false;
  if (!isCurrent({ address } as FieldToken)) emit('update:modelValue', address);
}
/** 点清单外面就收起；只在展开时挂监听。 */
function onOutside(event: PointerEvent) {
  if (root.value && !root.value.contains(event.target as Node)) open.value = false;
}
watch(open, value => {
  if (value) document.addEventListener('pointerdown', onOutside, true);
  else document.removeEventListener('pointerdown', onOutside, true);
});
watch(() => props.disabled, value => { if (value) open.value = false; });
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside, true));

/** 底部代币抽屉：未开放的照样列出但停用，玩家才知道那一枚不是漏掉而是没开。dropdown 模式改成就地展开。 */
function openPicker() {
  if (props.dropdown) { open.value = !open.value; return; }
  void show_popup('tokenPicker', {
    props: { current: () => props.modelValue, tokens: () => props.tokens },
    ui: { mode: 'bottom', header: { title: t('押注代币') } },
    callback: (code, data) => {
      if (code === 1 && typeof data === 'string') emit('update:modelValue', data);
    },
  });
}
</script>
