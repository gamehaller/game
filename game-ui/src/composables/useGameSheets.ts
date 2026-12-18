import type { Component } from 'vue';
import { useI18n } from 'vue-i18n';
import { show_popup } from '@/pop_components';
import type { BetSheetExtra, BetSheetPatch, BetSheetView } from '@/pop_components/betSheet/index.vue';

/** 底部抽屉贴齐视口底边：PopupBox 遮罩自带 p-4，用负边距抵消，底部只留圆角在上方。 */
export const BOTTOM_SHEET_PANEL = '!max-w-none box-border -mx-4 -mb-4 !w-[calc(100%+2rem)] !rounded-b-0 !border-b-0 pb-[max(env(safe-area-inset-bottom),var(--nav-gap,0px))]';

/**
 * 【补充说明】各游戏打开「下注设置」与「记录」两张底部抽屉的统一入口。
 * 使用说明：一律传 getter，弹窗是另一个 app 实例，读 getter 才会跟着游戏页的状态更新；
 *   下注抽屉的改动经 update 写回游戏页，抽屉开着时底栏也同步变化。
 */
export function useGameSheets() {
  const { t } = useI18n();

  function openBetSheet(options: {
    view: () => BetSheetView;
    update: (patch: BetSheetPatch) => void;
    connect?: () => void;
    action?: (key: string) => void;
    extra?: BetSheetExtra;
  }) {
    void show_popup('betSheet', {
      props: { view: options.view, update: options.update, connect: options.connect, action: options.action, extra: options.extra },
      ui: { mode: 'bottom', header: { title: t('下注设置') }, panel: { class: BOTTOM_SHEET_PANEL } },
    });
  }

  /** component 需支援 bare 外观（不带外框与标题），抽屉本身已经有标题。 */
  function openHistorySheet(component: Component, props: () => Record<string, unknown>, title = '记录') {
    void show_popup('historySheet', {
      props: { component, props },
      ui: { mode: 'bottom', header: { title: t(title) }, panel: { class: BOTTOM_SHEET_PANEL } },
    });
  }

  return { openBetSheet, openHistorySheet };
}
