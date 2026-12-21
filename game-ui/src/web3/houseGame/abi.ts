import type { HouseGameKind } from '@/type/houseGame';
import { HOUSE_RAKE_ABI } from '@/web3/houseRake';

const ROUND_BASE = 'uint256 id,bytes32 seedHash,bytes32 seed,uint64 betDeadline,uint64 revealTime,uint64 revealDeadline,uint64 lockBlock,bytes32 entropy,uint8 status';
/** 牌九的局没有 seed / seedHash / revealDeadline；真正的期限是「锁定区块 hash 还读得到」。 */
const PAIGOW_ROUND_BASE = 'uint256 id,uint64 betDeadline,uint64 revealTime,uint64 lockBlock,bytes32 entropy,uint8 status';
const BET_BASE = 'uint256 id,uint256 roundId,address player,address token,uint256 amount,uint256 payout';
const BET_END = 'bool claimed,uint8 outcome,bool claimable,uint256 claimAmount';
const ERRORS = [
  'BettingClosed()', 'RoundNotOpen()', 'RoundNotFound()', 'GamePaused()', 'NotInitialized()',
  'InvalidSide()', 'InvalidPick()', 'InvalidBet()', 'NoBets()', 'BetNotFound()', 'InvalidAmount()',
  'TokenNotAllowed(address)', 'BetBelowMin(uint256)', 'BetAboveMax(uint256)',
  'InsufficientLiquidity(uint256 available,uint256 required)', 'InvalidValue()', 'UnsupportedToken()',
  'NothingToWithdraw()', 'NativeTransferFailed()', 'Reentrancy()', 'InvalidDice()', 'SafeERC20FailedOperation(address)',
  // V2 推进流程会遇到的「别人做过 / 还不能做」，必须解得出名字才能当成等待。
  'AlreadyLocked()', 'BettingStillOpen()', 'NotLocked()', 'RevealTooEarly()', 'EntropyUnavailable()',
  'RoundNotExpired()', 'OperatorRoundsDisabled()', 'NotOwner()',
  // v1.1.0 黑白名单：没有这一行 `parseError` 解不出 0x8ff1720c，错误对照表就对不到。
  'PlayerNotAllowed(address player)',
  // 牌九专属：`handScore` / `playerWins` 收到非法牌号。
  'InvalidTile()',
];

