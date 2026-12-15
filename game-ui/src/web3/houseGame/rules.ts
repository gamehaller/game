import { ethers } from 'ethers';
import type { HouseGameKind, HouseRound, HouseSelection } from '@/type/houseGame';
import { paiGowHandScore } from './paiGowTiles';

export function houseSelections(game: HouseGameKind): HouseSelection[] {
  const item = (value: string, label: string | number, code: number, kind = 0, number = 0): HouseSelection => ({ value, label, code, pick: code, kind, number });
  // 牌九只有一种注：整局所有玩家押同一手闲牌，一起赢或一起输。赔率放在 multipliers[0]。
  if (game === 'paigow') return [item('player', '闲', 0)];
  if (game === 'coin') return [item('heads', '正面', 1), item('tails', '反面', 2)];
  if (game === 'lucky') return [
    ...Array.from({ length: 10 }, (_, n) => item(String(n), n, n + 1)),
    ...(['red', 'green', 'violet', 'big', 'small', 'odd', 'even'] as const).map((value, n) => item(value, ['红', '绿', '紫', '大', '小', '单', '双'][n]!, n + 11)),
  ];
  return [
    ...['big', 'small', 'odd', 'even', 'pair-any', 'triple-any', 'straight', 'different3'].map((value, n) => item(value, ['大', '小', '单', '双', '二连', '三连', '顺子', '三不同'][n]!, n + 1, n + 1)),
    ...Array.from({ length: 16 }, (_, n) => item(`sum-${n + 3}`, `和值${n + 3}`, n + 9, 9, n + 3)),
  ];
}

export function diceWins(kind: number, number: number, dice: number[]): boolean {
  const total = dice.reduce((sum, n) => sum + n, 0);
  const count = new Set(dice).size;
  switch (kind) {
    case 1: return count !== 1 && total >= 11;
    case 2: return count !== 1 && total <= 10;
    case 3: return count !== 1 && total % 2 === 1;
    case 4: return count !== 1 && total % 2 === 0;
    case 5: return count === 2;
    case 6: return count === 1;
    case 7: return count === 3 && Math.max(...dice) - Math.min(...dice) === 2;
    case 8: return count === 3;
    case 9: return total === number;
    default: return false;
  }
}

export function diceSlipWorstCase(lines: { kind: number; number: number; amount: ethers.BigNumber }[], multipliers: number[]) {
  const total = lines.reduce((sum, line) => sum.add(line.amount), ethers.constants.Zero);
  let maxPayout = ethers.constants.Zero;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) {
    const payout = lines.reduce((sum, line) => diceWins(line.kind, line.number, [a, b, c])
      ? sum.add(line.amount.mul(multipliers[line.kind === 9 ? line.number + 6 : line.kind] || 0).div(10000)) : sum, ethers.constants.Zero);
    if (payout.gt(maxPayout)) maxPayout = payout;
  }
  return { total, maxPayout, worst: total.gt(maxPayout) ? total : maxPayout };
}

export function resultDomain(game: HouseGameKind): string {
  return ethers.utils.id(`game.${game === 'coin' ? 'guess-coin' : game === 'lucky' ? 'lucky-number' : game === 'paigow' ? 'pai-gow' : 'sic-bo'}.result`);
}

/**
 * 【补充说明】重算牌九一局的四张牌（与合约 `_computeTiles` 相同）。
 *
 * 使用说明：`h = keccak256(RESULT_DOMAIN ‖ entropy)`（**只有两个 bytes32**，没有 seed）。
 *   i = 0..3 依序抽：`n = 32 − i`、`k = h % n`、`h = h / n`，取「还没发出的牌」里
 *   牌号由小到大的第 k 张。结果是 `[闲1, 闲2, 庄1, 庄2]`。
 */
export function computePaiGowTiles(domain: string, entropy: string): number[] {
  let hash = ethers.BigNumber.from(ethers.utils.solidityKeccak256(['bytes32', 'bytes32'], [domain, entropy]));
  const used = new Set<number>();
  const tiles: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const bound = ethers.BigNumber.from(32 - i);
    let k = hash.mod(bound).toNumber();
    hash = hash.div(bound);
    let id = 0;
    for (; ; id += 1) if (!used.has(id) && k-- === 0) break;
    used.add(id);
    tiles.push(id);
  }
  return tiles;
}

/**
 * 【补充说明】重算并验证一局的结果（V2）。
 *
 * 使用说明：V2 没有 seed，`seedHash` 与 `seed` 都是 0，**不可以**用 V1 的
 *   `keccak256(seed) == seedHash` 检查（那一定失败）。V2 要验的是：
 *   `entropy` 必须等于锁定区块的 hash（由呼叫方另外比对），且结果由
 *   `keccak256(abi.encodePacked(RESULT_DOMAIN, bytes32(0), entropy))` 重算得出。
 *   流局（`entropy == 0`）没有结果可验证，呼叫方要先挡掉。
 */
export function verifyHouseRound(game: HouseGameKind, round: HouseRound, domain: string): boolean {
  if (round.status !== 2 || domain.toLowerCase() !== resultDomain(game).toLowerCase()) return false;
  // 流局没有结果；entropy 为 0 时不该走到验证。
  if (round.entropy.toLowerCase() === ethers.constants.HashZero) return false;
  // 牌九没有 seed，抽牌只用 entropy；连牌力分数与「闲赢」一起核对。
  if (game === 'paigow') {
    const tiles = computePaiGowTiles(domain, round.entropy);
    if (tiles.some((id, index) => id !== round.tiles[index])) return false;
    const player = paiGowHandScore(tiles[0]!, tiles[1]!);
    const banker = paiGowHandScore(tiles[2]!, tiles[3]!);
    return player === round.playerScore && banker === round.bankerScore && (player > banker) === round.playerWins;
  }
  // V2 的局 seed 与 seedHash 恒为 0；不是 0 代表读到的是 V1 的局。
  if (round.seed.toLowerCase() !== ethers.constants.HashZero || round.seedHash.toLowerCase() !== ethers.constants.HashZero) return false;
  let hash = ethers.BigNumber.from(ethers.utils.solidityKeccak256(['bytes32', 'bytes32', 'bytes32'], [domain, round.seed, round.entropy]));
  if (game === 'coin') return hash.mod(2).toNumber() + 1 === round.result;
  if (game === 'lucky') {
    const n = hash.mod(10).toNumber();
    const color = n === 0 ? 3 : n === 5 ? 4 : n % 2 === 0 ? 1 : 2;
    return n === round.result && color === round.color;
  }
  const dice: number[] = [];
  for (let i = 0; i < 3; i++) { dice.push(hash.mod(6).toNumber() + 1); hash = hash.div(6); }
  return dice.every((n, i) => n === round.dice[i]);
}

/** Truncate caps so the UI never rounds an allowable stake upward. */
export function formatStake(amount: ethers.BigNumberish, decimals = 18, places = 4): string {
  const [whole, fraction = ''] = ethers.utils.formatUnits(amount, decimals).split('.');
  const tail = fraction.slice(0, places).replace(/0+$/, '');
  return `${whole}${tail ? `.${tail}` : ''}`;
}
