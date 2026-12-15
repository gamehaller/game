<template>
  <!-- RPS 面板边框与纹理分层，避免背景中的固定分隔线随表单高度拉伸。 -->
  <section
    v-if="variant === 'rockPaperScissors'"
    class="rps-panel-slice rps-py-28 rps-px-34 shrink-0"
    :style="{ borderImageSource: `url(${loadWebp('rps_panel_border')})`, backgroundImage: `url(${loadWebp('rps_panel_texture')})` }"
  >
    <div class="rps-h-61 flex items-center justify-between">
      <span class="rps-text-29 rps-gold rps-pl-6 shrink-0 font-700">{{ t(walletTitle) }}</span>
      <button
        class="rps-w-250 rps-h-61 rps-px-20 rps-text-22 m-0 flex items-center justify-center gap-[1.201923cqw] border border-solid border-#e7b650 rounded-full bg-[linear-gradient(180deg,#352c1b,#151207)] py-0 text-#fcd465 shadow-[inset_0_1px_2px_#ffe6a066,0_2px_4px_#000] [text-shadow:0_1px_3px_#000] focus-visible:outline-2 focus-visible:outline-#ffe0a0"
        type="button" :title="account || undefined" :aria-label="account || t('连接钱包')" @click="$emit('connect')"
      >
        <span class="i-mdi:wallet-outline rps-w-34 rps-h-34 shrink-0" aria-hidden="true" />
        <WalletAddress v-if="account" class="min-w-0" :address="account" />
        <span v-else class="min-w-0 truncate">{{ t('连接钱包') }}</span>
      </button>
    </div>
    <img :src="loadWebp('rps_divider')" class="rps-h-18 rps-mt-8 block w-full" alt="" />
    <div class="rps-h-40 rps-mt-8 rps-pl-6 rps-text-29 rps-gold flex items-center">{{ t(tokenTitle || '押注代币') }}</div>
    <div class="rps-mt-12 grid grid-cols-2 gap-[1.442308cqw]" role="radiogroup" :aria-label="t('押注代币')">
      <button
        v-for="token in tokens" :key="token.address"
        class="rps-control rps-h-100 rps-px-32 flex flex-col justify-center text-left"
        :style="{ backgroundImage: `url(${loadWebp(isSelected(token.address) ? 'rps_token_active' : 'rps_token_idle')})` }"
        type="button" role="radio" :disabled="!account || locked || token.disabled" :aria-checked="isSelected(token.address)"
        @click="$emit('update:selectedToken', token.address)"
      >
        <span class="rps-text-29 rps-gold block max-w-[85%] truncate font-700 leading-[1.25]" :class="{ 'text-#ffdc70': isSelected(token.address) }">{{ token.label }}</span>
        <span class="rps-mt-2 rps-text-22 block w-full truncate leading-[1.4]" :class="isSelected(token.address) ? 'text-#ffdc70' : 'text-#9ba7b0'" :title="balances[token.address.toLowerCase()]">
          {{ balances[token.address.toLowerCase()] || (account ? `${t('余额')} …` : `${t('余额')} —`) }}
        </span>
      </button>
    </div>
    <div class="rps-h-40 rps-mt-24 rps-pl-6 rps-text-29 rps-gold flex items-center justify-between">
      <span>{{ t('下注金额') }}</span><strong v-if="amountSummary" class="font-700">{{ amountSummary }}</strong>
    </div>
    <div class="rps-mt-12 grid grid-cols-4 gap-[1.442308cqw]" role="group" :aria-label="t('下注金额')">
      <button
        v-for="chip in amounts" :key="chip" class="rps-control rps-h-70 rps-text-28 rps-gold font-700"
        :style="{ backgroundImage: `url(${loadWebp(amount === chip ? 'rps_amount_active' : 'rps_amount_idle')})` }"
        type="button" :disabled="locked" :aria-pressed="amount === chip" @click="$emit('update:amount', chip)"
      >{{ chip }}</button>
    </div>
    <div class="rps-skin rps-h-77 rps-mt-16 flex items-center focus-within:rounded-3 focus-within:outline-1 focus-within:outline-#ffe0a0" :style="{ backgroundImage: `url(${loadWebp('rps_amount_input')})` }">
      <!-- min-w-0：允许金额输入在移动端 flex 中收缩，避免长金额撑宽皮肤。 -->
      <input v-model="amountModel" class="rps-px-25 rps-text-27 min-w-0 flex-1 border-none bg-transparent text-#f8e7ba outline-none disabled:cursor-not-allowed" :placeholder="t('自定义金额')" :aria-label="t('自定义金额')" type="text" inputmode="decimal" pattern="[0-9]+(\.[0-9]{0,2})?" :disabled="locked" @input="onAmountInput" />
    </div>
    <button v-if="props.showStartButton" class="rps-control rps-h-102 rps-mt-24 rps-text-39 w-full font-800 text-#170f01 [text-shadow:0_1px_1px_#f8d990]" :style="{ backgroundImage: `url(${loadWebp('rps_submit_gold')})` }" type="button" :disabled="startDisabled" :aria-busy="startLoading" @click="$emit('start')">{{ startLoading ? t('处理中') : startLabel }}</button>
    <slot />
  </section>
  <!-- 【补充说明】九点半外观：牌桌旁的实木面板，金线描边；配色只有绿绒、金饰与羊皮纸色，胜负色不进这块。 -->
  <section
    v-else-if="variant === 'nineThirty'"
    class="nt-panel px-4 py-4"
    :aria-label="t('下注')"
  >
    <div class="relative flex items-center justify-between space-x-2">
      <span class="shrink-0 text-3.5 text-#9fb6c9">{{ t(walletTitle) }}</span>
      <button
        class="nt-rail-button max-w-48 inline-flex items-center rounded-full px-3 py-1.5 text-3 text-#f2d58d"
        type="button"
        :title="account || undefined"
        :aria-label="account || t('连接钱包')"
        @click="$emit('connect')"
      >
        <!-- 【补充说明】圆点代替钱包图标：连接状态是这颗胶囊真正要回答的问题，图标只是重复按钮语义。 -->
        <span class="mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full" :class="account ? 'bg-#4ade80 shadow-[0_0_6px_rgba(74,222,128,.75)]' : 'bg-#8da8c7/55'" aria-hidden="true" />
        <!-- 地址用等宽 + tabular 排，截断后的 hex 不会宽窄参差；「连接钱包」是中文文案，不套等宽。 -->
        <WalletAddress v-if="account" class="font-mono tabular-nums tracking-tight" :address="account" />
        <span v-else class="truncate">{{ t('连接钱包') }}</span>
      </button>
    </div>

    <div v-if="showTokenTitle" class="relative mt-3 text-3.5 text-#9fb6c9">{{ t(tokenTitle || '押注代币') }}</div>
    <div class="relative mt-2 grid grid-cols-2 [&>*:nth-child(odd)]:mr-2 [&>*:nth-child(-n+2)]:mb-2" role="radiogroup" :aria-label="t(tokenTitle || '押注代币')">
      <button
        v-for="token in tokens"
        :key="token.address"
        class="min-h-14 flex items-center justify-between border border-solid rounded-3 px-3 py-2 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60"
        :class="isSelected(token.address) ? 'border-#f2d58d/75 bg-[linear-gradient(180deg,#3d3015,#241b08)] text-#f2d58d' : 'border-#c69d4f/22 bg-#07182b text-#d9e5f3'"
        type="button"
        role="radio"
        :disabled="!account || locked || token.disabled"
        :aria-checked="isSelected(token.address)"
        @click="$emit('update:selectedToken', token.address)"
      >
        <span class="min-w-0 flex flex-1 flex-col items-start pr-2">
          <span class="text-3.5 font-700">{{ token.label }}</span>
          <span class="mt-0.5 max-w-full truncate text-3 font-500" :class="isSelected(token.address) ? 'text-#f2d58d/70' : 'text-#8ea3b8'" :title="balances[token.address.toLowerCase()]">
            {{ balances[token.address.toLowerCase()] || (account ? `${t('余额')} …` : `${t('余额')} —`) }}
          </span>
        </span>
        <span v-if="isSelected(token.address)" class="i-mdi:check-circle h-4 w-4 shrink-0 text-#f2d58d" aria-hidden="true" />
        <span v-else class="h-4 w-4 shrink-0 border border-solid border-#c69d4f/30 rounded-full" aria-hidden="true" />
      </button>
    </div>

    <div class="relative mt-3 flex items-center justify-between space-x-2">
      <span class="shrink-0 text-3.5 text-#9fb6c9">{{ t('下注金额') }}</span>
      <button class="nt-rail-button rounded-full px-2.5 py-0.5 text-3 text-#e7dcbe" type="button" :aria-expanded="showCustomAmount" @click="toggleCustomAmount">
        {{ t('自定义金额') }}
      </button>
    </div>
    <!-- 【补充说明】九点半按真实牌桌的方式组注：每个面额独立计数，+/− 叠减筹码，合计即下注额。 -->
    <div class="relative mt-2 grid grid-cols-2 -m-1 [&>*]:m-1" role="group" :aria-label="t('下注金额')">
      <div
        v-for="chip in amounts"
        :key="chip"
        class="flex items-center justify-between border border-solid rounded-3 px-2 py-1.5 transition-all"
        :class="chipCount(chip) ? 'border-#f2d58d/60 bg-[linear-gradient(180deg,#3d3015,#241b08)]' : 'border-#c69d4f/22 bg-#07182b'"
      >
        <GameChip class="h-9 w-9 shrink-0 transition-opacity" :class="chipCount(chip) ? 'opacity-100 drop-shadow-[0_2px_6px_rgba(0,0,0,.45)]' : 'opacity-50'" :value="Number(chip)" />
        <div class="flex items-center">
          <button
            class="nt-rail-button h-7 w-7 rounded-full text-#e7dcbe disabled:cursor-not-allowed disabled:opacity-30"
            type="button"
            :disabled="locked || !chipCount(chip)"
            :aria-label="t('减少{value}筹码', { value: chip })"
            @click="stepChip(chip, -1)"
          >
            <span class="i-mdi:minus h-4 w-4" aria-hidden="true" />
          </button>
          <span class="min-w-6 text-center text-3.5 font-800 tabular-nums" :class="chipCount(chip) ? 'text-#f2d58d' : 'text-#718796'">{{ chipCount(chip) }}</span>
          <button
            class="nt-rail-button h-7 w-7 border-#f2d58d/55 rounded-full text-#f2d58d disabled:cursor-not-allowed disabled:opacity-30"
            type="button"
            :disabled="locked || chipCount(chip) >= MAX_CHIPS_PER_DENOMINATION"
            :aria-label="t('增加{value}筹码', { value: chip })"
            @click="stepChip(chip, 1)"
          >
            <span class="i-mdi:plus h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
    <!-- 【补充说明】合计是这块面板的主角：数字放大到可一眼读出，代币符号退到旁边做单位。 -->
    <div class="relative mt-3 flex items-end justify-between space-x-2">
      <div class="min-w-0">
        <div class="text-3 text-#9fb6c9">{{ t('合计') }}</div>
        <div class="flex items-baseline space-x-1.5" role="status" aria-live="polite">
          <strong class="text-7 font-900 leading-none tabular-nums text-#f2d58d [text-shadow:0_2px_14px_rgba(242,213,141,.35)]">{{ amount || '0' }}</strong>
          <span v-if="amountUnit" class="text-3.5 text-#f2d58d/70">{{ amountUnit }}</span>
        </div>
      </div>
      <button
        v-if="chipTotal > 0"
        class="shrink-0 border-none rounded-full bg-transparent px-2 py-0.5 text-3 text-#8ea3b8 underline-offset-2 hover:underline"
        type="button"
        :disabled="locked"
        @click="clearChips"
      >{{ t('清空') }}</button>
    </div>
    <div v-if="showCustomAmount" class="relative mt-2 flex items-center border border-solid border-#c69d4f/40 rounded-3 bg-#07182b focus-within:border-#f2d58d">
      <input
        v-model="amountModel"
        class="min-w-0 flex-1 border-none bg-transparent px-3 py-2.5 text-3.5 text-#f5eddc outline-none disabled:cursor-not-allowed disabled:opacity-45"
        :placeholder="t('自定义金额')"
        :aria-label="t('自定义金额')"
        type="text"
        inputmode="decimal"
        pattern="[0-9]+(\.[0-9]{0,2})?"
        :disabled="locked"
        @input="onAmountInput"
      />
    </div>
    <button
      v-if="props.showStartButton"
      class="nt-bet-button mt-4 min-h-13 text-4.5 tracking-wide"
      type="button"
      :disabled="startDisabled"
      :aria-busy="startLoading"
      @click="$emit('start')"
    >{{ startLoading ? t('处理中') : startLabel }}</button>
    <slot />
  </section>
  <section v-else class="shrink-0 rounded-5 border border-white/10 bg-#162637/90 px-4 py-4">
    <div class="flex items-center justify-between space-x-2">
      <span class="shrink-0 text-3.5 text-#94a3b8">{{ t(walletTitle) }}</span>
      <button
        class="max-w-48 truncate rounded-full border border-#f7c95d/45 bg-#2a2418 px-3 py-1.5 text-3 text-#f7c95d"
        type="button"
        :title="account || undefined"
        :aria-label="account || t('连接钱包')"
        @click="$emit('connect')"
      >
        <WalletAddress v-if="account" class="font-mono" :address="account" />
        <template v-else>{{ t('连接钱包') }}</template>
      </button>
    </div>

    <div v-if="showTokenTitle" class="mt-3 flex items-center justify-between">
      <span class="text-3.5 text-#94a3b8">{{ t(tokenTitle || '押注代币') }}</span>
      <span v-if="showTokenHint && !account" class="text-3 text-#718096">{{ t('连接钱包后选择') }}</span>
    </div>
    <div class="mt-2 grid grid-cols-2 [&>*:nth-child(odd)]:mr-2 [&>*:nth-child(-n+2)]:mb-2" role="radiogroup" :aria-label="t('押注代币')">
      <button
        v-for="token in tokens"
        :key="token.address"
        class="flex min-h-14 items-center justify-between rounded-3 border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60"
        :class="isSelected(token.address) ? 'border-#f7c95d bg-#3a301d text-#f7c95d shadow-[0_0_0_1px_rgba(247,201,93,0.18)]' : 'border-white/10 bg-#111a26 text-#d3dce5'"
        type="button"
        role="radio"
        :disabled="!account || locked || token.disabled"
        :aria-checked="isSelected(token.address)"
        @click="$emit('update:selectedToken', token.address)"
      >
        <span class="min-w-0 flex flex-1 flex-col items-start pr-2">
          <span class="text-3.5 font-700">{{ token.label }}</span>
          <span class="mt-0.5 max-w-full truncate text-3 font-500" :class="isSelected(token.address) ? 'text-#f7c95d/75' : 'text-#718796'">
            {{ balances[token.address.toLowerCase()] || (account ? `${t('余额')} …` : `${t('余额')} —`) }}
          </span>
        </span>
        <span v-if="isSelected(token.address)" class="i-mdi:check-circle h-4 w-4 shrink-0 text-#f7c95d" aria-hidden="true" />
        <span v-else class="h-4 w-4 shrink-0 rounded-full border border-white/25" aria-hidden="true" />
      </button>
    </div>

    <div class="mt-3 flex items-center justify-between">
      <span class="text-3.5 text-#94a3b8">{{ t('下注金额') }}</span>
      <strong v-if="amountSummary" class="text-4 font-900 text-#f7c95d">{{ amountSummary }}</strong>
    </div>
    <div class="mt-2 grid grid-cols-4 [&>*:nth-child(n+2)]:ml-2">
      <button
        v-for="chip in amounts"
        :key="chip"
        class="rounded-3 border px-2 py-2.5 text-3.5 font-800 disabled:cursor-not-allowed disabled:opacity-45"
        :class="amount === chip ? 'border-#f7c95d bg-#2a2418 text-#f7c95d' : 'border-white/10 bg-#111a26 text-white/80'"
        type="button"
        :disabled="locked"
        @click="$emit('update:amount', chip)"
      >{{ chip }}</button>
    </div>
    <div class="niu-custom-amount-field mt-2 flex items-center rounded-3 border-2 border-#64748b bg-#111a26 transition-shadow focus-within:border-#a87408 focus-within:ring-2 focus-within:ring-#a87408/35">
      <input
        v-model="amountModel"
        class="min-w-0 flex-1 border-none bg-transparent px-3 py-3 text-white outline-none disabled:cursor-not-allowed disabled:opacity-45"
        :placeholder="t('自定义金额')"
        :aria-label="t('自定义金额')"
        type="text"
        inputmode="decimal"
        pattern="[0-9]+(\.[0-9]{0,2})?"
        :disabled="locked"
        @input="onAmountInput"
      />
    </div>
    <button
      v-if="props.showStartButton"
      class="niu-button mt-4 w-full"
      type="button"
      :disabled="startDisabled"
      @click="$emit('start')"
    >
      {{ startLoading ? t('处理中') : startLabel }}
    </button>
    <slot />
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import GameChip from '@/components/GameChip/index.vue';
import WalletAddress from '@/components/WalletAddress/index.vue';
import { loadWebp } from '@/utils';
import type { RpsStakeTokenConfig } from '@/type';

