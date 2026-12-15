/**
 * 【补充说明】剪刀石头布 event 聚合出口。
 *
 * 用途：页面只从 `@/event/rps` 调副作用，不直连 web3 写路径细节。
 * 使用说明：V2 没有「加入对局」与「取消对局」，不要再提供这两个动作。
 */
export { recoverRpsPendingEvent } from './recover';
export {
  connectRpsWalletEvent,
  createRpsRoundEvent,
  retryRpsShadowSignatureEvent,
  revealRpsRoundEvent,
  settleExpiredRpsRoundEvent,
  withdrawRpsPendingEvent,
} from './write';
