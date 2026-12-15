import { createRouter, createWebHashHistory } from 'vue-router';
import { popupController } from '@/pop_components';
import { isRuntimeGameAvailable } from '@/web3/runtimeConfig';
import { routes } from './route';

/** 应用路由实例：使用 history 模式，便于后续接入移动端深链。 */
export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

/** 路由切换前清理业务弹窗，避免弹窗实例残留在下一页。 */
router.beforeEach(to => {
  void popupController.closeAll({ immediate: true });
  const key = to.meta.gameRouter;
  if (key && !isRuntimeGameAvailable(key)) return { name: 'home', replace: true };
});
