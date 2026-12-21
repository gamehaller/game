/**
 * 【补充说明】二十一点 V2（`BlackjackV2Impl`）人可读 ABI。
 *
 * 用途：ethers Contract 读写、解 revert。
 * 使用场景：`contract.ts`、`errors.ts`、游戏钱包待办。
 * 使用说明：所有调用都打 **Router 代理地址**，不是 impl。
 *   画面上的牌、点数、能不能操作一律以 `getTable(id)` 为准：它已经把「区块已出、
 *   还没写进 storage」的牌算好了，不必送交易才看得到牌，也不要自己发牌。
 *   每一张牌由「要这张牌的那笔交易」所在区块的 hash 决定，所以牌在**下一个区块**才出现。
 */
import { HOUSE_RAKE_ABI } from '@/web3/houseRake';

export const BLACKJACK_GAME_ABI = [
  // delegate 传游戏钱包地址，之后要牌 / 停牌由它代送，不跳钱包视窗；传 0 则每一步主钱包自己送。
  'function createRound(address token,uint256 amount,address delegate) payable returns (uint256)',
  // seen 必须是玩家做决定时画面上那一次 getTable 的 seen；牌面变了合约会 revert StaleAction。
  'function hit(uint256 id,bytes32 seen)',
  'function stand(uint256 id,bytes32 seen)',
  'function settle(uint256 id)',
  'function settleRounds(uint256[] ids) returns (uint256 settled)',
  'function withdraw(address token)',
  'function getTable(uint256 id) view returns (tuple(uint8 phase,uint8 outcome,uint8 playerPoints,bool playerSoft,uint8 dealerPoints,bytes32 seen,uint8[] playerCards,uint8[] dealerCards))',
  'function getRound(uint256 id) view returns (tuple(address player,address token,address delegate,uint256 amount,uint256 houseStake,uint256 payout,uint8 status,uint8 pending,uint8 outcome,uint64 pendingBlock,uint64 deadline,uint8[] playerCards,uint8[] dealerCards))',
  // 每位玩家同时只有一局；重新整理页面后用它找回进行中的局，不要只靠本机记录。
  'function activeRoundOf(address player) view returns (uint256)',
  'function roundCount() view returns (uint256)',
  'function getSettleableRounds(uint256 fromId,uint256 limit) view returns (uint256[])',
  'function settleCursor() view returns (uint256)',
  // 验证用的纯函数：给定区块 hash 与已发牌的 bit mask，算这局的下一张牌。
  'function drawCard(bytes32 blockHash,uint256 id,uint256 used) pure returns (uint8)',
  'function handValue(uint8[] cards) pure returns (uint8 total,bool soft)',
  'function availableLiquidity(address token) view returns (uint256)',
  // maxStake 已经考虑了庄家资金（availableLiquidity × 2 / 3）与 owner 上限。
  'function maxStake(address token) view returns (uint256)',
  'function maxStakeCap(address token) view returns (uint256)',
  'function minStake(address token) view returns (uint256)',
  'function isTokenAllowed(address token) view returns (bool)',
  'function isPaused() view returns (bool)',
  'function actionWindow() view returns (uint64)',
  // v1.1.0 黑白名单：规则合约已经算好，前端只看这个布尔值。只挡 createRound。
  'function canPlay(address player) view returns (bool)',
  'function pendingWithdrawal(address token,address account) view returns (uint256)',
  'function version() view returns (bytes32,uint16,uint16,uint16)',
  'function CARD_DOMAIN() view returns (bytes32)',
  'event RoundCreated(uint256 indexed id,address indexed player,address indexed token,uint256 amount,address delegate)',
  'event PlayerHit(uint256 indexed id,uint8 cards)',
  'event PlayerStood(uint256 indexed id,uint8 cards)',
  'event RoundSettled(uint256 indexed id,address indexed player,uint8 outcome,uint256 payout)',
  'event Payout(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event PayoutDeferred(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event Withdrawn(address indexed player,address indexed token,uint256 amount)',
  'event AccessModeUpdated(bool denylistOn,bool allowlistOn)',
  'event AccessListUpdated(uint8 indexed list,address indexed player,bool listed)',
  // v1.1.0 黑白名单；只有 createRound 会回。没有这一行 `parseError` 解不出 0x8ff1720c。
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
  'error RoundNotActive()',
  'error NotPlayerOrDelegate()',
  // 要牌 / 停牌流程会遇到的「还不能做 / 已经结束」，必须解得出名字才能当成等待。
  'error CardsNotDealt()',
  'error ActionDeadlinePassed()',
  'error CardsExpired()',
  'error HandOver()',
  'error StaleAction()',
  'error NothingToSettle()',
  'error NothingToWithdraw()',
  'error NativeTransferFailed()',
  'error SafeERC20FailedOperation(address token)',
  'error Reentrancy()',
  'error NotInitialized()',
  // owner 相关；玩家流程不会触发，保留以便解出名字。
  'error NotOwner()',
  'error AlreadyInitialized()',
  'error GameAlreadyPaused()',
  'error GameNotPaused()',
  'error InvalidActionWindow()',
  'error InvalidMinStake()',
  'error InvalidMaxStake()',
  'error InvalidRecipient()',
  'error InvalidAccessList()',
  // 庄家抽水（SPEC D21）：费率、开局锁定的费率、每局抽水与事件。
  ...HOUSE_RAKE_ABI,
] as const;
