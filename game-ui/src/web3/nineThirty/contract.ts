import { readRakeBps } from '@/web3/houseRake';
import { ethers } from 'ethers';
import { getGameReader } from '@/web3/reader';
import type { NineThirtyHands, NineThirtyRoundResult, NineThirtyRoundStatus, NineThirtyToken, RpsOutcome } from '@/type';
import { RPS_NATIVE_ADDRESS } from '@/web3/rps/config';
import { getRuntimeNativeSymbol, loadGameRuntimeConfig } from '@/web3/runtimeConfig';
import { findCreateBlock, revealSecondsLeft } from '@/web3/battleRound';
import { getNineThirtyRouterAddress, getNineThirtyRpcUrl, isNineThirtyNativeToken } from './config';
import { NINE_THIRTY_ERC20_ABI, NINE_THIRTY_GAME_ABI } from './abi';

const tokenCache = new Map<string, NineThirtyToken>();

export async function createNineThirtyReader(): Promise<ethers.providers.JsonRpcProvider> {
  await loadGameRuntimeConfig();
  return getGameReader(getNineThirtyRpcUrl());
}

export async function getNineThirtyGameReader(provider?: ethers.providers.Provider): Promise<ethers.Contract> {
  await loadGameRuntimeConfig();
  return new ethers.Contract(getNineThirtyRouterAddress(), NINE_THIRTY_GAME_ABI, provider || await createNineThirtyReader());
}

export async function resolveNineThirtyToken(address: string, provider?: ethers.providers.Provider): Promise<NineThirtyToken> {
  if (isNineThirtyNativeToken(address)) return { address: RPS_NATIVE_ADDRESS, symbol: getRuntimeNativeSymbol(), decimals: 18 };
  const key = address.toLowerCase();
  const cached = tokenCache.get(key);
  if (cached) return cached;
  const readProvider = provider || await createNineThirtyReader();
  const token = new ethers.Contract(address, NINE_THIRTY_ERC20_ABI, readProvider);
  const [symbol, decimals] = await Promise.all([token.symbol().catch(() => 'TOKEN') as Promise<string>, token.decimals() as Promise<number>]);
  const result = { address, symbol, decimals: Number(decimals) };
  tokenCache.set(key, result);
  return result;
}

export async function getNineThirtyTokenBalanceWei(token: NineThirtyToken, account: string, provider?: ethers.providers.Provider): Promise<ethers.BigNumber> {
  const readProvider = provider || await createNineThirtyReader();
  if (isNineThirtyNativeToken(token.address)) return readProvider.getBalance(account);
  return new ethers.Contract(token.address, NINE_THIRTY_ERC20_ABI, readProvider).balanceOf(account);
}

export async function getNineThirtyAllowanceWei(token: NineThirtyToken, owner: string, provider?: ethers.providers.Provider): Promise<ethers.BigNumber> {
  if (isNineThirtyNativeToken(token.address)) return ethers.constants.MaxUint256;
  const readProvider = provider || await createNineThirtyReader();
  return new ethers.Contract(token.address, NINE_THIRTY_ERC20_ABI, readProvider).allowance(owner, getNineThirtyRouterAddress());
}

export async function fetchNineThirtyRoundStatus(id: string, provider?: ethers.providers.Provider): Promise<NineThirtyRoundStatus> {
  const game = await getNineThirtyGameReader(provider);
  const raw = await game.getRoundStatus(id);
  const players = Array.from(raw.players as ArrayLike<string>, String);
  return {
    id: raw.id.toString(), creator: String(raw.creator), token: String(raw.token), amount: raw.amount.toString(),
    deadline: Number(raw.deadline), revealDeadline: Number(raw.revealDeadline), maxPlayers: Number(raw.maxPlayers),
    playerCount: Number(raw.playerCount), revealCount: Number(raw.revealCount), status: Number(raw.status) as NineThirtyRoundStatus['status'],
    winningChoice: Number(raw.winningChoice), players,
  };
}

export async function fetchNineThirtyRoundResult(id: string, account: string, provider?: ethers.providers.Provider): Promise<NineThirtyRoundResult> {
  const raw = await (await getNineThirtyGameReader(provider)).getRoundResult(id, account);
  return { outcome: Number(raw.outcome) as RpsOutcome, choice: Number(raw.choice), payout: raw.payout.toString() };
}

export async function fetchNineThirtyHands(id: string, provider?: ethers.providers.Provider): Promise<NineThirtyHands> {
  const raw = await (await getNineThirtyGameReader(provider)).getRoundHands(id);
  return {
    creatorCards: Array.from(raw.creatorCards as ArrayLike<number>, Number),
    joinerCards: Array.from(raw.joinerCards as ArrayLike<number>, Number),
    creatorPoints: Number(raw.creatorPoints),
    joinerPoints: Number(raw.joinerPoints),
  };
}

export async function fetchNineThirtyPendingWithdrawal(token: string, account: string, provider?: ethers.providers.Provider): Promise<ethers.BigNumber> {
  return (await getNineThirtyGameReader(provider)).pendingWithdrawal(token, account);
}

