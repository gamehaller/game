/**
 * 【补充说明】牌九 V2 的 32 张骨牌与牌力分数（与合约 `PaiGowV2Impl` 完全一致）。
 *
 * 用途：把链上的牌号 0..31 画成骨牌、把 `playerScore` / `bankerScore` 写成牌型文字、
 *   以及在本机重算一局（§8 验证）。
 * 使用场景：`web3/houseGame/rules`、`views/paiGow`。
 * 使用说明：**对子编号** = `id >> 1`，**牌级** = `15 − (id >> 1)`（天 15 最大 … 杂五 1、
 *   丁三 / 二四 0）。流局与开奖前 `tiles` 全是 0，而 0 号牌是「天」，
 *   所以呼叫方一定要先判流局，不能把 `[0,0,0,0]` 画成四张天牌。
 */

/** 每张牌：名称、上半点子、下半点子。索引就是链上的牌号。 */
export const PAI_GOW_TILES: readonly (readonly [string, number, number])[] = [
  ['天', 6, 6], ['天', 6, 6], ['地', 1, 1], ['地', 1, 1], ['人', 4, 4], ['人', 4, 4],
  ['和', 1, 3], ['和', 1, 3], ['梅', 5, 5], ['梅', 5, 5], ['长三', 3, 3], ['长三', 3, 3],
  ['板凳', 2, 2], ['板凳', 2, 2], ['斧头', 5, 6], ['斧头', 5, 6], ['红头十', 4, 6], ['红头十', 4, 6],
  ['高脚七', 1, 6], ['高脚七', 1, 6], ['铜锤六', 1, 5], ['铜锤六', 1, 5],
  ['杂九', 3, 6], ['杂九', 4, 5], ['杂八', 2, 6], ['杂八', 3, 5], ['杂七', 2, 5], ['杂七', 3, 4],
  ['杂五', 1, 4], ['杂五', 2, 3], ['丁三', 1, 2], ['二四', 2, 4],
];

/** 对子的名字，索引是对子编号（`id >> 1`）。 */
const PAIR_NAMES = ['天', '地', '人', '和', '梅', '长三', '板凳', '斧头', '红头十', '高脚七', '铜锤六', '杂九', '杂八', '杂七', '杂五'] as const;

/** 牌号是否在 0..31 之内（流局、开奖前不要拿去画牌）。 */
export function isPaiGowTile(id: number): boolean {
  return Number.isInteger(id) && id >= 0 && id < PAI_GOW_TILES.length;
}

/** 这张牌的名字（「天」「杂九」…）。 */
export function paiGowTileName(id: number): string {
  return paiGowTileLabelKey(PAI_GOW_TILES[id]?.[0] ?? '');
}

/**
 * 【补充说明】骨牌展示用的 i18n key。
 * 使用场景：牌九牌桌牌名、PaiGowTile 无障碍名称。
 * 使用说明：「和」牌与和局文案「和」不是同一条，展示时改用「和牌」。
 */
export function paiGowTileLabelKey(name: string): string {
  return name === '和' ? '和牌' : name;
}

/**
 * 【补充说明】把链上牌号转成 `PaiGowTile` 组件要的形状。
 * 使用说明：`rank` 是牌级（天 15 … 杂五 1、丁三 / 二四 0），`pair` 是对子编号，
 *   两张 `pair` 相同就是对子。
 */
export function paiGowTileFace(id: number) {
  const tile = PAI_GOW_TILES[id];
  if (!tile) return undefined;
  const group = id >> 1;
  return { id: `t${id}`, name: paiGowTileLabelKey(tile[0]), top: tile[1], bottom: tile[2], rank: Math.max(0, 15 - group), pair: `p${group}` };
}

/**
 * 【补充说明】一手两张牌的牌力分数（与合约 `handScore` 相同）。
 *
 * 使用说明：
 *   对子 = `256 + 牌级`；丁三 + 二四 = 至尊宝 = `256 + 16 = 272`（最大）。
 *   非对子取两张点数和的个位；有丁三或二四时它当 3 或 6、取对这手较好的那个。
 *   点数 0 → 分数 0（输给一切；0 点对 0 点也算平手归庄）。
 *   否则 `分数 = 点数 × 16 + 较大那张的牌级`。
 */
export function paiGowHandScore(a: number, b: number): number {
  const first = PAI_GOW_TILES[a];
  const second = PAI_GOW_TILES[b];
  if (!first || !second) return 0;
  const groupA = a >> 1;
  const groupB = b >> 1;
  if (groupA === groupB) return 256 + (groupA === 15 ? 16 : 15 - groupA);
  const pips = (tile: readonly [string, number, number]) => tile[1] + tile[2];
  // 丁三（3 或 6 点）与二四（6 或 3 点）取对这手较好的那个。
  const best = (other: number) => Math.max((3 + other) % 10, (6 + other) % 10);
  const points = groupA === 15 ? best(pips(second)) : groupB === 15 ? best(pips(first)) : (pips(first) + pips(second)) % 10;
  return points === 0 ? 0 : points * 16 + 15 - Math.min(groupA, groupB);
}

/**
 * 【补充说明】把分数写成牌型文字（「至尊宝」「天对」「4 点」）。
 * 使用说明：直接用合约给的 `playerScore` / `bankerScore`，不要自己重算，
 *   这样画面与链上永远一致。
 */
export function paiGowHandLabel(score: number): string {
  const value = Number(score);
  if (value >= 256) return value === 272 ? '至尊宝' : `${PAIR_NAMES[15 - (value - 256)] ?? ''}对`;
  return `${value >> 4} 点`;
}
