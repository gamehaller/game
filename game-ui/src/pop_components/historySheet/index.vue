<template>
  <!--
    【补充说明】各游戏共用的记录抽屉（由页首的记录键打开）：牌桌占满画面后，页尾已没有位置放一整块记录面板。
    使用说明：开启方传 `component`（该游戏的记录元件，需支援 bare 外观：不带外框与标题）与 `props` getter；
      弹窗是另一个 app 实例，读 getter 才会在新一局结算后跟着刷新。
  -->
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <div class="px-4 pb-5 pt-3">
      <component :is="content" v-if="content" v-bind="contentProps" bare />
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';

const popupProps = defineProps<{
  props?: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();
const content = popupProps.props?.component as Component | undefined;
const contentProps = computed(() => (popupProps.props?.props as (() => Record<string, unknown>) | undefined)?.() ?? {});
</script>
