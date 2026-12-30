import { ethers } from 'ethers';
import type { HouseGameKind } from '@/type/houseGame';
import { getNineThirtyVaultRound } from '@/web3/nineThirty/vault';
import { getRpsVaultRound } from '@/web3/rps/vault';
import { getBlackjackGame } from '@/web3/blackjack/contract';
import { getFruitGame } from '@/web3/fruitMachine/contract';
import { getHouseGame } from '@/web3/houseGame/contract';
import { getHouseRouter } from '@/web3/houseGame/config';
import { getNiuniuGame } from '@/web3/niuniu/contract';
import { getNiuniuRouter } from '@/web3/niuniu/config';
import { getBlackjackRouter } from '@/web3/blackjack/config';
import { getFruitRouter } from '@/web3/fruitMachine/config';
import { getNineThirtyGameReader } from '@/web3/nineThirty/contract';
import { getNineThirtyRouterAddress } from '@/web3/nineThirty/config';
import { getRpsGameReader } from '@/web3/rps/contract';
import { getRpsRouterAddress } from '@/web3/rps/config';
import { OWN_TESTNET } from '@/web3/ownChain';
import { getRuntimeExplorerUrl, isMainnetBuild, loadGameRuntimeConfig } from '@/web3/runtimeConfig';

/**
 * 【补充说明】各游戏记录共用的交易哈希查找与浏览器地址。
 *
 * 用途：历史注单本身不带 tx hash，要从链上事件按玩家回查，再交给 `TxHashDisplay` 打开浏览器。
 * 使用场景：开奖类、斗牛、二十一点、水果机、剪刀石头布、九点半的记录抽屉。
 * 使用说明：先走区块浏览器 logs 接口，失败或查不齐再用 RPC 的 `eth_getLogs`。
 *   内建链的公共 RPC 都不收 10 万块的范围（上限 50～5 万不等），所以 RPC 这一段：
 *   1. 先查最近 `LOG_CHUNK` 块；2. 还没找到的，读局里记的区块号，直接查那附近；
 *   3. 范围被拒就缩小，一次回查最多 `MAX_LOG_REQUESTS` 次。
 *   查失败当没找到，不要挡记录展示。
 *   浏览器与 RPC 回的日志都要逐笔核对（见 `verifyLog`）。限制：它们是营运方设定的来源，如果把所有字段连哈希
 *   一起伪造得前后一致，前端分辨不出来；这里只影响显示，不影响下注、开奖与领奖。
 */

/** 一次最多查这么多块；RPC 拒绝时会缩小。 */
const LOG_CHUNK = 100_000;
/** RPC 拒绝但没说上限时，依序改试的跨度。 */
const SMALLER_CHUNKS = [10_000, 1_000, 50];
/** 每次回查（打开一次记录）最多送几次 `eth_getLogs`，被拒绝与失败的也算；每个 id 也最多往回扫这么多段。 */
const MAX_LOG_REQUESTS = 10;
/** 没有准确区块号的局，最多从起点往回看这么多块。 */
const LOG_LOOKBACK = LOG_CHUNK * MAX_LOG_REQUESTS;
/**
 * 同时读几局的区块号。读局和下注共用浏览器的 6 条连线，斗牛轮询本来就会占满；这里多占 1 条以上，
 * 慢节点上的下注会错过两轮轮询之间的空档，多等一整轮（2026-12-30 实测：读局 4 秒时，2 条约 26 秒，1 条约 11 秒）。
 */
const HINT_CONCURRENCY = 1;
/** 读一局的区块号最多等多久，含在浏览器里排队的时间（慢节点上轮询会占满连线十几秒）；到时间就取消请求。 */
const HINT_TIMEOUT_MS = 20_000;
/** 一次回查有这么多局等不到就先不读了，下次再读；节点多半整个卡住了，不要一局一局等下去。 */
const MAX_HUNG_HINTS = 2;
/** 读局遇到 429 隔多久再试；之后每次加倍，超过上限就当读不到。`eth_getLogs` 不重试，次数上限才算数。 */
const HINT_RETRY_MS = 500;
const HINT_RETRY_MAX_MS = 4_000;
/** 离最新高度这么近的局不记成找不到：多节点的 RPC，各节点高度常差几块。 */
const HEAD_LAG = 10;
/** RPC 学到的上限记多久；「limit exceeded」这类说法也可能只是暂时的，所以不永久记住。 */
const RPC_LIMIT_TTL_MS = 10 * 60_000;
/** 一次 `eth_getLogs` 或读链高最多等多久；到时间就取消请求。 */
const LOG_TIMEOUT_MS = 15_000;
/** 浏览器接口多久没回应就改走 RPC。 */
const EXPLORER_TIMEOUT_MS = 8_000;

