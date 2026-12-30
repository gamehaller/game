import { computed, markRaw, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { useWeb3WalletStore } from '@/store';
import type { RpsTokenInfo } from '@/type';
import type { NiuLimits, NiuRound, NiuTable } from '@/type/niuniu';
import { NIU_DEPOSIT_MULTIPLIER, NIU_PHASE } from '@/type/niuniu';
import { getRpsStakeTokens } from '@/web3/rps/config';
import { getRpsTokenBalanceWei, resolveRpsToken } from '@/web3/rps/contract';
import { getGameReader } from '@/web3/reader';
import { wallet, restoreWalletAccount } from '@/web3/wallet';
import { ensureGameAllowance } from '@/web3/approval';
import { show_popup } from '@/pop_components';
import { formatStake } from '@/web3/houseGame/rules';
import { hashExpiry, tableSettleTaskKey } from '@/web3/tableRound';
import { SignatureRefusedError, type ShadowWallet, type ShadowWalletState } from '@/web3/shadowWallet';
import { NIUNIU_GAME_ABI } from '@/web3/niuniu/abi';
import { getNiuniuRouter } from '@/web3/niuniu/config';
import {
  fetchNiuniuLimits, getNiuniuGame, niuHandName, niuniuRoundIdFromReceipt, normalizeNiuRound, normalizeNiuTable,
} from '@/web3/niuniu/contract';
import { resolveNiuniuErrorKey } from '@/web3/niuniu/errors';
import { ensureNiuniuShadowWallet, getNiuniuShadowWallet, niuniuGasPerRound } from '@/web3/niuniu/shadow';
import { loadNiuniuRoundIds, rememberNiuniuRoundId } from '@/web3/niuniu/rounds';
import { createSettledRounds, settledRoundKey } from '@/web3/settledRounds';

/**
 * 已结算的局：合约在同一笔交易里先写牌、再改状态与派彩，之后没有函数会再改；`dealt` 为 false 只会是逾时没收，牌不会补上。
 * 两个读取可能落在不同区块，都说结算了才算。
 */
const settledRounds = createSettledRounds<{ round: NiuRound; table: NiuTable }>(
  ({ round, table }) => round.status === 2 && table.phase === NIU_PHASE.Settled,
);

/** 5 连发：连开 5 局，每局主钱包各签一次；合约没有「一次开 5 局」的函数。 */
const SERIES_ROUNDS = 5;
/** 每局最多等游戏钱包结算 20 秒，再请主钱包签下一局，避免和它抢着结算同一局。 */
const SETTLE_WAIT_MS = 20_000;

/**
 * 【补充说明】斗牛 V2 的页面状态机。
 *
 * 用途：把「开局 → 发牌中 → 待结算 → 已结算」接到链上；玩家不做任何决定，
 *   开局那笔交易的区块 hash 一次决定两手共 10 张牌。
 * 使用场景：`views/singlePlayer`。
 * 使用说明：
 *   - 押注金额是**基本押注**，开局要付 5 倍保证金（`InvalidValue` 多半是只送了 1 倍）。
 *   - 画面只看 `phase`：1 发牌中（两边画 5 张背面）、2 待结算（可以翻牌演出结果）、3 逾时没收、4 已结算。
 *   - `payout` 是含保证金的**总额**，净输赢 = `payout − deposit`，不要自己算倍率。
 *   - 出牌后要尽快结算：开局区块的 hash 过期就没收全部保证金，**即使那手牌是赢的**。
 *   - 黑白名单只挡开局：`canPlay` 为 false 时只停用「开始」「5 连发」，已开的局照常结算与领取。
 */
export function useNiuniuGame() {
  const { t, te } = useI18n();
  const store = useWeb3WalletStore();
  const state = reactive({
    tokens: getRpsStakeTokens(),
    token: ethers.constants.AddressZero,
    tokenInfo: null as RpsTokenInfo | null,
    tokenInfos: {} as Record<string, RpsTokenInfo>,
    tokenBalances: {} as Record<string, string | null>,
    limits: { allowed: false, paused: false, canPlay: true, minStake: '0', maxStake: '0', available: '0', rakeBps: 0 } as NiuLimits,
    roundId: '',
    table: null as NiuTable | null,
    round: null as NiuRound | null,
    /** 开局区块的 hash 还剩几个区块可读；过了就没收保证金。 */
    blocksLeft: null as number | null,
    secondsLeft: null as number | null,
    /** 【补充说明】本机记下的最近对局；记录抽屉读这里。amount 是基本押注，playerHand / bankerHand 是闲庄牌型，牌未写出时为空串。deposit 只用来算净盈亏，记录画面不展示保证金。 */
    history: [] as Array<{ id: string; outcome: number; amount: string; deposit: string; payout: string; token: string; settled: boolean; playerHand: string; bankerHand: string }>,
    withdrawals: [] as Array<{ token: string; amount: string; symbol: string; decimals: number }>,
    /** 5 连发：这一轮开出来的局号与「停在第几局」。 */
    series: [] as string[],
    seriesRunning: false,
    seriesStoppedAt: 0,
    busy: false,
    loading: true,
    error: '',
    shadow: null as ShadowWalletState | null,
    signatureRefused: false,
  });

  let stopped = false;
  let generation = 0;
  let polling = false;
  /** 轮询期间又被要求重读（多半是切代币）：等这一轮结束立刻补跑，否则额度会停在旧代币。 */
  let pendingPoll = false;
  let lastPollAt = 0;
  let lastLimitsAt = 0;
  let pollTimer: number | undefined;
  let clockTimer: number | undefined;
  let shadowUnsubscribe: (() => void) | undefined;
  /** 「停止连发」只设这个旗标，已开的局照常结算。 */
  let seriesStopRequested = false;
  const shadowWallet = shallowRef<ShadowWallet | null>(null);

  const account = computed(() => store.walletAddress);
  const phase = computed(() => state.table?.phase ?? NIU_PHASE.None);
  const decimals = computed(() => state.tokenInfo?.decimals ?? 18);
  /** 还在发牌（同一个区块）：这时开新局会 revert `RoundInProgress`。 */
  const dealing = computed(() => Boolean(state.roundId) && phase.value === NIU_PHASE.Drawing);
  /** 有局还没结算完：关页要提醒。 */
  const awaitingSettle = computed(() => Boolean(state.roundId) && phase.value !== NIU_PHASE.Settled);
  /** 牌已经出来了（可以翻牌、也可以直接开下一局）。 */
  const dealt = computed(() => (state.table?.playerCards.length ?? 0) === 5);
  const canStart = computed(() => {
    const limits = state.limits;
    if (state.busy || store.paying || state.loading || dealing.value || state.seriesRunning || state.signatureRefused) return false;
    if (!limits.canPlay || !limits.allowed || limits.paused) return false;
    const max = ethers.BigNumber.from(limits.maxStake);
    return !max.isZero() && max.gte(limits.minStake);
  });
  const houseBlocked = computed(() => {
    const max = ethers.BigNumber.from(state.limits.maxStake);
    return state.limits.allowed && (max.isZero() || max.lt(state.limits.minStake));
  });
  const limitText = computed(() => `${formatStake(state.limits.minStake, decimals.value)} ~ ${formatStake(state.limits.maxStake, decimals.value)}`);

  /** 这一局（或这一轮连发）要锁多少保证金 = 基本押注 × 5。 */
  function depositOf(amountHuman: string, tokenDecimals = decimals.value): ethers.BigNumber {
    try { return ethers.utils.parseUnits(String(amountHuman).trim() || '0', tokenDecimals).mul(NIU_DEPOSIT_MULTIPLIER); }
    catch { return ethers.constants.Zero; }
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
      if (!stopped && version === generation) notify(resolveNiuniuErrorKey(error));
      await poll(true);
      return false;
    } finally { state.busy = false; }
  }

  function enqueueSettle(owner: string, id: string): void {
    const shadow = getNiuniuShadowWallet(owner);
    if (!shadow) return;
    shadow.enqueue({ key: tableSettleTaskKey(id), kind: 'settle', args: { id } });
    void shadow.pump();
  }

  /**
   * 【补充说明】最近一局的局号：结算后 `activeRoundOf` 立刻归 0，但画面要把翻开的牌与结果留着。
   * 使用说明：游戏钱包通常下一个区块就结算，不留的话牌一翻开一两秒就变回背面，玩家来不及看。
   *   留到玩家开下一局（activeRoundOf 换成新局号）或换代币 / 换帐号为止；重新整理页面后不再显示上一局。
   */
  let lastRoundId = '';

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
      const game = getNiuniuGame(reader);
      const active: ethers.BigNumber = owner ? await game.activeRoundOf(owner) : ethers.constants.Zero;
      if (!valid()) return;
      const activeId = active.isZero() ? '' : active.toString();
      if (activeId) lastRoundId = activeId;
      // 已结算的那一局不会再变，读到一次 Settled 之后就不再重复打 RPC。
      const keepSettled = !activeId && Boolean(lastRoundId) && state.roundId === lastRoundId && state.table?.phase === NIU_PHASE.Settled;
      if (keepSettled) {
        state.blocksLeft = null;
        state.secondsLeft = null;
      }
      const id = activeId || lastRoundId;
      state.roundId = id;

      if (keepSettled) {
        // 牌桌维持原样：上一局的牌与结果继续显示。
      } else if (id) {
        const [rawTable, rawRound] = await Promise.all([game.getTable(id), game.getRound(id)]);
        if (!valid()) return;
        state.table = normalizeNiuTable(rawTable);
        const round = normalizeNiuRound(rawRound);
        state.round = round;
        if (activeId) {
          const expiry = await hashExpiry(reader, round.pendingBlock);
          if (!valid()) return;
          state.blocksLeft = expiry.blocksLeft;
          state.secondsLeft = expiry.secondsLeft;
          if (owner) {
            rememberNiuniuRoundId(owner, id);
            enqueueSettle(owner, id);
          }
        } else {
          // 刚结算完、只是留着给玩家看的那一局：不用再算期限，也不用再排结算。
          state.blocksLeft = null;
          state.secondsLeft = null;
        }
      } else {
        state.table = null;
        state.round = null;
        state.blocksLeft = null;
        state.secondsLeft = null;
      }

      if (force || Date.now() - lastLimitsAt >= 10_000) {
        const [limits, info] = await Promise.all([
          fetchNiuniuLimits(tokenAddress, owner),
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
      if (valid()) { state.error = resolveNiuniuErrorKey(error); state.loading = false; }
    } finally {
      polling = false;
      if (pendingPoll && !stopped) { pendingPoll = false; void poll(); }
    }
  }

  async function refreshBalancesAndWithdrawals(owner: string | null, valid: () => boolean): Promise<void> {
    if (!owner) { state.tokenBalances = {}; state.withdrawals = []; return; }
    const reader = getGameReader();
    const game = getNiuniuGame(reader);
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

  async function refreshHistory(owner: string | null, valid: () => boolean): Promise<void> {
    const ids = loadNiuniuRoundIds(owner).slice(0, 20);
    if (!ids.length) { state.history = []; return; }
    const game = getNiuniuGame();
    const rows = await Promise.all(ids.map(async id => {
      try {
        const { round, table } = await settledRounds.read(settledRoundKey(game.address, id, owner ?? ''), async () => {
          const [rawRound, rawTable] = await Promise.all([game.getRound(id), game.getTable(id)]);
          return { round: normalizeNiuRound(rawRound), table: normalizeNiuTable(rawTable) };
        });
        // 牌还没写上时 getTable 的牌型是空的，记录里只留空串，画面就不画对阵。
        const dealt = round.dealt && table.playerCards.length === 5 && table.bankerCards.length === 5;
        return {
          id, outcome: round.outcome, amount: round.amount, deposit: round.deposit,
          payout: round.payout, token: round.token, settled: round.status === 2,
          playerHand: dealt ? niuHandName(table.player) : '',
          bankerHand: dealt ? niuHandName(table.banker) : '',
        };
      } catch { return null; }
    }));
    if (!valid()) return;
    state.history = rows.filter((row): row is NonNullable<typeof row> => Boolean(row));
  }

  async function attachShadow(owner: string, silent: boolean): Promise<void> {
    try {
      const shadow = await ensureNiuniuShadowWallet(owner);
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
      if (!silent) notify(resolveNiuniuErrorKey(error));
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

  /**
   * 【补充说明】开一局（不含 approve 与补手续费，由呼叫方先做好）。
   * @returns 新局号。
   */
  async function createOne(owner: string, info: RpsTokenInfo, amount: ethers.BigNumber): Promise<string> {
    const tokenAddress = info.address;
    const deposit = amount.mul(NIU_DEPOSIT_MULTIPLIER);
    // 每局开局前重读：owner 随时可改额度，名单也可能在上一次读取之后变动。
    const limits = await fetchNiuniuLimits(tokenAddress, owner);
    if (!limits.canPlay) throw new Error('此账号暂时不能玩这款游戏');
    if (!limits.allowed) throw new Error('此代币不开放');
    if (limits.paused) throw new Error('游戏暂停中，暂不接受新局');
    if (amount.lt(limits.minStake)) throw new Error(t('最低押注{amount}', { amount: formatStake(limits.minStake, info.decimals) }));
    const max = ethers.BigNumber.from(limits.maxStake);
    if (max.isZero() || max.lt(limits.minStake)) throw new Error('庄家资金不足，暂时无法开局');
    if (amount.gt(max)) throw new Error(t('超过庄家上限{amount}', { amount: formatStake(max, info.decimals) }));

    const native = tokenAddress.toLowerCase() === ethers.constants.AddressZero;
    const balance = await getRpsTokenBalanceWei(info, owner);
    if (balance.lt(deposit) || (native && balance.eq(deposit))) {
      throw new Error(native ? `${info.symbol} 不足：5 倍保证金之外还要留一点付 gas。` : `${info.symbol} 余额不足 5 倍保证金。`);
    }

    const tx = await wallet.writeContract({
      account: owner, address: getNiuniuRouter(), abi: NIUNIU_GAME_ABI, method: 'createRound',
      args: [tokenAddress, amount], value: native ? deposit : 0,
    });
    const reader = getGameReader();
    let receipt = await reader.getTransactionReceipt(tx.hash);
    for (let i = 0; !receipt && i < 10; i += 1) {
      await new Promise(resolve => window.setTimeout(resolve, 800));
      receipt = await reader.getTransactionReceipt(tx.hash);
    }
    if (!receipt) throw new Error('交易回执缺失');
    const id = niuniuRoundIdFromReceipt(receipt, getNiuniuGame(reader), owner);
    rememberNiuniuRoundId(owner, id);
    enqueueSettle(owner, id);
    return id;
  }

  /** 开局前的共同准备：补游戏手续费、ERC20 授权。`rounds` 是这一次要开几局。 */
  async function prepare(owner: string, info: RpsTokenInfo, amount: ethers.BigNumber, rounds: number): Promise<void> {
    // 拒签时把开局区锁住并提供「确认签章」；没有游戏钱包就没人自动结算，容易放到 hash 过期。
    const shadow = await ensureNiuniuShadowWallet(owner).catch(error => {
      if (error instanceof SignatureRefusedError) state.signatureRefused = true;
      throw error;
    });
    // 5 连发一次补足 5 局的手续费，避免中途被挡住而放到 hash 过期。
    const budget = await shadow.budget(niuniuGasPerRound());
    const need = budget.perRound.mul(rounds);
    if (budget.balance.lt(need)) {
      const topUp = budget.topUp.gte(need.sub(budget.balance)) ? budget.topUp : need.sub(budget.balance);
      if (topUp.gt(0)) await shadow.topUp(topUp);
    }
    await ensureGameAllowance(info.address, getNiuniuRouter(), owner, amount.mul(NIU_DEPOSIT_MULTIPLIER).mul(rounds));
  }

  /** 单局：「开始」按钮。 */
  async function start(amountHuman: string) {
    return run(async () => {
      const owner = await wallet.requestAccounts();
      const info = await resolveRpsToken(state.token);
      let amount: ethers.BigNumber;
      try { amount = ethers.utils.parseUnits(String(amountHuman).trim() || '0', info.decimals); }
      catch { throw new Error('押注数量格式错误'); }
      if (amount.lte(0)) throw new Error('押注数量必须大于0');
      await assertPreviousDealt(owner);
      await prepare(owner, info, amount, 1);
      await createOne(owner, info, amount);
      return '牌局已开始';
    });
  }

  /** 上一局还在发牌时不要送：合约会 revert `RoundInProgress`。 */
  async function assertPreviousDealt(owner: string): Promise<void> {
    const game = getNiuniuGame();
    const active: ethers.BigNumber = await game.activeRoundOf(owner);
    if (active.isZero()) return;
    const table = normalizeNiuTable(await game.getTable(active.toString()));
    if (table.phase === NIU_PHASE.Drawing) throw new Error('上一局还在发牌，请等下一个区块');
  }

  /**
   * 【补充说明】等上一局出牌（并给游戏钱包一点时间结算）。
   * 使用说明：下一笔 `createRound` 会顺手结算上一局，和游戏钱包抢同一局只是浪费一笔 gas，
   *   所以先等它最多 20 秒；它不能用或手续费不足时只等牌出来。
   */
  async function waitForPrevious(id: string, waitMs: number): Promise<void> {
    const game = getNiuniuGame();
    const end = Date.now() + waitMs;
    for (;;) {
      if (stopped) return;
      const phaseNow = Number((await game.getTable(id)).phase);
      if (phaseNow === NIU_PHASE.Settled) return;
      const shadow = getNiuniuShadowWallet(account.value);
      if (phaseNow !== NIU_PHASE.Drawing && (Date.now() > end || !shadow || shadow.state.blocked)) return;
      await new Promise(resolve => window.setTimeout(resolve, 700));
    }
  }

  /**
   * 【补充说明】5 连发：连开 5 局，每局主钱包各签一次。
   * 使用说明：拒签、交易失败、余额或庄家额度不足、被名单拦下、或玩家按「停止连发」都停在那一局；
   *   **已开的局照常结算并列入合计**。重新整理页面不会接着连发。
   */
  async function startSeries(amountHuman: string) {
    if (state.busy || state.seriesRunning || store.paying) return false;
    const version = generation;
    seriesStopRequested = false;
    state.seriesRunning = true;
    state.series = [];
    state.seriesStoppedAt = 0;
    try {
      const owner = await wallet.requestAccounts();
      const info = await resolveRpsToken(state.token);
      let amount: ethers.BigNumber;
      try { amount = ethers.utils.parseUnits(String(amountHuman).trim() || '0', info.decimals); }
      catch { throw new Error('押注数量格式错误'); }
      if (amount.lte(0)) throw new Error('押注数量必须大于0');
      await prepare(owner, info, amount, SERIES_ROUNDS);
      const game = getNiuniuGame();
      let previous = (await game.activeRoundOf(owner) as ethers.BigNumber).toString();
      if (previous === '0') previous = '';
      for (let index = 0; index < SERIES_ROUNDS; index += 1) {
        if (seriesStopRequested || stopped || version !== generation) break;
        if (previous) await waitForPrevious(previous, index > 0 ? SETTLE_WAIT_MS : 0);
        if (seriesStopRequested || stopped || version !== generation) break;
        previous = await createOne(owner, info, amount);
        state.series = [...state.series, previous];
        await poll(true);
      }
      if (state.series.length < SERIES_ROUNDS) state.seriesStoppedAt = state.series.length + 1;
      return true;
    } catch (error) {
      if (!stopped && version === generation) {
        state.seriesStoppedAt = state.series.length + 1;
        notify(resolveNiuniuErrorKey(error));
      }
      return false;
    } finally {
      state.seriesRunning = false;
      seriesStopRequested = false;
      await poll(true);
    }
  }

  /** 「停止连发」：只停在当前这一局，已开的局照常结算。 */
  function stopSeries(): void { seriesStopRequested = true; }

  /** 游戏钱包不能用或手续费不足时的退路：用主钱包结算。 */
  async function settleByMain() {
    const id = state.roundId;
    if (!id) return false;
    return run(async () => {
      await wallet.writeContract({ address: getNiuniuRouter(), abi: NIUNIU_GAME_ABI, method: 'settle', args: [id] });
      return '已结算';
    });
  }

  async function withdraw(token: string) {
    return run(async () => {
      await wallet.writeContract({ address: getNiuniuRouter(), abi: NIUNIU_GAME_ABI, method: 'withdraw', args: [token] });
      return '领取成功';
    });
  }

  /**
   * 【补充说明】有局还没结算时关页要确认。
   * 使用说明：游戏钱包只在页面开着时运作；开局区块的 hash 过期就没收**全部 5 倍保证金**，
   *   即使那手牌是赢的，V2 不退款。
   */
  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (!awaitingSettle.value && !state.seriesRunning) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function onVisibilityChange() {
    if (!document.hidden) void poll(true);
  }

  watch(() => [state.token, account.value] as const, () => {
    generation++;
    lastRoundId = '';
    state.loading = true;
    state.error = '';
    state.table = null;
    state.round = null;
    state.roundId = '';
    state.blocksLeft = null;
    state.secondsLeft = null;
    state.tokenInfo = null;
    state.history = [];
    state.withdrawals = [];
    state.series = [];
    state.seriesStoppedAt = 0;
    lastLimitsAt = 0;
    void poll(true);
  });

  onMounted(() => {
    void poll(true);
    // 静默恢复不主动要求签章；已经签过的会直接从 IndexedDB 读回来。
    void restoreWalletAccount().then(owner => { if (owner) return attachShadow(owner, true); }).catch(() => {});
    pollTimer = window.setInterval(() => {
      if (document.hidden) return;
      const interval = awaitingSettle.value || state.seriesRunning ? 1000 : 3000;
      if (Date.now() - lastPollAt >= interval) void poll();
    }, 500);
    clockTimer = window.setInterval(() => {
      if (state.secondsLeft !== null && state.secondsLeft > 0) state.secondsLeft -= 1;
    }, 1000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
  });

  onBeforeUnmount(() => {
    stopped = true;
    generation++;
    seriesStopRequested = true;
    window.clearInterval(pollTimer);
    window.clearInterval(clockTimer);
    shadowUnsubscribe?.();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('beforeunload', onBeforeUnload);
  });

  return reactive({
    state, account, phase, dealing, dealt, awaitingSettle, canStart, houseBlocked, limitText, decimals,
    shadowWallet, gasPerRound: computed(() => niuniuGasPerRound()),
    seriesRounds: SERIES_ROUNDS,
    depositOf,
    tokenLabel: (address: string) => state.tokenInfos[address.toLowerCase()]?.symbol
      || state.tokens.find(item => item.address.toLowerCase() === address.toLowerCase())?.label || 'TOKEN',
    tokenDecimals: (address: string) => state.tokenInfos[address.toLowerCase()]?.decimals ?? 18,
    connect, signShadow, start, startSeries, stopSeries, settleByMain, withdraw,
    refresh: () => poll(true),
  });
}

export type NiuniuController = ReturnType<typeof useNiuniuGame>;
