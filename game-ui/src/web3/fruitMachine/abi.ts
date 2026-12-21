/**
 * 【补充说明】经典水果机 V2（`FruitMachineV2Impl`）人可读 ABI。
 *
 * 用途：ethers Contract 读写、解 revert。
 * 使用场景：`contract.ts`、`errors.ts`、游戏钱包待办。
 * 使用说明：所有调用都打 **Router 代理地址**，不是 impl。
 *   押注是 8 个金额组成的数组 `uint128[8]`，顺序固定：
 *   苹果、橙子、芒果、铃铛、西瓜、双星、双 7、BAR（索引 0～7），`stake = Σ bets`。
 *   结果由下注交易所在区块的 hash 决定：receipt 一回来就能用 `computeResult` 算出来播动画，
 *   **不要自己实作权重表**（营运方可能已调整机率，`computeResult` 会用这一转的版本）。
 */
import { HOUSE_RAKE_ABI } from '@/web3/houseRake';

export const FRUIT_GAME_ABI = [
  // 主钱包付款的那一条路；派彩结算时直接转进主钱包。
  'function spin(address token,uint128[8] bets) payable returns (uint256)',
  // 游戏余额那一条路：由玩家授权的游戏钱包代送，派彩记回游戏余额，不跳钱包。
  'function spinFor(address player,address token,uint128[8] bets) returns (uint256)',
  'function deposit(address token,uint256 amount,address delegate) payable',
  'function setDelegate(address delegate)',
  // withdraw 只有玩家本人能送（余额记在玩家名下），不要交给游戏钱包。
  'function withdraw(address token)',
  'function settle(uint256 id)',
  // 前端一律用 settleSpins：下一转（任何人的）常会顺手结算它，settle 会 revert NothingToSettle。
  'function settleSpins(uint256[] ids) returns (uint256 settled)',
  'function previewSpin(uint256 id) view returns (tuple(uint8 phase,uint8 mode,uint8 target,uint32 lit,uint256 payout))',
  'function getSpin(uint256 id) view returns (tuple(address player,address token,uint256 stake,uint256 houseStake,uint256 payout,uint128[8] bets,uint8 status,uint8 mode,uint8 target,uint32 lit,bool forfeited,uint64 spinBlock,bool fromBalance,uint32 oddsId))',
  'function computeResult(bytes32 blockHash,uint256 id) view returns (uint8 mode,uint8 target,uint32 lit)',
  'function computeResultWith(bytes32 blockHash,uint256 id,uint256 oddsId) view returns (uint8 mode,uint8 target,uint32 lit)',
  // 机率表可由营运方调整；规则说明读 odds(currentOddsId())，不要写死 30% 与节目权重。
  'function currentOddsId() view returns (uint256)',
  'function odds(uint256 oddsId) view returns (uint16 luckBps,uint32[24] normal,uint16[15] modes,uint256[8] rtpPpm)',
  'function payoutOf(uint128[8] bets,uint8 mode,uint32 lit) pure returns (uint256)',
  // 这组押注最多可能赔多少（含本金）；只押 BAR 时是押注的 200 倍，送出前一定要比对庄家资金。
  'function worstCase(uint128[8] bets) pure returns (uint256)',
  'function board() pure returns (uint8[24] symbols,uint8[24] multipliers)',
  // 游戏余额（含推送失败暂存的派彩），用 withdraw 一次全部领回。
  'function pendingWithdrawal(address token,address account) view returns (uint256)',
  'function delegateOf(address player) view returns (address)',
  'function availableLiquidity(address token) view returns (uint256)',
  'function minStake(address token) view returns (uint256)',
  'function maxStakeCap(address token) view returns (uint256)',
  'function maxSymbolStake(address token) view returns (uint256)',
  'function isTokenAllowed(address token) view returns (bool)',
  'function isPaused() view returns (bool)',
  'function spinCount() view returns (uint256)',
  'function getSettleableSpins(uint256 fromId,uint256 limit) view returns (uint256[])',
  'function settleCursor() view returns (uint256)',
  // v1.3.0 黑白名单：一律传**主钱包**地址；`spinFor` 查的也是主钱包，不是送交易的游戏钱包。
  'function canPlay(address player) view returns (bool)',
  'function version() view returns (bytes32,uint16,uint16,uint16)',
  'function SPIN_DOMAIN() view returns (bytes32)',
  'event SpinPlaced(uint256 indexed id,address indexed player,address indexed token,uint256 stake,uint128[8] bets)',
  'event SpinSettled(uint256 indexed id,address indexed player,uint8 mode,uint8 target,uint32 lit,uint256 payout)',
  'event SpinForfeited(uint256 indexed id,address indexed player)',
  'event Payout(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event PayoutCredited(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event PayoutDeferred(uint256 indexed id,address indexed player,address indexed token,uint256 amount)',
  'event Deposited(address indexed player,address indexed token,uint256 amount)',
  'event DelegateSet(address indexed player,address indexed delegate)',
  'event Withdrawn(address indexed player,address indexed token,uint256 amount)',
  'event OddsSet(uint256 indexed oddsId,uint16 luckBps,uint32[24] normal,uint16[15] modes,uint256[8] rtpPpm)',
  'event AccessModeUpdated(bool denylistOn,bool allowlistOn)',
  'event AccessListUpdated(uint8 indexed list,address indexed player,bool listed)',
  // v1.3.0 黑白名单；deposit / spin 查 msg.sender，spinFor 查 player。
  'error PlayerNotAllowed(address player)',
  'error InsufficientLiquidity(uint256 available,uint256 required)',
  'error SymbolStakeAboveMaximum(uint256 symbol,uint256 max)',
  'error StakeBelowMinimum(uint256 minStake)',
  'error StakeAboveMaximum(uint256 maxStake)',
  'error InsufficientBalance(uint256 balance,uint256 required)',
  'error NotPlayerOrDelegate()',
  'error TokenNotAllowed(address token)',
  'error InvalidAmount()',
  'error InvalidValue()',
  'error UnsupportedToken()',
  'error GamePaused()',
  'error SpinNotFound()',
  'error NothingToSettle()',
  'error NothingToWithdraw()',
  'error NativeTransferFailed()',
  'error SafeERC20FailedOperation(address token)',
  'error OddsNotFound()',
  'error Reentrancy()',
  'error NotInitialized()',
  // 代币自己的错误（一般是 OpenZeppelin ERC20），不在 impl 的 ABI 里。
  'error ERC20InsufficientAllowance(address spender,uint256 allowance,uint256 needed)',
  'error ERC20InsufficientBalance(address sender,uint256 balance,uint256 needed)',
  // owner 相关；玩家流程不会触发，保留以便解出名字。
  'error NotOwner()',
  'error AlreadyInitialized()',
  'error GameAlreadyPaused()',
  'error GameNotPaused()',
  'error InvalidMinStake()',
  'error InvalidMaxStake()',
  'error InvalidMaxSymbolStake()',
  'error MinStakeNotSet(address token)',
  'error MaxSymbolStakeNotSet(address token)',
  'error InvalidRecipient()',
  'error InvalidOdds()',
  'error RtpAboveMaximum(uint256 symbol,uint256 rtpPpm)',
  'error InvalidAccessList()',
  // 庄家抽水（SPEC D21）：费率、开局锁定的费率、每局抽水与事件。
  ...HOUSE_RAKE_ABI,
] as const;
