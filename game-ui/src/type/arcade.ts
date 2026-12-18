/** 【补充说明】街机试玩的规则与结算快照；金额仅为本地积分，不承载链上资产。 */
export type ArcadeKind = 'fruit' | 'animal';
export type ArcadeSymbol = { id: string; label: string; icon?: string; text?: string; multiplier: number; weight: number };
export type ArcadeCell = { symbol: string; small?: boolean; multiplier: number };
/** `formula` 是原样显示的链上算式（不翻译），只在玩法介绍的详细版出现。 */
export type ArcadeRule = { title: string; description: string; values?: Record<string, number | string>; formula?: string };
export type ArcadeDefinition = {
  kind: ArcadeKind; title: string; subtitle: string; size: number;
  symbols: ArcadeSymbol[]; cells: ArcadeCell[]; rules: ArcadeRule[];
};
export type ArcadeBonusMode = 'train' | 'luckyLight' | 'smallFour' | 'bigFour' | 'bigThree' | 'smallThree' | 'scatter' | 'sixLuck' | 'fourSeas' | 'eightTreasures' | 'nineLamps' | 'smallSlam' | 'fortune' | 'lightning' | 'grandSlam' | 'barShoot';
export type ArcadeOutcome = { target: number; winners: number[]; mode: 'normal' | ArcadeBonusMode; multiplier?: number };
export type ArcadeDoubleUp = { pick: 'big' | 'small'; roll: number; stake: number; payout: number };
export type ArcadeRecord = ArcadeOutcome & {
  id: string; at: number; bets: Record<string, number>; stake: number; payout: number; layoutVersion?: number; oddsVersion?: string;
  cells?: ArcadeCell[]; doubleUps?: ArcadeDoubleUp[]; collected?: boolean;
};
