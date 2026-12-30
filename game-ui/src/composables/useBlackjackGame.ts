import { computed, markRaw, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { useWeb3WalletStore } from '@/store';
import type { RpsTokenInfo } from '@/type';
import type { BlackjackLimits, BlackjackRound, BlackjackTable } from '@/type/blackjack';
import { BJ_PHASE } from '@/type/blackjack';
import { getRpsStakeTokens } from '@/web3/rps/config';
import { getRpsTokenBalanceWei, resolveRpsToken } from '@/web3/rps/contract';
import { getGameReader } from '@/web3/reader';
import { wallet, restoreWalletAccount } from '@/web3/wallet';
import { ensureGameAllowance } from '@/web3/approval';
import { show_popup } from '@/pop_components';
import { formatStake } from '@/web3/houseGame/rules';
import { hashExpiry, tableSettleTaskKey } from '@/web3/tableRound';
import { SignatureRefusedError, type ShadowWallet, type ShadowWalletState } from '@/web3/shadowWallet';
import { SHADOW_GAS_LIMIT_ACTION } from '@/web3/shadowWallet';
import { BLACKJACK_GAME_ABI } from '@/web3/blackjack/abi';
import { getBlackjackRouter } from '@/web3/blackjack/config';
import {
  blackjackRoundIdFromReceipt, fetchBlackjackLimits, getBlackjackGame,
  normalizeBlackjackRound, normalizeBlackjackTable,
} from '@/web3/blackjack/contract';
import { resolveBlackjackErrorKey } from '@/web3/blackjack/errors';
import { blackjackGasPerRound, ensureBlackjackShadowWallet, getBlackjackShadowWallet } from '@/web3/blackjack/shadow';
import { loadBlackjackRoundIds, rememberBlackjackRoundId } from '@/web3/blackjack/rounds';
import { createSettledRounds, settledRoundKey } from '@/web3/settledRounds';

/** 已结算的局：合约结算时一次写定牌与派彩，之后没有函数会再改。两个读取可能落在不同区块，都说结算了才算。 */
const settledRounds = createSettledRounds<{ round: BlackjackRound; table: BlackjackTable }>(
  ({ round, table }) => round.status === 2 && table.phase === BJ_PHASE.Settled,
);

/**
 * 【补充说明】二十一点 V2 的页面状态机。
 *
 * 用途：把「开局 → 发牌中 → 玩家回合 → 待结算 → 已结算」接到链上，牌一律读 `getTable(id)`。
 * 使用场景：`views/blackjack`。
 * 使用说明：
 *   - 画面只看 `phase`：1 发牌中（按钮停用）、2 玩家回合（可要牌 / 停牌）、3 待结算、4 逾时、5 已结算。
 *   - 送 `hit` / `stand` 要带**画面上那一次**的 `seen`；牌面变了合约会 revert `StaleAction`，这时重读再让玩家决定。
 *   - 每个决定有期限（`deadline` 与「上一张牌的区块 hash 还读得到」两者较早者），过了判输本金、不退款。
 *   - 黑白名单只挡开局：`canPlay` 为 false 时只停用「开始」，进行中那一局照常要牌 / 停牌 / 结算 / 领取。
 */
export function useBlackjackGame() {
  const { t, te } = useI18n();
  const store = useWeb3WalletStore();
  const clock = ref(Math.floor(Date.now() / 1000));
  const state = reactive({
    tokens: getRpsStakeTokens(),
    token: ethers.constants.AddressZero,
    tokenInfo: null as RpsTokenInfo | null,
    tokenInfos: {} as Record<string, RpsTokenInfo>,
    tokenBalances: {} as Record<string, string | null>,
    limits: { allowed: false, paused: false, canPlay: true, minStake: '0', maxStake: '0', available: '0', rakeBps: 0 } as BlackjackLimits,
    /** 进行中的局号；'0' 或 '' 表示没有。 */
    roundId: '',
    table: null as BlackjackTable | null,
    round: null as BlackjackRound | null,
    /** 这个决定（或结算）还剩几秒；null = 不适用。 */
    secondsLeft: null as number | null,
    /** 记录列表：本机记得的局号 + 从链上读回来的结果。 */
    history: [] as Array<{ id: string; outcome: number; amount: string; payout: string; token: string; playerPoints: number; dealerPoints: number }>,
    withdrawals: [] as Array<{ token: string; amount: string; symbol: string; decimals: number }>,
    clockOffset: 0,
    busy: false,
    /** 正在送出的本局动作；'' 表示没有。按钮据此显示「处理中」。 */
    acting: '' as '' | 'hit' | 'stand',
    loading: true,
    error: '',
    /** 游戏钱包状态；null = 还没签章。 */
    shadow: null as ShadowWalletState | null,
    /** 玩家拒签过，开局区维持锁住。 */
    signatureRefused: false,
  });

  let stopped = false;
  let generation = 0;
  let polling = false;
  /** 轮询期间又被要求重读（多半是切代币）：等这一轮结束立刻补跑，否则额度会停在旧代币。 */
  let pendingPoll = false;
  let lastPollAt = 0;
  let lastLimitsAt = 0;
  /** 【补充说明】最近一局的局号。结算后 `activeRoundOf` 立刻归 0，但牌桌和结算音还要读到 phase 5。 */
  let lastRoundId = '';
  let pollTimer: number | undefined;
  let clockTimer: number | undefined;
  let shadowUnsubscribe: (() => void) | undefined;
  const shadowWallet = shallowRef<ShadowWallet | null>(null);

  const account = computed(() => store.walletAddress);
  const now = computed(() => clock.value + state.clockOffset);
  const phase = computed(() => state.table?.phase ?? BJ_PHASE.None);
  /** 只有玩家回合才启用「要牌」「停牌」。 */
  const canAct = computed(() => phase.value === BJ_PHASE.PlayerTurn && !state.busy && !store.paying);
  /** 有局在进行（还没结算完）：关页要提醒，也不能开新局。 */
  const inProgress = computed(() => Boolean(state.roundId) && phase.value !== BJ_PHASE.Settled);
  /** 还没打完（phase 1 / 2）：这时开新局会 revert `RoundInProgress`。 */
  const handOpen = computed(() => phase.value === BJ_PHASE.Drawing || phase.value === BJ_PHASE.PlayerTurn);
  const decimals = computed(() => state.tokenInfo?.decimals ?? 18);
  /** 能不能开局：名单、代币、暂停与庄家资金都要过。 */
  const canStart = computed(() => {
    const limits = state.limits;
    if (state.busy || store.paying || state.loading || handOpen.value || state.signatureRefused) return false;
    if (!limits.canPlay || !limits.allowed || limits.paused) return false;
    const max = ethers.BigNumber.from(limits.maxStake);
    return !max.isZero() && max.gte(limits.minStake);
  });
  /** 庄家资金不够这个代币开局时要说明原因，不要只把按钮灰掉。 */
  const houseBlocked = computed(() => {
    const max = ethers.BigNumber.from(state.limits.maxStake);
    return state.limits.allowed && (max.isZero() || max.lt(state.limits.minStake));
  });
  const limitText = computed(() => `${formatStake(state.limits.minStake, decimals.value)} ~ ${formatStake(state.limits.maxStake, decimals.value)}`);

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
      if (!stopped && version === generation) notify(resolveBlackjackErrorKey(error));
      await poll(true);
      return false;
    } finally { state.busy = false; state.acting = ''; }
  }

  /** 把这一局交给游戏钱包自动结算（依 key 幂等；每轮轮询都会重新排）。 */
  function enqueueSettle(owner: string, id: string): void {
    const shadow = getBlackjackShadowWallet(owner);
    if (!shadow) return;
    shadow.enqueue({ key: tableSettleTaskKey(id), kind: 'settle', args: { id } });
    void shadow.pump();
  }

  async function poll(force = false): Promise<void> {
    if (polling || stopped) { pendingPoll ||= !stopped; return; }
    polling = true;
    lastPollAt = Date.now();
    const version = generation;
    const owner = account.value;
    const tokenAddress = state.token;
    const valid = () => !stopped && version === generation && owner === account.value && tokenAddress === state.token;
    try {
      const reader = getGameReader();
      const game = getBlackjackGame(reader);
      const [block, active] = await Promise.all([
        reader.getBlock('latest'),
        owner ? (game.activeRoundOf(owner) as Promise<ethers.BigNumber>) : Promise.resolve(ethers.constants.Zero),
      ]);
      if (!valid()) return;
      state.clockOffset = Math.max(0, Number(block.timestamp) - Math.floor(Date.now() / 1000));
      const activeId = active.isZero() ? '' : active.toString();
      if (activeId) lastRoundId = activeId;
      // 已结算的那一局不会再变，读到一次 Settled 之后就不再重复打 RPC。
      const keepSettled = !activeId && Boolean(lastRoundId) && state.roundId === lastRoundId && state.table?.phase === BJ_PHASE.Settled;
      if (keepSettled) state.secondsLeft = null;
      const id = activeId || lastRoundId;
      state.roundId = id;

      if (keepSettled) {
        // 牌桌维持原样：上一局的牌与结果继续显示，结算音也才看得到 phase 5。
      } else if (id) {
        const [rawTable, rawRound] = await Promise.all([game.getTable(id), game.getRound(id)]);
        if (!valid()) return;
        const table = normalizeBlackjackTable(rawTable);
        const round = normalizeBlackjackRound(rawRound);
        state.table = table;
        state.round = round;
        // 决定期限 = min(deadline, 上一张牌的区块 hash 还读得到)；phase 3 之后只剩 hash 这条。
        const { secondsLeft } = await hashExpiry(reader, round.pendingBlock);
        if (!valid()) return;
        const byDeadline = Math.max(0, round.deadline - now.value);
        state.secondsLeft = table.phase === BJ_PHASE.PlayerTurn || table.phase === BJ_PHASE.Drawing
          ? Math.min(byDeadline, secondsLeft) : secondsLeft;
        if (activeId && owner) {
          rememberBlackjackRoundId(owner, id);
          enqueueSettle(owner, id);
        } else {
          // 刚结算完、只是留着给玩家看的那一局：不用再算期限，也不用再排结算。
          state.secondsLeft = null;
        }
      } else {
        state.table = null;
        state.round = null;
        state.secondsLeft = null;
      }

      // 额度与代币资讯每 10 秒重读一次就够；owner 随时可改，但不必每秒打一次 RPC。
      if (force || Date.now() - lastLimitsAt >= 10_000) {
        const [limits, info] = await Promise.all([
          fetchBlackjackLimits(tokenAddress, owner),
          resolveRpsToken(tokenAddress, reader),
        ]);
        if (!valid()) return;
        state.limits = limits;
        state.tokenInfo = info;
        state.tokenInfos = { ...state.tokenInfos, [info.address.toLowerCase()]: info };
        lastLimitsAt = Date.now();
        await refreshBalancesAndWithdrawals(owner, valid);
      }
      await refreshHistory(owner, valid);
      if (valid()) { state.error = ''; state.loading = false; }
    } catch (error) {
      if (valid()) { state.error = resolveBlackjackErrorKey(error); state.loading = false; }
    } finally {
      polling = false;
      if (pendingPoll && !stopped) { pendingPoll = false; void poll(); }
    }
  }

  async function refreshBalancesAndWithdrawals(owner: string | null, valid: () => boolean): Promise<void> {
    if (!owner) { state.tokenBalances = {}; state.withdrawals = []; return; }
    const reader = getGameReader();
    const game = getBlackjackGame(reader);
    const rows = await Promise.all(state.tokens.map(async item => {
      const metadata = await resolveRpsToken(item.address, reader);
      const [pending, balance] = await Promise.all([
        game.pendingWithdrawal(item.address, owner) as Promise<ethers.BigNumber>,
        getRpsTokenBalanceWei(metadata, owner, reader).then(amount => formatStake(amount, metadata.decimals)).catch(() => null),
      ]);
      return { token: item.address, metadata, balance, pending };
    }));
    if (!valid()) return;
    state.tokenBalances = Object.fromEntries(rows.map(row => [row.token.toLowerCase(), row.balance]));
    state.tokenInfos = { ...state.tokenInfos, ...Object.fromEntries(rows.map(row => [row.token.toLowerCase(), row.metadata])) };
    state.withdrawals = rows.filter(row => row.pending.gt(0)).map(row => ({
      token: row.token, amount: row.pending.toString(), symbol: row.metadata.symbol, decimals: row.metadata.decimals,
    }));
  }

  /** 记录列表：本机只记局号，结果一律回链上读（局可能是被别人的开局顺手结算的）；已结算的局确认后隔十几秒才重读一次。 */
  async function refreshHistory(owner: string | null, valid: () => boolean): Promise<void> {
    const ids = loadBlackjackRoundIds(owner).slice(0, 20);
    if (!ids.length) { state.history = []; return; }
    const game = getBlackjackGame();
    const rows = await Promise.all(ids.map(async id => {
      try {
        const { round: parsed, table: view } = await settledRounds.read(settledRoundKey(game.address, id, owner ?? ''), async () => {
          const [round, table] = await Promise.all([game.getRound(id), game.getTable(id)]);
          return { round: normalizeBlackjackRound(round), table: normalizeBlackjackTable(table) };
        });
        return {
          id, outcome: parsed.outcome, amount: parsed.amount, payout: parsed.payout, token: parsed.token,
          playerPoints: view.playerPoints, dealerPoints: view.dealerPoints,
        };
      } catch { return null; }
    }));
    if (!valid()) return;
    state.history = rows.filter((row): row is NonNullable<typeof row> => Boolean(row));
  }

  /**
   * 【补充说明】开启游戏钱包并订阅状态。
   * 使用说明：拒签时不存任何私钥，开局区维持锁住，由「确认签章」重试。
   */
  async function attachShadow(owner: string, silent: boolean): Promise<void> {
    try {
      const shadow = await ensureBlackjackShadowWallet(owner);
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
      if (!silent) notify(resolveBlackjackErrorKey(error));
    }
  }

  async function connect() {
    return run(async () => {
      const owner = await wallet.requestAccounts();
      await attachShadow(owner, false);
      if (!stopped) notify('钱包已连接');
    });
  }

  /** 玩家拒签后重新请求签章。 */
  async function signShadow() {
    return run(async () => {
      const owner = account.value;
      if (!owner) throw new Error('请先连接钱包');
      await attachShadow(owner, false);
    });
  }

  /**
   * 【补充说明】开一局：预检 → 补游戏手续费 → approve → `createRound`。
   * 使用说明：`delegate` 传游戏钱包地址，之后要牌 / 停牌不跳钱包；没有游戏钱包时传 0。
   */
  async function start(amountHuman: string) {
    return run(async () => {
      const tokenAddress = state.token;
      const owner = await wallet.requestAccounts();
      const info = await resolveRpsToken(tokenAddress);
      let amount: ethers.BigNumber;
      try { amount = ethers.utils.parseUnits(String(amountHuman).trim() || '0', info.decimals); }
      catch { throw new Error('押注数量格式错误'); }
      if (amount.lte(0)) throw new Error('押注数量必须大于0');

      const game = getBlackjackGame();
      // 上一局还在打就不要送：合约会 revert RoundInProgress。
      const active: ethers.BigNumber = await game.activeRoundOf(owner);
      if (!active.isZero()) {
        const table = normalizeBlackjackTable(await game.getTable(active.toString()));
        if (table.phase === BJ_PHASE.Drawing || table.phase === BJ_PHASE.PlayerTurn) throw new Error('上一局还在进行，请先把它打完');
      }
      // 每次开局前重读：owner 随时可改额度，名单也可能在上一次读取之后变动。
      const limits = await fetchBlackjackLimits(tokenAddress, owner);
      if (!limits.canPlay) throw new Error('此账号暂时不能玩这款游戏');
      if (!limits.allowed) throw new Error('此代币不开放');
      if (limits.paused) throw new Error('游戏暂停中，暂不接受新局');
      if (amount.lt(limits.minStake)) throw new Error(t('最低押注{amount}', { amount: formatStake(limits.minStake, info.decimals) }));
      const max = ethers.BigNumber.from(limits.maxStake);
      if (max.isZero() || max.lt(limits.minStake)) throw new Error('庄家资金不足，暂时无法开局');
      if (amount.gt(max)) throw new Error(t('超过庄家上限{amount}', { amount: formatStake(max, info.decimals) }));

      const native = tokenAddress.toLowerCase() === ethers.constants.AddressZero;
      const balance = await getRpsTokenBalanceWei(info, owner);
      if (balance.lt(amount) || (native && balance.eq(amount))) {
        throw new Error(native ? `${info.symbol} 不足：押注之外还要留一点付 gas。` : `${info.symbol} 余额不足。`);
      }

      // 游戏钱包余额不足一局时，在同一次点击里先用主钱包补足（多跳一次钱包确认）。
      // 拒签时把开局区锁住并提供「确认签章」：没有游戏钱包就没有 delegate，之后每一步都要主钱包送。
      const shadow = await ensureBlackjackShadowWallet(owner).catch(error => {
        if (error instanceof SignatureRefusedError) state.signatureRefused = true;
        throw error;
      });
      await shadow.ensureGas(blackjackGasPerRound());
      await ensureGameAllowance(tokenAddress, getBlackjackRouter(), owner, amount);

      const delegate = shadow.address;
      const tx = await wallet.writeContract({
        account: owner, address: getBlackjackRouter(), abi: BLACKJACK_GAME_ABI, method: 'createRound',
        args: [tokenAddress, amount, delegate], value: native ? amount : 0,
      });
      const reader = getGameReader();
      let receipt = await reader.getTransactionReceipt(tx.hash);
      for (let i = 0; !receipt && i < 10; i += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 800));
        receipt = await reader.getTransactionReceipt(tx.hash);
      }
      if (!receipt) throw new Error('交易回执缺失');
      const id = blackjackRoundIdFromReceipt(receipt, getBlackjackGame(reader));
      rememberBlackjackRoundId(owner, id);
      enqueueSettle(owner, id);
      return '牌局已开始';
    });
  }

  /**
   * 【补充说明】要牌 / 停牌。
   * 使用说明：`seen` 必须是画面上那一次 `getTable` 的值。游戏钱包是这局的 delegate 时由它送
   *   （不跳钱包视窗）；否则主钱包自己送。`StaleAction` / `CardsNotDealt` 不是错误，重读再决定。
   */
  async function act(kind: 'hit' | 'stand') {
    const table = state.table;
    const round = state.round;
    const id = state.roundId;
    if (!id || !table || !round || table.phase !== BJ_PHASE.PlayerTurn) return false;
    const owner = account.value;
    const shadow = getBlackjackShadowWallet(owner);
    const byShadow = Boolean(shadow && round.delegate.toLowerCase() === shadow.address.toLowerCase());
    state.acting = kind;
    return run(async () => {
      if (byShadow && shadow) {
        const iface = new ethers.utils.Interface(BLACKJACK_GAME_ABI);
        await shadow.send({
          to: getBlackjackRouter(),
          data: iface.encodeFunctionData(kind, [id, table.seen]),
          gasLimit: SHADOW_GAS_LIMIT_ACTION,
        });
      } else {
        await wallet.writeContract({
          account: owner ?? undefined, address: getBlackjackRouter(), abi: BLACKJACK_GAME_ABI,
          method: kind, args: [id, table.seen],
        });
      }
    });
  }

  /** 游戏钱包不能用或手续费不足时的退路：用主钱包结算。 */
  async function settleByMain() {
    const id = state.roundId;
    if (!id) return false;
    return run(async () => {
      await wallet.writeContract({ address: getBlackjackRouter(), abi: BLACKJACK_GAME_ABI, method: 'settle', args: [id] });
      return '已结算';
    });
  }

  async function withdraw(token: string) {
    return run(async () => {
      await wallet.writeContract({ address: getBlackjackRouter(), abi: BLACKJACK_GAME_ABI, method: 'withdraw', args: [token] });
      return '领取成功';
    });
  }

  /**
   * 【补充说明】有局没打完时关页要确认。
   * 使用说明：游戏钱包只在页面开着时运作；超过决定期限没做决定就判输本金，
   *   手牌结束后没人结算、放到区块 hash 过期也一样判输，V2 都不退款。
   */
  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (!inProgress.value) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function onVisibilityChange() {
    if (!document.hidden) {
      clock.value = Math.floor(Date.now() / 1000);
      void poll(true);
    }
  }

  watch(() => [state.token, account.value] as const, () => {
    generation++;
    state.loading = true;
    state.error = '';
    state.table = null;
    state.round = null;
    state.roundId = '';
    lastRoundId = '';
    state.secondsLeft = null;
    state.tokenInfo = null;
    state.history = [];
    state.withdrawals = [];
    lastLimitsAt = 0;
    void poll(true);
  });

  onMounted(() => {
    void poll(true);
    // 静默恢复不主动要求签章；已经签过的会直接从 IndexedDB 读回来。
    void restoreWalletAccount().then(owner => { if (owner) return attachShadow(owner, true); }).catch(() => {});
    pollTimer = window.setInterval(() => {
      if (document.hidden) return;
      // 有局在进行时每秒读一次（0.45 秒出块的链上，牌通常 1～2 秒内出现）；闲置时 3 秒一次。
      const interval = inProgress.value ? 1000 : 3000;
      if (Date.now() - lastPollAt >= interval) void poll();
    }, 500);
    clockTimer = window.setInterval(() => {
      clock.value = Math.floor(Date.now() / 1000);
      // 倒数就地递减，不必每秒多打一次 RPC；下一轮轮询会重新校准。
      if (state.secondsLeft !== null && state.secondsLeft > 0) state.secondsLeft -= 1;
    }, 1000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
  });

  onBeforeUnmount(() => {
    stopped = true;
    generation++;
    window.clearInterval(pollTimer);
    window.clearInterval(clockTimer);
    shadowUnsubscribe?.();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('beforeunload', onBeforeUnload);
  });

  return reactive({
    state, account, now, phase, canAct, canStart, inProgress, handOpen, houseBlocked, limitText, decimals,
    shadowWallet, gasPerRound: computed(() => blackjackGasPerRound()),
    tokenLabel: (address: string) => state.tokenInfos[address.toLowerCase()]?.symbol
      || state.tokens.find(item => item.address.toLowerCase() === address.toLowerCase())?.label || 'TOKEN',
    tokenDecimals: (address: string) => state.tokenInfos[address.toLowerCase()]?.decimals ?? 18,
    connect, signShadow, start, act, settleByMain, withdraw,
    refresh: () => poll(true),
  });
}

export type BlackjackController = ReturnType<typeof useBlackjackGame>;
