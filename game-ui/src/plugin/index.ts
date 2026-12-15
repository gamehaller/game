import type { App } from 'vue';
import { createPinia } from 'pinia';
import { i18n } from '@/plugin/i18n';
import { router } from '@/router';
import PopupBox from '@/components/PopupBox/index.vue';

/**
 * 【补充说明】应用插件聚合入口。
 * 用途：统一注册 Pinia、i18n、路由与本地 PopupBox。
 * 使用场景：`main.ts` 在 `createApp` 后、`mount` 前调用。
 * 使用说明：本地 PopupBox 因 `.niu-app` stacking context 保留，见 `MIGRATION_NOTES.md`。
 */
export function registerPlugin(app: App) {
  app.use(createPinia());
  app.use(i18n);
  app.use(router);
  app.component('PopupBox', PopupBox);
}
