import type { RouteRecordRaw } from 'vue-router';
import type { GameRouterKey } from '@/web3/runtimeConfig';
import home from '@/views/home/index.vue';

declare module 'vue-router' {
  interface RouteMeta {
    gameRouter?: GameRouterKey;
  }
}

/**
 * 【补充说明】应用路由表。
 * 用途：定义游戏大厅首页与各玩法深链。
 * 使用场景：`router/index.ts` 创建路由实例。
 * 使用说明：`path: '/'` 必须静态挂 `views/home`；其余页面懒加载。
 */
export const routes: RouteRecordRaw[] = [
  { name: 'home', path: '/', component: home, meta: { i18nTitleKey: '游戏大厅' } },
  { name: 'niuniuHome', path: '/game/niuniu', component: () => import('@/views/niuniuHome/index.vue'), meta: { i18nTitleKey: '斗牛', gameRouter: 'niuniu' } },
  { name: 'singlePlayer', path: '/single-player', component: () => import('@/views/singlePlayer/index.vue'), meta: { i18nTitleKey: '单人场', gameRouter: 'niuniu' } },
  { name: 'rockPaperScissors', path: '/game/rock-paper-scissors', component: () => import('@/views/rockPaperScissors/index.vue'), meta: { i18nTitleKey: '剪刀石头布', gameRouter: 'ssp' } },
  { name: 'nineThirty', path: '/game/nine-thirty', component: () => import('@/views/nineThirty/index.vue'), meta: { i18nTitleKey: '九点半', gameRouter: 'ninehalf' } },
  { name: 'blackjack', path: '/game/blackjack', component: () => import('@/views/blackjack/index.vue'), meta: { i18nTitleKey: '二十一点', gameRouter: 'blackjack' } },
  { name: 'winGoDemo', path: '/game/win-go', component: () => import('@/views/lotteryDemo/index.vue'), meta: { i18nTitleKey: '幸运数字', demoKind: 'winGo', gameRouter: 'lucky' } },
  { name: 'k3Demo', path: '/game/k3', component: () => import('@/views/lotteryDemo/index.vue'), meta: { i18nTitleKey: '骰宝', demoKind: 'k3', gameRouter: 'dice' } },
  { name: 'headsOrTails', path: '/game/heads-or-tails', component: () => import('@/views/headsOrTails/index.vue'), meta: { i18nTitleKey: '猜正反', gameRouter: 'coin' } },
  { name: 'fruitMachine', path: '/game/fruit-machine', component: () => import('@/views/fruitMachine/index.vue'), meta: { i18nTitleKey: '经典水果机', gameRouter: 'fruit' } },
  { name: 'paiGow', path: '/game/pai-gow', component: () => import('@/views/paiGow/index.vue'), meta: { i18nTitleKey: '牌九', gameRouter: 'paigow' } },
  { name: 'threeCard', path: '/game/three-card', component: () => import('@/views/threeCard/index.vue'), meta: { i18nTitleKey: '炸金花' } },
  { path: '/game/flying-beasts', redirect: { name: 'paiGow' } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];
