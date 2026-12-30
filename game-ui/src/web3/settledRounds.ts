import { BLOCK_HASH_WINDOW_EIP2935, BLOCK_HASH_WINDOW_LEGACY } from '@/web3/battleRound';
import { getRuntimeChainId, getRuntimeReadRpcUrl } from '@/web3/runtimeConfig';
import { getGameReader } from '@/web3/reader';

/**
 * 【补充说明】已结束的局不必每轮都重读。
 *
 * 用途：结算后的局在合约里不会再变，记录列表隔一阵子对一次就好。
 * 使用场景：`useBlackjackGame`、`useNiuniuGame`、`useFruitMachine` 的记录。开奖类不用：一局关系到所有人的注，省下的读取又很少。
 * 使用说明：
 *   - 只放**结束后不会再变**的内容。领奖、待提领、余额结束后还会变，不可以放进来。
 *   - 还没结束的局每次都重读；还没定案的局读取失败会原样丢出、什么都不记。
 *   - 第一次读到「已结束」不算数：至少隔 `SETTLED_CONFIRMATIONS` 个区块再读一次、内容一模一样才定案，
 *     在那之前每轮照旧重读。区块重组时，画面与自动结算的反应和没有快取时一样快。
 *   - 定案不是永久的：最多信任 `SETTLED_TRUST_MS` 就重读。节点落后、深度重组、合约升级改写旧局时会自己更正；
 *     内容变了立刻用新值，并重新走一次确认。
 *   - 到期后重读失败就原样丢出，不拿旧值：那一局可能已经不在链上（重组移掉开局，读取会 revert），
 *     而 ethers 5 把 revert、断线、限流都丢成 `CALL_EXCEPTION`，只看 code 分不出来。
 *   - 靠这份快取发现「要重新结算」的局（水果机）要传 `hashBlock`：期限前后都不信任，照旧每轮重读，退回未结算才来得及重送。
 *   - 只留在记忆体，重新整理页面就重读。
 */

/**
 * 定案前要隔的区块数。
 * 使用说明：用区块数而不是秒数，各链出块 0.45～12 秒都适用；也远小于最短的 256 块 hash 期限，
 *   万一真的重组回未结算，还来得及自动结算。
 */
export const SETTLED_CONFIRMATIONS = 20;
/**
 * 定案后最多信任多久（毫秒）。
 * 使用说明：链上变了，画面要在 20 秒内更正。信任 10 秒 + 最慢一轮轮询 4.5 秒 = 14.5 秒，其余留给读取：
 *   HTTP/1.1 的 RPC 浏览器最多同时 6 条连线，一轮最多要 14 个来回；每个来回 0.3 秒时，最坏约 18 秒。
 *   不要改成 11 或 12 秒：12 是轮询 3 秒、4 秒的倍数，20 局会一直挤在同一轮重读（11 秒时水果机也会）。
 */
export const SETTLED_TRUST_MS = 10_000;
/** 每次的信任时间随机缩短 0～3 秒，让同时定案的局逐渐分散到不同轮重读。 */
const TRUST_SPREAD_MS = 3_000;
/** 页面最慢的轮询：水果机闲置 4 秒，加上半秒一次的计时器。 */
const POLL_MS = 4_500;
/** 发现退回未结算后，留给「读取、试算、签名、广播、上链」的时间；一般几秒，其余是余量。 */
const RESEND_MS = 70_000;
/** 已知最快的出块时间。出块更慢的链，同样的区块数代表更久，只会更早停止信任。 */
const FASTEST_BLOCK_MS = 450;
/**
 * 【补充说明】离 hash 期限几个区块以内算危险区间，期限前、期限后都算：(10 + 4.5 + 70) 秒 ÷ 0.45 秒 = 188 块。
 * 使用说明：
 *   - 期限前这一段防的是时间不够：在区间外最后一刻给的信任，到期、再轮询一次之后，仍有 `RESEND_MS` 可以重送结算。
 *   - 期限后这一段防的是高度退回（重组、换到落后的节点）：过期后给的信任还在时，高度可能又回到期限前。
 *     在区间外给的信任，要一次退回超过 188 块才会回到期限前。两段用同一个数字，算式只有一份。
 *   - 188 块是固定的：改信任时间时，要一起改 `RESEND_MS` 让结果不变，不可以让它跟着变小。
 *   - 用区块数而不用 `estimateBlockSeconds`：它读失败时回 1 秒，在 0.45 秒的链上会高估剩余时间。
 */
export const SETTLED_DANGER_BLOCKS = Math.ceil((SETTLED_TRUST_MS + POLL_MS + RESEND_MS) / FASTEST_BLOCK_MS);
/**
 * 区块 hash 的两种可读范围，两种都要避开。
 * 使用说明：不用 `getBlockHashWindow`，它读失败时会回 256 并一直记着，在 8191 块的链上就认不出真正的期限。
 */
