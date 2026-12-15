import { defineStore } from 'pinia';
import type { SoundState } from '@/type';

const SOUND_STORAGE_KEY = 'niuniu:sound-settings';
const defaultSoundState: SoundState = { backgroundMusic: true, effects: true, muted: false, mode: 'default2' };

function loadSoundState(): SoundState {
  if (typeof window === 'undefined') return { ...defaultSoundState };
  try {
    const stored = JSON.parse(window.localStorage.getItem(SOUND_STORAGE_KEY) || 'null') as Partial<SoundState> | null;
    return {
      backgroundMusic: typeof stored?.backgroundMusic === 'boolean' ? stored.backgroundMusic : defaultSoundState.backgroundMusic,
      effects: typeof stored?.effects === 'boolean' ? stored.effects : defaultSoundState.effects,
      muted: typeof stored?.muted === 'boolean' ? stored.muted : defaultSoundState.muted,
      mode: stored?.mode === 'default2' ? 'default2' : defaultSoundState.mode,
    };
  } catch {
    return { ...defaultSoundState };
  }
}

function saveSoundState(state: SoundState) {
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 存储不可用时保留内存中的设置，不影响游戏声音控制。
  }
}

/**
 * 【补充说明】单人牌桌的本地声音偏好 store。
 *
 * 用途：跨首页、设置弹窗与单人牌桌共享声音开关。
 * 应用场景：`pop_components/soundSettings` 修改开关，`views/singlePlayer` 读取播放策略。
 * 使用说明：store 只保存状态与基础 `set_item`/`update_item`，音频副作用留在页面层。
 */
const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_sound_local_store`;

export const useSoundStore = defineStore(storeId, {
  state: loadSoundState,
  getters: {
    enabled: state => state.backgroundMusic || state.effects,
  },
  actions: {
    set_item<K extends keyof SoundState>(key: K, value: SoundState[K]) {
      this.$state[key] = value;
      saveSoundState(this.$state);
    },
    update_item(values: Partial<SoundState>) {
      Object.assign(this, values);
      saveSoundState(this.$state);
    },
  },
});