/** 已查到的 id → 交易哈希；同一 RPC、同一玩家、同一合约只打一轮。这四张表的键见 `lookupKey`。 */
const cache = new Map<string, Record<string, string>>();
/** 确定扫过、仍找不到的 id；重新整理页面前不再查。暂时性失败与还没轮到的不记在这里。 */
const absent = new Map<string, Set<string>>();
/** 还没找到、也还没扫完的 id 扫到哪里；下次打开从那里接着查。 */
const progress = new Map<string, Map<string, ScanTarget>>();
/** 同一个键的回查排队，避免清单变动时两轮同时扫同一段。 */
const queues = new Map<string, Promise<unknown>>();
/** 每个 RPC 收得下的跨度；`refusedAt` 是连最小跨度都被拒的区块，它与更早的都不再问。 */
type RpcLimit = { span: number; refusedAt: number; until: number };
const rpcLimits = new Map<string, RpcLimit>();

/**
 * 【补充说明】某个 id 的事件大概在哪一块。
 * - `block`：事件不会晚于这一块；`exact` 为真时就是这一块。
 * - `foreign`：链上记的玩家不是自己，不用查。
 */
export type TxBlockHint = { block: number; exact: boolean } | { foreign: true } | null;

/**
 * 【补充说明】画面交给回查的两件事。
 * - `onFound`：目前这份清单里已经找到的（含先前记得的）。一开始必定叫一次，之后每次有新的再叫；最后的结果仍由 Promise 回。
 * - `signal`：记录关掉或清单换了就中止：还没回来的请求立刻取消、把连线还给下注，已经查过的进度留着。
 */
export type TxLookupTask = { signal?: AbortSignal; onFound?: (hashes: Record<string, string>) => void };

/** 核对过的日志：回查只需要事件参数和交易哈希。 */
type TxLookupLog = { args?: ethers.utils.Result; transactionHash?: string };
/** RPC 或浏览器回的原始日志，每个字段都可能缺或不对。 */
type RawLog = { address?: unknown; topics?: unknown; data?: unknown; transactionHash?: unknown } | null | undefined;

/** 当前网络的区块浏览器根地址；开发包缺配置时回退到 ownChain 的设定。 */
export function gameExplorerUrl(): string {
  return getRuntimeExplorerUrl(isMainnetBuild ? '' : OWN_TESTNET.explorer);
}

/** 交易详情页；没有浏览器地址或哈希时回空串。 */
export function explorerTxUrl(hash: string, explorerUrl = gameExplorerUrl()): string {
  const root = explorerUrl.replace(/\/$/, '');
  return root && hash ? `${root}/tx/${hash}` : '';
}

/**
 * 【补充说明】按索引事件回查 id → 交易哈希。
 * 使用说明：`cacheKey` 按合约+事件+玩家区分，链与 RPC 由这里补上；已找到或确定找不到的 id 不再打 RPC。
 *   `hintsOf` 要用收到的 `reader` 读局里的区块号（等不到会真的取消），读失败要丢错误（当成暂时性失败），读得到但没有区块号回 null。
 */
