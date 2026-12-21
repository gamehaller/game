import { ethers } from 'ethers';
import { createWallet, normalizeWalletChain, resolveInjectedEthereum } from '@yingzhixiaoyi/web3-evm';
import type { InjectedEthereum } from '@yingzhixiaoyi/web3-evm';
import { useUserStore, useWeb3WalletStore } from '@/store';
import { show_popup } from '@/pop_components';
import { i18n } from '@/plugin/i18n';
import { getRpsWalletChain, getRpsChainId } from '@/web3/rps/config';
import { getGameReader } from '@/web3/reader';

type WalletAnnouncement = { info: { uuid: string; name: string; rdns: string }; provider: InjectedEthereum };
const discovered = new Map<string, WalletAnnouncement>();

/** 游戏页的钱包切链监听及链 ID 复核，离开游戏时一起移除。 */
const stopWatchingProvider = new Map<InjectedEthereum, () => void>();

/** 分别记录每个插件上报的链，避免多个钱包之间串用链 ID。 */
const providerChainIds = new WeakMap<InjectedEthereum, number>();

let selectedProvider: InjectedEthereum | null = null;
let connecting: Promise<string> | undefined;
let writing = false;

/** 游戏路由激活后才响应切链刷新。 */
let isGameChainWatchActive = false;

/** 游戏连接与写操作主动对齐的链，只在当前切链请求内过滤对应事件。 */
let appSwitchTarget: number | undefined;

/** Chrome 调试时用同一前缀查看监听注册、事件接收和刷新结果。 */
const chainChangeLog = '[game] chainChanged';

/** 部分插件切网时不会发出事件，游戏页每两秒静默复核一次当前链。 */
const chainCheckIntervalMs = 2_000;

// ==== workaround 开始（不是游戏团队上游的程式：公开版打包时加的，上游修好后整段移除）====
// 上游 handleChainChanged 在还没记录过这个钱包的链（previousChainId 为 undefined）时收到 chainChanged，
// 也当成切链而重整；有些钱包在注册监听时就送一次 chainChanged，游戏页就会不停重整。
// 这里做两件事：第一次得知钱包的链只记录（见 handleChainChanged 里的 workaround），
// 以及自动重整 10 秒内最多一次，超过就显示提示，由玩家手动重新整理。
// 这一段与下面标「workaround」的三处是同一个修正（chain-changed-first-seen），要拿掉时一起拿掉。
const autoReloadKey = 'game_auto_reload_at';
const autoReloadGuardMs = 10_000;
/** 三语文案只给这个提示用，放在这一段里（不进 i18n json），整段移除时不留下多余的 key。 */
const reloadNoticeTexts: Record<string, { message: string; button: string }> = {
  'zh-cn': { message: '钱包网络或账号已变更，请刷新页面。', button: '刷新' },
  'zh-tw': { message: '錢包網路或帳號已變更，請重新整理頁面。', button: '重新整理' },
  'en-us': { message: 'Your wallet network or account changed. Please reload the page.', button: 'Reload' },
};

/** 自动重整：10 秒内已经自动重整过就不再重整，改显示提示，避免钱包反复送事件时卡在重整循环。 */
function reloadOnce(reason: 'chain' | 'account') {
  const now = Date.now();
  let last = 0;
  try {
    last = Number(window.sessionStorage.getItem(autoReloadKey)) || 0;
  } catch {
    // 无法使用 sessionStorage 时照常重整（与上游行为相同）。
  }
  const since = now - last;
  if (since >= 0 && since < autoReloadGuardMs) {
    console.log(chainChangeLog, 'reload_suppressed', { reason, sinceLastReloadMs: since });
    showReloadNotice();
    return;
  }
  try {
    window.sessionStorage.setItem(autoReloadKey, String(now));
  } catch {
    // 同上
  }
  window.location.reload();
}