export function houseGameAbi(kind: HouseGameKind): string[] {
  const round = kind === 'paigow'
    ? `tuple(${PAIGOW_ROUND_BASE},uint8[4] tiles,uint16 playerScore,uint16 bankerScore,bool playerWins,uint256 betCount,uint256 owedBets)`
    : `tuple(${ROUND_BASE},${kind === 'coin'
      ? 'uint8 result,uint256 betCount,uint256 headsBets,uint256 tailsBets,uint256 owedBets'
      : kind === 'lucky' ? 'uint8 result,uint8 color,uint256 betCount,uint256[18] betsByPick,uint256 owedBets'
        : 'uint8[3] dice,uint256 betCount,uint256 owedBets'})`;
  // 牌九只能押闲，注单里没有 side / pick / kind / number。
  const bet = kind === 'paigow'
    ? `tuple(${BET_BASE},${BET_END})`
    : `tuple(${BET_BASE},${kind === 'coin' ? 'uint8 side' : kind === 'lucky' ? 'uint8 pick' : 'uint8 kind,uint8 number'},${BET_END})`;
  return [
    kind === 'dice' ? 'function placeBets(uint256 roundId,address token,tuple(uint8 kind,uint8 number,uint256 amount)[] bets) payable returns (uint256[])'
      // 牌九只有一种注（押闲），`placeBet` 没有 pick 参数；带 pick 送出选择器就不对。
      : kind === 'paigow' ? 'function placeBet(uint256 roundId,address token,uint256 amount) payable returns (uint256)'
        : 'function placeBet(uint256 roundId,uint8 pick,address token,uint256 amount) payable returns (uint256)',
    'function claim(uint256[] betIds) returns (uint256)', 'function withdraw(address token)',
    // V2 没有 daemon：锁定与开奖都要前端自己送（预设由游戏钱包代送）。
    'function lock(uint256 id)',
    // 牌九的 reveal 只有一个参数。
    kind === 'paigow' ? 'function reveal(uint256 id)' : 'function reveal(uint256 id,bytes32 seed)',
    'function expireRound(uint256 id)',
    'function expireRounds(uint256[] ids) returns (uint256)',
    // 判断虚拟局用：`round.id > roundCount()` 代表那一局还不存在。
    'function roundCount() view returns (uint256)',
    'function getOpenRounds() view returns (uint256[])',
    'function getExpiredRounds() view returns (uint256[])',
    'function getRoundBetIds(uint256 id) view returns (uint256[])',
    ...(kind === 'paigow' ? [] : ['function reservedLiquidity(address token) view returns (uint256)']),
    `function getCurrentRound() view returns (${round} round,bool bettingOpen)`,
    `function getRound(uint256 id) view returns (${round})`,
    `function getRecentResults(uint256 count) view returns (${round}[])`,
    `function getPlayerBets(address player,uint256 offset,uint256 limit) view returns (${bet}[])`,
    'function playerBetCount(address player) view returns (uint256)',
    'function availableLiquidity(address token) view returns (uint256)',
    kind === 'dice' ? 'function maxBetAmount(uint256 roundId,uint8 kind,uint8 number,address token) view returns (uint256)'
      // 牌九整局一起赢输，每注都吃庄家额度，所以额度不分注项。
      : kind === 'paigow' ? 'function maxBetAmount(uint256 roundId,address token) view returns (uint256)'
        : 'function maxBetAmount(uint256 roundId,uint8 pick,address token) view returns (uint256)',
    kind === 'coin' || kind === 'paigow' ? 'function multiplierBps() view returns (uint32)'
      : `function getMultipliers() view returns (uint32[${kind === 'lucky' ? 18 : 25}])`,
    // 牌九的赔率上限（公平赔率 2.0214 倍），规则说明用。
    ...(kind === 'paigow' ? ['function fairMultiplierBps() pure returns (uint32)'] : []),
    'function betCutoff() view returns (uint64)', 'function roundDuration() view returns (uint64)',
    'function betLimits(address token) view returns (uint256 minBet,uint256 maxBet)',
    'function isTokenAllowed(address token) view returns (bool)', 'function isPaused() view returns (bool)',
    // v1.1.0 黑白名单：规则（黑名单优先 / 白名单开关）合约已经算好，前端只看这个布尔值。
    'function canPlay(address player) view returns (bool)',
    'function pendingWithdrawal(address token,address account) view returns (uint256)',
    'function RESULT_DOMAIN() view returns (bytes32)',
    `function getBet(uint256 betId) view returns (${bet})`,
    'function getPlayerBetIds(address player,uint256 offset,uint256 limit) view returns (uint256[])',
    // 验证用的纯函数（也可以完全在本机重算，见 `rules.ts`）。
    kind === 'dice' ? 'function computeDice(bytes32 seed,bytes32 entropy) pure returns (uint8[3])'
      : kind === 'paigow' ? 'function computeTiles(bytes32 entropy) pure returns (uint8[4])'
        : kind === 'lucky' ? 'function computeResult(bytes32 seed,bytes32 entropy) pure returns (uint8 number,uint8 color)'
          : 'function computeResult(bytes32 seed,bytes32 entropy) pure returns (uint8)',
    ...(kind === 'dice' ? ['function wins(uint8 kind,uint8 number,uint8[3] dice) pure returns (bool)'] : []),
    ...(kind === 'lucky' ? ['function pickWins(uint8 pick,uint8 number) pure returns (bool)', 'function colorOf(uint8 number) pure returns (uint8)'] : []),
    ...(kind === 'paigow' ? ['function handScore(uint8 a,uint8 b) pure returns (uint16)', 'function playerWins(uint8[4] tiles) pure returns (bool)'] : []),
    kind === 'paigow' ? 'event RoundOpened(uint256 indexed id,uint64 betDeadline,uint64 revealTime)'
      : 'event RoundOpened(uint256 indexed id,bytes32 indexed seedHash,uint64 betDeadline,uint64 revealTime,uint64 revealDeadline)',
    'event RoundLocked(uint256 indexed id,uint256 blockNumber)',
    kind === 'dice' ? 'event RoundRevealed(uint256 indexed id,bytes32 seed,bytes32 entropy,uint8[3] dice)'
      : kind === 'paigow' ? 'event RoundRevealed(uint256 indexed id,bytes32 entropy,uint8[4] tiles,bool playerWins)'
        : kind === 'lucky' ? 'event RoundRevealed(uint256 indexed id,bytes32 seed,bytes32 entropy,uint8 result,uint8 color)'
          : 'event RoundRevealed(uint256 indexed id,bytes32 seed,bytes32 entropy,uint8 result)',
    // V2 新增：锁定区块的 hash 过期，全部判输。
    'event RoundForfeited(uint256 indexed id)',
    kind === 'dice' ? 'event BetPlaced(uint256 indexed betId,uint256 indexed roundId,address indexed player,uint8 kind,uint8 number,address token,uint256 amount,uint256 payout)'
      : kind === 'paigow' ? 'event BetPlaced(uint256 indexed betId,uint256 indexed roundId,address indexed player,address token,uint256 amount,uint256 payout)'
        : `event BetPlaced(uint256 indexed betId,uint256 indexed roundId,address indexed player,uint8 ${kind === 'coin' ? 'side' : 'pick'},address token,uint256 amount,uint256 payout)`,
    // 牌九的 BetClaimed 没有 outcome。
    kind === 'paigow' ? 'event BetClaimed(uint256 indexed betId,uint256 indexed roundId,address indexed player,uint256 amount)'
      : 'event BetClaimed(uint256 indexed betId,uint256 indexed roundId,address indexed player,uint8 outcome,uint256 paid)',
    'event Payout(uint256 indexed betId,address indexed to,address indexed token,uint256 amount)',
    'event PayoutDeferred(uint256 indexed betId,address indexed to,address indexed token,uint256 amount)',
    'event Withdrawn(address indexed account,address indexed token,uint256 amount)',
    // 庄家抽水（SPEC D21）：费率、锁定费率、每注抽水与事件。
    ...HOUSE_RAKE_ABI,
    ...ERRORS.map(error => `error ${error}`),
  ];
}
