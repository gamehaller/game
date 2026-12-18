<template>
  <section
    class="niu-lobby-screen flex-slot overflow-hidden border border-solid border-#b5c2d0/45 bg-[radial-gradient(ellipse_at_top,#102b4b_0%,#071a31_48%,#040e1d_100%)] text-#f8f0de shadow-[0_14px_40px_rgba(0,0,0,0.24)] lg:m-8 lg:rounded-6"
  >
    <!-- 【补充说明】整页一起滚：页首（标题、说明、更多选单）放进 page-scroll，不再钉在上方只让卡片区滚动。 -->
    <div class="page-scroll pb-8">
      <header class="relative shrink-0 px-5 pb-4 pt-4 lg:px-8 lg:pb-6 lg:pt-8">
        <div
          class="pointer-events-none absolute right-2 top-20 h-24 w-33 overflow-hidden opacity-90 lg:hidden"
          aria-hidden="true">
          <img :src="lobbyHeaderArt" class="h-full w-full object-contain object-right-top" alt=""/>
        </div>
        <div class="relative z-20 mt-1 flex items-center justify-between">
          <h1 class="m-0 font-serif text-9 font-900 leading-tight tracking-wide text-#f5e6bc">{{ t('游戏大厅') }}</h1>
          <div class="flex items-center">
            <!-- 【补充说明】大厅顶栏同样收成一颗「更多」：语言选项直接当单选项放进同一张选单，不要再开第二层。 -->
            <GameHeaderMenu
              :sound="false"
              :rules="false"
              settings
              settings-label="设置"
              trigger-class="flex h-11 w-11 items-center justify-center rounded-3 border border-solid border-#c69d4f/75 bg-#0c2948/90 p-0 text-#efc867 shadow-[inset_0_1px_rgba(255,255,255,0.08)]"
              @settings="openSoundSettings"
            >
              <template #items="{ close }">
                <button
                  v-for="option in languageOptions"
                  :key="option.value"
                  class="w-full flex items-center justify-between border-none rounded-2 px-3 py-2.5 text-left text-3.5"
                  :class="locale === option.value ? 'bg-#c69d4f/15 text-#f2d58d' : 'bg-transparent text-#f5edda'"
                  type="button"
                  role="menuitemradio"
                  :aria-checked="locale === option.value"
                  @click="selectLanguage(option.value); close()"
                >
                  <span>{{ t(option.label) }}</span>
                  <span v-if="locale === option.value" class="i-mdi:check h-4 w-4" aria-hidden="true" />
                </button>
              </template>
            </GameHeaderMenu>
          </div>
        </div>
        <div class="relative z-1 m-0 mt-2 text-3.5 leading-6 text-#e0d2b2">{{ t('选择一款游戏开始体验') }}</div>
        <div class="relative z-1 m-0 mt-2 max-w-100 text-3 leading-5 text-#e2ded5 lg:max-w-180">{{
            t('大厅包含链上游戏与积分试玩，具体规则请查看各游戏介绍。积分试玩无需钱包，不扣代币。')
          }}
        </div>
      </header>

      <div class="px-4 pt-3 lg:px-8 lg:pt-5">
        <div class="grid grid-cols-2 [&>*]:mx-1.5 [&>*]:mb-4">
          <article
            v-for="game in games"
            :key="game.key"
            class="box-border"
          >
            <div
              class="lobby-game-card relative box-border flex w-full aspect-[6/5] shrink-0 flex-col overflow-hidden rounded-4 border border-solid border-#c69d4f/85 bg-#07182b p-2 text-left shadow-[0_12px_30px_rgba(0,0,0,0.28)] transition-transform duration-200 active:scale-[.985]"
              :style="{ backgroundColor: game.surface, borderColor: game.available ? 'rgba(198,157,79,0.85)' : 'rgba(174,183,193,0.75)' }"
            >
              <div class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                <img :src="game.art" class="h-full w-full object-cover object-center" :class="{ 'grayscale-70': !game.available }" alt=""/>
                <div class="absolute inset-0 bg-[linear-gradient(180deg,rgba(3,15,27,0.02)_0%,rgba(3,15,27,0.08)_38%,rgba(3,15,27,0.68)_68%,rgba(3,15,27,0.97)_100%)]"/>
              </div>
              <div class="absolute right-3 top-3 z-10 flex items-start justify-end">
                <button
                  class="flex h-7 w-7 items-center justify-center rounded-full border border-solid border-#fff5df/80 bg-#06162a/55 p-0 text-#fff5df shadow-[0_1px_5px_rgba(0,0,0,0.4)]"
                  :class="{ 'cursor-not-allowed opacity-35': !game.available }"
                  type="button"
                  :aria-label="t('玩法介绍')"
                  :disabled="!game.available"
                  @click="openGameIntroduction(game)"
                >
                  <span class="i-mdi:book-open-page-variant-outline h-4 w-4" aria-hidden="true"/>
                </button>
              </div>
              <div class="relative z-10 mt-auto flex min-w-0 flex-col space-y-2">
                <div>
                  <h2 class="m-0 truncate text-4.5 font-900 leading-5 text-#fff8e8">{{ t(game.title) }}</h2>
                  <div class="m-0 mt-0.5 line-clamp-1 text-3 leading-4 text-#ebe6dc">
                    {{ t(game.description) }}
                  </div>
                </div>
                <button
                  class="w-full rounded-2 border border-solid border-#fff0c3 bg-[linear-gradient(110deg,#f4dfaa,#cfa45c)] px-2 py-1 text-3.5 font-800 text-#1b2635 shadow-[0_3px_12px_rgba(0,0,0,0.3)] transition-transform active:scale-[.98]"
                  :class="{ 'cursor-not-allowed border-#f2f4f7 bg-#d9dee5 text-#293241 shadow-none': !game.available }"
                  type="button"
                  :disabled="!game.available"
                  @click="enterGame(game)"
                >
                  {{ game.available ? t('进入游戏') : t('暂未开放') }}
                </button>
              </div>
            </div>
          </article>
        </div>

        <div class="m-0 mt-7 text-center text-3 text-#c9d3df">{{ t('更多游戏即将上线') }}</div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">