/** 页面顶端的常驻提示与「刷新」按钮（玩家自己按的重整不受 10 秒限制）。 */
function showReloadNotice() {
  if (typeof document === 'undefined' || document.getElementById('game-reload-notice')) return;
  const box = document.createElement('div');
  box.id = 'game-reload-notice';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top, 0px) + 72px);left:50%;transform:translateX(-50%);z-index:2147483647;'
    + 'display:flex;gap:12px;align-items:center;max-width:calc(100% - 24px);padding:10px 16px;border-radius:9999px;'
    + 'background:#111827;color:#f5e6bc;font-size:14px;font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.4)';
  const texts = reloadNoticeTexts[String(i18n.global.locale.value)] || reloadNoticeTexts['zh-cn']!;
  const text = document.createElement('span');
  text.textContent = texts.message;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = texts.button;
  button.style.cssText = 'flex:none;padding:4px 12px;border:0;border-radius:9999px;background:#f5e6bc;color:#111827;font-weight:700;cursor:pointer';
  button.onclick = () => window.location.reload();
  box.append(text, button);
  document.body.appendChild(box);
}
// ==== workaround 结束 ====

if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', ((event: CustomEvent<WalletAnnouncement>) => {
    const detail = event.detail;
    if (!detail?.provider?.request || !detail.info?.uuid) return;

    discovered.set(detail.info.uuid, detail);
    watchProviderChain(detail.provider);
  }) as EventListener);
  window.addEventListener(
    'ethereum#initialized',
    watchInjectedProviders,
    { once: true },
  );
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

function handleAccountChanged(address: string | null) {
  const previous = useWeb3WalletStore().walletAddress;
  useWeb3WalletStore().set_item('walletAddress', address?.toLowerCase() || null);
  useWeb3WalletStore().set_item('paying', false);
  useUserStore().set_item('userInfo', null);
  // workaround（上游修好后移除）：经 reloadOnce 限制 10 秒内最多自动重整一次；原本是 window.location.reload()。
  if (previous && previous.toLowerCase() !== address?.toLowerCase()) reloadOnce('account');
}

/** 把钱包事件和 RPC 返回的链 ID 统一为可比较的数字。 */
function parseChainId(rawChainId: unknown): number | undefined {
  if (typeof rawChainId !== 'string' && typeof rawChainId !== 'number') return undefined;
  const chainId = Number(rawChainId);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : undefined;
}

/** 只刷新游戏页；连接后只响应游戏正在使用的钱包。 */
function handleChainChanged(
  provider: InjectedEthereum,
  rawChainId: unknown,
  source: 'provider' | 'sdk' | 'rpc',
) {
  const chainId = parseChainId(rawChainId);
  const previousChainId = providerChainIds.get(provider);
  const eventDetails = {
    source,
    provider: describeProvider(provider),
    rawChainId: typeof rawChainId === 'string' || typeof rawChainId === 'number' ? rawChainId : null,
    previousChainId,
    chainId,
  };
  console.log(chainChangeLog, 'received', eventDetails);

  if (chainId === undefined || chainId === previousChainId) {
    const reason = chainId === undefined ? 'invalid_chain_id' : 'same_chain_id';
    console.log(chainChangeLog, 'ignored', { reason, ...eventDetails });
    return;
  }

  // workaround（上游修好后移除）：第一次得知这个钱包的链只记录，不当成切链。
  if (previousChainId === undefined) {
    providerChainIds.set(provider, chainId);
    console.log(chainChangeLog, 'ignored', { reason: 'first_seen', ...eventDetails });
    return;
  }
  providerChainIds.set(provider, chainId);
  if (!isGameChainWatchActive || chainId === appSwitchTarget) {
    const reason = isGameChainWatchActive ? 'app_switch' : 'outside_game';
    console.log(chainChangeLog, 'ignored', { reason, ...eventDetails });
    return;
  }
  if (selectedProvider && selectedProvider !== provider) {
    console.log(chainChangeLog, 'ignored', { reason: 'other_wallet', ...eventDetails });
    return;
  }
  console.log(chainChangeLog, 'reload_requested', eventDetails);
  // workaround（上游修好后移除）：原本是 window.location.reload()。
  reloadOnce('chain');
}

