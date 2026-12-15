/**
 * 【补充说明】九点半 V2 链上模块聚合出口。
 *
 * 用途：页面与 event 统一从 `@/web3/nineThirty` 引用，避免深路径散落。
 */
export { NINE_THIRTY_ERC20_ABI, NINE_THIRTY_GAME_ABI } from './abi';
export { checkedNineThirtyCommitment, NINE_THIRTY_CHOICE, nineThirtyCommitment, randomNineThirtySeed } from './commitment';
export {
  ensureNineThirtyConfig, getNineThirtyExplorerUrl, getNineThirtyRouterAddress, getNineThirtyRpcUrl,
  getNineThirtyStakeTokens, isNineThirtyNativeToken,
} from './config';
export {
  computeNineThirtyHouseSeed, createNineThirtyReader, dealNineThirtyHands, fetchNineThirtyDeposit,
  fetchNineThirtyHands, fetchNineThirtyHouseLimit, fetchNineThirtyPendingWithdrawal,
  fetchNineThirtyRoundResult, fetchNineThirtyRoundStatus, findNineThirtyCreateBlock,
  formatNineThirtyPoints, formatNineThirtyTokenAmount, getNineThirtyAllowanceWei, getNineThirtyChainNowSec,
  getNineThirtyGameReader, getNineThirtyTokenBalanceWei, isHandsNotDealt, isNineThirtyNative,
  nineThirtyCardFace, nineThirtyCardPoints, nineThirtyPlayerWins, nineThirtyRevealSecondsLeft,
  nineThirtyRoundIdFromReceipt, nineThirtyTransferMultiplier, NINE_THIRTY_HOUSE_DOMAIN,
  resolveNineThirtyToken, verifyNineThirtyRound,
} from './contract';
export type { NineThirtyDeal, NineThirtyHouseLimit, NineThirtyVerdict } from './contract';
export { resolveNineThirtyErrorKey } from './errors';
export {
  createNineThirtyRoundHandler, disposeNineThirtyShadowWallet, ensureNineThirtyShadowWallet,
  getNineThirtyShadowWallet, nineThirtyGasPerRound, nineThirtyRoundTaskKey, NINE_THIRTY_TASK_GAS_LIMIT,
} from './shadow';
export {
  adoptNineThirtyPending, attachNineThirtyPendingTx, dropNineThirtyPending, exportNineThirtyVaultPayload,
  getNineThirtyVaultRound, importNineThirtyVaultPayload, loadNineThirtyVault, markNineThirtyRoundBroken,
  markNineThirtyRoundFinished, nineThirtyVaultKey, pushNineThirtyPending,
  setNineThirtyRoundCreateBlock, setNineThirtyRoundTxHash,
} from './vault';