export async function lookupIndexedTxHashes(options: {
  cacheKey: string;
  contract: ethers.Contract;
  filter: ethers.EventFilter;
  idOf: (log: TxLookupLog) => string;
  wantedIds: string[];
  hintsOf?: (id: string, reader: ethers.Contract) => Promise<TxBlockHint>;
  task?: TxLookupTask;
}): Promise<Record<string, string>> {
  const wanted = [...new Set(options.wantedIds.filter(Boolean))];
  if (!wanted.length) return {};
  const key = lookupKey(options);
  // 前一轮可能还要读很久，记得的先给画面。
  options.task?.onFound?.(pick(cache.get(key) || {}, wanted));
  const previous = queues.get(key) ?? Promise.resolve();
  const current = previous.then(() => searchMissing(options, key, wanted));
  const settled = current.catch(() => undefined);
  queues.set(key, settled);
  // 查到一半失败时，已经找到的照样回传。
  await settled;
  return pick(cache.get(key) || {}, wanted);
}

/** 记忆与排队的键：链、RPC、`cacheKey`。换了 RPC 就重查，新节点可能有旧节点没有的日志。网址可能含金钥，不可以写进 log 或画面。 */
function lookupKey({ contract, cacheKey }: Pick<Parameters<typeof lookupIndexedTxHashes>[0], 'contract' | 'cacheKey'>): string {
  const { connection, network } = (contract.provider ?? {}) as Partial<ethers.providers.JsonRpcProvider>;
  return `${network?.chainId ?? ''} ${connection?.url ?? ''} ${cacheKey}`;
}

async function searchMissing(options: Parameters<typeof lookupIndexedTxHashes>[0], key: string, wanted: string[]): Promise<void> {
  const found = cache.get(key) ?? {};
  const gone = absent.get(key) ?? new Set<string>();
  cache.set(key, found);
  absent.set(key, gone);
  const missing = () => wanted.filter(id => !found[id] && !gone.has(id));
  const { signal, onFound } = options.task ?? {};
  /** 浏览器与 RPC 的日志都只从这里收，核对不过的丢掉。 */
  const collect = (logs: RawLog[]) => {
    const before = missing().length;
    for (const raw of logs) {
      const log = verifyLog(options.contract, options.filter, raw);
      const id = log ? options.idOf(log) : '';
      if (id) found[id] = log!.transactionHash!;
    }
    if (missing().length < before) onFound?.(pick(found, wanted));
  };
  if (!missing().length || signal?.aborted) return;
  // 排队期间，前一轮可能又找到几笔。
  onFound?.(pick(found, wanted));

  try {
    collect(await fetchExplorerLogs(options.contract, options.filter));
  } catch { /* 浏览器接口不可用时改走 RPC */ }
  if (!missing().length || !options.contract.provider || signal?.aborted) return;

  const resume = progress.get(key) ?? new Map<string, ScanTarget>();
  progress.set(key, resume);
  await scanRpcLogs({ ...options, missing, collect, resume, markAbsent: id => gone.add(id), signal });
}

/**
 * 【补充说明】核对一笔外部来源的日志：合约地址、事件与查询用到的每个条件（含玩家）都要对得上，哈希要是 32 字节。
 * 使用说明：带了 filter 不代表对方照做，不核对会显示成别人的交易。字段缺了就当不符，回 null。
 */
function verifyLog(contract: ethers.Contract, filter: ethers.EventFilter, raw: RawLog): TxLookupLog | null {
  if (!raw || !Array.isArray(raw.topics) || !ethers.utils.isHexString(raw.transactionHash, 32)) return null;
  if (typeof raw.address !== 'string' || raw.address.toLowerCase() !== contract.address.toLowerCase()) return null;
  // Blockscout 会用 null 把 topics 补到 4 个。
  const topics = raw.topics.filter(topic => topic != null).map(topic => String(topic).toLowerCase());
  const matches = (filter.topics ?? []).every((wanted, index) => wanted == null
    || [wanted].flat().some(topic => topic.toLowerCase() === topics[index]));
  if (!matches) return null;
  try {
    const { args } = contract.interface.parseLog({ topics, data: typeof raw.data === 'string' ? raw.data : '0x' });
    return { args, transactionHash: raw.transactionHash as string };
  } catch {
    return null; // 不是当前 ABI 的日志
  }
}

