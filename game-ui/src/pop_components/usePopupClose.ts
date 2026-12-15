/** Popup 关闭上下文：由 Runtime 注入，业务组件不直接操作 DOM。 */
export interface PopupCloseContext {
  callback?: (code: number, data?: unknown) => void;
  closeSelf?: () => void | Promise<void>;
}

/** 统一先回调、再卸载，避免重复维护关闭顺序。 */
export async function closePopup(context: PopupCloseContext, code = 0, data?: unknown) {
  context.callback?.(code, data);
  await context.closeSelf?.();
}
