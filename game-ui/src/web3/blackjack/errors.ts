import { ethers } from 'ethers';
import { BLACKJACK_GAME_ABI } from './abi';

/**
 * 【补充说明】将钱包 / 合约错误映射为 i18n 中文 key。
 *
 * 用途：开局 / 要牌 / 停牌 / 结算 / 领取的 toast；稳定语义，不直接甩 ethers 原文。
 * 使用场景：`composables/useBlackjackGame` 的 catch。
 */

const ERROR_KEYS: Record<string, string> = {
  // v1.1.0 黑白名单：只有 createRound 会回；要牌 / 停牌 / 结算 / 领取都不检查。
  PlayerNotAllowed: '此账号暂时不能玩这款游戏',
  RoundInProgress: '上一局还在进行，请先把它打完',
  InsufficientLiquidity: '庄家资金不足，请降低押注金额',
  StakeBelowMinimum: '押注低于最低限额',
  StakeAboveMaximum: '超过单局押注上限',
  TokenNotAllowed: '此代币不开放',
  MinStakeNotSet: '此代币尚未开放',
  InvalidAmount: '押注数量必须大于0',
  InvalidValue: '送出的原生币数量与押注不符',
  UnsupportedToken: '此代币转账会扣费，不支持',
  GamePaused: '游戏暂停中，暂不接受新局',
  RoundNotFound: '对局不存在',
  RoundNotActive: '这局已经结算',
  NotPlayerOrDelegate: '这局不是由这把游戏钱包代打，请用主钱包操作',
  // 每一张牌由上一个动作的区块 hash 决定，所以同一个区块不能连送两个动作。
  CardsNotDealt: '发牌中，请等下一个区块',
  ActionDeadlinePassed: '已超过决定期限，本局判输',
  CardsExpired: '牌的区块已过期，本局判输',
  HandOver: '这手牌已经结束，等待结算',
  StaleAction: '牌面已更新，请重新决定',
  NothingToSettle: '现在还不能结算',
  NothingToWithdraw: '没有可领取的款项',
  NativeTransferFailed: '原生币转账失败',
  SafeERC20FailedOperation: '代币转账失败，请确认余额与授权',
  NotInitialized: '游戏合约尚未初始化',
};

const gameInterface = new ethers.utils.Interface(BLACKJACK_GAME_ABI);

/** 【补充说明】解析任意 thrown 值为用户可见 i18n key（或短句）。 */
export function resolveBlackjackErrorKey(error: unknown): string {
  const err = error as { code?: string | number; message?: string; reason?: string; data?: string; error?: { data?: string; code?: number }; info?: { error?: { data?: string; code?: number } } };
  if (err?.code === 4001 || err?.code === 'ACTION_REJECTED' || err?.error?.code === 4001 || err?.info?.error?.code === 4001) return '已在钱包取消';
  let name: string | undefined;
  const data = [err?.data, err?.error?.data, err?.info?.error?.data].find(value => typeof value === 'string' && value.startsWith('0x') && value.length > 2);
  if (data) {
    try { name = gameInterface.parseError(data)?.name; } catch { /* not a custom error */ }
  }
  const reason = err?.reason || err?.message;
  if (!name && typeof reason === 'string') name = Object.keys(ERROR_KEYS).find(key => reason.includes(key));
  if (name && ERROR_KEYS[name]) return ERROR_KEYS[name]!;
  const message = err?.message || String(error ?? '');
  if (message.includes('无法写入浏览器存储')) return '无法写入浏览器存储';
  if (message.includes('还要留一点付 gas')) return '押注后需预留Gas费';
  if (message.includes('余额不足') || message.includes('不足')) return '余额不足';
  if (message.includes('交易回执缺失')) return '交易回执缺失';
  if (message.includes('找不到对局事件')) return '交易成功但找不到对局事件';
  if (message.includes('需要签章')) return '需要签章才能建立游戏钱包';
  if (message.includes('游戏手续费不足')) return '游戏手续费不足';
  return message.slice(0, 160) || '操作失败请重试';
}
