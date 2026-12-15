<template>
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <!-- 轻提示内容：由调用方传入文案，自动关闭由 onMounted 触发。 -->
    <div class="px-5 py-3 text-center text-3.5 font-600 text-#f5e6bc">{{ popupProps.props?.message }}</div>
  </PopupBox>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

const popupProps = defineProps<{
  props: { message?: string };
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

/** 轻提示自动关闭，避免用户需要额外点击确认。 */
onMounted(() => {
  window.setTimeout(() => void closePopup(popupProps), 1600);
});
</script>