const runtime = createWallet({
  getNetwork: () => ({ chainKey: 'games', chain: normalizeWalletChain(getRpsWalletChain()), contracts: {}, tokens: {} }),
  resolveProvider: () => selectedProvider,
  shouldUseSdk: () => false,
  shouldAutoSwitchChain: () => false,
  accountMonitor: { getCurrentAddress: () => useWeb3WalletStore().walletAddress, onAccountChanged: handleAccountChanged },
  hooks: {
    onAccountChanged: handleAccountChanged,
    onChainChanged(rawChainId) {
      if (selectedProvider) handleChainChanged(selectedProvider, rawChainId, 'sdk');
    },
  },
});

/** 静默记录 Provider 当前链，保留请求期间事件已经更新的链 ID。 */
async function rememberCurrentChainId(provider: InjectedEthereum, fallbackChainId?: number) {
  const previous = providerChainIds.get(provider);
  let chainId = fallbackChainId;
  try {
    chainId = parseChainId(await provider.request?.({ method: 'eth_chainId' })) ?? fallbackChainId;
  } catch {
    // 短暂无法读取链 ID 时，沿用主动切链流程提供的目标链。
  }
  if (chainId !== undefined && providerChainIds.get(provider) === previous) {
    providerChainIds.set(provider, chainId);
  }
}

/** 获取 OKX 给 DApp 注入的独立 EVM Provider。 */
function getOkxProvider() {
  const provider = (window as Window & { okxwallet?: InjectedEthereum }).okxwallet;
  return typeof provider?.request === 'function' ? provider : null;
}

/** 调试时区分 OKX 独立注入与其他插件公布的 Provider。 */
function describeProvider(provider: InjectedEthereum) {
  if (provider === getOkxProvider()) return 'window.okxwallet';
  const announcement = [...discovered.values()].find(item => item.provider === provider);
  return announcement?.info.rdns || 'injected';
}

/** 注册默认注入与独立 OKX 注入，Provider 对象相同的情况由监听表去重。 */
function watchInjectedProviders() {
  watchProviderChain(resolveInjectedEthereum());
  const okx = getOkxProvider();
  if (okx) watchProviderChain(okx);
}

/** 在游戏页用事件和只读 eth_chainId 共同观察插件网络。 */
function watchProviderChain(provider: InjectedEthereum | null) {
  if (!isGameChainWatchActive || !provider?.request || stopWatchingProvider.has(provider)) return;

  let stopped = false;
  let reading = false;
  const onChainChanged = (rawChainId: unknown) => {
    if (provider === selectedProvider && runtime.getStatus() === 'ready') {
      console.log(chainChangeLog, 'delegated_to_sdk', { chainId: parseChainId(rawChainId) });
      return;
    }
    handleChainChanged(provider, rawChainId, 'provider');
  };

  /** 静默复核链 ID，忽略已结束的会话、主动切链和事件抢先更新后的旧结果。 */
  const checkChainId = async (trigger: 'initial' | 'focus' | 'interval') => {
    if (stopped || reading || document.hidden || appSwitchTarget !== undefined) return;
    if (selectedProvider && selectedProvider !== provider) return;

    const previous = providerChainIds.get(provider);
    reading = true;
    let rawChainId: unknown;
    try {
      rawChainId = await provider.request?.({ method: 'eth_chainId' });
    } catch {
      if (!stopped && trigger !== 'interval') {
        console.log(chainChangeLog, 'rpc_unavailable', {
          provider: describeProvider(provider),
          trigger,
        });
      }
      return;
    } finally {
      reading = false;
    }

    if (stopped || appSwitchTarget !== undefined || providerChainIds.get(provider) !== previous) {
      return;
    }
    if (selectedProvider && selectedProvider !== provider) return;

    const chainId = parseChainId(rawChainId);
    if (trigger !== 'interval' || (previous === undefined && chainId !== undefined)) {
      console.log(chainChangeLog, 'rpc_checked', {
        provider: describeProvider(provider),
        trigger,
        chainId,
      });
    }
    if (chainId === undefined) return;
    if (previous === undefined || trigger === 'initial') {
      providerChainIds.set(provider, chainId);
    } else if (chainId !== previous) {
      handleChainChanged(provider, rawChainId, 'rpc');
    }
  };

  const hasEvents = typeof provider.on === 'function' && typeof provider.removeListener === 'function';
  const onFocus = () => void checkChainId('focus');
  const timer = window.setInterval(() => void checkChainId('interval'), chainCheckIntervalMs);
  window.addEventListener('focus', onFocus);
  stopWatchingProvider.set(provider, () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener('focus', onFocus);
    if (hasEvents) provider.removeListener?.('chainChanged', onChainChanged);
  });

  if (hasEvents) provider.on?.('chainChanged', onChainChanged);
  console.log(chainChangeLog, hasEvents ? 'subscribed' : 'poll_only', {
    provider: describeProvider(provider),
    listenerCount: stopWatchingProvider.size,
  });
  void checkChainId('initial');
}

