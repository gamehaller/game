import type { SoundMode, SoundState } from '@/type';

export type GameAudioStage = 'dealing' | 'reveal' | 'settlement';
export type GameAudioOptions = {
  getSettings: () => SoundState;
  getComparison: () => number;
  speechLines: (mode: SoundMode) => { dealing: string; reveal: string; settlement: (comparison: number) => string };
  voiceAudio?: (mode: SoundMode, stage: GameAudioStage, comparison: number) => string | undefined;
  outcomeAudio?: (mode: SoundMode, comparison: number) => string | undefined;
  /** 指定游戏在所有音效模式下都优先播放 outcomeAudio。 */
  outcomeAudioInAllModes?: boolean;
};

type CachedAudio = HTMLAudioElement;

const audioCache = new Map<string, CachedAudio>();
let sharedAudioElement: HTMLAudioElement | null = null;

/** 注册应用壳层中的持久 audio 元素，避免路由切换时丢失 Safari 的播放授权。 */
export function setGameAudioElement(audio: HTMLAudioElement | null) {
  sharedAudioElement = audio;
}

function getCachedAudio(url: string) {
  const cachedAudio = audioCache.get(url);
  if (cachedAudio) return cachedAudio;

  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = url;
  audioCache.set(url, audio);
  audio.load();
  return audio;
}

/** 在应用启动阶段预加载音频，兼容部分移动 WebView 较晚才允许播放的问题。 */
export function preloadGameAudio(urls: string[]) {
  if (typeof window === 'undefined') return;
  urls.forEach(url => {
    if (url) getCachedAudio(url);
  });
}

/** 在用户点击开始时解锁 HTMLAudio，避免移动 WebView 拦截后续定时播放。 */
export async function unlockGameAudio(url: string, silent = false) {
  if (typeof window === 'undefined' || !url) return false;
  const audio = sharedAudioElement ?? getCachedAudio(url);
  audio.preload = 'auto';
  audio.src = url;
  audio.load();
  const previousVolume = audio.volume;
  if (silent) audio.volume = 0;
  try {
    // 点击会先解锁，紧接着开局又会停掉上一局声音；这次 pause 可能让第一次 play 以 AbortError 结束，再试一次。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await audio.play();
        audio.pause();
        audio.currentTime = 0;
        return true;
      } catch (error) {
        if (attempt === 0 && error instanceof DOMException && error.name === 'AbortError') continue;
        console.warn('[game-audio] unlock failed', {
          name: error instanceof DOMException ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
          src: audio.currentSrc || audio.src,
          readyState: audio.readyState,
          mediaError: audio.error?.code,
        });
        return false;
      }
    }
    return false;
  } finally {
    if (silent) audio.volume = previousVolume;
  }
}