/**
 * 还没找到的 id 的扫描进度：下一次从 `next` 往回查，`next` 低于 `floor` 就算扫完。
 * - `scans`：从起点（有区块号的从那一块）往回成功扫了几段；最近 `LOG_CHUNK` 块那次不算进有区块号的局，它不一定盖到下注。
 * - `hinted`：区块号已经读到，不用再读；`misses` 是读不到的次数，多的排后面读。
 * - `recent`：太新，节点可能还没同步到它的日志。
 * - `top`：第一次查时的链高。节点当时可能落后，这附近（上下 `HEAD_LAG` 块）的日志未必看得到；`rechecked` 是链高前进后补查到哪一块。
 */
type ScanTarget = { id: string; next: number; floor: number; scans: number; hinted: boolean; misses: number; recent: boolean; top: number; rechecked: number };

async function scanRpcLogs(options: {
  contract: ethers.Contract;
  filter: ethers.EventFilter;
  hintsOf?: (id: string, reader: ethers.Contract) => Promise<TxBlockHint>;
  missing: () => string[];
  collect: (logs: RawLog[]) => void;
  /** 上次没扫完的进度，结束时更新。 */
  resume: Map<string, ScanTarget>;
  markAbsent: (id: string) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { signal } = options;
  const provider = new LookupProvider(options.contract.provider as ethers.providers.JsonRpcProvider, signal);
  const contract = options.contract.connect(provider);
  const limit = rpcLimit(options.contract.provider);
  const head = await contract.provider.getBlockNumber();
  if (signal?.aborted) return;
  const fresh = options.missing().filter(id => !options.resume.has(id));
  const targets = new Map<string, ScanTarget>(options.missing().map(id => [id, options.resume.get(id) ?? {
    id, next: head, floor: Math.max(0, head - LOG_LOOKBACK + 1), scans: 0, hinted: false, misses: 0, recent: false, top: head, rechecked: Math.max(-1, head - HEAD_LAG),
  }]));
  let requests = 0;
  /** 连续两次暂时性失败就停手，不要继续打一个正在限流或故障的节点。 */
  let failures = 0;

  /** 查以 `to` 结尾的一段；范围被拒时缩小跨度，由呼叫端决定要不要再试。 */
  const scan = async (to: number): Promise<void> => {
    const from = Math.max(0, to - limit.span + 1);
    const inRange = [...targets.values()].filter(item => item.next >= from && item.next <= to);
    requests += 1;
    try {
      options.collect(await contract.queryFilter(options.filter, from, to));
      failures = 0;
      for (const item of inRange) {
        // 从中间开始的只盖到半段，进度照样往前，但不算一段。
        if (item.next === to) item.scans += 1;
        item.next = from - 1;
      }
      for (const item of targets.values()) {
        if (head > item.top && from <= item.rechecked + 1 && to > item.rechecked) item.rechecked = to;
      }
    } catch (error) {
      const refusal = rangeRefusal(error);
      if (!refusal) {
        failures += 1;
        return;
      }
      limit.until = Date.now() + RPC_LIMIT_TTL_MS;
      const smaller = [refusal.max, ...SMALLER_CHUNKS].find(span => span > 0 && span < to - from + 1);
      if (smaller) limit.span = smaller;
      else limit.refusedAt = Math.max(limit.refusedAt, to);
    }
  };

  // 最近的局最多，先用一次大范围查；RPC 已知不收大范围时，直接按区块号查比较省。上次查过的不用再查。
  if (limit.span >= LOG_CHUNK && fresh.length) await scan(head);
  if (failures) return;

  const { hintsOf } = options;
  /** 这一轮没读到区块号的局：不能当成没有区块号去扫，进度留着下次再读。 */
  const unread = new Set<string>();
  if (hintsOf) {
    const waiting = options.missing().map(id => targets.get(id)!).filter(item => !item.hinted).sort((a, b) => a.misses - b.misses);
    waiting.forEach(item => unread.add(item.id));
    const readHints = async () => {
      while (waiting.length && !signal?.aborted && provider.hungCalls < MAX_HUNG_HINTS) {
        const target = waiting.shift()!;
        try {
          applyHint(target, await hintsOf(target.id, contract));
          unread.delete(target.id);
        } catch {
          target.misses += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: HINT_CONCURRENCY }, readHints));
  }

  function applyHint(target: ScanTarget, hint: TxBlockHint): void {
    if (!hint) return;
    if ('foreign' in hint) {
      options.markAbsent(target.id);
      return;
    }
    target.hinted = true;
    target.recent = hint.block > head - HEAD_LAG;
    // 上次查的时候还太新，最近那次未必看得到它：不沿用上次的进度，从它的区块重来。
    const stale = target.top < head && hint.block > target.top - HEAD_LAG;
    target.next = Math.min(stale ? head : target.next, hint.block);
    target.floor = hint.exact ? hint.block : Math.max(0, hint.block - LOG_LOOKBACK + 1);
    target.scans = 0;
  }

  /** 从起点往回真的扫完了，还是没有。 */
  const scannedOut = (item: ScanTarget) => item.next < item.floor || item.scans >= MAX_LOG_REQUESTS;
  /** 没有区块号的局扫完后，还要等链高过了 `top + HEAD_LAG`，把 `top` 上下 `HEAD_LAG` 块补查过才算数；链高没变就不补，一段盖得到时每次打开最多补 1 次。 */
  const recheckedAll = (item: ScanTarget) => item.hinted || item.rechecked >= item.top + HEAD_LAG;
  /** 这个 id 下一段查到哪一块为止；没有要查的回 -1。 */
  const nextTo = (item: ScanTarget) => {
    if (!scannedOut(item)) return item.next;
    return recheckedAll(item) || head <= item.top || head <= item.rechecked ? -1 : Math.min(head, item.top + HEAD_LAG, item.rechecked + limit.span);
  };
  /** 每个 id 先各查一次，再往更早的找；同样次数时先查新的。 */
  const pickNext = () => {
    const open = new Set(options.missing());
    return [...targets.values()]
      .filter(item => open.has(item.id) && !unread.has(item.id) && nextTo(item) > limit.refusedAt)
      .sort((a, b) => a.scans - b.scans || nextTo(b) - nextTo(a))[0];
  };
  for (let item = pickNext(); item && requests < MAX_LOG_REQUESTS && failures < 2 && !signal?.aborted; item = pickNext()) await scan(nextTo(item));

  // 扫完了才记成找不到；没轮到、没读到区块号、被拒或失败的记下进度，下次打开接着查。
  const left = new Set(options.missing());
  for (const [id, item] of targets) {
    options.resume.delete(id);
    // 太新的局照查，但没找到不算数，下次从头来。
    if (!left.has(id) || item.recent) continue;
    if (!unread.has(id) && scannedOut(item) && recheckedAll(item)) options.markAbsent(id);
    else options.resume.set(id, item);
  }
}

/**
 * 【补充说明】一次回查专用的 provider：和读取用的是同一个 RPC，但请求真的能取消。
 * 使用说明：ethers 的逾时只是不再等，`fetch` 还占着连线；浏览器对同一个 HTTP/1.1 站台只有 6 条，
 *   占满后下注也送不出去。这里逾时或 `signal` 中止时都会取消传输。只给回查用，不要拿去送交易。
 *   ethers 遇到 429 默认会重送最多 12 次，`eth_getLogs` 不可以，否则次数上限失去意义。
 */
class LookupProvider extends ethers.providers.StaticJsonRpcProvider {
  /** 等不到而取消的读局有几个；同一局的几注共用一次读取，只算一个。 */
  hungCalls = 0;
  private readonly stopSignal?: AbortSignal;

  constructor(source: ethers.providers.JsonRpcProvider, stopSignal?: AbortSignal) {
    super(source.connection, source.network);
    this.stopSignal = stopSignal;
  }

  override async send(method: string, params: unknown[]): Promise<unknown> {
    const isHint = method === 'eth_call';
    const request = new AbortController();
    // 带一般的 Error：浏览器自己的取消错误有数字 code，会被 `rpcErrorText` 当成节点回的。
    const stop = () => request.abort(new Error('aborted'));
    const headers = new Headers(this.connection.headers as Record<string, string> | undefined);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
    const timer = setTimeout(() => {
      if (isHint) this.hungCalls += 1;
      stop();
    }, isHint ? HINT_TIMEOUT_MS : LOG_TIMEOUT_MS);
    this.stopSignal?.addEventListener('abort', stop);
    try {
      if (this.stopSignal?.aborted) throw new Error('aborted');
      const body = JSON.stringify({ jsonrpc: '2.0', id: this._nextId++, method, params });
      for (let wait = HINT_RETRY_MS; ; wait *= 2) {
        const response = await fetch(this.connection.url, { method: 'POST', headers, body, signal: request.signal });
        const text = await response.text();
        if (response.status === 429 && isHint && wait <= HINT_RETRY_MAX_MS) await pause(wait, request.signal);
        else return rpcResult(response, text);
      }
    } finally {
      clearTimeout(timer);
      this.stopSignal?.removeEventListener('abort', stop);
    }
  }
}

/** 等一下；中止时立刻丢错误。 */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    }, { once: true });
  });
}

