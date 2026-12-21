/**
 * 【补充说明】九点半 V2（`NineAndHalfV2Impl`）人可读 ABI。
 *
 * 用途：ethers Contract 读写、解 revert。
 * 使用场景：`contract.ts`、`errors.ts`、游戏钱包待办。
 * 使用说明：所有调用都打 **Router 代理地址**，不是 impl。
 *   V2 不提供 `joinRound` / `cancelRound`：对手永远是庄家（router 本身），这两个函数一定 revert。
 *   玩家实际付出的是保证金 `deposit = amount × MAX_MULTIPLIER(2)`，不是 `amount`。
 */
import { HOUSE_RAKE_ABI } from '@/web3/houseRake';

export const NINE_THIRTY_GAME_ABI = [
  'function createRound(address token,uint256 amount,uint64 deadline,bytes32 commitment) payable returns (uint256)',
  'function reveal(uint256 id,uint8 choice,bytes32 seed)',
  'function settleExpired(uint256 id)',
  'function settleRounds(uint256[] ids) returns (uint256 settled)',
  'function withdraw(address token)',
  'function computeCommitment(address player,uint8 choice,bytes32 seed) view returns (bytes32)',
  'function getRoundStatus(uint256 id) view returns (tuple(uint256 id,address creator,address token,uint256 amount,uint64 deadline,uint64 revealDeadline,uint8 maxPlayers,uint8 playerCount,uint8 revealCount,uint8 status,uint8 winningChoice,address[] players))',
  'function getRoundResult(uint256 id,address player) view returns (uint8 outcome,uint8 choice,uint256 payout)',
  'function getRoundCommitment(uint256 id,address player) view returns (bytes32)',
  'function getRoundDeposit(uint256 id) view returns (uint256)',
  'function getRoundHands(uint256 id) view returns (uint8[2] creatorCards,uint8[2] joinerCards,uint8 creatorPoints,uint8 joinerPoints)',
  'function dealHands(bytes32 seedCreator,bytes32 seedJoiner) pure returns (uint8[2] creatorCards,uint8[2] joinerCards,uint8 creatorPoints,uint8 joinerPoints)',
  'function getPlayerActiveRounds(address player) view returns (uint256[])',
  'function getPlayerActiveRoundsPage(address player,uint256 offset,uint256 limit) view returns (uint256[] ids,uint256 total)',
  'function getUnsettledRounds(uint256 offset,uint256 limit) view returns (uint256[] ids,uint256 total)',
  'function roundCount() view returns (uint256)',
  'function pendingWithdrawal(address token,address account) view returns (uint256)',
  'function isTokenAllowed(address token) view returns (bool)',
  'function isPaused() view returns (bool)',
  // v1.1.0 黑白名单：规则（黑名单优先 / 白名单开关）合约已经算好，前端只看这个布尔值。
  'function canPlay(address player) view returns (bool)',
  'function minStake(address token) view returns (uint256)',
  // V2 新增：庄家资金与单局上限。maxStake 已经是「基本押注」单位（= min(houseBalance / 2, owner 上限)）。
  'function maxStake(address token) view returns (uint256)',
  'function availableLiquidity(address token) view returns (uint256)',
  'function maxStakeCap(address token) view returns (uint256)',
  'function revealWindow() view returns (uint64)',
  'function maxJoinWindow() view returns (uint64)',
  'function maxPlayerActiveRounds() view returns (uint32)',
  'function MAX_MULTIPLIER() view returns (uint8)',
  'function CARDS_PER_HAND() view returns (uint8)',
  'function HOUSE_DOMAIN() view returns (bytes32)',
  'function version() view returns (bytes32,uint16,uint16,uint16)',
  'event RoundCreated(uint256 indexed id,address indexed creator,uint8 maxPlayerCnt,address indexed token,uint256 amount)',
  'event RoundBetPlaced(uint256 indexed id,address indexed placer,address indexed token,uint256 amount,bytes32 commitment)',
  'event RoundReady(uint256 indexed id)',
  'event RoundRevealed(uint256 indexed id,address indexed exposer,uint8 choice)',
  'event RoundSettled(uint256 indexed id,uint8 winningChoice,uint256 pot)',
  'event Payout(uint256 indexed id,address indexed to,address indexed token,uint256 amount)',
  'event PayoutDeferred(uint256 indexed id,address indexed to,address indexed token,uint256 amount)',
  'event Withdrawn(address indexed account,address indexed token,uint256 amount)',
  'event HouseFunded(address indexed from,address indexed token,uint256 amount)',
  'event HouseWithdrawn(address indexed to,address indexed token,uint256 amount)',
  // V2 新增的错误。
  'error InsufficientLiquidity(uint256 available,uint256 required)',
  'error StakeAboveMaximum(uint256 maxStake)',
  'error StakeBelowMinimum(uint256 minStake)',
  'error TooManyActiveRounds(uint256 max)',
  'error HandsNotDealt()',
  'error MinStakeNotSet(address token)',
  'error TokenNotAllowed(address)',
  // v1.1.0 黑白名单；只有 createRound 会回。没有这一行 `parseError` 解不出 0x8ff1720c。
  'error PlayerNotAllowed(address player)',
  'error AlreadyRevealed()',
  'error CommitmentAlreadyUsed()',
  'error CommitmentMismatch()',
  'error GamePaused()',
  'error InvalidAmount()',
  'error InvalidChoice()',
  'error InvalidCommitment()',
  'error InvalidDeadline()',
  'error InvalidValue()',
  'error NativeTransferFailed()',
  'error NotInitialized()',
  'error NothingToWithdraw()',
  'error Reentrancy()',
  'error RevealDeadlinePassed()',
  'error RoundNotExpired()',
  'error RoundNotFound()',
  'error RoundNotOpen()',
  'error RoundNotReady()',
  'error SafeERC20FailedOperation(address)',
  'error UnsupportedToken()',
  // owner 相关；玩家流程不会触发，保留以便解出名字。
  'error AlreadyInitialized()',
  'error GameAlreadyPaused()',
  'error GameNotPaused()',
  'error InvalidJoinWindow()',
  'error InvalidMaxPlayerActiveRounds()',
  'error InvalidMaxStake()',
  'error InvalidMinStake()',
  'error InvalidRecipient()',
  'error InvalidRevealWindow()',
  'error NotCreator()',
  'error NotOwner()',
  // 庄家抽水（SPEC D21）：费率、开局锁定的费率、每局抽水与事件。
  ...HOUSE_RAKE_ABI,
] as const;

export const NINE_THIRTY_ERC20_ABI = [
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
] as const;
