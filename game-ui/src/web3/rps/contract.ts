import { readRakeBps } from '@/web3/houseRake';
import { ethers } from 'ethers';
import { getGameReader } from '@/web3/reader';
import { findCreateBlock, revealSecondsLeft } from '@/web3/battleRound';
import type { RpsRoundResult, RpsRoundStatus, RpsTokenInfo } from '@/type';
import { RPS_ERC20_ABI, RPS_GAME_ABI } from './abi';
import {
  getRpsNativeSymbol,
  getRpsRouterAddress,
  getRpsRpcUrl,
  isRpsNativeToken,
} from './config';

/**
 * 【补充说明】剪刀石头布只读合约与代币工具。
 *
 * 用途：轮询对局、查余额/授权；写交易在 `event/rps`。
 * 使用场景：页面 `useRequest` 读路径、开局前预检。
 * 使用说明：读走独立 JsonRpcProvider，不依赖用户是否已签名。
 */

const tokenCache = new Map<string, RpsTokenInfo>();

/**
 * 【补充说明】创建 RPS 只读 Provider（env RPC）。
 */
export function createRpsReader(): ethers.providers.JsonRpcProvider {
  return getGameReader(getRpsRpcUrl());
}

/**
 * 【补充说明】只读 GameRouter 合约实例。
 */
export function getRpsGameReader(
  provider: ethers.providers.Provider = createRpsReader(),
): ethers.Contract {
  return new ethers.Contract(getRpsRouterAddress(), RPS_GAME_ABI, provider);
}

/**
 * 【补充说明】解析代币元数据；原生币用 env 符号、18 decimals。
 */
export async function resolveRpsToken(
  address: string,
  provider: ethers.providers.Provider = createRpsReader(),
): Promise<RpsTokenInfo> {
  if (isRpsNativeToken(address)) {
    return { address: ethers.constants.AddressZero, symbol: getRpsNativeSymbol(), decimals: 18 };
  }
  const key = address.toLowerCase();
  const cached = tokenCache.get(key);
  if (cached) return cached;
  const erc20 = new ethers.Contract(address, RPS_ERC20_ABI, provider);
  const [symbol, decimals] = await Promise.all([
    erc20.symbol().catch(() => 'TOKEN') as Promise<string>,
    erc20.decimals() as Promise<number>,
  ]);
  const info: RpsTokenInfo = { address, symbol, decimals: Number(decimals) };
  tokenCache.set(key, info);
  return info;
}

/**
 * 【补充说明】读取玩家代币/原生余额（wei BigNumber）。
 */
export async function getRpsTokenBalanceWei(
  token: RpsTokenInfo,
  account: string,
  provider: ethers.providers.Provider = createRpsReader(),
): Promise<ethers.BigNumber> {
  if (isRpsNativeToken(token.address)) {
    return provider.getBalance(account);
  }
  const erc20 = new ethers.Contract(token.address, RPS_ERC20_ABI, provider);
  return erc20.balanceOf(account);
}

/**
 * 【补充说明】读取 ERC20 allowance（原生恒为 Max）。
 */
export async function getRpsAllowanceWei(
  token: RpsTokenInfo,
  owner: string,
  provider: ethers.providers.Provider = createRpsReader(),
): Promise<ethers.BigNumber> {
  if (isRpsNativeToken(token.address)) return ethers.constants.MaxUint256;
  const erc20 = new ethers.Contract(token.address, RPS_ERC20_ABI, provider);
  return erc20.allowance(owner, getRpsRouterAddress());
}

/**
 * 【补充说明】读取并规范化 getRoundStatus。
 */
export async function fetchRpsRoundStatus(
  roundId: string,
  provider?: ethers.providers.Provider,
): Promise<RpsRoundStatus> {
  const raw = await getRpsGameReader(provider).getRoundStatus(roundId);
  return {
    id: raw.id.toString(),
    creator: String(raw.creator),
    token: String(raw.token),
    amount: raw.amount.toString(),
    deadline: Number(raw.deadline),
    revealDeadline: Number(raw.revealDeadline),
    maxPlayers: Number(raw.maxPlayers),
    playerCount: Number(raw.playerCount),
    revealCount: Number(raw.revealCount),
    status: Number(raw.status) as RpsRoundStatus['status'],
    winningChoice: Number(raw.winningChoice),
    players: (raw.players as string[]).map(String),
  };
}

/**
 * 【补充说明】读取某玩家 getRoundResult。
 */
export async function fetchRpsRoundResult(
  roundId: string,
  player: string,
  provider?: ethers.providers.Provider,
): Promise<RpsRoundResult> {
  const raw = await getRpsGameReader(provider).getRoundResult(roundId, player);
  return {
    outcome: Number(raw.outcome) as RpsRoundResult['outcome'],
    choice: Number(raw.choice),
    payout: raw.payout.toString(),
  };
}

/**
 * 【补充说明】读取 pendingWithdrawal。
 */
export async function fetchRpsPendingWithdrawal(
  tokenAddress: string,
  account: string,
  provider?: ethers.providers.Provider,
): Promise<ethers.BigNumber> {
  return getRpsGameReader(provider).pendingWithdrawal(tokenAddress, account);
}

/**
 * 【补充说明】从收据解析 RoundCreated 事件中的 round id。
 */