/** 取出结果；错误的样子和 ethers 一样，`rpcErrorText` 才分得出是节点回的还是传输失败。 */
function rpcResult(response: Response, text: string): unknown {
  if (!response.ok) throw Object.assign(new Error('bad response'), { code: 'SERVER_ERROR', status: response.status, body: text });
  let payload: { result?: unknown; error?: { code?: number; message?: string; data?: unknown } };
  try {
    payload = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('invalid JSON'), { code: 'SERVER_ERROR', body: text });
  }
  if (payload.error) throw Object.assign(new Error(payload.error.message), { code: payload.error.code, data: payload.error.data });
  return payload.result;
}

function rpcLimit(provider: ethers.providers.Provider): RpcLimit {
  const key = (provider as ethers.providers.JsonRpcProvider).connection?.url || '';
  let limit = rpcLimits.get(key);
  if (!limit || Date.now() >= limit.until) {
    limit = { span: LOG_CHUNK, refusedAt: -1, until: Infinity };
    rpcLimits.set(key, limit);
  }
  return limit;
}

/**
 * 【补充说明】分辨「RPC 不收这个范围」和暂时性失败。
 * 使用说明：回 null 是暂时性失败（限流、断线、节点还没同步到），不能当成找不到，也不该缩小范围。
 *   `max` 是错误讯息写的区块上限，没写就是 0。措辞取自 2026-12-30 实测的公共 RPC。
 */
