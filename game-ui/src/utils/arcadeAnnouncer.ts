import type { ArcadeBonusMode, SoundState } from '@/type';
import { loadWav } from '@/utils/loadResource';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';

/** 【补充说明】播放随应用打包的中文报奖，结束后才回调跑灯；不用浏览器 TTS，移动端与离线环境保持相同声音。 */
export function createArcadeAnnouncer(getContext: () => AudioContext | null, getOutput: () => AudioNode | null, getSettings: () => SoundState) {
  const buffers = new Map<string, Promise<AudioBuffer | null>>();
  let source: AudioBufferSourceNode | null = null;
  let generation = 0;
  let timer: number | undefined;
  let continueAfterVoice: (() => void) | null = null;

  /** 缓存解码 Promise，首个用户手势后预载全部短语音，失败不阻止游戏。 */
  function load(mode: ArcadeBonusMode) {
    if (buffers.has(mode)) return buffers.get(mode)!;
    const context = getContext();
    if (!context) return Promise.resolve(null);
    const name = mode.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
    const task = fetch(loadWav(`arcade_voice_${name}`)).then(response => {
      if (!response.ok) throw new Error('Voice unavailable');
      return response.arrayBuffer();
    }).then(bytes => context.decodeAudioData(bytes)).catch(() => null);
    buffers.set(mode, task);
    return task;
  }

  /** 取消语音和过期回调，切路由或重新试听时不会启动旧局跑灯。 */
  function cancel() {
    generation++; window.clearTimeout(timer); continueAfterVoice = null;
    if (source) { source.onended = null; try { source.stop(); } catch { /* 已结束。 */ } source.disconnect(); source = null; }
  }

  /** 静音时立即跳过尚未播完的语音，继续该局；不会重播或重新抽奖。 */
  function skip() { const next = continueAfterVoice; cancel(); next?.(); }

  /** 语音失败、断网或音频设备异常最多等待5秒，避免游戏卡在播报阶段。 */
  function announce(mode: ArcadeBonusMode, done: () => void) {
    cancel();
    if (getSettings().muted || !getSettings().effects || !getContext()) { done(); return; }
    const version = generation;
    const complete = () => { if (version !== generation) return; cancel(); done(); };
    continueAfterVoice = done;
    timer = window.setTimeout(complete, 5000);
    void load(mode).then(buffer => {
      if (version !== generation) return;
      const context = getContext(), output = getOutput();
      if (!buffer || !context || !output) { complete(); return; }
      source = context.createBufferSource(); source.buffer = buffer; source.loop = false;
      source.connect(output); source.onended = complete; source.start();
    }).catch(complete);
  }

  return { announce, cancel, skip, preload: () => { for (const mode of Object.keys(ARCADE_PROGRAMS) as ArcadeBonusMode[]) void load(mode); } };
}
