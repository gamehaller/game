/** 加载 png 图片 */
export function loadPng(name: string) {
  return new URL(`../assets/png/${name}.png`, import.meta.url).href;
}

/** 【补充说明】用途：按类型加载验收原型的 WebP 美术层。场景：剪刀石头布页面和下注组件；入参为不含扩展名的资源名。 */
export function loadWebp(name: string) {
  return new URL(`../assets/webp/${name}.webp`, import.meta.url).href;
}

/** 【补充说明】用途：加载本地 WOFF2 字体子集。场景：剪刀石头布页面 FontFace 初始化；入参不含扩展名，返回 Vite 管理的资源 URL。 */
export function loadWoff2(name: string) {
  return new URL(`../assets/woff2/${name}.woff2`, import.meta.url).href;
}

/** 加载 wav 音频 */
export function loadWav(name: string) {
  return new URL(`../assets/wav/${name}.wav`, import.meta.url).href;
}

/** 加载 mp3 音频 */
export function loadMp3(name: string) {
  return new URL(`../assets/mp3/${name}.mp3`, import.meta.url).href;
}

/** 非九点半游戏获胜时，从通用胜利音效中随机选择一个。 */
export function loadRandomWinAudio() {
  const sounds = ['multiplier_01', 'multiplier_02', 'success_01', 'success_02'];
  return loadMp3(sounds[Math.floor(Math.random() * sounds.length)]!);
}

/** 牌局会用到的音效资源，应用启动时统一预加载。 */
export const GAME_AUDIO_URLS = [
  loadWav('mode1_dealing_voice'),
  loadWav('mode1_reveal_voice'),
  loadWav('mode1_win_voice'),
  loadWav('mode1_lose_voice'),
  loadMp3('multiplier_01'),
  loadMp3('multiplier_02'),
  loadMp3('success_01'),
  loadMp3('success_02'),
  loadMp3('bull_bull_01'),
  loadMp3('failure_01'),
  loadMp3('pokerchips_bet'),
  loadMp3('pokerchips_loss'),
  loadMp3('win_01'),
];

/** 用户点击开始时用于解锁 Safari 音频权限的真实音频。 */
export const GAME_AUDIO_UNLOCK_URL = loadMp3('success_01');

/**
 * 【补充说明】牌桌类游戏的全屏绒布底：蓝色罩染 + 中央顶灯 + 绿绒纹理，九点半定稿后各牌桌共用。
 * 使用说明：绑在 niu-game-screen 的 :style 上，整个画面就是桌面；页首、牌局与底栏都直接压在上面。
 */
export function feltScreenStyle() {
  return {
    backgroundImage: `radial-gradient(ellipse 85% 55% at 50% 42%,rgba(70,140,190,.2),transparent 70%),linear-gradient(180deg,rgba(13,46,78,.8),rgba(5,22,40,.92)),url(${loadPng('nine_thirty_felt')})`,
    backgroundSize: 'auto, auto, cover',
    backgroundPosition: 'center',
  };
}
