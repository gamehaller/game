import { ethers } from 'ethers';
import { PreflightError, type ShadowTask, type ShadowTaskContext, type ShadowTaskResult } from '@/web3/shadowWallet';

/**
 * 【补充说明】对战类（剪刀石头布、九点半）V2 的共用逻辑。
 *
 * 用途：两款游戏的「开局区块 hash 何时过期」「什么时候该 reveal、什么时候该 settleExpired」完全相同，
 *   只有 ABI、router 与本机 vault 不同，所以抽成一份。
 * 使用场景：`web3/rps/*`、`web3/nineThirty/*`。
 * 使用说明：庄家的牌 / 出拳都由开局区块的 hash 决定，所以开牌必须等到**下一个区块**；
 *   逾时没人开牌就判庄家赢，V2 不退款。
 */

/** EIP-2935 的历史区块 hash 合约；存在时区块 hash 可读 8191 块，否则只有 256 块。 */
const EIP2935_ADDRESS = '0x0000F90827F1C53a10cb7A02335B175320002935';
export const BLOCK_HASH_WINDOW_EIP2935 = 8191;
export const BLOCK_HASH_WINDOW_LEGACY = 256;

let windowCache: { chainId: number; window: number } | undefined;

/**
 * 【补充说明】这条链的区块 hash 可读范围（块数）。
 * 使用说明：开牌的真正期限是 `revealDeadline` 与「开局区块 hash 还读得到」两者较早者。
 *   有 EIP-2935 的链 8191 块（0.45 秒一块约 61 分钟）；没有的链只有 256 块（3 秒一块约 12.8 分钟）。
 */
export async function getBlockHashWindow(provider: ethers.providers.Provider): Promise<number> {
  const network = await provider.getNetwork().catch(() => undefined);
  const chainId = Number(network?.chainId ?? 0);
  if (windowCache?.chainId === chainId) return windowCache.window;
  let window = BLOCK_HASH_WINDOW_LEGACY;
  try {
    window = (await provider.getCode(EIP2935_ADDRESS)) !== '0x' ? BLOCK_HASH_WINDOW_EIP2935 : BLOCK_HASH_WINDOW_LEGACY;
  } catch {
    // 读不到就保守当成只有 256 块，宁可把期限估短。
  }
  windowCache = { chainId, window };
  return window;
}

let blockSecondsCache: { at: number; value: number } | undefined;

/** 用最近的区块估出块秒数（各链从 0.45 秒到 12 秒都有，不能写死）。 */
export async function estimateBlockSeconds(provider: ethers.providers.Provider): Promise<number> {
  const nowMs = Date.now();
  if (blockSecondsCache && nowMs - blockSecondsCache.at < 60_000) return blockSecondsCache.value;
  try {
    const head = await provider.getBlockNumber();
    const span = Math.min(200, head);
    if (span < 2) return 1;
    const [latest, older] = await Promise.all([provider.getBlock(head), provider.getBlock(head - span)]);
    const seconds = (Number(latest.timestamp) - Number(older.timestamp)) / span;
    const value = seconds > 0 ? seconds : 1;
    blockSecondsCache = { at: nowMs, value };
    return value;
  } catch {
    return 1;
  }
}

/** 开牌剩余时间（秒）：取 `revealDeadline` 与区块 hash 过期两者较早者。 */
export async function revealSecondsLeft(params: {
  provider: ethers.providers.Provider;
  revealDeadline: number;
  createBlock?: number | null;
  chainNow: number;
}): Promise<number> {
  const byDeadline = params.revealDeadline - params.chainNow;
  if (params.createBlock == null) return Math.max(0, byDeadline);
  const [head, window, blockSeconds] = await Promise.all([
    params.provider.getBlockNumber(),
    getBlockHashWindow(params.provider),
    estimateBlockSeconds(params.provider),
  ]);
  const byHash = (params.createBlock + window - head) * blockSeconds;
  return Math.max(0, Math.min(byDeadline, byHash));
}

