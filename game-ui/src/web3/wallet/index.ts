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
let selectedProvider: InjectedEthereum | null = null;
let connecting: Promise<string> | undefined;
let writing = false;

if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', ((event: CustomEvent<WalletAnnouncement>) => {
    const detail = event.detail;
    if (detail?.provider?.request && detail.info?.uuid) discovered.set(detail.info.uuid, detail);
  }) as EventListener);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

function handleAccountChanged(address: string | null) {
  const previous = useWeb3WalletStore().walletAddress;
  useWeb3WalletStore().set_item('walletAddress', address?.toLowerCase() || null);
  useWeb3WalletStore().set_item('paying', false);
  useUserStore().set_item('userInfo', null);
  if (previous && previous.toLowerCase() !== address?.toLowerCase()) window.location.reload();
}

const runtime = createWallet({
  getNetwork: () => ({ chainKey: 'games', chain: normalizeWalletChain(getRpsWalletChain()), contracts: {}, tokens: {} }),
  resolveProvider: () => selectedProvider,
  shouldUseSdk: () => false,
  shouldAutoSwitchChain: () => false,
  accountMonitor: { getCurrentAddress: () => useWeb3WalletStore().walletAddress, onAccountChanged: handleAccountChanged },
  hooks: {
    onAccountChanged: handleAccountChanged,
    onChainChanged(chainId) {
      if (Number(chainId) !== getRpsChainId()) window.location.reload();
    },
  },
});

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
  const provider = choice?.provider || resolveInjectedEthereum();
  if (!provider?.request) throw new Error('未检测到钱包，请安装或在钱包浏览器中打开');
  if (choice) localStorage.setItem('game_wallet', choice.info.rdns);
  selectedProvider = provider;
  return provider;
}

async function requestAccounts(): Promise<string> {
  if (connecting) return connecting;
  connecting = (async () => {
    await chooseProvider();
    await runtime.switchToAppChain();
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
  const provider = choices.find(item => item.info.rdns === remembered)?.provider
    || (choices.length === 1 ? choices[0]!.provider : choices.length ? null : resolveInjectedEthereum());
  if (!provider?.request) return null;
  const accounts = await provider.request({ method: 'eth_accounts' }) as string[];
  if (!accounts[0]) return null;
  selectedProvider = provider;
  await runtime.ensureReady();
  useWeb3WalletStore().set_item('walletAddress', accounts[0].toLowerCase());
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
