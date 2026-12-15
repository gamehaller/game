<template>
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <!-- 倍率说明：解释当前输入范围与下注规则。 -->
    <div class="space-y-5 px-5 pb-5 pt-3">
      <p class="m-0 text-3.5 leading-6 text-#c5d0dc">{{ t('选择本轮下注倍率，支持1、2、5、10。') }}</p>
      <!-- 预设倍率：提供常用值，点击后立即选中并关闭弹窗。 -->
      <div class="grid grid-cols-4 -m-1.5 [&>*]:m-1.5">
        <button v-for="option in presetOptions" :key="option" class="rounded-3 border border-solid px-3 py-3 text-5 font-900 transition-colors" :class="selectedValue === option ? 'border-#f2d58d bg-[linear-gradient(110deg,#f4dfaa,#cfa45c)] text-#1b2635 shadow-[0_4px_14px_rgba(198,157,79,0.2)]' : 'border-#8da8c7/30 bg-#0c2948 text-#f8f0de'" type="button" @click="choose(option)">
          {{ option }}
        </button>
      </div>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

const popupProps = defineProps<{
  props: { currentValue?: number };
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

const { t } = useI18n();
const presetOptions = [1, 2, 5, 10] as const;
const initialValue = popupProps.props?.currentValue ?? 1;
const isPresetValue = presetOptions.includes(initialValue as (typeof presetOptions)[number]);
const selectedValue = ref<number | null>(isPresetValue ? initialValue : 1);

/** 选定倍率后立即关闭弹窗，把下注值交回牌桌页。 */
function choose(value: number | null) {
  if (!value) return;
  selectedValue.value = value;
  void closePopup(popupProps, 1, { multiplier: value });
}
</script>
