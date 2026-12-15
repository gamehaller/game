/**
 * 【补充说明】剪刀石头布 V2 链上模块聚合出口。
 *
 * 用途：页面与 event 统一从 `@/web3/rps` 引用，避免深路径散落。
 */
export { RPS_ERC20_ABI, RPS_GAME_ABI } from './abi';
export { checkedRpsCommitment, commitmentOf, randomRpsSeed } from './commitment';
export {
  getRpsChainId,
  getRpsChainName,
  getRpsNativeSymbol,
  getRpsRouterAddress,
  getRpsRpcUrl,
  getRpsStakeTokens,
  isRpsNativeToken,
  RPS_NATIVE_ADDRESS,
  saveRpsLocalSettings,
} from './config';
export {
  computeRpsHouseChoice,
  createRpsReader,
  fetchRpsHouseLimit,
  fetchRpsPendingWithdrawal,
  fetchRpsRoundResult,
  fetchRpsRoundStatus,
  findRpsCreateBlock,
  formatRpsAmount,
  getRpsAllowanceWei,
  getRpsChainNowSec,
  getRpsGameReader,
  getRpsTokenBalanceWei,
  resolveRpsToken,
  roundIdFromReceipt,
  RPS_HOUSE_DOMAIN,
  rpsRevealSecondsLeft,
  verifyRpsHouseChoice,
} from './contract';
export type { RpsHouseLimit, RpsHouseVerdict } from './contract';
export { resolveRpsErrorKey } from './errors';
export {
  createRpsRoundHandler,
  disposeRpsShadowWallet,
  ensureRpsShadowWallet,
  getRpsShadowWallet,
  RPS_TASK_GAS_LIMIT,
  rpsGasPerRound,
  rpsRoundTaskKey,
} from './shadow';
export {
  adoptRpsPending,
  attachRpsPendingTx,
  dropRpsPending,
  exportRpsVaultPayload,
  getRpsVaultRound,
  importRpsVaultPayload,
  loadRpsVault,
  markRpsRoundBroken,
  markRpsRoundFinished,
  pushRpsPending,
  rpsVaultKey,
  saveRpsVault,
  setRpsRoundCreateBlock,
  setRpsRoundRevealTxHash,
} from './vault';
