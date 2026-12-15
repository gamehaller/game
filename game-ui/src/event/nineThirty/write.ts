import { ethers } from 'ethers';
import { useWeb3WalletStore } from '@/store';
import { definitelyFailed } from '@/web3/roundRecovery';
import { createRoundDeadline } from '@/web3/commitment';
import { assertCanCreateRound } from '@/web3/roundLimits';
import { ensureGameAllowance } from '@/web3/approval';
import { wallet } from '@/web3/wallet';
import {
  attachNineThirtyPendingTx, adoptNineThirtyPending, dropNineThirtyPending, pushNineThirtyPending, loadNineThirtyVault,
  setNineThirtyRoundTxHash,
} from '@/web3/nineThirty/vault';
import {
  createNineThirtyReader, fetchNineThirtyHouseLimit, formatNineThirtyTokenAmount,
  getNineThirtyGameReader, getNineThirtyTokenBalanceWei,
  isNineThirtyNative, nineThirtyRoundIdFromReceipt, resolveNineThirtyToken,
} from '@/web3/nineThirty/contract';
import { ensureNineThirtyConfig, getNineThirtyRouterAddress } from '@/web3/nineThirty/config';
import { checkedNineThirtyCommitment, NINE_THIRTY_CHOICE, randomNineThirtySeed } from '@/web3/nineThirty/commitment';
import {
  ensureNineThirtyShadowWallet, nineThirtyGasPerRound, nineThirtyRoundTaskKey,
} from '@/web3/nineThirty/shadow';
import { NINE_THIRTY_GAME_ABI } from '@/web3/nineThirty/abi';
import { SignatureRefusedError } from '@/web3/shadowWallet';
import { i18n } from '@/plugin/i18n';

/**
 * 【补充说明】九点半 V2 链上写交易副作用（开局 / 开牌 / 逾时结算 / 领取暂存款）。
 *
 * 用途：页面按钮触发；含 vault 落盘、approve、补游戏手续费。
 * 使用场景：`views/nineThirty`。
 * 使用说明：V2 的对手永远是庄家，`createRound` 那一笔庄家就入局，没有加入与取消；
 *   玩家付出的是**保证金** `deposit = amount × MAX_MULTIPLIER(2)`，不是 `amount`；
 *   seed 必须在送交易**之前**写入 vault，否则交易上链后页面一关就永远开不了牌。
 */

function requireAccount(): string {
  const account = useWeb3WalletStore().walletAddress;
  if (!account) throw new Error('请先连接钱包');
  return account;
}

async function ensureAllowance(tokenAddress: string, account: string, amount: ethers.BigNumber): Promise<void> {
  if (isNineThirtyNative(tokenAddress)) return;
  await ensureGameAllowance(tokenAddress, getNineThirtyRouterAddress(), account, amount);
}

/**
 * 【补充说明】连接钱包并建立游戏钱包（含那一次固定讯息的签章）。
 * 使用说明：拒签时丢出 `SignatureRefusedError`，页面要维持锁住并提供「确认签章」重试。
 */
export async function connectNineThirtyWalletEvent(): Promise<string> {
  await ensureNineThirtyConfig();
  const address = await wallet.requestAccounts();
  useWeb3WalletStore().set_item('walletAddress', address.toLowerCase());
  await ensureNineThirtyShadowWallet(address);
  return address;
}

/** 玩家拒签后重新请求签章，建立游戏钱包。 */
export async function retryNineThirtyShadowSignatureEvent(): Promise<void> {
  await ensureNineThirtyShadowWallet(requireAccount());
}

/**
 * 【补充说明】开一局：补游戏手续费 → 落盘 seed → createRound（付保证金）→ 交给游戏钱包开牌。
 *
 * 使用说明：`onAuthorizationSuccess` 在额度已足够或授权交易成功后、开局交易提交前调用；
 *   `onTransactionSuccess` 在开局交易确认并解析到 roundId 后调用。
 */
