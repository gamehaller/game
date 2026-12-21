/**
 * 【补充说明】斗牛 V2（`NiuniuV2Impl`）人可读 ABI。
 *
 * 用途：ethers Contract 读写、解 revert。
 * 使用场景：`contract.ts`、`errors.ts`、游戏钱包待办。
 * 使用说明：所有调用都打 **Router 代理地址**，不是 impl。
 *   `createRound` 的 `amount` 是**基本押注**，合约向玩家收 `5 × amount` 的保证金
 *   （原生币 `msg.value` 必须恰好等于 5 倍；ERC20 要先 approve 5 倍）。
 *   玩家不做任何决定：开局那笔交易的区块 hash 一次决定两手共 10 张牌，
 *   下一个区块就出牌，再由任何人送 `settle` 派彩。
 */

const HAND = 'tuple(bool bull,uint8 points,uint8 multiplier,uint8 highCard,uint8 bullMask)';

import { HOUSE_RAKE_ABI } from '@/web3/houseRake';

export const NIUNIU_GAME_ABI = [
  'function createRound(address token,uint256 amount) payable returns (uint256)',
  'function settle(uint256 id)',
  'function settleRounds(uint256[] ids) returns (uint256 settled)',
  'function withdraw(address token)',
  // 画面一律以 getTable 为准：它在开局的下一个区块就把牌、牛、结果、派彩算好了。
  `function getTable(uint256 id) view returns (tuple(uint8 phase,uint8 outcome,uint256 payout,uint8[] playerCards,uint8[] bankerCards,${HAND} player,${HAND} banker))`,
  'function getRound(uint256 id) view returns (tuple(address player,address token,uint256 amount,uint256 deposit,uint256 payout,uint8 status,uint8 outcome,uint64 pendingBlock,bool dealt,uint8[5] playerCards,uint8[5] bankerCards))',
  // 每位玩家同时只有一局；重新整理页面后用它找回进行中的局。
  'function activeRoundOf(address player) view returns (uint256)',
  'function roundCount() view returns (uint256)',
  'function getSettleableRounds(uint256 fromId,uint256 limit) view returns (uint256[])',
  'function settleCursor() view returns (uint256)',
  // 验证用的纯函数：与 settle 相同的发牌与牌型判定。
  'function dealHands(bytes32 blockHash,uint256 id) pure returns (uint8[5] playerCards,uint8[5] bankerCards)',
  `function evaluateHand(uint8[5] cards) pure returns (${HAND})`,
  'function availableLiquidity(address token) view returns (uint256)',
  // minStake / maxStake 都是「基本押注」；maxStake 已经考虑庄家资金（availableLiquidity / 5）与 owner 上限。
  'function maxStake(address token) view returns (uint256)',
  'function maxStakeCap(address token) view returns (uint256)',
  'function minStake(address token) view returns (uint256)',
  'function isTokenAllowed(address token) view returns (bool)',
  'function isPaused() view returns (bool)',
  // v1.1.0 黑白名单：只挡 createRound，不要拿它挡结算或领取。
  'function canPlay(address player) view returns (bool)',
  'function pendingWithdrawal(address token,address account) view returns (uint256)',
  'function version() view returns (bytes32,uint16,uint16,uint16)',
  'function MAX_MULTIPLIER() view returns (uint8)',
  'function CARD_DOMAIN() view returns (bytes32)',
  'event RoundCreated(uint256 indexed id,address indexed player,address indexed token,uint256 amount,uint256 deposit)',
  'event RoundSettled(uint256 indexed id,address indexed player,uint8 outcome,uint256 payout)',
  'event Payout(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event PayoutDeferred(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event Withdrawn(address indexed player,address indexed token,uint256 amount)',
  'event AccessModeUpdated(bool denylistOn,bool allowlistOn)',
  'event AccessListUpdated(uint8 indexed list,address indexed player,bool listed)',
  // v1.1.0 黑白名单；createRound 的第一个检查。没有这一行 `parseError` 解不出 0x8ff1720c。
  'error PlayerNotAllowed(address player)',
  'error RoundInProgress(uint256 id)',
  'error InsufficientLiquidity(uint256 available,uint256 required)',
  'error StakeBelowMinimum(uint256 minStake)',
  'error StakeAboveMaximum(uint256 maxStake)',
  'error TokenNotAllowed(address token)',
  'error MinStakeNotSet(address token)',
  'error InvalidAmount()',
  'error InvalidValue()',
  'error UnsupportedToken()',
  'error GamePaused()',
  'error RoundNotFound()',
  'error NothingToSettle()',
  'error NothingToWithdraw()',
  'error NativeTransferFailed()',
  'error SafeERC20FailedOperation(address token)',
  'error Reentrancy()',
  'error NotInitialized()',
  // 代币自己的错误（一般是 OpenZeppelin ERC20），不在 impl 的 ABI 里；加进来才解得出授权 / 余额不足。
  'error ERC20InsufficientAllowance(address spender,uint256 allowance,uint256 needed)',
  'error ERC20InsufficientBalance(address sender,uint256 balance,uint256 needed)',
  // owner 相关；玩家流程不会触发，保留以便解出名字。
  'error NotOwner()',
  'error AlreadyInitialized()',
  'error GameAlreadyPaused()',
  'error GameNotPaused()',
  'error InvalidMinStake()',
  'error InvalidMaxStake()',
  'error InvalidRecipient()',
  'error InvalidAccessList()',
  // 庄家抽水（SPEC D21）：费率、开局锁定的费率、每局抽水与事件。
  ...HOUSE_RAKE_ABI,
] as const;