const HASH_WINDOWS = [BLOCK_HASH_WINDOW_LEGACY, BLOCK_HASH_WINDOW_EIP2935];
/** 每份快取最多记几局；记录列表一次显示 20 局，本机每个帐号记 50 个局号。 */
export const SETTLED_LIMIT = 200;

/**
 * 只存 JSON，每次都还原成新的物件，呼叫端改动拿到的物件不会污染快取。
 * `seenAt` 是第一次读到这个最终状态时的区块高度，null = 高度还没读回来；`trust` 是定案后的信任期间，null = 还没定案。
 */
type Entry = { json: string; seenAt: number | null; trust: { from: number; until: number } | null };

/**
 * 快取键：RPC、链、合约、局号、记录所属的玩家。要在送出读取**之前**算好。
 * 使用说明：换 RPC 就重读，因为新节点可能落后。网址可能含金钥，这个键不可以写进 log 或画面。
 */
export function settledRoundKey(router: string, id: string, player: string): string {
  return `${getRuntimeReadRpcUrl()} ${`${getRuntimeChainId()}:${router}:${id}:${player}`.toLowerCase()}`;
}

/** 从送出读取的那一刻起算，读得慢不会让信任时间变长。 */
function trustFrom(from: number): Entry['trust'] {
  return { from, until: from + SETTLED_TRUST_MS - Math.random() * TRUST_SPREAD_MS };
}

/** 离两种 hash 期限都够远，期限前后一样算。读不出数字时回 false。 */
function awayFromDeadline(hashBlock: number, head: number): boolean {
  return HASH_WINDOWS.every((window) => Math.abs(hashBlock + window - head) > SETTLED_DANGER_BLOCKS);
}

/**
 * 【补充说明】建立一份快取。
 * @param isSettled 链上回答是不是明确的最终状态；一局要读两个函数时，两个都要是最终状态。
 *   `T` 只能有 JSON 存得下的内容（字串、数字、布林、阵列、null）。
 * @param hashBlock 结算要读哪个区块的 hash。只有靠这份快取发现「要重新结算」的游戏要传；
 *   二十一点、斗牛由 `activeRoundOf` 每轮另外读，不用传，也就不必为了续期多读区块高度。
 */
export function createSettledRounds<T>(
  isSettled: (value: T) => boolean, limit = SETTLED_LIMIT, hashBlock?: (value: T) => number,
) {
  const entries = new Map<string, Entry>();
  let pendingHead: { reader: unknown; height: Promise<number | null> } | null = null;

  /** 同一批读取共用一次区块高度；读不到就回 null，这次不算确认。换了连线就不共用。 */
  function readHead(): Promise<number | null> {
    const reader = getGameReader();
    if (pendingHead?.reader !== reader) {
      const request = {
        reader,
        height: reader.getBlockNumber().catch(() => null).finally(() => { if (pendingHead === request) pendingHead = null; }),
      };
      pendingHead = request;
    }
    return pendingHead.height;
  }

  function put(key: string, entry: Entry): void {
    entries.delete(key);
    entries.set(key, entry);
    // Map 依放入的顺序走，最前面的就是最久没用到的。
    for (const oldest of entries.keys()) {
      if (entries.size <= limit) break;
      entries.delete(oldest);
    }
  }

  return {
    get size() { return entries.size; },
    async read(key: string, load: () => Promise<T>): Promise<T> {
      const startedAt = Date.now();
      const known = entries.get(key);
      // 电脑时钟往回调时 startedAt 会比 from 早，当作到期。
      if (known?.trust && startedAt >= known.trust.from && startedAt < known.trust.until) {
        put(key, known);
        return JSON.parse(known.json);
      }
      const value = await load();
      if (!isSettled(value)) {
        entries.delete(key);
        return value;
      }
      const json = JSON.stringify(value);
      const seen = entries.get(key);
      const entry: Entry = seen?.json === json ? seen : { json, seenAt: null, trust: null };
      put(key, entry);
      if (entry.trust && !hashBlock) {
        entry.trust = trustFrom(startedAt);
        return value;
      }
      // 不等区块高度，画面才不会多慢一次往返；等到的时候这笔若已被换掉（重组、被挤出去）就作废。
      void readHead().then((head) => {
        if (head === null || entries.get(key) !== entry) return;
        entry.seenAt ??= head;
        if (!entry.trust && head - entry.seenAt < SETTLED_CONFIRMATIONS) return;
        if (hashBlock && !awayFromDeadline(hashBlock(value), head)) return;
        entry.trust = trustFrom(startedAt);
      });
      return value;
    },
  };
}
