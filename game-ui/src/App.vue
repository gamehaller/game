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
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { useNativeNavigationBar } from '@/composables/useNativeNavigationBar';
import { setGameAudioElement } from '@/utils';
import { setGameChainWatchActive } from '@/web3/wallet';

const route = useRoute();

/** 玩法路由启用切链刷新；大厅首页不监听钱包切链。 */
const isGamePage = computed(() => Boolean(route.meta.gameRouter) || route.path.startsWith('/game/'));
watch(isGamePage, setGameChainWatchActive, { immediate: true });

const { t } = useI18n();
const gameAudioElement = ref<HTMLAudioElement | null>(null);

onMounted(() => {
  setGameAudioElement(gameAudioElement.value);
});

const pageTitle = computed(() => {
  const key = route.meta.i18nTitleKey;
  return t(typeof key === 'string' ? key : '游戏大厅');
});

watch(pageTitle, title => { document.title = title; }, { immediate: true });
useNativeNavigationBar(pageTitle);
</script>
