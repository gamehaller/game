import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createWallet, normalizeWalletChain } from '@yingzhixiaoyi/web3-evm';
import { ethers } from 'ethers';
import ts from 'typescript';

const account = '0x1111111111111111111111111111111111111111';
const nextAccount = '0x2222222222222222222222222222222222222222';
const appChain = '0x38';
const otherChain = '0x1';
const source = readFileSync(new URL('../src/web3/wallet/index.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const settle = () => new Promise(resolve => setImmediate(resolve));

class InjectedWallet extends EventEmitter {
  constructor({ chainId = appChain, accounts = [account], reportOnSubscribe = false } = {}) {
    super();
    this.chainId = chainId;
    this.accounts = accounts;
    this.reportOnSubscribe = reportOnSubscribe;
    this.chainReads = 0;
    this.switches = 0;
    this.chainResponses = [];
  }

  on(event, listener) {
    super.on(event, listener);
    if (event === 'chainChanged' && this.reportOnSubscribe) listener(this.chainId);
    return this;
  }

  async request({ method, params }) {
    switch (method) {
      case 'eth_chainId': {
        this.chainReads++;
        const respond = this.chainResponses.shift();
        return respond ? respond() : this.chainId;
      }
      case 'eth_accounts':
      case 'eth_requestAccounts':
        return this.accounts;
      case 'wallet_switchEthereumChain':
        this.switches++;
        this.changeChain(params[0].chainId);
        return null;
      default:
        assert.fail(`Unexpected wallet method: ${method}`);
    }
  }

  changeChain(chainId) {
    this.chainId = chainId;
    this.emit('chainChanged', chainId);
  }

  changeAccount(address) {
    this.accounts = address ? [address] : [];
    this.emit('accountsChanged', this.accounts);
  }
}

function storage() {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
  };
}

function loadPage(t, { injected, okx, active = true, sessionStorage = storage(), clock = { now: 100_000 } } = {}) {
  const window = new EventTarget();
  const popups = [];
  let reloads = 0;
  let sdk;
  const walletStore = { walletAddress: null, paying: false, set_item(key, value) { this[key] = value; } };
  const userStore = { set_item(key, value) { this[key] = value; } };
  Object.assign(window, {
    okxwallet: okx,
    sessionStorage,
    location: { reload() { reloads++; } },
    setInterval() { assert.fail('游戏切链不应注册轮询'); },
  });
  const dependencies = {
    ethers: { ethers },
    '@yingzhixiaoyi/web3-evm': {
      createWallet(options) {
        // 模拟页面重载时，新页面也会重新创建 SDK 实例。
        sdk = createWallet({ ...options, forceNew: true, accountMonitor: { ...options.accountMonitor, intervalMs: 0 } });
        t.after(() => sdk.dispose());
        return sdk;
      },
      normalizeWalletChain,
      resolveInjectedEthereum: () => injected ?? null,
    },
    '@/store': { useUserStore: () => userStore, useWeb3WalletStore: () => walletStore },
    '@/pop_components': { show_popup: (name, options) => popups.push({ name, message: options.props.message }) },
    '@/plugin/i18n': { i18n: { global: { t: key => key } } },
    '@/web3/rps/config': { getRpsChainId: () => 56, getRpsWalletChain: () => ({ chainId: appChain }) },
    '@/web3/reader': {},
  };
  const module = { exports: {} };
  runInNewContext(outputText, {
    module, exports: module.exports, window, Event, localStorage: storage(), Date: { now: () => clock.now },
    console: { log() {} },
    require(name) { assert.ok(name in dependencies, name); return dependencies[name]; },
  });
  module.exports.setGameChainWatchActive(active);
  t.after(() => module.exports.setGameChainWatchActive(false));
  return {
    ...module.exports,
    window, popups, walletStore, userStore,
    get reloads() { return reloads; },
    get sdkStatus() { return sdk.getStatus(); },
  };
}

async function restore(page) {
  assert.equal(await page.restoreWalletAccount(), account);
  assert.equal(page.sdkStatus, 'ready');
  await settle();
}

const refreshNotice = { name: 'toastNotice', message: '钱包状态已变更，请手动刷新页面' };

test('未授权打开游戏时，多个注入钱包的首报和切链都不刷新', async t => {
  const injected = new InjectedWallet({ accounts: [], reportOnSubscribe: true });
  const okx = new InjectedWallet({ accounts: [], reportOnSubscribe: true });
  const page = loadPage(t, { injected, okx });
  assert.equal(await page.restoreWalletAccount(), null);
  injected.changeChain(otherChain);
  okx.changeChain(otherChain);
  await settle();

  assert.equal(page.reloads, 0);
  assert.equal(injected.chainReads + okx.chainReads, 0);
  assert.equal(injected.listenerCount('chainChanged') + okx.listenerCount('chainChanged'), 0);
});

test('首次确认只建立基线，之后已选钱包真正切链只刷新一次', async t => {
  const injected = new InjectedWallet({ reportOnSubscribe: true });
  const okx = new InjectedWallet();
  const page = loadPage(t, { injected, okx });
  await restore(page);
  assert.equal(page.reloads, 0);

  const initialReads = injected.chainReads;
  okx.changeChain(otherChain);
  await settle();
  assert.equal(injected.chainReads, initialReads);
  assert.equal(page.reloads, 0);

  injected.changeChain(otherChain);
  await settle();
  injected.emit('chainChanged', otherChain);
  await settle();
  assert.equal(injected.chainReads, initialReads + 1);
  assert.equal(page.reloads, 1);
  assert.deepEqual(page.popups, []);
});

test('初始 RPC 不可用时，第一条经 RPC 确认的事件也不会刷新', async t => {
  const injected = new InjectedWallet();
  injected.chainResponses.push(() => Promise.reject(new Error('initial chain unavailable')));
  const page = loadPage(t, { injected });
  await restore(page);

  injected.changeChain(otherChain);
  await settle();
  assert.equal(page.reloads, 0);
  injected.changeChain(appChain);
  await settle();
  assert.equal(page.reloads, 1);
});

test('RPC 不一致或报错的事件不覆盖已确认链', async t => {
  const injected = new InjectedWallet();
  const page = loadPage(t, { injected });
  await restore(page);

  injected.emit('chainChanged', otherChain);
  await settle();
  injected.chainResponses.push(() => Promise.reject(new Error('chain unavailable')));
  injected.changeChain(otherChain);
  await settle();
  assert.equal(page.reloads, 0);

  injected.emit('chainChanged', otherChain);
  await settle();
  assert.equal(page.reloads, 1);
});

test('连续切链时，迟到的 RPC 结果不能覆盖最新事件', async t => {
  const injected = new InjectedWallet();
  const page = loadPage(t, { injected });
  await restore(page);

  const earlierCheck = Promise.withResolvers();
  const latestCheck = Promise.withResolvers();
  injected.chainResponses.push(() => earlierCheck.promise, () => latestCheck.promise);
  injected.changeChain(otherChain);
  injected.changeChain('0x89');
  earlierCheck.resolve(otherChain);
  await settle();
  assert.equal(page.reloads, 0);

  latestCheck.resolve('0x89');
  await settle();
  assert.equal(page.reloads, 1);
});

test('回到大厅会作废复核；再次进入游戏使用当前链建立基线', async t => {
  const injected = new InjectedWallet();
  const page = loadPage(t, { injected });
  await restore(page);

  const pending = Promise.withResolvers();
  injected.chainResponses.push(() => pending.promise);
  injected.changeChain(otherChain);
  page.setGameChainWatchActive(false);
  injected.changeChain('0x89');
  page.setGameChainWatchActive(true);
  pending.resolve(otherChain);
  await settle();
  assert.equal(page.reloads, 0);

  injected.changeChain(appChain);
  await settle();
  assert.equal(page.reloads, 1);
});

test('OKX 独立注入仍可用，聚焦或无事件的切链不查询，切链事件仍会复核', async t => {
  const okx = new InjectedWallet();
  const page = loadPage(t, { okx });
  await restore(page);

  const initialReads = okx.chainReads;
  okx.chainId = otherChain;
  page.window.dispatchEvent(new Event('focus'));
  await settle();
  assert.equal(okx.chainReads, initialReads);
  assert.equal(page.reloads, 0);

  okx.emit('chainChanged', otherChain);
  await settle();
  assert.equal(okx.chainReads, initialReads + 1);
  assert.equal(page.reloads, 1);
});

test('连接时主动切到应用链不刷新', async t => {
  const injected = new InjectedWallet({ chainId: otherChain });
  const page = loadPage(t, { injected });
  await restore(page);

  assert.equal(await page.wallet.requestAccounts(), account);
  await settle();
  assert.equal(injected.switches, 1);
  assert.equal(page.reloads, 0);

  injected.changeChain(otherChain);
  await settle();
  assert.equal(page.reloads, 1);
});

test('切链和切账号共用跨页面重载的冷却，10 秒后可再次自动刷新', async t => {
  const sessionStorage = storage();
  const clock = { now: 100_000 };
  const injected = new InjectedWallet();
  const page = loadPage(t, { injected, sessionStorage, clock });
  await restore(page);

  injected.changeChain(otherChain);
  await settle();
  assert.equal(page.reloads, 1);

  const reopenedWallet = new InjectedWallet({ chainId: otherChain });
  const reopened = loadPage(t, { injected: reopenedWallet, sessionStorage, clock });
  await restore(reopened);
  clock.now += 9_999;
  reopened.walletStore.paying = true;
  reopened.userStore.userInfo = { account };
  reopenedWallet.changeAccount(nextAccount);
  assert.equal(reopened.reloads, 0);
  assert.equal(reopened.walletStore.walletAddress, nextAccount);
  assert.equal(reopened.walletStore.paying, false);
  assert.equal(reopened.userStore.userInfo, null);
  assert.deepEqual(reopened.popups, [refreshNotice]);

  clock.now++;
  reopenedWallet.changeAccount(account);
  assert.equal(reopened.reloads, 1);
  reopenedWallet.changeChain(appChain);
  await settle();
  assert.equal(reopened.reloads, 1);
  assert.deepEqual(reopened.popups, [refreshNotice, refreshNotice]);
});

test('无法持久化冷却时提示手动刷新', async t => {
  const injected = new InjectedWallet();
  const sessionStorage = { getItem: () => null, setItem() { throw new Error('storage denied'); } };
  const page = loadPage(t, { injected, sessionStorage });
  await restore(page);

  injected.changeAccount(null);
  assert.equal(page.walletStore.walletAddress, null);
  assert.equal(page.reloads, 0);
  assert.deepEqual(page.popups, [refreshNotice]);
});
