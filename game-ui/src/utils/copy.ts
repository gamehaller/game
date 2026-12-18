import { app_native_sdk_func, copyWithNativeSupport, isCompanyApp } from '@yingzhixiaoyi/native-bridge';
import { i18n } from '@/plugin/i18n';
import { show_popup } from '@/pop_components';

/**
 * 【补充说明】统一复制入口：公司 App 里走原生剪贴板（writeToClipboard），其余环境用网页剪贴板。
 * 来源：照 genesis_node 的 utils/copy.ts，提示改用本应用的 toastNotice 轻提示。
 * 使用说明：必须在点击手势里同步呼叫（浏览器复制只在手势内有效）；成功 / 失败都已提示，呼叫方不用再 toast。
 *   原生桥在 main.ts 安装；App 内嵌时沿用宿主已有的 app_native_sdk。
 */

function notify(message: string) {
  void show_popup('toastNotice', {
    props: { message },
    ui: {
      mode: 'bottom',
      overlay: { closeOnClick: false, class: 'pointer-events-none bg-transparent' },
      header: { visible: false },
      closeButton: { visible: false },
      panel: { class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827' },
    },
  });
}

/**
 * 浏览器里的复制：必须在点击手势里同步执行。
 * 先用 execCommand，在 iOS 和非 https 页面（navigator.clipboard 不可用）里都能复制；
 * 不行再试异步剪贴板。选区用 Range 选中，iOS 上只读输入框也能复制，不会弹键盘。
 */
function execCopy(str: string): boolean {
  if (typeof document === 'undefined' || !document.execCommand) return false;
  const el = document.createElement('textarea');
  el.value = str;
  // textContent 让 Range 选得到文字（值只放 value 时，textarea 底下没有文字节点，选区是空的）。
  el.textContent = str;
  el.readOnly = true;
  el.contentEditable = 'true';
  Object.assign(el.style, { position: 'fixed', top: '0', left: '-9999px', fontSize: '16px', opacity: '0' });
  document.body.appendChild(el);
  const selection = document.getSelection();
  const saved = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
  const active = document.activeElement as HTMLElement | null;
  let ok = false;
  try {
    // 没 focus 时 execCommand('copy') 会复制空选区却照样回 true；先 focus 再 select，桌面与 Android 才真的写进剪贴板。
    el.focus({ preventScroll: true });
    el.select();
    // iOS 的 textarea 不吃 select()，改用 Range 选内容；readOnly 不会弹键盘。
    const range = document.createRange();
    range.selectNodeContents(el);
    selection?.removeAllRanges();
    selection?.addRange(range);
    el.setSelectionRange(0, str.length);
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    el.remove();
    selection?.removeAllRanges();
    if (saved) selection?.addRange(saved);
    active?.focus?.({ preventScroll: true });
  }
  return ok;
}

function copyInBrowser(str: string): Promise<void> {
  if (execCopy(str)) return Promise.resolve();
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) return navigator.clipboard.writeText(str);
  return Promise.reject(new Error('Clipboard is unavailable'));
}

/** 统一复制和结果提示。browserOnly：强制用网页剪贴板（例如分享的降级路径）。 */
export function copy(
  str: string,
  option?: { message?: string; callback?: () => void; browserOnly?: boolean },
) {
  const t = i18n.global.t as (key: string) => string;
  if (!str) return;
  const succeed = () => {
    notify(t(option?.message || '复制成功'));
    option?.callback?.();
  };
  const fail = () => notify(t('复制失败'));

  if (option?.browserOnly || !isCompanyApp()) {
    copyInBrowser(str).then(succeed).catch(fail);
    return;
  }
  copyWithNativeSupport(str, {
    // 原生桥抛异常时会先调 onError、再用 result -1 调一次成功回调；这里按回包判定，失败不报「已复制」。
    nativeCopy: (content, onSuccess) => {
      let failed = false;
      void app_native_sdk_func(
        { methodName: 'writeToClipboard', params: { content } },
        (res: any) => {
          const result = Number(res?.result ?? res?.data?.result ?? 0);
          if (failed || result < 0) return;
          onSuccess();
        },
        {
          onUnavailable: () => { failed = true; fail(); },
          onError: () => { failed = true; fail(); },
        },
      );
    },
    onSuccess: succeed,
    onError: fail,
  });
}
