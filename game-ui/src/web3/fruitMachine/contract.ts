import { readRakeBps } from '@/web3/houseRake';
import { ethers } from 'ethers';
import type { ArcadeBonusMode, ArcadeCell } from '@/type/arcade';
import type { FruitLimits, FruitOdds, FruitPreview, FruitSpin } from '@/type/fruitMachine';
import { FRUIT_MODES } from '@/type/fruitMachine';
import { ARCADE_PROGRAMS } from '@/utils/arcadePrograms';
import { getGameReader } from '@/web3/reader';
import { getFruitRouter } from './config';
import { FRUIT_GAME_ABI } from './abi';

/**
 * 【补充说明】经典水果机 V2 的链上读取。
 *
 * 用途：盘面、押注限制、游戏余额、转盘结果。
 * 使用场景：`composables/useFruitMachine`、游戏钱包待办。
 * 使用说明：盘面读 `board()`，开奖读 `computeResult` / `previewSpin`，派彩读 `payoutOf`；
 *   **不要**自己实作权重表或抄原型写死的 30%，营运方随时可以调整机率表。
 */

export function getFruitGame(provider?: ethers.providers.Provider): ethers.Contract {
  return new ethers.Contract(getFruitRouter(), FRUIT_GAME_ABI, provider ?? getGameReader());
}

/** `board()` 里 8 = LUCK（不计奖）。 */
const LUCK_SYMBOL = 8;

/**
 * 【补充说明】读链上盘面，转成页面画盘用的 24 格。
 * 使用说明：`small` 只影响图示大小，倍率一律用链上回传的值；盘面是结算协议，
 *   不要拿本机写死的那张表去画，营运方换 impl 时才不会画错。
 */
export async function fetchFruitBoard(symbolIds: readonly string[], provider?: ethers.providers.Provider): Promise<ArcadeCell[]> {
  const [symbols, multipliers] = await getFruitGame(provider).board() as [ArrayLike<number>, ArrayLike<number>];
  const cells = Array.from({ length: 24 }, (_, index) => {
    const symbol = Number(symbols[index]);
    const multiplier = Number(multipliers[index]);
    return { symbol: symbol === LUCK_SYMBOL ? 'luck' : symbolIds[symbol] ?? 'luck', multiplier };
  });
  // 大图示 = 这个图案在盘面上最高的那个倍率；其余同图案的格子画成小图示。
  const best = new Map<string, number>();
  for (const cell of cells) best.set(cell.symbol, Math.max(best.get(cell.symbol) ?? 0, cell.multiplier));
  return cells.map(cell => ({ ...cell, small: cell.symbol !== 'luck' && cell.multiplier < (best.get(cell.symbol) ?? 0) }));
}

export function normalizeFruitSpin(raw: ethers.utils.Result): FruitSpin {
  return {
    player: String(raw.player), token: String(raw.token), stake: raw.stake.toString(),
    houseStake: raw.houseStake.toString(), payout: raw.payout.toString(),
    bets: Array.from(raw.bets as ArrayLike<ethers.BigNumber>, value => value.toString()),
    status: Number(raw.status), mode: Number(raw.mode), target: Number(raw.target), lit: Number(raw.lit),
    forfeited: Boolean(raw.forfeited), spinBlock: Number(raw.spinBlock),
    fromBalance: Boolean(raw.fromBalance), oddsId: Number(raw.oddsId),
  };
}

export function normalizeFruitPreview(raw: ethers.utils.Result): FruitPreview {
  return {
    phase: Number(raw.phase), mode: Number(raw.mode), target: Number(raw.target),
    lit: Number(raw.lit), payout: raw.payout.toString(),
  };
}

/**
 * 【补充说明】送出前要读的全部限制。
 * 使用说明：每次转盘前重读。`canPlay` 一律传**主钱包**地址（`spinFor` 查的也是主钱包），
 *   读失败当作可玩：合约仍会把关。
 */