export function rangeRefusal(error: unknown): { max: number } | null {
  const text = rpcErrorText(error);
  if (/rate|too many requests|requests? (?:count|limit)|per second|quota|capacity|beyond|future|timed? ?out/i.test(text)) return null;
  if (!/range|\d+ blocks|too many (?:results|logs|blocks)|more than \d+ (?:results|logs)|response size|limit exceeded|archive|pruned/i.test(text)) return null;
  const range = /range|blocks/i.test(text) ? [...text.replace(/(\d),(?=\d{3})/g, '$1').matchAll(/\d+/g)].map(match => Number(match[0])) : [];
  return { max: Math.max(0, ...range) };
}

/** 只取节点自己回的讯息；ethers 的 message 会夹带请求内容，里面的数字不能当上限。 */
function rpcErrorText(error: unknown): string {
  const { body, code, message } = (error ?? {}) as { body?: unknown; code?: unknown; message?: unknown };
  if (typeof body === 'string') {
    try {
      return String((JSON.parse(body) as { error?: { message?: unknown } }).error?.message ?? '');
    } catch {
      return '';
    }
  }
  // 节点回的错误码是数字；`SERVER_ERROR`、`TIMEOUT` 这类字串是 ethers 自己的（429 也在这里），讯息里只有请求内容与网址。
  return typeof code === 'number' && typeof message === 'string' ? message : '';
}

/**
 * 【补充说明】开奖类（猜正反 / 幸运数字 / 骰宝 / 牌九）注单的下注交易。
 * 使用场景：`HouseGameHistory`。
 * 使用说明：按 `BetPlaced.betId` 回查；没有账号或注单时回空表。
 *   注单本身没有区块号，用所属那一局的锁定区块（下注一定不晚于它）。
 */
