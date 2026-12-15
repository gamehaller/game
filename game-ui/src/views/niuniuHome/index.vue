<template>
  <section class="niu-game-screen">
    <!-- 斗牛入口头部：展示游戏名称与玩法介绍入口。 -->
    <header class="niu-game-header">
      <button class="niu-game-back flex items-center space-x-1" type="button" :aria-label="t('返回游戏大厅')" @click="router.push({ name: 'home' })">
        <span class="i-mdi:arrow-left h-4 w-4" aria-hidden="true" />
        <span>{{ t('返回') }}</span>
      </button>
      <h1 class="m-0 text-center text-5.5 font-900">{{ t('斗牛') }}</h1>
      <div class="flex items-center justify-end">
        <GameHeaderMenu :sound="false" @rules="openRules" />
      </div>
    </header>

    <!-- 首页内容滚动区：链上说明、开局入口与玩法模式都在此区域滚动。 -->
    <div class="page-scroll px-5 pb-8 pt-2">
      <!-- 链上对局说明：押注与派彩都在链上，玩家付的是 5 倍保证金，不是体验积分。 -->
      <section class="niu-card shrink-0 px-4 py-3">
      <div class="flex items-center space-x-3">
        <div class="h-12 w-12 shrink-0 flex items-center justify-center rounded-full bg-#f7c95d text-#101722 shadow-[0_6px_18px_rgba(247,201,93,0.18)]">
          <div class="i-noto:money-bag h-7 w-7" aria-hidden="true" />
        </div>
        <div class="min-w-0 flex-1">
          <p class="m-0 truncate text-4 font-800">{{ t('链上对局') }}</p>
          <p class="m-0 mt-1 text-3 leading-relaxed niu-muted">{{ t('开局先锁5倍保证金，结算后多的退回') }}</p>
        </div>
      </div>
      </section>

      <!-- 开局主入口：将用户引导到单人牌桌。 -->
      <div class="niu-hero niu-game-table mt-6 px-5 pb-6 pt-7">
      <div class="absolute -right-10 -top-10 h-40 w-40 rounded-full border-12 border-#f7c95d/10" />
      <div class="relative">
        <h1 class="m-0 max-w-60 text-8 font-900 leading-tight">{{ t('马上开局') }}</h1>
        <p class="m-0 mt-2 max-w-64 text-3.5 leading-6 text-#b3c0ce">{{ t('随时来一局') }}，{{ t('赢下今天的第一手好牌。') }}</p>
        <div class="mt-6 flex space-x-3">
          <div class="flex-1">
            <button class="niu-button w-full text-3.5" type="button" @click="router.push({ name: 'singlePlayer' })">{{ t('立即开始') }}</button>
          </div>
          <div class="flex-1">
            <button class="w-full rounded-2 border border-solid border-#8da8c7/35 bg-#0c2948 px-3 py-3 text-3.5 font-800 text-#f8f0de" type="button" @click="router.push({ name: 'singlePlayer', query: { mode: 'series' } })">{{ t('直接开启5连发') }}</button>
          </div>
        </div>
      </div>
      </div>

      <!-- 模式入口：尚未开放的模式统一使用轻提示反馈。 -->
      <div class="mt-6 shrink-0 grid grid-cols-2 -m-1.5 [&>*]:m-1.5">
      <button v-for="mode in modes" :key="mode.label" class="niu-card border-none px-4 py-4 text-left text-white" type="button" @click="openMode(mode)">
        <span class="flex items-center space-x-3">
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2 border border-#c69d4f/25 bg-#0c2948 text-5 text-#f2d58d">{{ mode.icon }}</span>
          <span class="min-w-0 flex-1 text-4 font-800 leading-5">{{ t(mode.label) }}</span>
        </span>
        <span class="mt-2 block text-center whitespace-normal break-words text-3.5 leading-5 niu-muted">{{ t(mode.description) }}</span>
      </button>
      </div>

    </div>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { show_popup } from '@/pop_components';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';

const { t } = useI18n();
const router = useRouter();

function openRules() {
  void show_popup('gameIntroduction', { props: { gameKey: 'niuniu' }, ui: { header: { title: t('玩法介绍') } } });
}

function openMode(mode: (typeof modes)[number]) {
  if (mode.key === 'singleRound') {
    void router.push({ name: 'singlePlayer' });
    return;
  }
  if (mode.key === 'fiveRound') {
    void router.push({ name: 'singlePlayer', query: { mode: 'series' } });
    return;
  }
  if (mode.available) router.push({ name: 'singlePlayer' });
  else showUnavailableToast();
}

/** 首页玩法入口：单局与 5 连发共用同一张链上牌桌，5 连发是连开 5 局。 */
const modes = [
  { icon: '♠️', key: 'singleRound', label: '单局场', description: '下注一次，玩一局', available: true },
  { icon: '♥️', key: 'fiveRound', label: '5连发', description: '连开5局，每局钱包各确认一次', available: true },
  { icon: '♣️', key: 'friends', label: '好友房', description: '和好友一起玩', available: false },
  { icon: '♦️', key: 'multiplayer', label: '多人场', description: '群雄逐鹿', available: false },
] as const;

/** 当前玩法尚未开放时的统一轻提示。 */
function showUnavailableToast() {
  void show_popup('toastNotice', {
    props: { message: t('游戏暂未开放，敬请等待') },
    ui: {
      mode: 'bottom',
      overlay: { closeOnClick: false, class: 'pointer-events-none bg-transparent' },
      header: { visible: false },
      closeButton: { visible: false },
      panel: { class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827' },
    },
  });
}

</script>