const props = withDefaults(defineProps<{
  account: string | null;
  tokens: RpsStakeTokenConfig[];
  balances: Record<string, string>;
  selectedToken: string;
  amount: string;
  amounts: readonly string[];
  locked: boolean;
  startDisabled: boolean;
  startLoading: boolean;
  startLabel: string;
  variant?: 'rockPaperScissors' | 'nineThirty';
  walletTitle: string;
  /** 代币分组标题，与 walletTitle 一样传中文 i18n key。 */
  tokenTitle?: string;
  showTokenTitle?: boolean;
  showTokenHint?: boolean;
  showStartButton?: boolean;
  amountSummary?: string;
  /** 九点半把合计拆成大号数字 + 小号单位，故单独传代币符号；amountSummary 的合并字符串切不开。 */
  amountUnit?: string;
  /** 九点半筹码盘的组注结果：键为面额，值为枚数；其余外观不使用。 */
  chipCounts?: Record<string, number>;
}>(), {
  variant: 'rockPaperScissors',
  showTokenTitle: true,
  showTokenHint: true,
  showStartButton: true,
  chipCounts: () => ({}),
});

const emit = defineEmits<{
  connect: [];
  start: [];
  'update:selectedToken': [value: string];
  'update:amount': [value: string];
  'update:chipCounts': [value: Record<string, number>];
}>();

