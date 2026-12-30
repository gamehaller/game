import { ethers } from 'ethers';
import type { HouseGameKind, HouseRound, HouseBet } from '@/type/houseGame';
import { getGameReader } from '@/web3/reader';
import { getHouseRouter } from './config';
import { houseGameAbi } from './abi';

export function getHouseGame(kind: HouseGameKind): ethers.Contract {
  return new ethers.Contract(getHouseRouter(kind), houseGameAbi(kind), getGameReader());
}

/**
 * 【补充说明】按局号批量读局。
 * 使用场景：牌九记录抽屉要显示闲庄牌型，但 `getRecentResults(10)` 盖不住更早的注单。
 * 使用说明：单局读取失败时跳过该局，不让整张记录失败；返回值按读到的局排列。
 */
export async function fetchHouseRounds(kind: HouseGameKind, ids: string[]): Promise<HouseRound[]> {
  const game = getHouseGame(kind);
  const unique = [...new Set(ids.filter(Boolean))];
  const rows = await Promise.all(unique.map(async (id) => {
    try {
      return normalizeHouseRound(await game.getRound(id));
    } catch {
      return null;
    }
  }));
  return rows.filter((row): row is HouseRound => Boolean(row));
}

/**
 * 【补充说明】把链上的局整理成画面用的形状。
 * 使用说明：牌九的局**没有** seed / seedHash / revealDeadline，这里补成 0，
 *   让 `isForfeitRound`、`verifyHouseRound` 等共用判断不必分玩法。
 */
export function normalizeHouseRound(raw: ethers.utils.Result): HouseRound {
  return {
    id: raw.id.toString(), seedHash: raw.seedHash ?? ethers.constants.HashZero, seed: raw.seed ?? ethers.constants.HashZero,
    entropy: raw.entropy,
    betDeadline: Number(raw.betDeadline), revealTime: Number(raw.revealTime), revealDeadline: Number(raw.revealDeadline ?? 0),
    lockBlock: Number(raw.lockBlock), status: Number(raw.status), result: Number(raw.result ?? 0), color: Number(raw.color ?? 0),
    dice: raw.dice ? Array.from(raw.dice, Number) : [], betCount: raw.betCount.toString(),
    tiles: raw.tiles ? Array.from(raw.tiles, Number) : [],
    playerScore: Number(raw.playerScore ?? 0), bankerScore: Number(raw.bankerScore ?? 0),
    playerWins: Boolean(raw.playerWins),
  };
}

export function normalizeHouseBet(raw: ethers.utils.Result): HouseBet {
  return {
    id: raw.id.toString(), roundId: raw.roundId.toString(), player: raw.player, token: raw.token,
    amount: raw.amount.toString(), payout: raw.payout.toString(), pick: Number(raw.side ?? raw.pick ?? 0),
    kind: Number(raw.kind ?? 0), number: Number(raw.number ?? 0), claimed: Boolean(raw.claimed), outcome: Number(raw.outcome),
    claimable: Boolean(raw.claimable), claimAmount: raw.claimAmount.toString(),
  };
}

/** 固定区块分页读取全部历史，避免扫描期间新下注插到列表前端而漏读或重读。 */
export async function fetchAllHouseBets(game: ethers.Contract, owner: string, blockTag: number, assertCurrent = () => {}) {
  const total = ethers.BigNumber.from(await game.playerBetCount(owner, { blockTag }));
  assertCurrent();
  const bets: HouseBet[] = [];
  const seen = new Set<string>();
  let offset = ethers.constants.Zero;
  while (offset.lt(total)) {
    const raw = await game.getPlayerBets(owner, offset, 20, { blockTag });
    assertCurrent();
    const page = Array.from(raw as ethers.utils.Result[], normalizeHouseBet);
    if (!page.length || offset.add(page.length).gt(total)) throw new Error('注单查询不完整，请重试');
    for (const bet of page) {
      if (seen.has(bet.id) || bet.player.toLowerCase() !== owner.toLowerCase()) throw new Error('注单查询不完整，请重试');
      seen.add(bet.id);
      bets.push(bet);
    }
    offset = offset.add(page.length);
  }
  return { bets, total: total.toString() };
}

export function houseErrorMessage(kind: HouseGameKind, error: unknown): string {
  const err = error as { code?: number | string; message?: string; reason?: string; data?: unknown; error?: { data?: unknown; code?: number }; info?: { error?: { data?: unknown; code?: number } }; errorName?: string };
  if (err?.code === 4001 || err?.code === 'ACTION_REJECTED' || err?.error?.code === 4001 || err?.info?.error?.code === 4001) return '已在钱包取消';
  let name = err?.errorName;
  const iface = new ethers.utils.Interface(houseGameAbi(kind));
  for (const data of [err?.data, err?.error?.data, err?.info?.error?.data]) {
    if (typeof data === 'string' && data.startsWith('0x')) { try { name = iface.parseError(data).name; } catch { /* not a custom error */ } }
  }
  const messages: Record<string, string> = {
    BettingClosed: '本期已停止下注，请押下一期', RoundNotOpen: '本期已开奖或作废', RoundNotFound: '找不到这一期',
    GamePaused: '游戏暂停中，暂不接受下注', TokenNotAllowed: '此代币不开放下注', InvalidAmount: '下注金额必须大于0',
    // 预检之后名单才被改动、或 canPlay 读失败时，靠这里把 0x8ff1720c 讲成人话。
    PlayerNotAllowed: '此账号暂时不能玩这款游戏',
    BetBelowMin: '下注低于最低限额', BetAboveMax: '下注超过最高限额', InsufficientLiquidity: '庄家额度不足，请降低金额或减少高倍数注单',
    NothingToWithdraw: '没有可领取的款项', InvalidBet: '注单内容无效', InvalidPick: '请选择有效玩法', InvalidSide: '请选择正面或反面',
    NoBets: '请先选择下注项目', UnsupportedToken: '此代币转账会扣费，不支持', NativeTransferFailed: '原生币转账失败',
    // 牌九的纯函数收到非法牌号；玩家流程不该出现，解得出名字比显示 selector 好。
    InvalidTile: '牌号无效，请重新载入',
    NotInitialized: '游戏合约尚未初始化', InvalidValue: '送出的原生币数量与下注合计不符', SafeERC20FailedOperation: '代币转账失败，请检查余额和授权',
  };
  name ||= Object.keys(messages).find(key => `${err?.reason} ${err?.message}`.includes(key));
  if (name && messages[name]) return messages[name]!;
  const message = err?.reason || err?.message || '';
  // 游戏钱包与浏览器存储的失败原文也要落到 i18n key，英文界面才不会露出中文。
  if (message.includes('需要签章')) return '需要签章才能建立游戏钱包';
  if (message.includes('补游戏手续费失败')) return '补游戏手续费失败';
  if (message.includes('无法保存游戏钱包')) return '浏览器不支持 IndexedDB，无法保存游戏钱包';
  if (message.includes('无法打开游戏钱包数据库')) return '无法打开游戏钱包数据库';
  if (message.includes('游戏钱包数据库读写失败')) return '游戏钱包数据库读写失败';
  if (message.includes('转回主钱包的 gas')) return '余额不足以支付转回主钱包的 gas';
  return message.slice(0, 160) || '操作失败请重试';
}
