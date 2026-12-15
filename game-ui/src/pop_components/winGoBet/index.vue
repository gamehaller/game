<template>
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <div class="win-go-popup px-5 pb-5 pt-3">
      <p class="m-0 text-3.5 text-#c5d0dc">{{ t('每次选择一项') }}</p>
      <div class="mt-3 grid -m-1 [&>*]:m-1" :class="popupProps.props?.category === 'number' ? 'grid-cols-5' : popupProps.props?.category === 'size' || popupProps.props?.category === 'k3-sum' ? 'grid-cols-4' : 'grid-cols-3'">
        <button v-for="option in popupProps.props?.options" :key="option.value" type="button" class="popup-option" :aria-pressed="selectedValue === option.value" :class="[{ selected: selectedValue === option.value }, popupProps.props?.category === 'color' ? 'popup-color' : popupProps.props?.category === 'size' ? 'popup-size' : '', option.image ? 'popup-number' : `popup-${option.value}`]" @click="selectedValue = option.value">
          <img v-if="option.image" :src="option.image" :alt="gameLabel(option.label)" />
          <span v-if="!option.image">{{ gameLabel(option.label) }}</span>
          <small>{{ option.odds }}x</small>
        </button>
      </div>
      <div class="mt-4 flex items-center justify-between">
          <span class="text-3.5 text-#c5d0dc">{{ t('下注金额') }}</span>
        <strong class="text-4 text-#f7c95d">{{ selectedAmount || '—' }} {{ props.unit || t('积分') }}</strong>
      </div>
      <ChipTray v-model="selectedAmount" class="mt-2" :amounts="betAmounts" />
      <input v-model="selectedAmount" class="mt-3 w-full box-border rounded-3 border border-white/20 bg-#07182b px-3 py-2 text-white" type="text" inputmode="decimal" :aria-label="t('自定义金额')" :placeholder="t('自定义金额')" />
      <p v-if="cap !== null" class="mb-0 text-3 text-#9eafc2">{{ t('单注上限') }} {{ cap }} {{ props.unit }} <button class="border-none bg-transparent text-#f7c95d underline" type="button" @click="selectedAmount = cap!">{{ t('上限') }}</button></p>
      <button class="niu-button mt-4 w-full disabled:cursor-not-allowed disabled:opacity-45" type="button" :disabled="!selectedValue || !validAmount" @click="confirm">{{ t('加入注单') }}</button>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useGameLabel } from '@/composables/useGameLabel';
import ChipTray from '@/components/ChipTray/index.vue';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

type PopupOption = { value: string; label: string | number; odds: number; image?: string };
const popupProps = defineProps<{
  props: { category: 'color' | 'number' | 'size' | 'k3-sum' | 'k3-combo'; options: PopupOption[]; currentValue?: string; unit?: string; decimals?: number; quote?: (value: string) => Promise<string> };
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();
const { t, gameLabel } = useGameLabel();
const betAmounts = [1, 5, 10, 50, 100];
const selectedValue = ref<string | null>(popupProps.props?.currentValue ?? null);
const selectedAmount = ref('10');
const validAmount = computed(() => /^\d+(\.\d+)?$/.test(selectedAmount.value)
  && (selectedAmount.value.split('.')[1]?.length ?? 0) <= (popupProps.props.decimals ?? 18) && Number(selectedAmount.value) > 0);
const cap = ref<string | null>(null);
watch(selectedValue, async value => {
  cap.value = null;
  if (value && popupProps.props.quote) {
    try { const result = await popupProps.props.quote(value); if (selectedValue.value === value) cap.value = result; } catch { /* submission rechecks the cap */ }
  }
}, { immediate: true });

function confirm() {
  if (!selectedValue.value || !validAmount.value) return;
  void closePopup(popupProps, 1, { value: selectedValue.value, amount: selectedAmount.value });
}
</script>

<style scoped>
.win-go-popup { background: linear-gradient(180deg, rgb(198 157 79 / 5%), transparent); }
.popup-option { position: relative; min-height: 3.25rem; border: 1px solid rgb(141 168 199 / 30%); border-radius: .75rem; background: #0c2948; color: #f8f0de; font-weight: 800; transition: transform 160ms ease, box-shadow 160ms ease, filter 160ms ease, opacity 160ms ease, border-color 160ms ease; }
.popup-option.popup-color, .popup-option.popup-size { border-radius: 999px; }
.popup-option span, .popup-option small { display: block; }
.popup-option small { margin-top: .2rem; color: rgb(255 255 255 / 72%); font-size: .8rem; font-weight: 700; }
.popup-option.selected { border-color: #f2d58d; color: #fff8e8; box-shadow: inset 0 0 0 1px rgb(242 213 141 / 25%), 0 0 0 2px rgb(198 157 79 / 15%), 0 6px 14px rgb(0 0 0 / 24%); }
.popup-red { --option-glow: 255 103 119; background: linear-gradient(145deg, #f27681, #d44a60); color: #fff; }
.popup-green { --option-glow: 77 224 161; background: linear-gradient(145deg, #45c68f, #239a70); color: #fff; }
.popup-violet { --option-glow: 189 139 255; background: linear-gradient(145deg, #b67ce9, #9050c8); color: #fff; }
.popup-big { --option-glow: 255 210 112; background: linear-gradient(145deg, #ffde78, #efb348); color: #713831; }
.popup-small { --option-glow: 139 186 255; background: linear-gradient(145deg, #8bbaff, #5795e8); color: #fff; }
.popup-odd { --option-glow: 255 143 154; background: linear-gradient(145deg, #ef8f8f, #d85d78); color: #fff; }
.popup-even { --option-glow: 109 224 177; background: linear-gradient(145deg, #79d5b4, #32b382); color: #fff; }
.popup-option.popup-color, .popup-option.popup-size { opacity: .7; border-color: rgb(var(--option-glow) / 70%); box-shadow: inset 0 1px 0 rgb(255 255 255 / 20%); text-shadow: 0 1px 2px rgb(0 0 0 / 20%); }
.popup-option.popup-color:hover, .popup-option.popup-size:hover { opacity: .88; }
.popup-option.popup-color.selected, .popup-option.popup-size.selected { opacity: 1; border-color: #fff6db; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 32%), 0 0 0 2px rgb(var(--option-glow) / 32%), 0 0 18px rgb(var(--option-glow) / 32%); transform: translateY(-1px); }
.popup-option.popup-big { color: #713831; text-shadow: none; }
.popup-big small { color: rgb(113 56 49 / 85%); }
.popup-option:focus-visible { outline: 2px solid #fff6db; outline-offset: 4px; }
.popup-option.popup-number { border-color: transparent; background: transparent; }
.popup-number { display: grid; min-height: 4.4rem; place-items: center; padding: .25rem; }
.popup-option.popup-number.selected { border-color: #ffe08a; background: #111a26; }
.popup-number img { width: 2.7rem; height: 2.7rem; object-fit: contain; }
</style>
