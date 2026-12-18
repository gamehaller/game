<template>
  <!--
    【补充说明】顶栏右侧只留一颗「更多」：分享、静音、玩法、钱包四颗图示挤在标题旁边太吵。
    使用说明：静音点了不关选单（要当场看到状态翻过来），其余动作点完即关；
      分享三项沿用 useGameShare，和剪刀石头布那颗专用分享按钮是同一套行为。
  -->
  <div ref="root" class="relative">
    <button
      :class="appearance === 'rps' ? 'rps-more-button rps-w-65 rps-h-63 flex items-center justify-center' : triggerClass"
      type="button"
      :aria-label="t('更多')"
      aria-haspopup="menu"
      :aria-expanded="open"
      aria-controls="game-header-menu"
      @click="open = !open"
      @keydown.esc.stop="open = false"
    >
      <span class="i-mdi:dots-horizontal" :class="appearance === 'rps' ? 'rps-w-30 rps-h-30' : 'h-5 w-5'" aria-hidden="true" />
    </button>
    <div
      v-if="open"
      id="game-header-menu"
      class="absolute right-0 top-full z-20 mt-2 w-46 border border-#c69d4f/35 border-solid rounded-3 bg-#06162a p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
      role="menu"
      :aria-label="t('更多')"
    >
      <button v-if="rules" class="menu-item" type="button" role="menuitem" @click="pick('rules')">
        <span class="i-mdi:book-open-page-variant-outline h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t('玩法介绍') }}</span>
      </button>
      <button v-if="settings" class="menu-item" type="button" role="menuitem" @click="pick('settings')">
        <span class="i-mdi:cog-outline h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t(settingsLabel) }}</span>
      </button>
      <!-- 静音留在选单里切换，关掉选单反而看不到切成什么状态。 -->
      <button v-if="sound" class="menu-item" type="button" role="menuitemcheckbox" :aria-checked="muted" @click="emit('toggle-mute')">
        <span class="h-4 w-4 shrink-0" :class="muted ? 'i-mdi:volume-off' : 'i-mdi:volume-high'" aria-hidden="true" />
        <span>{{ t(muted ? '取消静音' : '静音') }}</span>
      </button>

      <div class="my-1.5 h-px bg-#c69d4f/20" role="separator" />

      <button v-if="canShareToPartner" class="menu-item" type="button" role="menuitem" @click="pick('partner')">
        <span class="i-mdi:earth h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ shareToPartnerLabel }}</span>
      </button>
      <button class="menu-item" type="button" role="menuitem" @click="pick('copy')">
        <span class="i-mdi:content-copy h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t('复制地址') }}</span>
      </button>
      <button class="menu-item" type="button" role="menuitem" @click="pick('system')">
        <span class="i-mdi:share-variant h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{{ t('系统分享') }}</span>
      </button>

      <!-- 各页自己的额外选项（大厅的语言切换走这里），close 让插槽内容点完能收起选单。 -->
      <template v-if="$slots.items">
        <div class="my-1.5 h-px bg-#c69d4f/20" role="separator" />
        <slot name="items" :close="() => (open = false)" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useGameShare } from '@/composables/useGameShare';

withDefaults(defineProps<{
  /** 目前是否静音，显示在选单项上。 */
  muted?: boolean;
  /** 这一页有没有音效开关。 */
  sound?: boolean;
  /** 这一页有没有「玩法介绍」。 */
  rules?: boolean;
  /** 这一页有没有设置弹窗。 */
  settings?: boolean;
  /** 设置项的文案，游戏页是「游戏钱包」，大厅是「设置」。 */
  settingsLabel?: string;
  /** 触发钮的样式，让各页沿用自己顶栏既有的按钮皮肤。 */
  triggerClass?: string;
  /** rps：换成原稿的图片按钮，其余页用图示钮。 */
  appearance?: 'default' | 'rps';
}>(), {
  muted: false,
  sound: true,
  rules: true,
  settings: false,
  settingsLabel: '游戏钱包',
  triggerClass: 'niu-game-icon-button border-#c69d4f/65 text-#efc867',
  appearance: 'default',
});
const emit = defineEmits<{ 'toggle-mute': []; rules: []; settings: [] }>();

const { t } = useI18n();
const { canShareToPartner, copyGameAddress, shareToPartner, shareToPartnerLabel, shareGame } = useGameShare();
const root = ref<HTMLElement | null>(null);
const open = ref(false);

function pick(action: 'rules' | 'settings' | 'partner' | 'copy' | 'system') {
  open.value = false;
  if (action === 'rules') emit('rules');
  else if (action === 'settings') emit('settings');
  else if (action === 'partner') shareToPartner();
  else if (action === 'copy') copyGameAddress();
  else void shareGame();
}

function closeOnOutsideClick(event: PointerEvent) {
  if (event.target instanceof Node && !root.value?.contains(event.target)) open.value = false;
}
onMounted(() => document.addEventListener('pointerdown', closeOnOutsideClick));
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeOnOutsideClick));
</script>

<style scoped>
/*
  【补充说明】剪刀石头布顶栏按钮都是图稿；原稿没有「更多」这颗，分享图示拿来当更多会看错意思，
  所以照着同一组金框描边用 CSS 画一颗，尺寸与相邻的返回钮同一套 cqw 比例。
*/
.rps-more-button { border: 1px solid rgb(216 173 97 / 85%); border-radius: calc(.9 * var(--cq)); background: linear-gradient(180deg, #0c2637, #05121d); padding: 0; color: #f9dda0; box-shadow: inset 0 1px 0 rgb(255 255 255 / 10%), inset 0 0 0 1px rgb(0 0 0 / 35%), 0 2px 6px rgb(0 0 0 / 45%); }
.rps-more-button:focus-visible { outline: 2px solid #ffe0a0; outline-offset: 2px; }
.menu-item { display: flex; width: 100%; align-items: center; gap: .5rem; border: 0; border-radius: .5rem; background: transparent; padding: .55rem .75rem; color: #f5edda; font-size: .85rem; text-align: left; }
.menu-item:hover { background: rgb(198 157 79 / 15%); }
.menu-item:focus-visible { outline: 2px solid #fff6db; outline-offset: -2px; }
</style>