export async function createNineThirtyRoundEvent(params: {
  tokenAddress: string;
  amountHuman: string;
  onAuthorizationSuccess?: () => void;
  onTransactionSuccess?: () => void;
}): Promise<string> {
  await ensureNineThirtyConfig();
  const account = useWeb3WalletStore().walletAddress || await wallet.requestAccounts();
  const token = await resolveNineThirtyToken(params.tokenAddress);
  let amount: ethers.BigNumber;
  try { amount = ethers.utils.parseUnits(params.amountHuman.trim() || '0', token.decimals); } catch { throw new Error('押注数量格式错误'); }
  if (amount.lte(0)) throw new Error('押注数量必须大于0');

  const game = await getNineThirtyGameReader();
  const [allowed, paused, limit, maxWindow, balance, canPlay] = await Promise.all([
    game.isTokenAllowed(token.address), game.isPaused(), fetchNineThirtyHouseLimit(token.address), game.maxJoinWindow(),
    getNineThirtyTokenBalanceWei(token, account),
    // 读失败（RPC 错误、旧版 router 没这个函数）当作可玩：合约仍会把关，不要因此把所有人挡住。
    game.canPlay(account).catch(() => true),
    // 只为了抛错，不取值，所以排在解构的名字之后。
    assertCanCreateRound(game, account),
  ]);
  if (!allowed) throw new Error('此代币不开放');
  if (paused) throw new Error('游戏暂停中，暂不接受新局');
  // 黑白名单只挡开局；被挡时不要送注定失败的交易，也不要先补手续费、授权、存 seed。
  if (!canPlay) throw new Error('此账号暂时不能玩这款游戏');
  if (amount.lt(limit.minStake)) throw new Error(i18n.global.t('最低押注{amount}', { amount: formatNineThirtyTokenAmount(limit.minStake, token) }));
  // 庄家也要从 houseBalance 拿出同额保证金，不够就不要送交易，也不要存 seed。
  if (limit.maxStake.isZero() || limit.maxStake.lt(limit.minStake)) throw new Error('庄家资金不足，暂时无法开局');
  if (amount.gt(limit.maxStake)) throw new Error(i18n.global.t('超过庄家上限{amount}', { amount: formatNineThirtyTokenAmount(limit.maxStake, token) }));

  const deposit = amount.mul(limit.multiplier);
  const native = isNineThirtyNative(token.address);
  if (balance.lt(deposit) || (native && balance.eq(deposit))) {
    throw new Error(native ? `${token.symbol} 不足：押注之外还要留一点付 gas。` : `${token.symbol} 余额不足。`);
  }

  // 游戏钱包余额不足一局时，在同一次点击里先用主钱包补足（多跳一次钱包确认）。
  const shadow = await ensureNineThirtyShadowWallet(account);
  await shadow.ensureGas(nineThirtyGasPerRound());

  await ensureAllowance(token.address, account, deposit);
  params.onAuthorizationSuccess?.();

  const seed = randomNineThirtySeed();
  const commitment = await checkedNineThirtyCommitment(seed, account);
  const tip = await (await createNineThirtyReader()).getBlock('latest');
  const deadline = createRoundDeadline(tip.timestamp, Number(maxWindow));

  // 先落盘再送交易：顺序反过来，交易上链后页面一关就永远开不了牌。
  pushNineThirtyPending(account, {
    kind: 'create', seed, commitment, token: token.address, amountWei: amount.toString(),
    depositWei: deposit.toString(), amountDisplay: formatNineThirtyTokenAmount(amount, token),
    at: Math.floor(Date.now() / 1000),
  });

  try {
    const tx = await wallet.writeContract({
      account, address: getNineThirtyRouterAddress(), abi: NINE_THIRTY_GAME_ABI, method: 'createRound',
      args: [token.address, amount, deadline, commitment], value: native ? deposit : 0,
      onSubmitted: hash => attachNineThirtyPendingTx(account, commitment, hash),
    });
    attachNineThirtyPendingTx(account, commitment, tx.hash);
    const reader = await createNineThirtyReader();
    let receipt = await reader.getTransactionReceipt(tx.hash);
    for (let i = 0; !receipt && i < 10; i += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      receipt = await reader.getTransactionReceipt(tx.hash);
    }
    if (!receipt) throw new Error('交易回执缺失');
    const id = nineThirtyRoundIdFromReceipt(receipt, await getNineThirtyGameReader(reader));
    adoptNineThirtyPending(account, commitment, id, receipt.blockNumber);
    // 从下一个区块起由游戏钱包自动开牌。
    shadow.enqueue({ key: nineThirtyRoundTaskKey(id), kind: 'round', args: { id } });
    params.onTransactionSuccess?.();
    return id;
  } catch (error) {
    const hash = loadNineThirtyVault(account).pending.find(item => item.commitment === commitment)?.txHash;
    if (definitelyFailed(error, hash)) dropNineThirtyPending(account, commitment);
    throw error;
  }
}

/**
 * 【补充说明】用主钱包开牌（「用主钱包开牌」按钮；平常由游戏钱包自动送）。
 */
export async function revealNineThirtyRoundEvent(roundId: string, seed: string, onSubmitted?: (hash: string) => void): Promise<string> {
  await ensureNineThirtyConfig();
  const account = requireAccount();
  const tx = await wallet.writeContract({
    account, address: getNineThirtyRouterAddress(), abi: NINE_THIRTY_GAME_ABI, method: 'reveal',
    args: [roundId, NINE_THIRTY_CHOICE, seed],
    onSubmitted: hash => { onSubmitted?.(hash); setNineThirtyRoundTxHash(account, roundId, hash); },
  });
  return tx.hash;
}

/**
 * 【补充说明】用主钱包送逾时结算（任何人可调；平常由游戏钱包自动送）。
 */
export async function settleExpiredNineThirtyRoundEvent(roundId: string): Promise<void> {
  await ensureNineThirtyConfig(); requireAccount();
  await wallet.writeContract({ address: getNineThirtyRouterAddress(), abi: NINE_THIRTY_GAME_ABI, method: 'settleExpired', args: [roundId] });
}

/**
 * 【补充说明】领取 pendingWithdrawal。
 * 使用说明：`withdraw` 付款给 `msg.sender`，**只能由主钱包**送，不能交给游戏钱包。
 */
export async function withdrawNineThirtyPendingEvent(tokenAddress: string): Promise<void> {
  await ensureNineThirtyConfig(); requireAccount();
  await wallet.writeContract({ address: getNineThirtyRouterAddress(), abi: NINE_THIRTY_GAME_ABI, method: 'withdraw', args: [tokenAddress] });
}

export { SignatureRefusedError };
