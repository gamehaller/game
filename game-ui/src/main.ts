import { createApp } from 'vue';
import { installNativeBridgeOnWindow, isCompanyApp } from '@yingzhixiaoyi/native-bridge';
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
/** 以实际可视高度写入 --app-h：旧版 Android（不认 dvh）只剩 100vh，比可视区高，底栏会被网址列与系统导航键盖住。 */
function syncAppHeight() {
  const root = document.documentElement;
  root.style.setProperty('--app-h', `${window.innerHeight}px`);
  root.style.setProperty('--nav-gap', `${androidNavGap()}px`);
}

/**
 * Android 15 起 App 一律全屏绘制，旧版 WebView 却不回报 safe-area（env() 为 0），页面直接画到返回 / 主页键底下。
 * 判断方式：Android、env() 量到 0、且页面高度几乎等于整个屏幕（中间没被系统列扣掉）→ 自己留出导航列的高度。
 * 48px 是三键导航的标准高度；手势条较矮，多留的空白只是底栏略高，不会被盖。
 * 只在 App 内嵌（公司 App 或 Android WebView）时才猜；一般浏览器一律不留。
 */
function androidNavGap() {
  const ua = navigator.userAgent;
  if (!/Android/i.test(ua)) return 0;
  // 只有 App 内嵌的 WebView 会画到导航键底下；Chrome 等一般浏览器自己会让开系统列。
  // 浏览器里往上滑、网址列收起后页面高度也几乎等于整个屏幕，不排除的话底栏会平白多出 48px 空白。
  if (!isCompanyApp(ua) && !/; wv\)/.test(ua)) return 0;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(probe);
  const reported = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
  probe.remove();
  if (reported > 0) return 0;
  const coversScreen = window.screen.height - window.innerHeight < 40;
  return coversScreen ? 48 : 0;
}

async function bootstrap() {
  // 公司 App 的原生能力（复制到剪贴板等）靠 window.app_native_sdk；App 内嵌时宿主已装好就沿用，不覆盖。
  installNativeBridgeOnWindow({ skipIfExists: true });
  syncAppHeight();
  window.addEventListener('resize', syncAppHeight);
  window.addEventListener('orientationchange', syncAppHeight);
  await loadGameRuntimeConfig();
  preloadGameAudio(GAME_AUDIO_URLS);
  const app = createApp(App);
  registerPlugin(app);
  app.mount('#app');
}

void bootstrap();
