import { ethers } from 'ethers';
import { estimateBlockSeconds, getBlockHashWindow } from '@/web3/battleRound';
import { PreflightError, type ShadowTask, type ShadowTaskContext, type ShadowTaskResult } from '@/web3/shadowWallet';

/**
 * 【补充说明】牌桌类（二十一点、斗牛、经典水果机）V2 的共用逻辑。
 *
 * 用途：这三款都是「一笔交易开局 → 下一个区块出结果 → 任何人送结算派彩」，
 *   差别只有 phase 的编号、结算的函数名与 ABI，所以把待办 handler 与期限计算抽成一份。
 * 使用场景：`web3/blackjack/shadow`、`web3/niuniu/shadow`、`web3/fruitMachine/shadow`。
 * 使用说明：结算的真正期限是「那笔交易所在区块的 hash 还读得到」（有 EIP-2935、0.45 秒一块
 *   的链约 61 分钟，没有 EIP-2935、3 秒一块的链只有约 12.8 分钟）。过了就判输 / 没收，**没有退款**，所以 handler 的任何
 *   「预期中」的 revert 都要回 `wait`：丢错误会让待办退避最多 60 秒而错过期限。
 */

/** 这些 revert 表示「别人已经结算过」或「现在还不能结算」，一律当成等待。 */
const STALE_REVERTS = new Set([
  'NothingToSettle', 'RoundNotActive', 'RoundNotFound', 'SpinNotFound',
]);

export type TableSettleDeps = {
  router: string;
  iface: ethers.utils.Interface;
  /** 结算交易的固定 gas limit。 */
  gasLimit: number;
  /** 读这一局现在的 phase；局已消失（被别人结算后又查不到）时回 null。 */
  getPhase: (id: string) => Promise<number | null>;
  /** 终态 phase：读到就把待办删掉。 */
  settledPhase: number;
  /** 现在可以送结算的 phase（含「逾时」那一个：它要送交易才会写进链上）。 */
  settleablePhases: readonly number[];
  /** 结算要送的函数与参数。水果机用 `settleSpins([id])`，另外两款用 `settle(id)`。 */
  encodeSettle: (id: string) => { method: string; args: unknown[] };
};

/**
 * 【补充说明】建立「出结果后自动结算」的待办 handler。
 *
 * 使用说明：每轮都先读链上 phase 再决定，所以别人（或下一局的顺手结算）先做了也没关系。
 *   不要在这里检查黑白名单：名单只挡开局，被停权的玩家已开的局一样要结算，
 *   否则会放到区块 hash 过期被判输 / 没收。
 */
export function createTableSettleHandler(deps: TableSettleDeps) {
  return async function handleTableSettle(task: ShadowTask, ctx: ShadowTaskContext): Promise<ShadowTaskResult> {
    const id = task.args.id!;
    const phase = await deps.getPhase(id);
    if (phase == null) return 'done';
    if (phase === deps.settledPhase) return 'done';
    if (!deps.settleablePhases.includes(phase)) return 'wait';
    const { method, args } = deps.encodeSettle(id);
    try {
      await ctx.send({ to: deps.router, data: deps.iface.encodeFunctionData(method, args), gasLimit: deps.gasLimit });
      return 'again';
    } catch (error) {
      if (error instanceof PreflightError && error.revert && STALE_REVERTS.has(error.revert.name)) return 'wait';
      throw error;
    }
  };
}

export type HashExpiry = {
  /** 开局（或下注）区块的 hash 还读得到几个区块。 */
  blocksLeft: number;
  /** 换算成秒；用来显示「还剩多久一定要结算」。 */
  secondsLeft: number;
};

/**
 * 【补充说明】算出「那笔交易的区块 hash 还能读多久」。
 * 使用说明：牌桌类没有 `revealDeadline` 这种链上字段，期限完全取决于 EIP-2935 的
 *   可读范围，所以要用最新区块号与估出来的出块秒数换算，不能写死。
 */
export async function hashExpiry(provider: ethers.providers.Provider, pendingBlock: number): Promise<HashExpiry> {
  if (!Number.isFinite(pendingBlock) || pendingBlock <= 0) return { blocksLeft: 0, secondsLeft: 0 };
  const [head, window, blockSeconds] = await Promise.all([
    provider.getBlockNumber(),
    getBlockHashWindow(provider),
    estimateBlockSeconds(provider),
  ]);
  const blocksLeft = Math.max(0, pendingBlock + window - head);
  return { blocksLeft, secondsLeft: Math.max(0, Math.round(blocksLeft * blockSeconds)) };
}

/**
 * 【补充说明】把「某个账号的局号」做成待办的幂等键。
 * 使用说明：每轮轮询都重新 enqueue，IndexedDB 被清掉或页面刷新后待办都能补回来。
 */
export function tableSettleTaskKey(id: string): string {
  return `settle:${id}`;
}
