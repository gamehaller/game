<template>
  <!--
    【补充说明】各游戏共用的下注底栏（九点半定稿的样式）：上行四枚筹码与合计，下行「下注设置」（调整图示 + 文字）与主操作，两边各占一半。
    使用说明：
      mode="stack"：点一下叠一枚，角标是枚数，合计就是下注额（九点半、二十一点、斗牛、牌九、猜正反、炸金花）。
      mode="select"：点一下选中这枚当「每次加注的面额」，再去盘面点选项才真正下注（水果机、幸运数字、骰宝）。
      合计右下角：可清空时显示「清空」，否则显示 caption（保证金、余额等补充说明）。
      对局进行中传 locked：筹码与设置一律停用，设置的图示换成锁头，宽度不变（底栏始终一半一半，开局时不跳动）；主操作由默认插槽放，按钮套 bet-bar-primary 即可同高同圆角。
      notice 是有事才出现的一行提示（例如无法开局的原因），放在筹码上方，不会推动盘面。
      top 插槽：对局中换掉整个筹码行（例如炸金花的跟注 / 加注 / 弃牌）。
      hideMore：不显示设置钮（幸运数字的代币、金额与上下限都在下注单里）。
      tokens + token：传了且可选的有两枚以上，合计旁的单位变成代币选单（往上弹，附余额），选了 emit('token', 地址)；tokenLocked 时停用（与 locked 分开传）。
  -->
  <GameCommitBar soft>
    <p v-if="notice" class="m-0 mb-2 text-3 leading-5 text-#ffaca3" role="alert">{{ notice }}</p>
    <!-- top 插槽：对局中要换掉筹码行的游戏（炸金花的跟注 / 加注 / 弃牌）；高度与筹码行一致，切换时底栏不跳。 -->
    <div v-if="$slots.top" class="h-[clamp(2.25rem,10.5vw,2.5rem)] flex items-stretch space-x-2">
      <slot name="top" />
    </div>
    <div v-else class="flex items-center">
      <div class="flex space-x-2.5" role="group" :aria-label="t('下注金额')">
        <button
          v-for="chip in chips"
          :key="chip"
          class="relative h-[clamp(2.25rem,10.5vw,2.5rem)] w-[clamp(2.25rem,10.5vw,2.5rem)] shrink-0 rounded-full border-none bg-transparent p-0 transition-transform active:scale-92 disabled:cursor-not-allowed"
          :class="{ '-translate-y-1': mode === 'select' && selected === chip }"
          type="button"
          :disabled="locked || chipDisabled?.(chip)"
          :aria-label="t(mode === 'stack' ? '增加{value}筹码' : '筹码{value}', { value: chip })"
          :aria-pressed="mode === 'select' ? selected === chip : undefined"
          @click="emit('chip', chip)"
        >
          <GameChip class="h-full w-full transition-opacity" :class="chipClass(chip)" :value="Number(chip)" />
          <span
            v-if="mode === 'stack' && counts?.[chip]"
            class="absolute box-border min-w-4.5 rounded-full border-1.5 border-solid border-#061626 bg-#f2d58d px-1 text-2.5 font-900 leading-4 tabular-nums text-#2a1c05 -right-1.5 -top-1.5"
          >{{ counts[chip] }}</span>
        </button>
      </div>
      <div ref="sumRoot" class="relative ml-auto min-w-0 pl-2 text-right">
        <!-- 代币选单：从合计往上弹，列出每枚代币与余额；盖在盘面上，不推动版面。未开放的照样列出但停用。 -->
        <ul
          v-if="tokenMenu"
          class="absolute bottom-[calc(100%+.5rem)] right-0 z-10 m-0 box-border w-52 list-none border border-#c69d4f/45 rounded-3 border-solid bg-#0a2034 p-1 text-left shadow-[0_12px_28px_rgba(0,0,0,.55)]"
          role="listbox"
          :aria-label="t('押注代币')"
        >
          <li v-for="option in tokens" :key="option.address">
            <button
              class="min-h-10 w-full flex items-center justify-between gap-2 border-none rounded-2 px-2.5 text-left disabled:cursor-not-allowed disabled:opacity-40"
              :class="isCurrent(option.address) ? 'bg-#c69d4f/15' : 'bg-transparent'"
              type="button"
              role="option"
              :aria-selected="isCurrent(option.address)"
              :disabled="option.disabled"
              @click="pickToken(option.address)"
            >
              <span class="shrink-0 text-3.25 font-800" :class="isCurrent(option.address) ? 'text-#f2d58d' : 'text-#f5edda'">{{ option.label }}</span>
              <span class="min-w-0 flex items-center text-2.75 text-#9eafc2">
                <span class="truncate">{{ option.disabled ? t('未开放') : option.balance }}</span>
                <span v-if="isCurrent(option.address)" class="i-mdi:check ml-1 h-3.5 w-3.5 shrink-0 text-#f2d58d" aria-hidden="true" />
              </span>
            </button>
          </li>
        </ul>
        <div v-if="label" class="truncate text-2.75 leading-4 text-#8ea3b8">{{ label }}</div>
        <div class="flex items-baseline justify-end whitespace-nowrap">
          <strong class="truncate text-4.5 font-900 leading-5 tabular-nums text-#f2d58d">{{ amount || '0' }}</strong>
          <button
            v-if="switchable"
            class="ml-1 flex items-center self-baseline border-0 border-b border-dashed border-#f2d58d/40 bg-transparent p-0 text-3 font-800 leading-4 text-#f2d58d disabled:cursor-not-allowed disabled:border-transparent disabled:text-#f2d58d/65"
            type="button"
            :disabled="tokenLocked"
            :aria-label="t('押注代币')"
            aria-haspopup="listbox"
            :aria-expanded="tokenMenu"
            @click="tokenMenu = !tokenMenu"
          >
            {{ unit }}
            <span v-if="!tokenLocked" class="i-mdi:menu-up h-4 w-4 text-#c69d4f transition-transform -mr-1" :class="{ 'rotate-180': tokenMenu }" aria-hidden="true" />
          </button>
          <span v-else class="ml-1 text-3 font-700 text-#f2d58d/65">{{ unit }}</span>
        </div>
        <button
          v-if="canClear && !locked"
          class="border-none bg-transparent p-0 text-2.75 text-#8ea3b8 underline underline-offset-2"
          type="button"
          @click="emit('clear')"
        >{{ t('清空') }}</button>
        <span v-else-if="caption" class="block truncate text-2.75 text-#8ea3b8">{{ caption }}</span>
      </div>
    </div>
    <div class="mt-2.5 h-11 flex items-stretch space-x-3">
      <button
        v-if="!hideMore"
        class="nt-rail-button box-border basis-[calc(50%-0.375rem)] rounded-3 px-3 text-3.5 font-800 text-#f2d58d disabled:cursor-not-allowed disabled:opacity-45"
        type="button"
        :disabled="locked && !moreWhenLocked"
        aria-haspopup="dialog"
        @click="emit('more')"
      >
        <span class="mr-1.5 h-4.5 w-4.5 shrink-0" :class="locked ? 'i-mdi:lock-outline' : 'i-mdi:tune-variant'" aria-hidden="true" />
        {{ t('下注设置') }}
      </button>
      <div class="min-w-0 flex flex-1 space-x-3">
        <slot />
      </div>
    </div>
  </GameCommitBar>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import GameChip from '@/components/GameChip/index.vue';