const { t } = useI18n();
const showTokenTitle = props.showTokenTitle;
const showTokenHint = props.showTokenHint;
const showCustomAmount = ref(false);
/** 单一面额最多 20 枚：足够组出常见注额，又不会让牌桌上的筹码堆与计数框失控。 */
const MAX_CHIPS_PER_DENOMINATION = 20;
function isSelected(address: string) { return props.selectedToken.toLowerCase() === address.toLowerCase(); }

function chipCount(denomination: string) { return props.chipCounts[denomination] ?? 0; }
/** 组注金额始终由筹码枚数算出，避免计数与下注额出现两份真相。 */
function totalOf(counts: Record<string, number>) {
  return props.amounts.reduce((total, denomination) => total + Number(denomination) * (counts[denomination] ?? 0), 0);
}
const chipTotal = computed(() => totalOf(props.chipCounts));

function commitChips(counts: Record<string, number>) {
  emit('update:chipCounts', counts);
  emit('update:amount', String(totalOf(counts)));
}

function stepChip(denomination: string, delta: number) {
  const counts = { ...props.chipCounts };
  const next = Math.min(Math.max(chipCount(denomination) + delta, 0), MAX_CHIPS_PER_DENOMINATION);
  if (next === 0) delete counts[denomination];
  else counts[denomination] = next;
  showCustomAmount.value = false;
  commitChips(counts);
}

