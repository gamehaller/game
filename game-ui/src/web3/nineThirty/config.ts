import { ethers } from 'ethers';
import type { RpsStakeTokenConfig } from '@/type';
import { OWN_EXTRA_TOKENS, OWN_TESTNET } from '@/web3/ownChain';
import { getRuntimeExplorerUrl, getRuntimeStakeTokens, isHallBuild, isLockedBuild, loadGameRuntimeConfig, requireRuntimeRouter } from '@/web3/runtimeConfig';
import { getRpsRpcUrl } from '@/web3/rps/config';

export const NINE_THIRTY_NATIVE_ADDRESS = ethers.constants.AddressZero;
export const NINE_THIRTY_FALLBACK_TOKENS: RpsStakeTokenConfig[] = [
  { address: NINE_THIRTY_NATIVE_ADDRESS, label: OWN_TESTNET.symbol },
  ...OWN_EXTRA_TOKENS,
];

export async function ensureNineThirtyConfig(): Promise<void> {
  await loadGameRuntimeConfig();
}

export function getNineThirtyRouterAddress(): string {
  if (!isLockedBuild) {
    try {
      const custom = new URLSearchParams(window.location.search).get('router') || JSON.parse(localStorage.getItem('nh_v2_settings') || '{}').router;
      if (custom && ethers.utils.isAddress(custom)) return ethers.utils.getAddress(custom);
    } catch { /* use the deployment router */ }
  }
  return requireRuntimeRouter('ninehalf');
}

export function getNineThirtyRpcUrl(): string {
  return getRpsRpcUrl();
}

/** 九点半交易所在网络的区块浏览器地址。 */
export function getNineThirtyExplorerUrl(): string {
  return getRuntimeExplorerUrl(String(import.meta.env.VITE_RPS_EXPLORER_URL || OWN_TESTNET.explorer));
}

export function getNineThirtyStakeTokens(): RpsStakeTokenConfig[] {
  const configured = getRuntimeStakeTokens(NINE_THIRTY_FALLBACK_TOKENS);
  // 自家包只开放自家的代币；通用包以营运方 config.json 的 tokens 为准。
  const own = new Set(NINE_THIRTY_FALLBACK_TOKENS.map(token => token.label));
  return isHallBuild ? configured : configured.filter(token => own.has(token.label));
}

export function isNineThirtyNativeToken(address: string): boolean {
  return address.toLowerCase() === NINE_THIRTY_NATIVE_ADDRESS.toLowerCase();
}