import {useI18n} from 'vue-i18n';
import {useRouter} from 'vue-router';
import {show_popup} from '@/pop_components';
import {loadPng} from '@/utils';
import {isHallBuild, isRuntimeGameAvailable} from '@/web3/runtimeConfig';
import GameHeaderMenu from '@/components/GameHeaderMenu/index.vue';

const {t, locale} = useI18n({useScope: 'global'});
const router = useRouter();
const lobbyHeaderArt = loadPng('lobby_a1_header_ornament');
const languageOptions = [
  {value: 'zh-cn', label: '简体中文'},
  {value: 'zh-tw', label: '繁體中文'},
  {value: 'en-us', label: '英文'},
] as const;

function openSoundSettings() {
  void show_popup('soundSettings', {
    props: {},
    ui: {header: {title: t('声音设置')}},
  });
}

/** 切换全局语言并保存选择，下次打开应用时沿用该语言。 */
function selectLanguage(nextLocale: (typeof languageOptions)[number]['value']) {
  locale.value = nextLocale;
  window.localStorage.setItem('niuniu-locale', nextLocale);
}

/**
 * 【补充说明】大厅那一格要进的路由名。
 * 使用说明：预设就是 `key`（也是玩法说明的 gameKey）；只有路由名与 key 不同的游戏
 *   才另外写 `route`。不要直接把 `key` 丢进 `router.resolve`：名字对不上会丢错，
 *   而这段跑在 setup 里，一丢错整个大厅就白屏。
 */
function routeNameOf(game: { key: string; route?: string }): string {
  return game.route ?? game.key;
}

// 【补充说明】通用包（build:hall）只列 config.json 里有部署的游戏；自家包保留「暂未开放」的预告卡片。
const games = ([
  {
    key: 'rockPaperScissors',
    title: '剪刀石头布',
    description: '经典玩法',
    art: loadPng('lobby_a1_scissors'),
    surface: '#073a36',
    available: true
  },
  {
    key: 'nineThirty',
    title: '九点半',
    description: '九点半，最高9点半',
    art: loadPng('lobby_a1_nine_point'),
    surface: '#073a36',
    available: true
  },
  {
    key: 'winGoDemo',
    title: '幸运数字',
    description: '幸运数字，轻松猜大小',
    art: loadPng('lobby_a1_lucky_number'),
    surface: '#102f59',
    available: true
  },
  {
    key: 'headsOrTails',
    title: '猜正反',
    description: '抛硬币，猜正面还是反面',
    art: loadPng('lobby_a1_heads_tails'),
    surface: '#073a36',
    available: true
  },
  {
    key: 'k3Demo',
    title: '骰宝',
    description: '经典骰宝玩法',
    art: loadPng('lobby_a1_dice'),
    surface: '#073a36',
    available: true
  },
  {
    key: 'niuniu',
    // 路由名与玩法说明的 key 不同：这一格进的是斗牛首页。
    route: 'niuniuHome',
    title: '斗牛',
    description: '经典斗牛，马上开局',
    art: loadPng('lobby_a1_bull'),
    surface: '#55211d',
    available: true
  },
  {
    key: 'blackjack',
    title: '二十一点',
    description: '二十一点，体验经典牌局',
    art: loadPng('lobby_a1_blackjack'),
    surface: '#102f59',
    available: true
  },
  {
    key: 'fruitMachine',
    title: '经典水果机',
    description: '四喜送福，开火车连奖',
    // 【补充说明】大厅封面使用生成的怀旧跑灯机实物图，通过统一PNG加载器进入构建产物。
    art: loadPng('lobby_a1_fruit_machine'),
    surface: '#102f59',
    available: true
  },
  {
    key: 'paiGow',
    title: '牌九',
    description: '两张定胜负，体验小牌九',
    // 【补充说明】大厅封面使用黑色牌九骨牌实物图，与其他游戏的写实素材保持一致。
    art: loadPng('lobby_a1_pai_gow'),
    surface: '#073a36',
    available: true
  },
  {
    key: 'threeCard',
    title: '炸金花',
    description: '三张决胜，暗牌加注斗智',
    art: loadPng('lobby_a1_poker_coming_soon'),
    surface: '#30213d',
    available: false
  },
] as const).map(game => {
  if (!game.available) return game;
  const key = router.resolve({ name: routeNameOf(game) }).meta.gameRouter;
  return { ...game, available: !key || isRuntimeGameAvailable(key) };
}).filter(game => !isHallBuild || game.available);

function enterGame(game: (typeof games)[number]) {
  if (game.available) {
    void router.push({ name: routeNameOf(game) });
    return;
  }

  void show_popup('toastNotice', {
    props: {message: t('游戏暂未开放，敬请等待')},
    ui: {
      mode: 'bottom',
      overlay: {closeOnClick: false, class: 'pointer-events-none bg-transparent'},
      header: {visible: false},
      closeButton: {visible: false},
      panel: {class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827'},
    },
  });
}

function openGameIntroduction(game: (typeof games)[number]) {
  if (!game.available) return;
  void show_popup('gameIntroduction', {
    props: {gameKey: game.key},
    ui: {header: {title: t('玩法介绍')}},
  });
}
</script>
