<template>
  <PopupBox :ui="popupUi" @close="closePopup(popupProps)">
    <!-- 玩法摘要：先给出规则总览，再按规则数组分段展示。 -->
    <div class="space-y-4 px-5 pb-5 pt-3">
      <div v-if="intro" class="rounded-3 border border-solid border-#c69d4f/30 bg-#102b4b px-4 py-3 text-3.5 leading-6 text-#e2ded5">
        {{ t(intro.summary) }}
      </div>
      <!-- 简单版给一般玩家，详细版含链上算法；每次打开都从简单版开始。 -->
      <div v-if="intro" class="flex rounded-full border border-solid border-#c69d4f/35 bg-#0a1f38 p-1" role="tablist">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          role="tab"
          :aria-selected="mode === tab.key"
          class="flex-1 cursor-pointer rounded-full border-none px-3 py-1.5 text-3.5 font-700"
          :class="mode === tab.key ? 'bg-#c69d4f text-#0a1f38' : 'bg-transparent text-#c5d0dc'"
          @click="mode = tab.key"
        >
          {{ t(tab.label) }}
        </button>
      </div>
      <p v-if="isDraw" class="text-3.5 text-#c5d0dc">{{ t('链上每期{duration}秒，开奖前{cutoff}秒停止下注', { duration: popupProps.props?.duration || '—', cutoff: popupProps.props?.cutoff ?? '—' }) }}<br />{{ t('倍率以当前链上面板为准，均含本金') }}</p>
      <!-- 【补充说明】水果机的机率表营运方随时可改，所以这一段一律读链上当前生效的版本。 -->
      <div v-if="fruitOdds && mode === 'detailed'" class="rounded-3 border border-solid border-#c69d4f/30 bg-#0a1f38 px-4 py-3 text-3 leading-6 text-#c5d0dc">
        <h3 class="m-0 text-3.5 font-800 text-#f5e6bc">{{ t('本局机率') }} · {{ t('第{version}版', { version: fruitOdds.id }) }}</h3>
        <p class="m-0 mt-1">{{ t('进入LUCK的机率') }} {{ fruitOdds.luck.toFixed(2) }}%</p>
        <p class="m-0 mt-1">{{ t('八种押注的长期返还率') }} {{ fruitOdds.rtp.map(value => `${value.toFixed(2)}%`).join(' · ') }}</p>
        <p class="m-0 mt-1">{{ fruitOdds.modes.map(item => `${t(programLabel(item.mode))} ${item.percent.toFixed(3)}%`).join(' · ') }}</p>
      </div>
      <!-- 规则列表：每一项由标题和说明组成；详细版的算式原样显示，手机上自动换行，不用横向捲动。 -->
      <div v-for="(item, index) in rules" :key="`${mode}-${item.title}-${index}`">
        <h3 class="m-0 text-4 font-800 text-#f5e6bc">{{ t(item.title) }}</h3>
        <p class="m-0 mt-1 text-3.5 leading-6 text-#c5d0dc">{{ t(item.description, item.values ?? {}) }}</p>
        <pre v-if="item.formula" class="m-0 mt-2 box-border w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2 border border-solid border-#c69d4f/20 bg-#06152a px-3 py-2 text-2.75 leading-5 text-#e9d9a8"><code>{{ item.formula }}</code></pre>
      </div>
    </div>
  </PopupBox>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import PopupBox from '@/components/PopupBox/index.vue';
import { closePopup } from '@/pop_components/usePopupClose';
import type { PopupCallback, PopupUiOptions } from '@/pop_components';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';
import { GAME_INTRODUCTIONS } from '@/utils/gameIntroductions';
import type { ArcadeBonusMode } from '@/type';
import type { FruitOdds } from '@/type/fruitMachine';

const popupProps = defineProps<{
  props: Record<string, unknown>;
  ui?: PopupUiOptions;
  callback?: PopupCallback;
  closeSelf?: () => void | Promise<void>;
}>();

const { t } = useI18n();
/** 玩法说明弹窗沿用首页的深蓝与金色边框，同时保留调用方的标题和弹窗配置。 */
const popupUi = computed<PopupUiOptions>(() => ({
  ...popupProps.ui,
  panel: {
    ...popupProps.ui?.panel,
    class: [
      popupProps.ui?.panel?.class,
      'border border-solid border-#c69d4f/45 bg-[linear-gradient(155deg,#102b4b_0%,#071a31_70%,#061326_100%)] text-#f8f0de [&>header>h2]:text-#f5e6bc',
    ].filter(Boolean).join(' '),
  },
}));
const gameKey = String(popupProps.props?.gameKey ?? '');
const intro = GAME_INTRODUCTIONS[gameKey] ?? null;
/** 按期开奖的游戏才有「每期几秒」；首页打开时没有 duration，显示「—」。 */
const isDraw = ['winGoDemo', 'k3Demo', 'headsOrTails', 'paiGow'].includes(gameKey);
const tabs = [{ key: 'simple', label: '简单版' }, { key: 'detailed', label: '详细版' }] as const;
const mode = ref<'simple' | 'detailed'>('simple');
const rules = computed(() => (intro ? intro[mode.value] : []));
/** 水果机当前生效的机率表；页面还没读到时不显示这一段，不要退回写死的数字。 */
const fruitOdds = computed(() => (popupProps.props?.odds as FruitOdds | null | undefined) ?? null);
function programLabel(mode: ArcadeBonusMode) { return ARCADE_PROGRAMS[mode].label; }
</script>
