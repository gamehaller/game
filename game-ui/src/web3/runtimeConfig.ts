import { ethers } from 'ethers';
import { OWN_MAINNET, OWN_TESTNET } from './ownChain';

export type RuntimeStakeToken = { address: string; label: string };
export type GameRuntimeConfig = {
  chainId?: number;
  chainName?: string;
  /** 原生币符号（钱包加链、余额文案）；缺省按已知链表，再缺省 ETH。 */
  nativeSymbol?: string;
  rpcUrl?: string;
  readRpc?: string;
  explorerUrl?: string;
  /** V2 router 地址表。V1 的 `routers` 是另一套合约，行为不同，不能混用。 */
  routersV2?: Record<string, string>;
  /** 押注代币；部署页与 webserver 给地址字串，也接受 `{address, label}`。 */
  tokens?: RuntimeStakeToken[];
};

/**
 * 【补充说明】发布包类型。
 * - `production`：自家主网包，链固定为 `OWN_MAINNET`。
 * - `hall`：给营运方一键部署的通用包，链与合约全由 config.json 决定，没有任何内建回退。
 * - 其他（development / pre）：自家测试包，缺省回退 `OWN_TESTNET`。
 */
export const isMainnetBuild = import.meta.env.MODE === 'production';
export const isHallBuild = import.meta.env.MODE === 'hall';
/** 正式包（主网或通用包）：不接受网址或本机设置覆盖 router，缺设定时显示未开放而不回退测试网。 */
export const isLockedBuild = isMainnetBuild || isHallBuild;
const MAINNET_CHAIN_ID = OWN_MAINNET.chainId;
const GAME_UNAVAILABLE = '游戏暂未开放，敬请等待';
const TOKEN_SYMBOL_TIMEOUT_MS = 4000;

/** 通用包缺 `chainName` / `nativeSymbol` 时的显示值；只影响文案与钱包加链，不影响合约。 */
const KNOWN_CHAINS: Record<number, { name: string; symbol: string }> = {
  1: { name: 'Ethereum', symbol: 'ETH' },
  10: { name: 'OP Mainnet', symbol: 'ETH' },
  56: { name: 'BNB Smart Chain', symbol: 'BNB' },
  97: { name: 'BNB Smart Chain Testnet', symbol: 'tBNB' },
  137: { name: 'Polygon', symbol: 'POL' },
  8453: { name: 'Base', symbol: 'ETH' },
  42161: { name: 'Arbitrum One', symbol: 'ETH' },
  43114: { name: 'Avalanche C-Chain', symbol: 'AVAX' },
  11155111: { name: 'Sepolia', symbol: 'ETH' },
  ...Object.fromEntries([OWN_TESTNET, OWN_MAINNET].filter(c => c.chainId > 0).map(c => [c.chainId, { name: c.name, symbol: c.symbol }])),
};

let runtimeConfig: GameRuntimeConfig | null = null;
let runtimeConfigPromise: Promise<GameRuntimeConfig> | null = null;

/**
 * 【补充说明】把 config.json 的 tokens 统一成 `{address, label}`。
 * 使用说明：地址字串的 label 先留空，由 `fillTokenLabels` 补上；无效地址直接丢弃。
 */
export function normalizeRuntimeTokens(value: unknown): RuntimeStakeToken[] {
  if (!Array.isArray(value)) return [];
  const tokens: RuntimeStakeToken[] = [];
  for (const item of value) {
    const address = typeof item === 'string' ? item : (item as { address?: unknown })?.address;
    if (typeof address !== 'string' || !ethers.utils.isAddress(address)) continue;
    const label = typeof item === 'object' && typeof (item as { label?: unknown }).label === 'string'
      ? (item as { label: string }).label.trim() : '';
    tokens.push({ address: ethers.utils.getAddress(address), label });
  }
  return tokens;
}

