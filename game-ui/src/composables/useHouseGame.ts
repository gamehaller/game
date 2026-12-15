import { computed, markRaw, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ethers } from 'ethers';
import { useWeb3WalletStore } from '@/store';
import type { RpsTokenInfo } from '@/type';
import type { HouseBet, HouseBetLine, HouseGameKind, HouseRound } from '@/type/houseGame';
import { getRpsStakeTokens } from '@/web3/rps/config';
import { getRpsTokenBalanceWei, resolveRpsToken } from '@/web3/rps/contract';
import { getGameReader } from '@/web3/reader';
import { wallet, restoreWalletAccount } from '@/web3/wallet';
import { ensureGameAllowance } from '@/web3/approval';
import { show_popup } from '@/pop_components';
import { fetchAllHouseBets, getHouseGame, houseErrorMessage, normalizeHouseRound } from '@/web3/houseGame/contract';
import { houseGameAbi } from '@/web3/houseGame/abi';
import { getHouseRouter } from '@/web3/houseGame/config';
import { formatStake, houseSelections, verifyHouseRound } from '@/web3/houseGame/rules';
import { ensureHouseShadowWallet, getHouseShadowWallet, houseGasPerRound, houseRoundTaskKey } from '@/web3/houseGame/shadow';
import type { ShadowWallet } from '@/web3/shadowWallet';
import { DRAW_OUTCOME, DRAW_STATUS, isForfeitRound, isVirtualRound } from '@/web3/drawRound';
import { SignatureRefusedError, type ShadowWalletState } from '@/web3/shadowWallet';

