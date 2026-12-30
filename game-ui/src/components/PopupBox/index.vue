<template>
  <!-- 用途：弹窗根层遮罩，阻断背景交互并在点击空白处关闭；内容：居中或贴底的业务面板 -->
  <div
    class="fixed inset-0 flex justify-center"
    :class="ui?.mode === 'bottom' ? 'items-end' : 'items-center p-4'"
    :style="overlayStyle"
    role="presentation"
    @click.self="onOverlayClick"
  >
    <!-- 用途：承载弹窗标题、内容和底部操作，宽度不超过应用 550px 受控列；内容：标题栏、业务插槽与可选 footer -->
    <div
      class="popup-panel relative z-1 box-border flex max-h-full w-full max-w-550px flex-col overflow-hidden rounded-4 text-white"
      :class="[
        ui?.panel?.class,
        { 'popup-panel--transparent': ui?.panel?.class?.includes('bg-transparent'), 'popup-panel--toast': ui?.panel?.class?.includes('rounded-full') },
      ]"
      role="dialog"
      aria-modal="true"
      @click.stop
    >
      <!-- 用途：展示弹窗标题并提供统一关闭入口；内容：标题文案与关闭按钮 -->
      <header v-if="ui?.header?.visible !== false" class="popup-panel__header flex shrink-0 items-center px-5 pb-3 pt-5" :class="ui?.closeButton?.visible === false ? 'justify-center' : 'justify-between'">
        <!-- 用途：显示当前弹窗标题；内容：调用方传入的标题文案 -->
        <h2 class="m-0 text-5 font-800 text-#f5e6bc">{{ ui?.header?.title }}</h2>
        <!-- 用途：关闭当前弹窗；内容：关闭符号按钮 -->
        <button
          v-if="ui?.closeButton?.visible !== false"
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-full border border-solid border-#c69d4f/25 bg-#0c2948/80 p-0 text-5 text-#e0bd72"
          :aria-label="t('关闭')"
          @click="emit('close')"
        >
          ×
        </button>
      </header>
      <!-- 用途：注入业务弹窗内容并在超高时单独滚动；内容：默认插槽 -->
      <div class="min-h-0 flex-1 overflow-y-auto" :class="ui?.content?.class">
        <slot />
      </div>
      <!-- 用途：放置业务底部操作；内容：footer 插槽，未提供时不渲染 -->
      <footer v-if="$slots.footer" class="shrink-0 px-5 pb-5 pt-3">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PopupUiOptions } from '@/pop_components';

const props = defineProps<{ ui?: PopupUiOptions }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

/** 弹窗遮罩样式：普通业务弹窗阻断背景，轻量 toast 由调用方传透明遮罩。 */
const overlayStyle = computed(() => ({
  zIndex: 2147483000,
  background: props.ui?.overlay?.class?.includes('transparent') ? 'transparent' : 'rgba(8, 13, 22, 0.68)',
  pointerEvents: props.ui?.overlay?.class?.includes('pointer-events-none') ? ('none' as const) : ('auto' as const),
}));

/** 仅点击遮罩本身时关闭，内容区交互交给业务组件。 */
function onOverlayClick() {
  if (props.ui?.overlay?.closeOnClick !== false) emit('close');
}
</script>

<style>
/* 【补充说明】popup service 把固定层挂在 .niu-app（z-10）内；子层无法突破 stacking context，须抬高容器。
   保留本地 PopupBox 的原因见 MIGRATION_NOTES.md。 */
.niu-app > .show_popup_box { z-index: 2147483000 !important; }
/* 【补充说明】业务面板 class 可能带 !max-w-none / 超宽计算，必须用 !important 锁在应用 550px 受控宽度内。 */
.popup-panel { box-sizing: border-box !important; max-width: min(550px, 100%) !important; }
.popup-panel:not(.popup-panel--transparent) {
  border: 1px solid rgb(198 157 79 / 42%);
  background: linear-gradient(155deg, #102b4b 0%, #071a31 70%, #061326 100%);
  color: #f8f0de;
  box-shadow: 0 20px 60px rgb(0 0 0 / 42%), inset 0 1px rgb(255 255 255 / 4%);
}
.popup-panel:not(.popup-panel--transparent) > .popup-panel__header {
  border-bottom: 1px solid rgb(198 157 79 / 18%);
}
.popup-panel.popup-panel--toast {
  border-radius: 999px;
  background: linear-gradient(110deg, #102b4b, #071a31);
}
.popup-panel.popup-panel--transparent { border: 0; background: transparent; box-shadow: none; }
</style>
