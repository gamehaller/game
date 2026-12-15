<template>
  <div ref="shareMenuRoot" class="relative">
    <button
      :class="appearance === 'rps' ? 'rps-control rps-w-67 rps-h-63 block' : 'flex h-9 w-9 items-center justify-center rounded-3 border border-solid border-#8da8c7/45 bg-#0c2948/80 p-0 text-#f2d58d shadow-[inset_0_1px_rgba(255,255,255,0.06)]'"
      :style="appearance === 'rps' ? { backgroundImage: `url(${loadWebp('rps_header_share')})` } : undefined"
      type="button"
      :aria-label="t('分享游戏')"
      aria-haspopup="menu"
      :aria-expanded="isMenuOpen"
      aria-controls="game-share-menu"
      @click="isMenuOpen = !isMenuOpen"
      @keydown.esc.stop="isMenuOpen = false"
    >
      <span v-if="appearance !== 'rps'" class="i-mdi:share-variant h-4 w-4" aria-hidden="true" />
    </button>
    <div
      v-if="isMenuOpen"
      id="game-share-menu"
      class="absolute right-0 top-full z-20 mt-2 w-40 rounded-3 border border-solid border-#c69d4f/35 bg-#06162a p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
      role="menu"
      :aria-label="t('分享游戏')"
    >
      <button
        class="flex w-full items-center space-x-2 rounded-2 border-none bg-transparent px-3 py-2.5 text-left text-3.5 text-#f5edda hover:bg-#c69d4f/15"
        type="button"
        role="menuitem"
        v-if="canShareToPartner"
        @click="pick(shareToPartner)"
      >
        <span class="i-mdi:earth h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ shareToPartnerLabel }}</span>
      </button>
      <button
        class="flex w-full items-center space-x-2 rounded-2 border-none bg-transparent px-3 py-2.5 text-left text-3.5 text-#f5edda hover:bg-#c69d4f/15"
        type="button"
        role="menuitem"
        @click="pick(copyGameAddress)"
      >
        <span class="i-mdi:content-copy h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t('复制地址') }}</span>
      </button>
      <button
        class="flex w-full items-center space-x-2 rounded-2 border-none bg-transparent px-3 py-2.5 text-left text-3.5 text-#f5edda hover:bg-#c69d4f/15"
        type="button"
        role="menuitem"
        @click="pick(shareGame)"
      >
        <span class="i-mdi:share-variant h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t('系统分享') }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useGameShare } from '@/composables/useGameShare';
import { loadWebp } from '@/utils';

/** 【补充说明】用途：只替换 RPS 分享按钮皮肤；菜单、复制和系统分享仍走此组件原有流程，其余页面沿用默认外观。 */
withDefaults(defineProps<{ appearance?: 'default' | 'rps' }>(), { appearance: 'default' });

const { t } = useI18n();
const { canShareToPartner, copyGameAddress, shareToPartner, shareToPartnerLabel, shareGame } = useGameShare();
const shareMenuRoot = ref<HTMLElement | null>(null);
const isMenuOpen = ref(false);

/** 选单项点完就收起来，分享行为本身共用 useGameShare。 */
function pick(action: () => void | Promise<void>) {
  isMenuOpen.value = false;
  void action();
}

function closeMenuOnOutsideClick(event: PointerEvent) {
  if (event.target instanceof Node && !shareMenuRoot.value?.contains(event.target)) isMenuOpen.value = false;
}

onMounted(() => document.addEventListener('pointerdown', closeMenuOnOutsideClick));
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeMenuOnOutsideClick));
</script>
