<template>
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <div class="flex flex-col space-y-2 p-4">
      <button v-for="item in props.wallets" :key="item.uuid" class="niu-button w-full" type="button" @click="closePopup(popupProps, 1, item.uuid)">{{ item.name }}</button>
    </div>
  </PopupBox>
</template>
<script setup lang="ts">
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';
const popupProps = defineProps<{ props: { wallets: { uuid: string; name: string }[] }; ui?: PopupUiOptions; callback?: PopupCallback; closeSelf?: () => void | Promise<void> }>();
</script>
