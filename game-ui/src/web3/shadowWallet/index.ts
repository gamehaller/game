import { ethers } from 'ethers';
import { wallet } from '@/web3/wallet';
import {
  canDeriveFromAccount,
  deriveShadowKey,
  NotEoaSignatureError,
  randomShadowKey,
  shadowWalletMessage,
  shadowWalletOrigin,
  SignatureRefusedError,
} from './derive';
import { readShadowKey, shadowKeyId, writeShadowKey } from './storage';
import {
  computeShadowBudget,
  SHADOW_TOPUP_ROUNDS_DEVICE_ONLY,
  SHADOW_TOPUP_ROUNDS_RECOVERABLE,
  type ShadowBudget,
} from './budget';
import { createShadowSender, InsufficientGasError, PreflightError, type ShadowSender } from './sender';
import {
  createShadowQueue,
  type ShadowQueueState,
  type ShadowTask,
  type ShadowTaskHandler,
  type ShadowTaskResult,
} from './queue';

/**
 * 【补充说明】游戏钱包（自动送交易的浏览器钱包）对外门面。
 *
 * 用途：V2 没有服务器替玩家推进游戏，开牌 / 锁定 / 开奖 / 领奖都要有人送交易；
 *   这把浏览器里的私钥只放 gas，替玩家自动送，玩家每局只在主钱包确认一次。
 * 使用场景：各游戏页面 `openShadowWallet(...)`，再把每局的待办 `enqueue` 进来。
 * 使用说明：界面上一律称「游戏钱包」「游戏手续费」，不要出现「影子钱包」。
 *   合约不依赖它：没有游戏钱包时，主钱包照样可以自己送这些交易。
 */

export { shadowWalletMessage, shadowWalletOrigin, SignatureRefusedError, NotEoaSignatureError } from './derive';
export { InsufficientGasError, PreflightError } from './sender';
export {
  computeShadowBudget,
  readGasPrice,
  shadowGasBattle,
  shadowGasBlackjack,
  shadowGasClaim,
  shadowGasDraw,
  shadowGasFruitSpin,
  shadowGasNiuniu,
  SHADOW_GAS_LIMIT_ACTION,
  SHADOW_GAS_LIMIT_BATTLE,
  SHADOW_GAS_LIMIT_SETTLE,
  SHADOW_GAS_LIMIT_SETTLE_SPIN,
  SHADOW_GAS_LIMIT_SPIN,
  SHADOW_GAS_LIMIT_CLAIM_BASE,
  SHADOW_GAS_LIMIT_CLAIM_PER_BET,
  SHADOW_GAS_LIMIT_LOCK,
  SHADOW_GAS_LIMIT_REVEAL,
} from './budget';
export type { ShadowBudget } from './budget';
export type { ShadowQueueState, ShadowTask, ShadowTaskContext, ShadowTaskHandler, ShadowTaskResult } from './queue';

/** 玩家还没签章，游戏钱包尚未建立；下注 / 开局区要锁住。 */
export type ShadowWalletState = {
  address: string;
  /** 由签章推导，换装置或清资料后可以还原；false 表示随机私钥，仅限此装置。 */
  recoverable: boolean;
  /** 「补足」时要补满几局。 */
  topupRounds: number;
  /** 游戏手续费不足，待办暂停中。 */
  blocked: boolean;
  pending: number;
};

export type ShadowWallet = {
  readonly address: string;
  readonly recoverable: boolean;
  readonly topupRounds: number;
  readonly state: ShadowWalletState;
  budget: (gasPerRound: number) => Promise<ShadowBudget>;
  /** 余额不足一局时用主钱包补足；回传是否真的补了。 */
  ensureGas: (gasPerRound: number) => Promise<boolean>;
  topUp: (amount: ethers.BigNumber) => Promise<string>;
  sweep: () => Promise<string>;
  enqueue: (task: ShadowTask) => void;
  drop: (key: string) => void;
  has: (key: string) => boolean;
  /** 跑一轮待办；页面每次轮询调用一次。 */
  pump: () => Promise<void>;
  send: ShadowSender['send'];
  exportEncrypted: (password: string) => Promise<string>;
  importKey: (jsonOrKey: string, password?: string) => Promise<void>;
  onChange: (listener: (state: ShadowWalletState) => void) => () => void;
  dispose: () => void;
};

type OpenParams = {
  account: string;
  chainId: number;
  /** 公开 RPC：nonce、fee、广播。 */
  rpcUrl: string;
  /** 读链 provider。 */
  reader: ethers.providers.Provider;
  /** 解 revert 用的 ABI interface。 */
  iface: ethers.utils.Interface;
  handlers: Record<string, ShadowTaskHandler>;
  /** true 时玩家拒签就丢出 `SignatureRefusedError`，不存任何私钥。 */
  requireSignature?: boolean;
};

function isRejection(error: unknown): boolean {
  const err = error as { code?: string | number; error?: { code?: number }; info?: { error?: { code?: number } } };
  return err?.code === 4001 || err?.code === 'ACTION_REJECTED'
    || err?.error?.code === 4001 || err?.info?.error?.code === 4001;
}

