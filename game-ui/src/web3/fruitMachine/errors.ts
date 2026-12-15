import { ethers } from 'ethers';
import { FRUIT_GAME_ABI } from './abi';

/**
 * 【补充说明】将钱包 / 合约错误映射为 i18n 中文 key。
 *
 * 用途：充值 / 转盘 / 结算 / 提领的 toast；稳定语义，不直接甩 ethers 原文。
 * 使用场景：`composables/useFruitMachine` 的 catch。
 */

const ERROR_KEYS: Record<string, string> = {
  // v1.3.0 黑白名单：deposit / spin 查主钱包，spinFor 也查主钱包；结算与提领不检查。
  PlayerNotAllowed: '此账号暂时不能玩这款游戏',
  // 只押 BAR 时最差情况是押注的 200 倍，大额押 BAR 最容易被挡。
  InsufficientLiquidity: '庄家可赔付额度不足，请降低押注（特别是BAR）',
  SymbolStakeAboveMaximum: '单一图案超过上限',
  StakeBelowMinimum: '低于最低押注',
  StakeAboveMaximum: '超过单局上限',
  InsufficientBalance: '游戏余额不足，请先充值',
  NotPlayerOrDelegate: '游戏余额授权给了另一个游戏钱包，请重新授权',
  TokenNotAllowed: '此代币不开放',
  InvalidAmount: '请先押注',
  InvalidValue: '送出的原生币数量与押注合计不符',
  UnsupportedToken: '此代币转账会扣费，不支持',
  GamePaused: '游戏暂停中',
  SpinNotFound: '找不到这一转',
  NothingToSettle: '现在还不能结算',
  NothingToWithdraw: '游戏余额为0',
  NativeTransferFailed: '原生币转账失败',
  SafeERC20FailedOperation: '代币转账失败，请确认余额与授权',
  ERC20InsufficientAllowance: '代币授权不足，请重新授权',
  ERC20InsufficientBalance: '代币余额不足',
  OddsNotFound: '机率表版本不存在',
  NotInitialized: '游戏合约尚未初始化',
};

const gameInterface = new ethers.utils.Interface(FRUIT_GAME_ABI);

/** 【补充说明】解析任意 thrown 值为用户可见 i18n key（或短句）。 */
export function resolveFruitErrorKey(error: unknown): string {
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
  if (message.includes('找不到转盘事件')) return '交易成功但找不到转盘事件';
  if (message.includes('需要签章')) return '需要签章才能建立游戏钱包';
  if (message.includes('游戏手续费不足')) return '游戏手续费不足';
  if (message.includes('区块已重组')) return '区块已重组，请以链上结果为准';
  return message.slice(0, 160) || '操作失败请重试';
}