/** 每种发布包接受的链：主网包只认自家主网，自家测试包不认自家主网，通用包任何正整数。 */
export function isChainAcceptedForBuild(chainId: unknown): boolean {
  const id = Number(chainId);
  if (isMainnetBuild) return id === MAINNET_CHAIN_ID;
  if (isHallBuild) return Number.isSafeInteger(id) && id > 0;
  return id !== MAINNET_CHAIN_ID;
}

/** 原生币用链符号；ERC20 缺 label 时向链上读 `symbol()`，读不到用缩写地址。 */
async function fillTokenLabels(config: GameRuntimeConfig): Promise<void> {
  const tokens = config.tokens || [];
  const missing = tokens.filter(item => !item.label);
  if (!missing.length) return;
  const native = getRuntimeNativeSymbol(OWN_TESTNET.symbol);
  let provider: ethers.providers.StaticJsonRpcProvider | null = null;
  try {
    provider = new ethers.providers.StaticJsonRpcProvider({ url: getRuntimeReadRpcUrl(), skipFetchSetup: true }, getRuntimeChainId());
  } catch { /* 没有 RPC：只能用缩写地址 */ }
  const abi = ['function symbol() view returns (string)'];
  await Promise.all(missing.map(async (item) => {
    if (item.address === ethers.constants.AddressZero) {
      item.label = native;
      return;
    }
    let symbol = '';
    if (provider) {
      const contract = new ethers.Contract(item.address, abi, provider);
      const timeout = new Promise<string>(resolve => setTimeout(() => resolve(''), TOKEN_SYMBOL_TIMEOUT_MS));
      symbol = await Promise.race([contract.symbol().catch(() => '') as Promise<string>, timeout]);
    }
    item.label = typeof symbol === 'string' && symbol.trim() ? symbol.trim() : `${item.address.slice(0, 6)}…${item.address.slice(-4)}`;
  }));
}

/** 读取当前发布包目录中的 config.json。 */
export function loadGameRuntimeConfig(): Promise<GameRuntimeConfig> {
  if (runtimeConfig) return Promise.resolve(runtimeConfig);
  if (!runtimeConfigPromise) {
    runtimeConfigPromise = fetch('./config.json', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`config.json: ${response.status}`);
        const value = (await response.json()) as GameRuntimeConfig;
        if (!value || typeof value !== 'object' || !isChainAcceptedForBuild(value.chainId)) {
          throw new Error('Invalid game network configuration');
        }
        runtimeConfig = { ...value, tokens: normalizeRuntimeTokens(value.tokens) };
        await fillTokenLabels(runtimeConfig);
        return runtimeConfig;
      })
      .catch(() => {
        runtimeConfig = {};
        return runtimeConfig;
      });
  }
  return runtimeConfigPromise;
}

/**
 * 【补充说明】`config.json` 的 `routersV2` 键；每款游戏一个 router。
 * 使用说明：V2 没有内建地址，少了哪一款，`isRuntimeGameAvailable` 就会把它挡在大厅外。
 */
export type GameRouterKey = 'ssp' | 'ninehalf' | 'coin' | 'lucky' | 'dice'
  | 'blackjack' | 'paigow' | 'fruit' | 'niuniu';

export function getRuntimeChainId(fallback = OWN_TESTNET.chainId): number {
  if (isMainnetBuild) return MAINNET_CHAIN_ID;
  const value = Number(runtimeConfig?.chainId ?? (isHallBuild ? 0 : fallback));
  if (Number.isSafeInteger(value) && value > 0) return value;
  return isHallBuild ? 0 : fallback;
}

export function getRuntimeChainName(fallback: string): string {
  if (runtimeConfig?.chainName) return runtimeConfig.chainName;
  if (isMainnetBuild) return OWN_MAINNET.name;
  if (isHallBuild) {
    const id = getRuntimeChainId();
    return KNOWN_CHAINS[id]?.name || `Chain ${id}`;
  }
  return fallback;
}

