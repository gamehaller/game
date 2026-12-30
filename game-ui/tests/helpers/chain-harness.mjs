/**
 * 【补充说明】把真正的页面状态机（composables）接到一条假链上跑。
 *
 * 用途：数得出「哪个合约函数被读了几次」，也能让链上状态重组、读取失败、换合约。
 * 使用说明：composable、合约读取、ABI 编解码、ethers provider 与 HTTP 都是正式代码；
 *   只替换钱包、弹窗、声音与游戏钱包（记下 enqueue / pump，不送交易；手续费预算照正式代码读链）。
 *   要量「读取花多久」就用 `chain.useClock(...)`：请求依虚拟时钟回应，结果和电脑快慢无关。
 */
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import * as vue from 'vue';
import { ethers } from 'ethers';

const nodeRequire = createRequire(import.meta.url);
const defaultSrc = fileURLToPath(new URL('../../src', import.meta.url));
export const ALICE = '0x1111111111111111111111111111111111111111';
export const BOB = '0x2222222222222222222222222222222222222222';
export const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const router = n => ethers.utils.getAddress(ethers.utils.hexZeroPad(ethers.utils.hexlify(0xa000 + n), 20));
export const ROUTERS = { coin: router(1), lucky: router(2), dice: router(3), paigow: router(4), blackjack: router(5), niuniu: router(6), fruit: router(7) };
/** 换合约用的第二组地址。 */
export const OTHER_ROUTERS = Object.fromEntries(Object.keys(ROUTERS).map((key, i) => [key, router(0x100 + i)]));

/** ABI 输出的零值；测试只写在意的字段，其余补零。 */
function zero(type) {
  if (type.baseType === 'array') return Array.from({ length: Math.max(0, type.arrayLength) }, () => zero(type.arrayChildren));
  if (type.baseType === 'tuple') return type.components.map(zero);
  if (type.type === 'address') return ethers.constants.AddressZero;
  if (type.type === 'bool') return false;
  if (type.type === 'string') return '';
  if (type.type === 'bytes') return '0x';
  if (type.type.startsWith('bytes')) return ethers.utils.hexZeroPad('0x', Number(type.type.slice(5)));
  return 0;
}
function fill(type, value) {
  if (value === undefined) return zero(type);
  if (type.baseType === 'tuple') return type.components.map(item => fill(item, value[item.name]));
  if (type.baseType === 'array') return Array.from(value, item => fill(type.arrayChildren, item));
  return value;
}

/** 每个网址已送出、页面还没收到的请求数；虚拟时钟要等它们都到齐才往前走。 */
const sending = new Map();
{
  const { JsonRpcProvider } = nodeRequire('ethers').providers;
  const { send } = JsonRpcProvider.prototype;
  JsonRpcProvider.prototype.send = function (method, params) {
    // 同一瞬间重复问区块高度时 ethers 共用同一笔，不会真的送出第二次。
    if (this._cache?.[method]) return send.call(this, method, params);
    const { url } = this.connection;
    const add = n => sending.set(url, (sending.get(url) ?? 0) + n);
    add(1);
    return send.call(this, method, params).finally(() => add(-1));
  };
}

export class FakeChain {
  head = 1000;
  chainId = 31337;
  /** `eth_call` 与其他方法的纪录：`{ method, to, name, args }`。 */
  calls = [];
  /** 页面看到的时间比真实时间快几毫秒；加它等于时间经过。 */
  skew = 0;
  /** 回传 true 就让这次读取失败。 */
  fail = () => false;
  contracts = new Map();
  /** 还没回完的请求数。 */
  open = 0;
  /** 虚拟时钟（毫秒）；null = 用真实时间。 */
  clock = null;
  queue = [];
  running = 0;

  /**
   * 【补充说明】改用虚拟时钟，每个请求来回 `latency` 毫秒。
   * @param slots 同时最多几个请求：HTTP/2 不限；浏览器对 HTTP/1.1 的主机最多 6 条连线，其余要排队。
   */
  useClock(latency, slots = Infinity) { this.clock = Date.now(); this.latency = latency; this.slots = slots; }
  /** 冻住真实时间，只有 `skew` 会让时间前进；电脑忙的时候结果才不会变。 */
  freeze() { this.frozenAt = Date.now(); }
  now() { return this.clock ?? (this.frozenAt ?? Date.now()) + this.skew; }
  /** 等页面把这一刻能做的都做完：送出的请求都已到齐，而且没有新的。 */
  async quiet() {
    for (let stable = 0; stable < 3;) {
      const waiting = this.queue.length;
      for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
      stable = (sending.get(this.url) ?? 0) === this.queue.length && waiting === this.queue.length ? stable + 1 : 0;
      for (const item of this.queue) {
        if (item.answerAt === undefined && this.running < this.slots) { this.running++; item.answerAt = this.clock + this.latency / 2; }
      }
    }
  }
  /** 下一个请求事件（链上读值，或回应送达）的时间。 */
  nextEvent() { return Math.min(...this.queue.map(item => item.replyAt ?? item.answerAt ?? Infinity)); }
  fire() {
    for (const item of [...this.queue]) {
      if (item.replyAt === undefined && item.answerAt <= this.clock) { item.answer(); item.replyAt = item.answerAt + this.latency / 2; }
      else if (item.replyAt <= this.clock) { this.queue.splice(this.queue.indexOf(item), 1); this.running--; item.reply(); }
    }
  }

