import { baseUnoConfig } from '@yingzhixiaoyi/unocss-config';
import mdiIcons from '@iconify/json/json/mdi.json';
import notoIcons from '@iconify/json/json/noto.json';
import svgSpinnersIcons from '@iconify-json/svg-spinners/icons.json';
import { defineConfig, presetIcons } from 'unocss';

/**
 * 【补充说明】cqw（容器查询单位）要 Chrome 105+；Android 11 等旧版 WebView 不认，整条尺寸被丢掉，剪刀石头布整页跑版。
 * 产出 CSS 时把每个「N cqw」改写成 calc(N * var(--cq))：新浏览器 --cq 就是 1cqw（行为不变），
 * 旧浏览器退回 min(1vw, 5.5px)，也就是应用宽度（max-w-550px）的 1%，与剪刀石头布页的容器宽度相同。
 */
const CQW_VALUE = /(-?\d*\.?\d+)cqw/g;
function cqwFallback(value: string) {
  return value.replace(CQW_VALUE, (_, n: string) => `calc(${n} * var(--cq))`);
}

export default defineConfig({
  ...baseUnoConfig,
  postprocess: [
    ...([baseUnoConfig.postprocess ?? []].flat()),
    (util) => {
      util.entries.forEach((entry) => {
        if (typeof entry[1] === 'string' && entry[1].includes('cqw')) entry[1] = cqwFallback(entry[1]);
      });
    },
  ],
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
      'min-h-11 min-w-0 border border-solid border-#8da8c7/25 rounded-[0.45rem] bg-#07182b text-[0.8rem] text-#d9e5f3 disabled:cursor-not-allowed disabled:opacity-55',
    // 用途：统一游戏深链页的页面底色与共用顶部导航，让返回和操作控件具有一致的触控尺寸。
    'niu-game-screen': 'nt-vignette relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top,#102b4b_0%,#071a31_48%,#040e1d_100%)] text-#f8f0de',
    'niu-game-header': 'grid shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4 pb-2 pt-2',
    'niu-game-back': 'nt-rail-button inline-flex min-h-11 items-center justify-self-start rounded-3 px-3 py-2 text-3.5 text-#f2d58d',
    'niu-game-icon-button': 'nt-rail-button h-11 w-11 rounded-3 text-#f2d58d',
    // 用途：复用深蓝游戏内容区面板；牌桌 shortcut 供 RPS、九点半、二十一点和斗牛对局复用。
    'niu-game-section': 'nt-panel',
    'niu-game-table': 'nt-table',
    'niu-card': 'nt-panel',
    'niu-button': 'nt-bet-button min-h-11 px-5 py-3',
    'niu-muted': 'text-#b9c8d8 text-3.5',
    // 【补充说明】用途：九点半的牌桌体系（牌桌 / 面板 / 座位铭牌 / 顶部控件 / 下注按钮）。
    // 配色只有三样东西：绿绒、金饰、羊皮纸色文字；胜负才允许出现绿红。面板不带文字色，调用处按语义上色。
    'nt-table': 'nt-inlay relative shrink-0 overflow-hidden rounded-5 bg-#07182b',
    'nt-panel': 'relative shrink-0 overflow-hidden border border-solid border-#c69d4f/35 rounded-4 bg-[linear-gradient(180deg,#0b2338,#061626)] shadow-[0_14px_30px_-16px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,236,186,0.08)]',
    'nt-plaque': 'nt-emboss inline-flex shrink-0 items-center border border-solid border-#c69d4f/70 rounded-[0.55rem] bg-[linear-gradient(180deg,#123b63,#0a2340)] px-2.5 py-1 text-3 text-#f0dfae',
    'nt-rail-button': 'flex shrink-0 items-center justify-center border border-solid border-#c69d4f/45 rounded-3 bg-[linear-gradient(180deg,#133253,#0a2039)] p-0 shadow-[inset_0_1px_0_rgba(255,236,186,0.12)]',
    'nt-bet-button': 'relative w-full appearance-none border border-solid border-#fff0c3/70 rounded-full bg-[linear-gradient(180deg,#fbf0cd_0%,#eccb7c_42%,#cf9f45_100%)] text-#2a1c05 font-900 shadow-[0_12px_26px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.75),inset_0_-2px_0_rgba(120,86,24,0.45)] disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none',
    // 【补充说明】下注底栏（GameBetBar）的主操作键：与 ⋯ 同高、12px 圆角，去掉浮起的大投影，压在底栏上不显得突兀。
    'bet-bar-primary': 'nt-bet-button min-w-0 flex-1 truncate !rounded-3 px-4 text-3.75 !shadow-[inset_0_1px_0_rgba(255,255,255,0.6),inset_0_-2px_0_rgba(120,86,24,0.35)]',
    'bet-bar-secondary': 'nt-rail-button min-w-0 flex-1 truncate rounded-3 px-3 text-3.5 font-800 text-#e7dcbe disabled:cursor-not-allowed disabled:opacity-50',
    'card-back': 'block border-2 border-#f7c95d/80 bg-[repeating-linear-gradient(45deg,#273e52_0,#273e52_4px,#1a2b3b_4px,#1a2b3b_8px)]',
  },
  preflights: [
    {
      getCSS: () => `
        /*
          整页高度一律用 main.ts 以 window.innerHeight 量出的 --app-h，不靠 dvh：
          Android 11 等旧版 WebView / Chrome（< 108）不认 dvh，整条宣告会被丢掉，退回 100vh；
          而 Android 的 100vh 是「网址列收起时」的高度，比实际可视区高，底栏就被挤到网址列与返回 / 主页键底下。
          style-base 的 #app 写了 100vh / 100dvh 与 inset（Chrome 87+），这里用较高优先级盖掉，并补上四边定位。
        */
        html #app { position: fixed; top: 0; right: 0; bottom: auto; left: 0; height: 100vh; height: var(--app-h, 100vh); min-height: 0; }
        .niu-app { font-family: "Noto Sans SC", system-ui, sans-serif; }
        .niu-app { height: 100%; min-height: 0; max-height: 100%; background: #101722; color: #ffffff; }

        /* 九点半的四周暗角：把视线收到牌桌上。不接事件，盖在底色之上、内容之下。 */
        .nt-vignette::before { content: ''; position: absolute; inset: 0; z-index: 0; pointer-events: none; background: radial-gradient(130% 80% at 50% 40%, transparent 36%, rgb(0 0 0 / 50%) 100%); }
        .nt-vignette > .niu-game-header,
        .nt-vignette > .page-scroll,
        .nt-vignette > .commit-bar { position: relative; z-index: 1; }
        /* 页首标题下的金色细线，和九点半同一条。 */
        .niu-game-header > div:nth-child(2)::after { content: ''; display: block; width: 3rem; height: 1px; margin: .25rem auto 0; background: linear-gradient(90deg, transparent, rgb(224 189 114 / 95%), transparent); }
        .niu-game-header h1 { letter-spacing: .05em; color: #f6e7c2; text-shadow: 0 2px 6px rgb(0 0 0 / 60%); }
        /* 瀏海机型要把状态列让出来；原本靠 pt-5 硬撑，压低留白后必须写明。 */
        .niu-game-header { padding-top: calc(.5rem + env(safe-area-inset-top)); }
        html, body, #app { background: #101722; }
        /* 手机双击缩放：manipulation 保留滑动，关掉双击放大。touch-action 不继承，必须落到实际触点；:where 保持 0 优先级，避免盖住局部手势。 */
        :where(html, html *) { touch-action: manipulation; }
        /* cqw 的退路，见档首 cqwFallback。 */
        :root { --cq: min(1vw, 5.5px); }
        @supports (width: 1cqw) { :root { --cq: 1cqw; } }
        /* iOS Safari 聚焦字级小于 16px 的输入框会自动放大页面，收起键盘后不会缩回；只在 iOS 上把输入框撑到 16px，桌面维持原字级。 */
        @supports (-webkit-touch-callout: none) {
          input, textarea, select { font-size: max(16px, 1em) !important; }
        }

        /* 【补充说明】牌桌类游戏印在绒布上的区位字（庄家 / 闲家 / VS）：宽字距金字，两侧各一段渐隐短线。 */
        .felt-print { display: inline-flex; align-items: center; color: rgb(224 189 114 / 75%); font-size: .8125rem; font-weight: 700; letter-spacing: .5em; margin-right: -.5em; text-shadow: 0 1px 2px rgb(0 0 0 / 50%); }
        .felt-print::before, .felt-print::after { content: ''; width: 1.75rem; height: 1px; }
        .felt-print::before { margin-right: .75rem; background: linear-gradient(90deg, transparent, rgb(224 189 114 / 55%)); }
        .felt-print::after { margin-left: .25rem; background: linear-gradient(270deg, transparent, rgb(224 189 114 / 55%)); }
        .felt-print--light { color: rgb(207 220 234 / 80%); letter-spacing: .32em; margin-right: -.32em; }
        /* 点数签：牌排正下方置中的小签。用独立的 scale 属性做入场，transform 关键帧会覆盖置中用的 translate。 */
        .hand-score-pill { position: absolute; bottom: 0; left: 0; right: 0; z-index: 1; width: max-content; margin-left: auto; margin-right: auto; white-space: nowrap; border: 1px solid rgb(198 157 79 / 60%); border-radius: 999px; background: #0a2340; color: #f6e7c2; padding: .125rem .75rem; font-size: .875rem; font-weight: 900; font-variant-numeric: tabular-nums; box-shadow: 0 4px 10px rgb(0 0 0 / 50%); animation: hand-score-in 260ms ease-out both; }
        .hand-score-pill--top { border-color: rgb(255 240 195 / 80%); background: linear-gradient(180deg, #f4dc98, #c99a45); color: #2a1c05; }
        @keyframes hand-score-in { from { opacity: 0; scale: .78; } to { opacity: 1; scale: 1; } }
        @media (prefers-reduced-motion: reduce) { .hand-score-pill { animation: none; } }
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