/** 取得（或第一次建立）这位玩家在这条链上的游戏钱包私钥。 */
async function resolveKey(params: OpenParams): Promise<{ privateKey: string; recoverable: boolean }> {
  const stored = await readShadowKey(params.account, params.chainId);
  if (stored) return { privateKey: stored.privateKey, recoverable: stored.recoverable };

  const persist = async (privateKey: string, recoverable: boolean) => {
    await writeShadowKey({
      id: shadowKeyId(params.account, params.chainId), privateKey, recoverable, createdAt: Date.now(),
    });
    return { privateKey, recoverable };
  };

  // 合约钱包不能用签章推导（签出来的东西 recover 不回地址），直接给仅限此装置的随机私钥。
  const code = await params.reader.getCode(params.account).catch(() => '0x');
  if (!canDeriveFromAccount(code)) return persist(randomShadowKey(), false);

  const { domain, uri } = shadowWalletOrigin();
  const message = shadowWalletMessage({ domain, uri, account: params.account, chainId: params.chainId });
  let signature: string;
  try {
    signature = await wallet.signMessage(message, params.account);
  } catch (error) {
    // 玩家拒签：不存任何私钥，让界面维持锁住并提供「确认签章」重试。
    if (isRejection(error) && params.requireSignature !== false) throw new SignatureRefusedError();
    throw error;
  }

  try {
    return persist(deriveShadowKey(message, signature, params.account), true);
  } catch (error) {
    // ERC-6492 包装等 recover 不出地址的签章：退回仅限此装置的随机私钥。
    if (error instanceof NotEoaSignatureError) return persist(randomShadowKey(), false);
    throw error;
  }
}

/**
 * 【补充说明】开启游戏钱包：读私钥（必要时请玩家签一次章）、建好送交易器与待办队列。
 * @throws SignatureRefusedError 玩家拒绝签章。
 */
export async function openShadowWallet(params: OpenParams): Promise<ShadowWallet> {
  const { privateKey, recoverable } = await resolveKey(params);
  const rpc = new ethers.providers.StaticJsonRpcProvider({ url: params.rpcUrl, skipFetchSetup: true }, params.chainId);

  let key = privateKey;
  let canRecover = recoverable;
  let sender = buildSender(key);
  const listeners = new Set<(state: ShadowWalletState) => void>();
  let queueState: ShadowQueueState = { blocked: false, pending: 0 };

  function buildSender(privKey: string): ShadowSender {
    return createShadowSender({
      privateKey: privKey,
      chainId: params.chainId,
      rpc,
      reader: params.reader,
      iface: params.iface,
      // 公开 RPC 送不出去时（CORS、https 页面上的 http RPC）改用主钱包 provider 广播已签好的交易。
      fallbackBroadcast: async raw => (await (await wallet.getMainProvider()).sendTransaction(raw)).hash,
    });
  }

  const snapshot = (): ShadowWalletState => ({
    address: sender.address,
    recoverable: canRecover,
    topupRounds: canRecover ? SHADOW_TOPUP_ROUNDS_RECOVERABLE : SHADOW_TOPUP_ROUNDS_DEVICE_ONLY,
    blocked: queueState.blocked,
    pending: queueState.pending,
  });
  const emit = () => listeners.forEach(listener => listener(snapshot()));

  const queue = createShadowQueue({
    handlers: params.handlers,
    context: { send: request => sender.send(request) },
    onStateChange: state => { queueState = state; emit(); },
  });

  const budget = (gasPerRound: number) => computeShadowBudget({
    provider: rpc, address: sender.address, gasPerRound, rounds: canRecover ? SHADOW_TOPUP_ROUNDS_RECOVERABLE : SHADOW_TOPUP_ROUNDS_DEVICE_ONLY,
  });

  async function topUp(amount: ethers.BigNumber): Promise<string> {
    if (amount.lte(0)) throw new Error('补足金额必须大于 0');
    const hash = await wallet.sendNative(sender.address, amount, params.account);
    queue.unblock();
    emit();
    return hash;
  }

  return {
    get address() { return sender.address; },
    get recoverable() { return canRecover; },
    get topupRounds() { return canRecover ? SHADOW_TOPUP_ROUNDS_RECOVERABLE : SHADOW_TOPUP_ROUNDS_DEVICE_ONLY; },
    get state() { return snapshot(); },
    budget,
    async ensureGas(gasPerRound: number): Promise<boolean> {
      const current = await budget(gasPerRound);
      // 余额够这一局就不打扰玩家；不够才在同一次点击里多跳一次钱包确认补满。
      if (current.enough || current.topUp.isZero()) return false;
      await topUp(current.topUp);
      return true;
    },
    topUp,
    async sweep(): Promise<string> {
      const receipt = await sender.sweep(params.account);
      emit();
      return receipt.transactionHash;
    },
    enqueue: queue.enqueue,
    drop: queue.drop,
    has: queue.has,
    pump: queue.pump,
    send: request => sender.send(request),
    exportEncrypted: (password: string) => {
      if (!password || password.length < 8) throw new Error('备份密码至少8个字');
      return new ethers.Wallet(key).encrypt(password);
    },
    async importKey(jsonOrKey: string, password?: string): Promise<void> {
      const input = jsonOrKey.trim();
      const imported = input.startsWith('{')
        ? await ethers.Wallet.fromEncryptedJson(input, password || '')
        : new ethers.Wallet(input);
      if (imported.address.toLowerCase() === sender.address.toLowerCase()) return;

      // 先把旧钱包的余额转到新钱包，否则那些游戏手续费就留在旧地址上。
      const previous = sender;
      key = imported.privateKey;
      canRecover = false;
      await writeShadowKey({
        id: shadowKeyId(params.account, params.chainId), privateKey: key, recoverable: false, createdAt: Date.now(),
      });
      sender = buildSender(key);
      try {
        await previous.sweep(sender.address);
      } catch (error) {
        // 旧钱包没钱或付不起 gas 都不该让导入失败。
        if (!(error instanceof InsufficientGasError)) console.warn('[shadow-wallet] sweep on import', error);
      }
      queue.unblock();
      emit();
    },
    onChange(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
    dispose() {
      queue.clear();
      listeners.clear();
    },
  };
}