  add(address, abi, views) {
    this.contracts.set(address.toLowerCase(), { iface: new ethers.utils.Interface(abi), views });
  }
  count(...names) { return this.calls.filter(call => names.includes(call.name)).length; }
  /** 等到没有请求在跑：切帐号会自己触发一轮重读，要等它读完再数。 */
  async idle() {
    for (let seen = -1; seen !== this.calls.length || this.open > 0;) {
      seen = this.calls.length;
      await new Promise(resolve => setTimeout(resolve, 40));
      // 电脑忙时计时器会晚响，而回应还排在后面没处理；多让几轮，背景读取（例如区块高度）才算跑完。
      for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
    }
  }
  answer({ method, params }) {
    if (method === 'eth_call') {
      const target = this.contracts.get(params[0].to.toLowerCase());
      if (!target) return { result: '0x' };
      const tx = target.iface.parseTransaction({ data: params[0].data });
      const call = { method, to: params[0].to.toLowerCase(), name: tx.name, args: tx.args, at: this.clock };
      this.calls.push(call);
      if (this.fail(call)) return { error: { code: -32000, message: 'rpc down' } };
      const view = target.views[tx.name];
      const value = view?.(...tx.args);
      if (view && value === null) return { error: { code: 3, message: 'execution reverted' } };
      const { outputs } = tx.functionFragment;
      const values = outputs.length === 1 ? [value] : value ?? [];
      return { result: target.iface.encodeFunctionResult(tx.functionFragment, outputs.map((type, i) => fill(type, values[i]))) };
    }
    const call = { method, name: method, args: params };
    this.calls.push(call);
    if (this.fail(call)) return { error: { code: -32000, message: 'rpc down' } };
    if (method === 'eth_blockNumber') return { result: ethers.utils.hexValue(this.head) };
    if (method === 'eth_getBalance') return { result: '0xde0b6b3a7640000' };
    if (method === 'eth_gasPrice') return { result: '0x3b9aca00' };
    if (method === 'eth_getCode') return { result: '0x' };
    if (method === 'eth_chainId') return { result: ethers.utils.hexValue(this.chainId) };
    if (method === 'eth_getBlockByNumber') {
      const number = params[0] === 'latest' ? this.head : Number(params[0]);
      return { result: {
        number: ethers.utils.hexValue(number), timestamp: ethers.utils.hexValue(Math.floor((this.clock ?? Date.now()) / 1000)),
        hash: ethers.utils.hexZeroPad(ethers.utils.hexlify(number), 32), parentHash: ethers.constants.HashZero,
        nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x0', gasUsed: '0x0',
        miner: ethers.constants.AddressZero, extraData: '0x', transactions: [], baseFeePerGas: '0x0',
      } };
    }
    return { error: { code: -32601, message: `no ${method}` } };
  }
  async listen() {
    this.server = http.createServer(async (request, response) => {
      this.open++;
      response.on('close', () => { this.open--; });
      let body = '';
      for await (const chunk of request) body += chunk;
      const message = JSON.parse(body);
      let reply;
      const answer = () => { try { reply = this.answer(message); } catch (error) { reply = { error: { code: -32603, message: error.message } }; } };
      if (this.clock === null) answer();
      else await new Promise(resolve => this.queue.push({ answer, reply: resolve }));
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }));
    });
    await new Promise(resolve => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
  }
  close() { this.server.closeAllConnections(); this.server.close(); }
}

