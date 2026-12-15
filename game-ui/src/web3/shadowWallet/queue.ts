import { InsufficientGasError, PreflightError } from './sender';

/**
 * 【补充说明】游戏钱包的待办队列（开牌、逾时结算、锁定、开奖、领奖）。
 *
 * 用途：把「这一局还要送哪笔交易」排队，由轮询驱动，一局一个待办。
 * 使用场景：`shadowWallet/index`；页面每次轮询都重新 enqueue（依 key 幂等）。
 * 使用说明：handler 回传 `done`（结束）/ `wait`（下一轮再看）/ `again`（刚送了一步，马上再看）。
 *   所有「预期中」的 revert 都要回 `wait`，丢错误会让这个待办退避最多 60 秒而错过期限。
 */

export type ShadowTaskResult = 'done' | 'wait' | 'again';

export type ShadowTask = {
  /** 幂等键，例如 `round:17`。 */
  key: string;
  kind: string;
  args: Record<string, string>;
};

type QueuedTask = ShadowTask & { attempts: number; nextAt: number; running: boolean };

export type ShadowQueueState = {
  /** 游戏手续费不足，全部待办暂停中。 */
  blocked: boolean;
  pending: number;
};

export type ShadowTaskContext = {
  send: (request: { to: string; data: string; gasLimit: number | string }) => Promise<unknown>;
};

export type ShadowTaskHandler = (task: ShadowTask, ctx: ShadowTaskContext) => Promise<ShadowTaskResult>;

const MAX_BACKOFF_SECONDS = 60;

/**
 * 【补充说明】建立待办队列。
 * @param handlers 依 `task.kind` 分派。
 * @param onStateChange 供界面显示「游戏手续费不足」等状态。
 */
export function createShadowQueue(params: {
  handlers: Record<string, ShadowTaskHandler>;
  context: ShadowTaskContext;
  onStateChange?: (state: ShadowQueueState) => void;
  clock?: () => number;
}) {
  const now = params.clock || (() => Date.now() / 1000);
  const tasks = new Map<string, QueuedTask>();
  let blocked = false;
  let pumping = false;

  const emit = () => params.onStateChange?.({ blocked, pending: tasks.size });

  function enqueue(task: ShadowTask): void {
    if (tasks.has(task.key)) return;
    tasks.set(task.key, { ...task, attempts: 0, nextAt: 0, running: false });
    emit();
  }

  function drop(key: string): void {
    if (tasks.delete(key)) emit();
  }

  async function runOne(task: QueuedTask): Promise<void> {
    const handler = params.handlers[task.kind];
    if (!handler) { tasks.delete(task.key); return; }
    task.running = true;
    try {
      let result = await handler(task, params.context);
      // `again` 代表刚推进了一步、链上状态已变，立刻再看一次而不等下一轮轮询。
      for (let step = 0; result === 'again' && step < 4; step += 1) {
        result = await handler(task, params.context);
      }
      task.attempts = 0;
      task.nextAt = 0;
      if (result === 'done') tasks.delete(task.key);
    } catch (error) {
      if (error instanceof InsufficientGasError) {
        // 余额不足不重试：暂停全部待办，余额变多后 `unblock()` 会接着送。
        blocked = true;
        return;
      }
      // 预期中的 revert 不该走到这里（handler 应回 wait），保守当成一次失败退避。
      task.attempts += 1;
      task.nextAt = now() + Math.min(MAX_BACKOFF_SECONDS, 2 ** task.attempts);
      if (!(error instanceof PreflightError)) console.warn('[shadow-wallet] task failed', task.key, error);
    } finally {
      task.running = false;
      emit();
    }
  }

  /** 跑一轮待办；呼叫方每次轮询（约 1 秒）调用一次。 */
  async function pump(): Promise<void> {
    if (pumping || blocked) return;
    pumping = true;
    try {
      const ready = [...tasks.values()].filter(task => !task.running && task.nextAt <= now());
      for (const task of ready) {
        if (blocked) break;
        await runOne(task);
      }
    } finally {
      pumping = false;
    }
  }

  return {
    enqueue,
    drop,
    pump,
    has: (key: string) => tasks.has(key),
    keys: () => [...tasks.keys()],
    get state(): ShadowQueueState {
      return { blocked, pending: tasks.size };
    },
    /** 游戏手续费补足后恢复送交易。 */
    unblock(): void {
      if (!blocked) return;
      blocked = false;
      for (const task of tasks.values()) { task.attempts = 0; task.nextAt = 0; }
      emit();
    },
    clear(): void {
      tasks.clear();
      emit();
    },
  };
}