export async function getNineThirtyChainNowSec(provider?: ethers.providers.Provider): Promise<number> {
  const readProvider = provider || await createNineThirtyReader();
  const wall = Math.floor(Date.now() / 1000);
  try { return Math.max(wall, Number((await readProvider.getBlock('latest')).timestamp)); } catch { return wall; }
}

export function formatNineThirtyTokenAmount(amount: ethers.BigNumberish, token: NineThirtyToken): string {
  const value = ethers.utils.formatUnits(amount, token.decimals);
  return `${value.endsWith('.0') ? value.slice(0, -2) : value} ${token.symbol}`;
}

export function nineThirtyRoundIdFromReceipt(receipt: ethers.providers.TransactionReceipt, game: ethers.Contract): string {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== game.address.toLowerCase()) continue;
    try {
      const parsed = game.interface.parseLog(log);
      if (parsed.name === 'RoundCreated') return parsed.args.id.toString();
    } catch { /* not a router log */ }
  }
  throw new Error('交易成功但找不到 RoundCreated 事件。');
}

export function isNineThirtyNative(address: string): boolean { return isNineThirtyNativeToken(address); }

/**
 * 【补充说明】庄家牌的 domain 分隔符：`keccak256("game.nine-and-half.v2.house")`。
 * 使用说明：验证发牌时要和合约算的一致。
 */
export const NINE_THIRTY_HOUSE_DOMAIN = ethers.utils.id('game.nine-and-half.v2.house');

/** 牌面：0～51，花色 = 牌号 / 13，点数序 = 牌号 % 13（A,2…9,10,J,Q,K）。 */
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
const SUITS = ['♠', '♥', '♦', '♣'] as const;

/** 一张牌的显示文字，例如 `♠A`。花色不影响输赢，只用来显示。 */
export function nineThirtyCardFace(card: number): string {
  return `${SUITS[Math.floor(card / 13)] ?? ''}${RANKS[card % 13] ?? ''}`;
}

/** 一张牌的半点点数：A～9 = 2～18，10 = 0，J/Q/K = 1。 */
export function nineThirtyCardPoints(card: number): number {
  const rank = card % 13;
  if (rank < 9) return 2 * (rank + 1);
  return rank === 9 ? 0 : 1;
}

/** 半点整数转显示点数：19 → `9.5`、6 → `3`。 */
export function formatNineThirtyPoints(halfPoints: number): string {
  return halfPoints % 2 ? `${(halfPoints - 1) / 2}.5` : `${halfPoints / 2}`;
}

/** 本机发牌结果（与合约 `dealHands` 相同）。 */
export type NineThirtyDeal = {
  creatorCards: number[];
  joinerCards: number[];
  creatorPoints: number;
  joinerPoints: number;
};

/**
 * 【补充说明】用两个 seed 在本机发牌，与合约 `_deal` 完全相同。
 * 使用场景：§8 结果验证；不必信任链上回传的牌。
 * 使用说明：只洗前 4 张的部分 Fisher-Yates，交替发牌（玩家、庄家、玩家、庄家）。
 */
export function dealNineThirtyHands(seedCreator: string, seedJoiner: string): NineThirtyDeal {
  const master = ethers.utils.solidityKeccak256(['bytes32', 'bytes32'], [seedCreator, seedJoiner]);
  const deck = Array.from({ length: 52 }, (_, index) => index);
  for (let i = 0; i < 4; i += 1) {
    const hash = ethers.utils.solidityKeccak256(['bytes32', 'uint256'], [master, i]);
    const j = i + ethers.BigNumber.from(hash).mod(52 - i).toNumber();
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  const creatorCards = [deck[0]!, deck[2]!];
  const joinerCards = [deck[1]!, deck[3]!];
  const points = (cards: number[]) => (nineThirtyCardPoints(cards[0]!) + nineThirtyCardPoints(cards[1]!)) % 20;
  return { creatorCards, joinerCards, creatorPoints: points(creatorCards), joinerPoints: points(joinerCards) };
}

/**
 * 【补充说明】由开局区块 hash 算出庄家的 seed。
 * 使用说明：`keccak256(abi.encode(HOUSE_DOMAIN, blockhash(createBlock), id))`。
 *   玩家送出 commitment 时这个 hash 还不存在，所以双方都无法预知结果。
 */
export function computeNineThirtyHouseSeed(createBlockHash: string, roundId: string): string {
  return ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
    ['bytes32', 'bytes32', 'uint256'],
    [NINE_THIRTY_HOUSE_DOMAIN, createBlockHash, roundId],
  ));
}

/** 九点半比点：点数大的赢，**同点算庄家赢**（包括双方都是 9.5）。 */
export function nineThirtyPlayerWins(creatorPoints: number, joinerPoints: number): boolean {
  return creatorPoints > joinerPoints;
}

/** 赢家点数是 19（9.5）且双方不同点时赔 2 倍，否则 1 倍。 */
export function nineThirtyTransferMultiplier(creatorPoints: number, joinerPoints: number): number {
  if (creatorPoints === joinerPoints) return 1;
  return Math.max(creatorPoints, joinerPoints) === 19 ? 2 : 1;
}