/** 每开一个页面都要一份新的模组状态，但转译结果可以共用。 */
const transpiled = new Map();
function transpile(file) {
  if (!transpiled.has(file)) {
    transpiled.set(file, ts.transpileModule(fs.readFileSync(file, 'utf8').replaceAll('import.meta.env', '__env'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
  }
  return transpiled.get(file);
}

/** 依正式的 import 关系载入 `src`；`stubs` 以 import 路径替换。 */
export function createLoader({ src = defaultSrc, stubs = {}, globals = {} } = {}) {
  const cache = new Map();
  const names = Object.keys(globals);
  function resolveFile(base) {
    return [`${base}.ts`, `${base}/index.ts`, base].find(file => fs.existsSync(file) && fs.statSync(file).isFile());
  }
  function load(id, from) {
    const aliased = id.startsWith('@/') ? path.join(src, id.slice(2)) : id.startsWith('.') ? path.resolve(path.dirname(from), id) : null;
    const key = aliased ? `@/${path.relative(src, aliased)}` : id;
    if (key in stubs) return stubs[key];
    if (!aliased) return nodeRequire(id);
    const file = resolveFile(aliased);
    if (!file) throw new Error(`cannot resolve ${id} from ${from}`);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const js = transpile(file);
    vm.runInThisContext(`(function(module,exports,require,__env,${names.join(',')}){${js}\n})`, { filename: file })(
      module, module.exports, name => load(name, file), { MODE: 'hall' }, ...names.map(name => globals[name]));
    return module.exports;
  }
  return id => load(id, path.join(src, 'main.ts'));
}

const COMPOSABLES = { blackjack: 'useBlackjackGame', niuniu: 'useNiuniuGame', fruit: 'useFruitMachine' };
const ROUND_KEYS = { blackjack: 'bj_v2_rounds', niuniu: 'nn_v2_rounds', fruit: 'fruit_v2_spins' };

/**
 * 【补充说明】打开一款游戏的页面状态机。
 * @returns `game` 是 composable 的回传值；`shadow` 依序记下 `enqueue:<key>` 与 `pump`。
 */
export async function openGame(kind, { chain, src, account = ALICE, tokens = [{ address: ethers.constants.AddressZero, label: 'ETH' }] } = {}) {
  const config = { chainId: chain.chainId, rpcUrl: chain.url, routersV2: { ...ROUTERS }, tokens };
  const storage = new Map();
  const store = vue.reactive({ walletAddress: account, paying: false });
  const shadow = [], notices = [], mounted = [], unmounted = [], intervals = [];
  const wallet = owner => (owner ? {
    address: BOB, enqueue: task => shadow.push(`enqueue:${task.key}`), pump: async () => { shadow.push('pump'); },
    has: () => false, onChange: () => () => {}, budget: gasPerRound => load('@/web3/shadowWallet/budget').computeShadowBudget({ provider: load('@/web3/reader').getGameReader(), address: BOB, gasPerRound, rounds: 20 }),
  } : null);
  const audio = new Proxy({}, { get: () => () => {} });
  const globals = {
    Date: class extends Date { static now() { return chain.now(); } },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    window: { location: { search: '', origin: 'http://localhost' }, setInterval: callback => intervals.push(callback), clearInterval() {}, setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} },
    fetch: async () => ({ ok: true, json: async () => config }),
  };
  const load = createLoader({ src, globals, stubs: {
    vue: { ...vue, onMounted: hook => mounted.push(hook), onBeforeUnmount: hook => unmounted.push(hook) },
    'vue-i18n': { useI18n: () => ({ t: key => key, te: () => true }) },
    '@/store': { useWeb3WalletStore: () => store, useSoundStore: () => ({ $state: {}, muted: true, set_item() {} }) },
    '@/pop_components': { show_popup: (_name, options) => notices.push(options.props.message) },
    '@/web3/wallet': { wallet: {}, restoreWalletAccount: async () => null },
    '@/utils/arcadeAudio': { createArcadeAudio: () => audio },
    '@/web3/blackjack/shadow': { getBlackjackShadowWallet: wallet, blackjackGasPerRound: () => 1 },
    '@/web3/niuniu/shadow': { getNiuniuShadowWallet: wallet, niuniuGasPerRound: () => 1 },
    '@/web3/fruitMachine/shadow': { getFruitShadowWallet: wallet, fruitGasPerSpin: () => 1 },
  } });
  /** 状态机实际在用的设定；改 `chainId` 等于换链。 */
  const runtime = await load('@/web3/runtimeConfig').loadGameRuntimeConfig();
  /** `getRuntimeRouter` 每次都重读这个对象，改它就等于换合约。 */
  const routersV2 = config.routersV2;
  const scope = vue.effectScope();
  const open = () => scope.run(() => load(`@/composables/${COMPOSABLES[kind]}`)[COMPOSABLES[kind]]());
  return {
    game: open(), open, store, shadow, notices, routersV2, runtime, load,
    remember(ids, { owner = account, address = routersV2[kind], chainId = runtime.chainId } = {}) {
      storage.set(`${ROUND_KEYS[kind]}:${chainId}:${address.toLowerCase()}:${owner.toLowerCase()}`, JSON.stringify(ids.map(String)));
    },
    /** 跑正式的 onMounted：第一次轮询，并挂上页面自己的轮询计时器。 */
    async mount() { mounted.forEach(hook => hook()); if (chain.clock === null) await chain.idle(); },
    /** 过了 `ms` 毫秒，计时器各响一次；要不要轮询由页面自己决定。 */
    async tick(ms) { chain.skew += ms; intervals.forEach(callback => callback()); await chain.idle(); },
    /**
     * 照虚拟时钟往前跑，直到 `done()` 成立或过了 `limit` 毫秒；回传经过的毫秒数。
     * @param every 计时器多久响一次；给 null 就不响，由测试自己决定什么时候响。
     */
    async run(done, { every = 500, limit = 90_000 } = {}) {
      const from = chain.clock;
      let timer = every === null ? Infinity : from + every;
      for (;;) {
        await chain.quiet();
        if (done() || chain.clock - from >= limit) return chain.clock - from;
        chain.clock = Math.min(timer, chain.nextEvent(), from + limit);
        chain.fire();
        if (chain.clock >= timer) { timer += every; intervals.forEach(callback => callback()); }
      }
    },
    /** 计时器响一次，不等读取；要不要轮询由页面自己决定。 */
    ring() { intervals.forEach(callback => callback()); },
    close() { unmounted.forEach(hook => hook()); scope.stop(); },
  };
}
