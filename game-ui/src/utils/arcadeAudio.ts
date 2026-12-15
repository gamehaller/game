import type { ArcadeOutcome, ArcadeBonusMode, SoundState } from '@/type';
import { createArcadeAnnouncer } from '@/utils/arcadeAnnouncer';
import { FRUIT_TRAIN } from '@/utils/arcadePrograms';

/** 【补充说明】单个老式声芯片音符：方波为主，支持音高滑动；不依赖浏览器语音或远程音频。 */
type ChipNote = { pitch: number; at?: number; length?: number; level?: number; wave?: OscillatorType; endPitch?: number };

/** 【补充说明】老水果机风格复刻：单声道方波、窄频扬声器、蒸汽噪声与分阶段报奖；不是原机录音。 */
export function createArcadeAudio(getSettings: () => SoundState) {
  let context: AudioContext | null = null;
  let effects: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let disposed = false;
  let roundActive = false;
  const sources = new Set<AudioScheduledSourceNode>();
  const announcer = createArcadeAnnouncer(() => context, () => effects, getSettings);

  /** 保留一次性声源；新局切断上一局报奖，卸载时同时释放旋律与噪声。 */
  function track(source: AudioScheduledSourceNode, nodes: AudioNode[]) {
    sources.add(source);
    source.onended = () => { sources.delete(source); source.disconnect(); nodes.forEach(node => node.disconnect()); };
  }

  /** 取消尚未播完或尚未开始的声音，不依赖淡出计时器，静音与离页立即生效。 */
  function cancel() {
    for (const source of sources) {
      try { source.stop(); } catch { /* 已结束的声源可以安全忽略。 */ }
    }
  }

  /** 方波短包络模拟老机台数字哔声；渐变音高用于投币回弹、停灯和汽笛。 */
  function tone(note: ChipNote) {
    const settings = getSettings();
    if (!context || disposed || settings.muted || !settings.effects) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + (note.at ?? 0);
    const length = note.length ?? .075;
    oscillator.type = note.wave ?? 'square';
    oscillator.frequency.setValueAtTime(note.pitch, start);
    if (note.endPitch) oscillator.frequency.exponentialRampToValueAtTime(note.endPitch, start + length);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(note.level ?? .16, start + .003);
    gain.gain.exponentialRampToValueAtTime(.0001, start + length);
    oscillator.connect(gain).connect(effects!);
    track(oscillator, [gain]);
    oscillator.start(start); oscillator.stop(start + length + .015);
  }

  /** 过滤后的白噪声模拟投币碰撞、火车蒸汽和车轮；噪声只影响音色，不参与游戏随机结果。 */
  function noise(at: number, length: number, frequency: number, level: number) {
    const settings = getSettings();
    if (!context || !noiseBuffer || disposed || settings.muted || !settings.effects) return;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const start = context.currentTime + at;
    source.buffer = noiseBuffer;
    filter.type = 'bandpass'; filter.frequency.value = frequency; filter.Q.value = .8;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + .003);
    gain.gain.exponentialRampToValueAtTime(.0001, start + length);
    source.connect(filter).connect(gain).connect(effects!);
    track(source, [filter, gain]);
    source.start(start); source.stop(start + length + .01);
  }

  /** MIDI 音阶固定节拍，方波主音配轻三角波泛音，避免原先柔和正弦提示音的感觉。 */
  function melody(notes: number[], beat: number, at = 0) {
    notes.forEach((midi, index) => {
      if (!midi) return;
      const pitch = 440 * 2 ** ((midi - 69) / 12);
      tone({ pitch, at: at + index * beat, length: beat * .78, level: .16 });
      tone({ pitch: pitch * .5, at: at + index * beat, length: beat * .7, wave: 'triangle', level: .09 });
    });
  }

  /** 设置变更只调整已有音效音量或停止声源，不自动启动旋律或重播结算。 */
  function sync() {
    if (!context || disposed) return;
    const settings = getSettings();
    effects!.gain.cancelScheduledValues(context.currentTime);
    effects!.gain.setValueAtTime(!settings.muted && settings.effects ? .65 : 0, context.currentTime);
    if (settings.muted || !settings.effects) { cancel(); announcer.skip(); }
  }

  /** 用户手势解锁并建立单声道小扬声器音色；不创建待机音乐循环，声音只由明确操作触发。 */
  function unlock() {
    if (disposed) return;
    try {
      if (!context) {
        const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Constructor) return;
        context = new Constructor();
        effects = context.createGain();
        const speaker = context.createBiquadFilter();
        const compressor = context.createDynamicsCompressor();
        speaker.type = 'lowpass'; speaker.frequency.value = 4200; speaker.Q.value = .6;
        compressor.threshold.value = -18; compressor.knee.value = 18; compressor.ratio.value = 4;
        effects.connect(speaker); speaker.connect(compressor).connect(context.destination);
        noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const samples = noiseBuffer.getChannelData(0);
        // 固定的噪声纹理可重复试听，与开奖用的 crypto 随机源完全分离。
        let state = 0x13579bdf;
        for (let index = 0; index < samples.length; index++) { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; samples[index] = state / 0x80000000 - 1; }
        sync();
        announcer.preload();
      }
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch { /* 浏览器不支持音频时保留完整游戏交互。 */ }
  }

  /** 开局短促上行电子音；切断上一局余音，每局音效独立。 */
  function start() {
    unlock(); announcer.cancel(); cancel(); roundActive = true; sync();
    melody([72, 79, 84], .055);
  }

  /** 跑灯每走一格发一个方波哔声，末段拉长；节拍由实际跑灯回调驱动，不另开音效循环。 */
  /** 【补充说明】同厂68M实机演示的跑灯窄带峰值约1.74–1.77kHz，改用固定1760Hz脉冲；视频为近似音色参照，不能认定为MA68K或四喜/结算原声：https://www.youtube.com/watch?v=jpPE9LLgHEs */
  function tick(index: number, progress = 0, at = 0) {
    tone({ pitch: 1760, at, length: progress > .8 ? .085 : .035, level: index % 2 ? .11 : .12 });
  }

  /** 最终停格的双音门铃，与开奖旋律分开，保留老机台减速后“叮”的落点。 */
  function stopLamp(at = 0) {
    tone({ pitch: 2093, at, length: .18, wave: 'triangle', level: .28 });
    tone({ pitch: 2637, at: at + .035, length: .15, wave: 'triangle', level: .14 });
  }

  /** 火车双汽笛：两路略失谐方波与高频蒸汽混合，再沿音高向下滑落。 */
  function whistle(at = 0) {
    for (const offset of [0, .34]) {
      tone({ pitch: 880, endPitch: 784, at: at + offset, length: .27, level: .14 });
      tone({ pitch: 1175, endPitch: 1046, at: at + offset, length: .27, level: .07, wave: 'triangle' });
      noise(at + offset, .23, 2400, .12);
    }
  }

  /** 【补充说明】火车每移动一步触发一次电子车轮两拍，减速时两拍间距变长；不设置独立循环，避免停灯后继续响。 */
  function trainTick(index: number, progress = 0, at = 0) {
    tone({ pitch: index % 2 ? 196 : 147, endPitch: 98, at, length: .035, level: .1 });
    noise(at, .018, 750, .16);
    tone({ pitch: 392, at: at + (progress > .8 ? .06 : .02), length: .018, level: .06 });
  }

  /** 不同节目使用不同报奖：火车先鸣笛，四喜用短旋律，大满贯用更长的上行礼乐。 */
  function bonus(mode: ArcadeOutcome['mode']) {
    if (mode === 'train') { whistle(); return; }
    if (mode === 'luckyLight') { melody([84, 86, 88, 91], .055); return; }
    if (mode === 'grandSlam') { melody([72, 76, 79, 84, 76, 79, 84, 88, 79, 84, 88, 91, 84, 88, 91, 96], .08); return; }
    if (['nineLamps', 'eightTreasures', 'fortune'].includes(mode)) { melody([76, 79, 84, 88, 91, 88, 84, 91], .08); return; }
    if (mode === 'bigFour') melody([72, 76, 79, 84, 0, 84, 83, 84], .11);
    else melody([79, 84, 79, 88, 84, 79, 84, 88], .09);
  }

  /** 特殊奖每亮一格同步播音；车轮两拍蒸汽与格子节拍对应，而不是沿用普通跑灯声。 */
  function bonusStep(mode: ArcadeOutcome['mode'], index: number, at = 0) {
    if (mode === 'train') {
      trainTick(index, 0, at);
    } else if (mode === 'grandSlam') tone({ pitch: 1046 * 2 ** ((index % 8) / 12), at, length: .055, level: .1 });
    else melody([mode === 'bigFour' ? 84 : 79, 88 + index % 3], .055, at);
  }

  /** 积分到账时播放电子数币声；零返回、部分返回、净赢分别反馈，最多16拍避免大额长时间响铃。 */
  function finish(payout: number, stake: number) {
    roundActive = false;
    cancel();
    sync();
    if (!payout) { melody([64, 60, 55], .09); return; }
    const count = Math.min(16, Math.max(4, Math.ceil(payout / Math.max(stake, 1)) + 3));
    for (let index = 0; index < count; index++) {
      tone({ pitch: index % 2 ? 2637 : 2093, at: index * .065, length: .04, level: .12 });
    }
    melody(payout > stake ? [79, 84, 88, 91, 96] : [79, 84], .09, count * .065 + .08);
  }

  /** 机台投币回弹：金属短噪声配滑音，和普通电子菜单确认声区分。 */
  function coin() {
    noise(0, .025, 3500, .12);
    tone({ pitch: 2093, endPitch: 3136, length: .065, level: .16 });
    tone({ pitch: 3136, endPitch: 2093, at: .07, length: .12, wave: 'triangle', level: .24 });
  }

  /** 试听使用与游戏相同的音效，不生成结果也不修改积分；重按/开局立即切断上一段。 */
  function preview(name: 'coin' | 'running' | ArcadeBonusMode | 'payout') {
    if (roundActive || disposed) return;
    unlock(); announcer.cancel(); cancel(); sync();
    if (name === 'coin') { coin(); return; }
    if (name === 'payout') { finish(200, 10); return; }
    if (name === 'running') {
      let at = 0;
      for (let index = 0; index < 24; index++) { tick(index, index / 24, at); at += .035 + (index / 24) ** 4 * .22; }
      stopLamp(at); return;
    }
    announcer.announce(name, () => {
    if (disposed) return;
    bonus(name);
    if (name === 'luckyLight' || name === 'barShoot') {
      for (let index = 0; index < 24; index++) tick(index, 0, .3 + index * .032);
      stopLamp(.3 + 24 * .032); return;
    }
    // 试听与正式节目保持灯数一致；火车固定3节，双汽笛结束后才开始车轮节拍。
    const count = { train: FRUIT_TRAIN.lights, smallFour: 4, bigFour: 4, bigThree: 3, smallThree: 3, scatter: 5, sixLuck: 6, fourSeas: 4, eightTreasures: 8, nineLamps: 9, smallSlam: 8, fortune: 8, lightning: 1, grandSlam: 22 }[name];
    const begin = name === 'train' ? FRUIT_TRAIN.introMs / 1000 : name === 'grandSlam' ? 1.4 : .85;
    for (let index = 0; index < count; index++) bonusStep(name, index + 1, begin + index * (name === 'train' ? .16 : name === 'grandSlam' ? .065 : .18));
    if (name === 'train') stopLamp(begin + count * .16);
    });
  }

  /** 页面离开或测试销毁时释放所有一次性声源，禁止跨路由继续播报。 */
  function dispose() {
    disposed = true; announcer.cancel(); cancel();
    void context?.close().catch(() => {});
    context = null; effects = null; noiseBuffer = null;
  }

  return {
    unlock, sync, start, tick, trainTick, stopLamp, bonus, bonusStep, finish, coin, preview, dispose,
    announce: (mode: ArcadeBonusMode, done: () => void) => announcer.announce(mode, done),
  };
}
