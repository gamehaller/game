import { netPayout, readRakeBpsOf } from '@/web3/houseRake';
import { computed, markRaw, onBeforeUnmount, onMounted, reactive, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { useSoundStore, useWeb3WalletStore } from '@/store';
import type { RpsTokenInfo } from '@/type';
import type { ArcadeBonusMode, ArcadeCell } from '@/type/arcade';
import type { FruitLimits, FruitOdds, FruitPreview, FruitSpin } from '@/type/fruitMachine';
import { FM_PHASE, FRUIT_SYMBOL_IDS } from '@/type/fruitMachine';
import { getRpsStakeTokens } from '@/web3/rps/config';
import { getRpsTokenBalanceWei, resolveRpsToken } from '@/web3/rps/contract';
import { getGameReader } from '@/web3/reader';
import { wallet, restoreWalletAccount } from '@/web3/wallet';
import { ensureGameAllowance } from '@/web3/approval';
import { show_popup } from '@/pop_components';
import { formatStake } from '@/web3/houseGame/rules';
import { tableSettleTaskKey } from '@/web3/tableRound';
import { SignatureRefusedError, type ShadowWallet, type ShadowWalletState } from '@/web3/shadowWallet';
import { ARCADE_GAMES, arcadeConsecutiveCells } from '@/utils/arcadeGames';
import { FRUIT_TRAIN } from '@/utils/arcadePrograms';
import { createArcadeAudio } from '@/utils/arcadeAudio';
import { FRUIT_GAME_ABI } from '@/web3/fruitMachine/abi';
import { getFruitRouter } from '@/web3/fruitMachine/config';
import {
  fetchFruitBoard, fetchFruitLimits, fetchFruitOdds, fruitBalanceRouteBlocker, fruitModeOf,
  fruitBalanceReady, fruitNeedsDelegateFix, fruitSpinIdFromReceipt, getFruitGame, litCellsOf,
  normalizeFruitPreview, normalizeFruitSpin,
} from '@/web3/fruitMachine/contract';
import { resolveFruitErrorKey } from '@/web3/fruitMachine/errors';
import { ensureFruitShadowWallet, fruitGasPerSpin, getFruitShadowWallet } from '@/web3/fruitMachine/shadow';
import { loadFruitSpinIds, rememberFruitSpinId } from '@/web3/fruitMachine/rounds';
import { createSettledRounds, SETTLED_LIMIT, settledRoundKey } from '@/web3/settledRounds';

/**
 * 已结算的转盘：合约结算时一次写定结果与派彩，之后没有函数会再改。两个读取可能落在不同区块，都说结算了才算。
 * 误把待结算的转盘当成已结算，就不会再排自动结算，押注会被没收，所以这个条件不可以放宽；下注区块的 hash 期限前后也不信任。
 */
const settledSpins = createSettledRounds<{ parsed: FruitSpin; view: FruitPreview }>(
  ({ parsed, view }) => parsed.status === 2 && view.phase === FM_PHASE.Settled,
  SETTLED_LIMIT, ({ parsed }) => parsed.spinBlock,
);

/** `spin` / `spinFor` 会顺手结算最多 2 笔旧转盘，估出来的 gas 之后可能还会多用一点。 */
const SPIN_GAS_HEADROOM = 300_000;
/** 转盘结果已经算好了，但要等跑灯停下才显示；这些是动画的节奏。 */
const LAMP_STEP_MS = 32;
const LAMP_LAPS = 2;

/**
 * 【补充说明】经典水果机 V2 的页面状态机（链上版）。
 *
 * 用途：盘面、押注限制、开奖与派彩全部来自链上；原本的跑灯、报奖与音效照旧，
 *   只是随机数来源换成下注交易所在区块的 hash。
 * 使用场景：`views/fruitMachine`。
 * 使用说明：
 *   - 押注是 8 个金额（苹果…BAR），`stake = Σ bets`；送出前要查单一图案上限、合计上下限，
 *     还要用 `worstCase(bets)` 比对庄家资金（只押 BAR 时最差是押注的 200 倍）。
 *   - 两条路：充值到**游戏余额**后由游戏钱包送 `spinFor`（不跳钱包，派彩记回余额），
 *     否则主钱包送 `spin`（派彩转进主钱包）。`canPlay` 为 false 时两条路都走不通。
 *   - 结果在 receipt 回来时就能用 `computeResult(blockHash, id)` 算出来播动画，最终以 `getSpin` 为准。
 *   - 派彩要有人送结算（游戏钱包自动送 `settleSpins`）；区块 hash 过期就判输、押注归庄家。
 *   - **比倍（猜大小）不上链**，所以没有这个入口。
 */
export function useFruitMachine() {
  const { t, te } = useI18n();
  const store = useWeb3WalletStore();
  const sound = useSoundStore();
  const audio = createArcadeAudio(() => sound.$state);
  const definition = ARCADE_GAMES.fruit;

  const state = reactive({
    tokens: getRpsStakeTokens(),
    token: ethers.constants.AddressZero,
    tokenInfo: null as RpsTokenInfo | null,
    tokenBalances: {} as Record<string, string | null>,
    /** 盘面：链上 `board()` 的 24 格；读不到时先用本机那张表画，避免空盘。 */
    cells: definition.cells.map(cell => ({ ...cell })) as ArcadeCell[],
    limits: {
      allowed: false, paused: false, canPlay: true, minStake: '0', maxStakeCap: '0',
      maxSymbolStake: '0', available: '0', balance: '0', delegate: ethers.constants.AddressZero, rakeBps: 0,
    } as FruitLimits,
    odds: null as FruitOdds | null,
    /** 每个图案押多少（人读的字串）。 */
    bets: {} as Record<string, string>,
    /** 目前选中的面额。 */
    chip: '1',
    /** 送出前算好的原因；null = 可以送。 */
    blocker: '',
    spinning: false,
    phase: 'ready' as 'ready' | 'running' | 'announcing' | 'bonus' | 'done',
    bonusMode: '' as '' | ArcadeBonusMode,
    activeCell: -1,
    litCells: [] as number[],
    movingCells: [] as number[],
    /** 刚转完的那一转（跑灯停下后才显示）。 */
    last: null as null | { id: string; mode: number; target: number; lit: number; payout: string; stake: string; token: string; fromBalance: boolean },
    /** 未结算的转盘：有的话关页要提醒。 */
    pending: [] as string[],
    history: [] as Array<{ id: string; stake: string; payout: string; token: string; mode: number; target: number; lit: number; settled: boolean; forfeited: boolean; fromBalance: boolean }>,
    /** 每一转的押注（给「重复上局」用）；键是转盘编号。 */
    historyBets: {} as Record<string, Record<string, string>>,
    /**
     * 游戏钱包的余额够不够送一转。
     * 使用说明：待办的 `blocked` 要等一笔交易因余额不足失败才会变 true，在那之前
     *   余额可能已经不够一转；预设 true，等读到预算再修正，免得一进页就先喊不足。
     */
    gasEnough: true,
    /** 自动转：只走游戏余额那条路，不会一直跳钱包。 */
    autoRunning: false,
    autoCount: 0,
    autoStopReason: '',
    busy: false,
    loading: true,
    error: '',
    shadow: null as ShadowWalletState | null,
    signatureRefused: false,
  });

  let stopped = false;
  let generation = 0;
  let polling = false;
  let lastPollAt = 0;
  let lastLimitsAt = 0;
  let pollTimer: number | undefined;
  let lampTimer: number | undefined;
  let shadowUnsubscribe: (() => void) | undefined;
  /** 同一个区块的两转彼此无法顺手结算，所以每个区块最多一转。 */
  let lastSpinBlock = 0;
  let autoStopRequested = false;
  const shadowWallet = shallowRef<ShadowWallet | null>(null);
  const reducedMotion = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  const account = computed(() => store.walletAddress);
  const decimals = computed(() => state.tokenInfo?.decimals ?? 18);
  const unit = computed(() => state.tokenInfo?.symbol || state.tokens.find(item => item.address.toLowerCase() === state.token.toLowerCase())?.label || 'TOKEN');
  const totalWei = computed(() => FRUIT_SYMBOL_IDS.reduce(
    (sum, id) => sum.add(parseAmount(state.bets[id])), ethers.constants.Zero,
  ));
  const totalText = computed(() => formatStake(totalWei.value, decimals.value));
  const gameBalanceText = computed(() => formatStake(state.limits.balance, decimals.value));
  /**
   * 【补充说明】游戏余额那条路为什么走不通（`''` = 走得通）。
   *
   * 使用说明：余额、授权、游戏手续费是三件**不同**的事，一定要分开讲：
   *   玩家看着 93 个代币的余额却被告知「余额不足」，就会以为是我们算错了。
   *   `delegate` 是 0（用 `setDelegate(0)` 撤销过、充值时没带 delegate、或余额来自
   *   `PayoutDeferred` 的退款）也算**没有授权**，不是余额问题——而且这种情况只要送一笔
   *   `setDelegate` 就好，所以要让「重新授权」按钮出得来，不能变成没有出路的死胡同。
   */
  const balanceRouteBlocker = computed(() => fruitBalanceRouteBlocker({
    shadowAddress: shadowWallet.value?.address ?? null,
    blocked: Boolean(state.shadow?.blocked) || !state.gasEnough,
    delegate: state.limits.delegate,
    balance: state.limits.balance,
    stake: totalWei.value,
  }));
  /** 游戏余额那条路能不能走（不跳钱包）：余额够、delegate 是这把游戏钱包、手续费够。 */
  const canSpinFromBalance = computed(() => !balanceRouteBlocker.value);
  /** 游戏余额那条路除了手续费之外都备妥了：这时该先补一次手续费，而不是退回主钱包。 */
  const balanceReady = computed(() => fruitBalanceReady({
    shadowAddress: shadowWallet.value?.address ?? null,
    delegate: state.limits.delegate,
    balance: state.limits.balance,
    stake: totalWei.value,
  }));
  /**
   * 【补充说明】有游戏余额，但授权对不上这把游戏钱包：一笔 `setDelegate` 改回来。
   *
   * 使用说明：**一定要先有余额**才显示。横幅讲的是「游戏余额授权给了别人」，
   *   刚连上钱包、还没充值过的玩家 `delegateOf` 本来就是 0，这时提醒他去授权是纯噪音：
   *   没有余额可花，而且 `deposit` 本身就会把 delegate 设成这把游戏钱包。
   *   delegate 是 0 但有余额（撤销过、充值时没带 delegate、或余额来自 PayoutDeferred
   *   的退款）仍要显示，否则那笔钱只能提领、花不掉。
   */
  const delegateMismatch = computed(() => fruitNeedsDelegateFix({
    shadowAddress: shadowWallet.value?.address ?? null,
    delegate: state.limits.delegate,
    balance: state.limits.balance,
  }));
  const canStart = computed(() => !state.spinning && !state.busy && !store.paying && !state.loading
    && !state.autoRunning && !state.blocker && totalWei.value.gt(0));
  /**
   * 【补充说明】「再来一次」这一转会押多少。
   * 使用说明：一律看上一转的注单（按钮用的就是那一组），下方押注区被清掉或改过都不影响。
   */
  const replayWei = computed(() => {
    const bets = state.last ? state.historyBets[state.last.id] : undefined;
    if (!bets) return ethers.constants.Zero;
    return FRUIT_SYMBOL_IDS.reduce((sum, id) => sum.add(parseAmount(bets[id])), ethers.constants.Zero);
  });
  /** 结果区的「再来一次」能不能按：有上一转可重来，而且没有别的拦阻。 */
  const canReplay = computed(() => !state.spinning && !state.busy && !store.paying
    && !state.autoRunning && replayWei.value.gt(0));
  const canAuto = computed(() => !state.spinning && !state.busy && !store.paying && !state.blocker && canSpinFromBalance.value);

  function parseAmount(value: string | undefined): ethers.BigNumber {
    try { return ethers.utils.parseUnits(String(value ?? '0').trim() || '0', decimals.value); }
    catch { return ethers.constants.Zero; }
  }
  function betsArray(): ethers.BigNumber[] {
    return FRUIT_SYMBOL_IDS.map(id => parseAmount(state.bets[id]));
  }

  function notify(message: string) {
    void show_popup('toastNotice', {
      props: { message: te(message) ? t(message) : message },
      ui: {
        mode: 'bottom', overlay: { closeOnClick: false, class: 'pointer-events-none bg-transparent' },
        header: { visible: false }, closeButton: { visible: false },
        panel: { class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827' },
      },
    });
  }

  async function run(action: () => Promise<string | void>): Promise<boolean> {
    if (state.busy || store.paying) return false;
    const version = generation;
    state.busy = true;
    try {
      const message = await action();
      if (!stopped && version === generation && message) notify(message);
      await poll(true);
      return true;
    } catch (error) {
      if (!stopped && version === generation) notify(resolveFruitErrorKey(error));
      await poll(true);
      return false;
    } finally { state.busy = false; }
  }

  // ---------- 下注区 ----------

  function addBet(id: string) {
    if (state.spinning || state.autoRunning) return;
    const cap = ethers.BigNumber.from(state.limits.maxSymbolStake);
    const next = parseAmount(state.bets[id]).add(parseAmount(state.chip));
    // 超过单一图案上限就截到上限并提示，而不是等交易 revert。
    const capped = !cap.isZero() && next.gt(cap) ? cap : next;
    if (!cap.isZero() && next.gt(cap)) notify('单一图案超过上限');
    audio.unlock();
    audio.coin();
    state.bets = { ...state.bets, [id]: formatStake(capped, decimals.value) };
  }
  function clearBets() { if (!state.spinning && !state.autoRunning) state.bets = {}; }
  function repeatBets() {
    if (state.spinning || state.autoRunning) return;
    const last = state.history[0];
    if (!last) return;
    const spin = state.historyBets[last.id];
    if (spin) state.bets = { ...spin };
  }

  /**
   * 【补充说明】送出前的全部检查，把原因写在「开始」旁边而不是等 revert。
   * 使用说明：每次押注变动与每次轮询都重算；`worstCase` 要打一次链上纯函数。
   */
  /** 目前 state.limits 是哪个「代币:帐号」读回来的；换代币或帐号后对不上，就当作还在载入。 */
  let limitsKey = '';
  async function recheck(): Promise<void> {
    const limits = state.limits;
    const stake = totalWei.value;
    if (!account.value) { state.blocker = ''; return; }
    if (!limits.canPlay) { state.blocker = '此账号暂时不能玩这款游戏'; return; }
    // 这个代币 / 帐号的上下限还没读回来：预设 allowed 是 false，别把「还在载入」说成「代币不开放」。
    if (limitsKey !== `${state.token}:${account.value}`.toLowerCase()) { state.blocker = '请等待游戏加载完成'; return; }
    if (!limits.allowed || limits.paused) { state.blocker = limits.paused ? '游戏暂停中' : '此代币不开放'; return; }
    if (stake.isZero()) { state.blocker = '请先押注'; return; }
    const cap = ethers.BigNumber.from(limits.maxSymbolStake);
    const over = FRUIT_SYMBOL_IDS.find(id => !cap.isZero() && parseAmount(state.bets[id]).gt(cap));
    if (over) { state.blocker = '单一图案超过上限'; return; }
    if (stake.lt(limits.minStake)) { state.blocker = '低于最低押注'; return; }
    const total = ethers.BigNumber.from(limits.maxStakeCap);
    if (!total.isZero() && stake.gt(total)) { state.blocker = '超过单局上限'; return; }
    try {
      const worst: ethers.BigNumber = await getFruitGame().worstCase(betsArray());
      const need = worst.sub(stake);
      state.blocker = ethers.BigNumber.from(limits.available).lt(need) ? '庄家可赔付额度不足，请降低押注（特别是BAR）' : '';
    } catch { state.blocker = ''; }
  }

  // ---------- 跑灯动画 ----------

  function later(callback: () => void, delay: number) {
    lampTimer = window.setTimeout(() => { if (!stopped) callback(); }, delay);
  }
  function clearLamps() { if (lampTimer !== undefined) window.clearTimeout(lampTimer); lampTimer = undefined; }

  /**
   * 【补充说明】跑灯：转两圈半停在 `target`，再依序点亮 `lit` 的格子。
   * 使用说明：结果已经由链上算好，动画**不会**改变它；灯停下来之前不显示结果。
   *   这份与本地试玩版（`useArcadeGame`）是同一套编排，只是数据来自链上。
   */
  function playLamps(result: { mode: number; target: number; lit: number }, finish: () => void) {
    const winners = litCellsOf(result.lit);
    const mode = fruitModeOf(result.mode);
    const length = state.cells.length;
    const settle = () => {
      state.activeCell = winners[winners.length - 1] ?? result.target;
      state.litCells = winners;
      state.movingCells = [];
      finish();
    };
    const runProgram = () => {
      if (mode === 'normal') { settle(); return; }
      state.phase = 'announcing';
      state.bonusMode = mode;
      state.activeCell = result.target;
      audio.announce(mode, () => {
        if (stopped) return;
        if (reducedMotion.matches) { audio.bonus(mode); later(settle, mode === 'train' ? FRUIT_TRAIN.introMs + 350 : 350); return; }
        state.phase = 'bonus';
        audio.bonus(mode);
        if (mode === 'train') { animateTrain(result.target, winners, settle); return; }
        animateSteps(result.target, winners, mode, settle);
      });
    };
    if (reducedMotion.matches) { later(runProgram, 250); return; }
    const from = state.activeCell < 0 ? length - 1 : state.activeCell;
    const steps = length * LAMP_LAPS + (result.target - from + length) % length;
    let step = 0;
    const tick = () => {
      state.activeCell = (from + ++step) % length;
      if (step >= steps) { audio.stopLamp(); later(runProgram, 300); return; }
      const progress = step / steps;
      audio.tick(step, progress);
      later(tick, LAMP_STEP_MS + Math.max(0, (progress - .6) / .4) ** 2 * 230);
    };
    tick();
  }

  /** 开火车：3 盏灯成串绕盘移动，减速后一起停在最终的灯组。 */
  function animateTrain(target: number, winners: number[], finish: () => void) {
    const length = state.cells.length;
    const steps = length * FRUIT_TRAIN.laps + ((winners[0] ?? target) - target + length) % length;
    let step = 0;
    const tick = () => {
      const positions = arcadeConsecutiveCells(target + ++step, winners.length);
      state.movingCells = positions;
      state.activeCell = positions[positions.length - 1]!;
      const progress = step / steps;
      audio.trainTick(step, progress);
      if (step >= steps) {
        state.movingCells = [];
        state.litCells = winners;
        audio.stopLamp();
        later(finish, 400);
        return;
      }
      later(tick, 48 + Math.max(0, (progress - .7) / .3) ** 2 * 180);
    };
    later(tick, FRUIT_TRAIN.introMs);
  }

  /** 其他节目：逐格快速绕圈并打点点亮。 */
  function animateSteps(target: number, winners: number[], mode: ArcadeBonusMode, finish: () => void) {
    const length = state.cells.length;
    let cursor = target;
    let count = mode === 'barShoot' ? 1 : 0;
    if (count) state.litCells = winners.slice(0, 1);
    const next = () => {
      if (count >= winners.length) { later(finish, 400); return; }
      const destination = winners[count]!;
      const steps = length + (destination - cursor + length) % length;
      let step = 0;
      const tick = () => {
        state.activeCell = (cursor + ++step) % length;
        if (step >= steps) {
          cursor = destination;
          count += 1;
          state.litCells = winners.slice(0, count);
          audio.bonusStep(mode, count);
          audio.stopLamp();
          later(next, 100);
          return;
        }
        audio.tick(step);
        later(tick, winners.length > 8 ? 10 : 16);
      };
      tick();
    };
    // 大满贯等多格节目仍逐格显示，但先多等一会儿让报奖说完。
    later(next, mode === 'grandSlam' ? 1300 : 400);
  }

  // ---------- 轮询 ----------

  async function poll(force = false): Promise<void> {
    if (polling || stopped) return;
    polling = true;
    lastPollAt = Date.now();
    const version = generation;
    const owner = account.value;
    const tokenAddress = state.token;
    const valid = () => !stopped && version === generation && owner === account.value && tokenAddress === state.token;
    try {
      const reader = getGameReader();
      if (force || Date.now() - lastLimitsAt >= 5_000) {
        const [limits, info] = await Promise.all([
          fetchFruitLimits(tokenAddress, owner),
          resolveRpsToken(tokenAddress, reader),
        ]);
        if (!valid()) return;
        state.limits = limits;
        limitsKey = `${tokenAddress}:${owner}`.toLowerCase();
        state.tokenInfo = info;
        lastLimitsAt = Date.now();
        const shadow = getFruitShadowWallet(owner);
        if (shadow) {
          // 读失败不当成不足：宁可照常送，也不要凭读不到就把玩家挡在余额那条路外。
          state.gasEnough = await shadow.budget(fruitGasPerSpin()).then(b => b.enough).catch(() => true);
          if (!valid()) return;
        }
        if (owner) {
          const entries = await Promise.all(state.tokens.map(async (token) => {
            const key = token.address.toLowerCase();
            const tokenInfo = key === tokenAddress.toLowerCase() ? info : await resolveRpsToken(token.address, reader).catch(() => null);
            if (!tokenInfo) return [key, null] as const;
            const balance = await getRpsTokenBalanceWei(tokenInfo, owner)
              .then(amount => formatStake(amount, tokenInfo.decimals))
              .catch(() => null);
            return [key, balance] as const;
          }));
          if (!valid()) return;
          state.tokenBalances = { ...state.tokenBalances, ...Object.fromEntries(entries) };
        }
        await recheck();
      }
      await refreshHistory(owner, valid);
      if (valid()) { state.error = ''; state.loading = false; }
    } catch (error) {
      if (valid()) { state.error = resolveFruitErrorKey(error); state.loading = false; }
    } finally { polling = false; }
  }

  /** 记录与待结算：本机只记编号，结果一律回链上读；已结算的转盘确认后隔十几秒才重读一次。 */
  async function refreshHistory(owner: string | null, valid: () => boolean): Promise<void> {
    const ids = loadFruitSpinIds(owner).slice(0, 20);
    if (!ids.length) { state.history = []; state.pending = []; return; }
    const game = getFruitGame();
    const rows = await Promise.all(ids.map(async id => {
      try {
        const { parsed, view } = await settledSpins.read(settledRoundKey(game.address, id, owner ?? ''), async () => {
          const [spin, preview] = await Promise.all([game.getSpin(id), game.previewSpin(id)]);
          return { parsed: normalizeFruitSpin(spin), view: normalizeFruitPreview(preview) };
        });
        return { id, parsed, phase: view.phase, preview: view };
      } catch { return null; }
    }));
    if (!valid()) return;
    const found = rows.filter((row): row is NonNullable<typeof row> => Boolean(row));
    state.history = found.map(row => ({
      id: row.id,
      stake: row.parsed.stake,
      // 还没结算时用 previewSpin 的派彩预览，结算后换成链上写定的值。
      payout: row.phase === FM_PHASE.Settled ? row.parsed.payout : row.preview.payout,
      token: row.parsed.token,
      mode: row.phase === FM_PHASE.Settled ? row.parsed.mode : row.preview.mode,
      target: row.phase === FM_PHASE.Settled ? row.parsed.target : row.preview.target,
      lit: row.phase === FM_PHASE.Settled ? row.parsed.lit : row.preview.lit,
      settled: row.phase === FM_PHASE.Settled,
      forfeited: row.parsed.forfeited,
      fromBalance: row.parsed.fromBalance,
    }));
    // 只记有押的水果：链上 bets 是 8 格全列（没押的是 0），整组照抄进 state.bets 的话，
    // 「重复上局 / 再来一次」会让每个水果都亮起来、标着 0。
    state.historyBets = Object.fromEntries(found.map(row => [row.id, Object.fromEntries(
      FRUIT_SYMBOL_IDS.flatMap((id, index) => {
        const amount = ethers.BigNumber.from(row.parsed.bets[index] ?? 0);
        return amount.gt(0) ? [[id, formatStake(amount, decimals.value)]] : [];
      }),
    )]));
    state.pending = found.filter(row => row.phase !== FM_PHASE.Settled).map(row => row.id);
    // 未结算的转盘每轮都重新排进待办，IndexedDB 被清掉也能补回来。
    if (owner) for (const id of state.pending) enqueueSettle(owner, id);
  }

  function enqueueSettle(owner: string, id: string): void {
    const shadow = getFruitShadowWallet(owner);
    if (!shadow) return;
    shadow.enqueue({ key: tableSettleTaskKey(id), kind: 'settle', args: { id } });
    void shadow.pump();
  }

  // ---------- 游戏钱包 ----------

  async function attachShadow(owner: string, silent: boolean): Promise<void> {
    try {
      const shadow = await ensureFruitShadowWallet(owner);
      state.signatureRefused = false;
      shadowWallet.value = markRaw(shadow);
      shadowUnsubscribe?.();
      shadowUnsubscribe = shadow.onChange(next => { state.shadow = next; });
    } catch (error) {
      if (error instanceof SignatureRefusedError) {
        state.signatureRefused = true;
        state.shadow = null;
        shadowWallet.value = null;
        if (!silent) notify('需要签章才能建立游戏钱包');
        return;
      }
      if (!silent) notify(resolveFruitErrorKey(error));
    }
  }

  async function connect() {
    return run(async () => {
      const owner = await wallet.requestAccounts();
      await attachShadow(owner, false);
      if (!stopped) notify('钱包已连接');
    });
  }

  async function signShadow() {
    return run(async () => {
      const owner = account.value;
      if (!owner) throw new Error('请先连接钱包');
      await attachShadow(owner, false);
    });
  }

  // ---------- 游戏余额 ----------

  /** 充值到游戏余额，并把这把游戏钱包设成 delegate。 */
  async function deposit(amountHuman: string) {
    return run(async () => {
      const owner = await wallet.requestAccounts();
      const info = await resolveRpsToken(state.token);
      const amount = ethers.utils.parseUnits(String(amountHuman).trim() || '0', info.decimals);
      if (amount.lte(0)) throw new Error('请先输入充值金额');
      // deposit 查主钱包的名单；被拒就不要先补手续费、也不要 approve。
      const limits = await fetchFruitLimits(info.address, owner);
      if (!limits.canPlay) throw new Error('此账号暂时不能玩这款游戏');
      if (limits.paused) throw new Error('游戏暂停中');
      if (!limits.allowed) throw new Error('此代币不开放');
      const native = info.address.toLowerCase() === ethers.constants.AddressZero;
      const balance = await getRpsTokenBalanceWei(info, owner);
      if (balance.lt(amount) || (native && balance.eq(amount))) {
        throw new Error(native ? `${info.symbol} 不足：充值之外还要留一点付 gas。` : `${info.symbol} 余额不足。`);
      }
      // 拒签时把充值区锁住并提供「确认签章」：delegate 要填游戏钱包地址，没有它就代转不了。
      const shadow = await ensureFruitShadowWallet(owner).catch(error => {
        if (error instanceof SignatureRefusedError) state.signatureRefused = true;
        throw error;
      });
      await shadow.ensureGas(fruitGasPerSpin());
      await ensureGameAllowance(info.address, getFruitRouter(), owner, amount);
      await wallet.writeContract({
        account: owner, address: getFruitRouter(), abi: FRUIT_GAME_ABI, method: 'deposit',
        args: [info.address, amount, shadow.address], value: native ? amount : 0,
      });
      return '充值成功';
    });
  }

  /** 全部提领：只有玩家本人能送，**不受名单影响**，被拒的玩家也要能领走。 */
  async function withdrawAll() {
    return run(async () => {
      await wallet.writeContract({ address: getFruitRouter(), abi: FRUIT_GAME_ABI, method: 'withdraw', args: [state.token] });
      return '领取成功';
    });
  }

  /** 游戏余额授权给了别的游戏钱包时，一笔 `setDelegate` 改回来。 */
  async function fixDelegate() {
    return run(async () => {
      const shadow = shadowWallet.value;
      if (!shadow) throw new Error('请先连接钱包');
      await wallet.writeContract({ address: getFruitRouter(), abi: FRUIT_GAME_ABI, method: 'setDelegate', args: [shadow.address] });
      return '已重新授权游戏钱包';
    });
  }

  // ---------- 转盘 ----------

  /**
   * 【补充说明】转一次：选路径 → 送出 → 用 receipt 的区块 hash 算结果 → 播跑灯。
   * 使用说明：灯停下来之前不显示结果（数字已经算好，但要等动画）。
   *   `spinFor` 每个区块最多一转：同一个区块的两转彼此无法顺手结算。
   */
  async function spinOnce(): Promise<boolean> {
    if (state.spinning || state.busy || store.paying) return false;
    const version = generation;
    const owner = account.value || await wallet.requestAccounts();
    const info = state.tokenInfo ?? await resolveRpsToken(state.token);
    const bets = betsArray();
    const stake = bets.reduce((sum, value) => sum.add(value), ethers.constants.Zero);
    state.spinning = true;
    state.busy = true;
    state.phase = 'running';
    state.litCells = [];
    state.movingCells = [];
    state.bonusMode = '';
    state.last = null;
    clearLamps();
    audio.start();
    try {
      // 每转前重读：owner 随时可改额度与机率，名单也可能变动。
      state.limits = await fetchFruitLimits(info.address, owner);
      limitsKey = `${info.address}:${owner}`.toLowerCase();
      await recheck();
      if (state.blocker) throw new Error(state.blocker);

      const game = getFruitGame();
      const reader = getGameReader();
      const shadow = getFruitShadowWallet(owner);
      let receipt: ethers.providers.TransactionReceipt;
      // 余额够、delegate 对，只差手续费：先补一次（主钱包确认一次），这一转仍走 spinFor。
      // 不要补完又改走主钱包 spin——那样要确认两次，也没用到玩家充进去的游戏余额。
      if (shadow && balanceReady.value && !canSpinFromBalance.value) {
        try {
          const budget = await shadow.budget(fruitGasPerSpin());
          if (!budget.enough && budget.topUp.gt(0)) await shadow.topUp(budget.topUp);
          state.gasEnough = true;
        } catch {
          // 拒绝或失败：下面退回主钱包 spin。
          state.gasEnough = false;
        }
      }
      const usedBalance = Boolean(canSpinFromBalance.value && shadow);
      if (usedBalance && shadow) {
        // 每个区块最多一转：同一个区块的两转彼此无法顺手结算。
        while (!stopped && await reader.getBlockNumber() <= lastSpinBlock) {
          await new Promise(resolve => window.setTimeout(resolve, 250));
        }
        const iface = new ethers.utils.Interface(FRUIT_GAME_ABI);
        const data = iface.encodeFunctionData('spinFor', [owner, info.address, bets]);
        const estimate = await reader.estimateGas({ from: shadow.address, to: getFruitRouter(), data })
          .catch(() => ethers.BigNumber.from(400_000));
        receipt = await shadow.send({ to: getFruitRouter(), data, gasLimit: estimate.add(SPIN_GAS_HEADROOM).toNumber() });
      } else {
        // 余额不够、delegate 不对、或补手续费被拒：退回主钱包 spin，花的是钱包里的代币。
        const native = info.address.toLowerCase() === ethers.constants.AddressZero;
        await ensureGameAllowance(info.address, getFruitRouter(), owner, stake);
        const tx = await wallet.writeContract({
          account: owner, address: getFruitRouter(), abi: FRUIT_GAME_ABI, method: 'spin',
          args: [info.address, bets], value: native ? stake : 0,
        });
        let mined = await reader.getTransactionReceipt(tx.hash);
        for (let i = 0; !mined && i < 10; i += 1) {
          await new Promise(resolve => window.setTimeout(resolve, 800));
          mined = await reader.getTransactionReceipt(tx.hash);
        }
        if (!mined) throw new Error('交易回执缺失');
        receipt = mined;
      }
      lastSpinBlock = receipt.blockNumber;
      const id = fruitSpinIdFromReceipt(receipt, game, owner);
      rememberFruitSpinId(owner, id);
      enqueueSettle(owner, id);

      // 顺便核对节点给的区块 hash：reorg 后结果会变，最终一律以 getSpin 为准。
      const block = await reader.getBlock(receipt.blockNumber);
      if (block.hash !== receipt.blockHash) throw new Error('区块已重组，请以链上结果为准');
      const [mode, target, lit] = await game.computeResult(receipt.blockHash, id) as [number, number, number];
      // payoutOf 是赔率表本身（毛额）；庄家抽水在结算时只扣净利，费率用这次转盘开局时锁定的 rakeBpsOf(id)。
      // 结算后 getSpin / previewSpin 回传的派彩已是净额，与这里算出来的相同。
      const [gross, rakeBps] = await Promise.all([game.payoutOf(bets, mode, lit) as Promise<ethers.BigNumber>, readRakeBpsOf(game, id)]);
      const payout = netPayout(rakeBps, stake, gross);
      if (stopped || version !== generation) return false;

      await new Promise<void>(resolve => {
        playLamps({ mode: Number(mode), target: Number(target), lit: Number(lit) }, () => {
          state.last = {
            id, mode: Number(mode), target: Number(target), lit: Number(lit),
            payout: payout.toString(), stake: stake.toString(), token: info.address,
            fromBalance: usedBalance,
          };
          state.phase = 'done';
          state.spinning = false;
          audio.finish(Number(formatStake(payout, info.decimals)), Number(formatStake(stake, info.decimals)));
          resolve();
        });
      });
      await poll(true);
      return true;
    } catch (error) {
      clearLamps();
      state.spinning = false;
      state.phase = state.last ? 'done' : 'ready';
      state.movingCells = [];
      if (!stopped && version === generation) notify(resolveFruitErrorKey(error));
      await poll(true);
      return false;
    } finally {
      state.busy = false;
    }
  }

  /**
   * 【补充说明】结果区的「再来一次」：用**这一转**的押注再转一次。
   * 使用说明：不看下方押注区现在是什么（玩家可能已经清掉或改过），所以先把那一转的
   *   押注填回去再送；路径选择与「开始」完全相同，游戏余额够时一样不跳钱包。
   *   押注换过就要重新预检：单项上限、合计上下限与庄家资金都可能已经不一样。
   */
  async function spinAgain(): Promise<boolean> {
    if (state.spinning || state.busy || store.paying || state.autoRunning) return false;
    const previous = state.last;
    if (!previous) return false;
    const bets = state.historyBets[previous.id];
    if (!bets) { notify('请先押注'); return false; }
    state.bets = { ...bets };
    await recheck();
    if (state.blocker) { notify(state.blocker); return false; }
    return spinOnce();
  }

  /**
   * 【补充说明】自动转：只用游戏余额（不会一直跳钱包）。
   * 使用说明：余额、授权或游戏手续费不足、押注被挡、切到背景都会停下并写出原因。
   */
  async function toggleAuto(): Promise<void> {
    if (state.autoRunning) { autoStopRequested = true; return; }
    if (!canAuto.value) { notify('游戏余额、授权或游戏手续费不足'); return; }
    autoStopRequested = false;
    state.autoRunning = true;
    state.autoCount = 0;
    state.autoStopReason = '';
    const version = generation;
    try {
      while (!autoStopRequested && !stopped && version === generation) {
        if (document.hidden) { state.autoStopReason = '页面切到背景'; break; }
        if (!canSpinFromBalance.value) { state.autoStopReason = balanceRouteBlocker.value; break; }
        if (state.blocker) { state.autoStopReason = state.blocker; break; }
        if (!await spinOnce()) { state.autoStopReason = state.error || '已停止自动转'; break; }
        state.autoCount += 1;
      }
    } finally {
      state.autoRunning = false;
      autoStopRequested = false;
    }
  }

  /** 游戏钱包不能用或手续费不足时的退路：用主钱包结算。 */
  async function settleByMain(ids: string[]) {
    if (!ids.length) return false;
    return run(async () => {
      await wallet.writeContract({ address: getFruitRouter(), abi: FRUIT_GAME_ABI, method: 'settleSpins', args: [ids] });
      return '已结算';
    });
  }

  function toggleMute() {
    sound.set_item('muted', !sound.muted);
    if (!sound.muted) audio.unlock();
    audio.sync();
  }

  /**
   * 【补充说明】有未结算的转盘时关页要确认。
   * 使用说明：游戏钱包只在页面开着时运作；区块 hash 过期就判输、押注归庄家，V2 不退款。
   */
  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (!state.pending.length && !state.autoRunning) return;
    event.preventDefault();
    event.returnValue = '';
  }
  function onVisibilityChange() {
    if (document.hidden) { autoStopRequested = true; return; }
    void poll(true);
  }

  watch(() => [state.token, account.value] as const, () => {
    generation++;
    autoStopRequested = true;
    state.loading = true;
    state.error = '';
    state.bets = {};
    state.last = null;
    state.history = [];
    state.pending = [];
    state.litCells = [];
    state.movingCells = [];
    state.activeCell = -1;
    state.phase = 'ready';
    state.tokenInfo = null;
    lastLimitsAt = 0;
    void poll(true);
  });
  watch(() => [state.bets, state.token] as const, () => { void recheck(); }, { deep: true });
  watch(() => [sound.muted, sound.effects, sound.backgroundMusic], () => audio.sync());

  onMounted(() => {
    void poll(true);
    // 盘面与机率表来自链上；读不到时先用本机那张表画，不要让盘面空着。
    void fetchFruitBoard(FRUIT_SYMBOL_IDS).then(cells => { if (!stopped) state.cells = cells; }).catch(() => {});
    void fetchFruitOdds().then(odds => { if (!stopped) state.odds = odds; }).catch(() => {});
    void restoreWalletAccount().then(owner => { if (owner) return attachShadow(owner, true); }).catch(() => {});
    pollTimer = window.setInterval(() => {
      if (document.hidden) return;
      const interval = state.pending.length ? 1500 : 4000;
      if (Date.now() - lastPollAt >= interval) void poll();
    }, 500);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
  });

  onBeforeUnmount(() => {
    stopped = true;
    generation++;
    autoStopRequested = true;
    clearLamps();
    window.clearInterval(pollTimer);
    shadowUnsubscribe?.();
    audio.dispose();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('beforeunload', onBeforeUnload);
  });

  return reactive({
    state, definition, account, decimals, unit, totalWei, totalText, gameBalanceText,
    canStart, canAuto, canReplay, replayWei, canSpinFromBalance, balanceReady, delegateMismatch, balanceRouteBlocker,
    shadowWallet, gasPerRound: computed(() => fruitGasPerSpin()),
    tokenLabel: (address: string) => state.tokens.find(item => item.address.toLowerCase() === address.toLowerCase())?.label
      || (state.tokenInfo?.address.toLowerCase() === address.toLowerCase() ? state.tokenInfo.symbol : 'TOKEN'),
    tokenDecimals: (address: string) => (state.tokenInfo?.address.toLowerCase() === address.toLowerCase()
      ? state.tokenInfo.decimals : 18),
    addBet, clearBets, repeatBets, deposit, withdrawAll, fixDelegate,
    connect, signShadow, spin: spinOnce, spinAgain, toggleAuto, settleByMain, toggleMute,
    prepareAudio: () => audio.unlock(),
    refresh: () => poll(true),
  });
}

export type FruitMachineController = ReturnType<typeof useFruitMachine>;
