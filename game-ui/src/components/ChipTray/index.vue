<template>
  <!--
    【补充说明】面额托盘：下注成功会响筹码声，画面上也要有对得上的筹码。
    使用说明：未选的压暗躺平，选中的抬起来并打一圈金光，模仿把筹码从托盘捏出来；
      面额配色由 GameChip 决定（白一、红五、蓝十、橙五十、黑百、紫两百），玩家可以凭颜色读注。
  -->
  <div class="grid -m-1 [&>*]:m-1" :style="{ gridTemplateColumns: `repeat(${amounts.length}, minmax(0, 1fr))` }" role="radiogroup" :aria-label="t('下注金额')">
    <button
      v-for="amount in amounts"
      :key="amount"
      type="button"
      class="chip-button"
      role="radio"
      :class="{ selected: modelValue === String(amount) }"
      :aria-checked="modelValue === String(amount)"
      :aria-label="t('筹码{value}', { value: amount })"
      :disabled="disabled"
      @click="emit('update:modelValue', String(amount))"
    >
      <GameChip :value="amount" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import GameChip from '@/components/GameChip/index.vue';

defineProps<{
  /** 面额清单，对得上 GameChip 的配色表最好看。 */
  amounts: number[];
  /** 目前金额；自定义输入也会写进来，这时没有筹码是选中状态。 */
  modelValue: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [string] }>();
const { t } = useI18n();
</script>

<style scoped>
.chip-button { display: grid; min-width: 0; place-items: center; border: 0; background: transparent; padding: .1rem; transition: transform 160ms ease; }
.chip-button :deep(svg) { width: 100%; max-width: 3.1rem; opacity: .68; transition: opacity 160ms ease, filter 160ms ease; filter: drop-shadow(0 3px 5px rgb(0 0 0 / 35%)); }
.chip-button.selected { transform: translateY(-.3rem); }
.chip-button.selected :deep(svg) { opacity: 1; filter: drop-shadow(0 0 .5rem rgb(253 225 112 / 60%)) drop-shadow(0 4px 6px rgb(0 0 0 / 35%)); }
.chip-button:disabled { cursor: not-allowed; transform: none; }
.chip-button:disabled :deep(svg) { opacity: .34; filter: grayscale(.4); }
/* 停押时仍要看得出选的是哪一枚，否则只剩上方那行金色数字在说话。 */
.chip-button:disabled.selected :deep(svg) { opacity: .62; filter: grayscale(.15); }
.chip-button:focus-visible { border-radius: 50%; outline: 2px solid #fff6db; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .chip-button { transition: none; } }
</style>