export function roundIdFromReceipt(
  receipt: ethers.providers.TransactionReceipt,
  game: ethers.Contract = getRpsGameReader(),
): string {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== game.address.toLowerCase()) continue;
    try {
      const parsed = game.interface.parseLog(log);
      if (parsed?.name === 'RoundCreated') return parsed.args.id.toString();
    } catch {
      // 非本合约日志
    }
  }
  throw new Error('交易成功但找不到 RoundCreated 事件。');
}

/**
 * 【补充说明】链上时间（block.timestamp）与本地秒取较大值，避免 anvil 时间漂移。
 */
export async function getRpsChainNowSec(
  provider: ethers.providers.Provider = createRpsReader(),
): Promise<number> {
  const wall = Math.floor(Date.now() / 1000);
  try {
    const block = await provider.getBlock('latest');
    return Math.max(wall, Number(block.timestamp));
  } catch {
    return wall;
  }
}

/**
 * 【补充说明】人类单位金额格式化为带符号文案。
 */
export function formatRpsAmount(wei: ethers.BigNumberish, token: RpsTokenInfo): string {
  const text = ethers.utils.formatUnits(wei, token.decimals);
  const trimmed = text.endsWith('.0') ? text.slice(0, -2) : text;
  return `${trimmed} ${token.symbol}`;
}

/**
 * 【补充说明】庄家出拳的 domain 分隔符：`keccak256("game.scissor-stone-paper.v2.house")`。
 * 使用说明：验证庄家出拳时要和合约算的一致。
 */
export const RPS_HOUSE_DOMAIN = ethers.utils.id('game.scissor-stone-paper.v2.house');

/** 庄家资金与押注范围；`maxStake` 是 min(庄家资金, owner 设的单局上限)。 */
export type RpsHouseLimit = {
  minStake: ethers.BigNumber;
  maxStake: ethers.BigNumber;
  available: ethers.BigNumber;
  /** 这个代币目前的庄家抽水费率（万分之一）；开局时锁进这局，赢了才扣净利。 */
  rakeBps: number;
};

/**
 * 【补充说明】读某个代币现在能开的押注范围（开局前、切换代币时）。
 * 使用说明：`maxStake` 为 0 或小于 `minStake` 时要停用这个代币（庄家资金不足）。
 */
export async function fetchRpsHouseLimit(
  tokenAddress: string,
  provider?: ethers.providers.Provider,
): Promise<RpsHouseLimit> {
  const game = getRpsGameReader(provider);
  const [minStake, maxStake, available, rakeBps] = await Promise.all([
    game.minStake(tokenAddress) as Promise<ethers.BigNumber>,
    game.maxStake(tokenAddress) as Promise<ethers.BigNumber>,
    game.availableLiquidity(tokenAddress) as Promise<ethers.BigNumber>,
    readRakeBps(game, tokenAddress),
  ]);
  return { minStake, maxStake, available, rakeBps };
}

/** 【补充说明】找出某局的开局区块号（vault 没记时查 `RoundCreated` 日志）。 */
export async function findRpsCreateBlock(
  roundId: string,
  provider: ethers.providers.Provider = createRpsReader(),
): Promise<number | null> {
  return findCreateBlock(getRpsGameReader(provider), roundId, provider);
}

/**
 * 【补充说明】依合约公式算出庄家该出的拳。
 * 使用说明：`1 + keccak256(abi.encode(HOUSE_DOMAIN, blockhash(createBlock), id)) % 3`。
 */
export function computeRpsHouseChoice(createBlockHash: string, roundId: string): number {
  const hash = ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
    ['bytes32', 'bytes32', 'uint256'],
    [RPS_HOUSE_DOMAIN, createBlockHash, roundId],
  ));
  return ethers.BigNumber.from(hash).mod(3).add(1).toNumber();
}

/** 庄家出拳的验证结果：`ok` 相符、`expired` 逾时结算时 hash 已过期、`mismatch` 不符。 */
export type RpsHouseVerdict = 'ok' | 'expired' | 'mismatch' | 'unknown';

/**
 * 【补充说明】验证庄家出拳没有被动手脚。
 * 使用场景：结算后在结果区显示 ✓。
 * 使用说明：庄家出拳只取决于开局区块的 hash 与局号；玩家的 commitment 在同一笔交易里就写入了，
 *   所以玩家看不到庄家出拳就得先承诺。
 */
export async function verifyRpsHouseChoice(
  roundId: string,
  createBlock: number | null | undefined,
  provider: ethers.providers.Provider = createRpsReader(),
): Promise<RpsHouseVerdict> {
  const block = createBlock ?? await findRpsCreateBlock(roundId, provider);
  if (block == null) return 'unknown';
  const [onChain, mined] = await Promise.all([
    fetchRpsRoundResult(roundId, getRpsRouterAddress(), provider),
    provider.getBlock(block).catch(() => null),
  ]);
  // 逾时结算且 hash 已过期时庄家没有出拳，这不是错误。
  if (onChain.choice === 0) return 'expired';
  if (!mined?.hash) return 'unknown';
  return computeRpsHouseChoice(mined.hash, roundId) === onChain.choice ? 'ok' : 'mismatch';
}

/** 开牌剩余时间（秒）；取 `revealDeadline` 与区块 hash 过期两者较早者。 */
export async function rpsRevealSecondsLeft(params: {
  revealDeadline: number;
  createBlock?: number | null;
  provider?: ethers.providers.Provider;
}): Promise<number> {
  const provider = params.provider || createRpsReader();
  return revealSecondsLeft({
    provider,
    revealDeadline: params.revealDeadline,
    createBlock: params.createBlock,
    chainNow: await getRpsChainNowSec(provider),
  });
}