/**
 * 【补充说明】找出某局的开局区块号（`createBlock` 不在 `getRoundStatus` 里）。
 * 使用说明：庄家的牌取决于这个区块的 hash，而且要等它的下一个区块才能开牌，所以不可或缺。
 */
export async function findCreateBlock(
  game: ethers.Contract,
  roundId: string,
  provider: ethers.providers.Provider,
): Promise<number | null> {
  const roundCreated = game.filters.RoundCreated;
  if (!roundCreated) return null;
  const head = await provider.getBlockNumber();
  const logs = await game.queryFilter(roundCreated(roundId), Math.max(0, head - 50000), head);
  return logs.length ? logs[0]!.blockNumber : null;
}

/** 本机 vault 里这一局的开牌资料。 */
export type BattleLocalRound = { choice: number; seed: string; broken?: boolean } | null;

export type BattleRoundDeps = {
  router: string;
  iface: ethers.utils.Interface;
  /** 推进交易的 gas limit（对战类固定 350,000）。 */
  gasLimit: number;
  getBlockNumber: () => Promise<number>;
  getRoundStatus: (roundId: string) => Promise<number>;
  /** 读开局区块号；内部负责从 vault 读或查日志补回并写回。 */
  resolveCreateBlock: (roundId: string) => Promise<number | null>;
  getLocalRound: (roundId: string) => BattleLocalRound;
  markBroken: (roundId: string) => void;
};

/**
 * 【补充说明】建立「自动开牌 / 逾时结算」的待办 handler。
 *
 * 使用说明：每次都先读链上状态再决定动作，不信任本机快照。
 *   所有「预期中」的 revert 都回 `wait`，丢错误会让这个待办退避最多 60 秒而错过期限；
 *   「现在该 reveal 还是 settleExpired」交给 `eth_call` 试算的结果决定，不要自己算逾时。
 */
export function createBattleRoundHandler(deps: BattleRoundDeps) {
  return async function handleBattleRound(task: ShadowTask, ctx: ShadowTaskContext): Promise<ShadowTaskResult> {
    const roundId = task.args.id!;
    // Ready(2) 以外都没事可做：V2 只有 Ready → Settled。
    if (await deps.getRoundStatus(roundId) !== 2) return 'done';

    const createBlock = await deps.resolveCreateBlock(roundId);
    const head = await deps.getBlockNumber();
    // 开局那个区块的 hash 还没产生，当块开牌一定 revert。
    if (createBlock == null || head <= createBlock) return 'wait';

    const call = (method: string, args: unknown[]) => ctx.send({
      to: deps.router, data: deps.iface.encodeFunctionData(method, args), gasLimit: deps.gasLimit,
    });
    const revertName = (error: unknown) => error instanceof PreflightError ? error.revert?.name : undefined;

    const local = deps.getLocalRound(roundId);
    if (local && !local.broken) {
      try {
        await call('reveal', [roundId, local.choice, local.seed]);
        return 'again';
      } catch (error) {
        const name = revertName(error);
        // 别的分页或别人已经开了牌 / 结算了：下一轮读到 Settled 就收工。
        if (name === 'RoundNotReady' || name === 'AlreadyRevealed') return 'wait';
        // 本机资料与链上承诺不符：永远开不了牌，只剩等逾时结算。
        if (name === 'CommitmentMismatch' || name === 'InvalidChoice') deps.markBroken(roundId);
        else if (name !== 'RevealDeadlinePassed') throw error;
      }
    }

    // 没有 seed（别的浏览器开的局）、seed 损坏、或已经逾时：送结算让结果早点出来。
    try {
      await call('settleExpired', [roundId]);
      return 'again';
    } catch (error) {
      const name = revertName(error);
      if (name === 'RoundNotExpired' || name === 'RoundNotReady') return 'wait';
      throw error;
    }
  };
}
