import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useSimulationPointsStore, useSoundStore } from '@/store';
import type { ArcadeKind, ArcadeRecord, ArcadeBonusMode } from '@/type';
import { ARCADE_GAMES, ARCADE_HISTORY_LIMIT, ARCADE_LIMITS, FRUIT_LAYOUT_VERSION, FRUIT_ODDS_VERSION, arcadeConsecutiveCells, arcadeRandomInt, arcadeRecordPayout, drawArcadeOutcome, readArcadeHistory, settleArcadeBets, settleArcadeDoubleUp } from '@/utils/arcadeGames';
import { FRUIT_TRAIN } from '@/utils/arcadePrograms';
import { createArcadeAudio } from '@/utils/arcadeAudio';

/** 【补充说明】本地街机状态机：跑灯→播报→节目动画→结算。结果先原子入账，所有声音和动画只负责展示。 */
export function useArcadeGame(kind: ArcadeKind) {
  const definition = ARCADE_GAMES[kind];
  const points = useSimulationPointsStore();
  const sound = useSoundStore();
  const audio = createArcadeAudio(() => sound.$state);
  const bets = ref<Record<string, number>>({});
  const chip = ref<number>(ARCADE_LIMITS.chips[0]);
  const spinning = ref(false);
  const history = ref<ArcadeRecord[]>(readArcadeHistory(kind));
  const lastResult = ref<ArcadeRecord | null>(history.value[0] ?? null);
  const currentLayout = history.value[0]?.layoutVersion === FRUIT_LAYOUT_VERSION || kind === 'animal';
  const activeCell = ref(currentLayout ? history.value[0]?.winners[0] ?? -1 : -1);
  const litCells = ref<number[]>(currentLayout ? history.value[0]?.winners ?? [] : []);
  /** 【补充说明】火车行进中的整组灯，仅用于展示；与最终计奖灯分离，途经图案不会获得奖励。 */
  const movingCells = ref<number[]>([]);
  const phase = ref<'ready' | 'running' | 'announcing' | 'bonus' | 'done' | 'doubleUp'>(history.value.length ? 'done' : 'ready');
  const bonusMode = ref<ArcadeBonusMode | ''>('');
  const error = ref('');
  const lastBets = ref<Record<string, number>>(history.value[0]?.bets ?? {});
  const frozenBalance = ref(0);
  let timer: number | undefined;
  let disposed = false;
  const total = computed(() => Object.values(bets.value).reduce((sum, amount) => sum + amount, 0));
  /** 【补充说明】用途：计算结果区再次开局所需积分；使用场景：ArcadeGame按钮禁用态与playAgain；使用说明：优先使用当前注单，清空或刷新后回退到上局注单，只计算金额、不自动扣分。 */
  const replayStake = computed(() => total.value || Object.values(lastBets.value).reduce((sum, amount) => sum + amount, 0));
  const balance = computed(() => spinning.value ? frozenBalance.value : points.points);
  const canStart = computed(() => !spinning.value && total.value > 0 && total.value <= points.points);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const doubleUpStake = computed(() => kind === 'fruit' && lastResult.value && !lastResult.value.collected && (lastResult.value.doubleUps?.length ?? 0) < 3 ? arcadeRecordPayout(lastResult.value) : 0);

  /** 历史落盘只记录快照，绝不根据历史重新派发余额。 */
  function persist(rows: ArcadeRecord[]) {
    try { localStorage.setItem(`arcade:${kind}:history`, JSON.stringify(rows.slice(0, ARCADE_HISTORY_LIMIT))); } catch { /* 存储失败保留内存结果。 */ }
  }
  /** 延时回调统一检查卸载状态，避免离开路由后继续打点或结算音。 */
  function later(callback: () => void, delay: number) { timer = window.setTimeout(() => { if (!disposed) callback(); }, delay); }

  function addBet(id: string) {
    if (spinning.value || disposed) return;
    error.value = '';
    if ((bets.value[id] || 0) + chip.value > ARCADE_LIMITS.perSymbol) { error.value = '超过单项积分上限'; return; }
    if (total.value + chip.value > ARCADE_LIMITS.total) { error.value = '超过本局积分上限'; return; }
    if (total.value + chip.value > points.points) { error.value = '当前积分不足'; return; }
    audio.unlock(); audio.coin();
    bets.value = { ...bets.value, [id]: (bets.value[id] || 0) + chip.value };
  }
  function clearBets() { if (!spinning.value && !disposed) { bets.value = {}; error.value = ''; } }
  function repeatBets() {
    if (spinning.value || disposed) return;
    try { settleArcadeBets(kind, lastBets.value, { target: 0, winners: [0], mode: 'normal' }, points.points); bets.value = { ...lastBets.value }; error.value = ''; }
    catch (reason) { error.value = reason instanceof Error ? reason.message : '注单内容无效'; }
  }
  /** 【补充说明】用途：由结果区手动再开一局；使用场景：ArcadeGame再来一局按钮；使用说明：保留当前选择，无选择时恢复上局注单，再复用start一次开奖；余额不足、跑灯中或离页后不扣分。 */
  function playAgain() {
    if (spinning.value || disposed) return;
    if (replayStake.value > points.points) { error.value = '当前积分不足'; return; }
    if (!total.value) { repeatBets(); if (error.value) return; }
    start();
  }
  function refillPoints() { if (!spinning.value && !disposed && points.points < ARCADE_LIMITS.chips[0]) { points.set_item('points', 1000); error.value = ''; } }

  /** 【补充说明】语音和双汽笛后，整组灯绕盘并减速停到预先生成的奖格；每步一个车轮节拍，动画不重抽结果。 */
  function animateTrain(record: ArcadeRecord, finish: () => void) {
    const length = definition.cells.length;
    const steps = length * FRUIT_TRAIN.laps + (record.winners[0]! - record.target + length) % length;
    let step = 0;
    const tick = () => {
      const positions = arcadeConsecutiveCells(record.target + ++step, record.winners.length);
      movingCells.value = positions;
      activeCell.value = positions[positions.length - 1]!;
      const progress = step / steps;
      audio.trainTick(step, progress);
      if (step >= steps) {
        movingCells.value = []; litCells.value = record.winners;
        audio.stopLamp(); later(finish, 400); return;
      }
      later(tick, 48 + Math.max(0, (progress - .7) / .3) ** 2 * 180);
    };
    later(tick, FRUIT_TRAIN.introMs);
  }

  /** 报奖结束后再进行每个奖格的快速绕圈与打点；BAR基础奖保留，其余节目不会递归触发。 */
  function animateProgram(record: ArcadeRecord, finish: () => void) {
    if (disposed || record.mode === 'normal') return;
    const mode = record.mode;
    phase.value = 'bonus'; audio.bonus(mode);
    if (mode === 'train') { animateTrain(record, finish); return; }
    const length = definition.cells.length;
    let cursor = record.target;
    let count = mode === 'barShoot' ? 1 : 0;
    if (count) litCells.value = record.winners.slice(0, 1);
    const next = () => {
      if (count >= record.winners.length) { later(finish, 400); return; }
      const destination = record.winners[count]!;
      const steps = length + (destination - cursor + length) % length;
      let step = 0;
      const tick = () => {
        activeCell.value = (cursor + ++step) % length;
        if (step >= steps) {
          cursor = destination; count++;
          litCells.value = record.winners.slice(0, count);
          audio.bonusStep(mode, count); audio.stopLamp();
          later(next, 100); return;
        }
        audio.tick(step);
        later(tick, record.winners.length > 8 ? 10 : 16);
      };
      tick();
    };
    // 大满贯等多格节目仍逐格显示，但每圈提速，避免22格动画过长。
    later(next, mode === 'grandSlam' ? 1300 : 400);
  }

  /** 开始时一次生成完整注单与节目，先持久化积分；刷新或音频失败不会丢奖、重抽或重复派奖。 */
  /** 【补充说明】仅由玩家点击开启一局；局末不安排后续开局，离页后拒绝旧事件再次发牌。 */
  function start() {
    if (spinning.value || disposed) return;
    error.value = '';
    let record: ArcadeRecord;
    let settled: ReturnType<typeof settleArcadeBets>;
    try {
      const outcome = drawArcadeOutcome(kind);
      settled = settleArcadeBets(kind, bets.value, outcome, points.points);
      const id = crypto.randomUUID?.() ?? `${Date.now()}-${crypto.getRandomValues(new Uint32Array(1))[0]}`;
      record = { ...outcome, id, at: Date.now(), bets: { ...bets.value }, stake: settled.stake, payout: settled.payout, layoutVersion: kind === 'fruit' ? FRUIT_LAYOUT_VERSION : 1, ...(kind === 'fruit' ? { oddsVersion: FRUIT_ODDS_VERSION } : {}), cells: definition.cells.map(cell => ({ ...cell })) };
    } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作失败请重试'; return; }
    spinning.value = true; phase.value = 'running'; litCells.value = []; movingCells.value = []; bonusMode.value = '';
    frozenBalance.value = points.points - settled.stake;
    points.set_item('points', settled.balance);
    lastBets.value = { ...record.bets };
    const rows = [record, ...history.value.map(row => ({ ...row, collected: true }))].slice(0, ARCADE_HISTORY_LIMIT);
    persist(rows); audio.start();
    const finish = () => {
      if (disposed) return;
      activeCell.value = record.winners[record.winners.length - 1]!; litCells.value = record.winners; movingCells.value = [];
      history.value = rows; lastResult.value = record; phase.value = 'done'; spinning.value = false;
      audio.finish(record.payout, record.stake);
    };
    const runProgram = () => {
      if (record.mode === 'normal') { finish(); return; }
      phase.value = 'announcing'; bonusMode.value = record.mode;
      activeCell.value = record.target;
      audio.announce(record.mode, () => {
        if (disposed) return;
        if (reducedMotion.matches) { audio.bonus(record.mode); later(finish, record.mode === 'train' ? FRUIT_TRAIN.introMs + 350 : 350); }
        else animateProgram(record, finish);
      });
    };
    if (reducedMotion.matches) { later(runProgram, 250); return; }
    const length = definition.cells.length;
    const from = activeCell.value < 0 ? length - 1 : activeCell.value;
    const steps = length * 2 + (record.target - from + length) % length;
    let step = 0;
    const tick = () => {
      activeCell.value = (from + ++step) % length;
      if (step >= steps) { audio.stopLamp(); later(runProgram, 300); return; }
      const progress = step / steps;
      audio.tick(step, progress);
      later(tick, 32 + Math.max(0, (progress - .6) / .4) ** 2 * 230);
    };
    tick();
  }

  /** 主动收分只关闭本局比倍入口，奖励已经入账，不再加一次。 */
  function collect() {
    if (spinning.value || !lastResult.value || disposed) return;
    lastResult.value = { ...lastResult.value, collected: true };
    history.value = history.value.map(row => row.id === lastResult.value!.id ? lastResult.value! : row);
    persist(history.value);
  }
  /** 比倍先扣下已入账的奖励再计算返回；每局最多3次，输后不再允许以同笔奖励重试。 */
  function doubleUp(pick: 'big' | 'small') {
    if (spinning.value || !lastResult.value || doubleUpStake.value <= 0 || disposed) return;
    error.value = '';
    try {
      const stake = doubleUpStake.value, roll = arcadeRandomInt(12) + 1;
      const settled = settleArcadeDoubleUp(stake, pick, roll, points.points);
      const doubleUps = [...lastResult.value.doubleUps ?? [], { pick, roll, stake, payout: settled.payout }];
      const record = { ...lastResult.value, doubleUps, collected: settled.payout === 0 || doubleUps.length >= 3 };
      frozenBalance.value = points.points - stake; spinning.value = true; phase.value = 'doubleUp';
      points.set_item('points', settled.balance);
      lastResult.value = record; history.value = history.value.map(row => row.id === record.id ? record : row); persist(history.value);
      audio.start();
      later(() => { spinning.value = false; phase.value = 'done'; audio.finish(settled.payout, stake); }, 650);
    } catch (reason) { error.value = reason instanceof Error ? reason.message : '操作失败请重试'; }
  }

  function toggleMute() { sound.set_item('muted', !sound.muted); if (!sound.muted) audio.unlock(); audio.sync(); }
  function previewSound(name: Parameters<typeof audio.preview>[0]) { if (!spinning.value && !disposed) { sound.update_item({ muted: false, effects: true }); audio.preview(name); } }
  watch(() => [sound.muted, sound.effects, sound.backgroundMusic], () => audio.sync());
  onBeforeUnmount(() => { disposed = true; window.clearTimeout(timer); audio.dispose(); });
  return { definition, bets, chip, spinning, activeCell, litCells, movingCells, phase, bonusMode, error, history, lastResult, lastBets, total, replayStake, balance, canStart, sound, doubleUpStake, addBet, clearBets, repeatBets, playAgain, refillPoints, start, collect, doubleUp, toggleMute, previewSound };
}