export async function lookupHouseBetTxHashes(
  kind: HouseGameKind,
  account: string | null | undefined,
  bets: Array<{ id: string; roundId: string }>,
  task?: TxLookupTask,
): Promise<Record<string, string>> {
  if (!account || !bets.length) return {};
  try {
    await loadGameRuntimeConfig();
    const contract = getHouseGame(kind);
    const roundOf = new Map(bets.map(bet => [bet.id, bet.roundId]));
    /** 同一局常有好几注，只读一次。 */
    const lockBlocks = new Map<string, Promise<number>>();
    const lockBlockOf = (roundId: string, reader: ethers.Contract) => {
      const reading = lockBlocks.get(roundId) ?? (reader.getRound!(roundId) as Promise<ethers.utils.Result>).then(round => Number(round.lockBlock));
      lockBlocks.set(roundId, reading);
      return reading;
    };
    return await lookupPlayerEvent(`house:${kind}:${getHouseRouter(kind)}:${account}`, contract, contract.filters.BetPlaced?.(null, null, account), 'betId', bets.map(bet => bet.id), async (id, reader) => {
      const block = await lockBlockOf(roundOf.get(id)!, reader);
      return block > 0 ? { block, exact: false } : null;
    }, task);
  } catch {
    return {};
  }
}

/**
 * 【补充说明】斗牛开局交易。
 * 使用场景：`NiuniuHistory`。
 */
export async function lookupNiuniuTxHashes(account: string | null | undefined, roundIds: string[], task?: TxLookupTask): Promise<Record<string, string>> {
  if (!account || !roundIds.length) return {};
  try {
    await loadGameRuntimeConfig();
    const contract = getNiuniuGame();
    return await lookupPlayerEvent(`niuniu:${getNiuniuRouter()}:${account}`, contract, contract.filters.RoundCreated?.(null, account), 'id', roundIds,
      (id, reader) => playerRoundHint(reader.getRound!(id), account, 'pendingBlock', true), task);
  } catch {
    return {};
  }
}

/**
 * 【补充说明】二十一点开局交易。
 * 使用场景：`BlackjackHistory`。
 * 使用说明：局里记的是最后一次要牌的区块，开局可能更早，所以是上限不是准确值。
 */
export async function lookupBlackjackTxHashes(account: string | null | undefined, roundIds: string[], task?: TxLookupTask): Promise<Record<string, string>> {
  if (!account || !roundIds.length) return {};
  try {
    await loadGameRuntimeConfig();
    const contract = getBlackjackGame();
    return await lookupPlayerEvent(`blackjack:${getBlackjackRouter()}:${account}`, contract, contract.filters.RoundCreated?.(null, account), 'id', roundIds,
      (id, reader) => playerRoundHint(reader.getRound!(id), account, 'pendingBlock', false), task);
  } catch {
    return {};
  }
}

/**
 * 【补充说明】水果机开转交易。
 * 使用场景：`FruitHistory`。
 */
export async function lookupFruitTxHashes(account: string | null | undefined, spinIds: string[], task?: TxLookupTask): Promise<Record<string, string>> {
  if (!account || !spinIds.length) return {};
  try {
    await loadGameRuntimeConfig();
    const contract = getFruitGame();
    return await lookupPlayerEvent(`fruit:${getFruitRouter()}:${account}`, contract, contract.filters.SpinPlaced?.(null, account), 'id', spinIds,
      (id, reader) => playerRoundHint(reader.getSpin!(id), account, 'spinBlock', true), task);
  } catch {
    return {};
  }
}

/**
 * 【补充说明】剪刀石头布开局交易。
 * 使用场景：`RpsHistory` 在本机 vault 没记下 txHash 时补查。
 */
export async function lookupRpsTxHashes(account: string | null | undefined, roundIds: string[], task?: TxLookupTask): Promise<Record<string, string>> {
  if (!account || !roundIds.length) return {};
  try {
    await loadGameRuntimeConfig();
    const contract = getRpsGameReader();
    return await lookupPlayerEvent(`rps:${getRpsRouterAddress()}:${account}`, contract, contract.filters.RoundCreated?.(null, account), 'id', roundIds,
      async id => vaultHint(getRpsVaultRound(account, id)?.createBlock), task);
  } catch {
    return {};
  }
}