/** 进入游戏时监听已注入的插件，返回大厅时移除授权前的监听。 */
export function setGameChainWatchActive(active: boolean) {
  if (isGameChainWatchActive === active) return;
  isGameChainWatchActive = active;
  console.log(chainChangeLog, active ? 'watch_enabled' : 'watch_disabled', {
    discoveredWallets: discovered.size,
    sdkStatus: runtime.getStatus(),
  });
  if (!active) {
    window.removeEventListener('focus', watchInjectedProviders);
    for (const stop of stopWatchingProvider.values()) stop();
    stopWatchingProvider.clear();
    return;
  }

  window.addEventListener('focus', watchInjectedProviders);
  watchInjectedProviders();
  for (const { provider } of discovered.values()) watchProviderChain(provider);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

async function chooseProvider(): Promise<InjectedEthereum> {
  if (selectedProvider) return selectedProvider;
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const choices = [...discovered.values()];
  const remembered = localStorage.getItem('game_wallet');
  let choice = choices.find(item => item.info.rdns === remembered);
  if (!choice && choices.length > 1) {
    const uuid = await new Promise<string>((resolve, reject) => {
      void show_popup('walletPicker', {
        props: { wallets: choices.map(item => item.info) },
        // PopupBox 直接渲染 title，这里不在组件内，取全局 i18n 翻译，避免弹层标题恒为中文。
        ui: { header: { title: i18n.global.t('选择钱包') } },
        callback: (code, data) => code === 1 && typeof data === 'string'
          ? resolve(data) : reject(Object.assign(new Error('已取消连接'), { code: 4001 })),
      });
    });
    choice = discovered.get(uuid);
  }
  choice ||= choices[0];
  const provider = choice?.provider || resolveInjectedEthereum() || getOkxProvider();
  if (!provider?.request) throw new Error('未检测到钱包，请安装或在钱包浏览器中打开');
  if (choice) localStorage.setItem('game_wallet', choice.info.rdns);
  selectedProvider = provider;
  watchProviderChain(provider);
  return provider;
}

async function requestAccounts(): Promise<string> {
  if (connecting) return connecting;
  connecting = (async () => {
    const provider = await chooseProvider();
    const targetChainId = getRpsChainId();
    appSwitchTarget = targetChainId;
    try {
      await runtime.switchToAppChain();
      await rememberCurrentChainId(provider, targetChainId);
    } finally {
      appSwitchTarget = undefined;
    }
    const account = await runtime.requestAccounts();
    useWeb3WalletStore().set_item('walletAddress', account.toLowerCase());
    return account;
  })().finally(() => { connecting = undefined; });
  return connecting;
}

/** Reopening a game uses eth_accounts without requesting fresh permissions. */
export async function restoreWalletAccount(): Promise<string | null> {
  const choices = [...discovered.values()];
  const remembered = localStorage.getItem('game_wallet');
  const provider = selectedProvider
    || choices.find(item => item.info.rdns === remembered)?.provider
    || (choices.length === 1 ? choices[0]!.provider : choices.length ? null : resolveInjectedEthereum() || getOkxProvider());
  if (!provider?.request) return null;
  const accounts = await provider.request({ method: 'eth_accounts' }) as string[];
  if (!accounts[0]) return null;
  selectedProvider = provider;
  watchProviderChain(provider);
  await runtime.ensureReady();
  useWeb3WalletStore().set_item('walletAddress', accounts[0].toLowerCase());
  void rememberCurrentChainId(provider);
  return accounts[0];
}

export type GameWriteParams = {
  account?: string;
  address: string;
  abi: ethers.ContractInterface;
  method: string;
  args?: unknown[];
  value?: ethers.BigNumberish;
  onSubmitted?: (hash: string) => void;
};

/** Persist hashes immediately; wait on the read RPC rather than cached wallet blocks. */
async function writeContract(params: GameWriteParams): Promise<ethers.providers.TransactionResponse> {
  if (writing) throw new Error('已有交易处理中，请稍候');
  writing = true;
  useWeb3WalletStore().set_item('paying', true);
  try {
    const expectedAccount = params.account || useWeb3WalletStore().walletAddress;
    const account = await requestAccounts();
    if (expectedAccount && expectedAccount.toLowerCase() !== account.toLowerCase()) throw new Error('钱包账号已切换，请重新操作');
    const reader = getGameReader();
    if ((await reader.getCode(params.address)) === '0x') throw new Error('该网络没有游戏合约，请检查 RPC 和 Router');
    const game = new ethers.Contract(params.address, params.abi, reader);
    const call = await game.populateTransaction[params.method]!(...(params.args || []), { value: params.value ?? 0, from: account });
    const result = await reader.call(call);
    // ethers v5 can return revert data from eth_call. The selector adds four bytes to the ABI payload.
    if (ethers.utils.hexDataLength(result) % 32 === 4) game.interface.decodeFunctionResult(params.method, result);
    const provider = new ethers.providers.Web3Provider(selectedProvider as ethers.providers.ExternalProvider);
    const tx = await provider.getSigner(account).sendTransaction(call);
    params.onSubmitted?.(tx.hash);
    const receipt = await reader.waitForTransaction(tx.hash, 1, 180000);
    if (!receipt || receipt.status !== 1) throw Object.assign(new Error('交易失败'), { receipt, transactionHash: tx.hash });
    return tx;
  } finally {
    writing = false;
    useWeb3WalletStore().set_item('paying', false);
  }
}

/** 主钱包的 Web3Provider；游戏钱包在公开 RPC 不通时用它广播已签好的交易。 */
async function getMainProvider(): Promise<ethers.providers.Web3Provider> {
  await chooseProvider();
  return new ethers.providers.Web3Provider(selectedProvider as ethers.providers.ExternalProvider);
}

/**
 * 【补充说明】用主钱包 `personal_sign` 签一段讯息。
 * 使用场景：推导游戏钱包私钥（讯息内容固定，见 `shadowWallet/derive`）。
 */
async function signMessage(message: string, account?: string): Promise<string> {
  const expected = account || useWeb3WalletStore().walletAddress || undefined;
  const address = await requestAccounts();
  if (expected && expected.toLowerCase() !== address.toLowerCase()) throw new Error('钱包账号已切换，请重新操作');
  const provider = await getMainProvider();
  return provider.getSigner(address).signMessage(message);
}

/**
 * 【补充说明】主钱包转原生币（补游戏手续费）。
 * 使用说明：等回执后才回传，确保游戏钱包立刻有 gas 可用。
 */
async function sendNative(to: string, value: ethers.BigNumber, account?: string): Promise<string> {
  if (writing) throw new Error('已有交易处理中，请稍候');
  writing = true;
  useWeb3WalletStore().set_item('paying', true);
  try {
    const expected = account || useWeb3WalletStore().walletAddress || undefined;
    const address = await requestAccounts();
    if (expected && expected.toLowerCase() !== address.toLowerCase()) throw new Error('钱包账号已切换，请重新操作');
    const provider = await getMainProvider();
    const tx = await provider.getSigner(address).sendTransaction({ to, value });
    const receipt = await getGameReader().waitForTransaction(tx.hash, 1, 180000);
    if (!receipt || receipt.status !== 1) throw Object.assign(new Error('补游戏手续费失败'), { receipt, transactionHash: tx.hash });
    return tx.hash;
  } finally {
    writing = false;
    useWeb3WalletStore().set_item('paying', false);
  }
}

export const wallet = { requestAccounts, writeContract, signMessage, sendNative, getMainProvider };