export function useHouseGame(getKind: () => HouseGameKind) {
  const { t, te } = useI18n();
  const store = useWeb3WalletStore();
  const clock = ref(Date.now() / 1000);
  const state = reactive({
    kind: getKind(), tokens: getRpsStakeTokens(), token: ethers.constants.AddressZero,
    tokenInfo: null as RpsTokenInfo | null, tokenInfos: {} as Record<string, RpsTokenInfo>, tokenBalances: {} as Record<string, string | null>, round: null as HouseRound | null,
    recent: [] as HouseRound[], bets: [] as HouseBet[], claimableBets: [] as HouseBet[], betTotal: '0', limit: 20,
    multipliers: [] as number[], duration: 0, cutoff: 0, domain: '',
    liquidity: '0', minBet: '0', maxBet: '0', allowed: false, paused: false,
    allowedTokens: {} as Record<string, boolean>, caps: {} as Record<string, string>,
    withdrawals: [] as { token: string; amount: string; symbol: string; decimals: number }[],
    bettingOpen: false, clockOffset: 0, syncedAt: 0, busy: false, loading: true, loadingMore: false, error: '',
    verified: null as boolean | null,
    /** 最新真实局号；判断虚拟局用（`round.id > roundCount`）。 */
    roundCount: '0',
    /** 当前局是不是虚拟局（还不存在、时间会随区块滑动，不可倒数）。 */
    virtual: false,
    /** 「开奖中」的那一局：截止后 getCurrentRound 立刻换成下一个虚拟局，要另外读最新真实局。 */
    drawing: null as HouseRound | null,
    /** 游戏钱包状态；null = 还没签章。 */
    shadow: null as ShadowWalletState | null,
    /** 玩家拒签过，下注区维持锁住。 */
    signatureRefused: false,
    /**
     * 【补充说明】`canPlay(account)`：这个账号现在能不能下注（v1.1.0 黑白名单）。
     * 使用说明：规则由合约算好，前端只看布尔值，不要自己组 `accessMode` / `accessListed`。
     *   读失败或还没连钱包时维持 true：合约仍会把关，不要因此把所有人挡住。
     *   只挡下注与开局；开奖、领奖、提领、推进都不看它（被停权的玩家仍要能把已押的钱领回）。
     */
    playerAllowed: true,
  });
  let stopped = false;
  let generation = 0;
  let shadowUnsubscribe: (() => void) | undefined;
  // markRaw：游戏钱包有 getter 与闭包，不要被 reactive 代理包住。
  const shadowWallet = shallowRef<ShadowWallet | null>(null);
  let polling = false;
  let lastPollAt = 0;
  let lastBlockSync = 0;
  let lastDetailsSync = 0;
  let forceRefresh = true;
  let fingerprint = '';
  let pollTimer: number | undefined;
  let clockTimer: number | undefined;
  const verified = new Map<string, boolean>();
  const account = computed(() => store.walletAddress);
  const now = computed(() => clock.value + state.clockOffset);
  const canBet = computed(() => !state.loading && !state.busy && !store.paying && !state.error && state.allowed && !state.paused && state.playerAllowed
    && state.bettingOpen && state.round?.status === DRAW_STATUS.Open && !state.signatureRefused
    // 虚拟局还没开始计时，随时可以下注（第一注就开局）；真实局要留 3 秒缓冲给钱包确认。
    && (state.virtual || state.round.betDeadline - now.value > 3) && clock.value - state.syncedAt < 5);
  /** 倒数秒数；虚拟局回 0（时间会随区块滑动，不可倒数）。 */
  const remaining = computed(() => {
    const round = state.round;
    if (!round || round.status !== DRAW_STATUS.Open || state.virtual) return 0;
    return Math.max(0, Math.ceil((round.betDeadline > now.value ? round.betDeadline : round.revealTime) - now.value));
  });
  /** 虚拟局可下注的完整时长（`roundDuration − betCutoff`），用来代替倒数。 */
  const betWindow = computed(() => Math.max(0, state.duration - state.cutoff));
  const statusLabel = computed(() => {
    if (state.loading) return '加载中';
    if (!state.round) return '下一局即将开始';
    // 虚拟局：还没有人下注，时间要等第一注才定下来。
    if (state.virtual) return '等待第一注';
    if (state.round.status === DRAW_STATUS.Revealed) {
      return isForfeitRound(state.round) ? '流局未在期限内开奖' : '已开奖，下一局即将开始';
    }
    if (state.bettingOpen && state.round.betDeadline - now.value > 3) return '距离停止下注';
    if (state.round.betDeadline > now.value) return '即将停止下注';
    return '等待开奖';
  });
  /** 「开奖中」那一局的阶段文案（已截止但还没开奖）。 */
  const drawingLabel = computed(() => {
    const round = state.drawing;
    if (!round) return '';
    if (round.lockBlock === 0) return '已停止下注等待锁定';
    return now.value < round.revealTime ? '已锁定等待开奖' : '开奖中';
  });
  /** 有自己的注还没开奖完，关页前要提醒。 */
  const hasPendingBets = computed(() => state.bets.some(bet => Number(bet.outcome) === DRAW_OUTCOME.Pending) || state.claimableBets.length > 0);
  const claimable = computed(() => state.claimableBets);

  /**
   * 【补充说明】把一局交给游戏钱包推进（lock → reveal → claim）。
   * 使用说明：依 key 幂等；下注成功后立刻排一次，之后每轮轮询也会从注单重新推出来，
   *   所以就算 IndexedDB 被清掉或页面刷新，待办都能补回来。
   */
  function enqueueRound(owner: string, roundId: string): void {
    const shadow = getHouseShadowWallet(state.kind, owner);
    if (!shadow) return;
    shadow.enqueue({ key: houseRoundTaskKey(roundId), kind: 'round', args: { id: roundId } });
    void shadow.pump();
  }

  function selection(value: string) { return houseSelections(state.kind).find(item => item.value === value); }
  /** `maxBetAmount` 在 roundId 与 token 之间的注项参数；牌九没有注项。 */
  function maxBetArgs(kind: HouseGameKind, item: { kind: number; number: number; pick: number }): number[] {
    if (kind === 'dice') return [item.kind, item.number];
    return kind === 'paigow' ? [] : [item.pick];
  }
  function odds(value: string) { const item = selection(value); return item ? (state.multipliers[item.code] || 0) / 10000 : 0; }
  function label(bet: HouseBet) {
    return houseSelections(state.kind).find(item => state.kind === 'dice' ? item.kind === bet.kind && item.number === bet.number : item.pick === bet.pick)?.label ?? '—';
  }
  function tokenLabel(address: string) {
    return state.tokenInfos[address.toLowerCase()]?.symbol || state.tokens.find(item => item.address.toLowerCase() === address.toLowerCase())?.label || 'TOKEN';
  }
  function tokenDecimals(address: string) { return state.tokenInfos[address.toLowerCase()]?.decimals ?? 18; }

  async function poll(force = false): Promise<void> {
    if (polling || stopped) { forceRefresh ||= force; return; }
    polling = true;
    lastPollAt = Date.now();
    const version = generation;
    const kind = state.kind;
    const tokenAddress = state.token;
    const owner = account.value;
    const valid = () => !stopped && version === generation && tokenAddress === state.token && owner === account.value;
    try {
      const reader = getGameReader();
      const game = getHouseGame(kind);
      const [cur, count, block] = await Promise.all([
        game.getCurrentRound(),
        game.roundCount() as Promise<ethers.BigNumber>,
        force || forceRefresh || Date.now() - lastBlockSync >= 15000 ? reader.getBlock('latest') : null,
      ]);
      if (!valid()) return;
      const round = normalizeHouseRound(cur.round);
      if (state.round?.id !== round.id) state.caps = {};
      state.round = round.id === '0' ? null : round;
      state.roundCount = count.toString();
      // 虚拟局还不存在：不可以对它 getRound / getRoundBetIds，也不要倒数。
      state.virtual = round.id !== '0' && isVirtualRound(round.id, state.roundCount);
      state.bettingOpen = Boolean(cur.bettingOpen);
      if (block) {
        state.clockOffset = Math.max(0, block.timestamp - Date.now() / 1000);
        lastBlockSync = Date.now();
      }
      // 截止后 getCurrentRound 立刻换成下一个虚拟局，所以「开奖中」要另外读最新真实局。
      if (count.gt(0)) {
        const latest = normalizeHouseRound(await game.getRound(count.toString()));
        if (!valid()) return;
        const pending = latest.status === DRAW_STATUS.Open
          && (latest.lockBlock !== 0 || now.value >= latest.betDeadline);
        state.drawing = pending ? latest : null;
      } else {
        state.drawing = null;
      }
      const nextFingerprint = `${round.id}:${round.status}:${round.betCount}:${state.drawing?.lockBlock ?? ''}`;
      const heavy = force || forceRefresh || nextFingerprint !== fingerprint || Date.now() - lastDetailsSync >= 15000;
      if (heavy) {
        forceRefresh = false;
        const [recent, history, liquidity, limits, multipliers, duration, cutoff, domain, paused, allowed, info, playerAllowed] = await Promise.all([
          game.getRecentResults(10), owner ? reader.getBlockNumber().then(blockTag => fetchAllHouseBets(game, owner, blockTag, () => { if (!valid()) throw new Error('页面或钱包已切换，已停止领取'); })) : { bets: [], total: '0' },
          game.availableLiquidity(tokenAddress), game.betLimits(tokenAddress),
          kind === 'coin' ? game.multiplierBps().then((bps: number) => [0, Number(bps), Number(bps)])
            : kind === 'paigow' ? game.multiplierBps().then((bps: number) => [Number(bps)])
              : game.getMultipliers(),
          game.roundDuration(), game.betCutoff(), game.RESULT_DOMAIN(), game.isPaused(),
          Promise.all(state.tokens.map(async token => [token.address.toLowerCase(), Boolean(await game.isTokenAllowed(token.address))] as const)),
          resolveRpsToken(tokenAddress, reader),
          // 还没连钱包不用读；读失败当作可玩（合约仍会把关）。
          owner ? game.canPlay(owner).catch(() => true) : true,
        ]);
        if (!valid()) return;
        state.recent = Array.from(recent as ethers.utils.Result[], normalizeHouseRound);
        state.bets = history.bets.slice(0, state.limit);
        state.claimableBets = history.bets.filter(bet => bet.claimable && !bet.claimed);
        state.betTotal = history.total;
        state.liquidity = liquidity.toString(); state.minBet = limits.minBet.toString(); state.maxBet = limits.maxBet.toString();
        state.multipliers = Array.from(multipliers as number[], Number);
        state.duration = Number(duration); state.cutoff = Number(cutoff); state.domain = domain;
        state.paused = Boolean(paused); state.allowedTokens = Object.fromEntries(allowed); state.allowed = !!state.allowedTokens[tokenAddress.toLowerCase()];
        state.playerAllowed = Boolean(playerAllowed);
        state.tokenInfo = info;
        const tokenAddresses = [...new Set([tokenAddress, ...state.tokens.map(item => item.address), ...state.bets.map(bet => bet.token)])];
        const withdrawals = owner ? await Promise.all(tokenAddresses.map(async address => {
          const metadata = await resolveRpsToken(address, reader);
          const [amount, balance] = await Promise.all([
            game.pendingWithdrawal(address, owner) as Promise<ethers.BigNumber>,
            getRpsTokenBalanceWei(metadata, owner, reader).then(amount => formatStake(amount, metadata.decimals)).catch(() => null),
          ]);
          return { token: address, amount: amount.toString(), symbol: metadata.symbol, decimals: metadata.decimals, metadata, balance, positive: amount.gt(0) };
        })) : [];
        if (!valid()) return;
        state.tokenBalances = Object.fromEntries(withdrawals.map(row => [row.token.toLowerCase(), row.balance]));
        state.tokenInfos = { ...state.tokenInfos, [info.address.toLowerCase()]: info, ...Object.fromEntries(withdrawals.map(row => [row.token.toLowerCase(), row.metadata])) };
        state.withdrawals = withdrawals.filter(row => row.positive);
        const latest = state.recent[0];
        if (latest) {
          const verificationKey = `${kind}:${game.address}:${latest.id}`;
          // 流局没有结果可验证，不要当成验证失败。
          if (isForfeitRound(latest)) {
            state.verified = null;
          } else {
            if (!verified.has(verificationKey)) {
              const lockBlock = await reader.getBlock(latest.lockBlock).catch(() => null);
              // 节点不保留很旧的区块时读不到 hash，这时不下结论（维持 null）。
              if (lockBlock?.hash) {
                verified.set(verificationKey, verifyHouseRound(kind, latest, domain)
                  && lockBlock.hash.toLowerCase() === latest.entropy.toLowerCase());
              }
            }
            if (valid()) state.verified = verified.get(verificationKey) ?? null;
          }
        }

        // 把自己押过、还没结束或中奖未领的局交给游戏钱包推进（lock → reveal → claim）。
        if (owner) {
          const shadow = getHouseShadowWallet(kind, owner);
          if (shadow) {
            const ids = new Set<string>();
            for (const bet of history.bets) {
              if (Number(bet.outcome) === DRAW_OUTCOME.Pending || (bet.claimable && !bet.claimed)) ids.add(bet.roundId);
            }
            for (const id of ids) shadow.enqueue({ key: houseRoundTaskKey(id), kind: 'round', args: { id } });
            void shadow.pump();
          }
        }
        fingerprint = nextFingerprint;
        lastDetailsSync = Date.now();
      }
      if (valid()) { state.error = ''; state.loading = false; state.syncedAt = Date.now() / 1000; }
    } catch (error) {
      if (valid()) { state.error = houseErrorMessage(kind, error); state.loading = false; }
    } finally { polling = false; }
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
    }
    catch (error) {
      if (!stopped && version === generation) notify(houseErrorMessage(state.kind, error));
      await poll(true);
      return false;
    }
    finally { state.busy = false; }
  }

  /**
   * 【补充说明】开启游戏钱包并订阅状态。
   * 使用说明：拒签时不存任何私钥，下注区维持锁住，由「确认签章」重试。
   */
  async function attachShadow(owner: string, silent: boolean): Promise<void> {
    try {
      const shadow = await ensureHouseShadowWallet(state.kind, owner);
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
      if (!silent) notify(houseErrorMessage(state.kind, error));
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
  async function quote(value: string): Promise<string> {
    const item = selection(value);
    const round = state.round;
    const token = state.token;
    const gen = generation;
    const info = state.tokenInfo;
    if (!item || !info || !round) return '0';
    const game = getHouseGame(state.kind);
    const max: ethers.BigNumber = await game.maxBetAmount(round.id, ...maxBetArgs(state.kind, item), token);
    if (gen === generation && token === state.token && round.id === state.round?.id) state.caps[value] = max.toString();
    return formatStake(max, info.decimals);
  }

  async function place(lines: HouseBetLine[], onAccepted?: (value: string) => void): Promise<boolean> {
    return run(async () => {
      const kind = state.kind;
      const tokenAddress = state.token;
      const roundId = state.round?.id;
      const version = generation;
      const assertContext = () => { if (generation !== version || stopped) throw new Error('页面或钱包已切换，已停止提交后续下注'); };
      if (!canBetIgnoringBusy() || !roundId) throw new Error('本期即将停止下注，请押下一期');
      if (!lines.length) throw new Error('请先选择下注项目');
      const owner = await wallet.requestAccounts();
      assertContext();
      const info = await resolveRpsToken(tokenAddress);
      const game = getHouseGame(kind);
      const native = tokenAddress.toLowerCase() === ethers.constants.AddressZero;
      const specs = lines.map(line => {
        const item = houseSelections(kind).find(item => item.value === line.value);
        if (!item) throw new Error('注单内容无效');
        let amount: ethers.BigNumber;
        try { amount = ethers.utils.parseUnits(line.amount, info.decimals); } catch { throw new Error('下注金额格式错误'); }
        if (amount.lte(0)) throw new Error('下注金额必须大于0');
        return { ...item, amount };
      });
      // canPlay 读失败（RPC 错误、旧版 router 没这个函数）当作可玩：合约仍会把关，不要因此把所有人挡住。
      const [limits, allowed, paused, canPlay] = await Promise.all([
        game.betLimits(tokenAddress), game.isTokenAllowed(tokenAddress), game.isPaused(),
        game.canPlay(owner).catch(() => true),
      ]);
      if (!allowed || paused) throw new Error(paused ? '游戏暂停中，暂不接受下注' : '此代币不开放下注');
      // 黑白名单只挡下注与开局；被挡时不要送注定失败的交易，也不要先补手续费、授权。
      if (!canPlay) { state.playerAllowed = false; throw new Error('此账号暂时不能玩这款游戏'); }
      for (const line of specs) {
        if (line.amount.lt(limits.minBet)) throw new Error(t('单注最少 {amount} {symbol}', { amount: formatStake(limits.minBet, info.decimals), symbol: info.symbol }));
        if (!ethers.BigNumber.from(limits.maxBet).isZero() && line.amount.gt(limits.maxBet)) throw new Error(t('单注最多 {amount} {symbol}', { amount: formatStake(limits.maxBet, info.decimals), symbol: info.symbol }));
      }
      const total = specs.reduce((sum, line) => sum.add(line.amount), ethers.constants.Zero);
      const balance = await getRpsTokenBalanceWei(info, owner);
      if (balance.lt(total) || native && balance.eq(total)) throw new Error(native ? '余额不足：下注之外还要预留 gas' : '代币余额不足');
      // 游戏钱包余额不足一局时，在同一次点击里先用主钱包补足（多跳一次钱包确认）。
      const shadow = await ensureHouseShadowWallet(kind, owner);
      assertContext();
      // 注数 = 自己这一局已有的注 + 这张注单的项数。
      const mine = state.bets.filter(bet => bet.roundId === roundId).length;
      await shadow.ensureGas(houseGasPerRound(mine + specs.length));
      assertContext();
      await ensureGameAllowance(tokenAddress, game.address, owner, total);
      async function assertStillOpen() {
        assertContext();
        const [cur, block] = await Promise.all([game.getCurrentRound(), getGameReader().getBlock('latest')]);
        assertContext();
        // 虚拟局还没开始计时（第一注才定下时间），不能用 betDeadline 挡。
        const virtual = isVirtualRound(cur.round.id.toString(), (await game.roundCount()).toString());
        assertContext();
        if (!cur.bettingOpen || cur.round.id.toString() !== roundId
          || (!virtual && Number(cur.round.betDeadline) - Math.max(Date.now() / 1000, block.timestamp) <= 3)) {
          throw new Error('已授权，但本期已停止下注，请押下一期');
        }
      }
      await assertStillOpen();
      if (kind === 'dice') {
        const bets = specs.map(({ kind, number, amount }) => ({ kind, number, amount }));
        const value = native ? total : 0;
        await game.callStatic.placeBets!(roundId, tokenAddress, bets, { from: owner, value });
        assertContext();
        await wallet.writeContract({ account: owner, address: game.address, abi: houseGameAbi(kind), method: 'placeBets', args: [roundId, tokenAddress, bets], value });
        specs.forEach(line => onAccepted?.(line.value));
        enqueueRound(owner, roundId);
      } else {
        for (const line of specs) {
          await assertStillOpen();
          const max: ethers.BigNumber = await game.maxBetAmount(roundId, ...maxBetArgs(kind, line), tokenAddress);
          assertContext();
          if (line.amount.gt(max)) throw new Error(t('超过单注上限 {amount} {symbol}', { amount: formatStake(max, info.decimals), symbol: info.symbol }));
          const args = kind === 'paigow' ? [roundId, tokenAddress, line.amount] : [roundId, line.pick, tokenAddress, line.amount];
          await wallet.writeContract({ account: owner, address: game.address, abi: houseGameAbi(kind), method: 'placeBet', args, value: native ? line.amount : 0 });
          onAccepted?.(line.value);
          enqueueRound(owner, roundId);
        }
      }
      return '下注成功';
    });
  }

  function canBetIgnoringBusy() {
    return !state.loading && !state.error && state.allowed && !state.paused && state.playerAllowed && state.bettingOpen
      && state.round?.status === DRAW_STATUS.Open
      && (state.virtual || state.round.betDeadline - now.value > 3) && clock.value - state.syncedAt < 5;
  }
  async function claim(ids?: string[]) {
    return run(async () => {
      const owner = account.value;
      if (!owner) throw new Error('请先连接钱包');
      const kind = state.kind;
      const router = getHouseRouter(kind);
      const version = generation;
      const assertCurrent = () => {
        if (stopped || version !== generation || owner !== account.value || kind !== state.kind || router !== getHouseRouter(kind)) throw new Error('页面或钱包已切换，已停止领取');
      };
      let claimIds = ids ? [...new Set(ids)] : undefined;
      if (!claimIds) {
        const blockTag = await getGameReader().getBlockNumber();
        assertCurrent();
        const history = await fetchAllHouseBets(getHouseGame(kind), owner, blockTag, assertCurrent);
        state.claimableBets = history.bets.filter(bet => bet.claimable && !bet.claimed);
        state.betTotal = history.total;
        claimIds = state.claimableBets.map(bet => bet.id);
      }
      assertCurrent();
      if (!claimIds.length) return '没有可领取的款项';
      await wallet.writeContract({ account: owner, address: router, abi: houseGameAbi(kind), method: 'claim', args: [claimIds] });
      if (!stopped && version === generation) {
        const claimedIds = new Set(claimIds);
        state.claimableBets = state.claimableBets.filter(bet => !claimedIds.has(bet.id));
        for (const bet of state.bets) {
          if (claimedIds.has(bet.id)) { bet.claimed = true; bet.claimable = false; bet.claimAmount = '0'; }
        }
      }
      return '领取成功';
    });
  }
  async function withdraw(token: string) {
    return run(async () => {
      await wallet.writeContract({ address: getHouseRouter(state.kind), abi: houseGameAbi(state.kind), method: 'withdraw', args: [token] });
      return '领取成功';
    });
  }
  /**
   * 【补充说明】用主钱包推进一局（游戏钱包没 gas 时的退路）。
   * 使用说明：V2 的 `expireRound` 不是作废退款，而是「把这一局往前推一步」（lock 或 reveal）。
   *   V2 永远不会出现作废与退款：锁定区块 hash 过期就是流局、全部判输。
   */
  async function advance(roundId?: string) {
    return run(async () => {
      const id = roundId || state.drawing?.id;
      if (!id) return;
      await wallet.writeContract({ address: getHouseRouter(state.kind), abi: houseGameAbi(state.kind), method: 'expireRound', args: [id] });
      return '已推进本局';
    });
  }
  /** 注单分页：记录列表滚到底部会连续触发，这里用 loadingMore 把页码推进收敛成一页一次。 */
  async function more() {
    if (state.loadingMore || state.bets.length >= Number(state.betTotal)) return;
    state.loadingMore = true;
    state.limit += 20;
    try { await poll(true); } finally { state.loadingMore = false; }
  }

  /**
   * 【补充说明】有注还没开奖完时关页要确认。
   * 使用说明：游戏钱包只在页面开着时运作；没人送 lock / reveal 时，
   *   锁定区块的 hash 一过期就是流局、全部判输，没有退款。
   */
  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (!hasPendingBets.value) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function onVisibilityChange() {
    if (!document.hidden) {
      clock.value = Date.now() / 1000;
      void poll(true);
    }
  }

  watch(() => [getKind(), state.token, account.value] as const, ([kind, , owner], [previousKind, , previousOwner]) => {
    generation++; state.kind = kind as HouseGameKind; state.loading = true; state.allowed = false; state.caps = {};
    state.playerAllowed = true;
    if (kind !== previousKind || owner !== previousOwner) state.tokenBalances = {};
    state.tokenInfo = null; state.bets = []; state.claimableBets = []; state.betTotal = '0'; state.withdrawals = []; state.error = ''; forceRefresh = true;
    state.liquidity = '0'; state.minBet = '0'; state.maxBet = '0';
    state.round = null; state.recent = []; state.verified = null; state.syncedAt = 0; state.multipliers = [];
    void poll(true);
  });
  onMounted(() => {
    void poll(true);
    // 静默恢复不主动要求签章；已经签过的会直接从 IndexedDB 读回来。
    void restoreWalletAccount().then(owner => { if (owner) return attachShadow(owner, true); }).catch(() => {});
    // 普通倒计时在本地更新；临近封盘与开奖时才提高链上查询频率。
    pollTimer = window.setInterval(() => {
      if (document.hidden) return;
      const round = state.round;
      const interval = round?.status === 1 && round.betDeadline - now.value <= 15 ? 1000 : 3000;
      if (Date.now() - lastPollAt >= interval) void poll();
    }, 1000);
    clockTimer = window.setInterval(() => { clock.value = Date.now() / 1000; }, 250);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
  });
  onBeforeUnmount(() => {
    stopped = true; generation++; window.clearInterval(pollTimer); window.clearInterval(clockTimer);
    shadowUnsubscribe?.();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('beforeunload', onBeforeUnload);
  });
  /** 一局的游戏手续费预算：按自己这一局已有的注数算（至少一注）。 */
  const gasPerRound = computed(() => houseGasPerRound(
    Math.max(1, state.bets.filter(bet => bet.roundId === state.round?.id).length)));

  return reactive({
    state, account, now, canBet, remaining, betWindow, statusLabel, drawingLabel, hasPendingBets, claimable,
    shadowWallet, gasPerRound,
    odds, label, tokenLabel, tokenDecimals, connect, signShadow, quote, place, claim, withdraw, advance, more,
    refresh: () => poll(true),
  });
}

export type HouseGameController = ReturnType<typeof useHouseGame>;
