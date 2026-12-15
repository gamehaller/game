import { ethers } from 'ethers';
import { ACTIVE_ROUND_LIMIT_KEY } from '@/web3/roundLimits';
import { RPS_GAME_ABI } from './abi';

/**
 * 【补充说明】将钱包/合约错误映射为 i18n 中文 key。
 *
 * 用途：开局 / 开牌 / 结算 toast；稳定语义，不直接甩 ethers 原文。
 * 使用场景：`event/rps` catch。
 */

const RPS_ERROR_KEYS: Record<string, string> = {
  // V2 新增：庄家要押同样的金额，资金不足就开不了局。
  InsufficientLiquidity: '庄家资金不足，请降低押注金额',
  StakeAboveMaximum: '超过单局押注上限',
  StakeBelowMinimum: '押注低于最低限额',
  TooManyActiveRounds: ACTIVE_ROUND_LIMIT_KEY,
  MinStakeNotSet: '此代币尚未开放',
  InvalidMinStake: '最低押注配置无效',
  InvalidMaxStake: '单局押注上限配置无效',
  InvalidMaxPlayerActiveRounds: '进行中对局上限配置无效',
  CommitmentAlreadyUsed: '出拳承诺重复，请重试',
  InvalidCommitment: '出拳承诺无效，请重试',
  TokenNotAllowed: '此代币不开放',
  // 预检之后名单才被改动、或 canPlay 读失败时，靠这里把 0x8ff1720c 讲成人话。
  PlayerNotAllowed: '此账号暂时不能玩这款游戏',
  GamePaused: '游戏暂停中，暂不接受新局',
  RevealDeadlinePassed: '已超过开牌期限',
  CommitmentMismatch: '出拳或 seed 与承诺不符',
  RoundNotReady: '这局已经结算',
  RoundNotExpired: '这局尚未逾时',
  InvalidDeadline: '期限参数无效，请重试',
  InvalidAmount: '押注数量必须大于0',
  UnsupportedToken: '此代币转账会扣费，不支持',
  NothingToWithdraw: '没有可领取的款项',
  NotInitialized: '游戏合约尚未初始化',
  InvalidValue: '送出的原生币数量与押注不符',
  NativeTransferFailed: '原生币转账失败',
  AlreadyRevealed: '你已经开过牌',
  InvalidChoice: '请先选择出拳',
  RoundNotFound: '对局不存在',
  // V2 一定 revert：前端不该提供加入 / 取消。
  RoundNotOpen: 'V2 的对手永远是庄家，没有加入或取消对局',
  NotCreator: '只有开局者能操作',
  SafeERC20FailedOperation: '代币转账失败，请确认余额与授权',
};

const gameInterface = new ethers.utils.Interface(RPS_GAME_ABI);

/**
 * 【补充说明】解析任意 thrown 值为用户可见 i18n key（或短句）。
 */
export function resolveRpsErrorKey(error: unknown): string {
  const err = error as {
    code?: string | number;
    message?: string;
    reason?: string;
    data?: string;
    error?: { data?: string; code?: number };
    info?: { error?: { data?: string; code?: number } };
  };

  if (err?.code === 4001 || err?.code === 'ACTION_REJECTED' || err?.info?.error?.code === 4001) {
    return '已在钱包取消';
  }

  let name: string | undefined;
  const data = [err?.data, err?.error?.data, err?.info?.error?.data].find(value => typeof value === 'string' && value.startsWith('0x') && value.length > 2);
  if (data) {
    try {
      name = gameInterface.parseError(data)?.name;
    } catch {
      // ignore
    }
  }

  const reason = err?.reason || err?.message;
  if (!name && typeof reason === 'string') name = Object.keys(RPS_ERROR_KEYS).find(key => reason.includes(key));

  if (name) {
    const mapped = RPS_ERROR_KEYS[name];
    if (mapped) return mapped;
    return name;
  }

  const message = err?.message || String(error ?? '');
  if (message.includes('无法写入浏览器存储')) return '无法写入浏览器存储';
  if (message.includes('备份属于其他')) return '备份属于其他账号链或Router';
  if (message.includes('Router')) return 'Router地址格式错误';
  if (message.includes('还要留一点付 gas')) return '押注后需预留Gas费';
  if (message.includes('余额不足') || message.includes('不足')) return '余额不足';
  if (message.includes('交易回执缺失')) return '交易回执缺失';
  if (message.includes('找不到 RoundCreated')) return '交易成功但找不到对局事件';
  if (message.includes('commitment 计算与合约不一致')) return '承诺计算与合约不一致请检查Router';
  if (message.includes('需要签章')) return '需要签章才能建立游戏钱包';
  if (message.includes('游戏手续费不足')) return '游戏手续费不足';
  if (message.includes('庄家资金不足')) return '庄家资金不足，请降低押注金额';

  return message.slice(0, 160) || '操作失败请重试';
}