export async function fetchFruitLimits(token: string, account: string | null): Promise<FruitLimits> {
  const game = getFruitGame();
  const [allowed, paused, minStake, cap, symbolCap, available, balance, delegate, canPlay, rakeBps] = await Promise.all([
    game.isTokenAllowed(token) as Promise<boolean>,
    game.isPaused() as Promise<boolean>,
    game.minStake(token) as Promise<ethers.BigNumber>,
    game.maxStakeCap(token) as Promise<ethers.BigNumber>,
    game.maxSymbolStake(token) as Promise<ethers.BigNumber>,
    game.availableLiquidity(token) as Promise<ethers.BigNumber>,
    account ? (game.pendingWithdrawal(token, account) as Promise<ethers.BigNumber>) : Promise.resolve(ethers.constants.Zero),
    account ? (game.delegateOf(account) as Promise<string>) : Promise.resolve(ethers.constants.AddressZero),
    account ? (game.canPlay(account) as Promise<boolean>).catch(() => true) : Promise.resolve(true),
    readRakeBps(game, token),
  ]);
  return {
    allowed: Boolean(allowed), paused: Boolean(paused), canPlay: Boolean(canPlay),
    minStake: minStake.toString(), maxStakeCap: cap.toString(), maxSymbolStake: symbolCap.toString(),
    available: available.toString(), balance: balance.toString(), delegate: String(delegate), rakeBps,
  };
}

/**
 * 【补充说明】读目前生效的机率表（规则说明用）。
 * 使用说明：收到 `OddsSet` 或打开说明时重读；节目机率 = 权重 / 合计 × 进 LUCK 机率。
 */
export async function fetchFruitOdds(provider?: ethers.providers.Provider): Promise<FruitOdds> {
  const game = getFruitGame(provider);
  const id: ethers.BigNumber = await game.currentOddsId();
  const table = await game.odds(id);
  const modes = Array.from(table.modes as ArrayLike<number>, Number);
  const total = modes.reduce((sum, weight) => sum + weight, 0);
  const luck = Number(table.luckBps) / 100;
  return {
    id: id.toNumber(),
    luck,
    // modes 的顺序是 mode 2～16（开火车…大满贯）。
    modes: modes.map((weight, index) => ({
      mode: FRUIT_MODES[index + 2] as ArcadeBonusMode,
      percent: total ? luck * weight / total : 0,
    })),
    rtp: Array.from(table.rtpPpm as ArrayLike<ethers.BigNumber>, value => Number(value) / 10000),
  };
}

/** 从下注交易的 receipt 取出转盘编号。 */
export function fruitSpinIdFromReceipt(receipt: ethers.providers.TransactionReceipt, game: ethers.Contract, account: string): string {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== game.address.toLowerCase()) continue;
    try {
      const parsed = game.interface.parseLog(log);
      if (parsed.name === 'SpinPlaced' && String(parsed.args.player).toLowerCase() === account.toLowerCase()) {
        return parsed.args.id.toString();
      }
    } catch { /* 同一笔里还有顺手结算的事件，解不出来就跳过 */ }
  }
  throw new Error('交易成功但找不到转盘事件');
}

/**
 * 【补充说明】游戏余额那条路为什么走不通（`''` = 走得通）。
 *
 * 用途：决定这一转要走 `spinFor`（游戏余额、不跳钱包）还是主钱包 `spin`，
 *   并给出一句能直接显示给玩家的原因。
 * 使用场景：`composables/useFruitMachine` 的 `balanceRouteBlocker`。
 * 使用说明：余额、授权、游戏手续费是三件**不同**的事，一定要分开讲——玩家看着
 *   93 个代币的余额却被告知「余额不足」，只会以为我们算错了。
 *   `delegate` 是 0（撤销过、充值时没带 delegate、或余额来自 `PayoutDeferred` 的
 *   退款）算**没有授权**而不是余额问题，而且这种情况送一笔 `setDelegate` 就能解决。
 */
