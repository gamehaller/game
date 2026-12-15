<template>
  <PopupBox :ui="popupProps.ui" @close="closePopup(popupProps)">
    <!-- 声音设置列表：分别控制背景音乐与游戏音效。 -->
    <div class="space-y-3 px-5 pb-5 pt-3">
      <div>
        <p class="m-0 mb-2 text-3.5 font-800 text-#f5e6bc">{{ t('音乐音效模式') }}</p>
        <div class="grid grid-cols-2 -m-1 [&>*]:m-1">
          <button
            v-for="mode in soundModes"
            :key="mode.value"
            class="rounded-3 border border-solid px-3 py-3 text-left transition-colors"
            :class="soundStore.mode === mode.value ? 'border-#e0bd72 bg-#49391d/75' : 'border-#8da8c7/25 bg-#07182b/85'"
            type="button"
            :aria-pressed="soundStore.mode === mode.value"
            @click="selectMode(mode.value)"
          >
            <strong class="block text-3.5 font-800" :class="soundStore.mode === mode.value ? 'text-#f2d58d' : 'text-#f8f0de'">{{ t(mode.label) }}</strong>
            <small class="mt-1 block text-2.5 leading-4 text-#b9c8d8">{{ t(mode.description) }}</small>
          </button>
        </div>
      </div>
      <!-- 背景音乐开关：只修改 backgroundMusic 状态。 -->
      <button class="flex w-full items-center justify-between rounded-3 border border-solid border-#8da8c7/25 bg-#07182b/85 px-4 py-3 text-left disabled:cursor-not-allowed disabled:opacity-45" type="button" :disabled="soundStore.mode === 'default2'" @click="toggle('backgroundMusic')">
        <span>
          <strong class="block text-4 font-800 text-#f5e6bc">{{ t('背景音乐') }}</strong>
          <small class="mt-1 block text-3 text-#b9c8d8">{{ t('牌桌氛围与循环配乐') }}</small>
        </span>
        <span class="relative h-6 w-11 rounded-full" :class="soundStore.backgroundMusic ? 'bg-#f7c95d' : 'bg-#34475c'">
          <span class="absolute top-1 h-4 w-4 rounded-full bg-white transition-transform" :class="soundStore.backgroundMusic ? 'left-6' : 'left-1'" />
        </span>
      </button>
      <!-- 游戏音效开关：只修改 effects 状态。 -->
      <button class="flex w-full items-center justify-between rounded-3 border border-solid border-#8da8c7/25 bg-#07182b/85 px-4 py-3 text-left" type="button" @click="toggle('effects')">
        <span>
          <strong class="block text-4 font-800 text-#f5e6bc">{{ t('游戏音效') }}</strong>
          <small class="mt-1 block text-3 text-#b9c8d8">{{ t('倒计时、发牌与结算音效') }}</small>
        </span>
        <span class="relative h-6 w-11 rounded-full" :class="soundStore.effects ? 'bg-#f7c95d' : 'bg-#34475c'">
          <span class="absolute top-1 h-4 w-4 rounded-full bg-white transition-transform" :class="soundStore.effects ? 'left-6' : 'left-1'" />
        </span>
      </button>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupUiOptions } from '@/pop_components';
import { useSoundStore } from '@/store';

const popupProps = defineProps<{
  props: Record<string, never>;
  ui?: PopupUiOptions;
  closeSelf?: () => void | Promise<void>;
  callback?: (code: number, data?: unknown) => void;
}>();
const { t } = useI18n();
const soundStore = useSoundStore();

const soundModes = [
  { value: 'default1', label: '默认模式一', description: '清雅牌桌氛围与基础音效' },
  { value: 'default2', label: '默认模式二', description: '战将登场、豪言与战鼓音效' },
] as const;

function selectMode(mode: (typeof soundModes)[number]['value']) {
  soundStore.set_item('mode', mode);
}

function toggle(key: 'backgroundMusic' | 'effects') {
  soundStore.set_item(key, !soundStore[key]);
}
</script>