/** 原生币符号：config.json → 自家主网 → 通用包按已知链（未知 ETH）→ 测试包回退值。 */
export function getRuntimeNativeSymbol(fallback = OWN_TESTNET.symbol): string {
  const configured = runtimeConfig?.nativeSymbol;
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  if (isMainnetBuild) return OWN_MAINNET.symbol;
  if (isHallBuild) return KNOWN_CHAINS[getRuntimeChainId()]?.symbol || 'ETH';
  return fallback;
}

function configuredRpcUrl(): string {
  const url = runtimeConfig?.rpcUrl;
  return typeof url === 'string' && /^https?:\/\/[^/\s]+\S*$/i.test(url) ? url : '';
}

export function getRuntimeWalletRpc(fallback = OWN_TESTNET.rpc): string {
  const url = configuredRpcUrl();
  if (isLockedBuild && !url) throw new Error(GAME_UNAVAILABLE);
  return url || fallback;
}

/**
 * 【补充说明】读取 V2 router 地址；V2 没有内建地址，一律来自 config.json 的 `routersV2`。
 */
export function getRuntimeRouter(key: GameRouterKey): string {
  const candidate = runtimeConfig?.routersV2?.[key];
  if (typeof candidate === 'string' && ethers.utils.isAddress(candidate)) {
    const address = ethers.utils.getAddress(candidate);
    if (address !== ethers.constants.AddressZero) return address;
  }
  return '';
}

/** 判断某个地址是不是 config.json 里的官方 router（决定 ERC20 要不要一次授权足额）。 */
export function isOfficialRuntimeRouter(address: string): boolean {
  if (!address || !ethers.utils.isAddress(address)) return false;
  const target = ethers.utils.getAddress(address);
  return (Object.values(runtimeConfig?.routersV2 || {}) as string[]).some(
    item => typeof item === 'string' && ethers.utils.isAddress(item) && ethers.utils.getAddress(item) === target,
  );
}

export function isRuntimeGameAvailable(key: GameRouterKey): boolean {
  return Boolean(configuredRpcUrl() && getRuntimeRouter(key));
}

export function requireRuntimeRouter(key: GameRouterKey): string {
  const address = getRuntimeRouter(key);
  if (!address || !configuredRpcUrl()) throw new Error(GAME_UNAVAILABLE);
  return address;
}

/**
 * 【补充说明】只读 RPC：config.json 的 `readRpc`（可为同站相对路径，如 webserver 的 `rpc`）→ `rpcUrl` → 测试包回退值。
 */
export function getRuntimeReadRpcUrl(fallback = OWN_TESTNET.rpc): string {
  const configured = runtimeConfig?.readRpc;
  const path = typeof configured === 'string' && configured.trim()
    ? configured : configuredRpcUrl() || getRuntimeWalletRpc(fallback);
  if (/^https?:\/\//i.test(path)) return path;
  if (typeof window === 'undefined') return path;
  return new URL(path.startsWith('/') ? path : `/${path}`, window.location.origin).toString();
}

export function getRuntimeExplorerUrl(fallback: string): string {
  const url = runtimeConfig?.explorerUrl;
  return (typeof url === 'string' && url ? url : isLockedBuild ? '' : fallback).replace(/\/$/, '');
}

export function getRuntimeStakeTokens(fallback: RuntimeStakeToken[]): RuntimeStakeToken[] {
  const tokens = runtimeConfig?.tokens;
  if (!Array.isArray(tokens) || !tokens.length) {
    // 通用包没列代币（webserver 未设 GAME_TOKENS 时是 null）就只开放原生币；主网包维持不开放。
    if (isHallBuild) return [{ address: ethers.constants.AddressZero, label: getRuntimeNativeSymbol() }];
    return isMainnetBuild ? [] : fallback;
  }
  return tokens.filter(item => ethers.utils.isAddress(item.address)
    && (!isMainnetBuild || item.label === OWN_MAINNET.symbol || ethers.utils.getAddress(item.address) !== ethers.constants.AddressZero));
}