import GameCommitBar from '@/components/GameCommitBar/index.vue';

const props = withDefaults(defineProps<{
  /** 四枚面额，字符串比较，与各页的金额 ref 同型。 */
  chips: readonly string[];
  mode?: 'stack' | 'select';
  /** stack：面额 -> 枚数。 */
  counts?: Record<string, number>;
  /** select：目前选中的面额。 */
  selected?: string;
  /** 右侧大字：下注额或本局合计。 */
  amount: string;
  unit: string;
  /** 大字上方的小标题（例如「本局合计」）；stack 模式下大字就是下注额，不必加。 */
  label?: string;
  /** 不能清空时，大字下方的补充说明。 */
  caption?: string;
  canClear?: boolean;
  locked?: boolean;
  /** 有些游戏锁住时仍要能打开抽屉（例如查看游戏余额）；默认锁住即停用。 */
  moreWhenLocked?: boolean;
  /** 单枚筹码另外停用的条件（例如叠满上限）。 */
  chipDisabled?: (chip: string) => boolean;
  notice?: string;
  /** 不放设置钮（设置已搬进别处，例如幸运数字的下注单）；主操作占满整行。 */
  hideMore?: boolean;
  /** 可押的代币；未开放的（disabled）会被跳过。 */
  tokens?: ReadonlyArray<{ address: string; label: string; balance?: string; disabled?: boolean }>;
  /** 目前选用的代币地址。 */
  token?: string;
  /**
   * 何时不许换代币。与 locked 分开：开奖类游戏「现在不能下注」（封盘、结算中、该代币未开放）时 locked 为真，
   * 但玩家仍要能换代币；那些页面只在交易进行中锁住。
   */
  tokenLocked?: boolean;
}>(), { mode: 'stack' });
const emit = defineEmits<{ chip: [string]; clear: []; more: []; token: [string] }>();
const { t } = useI18n();

const usableTokens = computed(() => (props.tokens ?? []).filter(token => !token.disabled));
/** 有两枚以上就给选单；未开放的照样列出（停用并标「未开放」），玩家才知道不是漏掉，也能从未开放的那枚换走。 */
const switchable = computed(() => props.token !== undefined && (props.tokens?.length ?? 0) > 1 && usableTokens.value.length > 0);
function isCurrent(address: string) { return address.toLowerCase() === (props.token ?? '').toLowerCase(); }

/** 代币选单：选好、点外面、按 Esc 或底栏锁住时都收起；只在展开时挂监听。 */
const tokenMenu = ref(false);
const sumRoot = ref<HTMLElement | null>(null);
function pickToken(address: string) {
  tokenMenu.value = false;
  if (!isCurrent(address)) emit('token', address);
}
function onOutside(event: PointerEvent) {
  if (sumRoot.value && !sumRoot.value.contains(event.target as Node)) tokenMenu.value = false;
}
function onKey(event: KeyboardEvent) { if (event.key === 'Escape') tokenMenu.value = false; }
function unlisten() {
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('keydown', onKey);
}
watch(tokenMenu, open => {
  if (!open) { unlisten(); return; }
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey);
});
watch(() => props.tokenLocked || !switchable.value, closed => { if (closed) tokenMenu.value = false; });
onBeforeUnmount(unlisten);

/** 用上的筹码发金光，没用的压暗；锁住时再暗一阶，一眼看得出现在不能改。 */
function chipClass(chip: string) {
  const active = props.mode === 'stack' ? Boolean(props.counts?.[chip]) : props.selected === chip;
  if (active) return 'drop-shadow-[0_0_8px_rgba(242,213,141,.4)]';
  return props.locked ? 'opacity-30' : 'opacity-55';
}
</script>
