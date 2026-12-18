import { app_native_sdk_func, isBelieveInterApp, isUeApp } from '@yingzhixiaoyi/native-bridge';
import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';

/** 游戏大厅始终显示宿主导航栏，返回时重新应用原生样式。 */
export function useNativeNavigationBar(pageTitle: Readonly<Ref<string>>) {
  // 与合作平台的宿主范围一致。P 客导航栏由宿主自己管理。
  if (!isUeApp() && !isBelieveInterApp()) return;

  const barResourcColor = /android/i.test(navigator.userAgent) ? '1' : '0';
  let pendingFrame: number | undefined;

  function syncNavigationBar() {
    if (document.hidden || pendingFrame !== undefined) return;

    pendingFrame = window.requestAnimationFrame(() => {
      pendingFrame = undefined;
      if (document.hidden) return;

      // 恢复不透明的栏，宿主才会把网页内容移回导航栏下方。
      void app_native_sdk_func({
        methodName: 'setNavigationBarStyle',
        params: {
          isNeedBar: true,
          isNeedGoBack: true,
          transparency: 1,
          barBgCorlor: '#101722',
          barResourcColor,
          statusBarFontColor: 'light',
        },
      });
      void app_native_sdk_func({ methodName: 'setPageTitle', params: { title: pageTitle.value } });
    });
  }

  onMounted(() => {
    window.addEventListener('pageshow', syncNavigationBar);
    window.addEventListener('focus', syncNavigationBar);
    document.addEventListener('visibilitychange', syncNavigationBar);
    syncNavigationBar();
  });

  watch(pageTitle, syncNavigationBar);

  onBeforeUnmount(() => {
    window.removeEventListener('pageshow', syncNavigationBar);
    window.removeEventListener('focus', syncNavigationBar);
    document.removeEventListener('visibilitychange', syncNavigationBar);
    if (pendingFrame !== undefined) window.cancelAnimationFrame(pendingFrame);
  });
}
