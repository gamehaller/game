import { ethers } from 'ethers';
import { NIUNIU_GAME_ABI } from './abi';

/**
 * 【补充说明】将钱包 / 合约错误映射为 i18n 中文 key。
 *
 * 用途：开局 / 5 连发 / 结算 / 领取的 toast；稳定语义，不直接甩 ethers 原文。
 * 使用场景：`composables/useNiuniuGame` 的 catch。
 */

const ERROR_KEYS: Record<string, string> = {
  // v1.1.0 黑白名单：只有 createRound 会回；结算与领取都不检查。
  PlayerNotAllowed: '此账号暂时不能玩这款游戏',
  // 上一局还在发牌（同一个区块）才会出现；已出牌的局会被这一笔顺手结算。
  RoundInProgress: '上一局还在发牌，请等下一个区块',
  InsufficientLiquidity: '庄家资金不足，请降低押注金额',
  StakeBelowMinimum: '押注低于最低限额',
  StakeAboveMaximum: '超过单局押注上限',
  TokenNotAllowed: '此代币不开放',
  MinStakeNotSet: '此代币尚未开放',
  InvalidAmount: '押注数量必须大于0',
  // 保证金是基本押注的 5 倍；只送 1 倍一定回这个错误。
  InvalidValue: '送出的原生币数量与保证金不符',
  UnsupportedToken: '此代币转账会扣费，不支持',
  GamePaused: '游戏暂停中，暂不接受新局',
  RoundNotFound: '对局不存在',
  NothingToSettle: '现在还不能结算',
  NothingToWithdraw: '没有可领取的款项',
  NativeTransferFailed: '原生币转账失败',
  SafeERC20FailedOperation: '代币转账失败，请确认余额与授权',
  ERC20InsufficientAllowance: '代币授权不足，请重新授权5倍保证金',
  ERC20InsufficientBalance: '代币余额不足',
  NotInitialized: '游戏合约尚未初始化',
};

const gameInterface = new ethers.utils.Interface(NIUNIU_GAME_ABI);

/** 【补充说明】解析任意 thrown 值为用户可见 i18n key（或短句）。 */
export function resolveNiuniuErrorKey(error: unknown): string {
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
