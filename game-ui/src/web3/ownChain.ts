/**
 * 【补充说明】开发包（`pnpm dev`，development 模式）缺 config.json 时的回退链：本机 anvil。
 *
 * 用途：正式部署一律用通用包（`pnpm build`），链、RPC、合约与代币全来自 config.json，不读这里。
 * 使用说明：主网包（production 模式）在这个版本没有内建链，不要用它发布。
 */

/** 没有内建主网。 */
export const OWN_MAINNET = { chainId: 0, name: '', symbol: 'ETH' };

/** 开发时的回退链：本机 anvil（`anvil` 预设 http://127.0.0.1:8545，chain id 31337）。 */
export const OWN_TESTNET = {
  chainId: 31337,
  name: 'Anvil',
  symbol: 'ETH',
  rpc: 'http://127.0.0.1:8545',
  explorer: '',
};

/** 原生币之外没有内建的押注代币；在 config.json 的 tokens 列出。 */
export const OWN_EXTRA_TOKENS: { address: string; label: string }[] = [];