function clearChips() { commitChips({}); }

/** 切到自定义金额即离开组注模式：清空枚数，避免筹码盘显示与实际下注额不一致。 */
function toggleCustomAmount() {
  showCustomAmount.value = !showCustomAmount.value;
  if (showCustomAmount.value && chipTotal.value > 0) emit('update:chipCounts', {});
}

/** 【补充说明】用途：连接两个皮肤的原生输入与父级 v-model。场景：金额编辑；setter 复用相同的两位小数校验。 */
const amountModel = computed({
  get: () => props.amount,
  set: (value: string) => {
    if (chipTotal.value > 0) emit('update:chipCounts', {});
    emit('update:amount', sanitizeAmount(value));
  },
});

/** 【补充说明】用途：保留原表单的非负数字及两位小数限制；两个外观共用，不改变交易参数。 */
function sanitizeAmount(raw: string) {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const decimalAt = cleaned.indexOf('.');
  const whole = decimalAt < 0 ? cleaned : cleaned.slice(0, decimalAt);
  const fraction = decimalAt < 0 ? '' : cleaned.slice(decimalAt + 1).replace(/\./g, '').slice(0, 2);
  return decimalAt < 0 ? whole : `${whole || '0'}.${fraction}`;
}

/** 自定义下注仅接受非负数字，并限制最多两位小数。 */
function onAmountInput(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = sanitizeAmount(input.value);
  if (input.value !== value) input.value = value;
}
</script>
