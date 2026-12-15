import { baseUnoConfig } from '@yingzhixiaoyi/unocss-config';
import mdiIcons from '@iconify/json/json/mdi.json';
import notoIcons from '@iconify/json/json/noto.json';
import svgSpinnersIcons from '@iconify-json/svg-spinners/icons.json';
import { defineConfig, presetIcons } from 'unocss';

export default defineConfig({
  ...baseUnoConfig,
  // 【补充说明】原稿画布 909px、外框 832px；外框铺满应用内容宽度，几何 utility 以 832px 换算，内部素材与控件同步等比缩放。
  rules: [
    ...(baseUnoConfig.rules ?? []),
    [/^rps-(w|h|min-h|text|left|right|top|bottom|mt|mb|ml|mr|px|py|pt|pb|pl|pr|p)-(\d+(?:\.\d+)?)$/, ([, property, value]) => {
      const size = `${(Number(value) * 100 / 832).toFixed(6)}cqw`;
      const properties: Record<string, string[]> = {
        w: ['width'], h: ['height'], 'min-h': ['min-height'], text: ['font-size'],
        left: ['left'], right: ['right'], top: ['top'], bottom: ['bottom'],
        mt: ['margin-top'], mb: ['margin-bottom'], ml: ['margin-left'], mr: ['margin-right'],
        px: ['padding-left', 'padding-right'], py: ['padding-top', 'padding-bottom'],
        pt: ['padding-top'], pb: ['padding-bottom'], pl: ['padding-left'], pr: ['padding-right'], p: ['padding'],
      };
      return Object.fromEntries((properties[property!] ?? []).map(key => [key, size]));
    }],
    // 【补充说明】牌桌金边：双层金线 + 绿绒台唇 + 四周暗角，一条 inset 阴影链表达，shortcut 里塞不下这么长的 box-shadow 分层。
    ['nt-inlay', { 'box-shadow': 'inset 0 0 0 1px rgb(224 189 114 / 85%), inset 0 0 0 2px rgb(32 24 10 / 70%), inset 0 0 0 9px rgb(12 41 72 / 96%), inset 0 0 0 10px rgb(198 157 79 / 50%), inset 0 10px 34px rgb(0 0 0 / 36%), inset 0 -14px 40px rgb(0 0 0 / 44%), 0 18px 40px -14px rgb(0 0 0 / 72%)' }],
    // 座位牌的压铸感：上缘受光、下缘落影，中间一圈暗线把铭牌和台面分开。
    ['nt-emboss', { 'box-shadow': 'inset 0 1px 0 rgb(255 240 200 / 38%), inset 0 -1px 0 rgb(0 0 0 / 50%), 0 2px 6px rgb(0 0 0 / 45%)' }],
    ['rps-font', { 'font-family': 'Arial, RpsHeiti, "PingFang SC", system-ui, sans-serif' }],
    ['rps-title-font', { 'font-family': 'RpsSongti, "Songti SC", serif' }],
    ['rps-slice', { 'border-style': 'solid', 'border-width': '0', 'border-image-slice': '32 fill', 'border-image-width': '3.846154cqw', 'border-image-repeat': 'stretch' }],
    // 【补充说明】真实统计/记录内容会增高；只拉伸边框，中心纹理以原比例平铺，避免把窄切片拉成条纹。
    ['rps-panel-slice', { 'border-style': 'solid', 'border-width': '0', 'border-image-slice': '32', 'border-image-width': '3.846154cqw', 'border-image-repeat': 'stretch', 'background-color': '#061c29', 'background-size': '33.653846cqw 15.625000cqw', 'border-radius': '4.567308cqw' }],
  ],
  // i-svg-spinners-bars-rotate-fade：@yingzhixiaoyi/ui 默认 spinner，须进 safelist 以免动态 class 被 purge。
  safelist: [
    'i-mdi:cog-outline',
    'i-noto:coin',
    'i-noto:money-bag',
    'i-svg-spinners-bars-rotate-fade',
  ],
  presets: [
    ...(baseUnoConfig.presets ?? []),
    presetIcons({
      collections: {
        mdi: () => mdiIcons as any,
        noto: () => notoIcons as any,
        'svg-spinners': () => svgSpinnersIcons as any,
      },
    }) as any,
  ],
  shortcuts: {
    // 【补充说明】用途：RPS 的切片背景、数据叠层与可缩放控件；仅该页面和 RPS 下注变体使用，保持其它游戏样式不变。
    'rps-skin': 'border-none bg-transparent bg-[length:100%_100%] bg-center bg-no-repeat',
    'rps-art': 'pointer-events-none absolute inset-0 block h-full w-full select-none',
    'rps-gold': 'text-#f9e7b8 [text-shadow:0_2px_3px_#000]',
    'rps-control': 'rps-skin m-0 p-0 focus-visible:outline-2 focus-visible:outline-#ffe0a0 disabled:cursor-not-allowed disabled:opacity-100',
    'rps-record-surface': 'rounded-3 border border-solid border-#d8ad61/25 bg-#04131e/80',
    // 用途：牌局/弹窗下注金额 chip；≥4 处复用（blackjack / singlePlayer / headsOrTails / winGoBet）。
    'bet-amount':
      'min-h-[2.1rem] min-w-0 border border-solid border-#8da8c7/25 rounded-[0.45rem] bg-#07182b text-[0.8rem] text-#d9e5f3 disabled:cursor-not-allowed disabled:opacity-55',
    // 用途：统一游戏深链页的页面底色与共用顶部导航，让返回和操作控件具有一致的触控尺寸。
    'niu-game-screen': 'flex min-h-0 flex-1 flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top,#102b4b_0%,#071a31_48%,#040e1d_100%)] text-#f8f0de',
    'niu-game-header': 'grid shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4 pb-3 pt-5',
    'niu-game-back': 'justify-self-start rounded-3 border border-solid border-#8da8c7/45 bg-#0c2948/80 px-3 py-2 text-3.5 text-#f2d58d',
    'niu-game-icon-button': 'flex h-9 w-9 items-center justify-center rounded-3 border border-solid border-#8da8c7/45 bg-#0c2948/80 p-0 text-#f2d58d',
    // 用途：复用深蓝游戏内容区面板；牌桌 shortcut 供 RPS、九点半、二十一点和斗牛对局复用。
    'niu-game-section': 'shrink-0 rounded-4 border border-solid border-#8da8c7/28 bg-#0a2039/90 shadow-[0_8px_22px_rgba(0,0,0,0.18)]',
    'niu-game-table': 'relative shrink-0 overflow-hidden rounded-5 border border-solid border-#c69d4f/65 bg-[radial-gradient(ellipse_at_top,#123354_0%,#0a2039_58%,#07182b_100%)] shadow-[inset_0_0_40px_rgba(198,157,79,0.06),0_14px_32px_rgba(0,0,0,0.28)]',
    'niu-card': 'shrink-0 rounded-4 border border-solid border-#8da8c7/28 bg-#0a2039/90',
    'niu-button': 'border border-solid border-#fff0c3 rounded-2 bg-[linear-gradient(110deg,#f4dfaa,#cfa45c)] px-5 py-3 text-#1b2635 font-800 shadow-[0_3px_12px_rgba(0,0,0,0.24)] disabled:cursor-not-allowed disabled:opacity-50',
    'niu-muted': 'text-#b9c8d8 text-3.5',
    // 【补充说明】用途：九点半的牌桌体系（牌桌 / 面板 / 座位铭牌 / 顶部控件 / 下注按钮）。
    // 配色只有三样东西：绿绒、金饰、羊皮纸色文字；胜负才允许出现绿红。面板不带文字色，调用处按语义上色。
    'nt-table': 'nt-inlay relative shrink-0 overflow-hidden rounded-5 bg-#07182b',
    'nt-panel': 'relative shrink-0 overflow-hidden border border-solid border-#c69d4f/35 rounded-4 bg-[linear-gradient(180deg,#0b2338,#061626)] shadow-[0_14px_30px_-16px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,236,186,0.08)]',
    'nt-plaque': 'nt-emboss inline-flex shrink-0 items-center border border-solid border-#c69d4f/70 rounded-[0.55rem] bg-[linear-gradient(180deg,#123b63,#0a2340)] px-2.5 py-1 text-3 text-#f0dfae',
    'nt-rail-button': 'flex shrink-0 items-center justify-center border border-solid border-#c69d4f/45 rounded-3 bg-[linear-gradient(180deg,#133253,#0a2039)] p-0 shadow-[inset_0_1px_0_rgba(255,236,186,0.12)]',
    'nt-bet-button': 'relative w-full appearance-none border border-solid border-#fff0c3/70 rounded-full bg-[linear-gradient(180deg,#fbf0cd_0%,#eccb7c_42%,#cf9f45_100%)] text-#2a1c05 font-900 shadow-[0_12px_26px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.75),inset_0_-2px_0_rgba(120,86,24,0.45)] disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none',
    'card-back': 'block border-2 border-#f7c95d/80 bg-[repeating-linear-gradient(45deg,#273e52_0,#273e52_4px,#1a2b3b_4px,#1a2b3b_8px)]',
  },
  preflights: [
    {
      getCSS: () => `
        #app { position: relative; min-height: 100dvh; }
        .niu-app { font-family: "Noto Sans SC", system-ui, sans-serif; }
        .niu-app { height: 100dvh; min-height: 100dvh; max-height: 100dvh; background: #101722; color: #ffffff; }
        html, body, #app { background: #101722; }

        .bet-amount.selected { border-color: #e0bd72; background: rgb(198 157 79 / 20%); color: #f2d58d; font-weight: 800; box-shadow: inset 0 0 0 1px rgb(224 189 114 / 16%); }
        .bet-amount-option { min-width: 0; min-height: 2.1rem; border: 1px solid rgb(141 168 199 / 25%); border-radius: .45rem; background: #07182b; color: #d9e5f3; font-size: .8rem; white-space: nowrap; }
        .bet-amount-option.selected { border-color: #e0bd72; background: rgb(198 157 79 / 20%); color: #f2d58d; font-weight: 800; }




        .niu-rps-record-tag { background: rgb(141 168 199 / 14%); color: #d9e5f3; }
        .niu-rps-record-tag--win { background: rgb(112 214 163 / 18%); color: #70d6a3; }
        .niu-rps-record-tag--lose { background: rgb(239 123 123 / 18%); color: #ef7b7b; }
        .niu-rps-record-tag--draw,
        .niu-rps-record-tag--refund { background: rgb(247 201 93 / 16%); color: #f7c95d; }
        .niu-rps-record-tag--pending,
        .niu-rps-record-tag--active { background: rgb(198 157 79 / 16%); color: #e0bd72; }

      `,
    },
  ],
});
