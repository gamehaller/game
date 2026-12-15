import { ethers } from 'ethers';
import {
  PreflightError,
  SHADOW_GAS_LIMIT_LOCK,
  SHADOW_GAS_LIMIT_REVEAL,
  shadowGasClaim,
  type ShadowTask,
  type ShadowTaskContext,
  type ShadowTaskResult,
} from '@/web3/shadowWallet';

/**
 * 【补充说明】开奖类（猜正反、幸运数字、骰宝、牌九）V2 的共用逻辑。
 *
 * 用途：四款游戏的「虚拟局判断」「lock → reveal → claim 推进」「流局判断」完全相同，
 *   只有 ABI、router、注单读法与 `reveal` 的参数不同，所以抽成一份。
 * 使用场景：`web3/houseGame/*`、`composables/useHouseGame`。
 * 使用说明：V2 没有 daemon，第一笔下注就开局，之后 lock / reveal / claim 都要前端自己送；
 *   锁定区块的 hash 过期就**流局，全部判输**，没有退款也没有补偿。
 */

/** 合约 `RoundStatus`：V2 只会出现 Open 与 Revealed。 */
export const DRAW_STATUS = { None: 0, Open: 1, Revealed: 2, Cancelled: 3 } as const;

/** 合约 `BetOutcome`：V2 不会出现 Refunded。 */
export const DRAW_OUTCOME = { Pending: 0, Won: 1, Lost: 2, Refunded: 3 } as const;

/** 推进交易的固定 gas limit。 */
export const DRAW_GAS_LOCK = SHADOW_GAS_LIMIT_LOCK;
export const DRAW_GAS_REVEAL = SHADOW_GAS_LIMIT_REVEAL;
export const drawGasClaim = shadowGasClaim;

/**
 * 【补充说明】判断流局：已开奖但没有熵。
 * 使用说明：**必须先判流局再读 result**。流局时 `result` / `dice` 是 0，没有意义，
 *   不能显示成「开出正面」或 `[0,0,0]`；该局所有注都算输。
 */
export function isForfeitRound(round: { status: number; entropy: string }): boolean {
  return round.status === DRAW_STATUS.Revealed
    && round.entropy.toLowerCase() === ethers.constants.HashZero;
}

/** 判断已正常开奖（有结果可显示、可验证）。 */
export function isDrawnRound(round: { status: number; entropy: string }): boolean {
  return round.status === DRAW_STATUS.Revealed && !isForfeitRound(round);
}

/**
 * 【补充说明】判断虚拟局：`getCurrentRound()` 在没有可下注的局时回传的占位局。
 * 使用说明：虚拟局**还不存在**，不可以对它调 `getRound`、`getRoundBetIds`（会 revert `RoundNotFound`）；
 *   它的 `betDeadline` / `revealTime` 会随每个区块往后滑，所以**不要倒数**，
 *   改显示「等待第一注」与完整的下注时长（`roundDuration − betCutoff`）。
 */
export function isVirtualRound(roundId: string, roundCount: string): boolean {
  return ethers.BigNumber.from(roundId).gt(roundCount);
}

/**
 * 这些 revert 表示「别人已经做过这一步」或「现在还不能做」，都要当成等待而不是错误。
 * 丢错误会让待办退避最多 60 秒，可能错过锁定区块 hash 的可读范围而导致流局。
 */
const STALE_REVERTS = new Set([
  'AlreadyLocked', 'RoundNotOpen', 'NotLocked', 'EntropyUnavailable', 'RevealTooEarly', 'BettingStillOpen',
]);

/** 本机看到的一局（只取推进需要的字段）。 */
export type DrawRoundSnapshot = {
  status: number;
  lockBlock: number;
  betDeadline: number;
  revealTime: number;
  entropy: string;
};

export type DrawRoundDeps = {
  router: string;
  iface: ethers.utils.Interface;
  /** 读这一局现在的链上状态。 */
  getRound: (roundId: string) => Promise<DrawRoundSnapshot>;
  /** 读链上最新区块（号码与时间）。 */
  getHead: () => Promise<{ number: number; timestamp: number }>;
  /** 读这一局里「现在 claim 会付款」的注号。 */
  getClaimableBetIds: (roundId: string) => Promise<string[]>;
  /**
   * `reveal` 的参数。预设 `[id, bytes32(0)]`（V2 的 seed 被忽略但签名还留着）；
   * 牌九的 `reveal` **只有一个参数**，选择器不同，带 seed 送一定 revert。
   */
  revealArgs?: (roundId: string) => unknown[];
};

/**
 * 【补充说明】建立「lock → reveal → claim」的待办 handler。
 *
 * 使用说明：每次都先读链上状态再决定做哪一步，所以别人先做了某一步也没关系。
 *   不要自己判断「是否该 lock 还是 reveal」之外的时序细节，交给 `eth_call` 试算的结果。
 */
export function createDrawRoundHandler(deps: DrawRoundDeps) {
  return async function handleDrawRound(task: ShadowTask, ctx: ShadowTaskContext): Promise<ShadowTaskResult> {
    const roundId = task.args.id!;
    const [round, head] = await Promise.all([deps.getRound(roundId), deps.getHead()]);
    const send = (method: string, args: unknown[], gasLimit: number) => ctx.send({
      to: deps.router, data: deps.iface.encodeFunctionData(method, args), gasLimit,
    });

    try {
      // 已开奖或流局：只剩领奖。流局时没有中奖注，直接收工。
      if (round.status === DRAW_STATUS.Revealed) {
        const claimable = await deps.getClaimableBetIds(roundId);
        if (!claimable.length) return 'done';
        await send('claim', [claimable], drawGasClaim(claimable.length));
        return 'again';
      }
      if (round.status !== DRAW_STATUS.Open) return 'done';

      // 还没锁定：要等下注截止。lock 没有期限。
      if (round.lockBlock === 0) {
        if (head.timestamp < round.betDeadline) return 'wait';
        await send('lock', [roundId], DRAW_GAS_LOCK);
        return 'again';
      }

      // 已锁定：要过了 revealTime，而且必须是 lock 之后的区块（同一区块 hash 还不存在）。
      if (head.number <= round.lockBlock || head.timestamp < round.revealTime) return 'wait';
      await send('reveal', deps.revealArgs?.(roundId) ?? [roundId, ethers.constants.HashZero], DRAW_GAS_REVEAL);
      return 'again';
    } catch (error) {
      if (error instanceof PreflightError && error.revert && STALE_REVERTS.has(error.revert.name)) return 'wait';
      throw error;
    }
  };
}
