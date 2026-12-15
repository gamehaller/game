import { createApp } from 'vue';
import '@yingzhixiaoyi/style-base';
import '@yingzhixiaoyi/ui/dist/ui.css';
import 'virtual:uno.css';
import App from './App.vue';
import { registerPlugin } from '@/plugin';
import { GAME_AUDIO_URLS, preloadGameAudio } from '@/utils';
import { loadGameRuntimeConfig } from '@/web3/runtimeConfig';

/**
 * 【补充说明】应用启动入口。
 * 用途：预加载牌局音效后注册插件并挂载移动端壳层。
 * 使用场景：Vite 入口 `index.html` → `#app`。
 * 使用说明：音频预加载失败不阻断挂载；Safari 解锁仍需用户手势。
 * 依赖：`@yingzhixiaoyi/ui` 的 `ui.css` 提供 x_loading_* 结构样式，spinner 图标由 UnoCSS 注入。
 */
async function bootstrap() {
  await loadGameRuntimeConfig();
  preloadGameAudio(GAME_AUDIO_URLS);
  const app = createApp(App);
  registerPlugin(app);
  app.mount('#app');
}

void bootstrap();