/**
 * 【补充说明】九点半开局交易。
 * 使用场景：`NineThirtyHistory` 在本机没记下开局哈希时补查。
 */
export async function lookupNineThirtyTxHashes(account: string | null | undefined, roundIds: string[], task?: TxLookupTask): Promise<Record<string, string>> {
  if (!account || !roundIds.length) return {};
  try {
    await loadGameRuntimeConfig();
    const contract = await getNineThirtyGameReader();
    return await lookupPlayerEvent(`nineThirty:${getNineThirtyRouterAddress()}:${account}`, contract, contract.filters.RoundCreated?.(null, account), 'id', roundIds,
      async id => vaultHint(getNineThirtyVaultRound(account, id)?.createBlock), task);
  } catch {
    return {};
  }
}

/**
 * 【补充说明】用区块浏览器的 logs 接口按玩家一次拉齐历史事件。
 * 使用场景：`lookupIndexedTxHashes` 的首选路径。
 * 使用说明：topics 里出现数组（OR 条件）时本接口不好表达，直接回空让 RPC 接手。回传的是没核对过的日志。
 */
async function fetchExplorerLogs(contract: ethers.Contract, filter: ethers.EventFilter): Promise<RawLog[]> {
  const explorer = gameExplorerUrl();
  const topics = filter.topics;
  if (!explorer || !topics?.length) return [];
  const params = new URLSearchParams({
    module: 'logs',
    action: 'getLogs',
    fromBlock: '0',
    toBlock: 'latest',
    address: contract.address,
  });
  const present: number[] = [];
  for (let index = 0; index < topics.length; index += 1) {
    const topic = topics[index];
    if (topic == null) continue;
    if (Array.isArray(topic) || typeof topic !== 'string') return [];
    params.set(`topic${index}`, topic);
    present.push(index);
  }
  for (let index = 1; index < present.length; index += 1) {
    params.set(`topic${present[0]}_${present[index]}_opr`, 'and');
  }
  const response = await fetch(`${explorer.replace(/\/$/, '')}/api?${params.toString()}`, { signal: AbortSignal.timeout(EXPLORER_TIMEOUT_MS) });
  if (!response.ok) return [];
  // etherscan 系列的网站网址会回 `{status:"0", result:"Invalid API URL endpoint…"}`，不是日志就当没有。
  const payload = await response.json() as { result?: unknown } | null;
  return Array.isArray(payload?.result) ? payload.result as RawLog[] : [];
}

/** 玩家事件回查；filter 缺失或 RPC 失败时回空表。 */
async function lookupPlayerEvent(
  cacheKey: string,
  contract: ethers.Contract,
  filter: ethers.EventFilter | undefined,
  idKey: string,
  wantedIds: string[],
  hintsOf?: (id: string, reader: ethers.Contract) => Promise<TxBlockHint>,
  task?: TxLookupTask,
): Promise<Record<string, string>> {
  if (!filter) return {};
  return lookupIndexedTxHashes({
    cacheKey,
    contract,
    filter,
    idOf: log => eventId(log, idKey),
    wantedIds,
    hintsOf,
    task,
  });
}

/** 读局里的区块号；局不属于这个玩家时不用查。 */
async function playerRoundHint(reading: Promise<ethers.utils.Result>, account: string, field: string, exact: boolean): Promise<TxBlockHint> {
  const round = await reading;
  if (String(round.player).toLowerCase() !== account.toLowerCase()) return { foreign: true };
  const block = Number(round[field]);
  return block > 0 ? { block, exact } : null;
}

/** 对战类的局没有链上区块号，用本机开局时记下的。 */
function vaultHint(block: number | undefined): TxBlockHint {
  return block ? { block, exact: true } : null;
}

function pick(found: Record<string, string>, ids: string[]): Record<string, string> {
  return Object.fromEntries(ids.filter(id => found[id]).map(id => [id, found[id]!]));
}

/** 从事件参数里取出局号 / 注单号。 */
export function eventId(log: TxLookupLog, key: string): string {
  const value = log.args?.[key];
  return value == null ? '' : value.toString();
}
