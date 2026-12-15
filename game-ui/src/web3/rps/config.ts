import { ethers } from 'ethers';
import type { RpsStakeTokenConfig } from '@/type';
import { OWN_EXTRA_TOKENS, OWN_TESTNET } from '@/web3/ownChain';
import { getRuntimeChainId, getRuntimeChainName, getRuntimeNativeSymbol, getRuntimeReadRpcUrl, getRuntimeStakeTokens, getRuntimeWalletRpc, isLockedBuild, requireRuntimeRouter } from '@/web3/runtimeConfig';

/**
 * 【补充说明】读取剪刀石头布链与 Router 配置。
 *
 * 用途：wallet `getNetwork`、合约地址、押注代币列表。
 * 使用场景：`web3/wallet`、`contract.ts`、页面开局表单。
 * 使用说明：跟随当前发布包，测试环境支持本机设置和 Vite env 回退。
 */

/** 原生币零地址（合约里 address(0)）。 */
export const RPS_NATIVE_ADDRESS = ethers.constants.AddressZero;

/**
 * 【补充说明】读取 RPS 链 ID（十进制数字）。
 * 使用说明：切链与 vault key；缺省自家测试链。
 */
export function getRpsChainId(): number {
  const raw = Number(import.meta.env.VITE_RPS_CHAIN_ID || OWN_TESTNET.chainId);
  return getRuntimeChainId(Number.isFinite(raw) && raw > 0 ? raw : OWN_TESTNET.chainId);
}

/**
 * 【补充说明】读取 RPS 只读 RPC URL。
 * 使用说明：JsonRpcProvider 读合约；写仍走钱包。
 */
export function getRpsRpcUrl(): string {
  return getRuntimeReadRpcUrl(String(import.meta.env.VITE_RPS_RPC || OWN_TESTNET.rpc));
}

/**
 * 【补充说明】读取 RPS 网络展示名。
 */
export function getRpsChainName(): string {
  return getRuntimeChainName(String(import.meta.env.VITE_RPS_CHAIN_NAME || OWN_TESTNET.name));
}

const SETTINGS_KEY = 'ssp_v2_settings';

/**
 * 【补充说明】读取本机覆盖的 Router（设置弹窗 / `?router=`）。
 * 使用说明：无效地址忽略，回退 env。
 */
function readRouterOverride(): string {
  try {
    const qp = new URLSearchParams(window.location.search).get('router');
    if (qp && ethers.utils.isAddress(qp)) return ethers.utils.getAddress(qp);
  } catch {
    // ignore
  }
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { router?: string };
    if (parsed?.router && ethers.utils.isAddress(parsed.router)) {
      return ethers.utils.getAddress(parsed.router);
    }
  } catch {
    // ignore
  }
  return '';
}

/**
 * 【补充说明】读取 GameRouter 代理地址。
 * 使用说明：主网使用发布配置，测试环境可通过本机设置或 URL 覆盖。
 */
export function getRpsRouterAddress(): string {
  const override = !isLockedBuild && typeof window !== 'undefined' ? readRouterOverride() : '';
  if (override) return override;
  return requireRuntimeRouter('ssp');
}

/**
 * 【补充说明】持久化 RPS 本机设置（Router）。
 * 使用场景：`rpsSettings` 弹窗保存；保存后通常 reload 以刷新 vault key。
 * 使用说明：V2 的对手永远是庄家，开局那一笔庄家就入局，所以没有「等待庄家加入」的设定。
 */
export function saveRpsLocalSettings(params: { router: string }): void {
  if (params.router && !ethers.utils.isAddress(params.router)) {
    throw new Error('Router 地址格式错误');
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ router: params.router.trim() }));
}

/**
 * 【补充说明】读取原生币符号（address(0) 展示用）。
 */
export function getRpsNativeSymbol(): string {
  return getRuntimeNativeSymbol(String(import.meta.env.VITE_RPS_NATIVE_SYMBOL || OWN_TESTNET.symbol));
}

/**
 * 【补充说明】解析 `VITE_RPS_TOKENS` JSON 为押注选项。
 * 使用说明：解析失败时回退原生币单项。
 */
export function getRpsStakeTokens(): RpsStakeTokenConfig[] {
  return getRuntimeStakeTokens(parseRpsStakeTokens());
}

function parseRpsStakeTokens(): RpsStakeTokenConfig[] {
  const raw = import.meta.env.VITE_RPS_TOKENS;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as RpsStakeTokenConfig[];
      if (Array.isArray(parsed) && parsed.length) {
        return parsed.filter(item => item?.address && item?.label);
      }
    } catch {
      // 回退默认
    }
  }
  return [{ address: RPS_NATIVE_ADDRESS, label: getRpsNativeSymbol() }, ...OWN_EXTRA_TOKENS];
}

/**
 * 【补充说明】组装 web3-evm `normalizeWalletChain` 所需的 EIP-3085 链配置。
 * 使用场景：`createWallet({ getNetwork })`。
 */
export function getRpsWalletChain(): Record<string, unknown> {
  const chainId = getRpsChainId();
  return {
    chainId: `0x${chainId.toString(16)}`,
    chainName: getRpsChainName(),
    nativeCurrency: {
      name: getRpsNativeSymbol(),
      symbol: getRpsNativeSymbol(),
      decimals: 18,
    },
    rpcUrls: [getRuntimeWalletRpc(String(import.meta.env.VITE_RPS_RPC || OWN_TESTNET.rpc))],
  };
}

/**
 * 【补充说明】判断是否为零地址（原生押注）。
 */
export function isRpsNativeToken(address: string): boolean {
  return address.toLowerCase() === RPS_NATIVE_ADDRESS.toLowerCase();
}
