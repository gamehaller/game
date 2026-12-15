/** 【补充说明】业务类型统一出口，页面与 store 通过 `@/type` 引用。 */
export type { ArcadeKind, ArcadeSymbol, ArcadeCell, ArcadeRule, ArcadeDefinition, ArcadeOutcome, ArcadeRecord, ArcadeBonusMode, ArcadeDoubleUp } from './arcade';
export type {
  Card,
  DailyStats,
  HandResult,
  NineThirtyCard,
  NineThirtyHand,
  Phase,
  SoundMode,
  SoundState,
  Step,
} from './game';
export type {
  RpsChoice,
  RpsOutcome,
  RpsPendingEntry,
  RpsRoundResult,
  RpsRoundStatus,
  RpsRoundStatusCode,
  RpsStakeTokenConfig,
  RpsTokenInfo,
  RpsVault,
  RpsVaultRound,
} from './rps';
export type {
  NineThirtyHands,
  NineThirtyPending,
  NineThirtyRoundResult,
  NineThirtyRoundStatus,
  NineThirtyToken,
  NineThirtyVault,
  NineThirtyVaultRound,
} from './nineThirty';