/** 【补充说明】创建牌局音效控制器，隔离 Web Audio、循环配乐和语音播报副作用。 */
export function createGameAudioController(options: GameAudioOptions) {
  let audioContext: AudioContext | null = null;
  let ambientTimer: number | null = null;
  let voiceAudio: HTMLAudioElement | null = null;
  let activeMode: SoundMode = 'default1';
  let htmlAudioUnlocked = false;
  let audioUnlocking: Promise<boolean> | null = null;
  const effectAudios = new Set<CachedAudio>();

  /** 提前建立并加载音频元素，避免 WebView 在播放阶段才开始请求资源。 */
  function preloadAudio(urls: string[]) {
    preloadGameAudio(urls);
  }

  function unlockAudio(urls: string[], silent = false) {
    if (htmlAudioUnlocked) return Promise.resolve(true);
    if (!urls[0]) return Promise.resolve(false);
    if (audioUnlocking) return audioUnlocking;
    audioUnlocking = unlockGameAudio(urls[0], silent).then(unlocked => {
      htmlAudioUnlocked = unlocked;
      return unlocked;
    }).finally(() => { audioUnlocking = null; });
    return audioUnlocking;
  }

  function playAudio(url: string, volume: number) {
    const audio = sharedAudioElement ?? getCachedAudio(url);
    audio.pause();
    if (audio.src !== url) {
      audio.src = url;
      audio.load();
    }
    try {
      audio.currentTime = 0;
    } catch {
      // 某些 WebView 在媒体元数据尚未就绪时不允许设置 currentTime。
    }
    audio.volume = volume;
    voiceAudio = audio;
    void audio.play().catch(error => {
      console.warn('[game-audio] audio.play() failed', {
        name: error instanceof DOMException ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
        src: audio.currentSrc || audio.src,
        readyState: audio.readyState,
        mediaError: audio.error?.code,
      });
    });
  }

  function playTone(frequency: number, duration: number, delay = 0, volume = 0.06, type: OscillatorType = 'sine', channel: 'music' | 'effect' = 'effect') {
    const settings = options.getSettings();
    if (!audioContext || settings.muted || (channel === 'music' ? !settings.backgroundMusic : !settings.effects)) return;
    const startAt = audioContext.currentTime + delay;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, startAt);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.03);
  }

  /**
   * 一次性音效走各自的 audio 元素，而不是 playAudio 的共享元素：
   * 共享元素一次只能播一条，筹码声若占用它就会掐断结算音乐与人物语音。
   */
  function playEffect(url: string, volume: number) {
    const settings = options.getSettings();
    if (!url || settings.muted || !settings.effects) return;
    const audio = getCachedAudio(url);
    effectAudios.add(audio);
    try {
      audio.currentTime = 0;
    } catch {
      // 媒体元数据尚未就绪时不允许定位，直接播放即可。
    }
    audio.volume = volume;
    void audio.play().catch(() => {
      // 元素尚未取得播放权限时静默跳过，不影响牌局流程。
    });
  }

  /**
   * 在用户手势内以静音播一次再复位，为该元素取得播放权限。
   * iOS/WebView 只授权手势中触达过的元素，之后由轮询触发的音效才不会被拦截。
   */
  function primeEffect(url: string) {
    if (!url) return;
    const audio = getCachedAudio(url);
    audio.volume = 0;
    void audio.play().then(() => {
      audio.pause();
      try {
        audio.currentTime = 0;
      } catch {
        // 同上：元数据未就绪时忽略复位，授权已经取得。
      }
    }).catch(() => {
      // 解锁失败时后续播放自行跳过，不额外提示。
    });
  }

  function playAmbientPhrase() {
    const settings = options.getSettings();
    if (settings.muted || !settings.backgroundMusic || settings.mode === 'default2') return;
    const notes = [220, 261.63, 329.63, 392, 329.63, 293.66, 261.63, 329.63];
    playTone(73.42, 2.45, 0, 0.026, 'triangle', 'music');
    notes.forEach((note, index) => playTone(note, 0.22, index * 0.35, 0.018, 'sine', 'music'));
    playTone(146.83, 0.5, 0.7, 0.014, 'triangle', 'music');
    playTone(196, 0.5, 2.1, 0.014, 'triangle', 'music');
  }

  function ensureAudio() {
    if (!audioContext) {
      const audioWindow = window as Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };
      const AudioContextConstructor = window.AudioContext ?? audioWindow.webkitAudioContext;
      if (!AudioContextConstructor) return;
      audioContext = new AudioContextConstructor();
    }
    if (audioContext.state === 'suspended') void audioContext.resume();
  }

  function startAmbient() {
    const settings = options.getSettings();
    if (!audioContext || settings.muted || !settings.backgroundMusic || settings.mode === 'default2' || ambientTimer !== null) return;
    playAmbientPhrase();
    ambientTimer = window.setInterval(playAmbientPhrase, 2800);
  }

  function playCountdownSound(value: number) {
    if (options.getSettings().mode === 'default2') {
      playTone(value === 1 ? 196 : 146.83, 0.22, 0, 0.09, 'square');
      playTone(value === 1 ? 392 : 293.66, 0.18, 0.1, 0.045, 'triangle');
      return;
    }
    playTone(value === 1 ? 660 : 440, 0.16, 0, 0.075, 'square');
    playTone(value === 1 ? 990 : 660, 0.12, 0.08, 0.035, 'sine');
  }

  function playStageSound(stage: GameAudioStage) {
    const settings = options.getSettings();
    if (settings.muted || !settings.effects) return;
    if (stage === 'settlement' && (settings.mode === 'default2' || options.outcomeAudioInAllModes)) {
      const outcomeUrl = options.outcomeAudio?.(settings.mode, options.getComparison());
      if (outcomeUrl) {
        playAudio(outcomeUrl, 0.9);
        return;
      }
    }
    if (settings.mode === 'default2') {
      if (stage === 'dealing') {
        [0, 0.32, 0.64, 0.96, 1.28, 1.6].forEach(delay => {
          playTone(110, 0.12, delay, 0.06, 'square');
          playTone(220, 0.08, delay + 0.08, 0.035, 'triangle');
        });
      } else if (stage === 'reveal') {
        [146.83, 220, 293.66, 440].forEach((note, index) => playTone(note, 0.3, index * 0.13, 0.075, 'sawtooth'));
      } else {
        const comparison = options.getComparison();
        const notes = comparison === 0 ? [220, 196, 220] : comparison > 0 ? [220, 293.66, 369.99, 440] : [196, 174.61, 146.83];
        notes.forEach((note, index) => playTone(note, 0.34, index * 0.15, 0.08, 'triangle'));
      }
      return;
    }
    if (stage === 'dealing') {
      [0, 0.32, 0.64, 0.96, 1.28, 1.6].forEach(delay => playTone(150 + delay * 18, 0.1, delay, 0.045, 'triangle'));
      playTone(330, 0.22, 1.86, 0.05, 'sine');
    } else if (stage === 'reveal') {
      playTone(392, 0.18, 0, 0.05, 'triangle');
      playTone(523, 0.22, 0.16, 0.06, 'triangle');
      playTone(659, 0.3, 0.34, 0.07, 'sine');
    } else {
      const comparison = options.getComparison();
      const playerWon = comparison > 0;
      const notes = comparison === 0 ? [440, 440, 440] : playerWon ? [523, 659, 784, 1046] : [392, 349, 293];
      notes.forEach((note, index) => playTone(note, playerWon ? 0.28 : 0.34, index * 0.14, 0.06, 'triangle'));
      playTone(comparison === 0 ? 440 : playerWon ? 1318 : 220, 0.55, playerWon ? 0.48 : 0.42, 0.045, 'sine');
    }
  }

  function speakHeroLine(stage: GameAudioStage) {
    const settings = options.getSettings();
    if (settings.muted || !settings.effects) return;
    const comparison = options.getComparison();
    // 模式二使用整段音乐，不再播放分阶段人物语音；模式一保持原有语音流程。
    if (settings.mode === 'default2') return;
    const audioUrl = options.voiceAudio?.(settings.mode, stage, comparison);
    if (audioUrl) {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      playAudio(audioUrl, 0.86);
      return;
    }
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return;
    const speechLines = options.speechLines(settings.mode);
    const lines = { dealing: speechLines.dealing, reveal: speechLines.reveal, settlement: speechLines.settlement(comparison) };
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(lines[stage]);
    utterance.lang = 'zh-CN';
    utterance.rate = stage === 'settlement' ? 1.02 : 1.12;
    utterance.pitch = stage === 'settlement' && comparison > 0 ? 1.1 : 0.82;
    utterance.volume = 0.72;
    window.speechSynthesis.speak(utterance);
  }

  function stopAudio() {
    if (ambientTimer !== null) window.clearInterval(ambientTimer);
    ambientTimer = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    voiceAudio?.pause();
    sharedAudioElement?.pause();
    voiceAudio = null;
    stopEffects();
    void audioContext?.close();
    audioContext = null;
  }

  function stopEffects() {
    for (const audio of effectAudios) {
      audio.pause();
      try { audio.currentTime = 0; } catch { /* 元数据未就绪时保留暂停状态。 */ }
    }
  }

  /** 只停止上一局的结算/人物音频，保留背景氛围音。 */
  function stopTransientAudio() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    voiceAudio?.pause();
    sharedAudioElement?.pause();
    if (sharedAudioElement) {
      try {
        sharedAudioElement.currentTime = 0;
      } catch {
        // 媒体元数据未就绪时忽略重置位置，暂停动作仍然有效。
      }
    }
    voiceAudio = null;
  }

  function syncSettings() {
    const settings = options.getSettings();
    if (settings.muted || !settings.effects) stopEffects();
    if (settings.mode !== activeMode) {
      activeMode = settings.mode;
      if (ambientTimer !== null) window.clearInterval(ambientTimer);
      ambientTimer = null;
      if (audioContext && settings.backgroundMusic && !settings.muted) startAmbient();
    }
    if (!settings.backgroundMusic || settings.muted || settings.mode === 'default2') {
      if (ambientTimer !== null) window.clearInterval(ambientTimer);
      ambientTimer = null;
    } else if (audioContext) {
      startAmbient();
    }
    if ((!settings.effects || settings.muted) && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    if ((!settings.backgroundMusic && !settings.effects) || settings.muted) stopAudio();
    if (!settings.muted && (settings.backgroundMusic || settings.effects) && !audioContext) {
      ensureAudio();
      startAmbient();
    }
  }

  return { ensureAudio, preloadAudio, unlockAudio, startAmbient, playCountdownSound, playEffect, playStageSound, primeEffect, speakHeroLine, stopAudio, stopTransientAudio, syncSettings };
}
