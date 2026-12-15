<template>
  <!-- 应用壳层：所有路由在桌面端统一居中，并限制为 550px 内容宽度。 -->
  <div class="niu-app flex-slot mx-auto w-full max-w-550px bg-#101722 text-white">
    <!-- 全局持久音频节点：Safari 用户手势解锁后由各牌局阶段切换音源。 -->
    <audio ref="gameAudioElement" class="hidden" preload="auto" aria-hidden="true" />
    <!-- 主内容区：只负责承载当前路由，不混入具体业务布局。 -->
    <main class="flex-slot overflow-hidden">
      <RouterView />
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { setGameAudioElement } from '@/utils';

const route = useRoute();
const { t, locale } = useI18n();
const gameAudioElement = ref<HTMLAudioElement | null>(null);

onMounted(() => {
  setGameAudioElement(gameAudioElement.value);
});

/** 路由标题同步：统一使用 i18n key，支持深链直接打开。切换语言时同步更新浏览器标题。 */
watch(
  [() => route.meta?.i18nTitleKey, locale],
  ([key]) => {
    document.title = t(typeof key === 'string' ? key : '斗牛');
  },
  { immediate: true },
);
</script>