/** 验证结果：`ok` 相符、`notDealt` 逾时结算没有发牌、`mismatch` 不符。 */
export type NineThirtyVerdict = 'ok' | 'notDealt' | 'mismatch' | 'unknown';

/**
 * 【补充说明】在链下完整重算这一局的牌并与链上比对。
 * 使用场景：结算后在结果区显示 ✓。
 * 使用说明：`getBlock(createBlock).hash` 不受 256 / 8191 块限制，合约结算时读的是同一个值。
 */
export async function verifyNineThirtyRound(params: {
  roundId: string;
  seed: string;
  createBlock?: number | null;
  provider?: ethers.providers.Provider;
}): Promise<NineThirtyVerdict> {
  if (params.createBlock == null) return 'unknown';
  const provider = params.provider || await createNineThirtyReader();
  const block = await provider.getBlock(params.createBlock).catch(() => null);
  if (!block?.hash) return 'unknown';
  let onChain: NineThirtyHands;
  try {
    onChain = await fetchNineThirtyHands(params.roundId, provider);
  } catch (error) {
    // 逾时结算的局没有发牌，这不是错误。
    return isHandsNotDealt(error) ? 'notDealt' : 'unknown';
  }
  const houseSeed = computeNineThirtyHouseSeed(block.hash, params.roundId);
  const local = dealNineThirtyHands(params.seed, houseSeed);
  const same = local.creatorCards.every((card, index) => card === onChain.creatorCards[index])
    && local.joinerCards.every((card, index) => card === onChain.joinerCards[index])
    && local.creatorPoints === onChain.creatorPoints
    && local.joinerPoints === onChain.joinerPoints;
  return same ? 'ok' : 'mismatch';
}

/** 判断错误是不是 `HandsNotDealt`（还没开牌或逾时结算，没有牌）。 */
export function isHandsNotDealt(error: unknown): boolean {
  const err = error as { data?: unknown; error?: { data?: unknown }; message?: string; errorName?: string };
  if (err?.errorName === 'HandsNotDealt') return true;
  const data = [err?.data, err?.error?.data].find(value => typeof value === 'string' && value.startsWith('0x'));
  if (typeof data === 'string' && data.toLowerCase().startsWith('0xf68f8cb7')) return true;
  return /HandsNotDealt/.test(err?.message || '');
}

/** 庄家资金与押注范围；`maxStake` 已经是基本押注单位。 */
export type NineThirtyHouseLimit = {
  minStake: ethers.BigNumber;
  maxStake: ethers.BigNumber;
  available: ethers.BigNumber;
  /** `MAX_MULTIPLIER`：保证金 = 基本押注 × 这个倍数（固定 2）。 */
  multiplier: number;
  /** 这个代币目前的庄家抽水费率（万分之一）；开局时锁进这局，赢了才扣净利。 */
  rakeBps: number;
};

/**
 * 【补充说明】读某个代币现在能开的押注范围。
 * 使用说明：`maxStake` 为 0 或小于 `minStake` 时要停用这个代币（庄家资金不足）。
 *   显示时记得同时给出保证金 `maxStake × multiplier`，玩家实际付的是保证金。
 */
export async function fetchNineThirtyHouseLimit(
  tokenAddress: string,
  provider?: ethers.providers.Provider,
): Promise<NineThirtyHouseLimit> {
  const game = await getNineThirtyGameReader(provider);
  const [minStake, maxStake, available, multiplier, rakeBps] = await Promise.all([
    game.minStake(tokenAddress) as Promise<ethers.BigNumber>,
    game.maxStake(tokenAddress) as Promise<ethers.BigNumber>,
    game.availableLiquidity(tokenAddress) as Promise<ethers.BigNumber>,
    game.MAX_MULTIPLIER() as Promise<number>,
    readRakeBps(game, tokenAddress),
  ]);
  return { minStake, maxStake, available, multiplier: Number(multiplier), rakeBps };
}

/** 这局每一方的保证金（`amount × 2`）。 */
export async function fetchNineThirtyDeposit(
  roundId: string,
  provider?: ethers.providers.Provider,
): Promise<ethers.BigNumber> {
  return (await getNineThirtyGameReader(provider)).getRoundDeposit(roundId);
}

/** 【补充说明】找出某局的开局区块号（vault 没记时查 `RoundCreated` 日志）。 */
export async function findNineThirtyCreateBlock(
  roundId: string,
  provider?: ethers.providers.Provider,
): Promise<number | null> {
  const readProvider = provider || await createNineThirtyReader();
  return findCreateBlock(await getNineThirtyGameReader(readProvider), roundId, readProvider);
}

/** 开牌剩余时间（秒）；取 `revealDeadline` 与区块 hash 过期两者较早者。 */
export async function nineThirtyRevealSecondsLeft(params: {
  revealDeadline: number;
  createBlock?: number | null;
  provider?: ethers.providers.Provider;
}): Promise<number> {
  const provider = params.provider || await createNineThirtyReader();
  return revealSecondsLeft({
    provider,
    revealDeadline: params.revealDeadline,
    createBlock: params.createBlock,
    chainNow: await getNineThirtyChainNowSec(provider),
  });
}
