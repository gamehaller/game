import { ethers } from 'ethers';
import type { RpsChoice } from '@/type';
import { useWeb3WalletStore } from '@/store';
import { definitelyFailed } from '@/web3/roundRecovery';
import { createRoundDeadline } from '@/web3/commitment';
import { assertCanCreateRound } from '@/web3/roundLimits';
import { ensureGameAllowance } from '@/web3/approval';
import { wallet } from '@/web3/wallet';
import {
  adoptRpsPending,
  attachRpsPendingTx,
  checkedRpsCommitment,
  createRpsReader,
  dropRpsPending,
  ensureRpsShadowWallet,
  fetchRpsHouseLimit,
  formatRpsAmount,
  getRpsGameReader,
  getRpsRouterAddress,
  getRpsTokenBalanceWei,
  isRpsNativeToken,
  loadRpsVault,
  pushRpsPending,
  resolveRpsToken,
  rpsGasPerRound,
  rpsRoundTaskKey,
  setRpsRoundRevealTxHash,
  roundIdFromReceipt,
  RPS_GAME_ABI,
  randomRpsSeed,
} from '@/web3/rps';
import { SignatureRefusedError } from '@/web3/shadowWallet';
import { i18n } from '@/plugin/i18n';

/**
 * 【补充说明】剪刀石头布 V2 链上写交易副作用（开局 / 开牌 / 逾时结算 / 领取暂存款）。
 *
 * 用途：页面按钮触发；含 vault 落盘、approve、补游戏手续费。
 * 使用场景：`views/rockPaperScissors`。
 * 使用说明：V2 的对手永远是庄家，`createRound` 那一笔庄家就入局，没有加入与取消；
 *   seed 必须在送交易**之前**写入 vault，否则交易上链后页面一关就永远开不了牌。
 */

/** 读取已连接钱包地址；未连接则抛错供页面 toast。 */
function requireAccount(): string {
  const address = useWeb3WalletStore().walletAddress;
  if (!address) throw new Error('请先连接钱包');
  return address;
}

/**
 * 【补充说明】确保 ERC20 对 Router 授权额度足够；原生币跳过。
 */
async function ensureRpsAllowance(tokenAddress: string, account: string, amountWei: ethers.BigNumber): Promise<void> {
  if (isRpsNativeToken(tokenAddress)) return;
  await ensureGameAllowance(tokenAddress, getRpsRouterAddress(), account, amountWei);
}

/**
 * 【补充说明】开一局：补游戏手续费 → 落盘 seed → createRound → 解析 roundId 与开局区块 → 交给游戏钱包开牌。
 * @returns 新 roundId
 */
