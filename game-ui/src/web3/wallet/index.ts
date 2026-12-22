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

/** 分别保存各 Provider 已确认的链 ID。 */
const providerChainIds = new WeakMap<InjectedEthereum, number>();

let selectedProvider: InjectedEthereum | null = null;
let stopWatchingSelectedProvider: (() => void) | undefined;
let connecting: Promise<string> | undefined;
let writing = false;

/** 游戏路由激活后才响应切链刷新。 */
let isGameChainWatchActive = false;
let chainCheckVersion = 0;

/** 连接或写入主动切链时，由该流程记录最新链 ID。 */
let switchingToAppChain = false;

/** Chrome 调试时用同一前缀查看监听注册、事件接收和刷新结果。 */
const chainChangeLog = '[game] chainChanged';
const walletReloadKey = 'game:wallet_reload_at';
const walletReloadCooldownMs = 10_000;

if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', ((event: CustomEvent<WalletAnnouncement>) => {
    const detail = event.detail;
    if (!detail?.provider?.request || !detail.info?.uuid) return;

    discovered.set(detail.info.uuid, detail);
  }) as EventListener);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

/** 切链和切账号共用冷却，整页重载后仍能阻止重复刷新。 */
function requestWalletReload(): boolean {
  const now = Date.now();
  try {
    const lastReloadAt = Number(window.sessionStorage.getItem(walletReloadKey));
    if (!lastReloadAt || now - lastReloadAt >= walletReloadCooldownMs) {
      window.sessionStorage.setItem(walletReloadKey, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    // 无法将冷却时间写入会话时，请用户手动刷新。
  }

  void show_popup('toastNotice', {
    props: { message: i18n.global.t('钱包状态已变更，请手动刷新页面') },
    ui: {
      mode: 'bottom',
      overlay: { closeOnClick: false, class: 'pointer-events-none bg-transparent' },
      header: { visible: false },
      closeButton: { visible: false },
      panel: { class: 'mb-8 w-auto max-w-[calc(100%-2rem)] rounded-full bg-#111827' },
    },
  });
  return false;
}

function handleAccountChanged(address: string | null) {
  const previous = useWeb3WalletStore().walletAddress;
  useWeb3WalletStore().set_item('walletAddress', address?.toLowerCase() || null);
  useWeb3WalletStore().set_item('paying', false);
  useUserStore().set_item('userInfo', null);
  if (previous && previous.toLowerCase() !== address?.toLowerCase()) requestWalletReload();
}

/** 把钱包事件和 RPC 返回的链 ID 统一为可比较的数字。 */
function parseChainId(rawChainId: unknown): number | undefined {
  if (typeof rawChainId !== 'string' && typeof rawChainId !== 'number') return undefined;
  const chainId = Number(rawChainId);
  return Number.isSafeInteger(chainId) && chainId > 0 ? chainId : undefined;
}

/** 只刷新游戏页；连接后只响应游戏正在使用的钱包。 */
async function handleChainChanged(
  provider: InjectedEthereum,
  rawChainId: unknown,
  source: 'provider' | 'sdk',
) {
  if (!isGameChainWatchActive || provider !== selectedProvider || switchingToAppChain) return;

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

  if (chainId === undefined) return;
  // 切回已记录链的事件也要作废更早发出的复核请求。
  const version = ++chainCheckVersion;
  if (chainId === previousChainId) return;

  let confirmedChainId: number | undefined;
  try {
    confirmedChainId = parseChainId(await provider.request?.({ method: 'eth_chainId' }));
  } catch {
    console.log(chainChangeLog, 'rpc_unavailable', eventDetails);
    return;
  }
  if (version !== chainCheckVersion || provider !== selectedProvider) return;
  if (confirmedChainId !== chainId) {
    console.log(chainChangeLog, 'ignored', { reason: 'rpc_mismatch', confirmedChainId, ...eventDetails });
    return;
  }

  const lastConfirmedChainId = providerChainIds.get(provider);
  providerChainIds.set(provider, chainId);
  if (previousChainId === undefined || chainId === lastConfirmedChainId) return;
  const reloaded = requestWalletReload();
  console.log(chainChangeLog, reloaded ? 'reload_requested' : 'reload_suppressed', eventDetails);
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
      if (selectedProvider) void handleChainChanged(selectedProvider, rawChainId, 'sdk');
    },
  },
});

/** 静默记录 Provider 当前链，保留请求期间事件已经更新的链 ID。 */
async function rememberCurrentChainId(provider: InjectedEthereum, fallbackChainId?: number) {
  const version = chainCheckVersion;
  const previous = providerChainIds.get(provider);
  let chainId = fallbackChainId;
  try {
    chainId = parseChainId(await provider.request?.({ method: 'eth_chainId' })) ?? fallbackChainId;
  } catch {
    // 短暂无法读取链 ID 时，沿用主动切链流程提供的目标链。
  }
  if (chainId !== undefined && version === chainCheckVersion && providerChainIds.get(provider) === previous) {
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

/** SDK 就绪之前，游戏页直接监听已选钱包的切链事件。 */
function watchSelectedProvider() {
  const provider = selectedProvider;
  if (!isGameChainWatchActive || !provider?.on || !provider.removeListener || stopWatchingSelectedProvider) return;

  const onChainChanged = (rawChainId: unknown) => {
    if (runtime.getStatus() !== 'ready') void handleChainChanged(provider, rawChainId, 'provider');
  };
  stopWatchingSelectedProvider = () => provider.removeListener?.('chainChanged', onChainChanged);
  provider.on('chainChanged', onChainChanged);
}

/** 返回大厅时停用游戏切链刷新，并作废尚未返回的链 ID 复核。 */
export function setGameChainWatchActive(active: boolean) {
  if (isGameChainWatchActive === active) return;
  isGameChainWatchActive = active;
  chainCheckVersion++;
  if (!active) {
    stopWatchingSelectedProvider?.();
    stopWatchingSelectedProvider = undefined;
    return;
  }

  if (selectedProvider && !switchingToAppChain) {
    providerChainIds.delete(selectedProvider);
    void rememberCurrentChainId(selectedProvider);
  }
  watchSelectedProvider();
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
    if (selectedProvider) return selectedProvider;
  }
  choice ||= choices[0];
  const provider = choice?.provider || resolveInjectedEthereum() || getOkxProvider();
  if (!provider?.request) throw new Error('未检测到钱包，请安装或在钱包浏览器中打开');
  if (choice) localStorage.setItem('game_wallet', choice.info.rdns);
  selectedProvider = provider;
  watchSelectedProvider();
  return provider;
}

async function requestAccounts(): Promise<string> {
  if (connecting) return connecting;
  connecting = (async () => {
    const provider = await chooseProvider();
    const targetChainId = getRpsChainId();
    switchingToAppChain = true;
    chainCheckVersion++;
    try {
      await runtime.switchToAppChain();
      await rememberCurrentChainId(provider, targetChainId);
    } finally {
      switchingToAppChain = false;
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
  if (!accounts[0] || (selectedProvider && selectedProvider !== provider)) return null;
  selectedProvider = provider;
  watchSelectedProvider();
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
