import { createPopupService } from '@yingzhixiaoyi/vue-app-core';
import type { Component } from 'vue';
import { i18n } from '@/plugin/i18n';

/** Popup UI 配置：业务弹窗只描述标题、模式与少量视觉覆写。 */
export interface PopupUiOptions {
  mode?: 'center' | 'bottom';
  overlay?: { closeOnClick?: boolean; class?: string };
  panel?: { class?: string };
  header?: { title?: string; visible?: boolean };
  closeButton?: { visible?: boolean };
  content?: { class?: string };
}

/** Popup 业务实例收到的统一回调契约。 */
export type PopupCallback = (code: number, data?: unknown) => void;

/** 弹窗目录静态注册表：名称必须与 pop_components 下的目录一致。 */
const fileList = import.meta.glob<{ default?: Component }>('./*/index.vue');

/** 统一 PopupRuntime：动态挂载业务弹窗并复用应用 i18n。 */
const popupService = createPopupService({
  fileList,
  registerPlugin: app => app.use(i18n),
});

export const { popupController } = popupService;

/** 业务弹窗入口：所有页面弹层从这里打开，便于路由切换时统一关闭。 */
export function show_popup(
  name: string,
  options: { props?: Record<string, unknown>; ui?: PopupUiOptions; callback?: PopupCallback } = {},
) {
  return popupService.show_popup(name, {
    only: true,
    no_popstate: true,
    props: options.props ?? {},
    ui: options.ui,
    callback: options.callback,
  });
}