export async function createRpsRoundEvent(params: {
  tokenAddress: string;
  amountHuman: string;
  choice: RpsChoice;
  /** 授权额度已足够或授权交易成功后、提交开局交易前调用。 */
  onAuthorizationSuccess?: () => void;
  /** 开局交易确认成功并解析到 roundId 后调用。 */
  onTransactionSuccess?: () => void;
}): Promise<string> {
  const account = useWeb3WalletStore().walletAddress || await wallet.requestAccounts();
  const token = await resolveRpsToken(params.tokenAddress);
  let amountWei: ethers.BigNumber;
  try {
    amountWei = ethers.utils.parseUnits(params.amountHuman.trim() || '0', token.decimals);
  } catch {
    throw new Error('押注数量格式错误');
  }
  if (amountWei.lte(0)) throw new Error('押注数量必须大于0');

  const game = getRpsGameReader();
  const [allowed, paused, limit, maxWindow, balance, canPlay] = await Promise.all([
    game.isTokenAllowed(token.address), game.isPaused(), fetchRpsHouseLimit(token.address), game.maxJoinWindow(),
    getRpsTokenBalanceWei(token, account),
    // 读失败（RPC 错误、旧版 router 没这个函数）当作可玩：合约仍会把关，不要因此把所有人挡住。
    game.canPlay(account).catch(() => true),
    // 只为了抛错，不取值，所以排在解构的名字之后。
    assertCanCreateRound(game, account),
  ]);
  if (!allowed) throw new Error('此代币不开放');
  if (paused) throw new Error('游戏暂停中，暂不接受新局');
  // 黑白名单只挡开局；被挡时不要送注定失败的交易，也不要先补手续费、授权、存 seed。
  if (!canPlay) throw new Error('此账号暂时不能玩这款游戏');
  if (amountWei.lt(limit.minStake)) throw new Error(i18n.global.t('最低押注{amount}', { amount: formatRpsAmount(limit.minStake, token) }));
  // 庄家要从 houseBalance 押同样的金额，不够就不要送交易，也不要存 seed。
  if (limit.maxStake.isZero() || limit.maxStake.lt(limit.minStake)) throw new Error('庄家资金不足，暂时无法开局');
  if (amountWei.gt(limit.maxStake)) throw new Error(i18n.global.t('超过庄家上限{amount}', { amount: formatRpsAmount(limit.maxStake, token) }));

  const native = isRpsNativeToken(token.address);
  if (balance.lt(amountWei) || (native && balance.eq(amountWei))) {
    throw new Error(native ? `${token.symbol} 不足：押注之外还要留一点付 gas。` : `${token.symbol} 余额不足。`);
  }

  // 游戏钱包余额不足一局时，在同一次点击里先用主钱包补足（多跳一次钱包确认）。
  const shadow = await ensureRpsShadowWallet(account);
  await shadow.ensureGas(rpsGasPerRound());

  await ensureRpsAllowance(token.address, account, amountWei);
  params.onAuthorizationSuccess?.();

  const seed = randomRpsSeed();
  const commitment = await checkedRpsCommitment(params.choice, seed, account);
  const tip = await createRpsReader().getBlock('latest');
  const deadline = createRoundDeadline(tip.timestamp, Number(maxWindow));

  // 先落盘再送交易：顺序反过来，交易上链后页面一关就永远开不了牌。
  pushRpsPending(account, {
    kind: 'create',
    choice: params.choice,
    seed,
    commitment,
    token: token.address,
    amountWei: amountWei.toString(),
    amountDisplay: formatRpsAmount(amountWei, token),
    at: Math.floor(Date.now() / 1000),
    via: 'shadow',
  });

  try {
    const tx = await wallet.writeContract({
      account, address: getRpsRouterAddress(),
      abi: RPS_GAME_ABI,
      method: 'createRound',
      args: [token.address, amountWei, deadline, commitment],
      value: native ? amountWei : 0,
      onSubmitted: hash => attachRpsPendingTx(account, commitment, hash),
    });
    attachRpsPendingTx(account, commitment, tx.hash);
    const reader = createRpsReader();
    let receipt = await reader.getTransactionReceipt(tx.hash);
    for (let i = 0; !receipt && i < 5; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 800));
      receipt = await reader.getTransactionReceipt(tx.hash);
    }
    if (!receipt) throw new Error('交易回执缺失');
    const id = roundIdFromReceipt(receipt, getRpsGameReader(reader));
    adoptRpsPending(account, commitment, id, receipt.blockNumber);
    // 从下一个区块起由游戏钱包自动开牌。
    shadow.enqueue({ key: rpsRoundTaskKey(id), kind: 'round', args: { id } });
    params.onTransactionSuccess?.();
    return id;
  } catch (error) {
    const hash = loadRpsVault(account).pending.find(item => item.commitment === commitment)?.txHash;
    if (definitelyFailed(error, hash)) dropRpsPending(account, commitment);
    throw error;
  }
}

/**
 * 【补充说明】用主钱包开牌（「用主钱包开牌」按钮；平常由游戏钱包自动送）。
 */
export async function revealRpsRoundEvent(roundId: string, choice: RpsChoice, seed: string, onSubmitted?: (hash: string) => void): Promise<string> {
  const account = requireAccount();
  const tx = await wallet.writeContract({
    account,
    address: getRpsRouterAddress(),
    abi: RPS_GAME_ABI,
    method: 'reveal',
    args: [roundId, choice, seed],
    onSubmitted: hash => { onSubmitted?.(hash); setRpsRoundRevealTxHash(account, roundId, hash); },
  });
  return tx.hash;
}

/**
 * 【补充说明】用主钱包送逾时结算（任何人可调；平常由游戏钱包自动送）。
 */
export async function settleExpiredRpsRoundEvent(roundId: string): Promise<void> {
  requireAccount();
  await wallet.writeContract({
    address: getRpsRouterAddress(),
    abi: RPS_GAME_ABI,
    method: 'settleExpired',
    args: [roundId],
  });
}

/**
 * 【补充说明】领取 pendingWithdrawal。
 * 使用说明：`withdraw` 付款给 `msg.sender`，**只能由主钱包**送，不能交给游戏钱包。
 */
export async function withdrawRpsPendingEvent(tokenAddress: string): Promise<void> {
  requireAccount();
  await wallet.writeContract({
    address: getRpsRouterAddress(),
    abi: RPS_GAME_ABI,
    method: 'withdraw',
    args: [tokenAddress],
  });
}

/**
 * 【补充说明】连接钱包并建立游戏钱包（含那一次固定讯息的签章）。
 * 使用说明：拒签时丢出 `SignatureRefusedError`，页面要维持锁住并提供「确认签章」重试。
 */
export async function connectRpsWalletEvent(): Promise<string> {
  const address = await wallet.requestAccounts();
  useWeb3WalletStore().set_item('walletAddress', address.toLowerCase());
  await ensureRpsShadowWallet(address);
  return address;
}

/** 玩家拒签后重新请求签章，建立游戏钱包。 */
export async function retryRpsShadowSignatureEvent(): Promise<void> {
  await ensureRpsShadowWallet(requireAccount());
}

export { SignatureRefusedError };