export function fruitBalanceRouteBlocker(params: {
  /** 这台装置的游戏钱包地址；还没签章时为 null。 */
  shadowAddress: string | null;
  /**
   * 游戏手续费不够。
   * 使用说明：不能只看待办的 `blocked`——它要等一笔交易因余额不足失败才会变 true，
   *   在那之前余额可能已经不够一转，`spinFor` 会先白送失败一次。所以呼叫方要把
   *   `budget(G_ROUND).enough` 一起算进来。
   */
  blocked: boolean;
  /** `delegateOf(player)`：能替玩家 `spinFor` 的地址，0 = 没授权。 */
  delegate: string;
  /** `pendingWithdrawal(token, player)`：游戏余额。 */
  balance: ethers.BigNumberish;
  /** 这一转的押注合计。 */
  stake: ethers.BigNumberish;
}): string {
  if (!params.shadowAddress) return '需要签章才能建立游戏钱包';
  if (params.blocked) return '游戏手续费不足';
  if (params.delegate.toLowerCase() !== params.shadowAddress.toLowerCase()) {
    return params.delegate.toLowerCase() === ethers.constants.AddressZero
      ? '游戏余额尚未授权这个游戏钱包' : '游戏余额授权给了另一个游戏钱包';
  }
  const stake = ethers.BigNumber.from(params.stake);
  if (stake.isZero()) return '请先押注';
  return ethers.BigNumber.from(params.balance).lt(stake) ? '游戏余额不足，请先充值' : '';
}

/**
 * 【补充说明】游戏余额那条路「除了手续费之外」都备妥了吗。
 *
 * 用途：决定要不要在送出前先补一次游戏手续费。
 * 使用场景：`composables/useFruitMachine` 的 `spinOnce`。
 * 使用说明：余额够、delegate 是这把游戏钱包，就只差手续费——这时该先补一次
 *   （主钱包确认一次）再走 `spinFor`，**不要**补完又改走主钱包 `spin`：
 *   那样要确认两次，而且根本没用到玩家已经充进去的游戏余额。
 */
export function fruitBalanceReady(params: {
  shadowAddress: string | null;
  delegate: string;
  balance: ethers.BigNumberish;
  stake: ethers.BigNumberish;
}): boolean {
  if (!params.shadowAddress) return false;
  if (params.delegate.toLowerCase() !== params.shadowAddress.toLowerCase()) return false;
  const stake = ethers.BigNumber.from(params.stake);
  return stake.gt(0) && ethers.BigNumber.from(params.balance).gte(stake);
}

/**
 * 【补充说明】要不要显示「游戏余额授权给了别的游戏钱包」那条横幅。
 *
 * 用途：横幅旁边那颗按钮会送一笔 `setDelegate`，所以只在真的有用时才出现。
 * 使用场景：`composables/useFruitMachine` 的 `delegateMismatch`。
 * 使用说明：**一定要先有游戏余额**。刚连上钱包、还没充值过的玩家 `delegateOf` 本来
 *   就是 0，这时叫他去授权是纯噪音：没有余额可花，而且 `deposit` 自己就会把
 *   delegate 设成这把游戏钱包。有余额但 delegate 是 0（撤销过、充值时没带 delegate、
 *   或余额来自 `PayoutDeferred` 的退款）仍要显示，否则那笔钱只能提领、花不掉。
 */
export function fruitNeedsDelegateFix(params: {
  shadowAddress: string | null;
  delegate: string;
  balance: ethers.BigNumberish;
}): boolean {
  if (!params.shadowAddress) return false;
  if (ethers.BigNumber.from(params.balance).isZero()) return false;
  return params.delegate.toLowerCase() !== params.shadowAddress.toLowerCase();
}

/** `lit` 位图 → 亮着的格子索引。 */
export function litCellsOf(lit: number): number[] {
  const cells: number[] = [];
  for (let index = 0; index < 24; index += 1) if ((lit >> index) & 1) cells.push(index);
  return cells;
}

/** 合约的 mode 编号 → 页面的节目名称（动画、语音、规则说明共用）。 */
export function fruitModeOf(mode: number): 'normal' | ArcadeBonusMode {
  return FRUIT_MODES[Number(mode)] ?? 'normal';
}

/** 节目的显示名称；一般盘回空字串。 */
export function fruitModeLabel(mode: number): string {
  const name = fruitModeOf(mode);
  return name === 'normal' ? '' : ARCADE_PROGRAMS[name].label;
}
