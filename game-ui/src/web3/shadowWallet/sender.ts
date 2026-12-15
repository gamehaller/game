import { ethers } from 'ethers';
import { readGasPrice } from './budget';

/**
 * 【补充说明】游戏钱包的送交易路径：锁 → 试算 → 本机填满 → 签 → 广播 → 等回执。
 *
 * 用途：替玩家送 reveal / settleExpired / lock / claim，不跳钱包确认。
 * 使用场景：`shadowWallet/index` 的 `send`，由待办队列驱动。
 * 使用说明：nonce、fee、广播直接打公开 RPC（很多钱包扩充套件不转送 `eth_sendRawTransaction`）；
 *   公开 RPC 不通才退回主钱包 provider。
 */

/** 试算（`eth_call`）就 revert：代表别人已经做过这一步，或现在还不能做。 */
export class PreflightError extends Error {
  readonly revert?: { name: string; args: readonly unknown[] };
  constructor(message: string, revert?: { name: string; args: readonly unknown[] }) {
    super(message);
    this.name = 'PreflightError';
    this.revert = revert;
  }
}

/** 游戏手续费不足，送不出去。呼叫方必须暂停全部待办，不要重试。 */
export class InsufficientGasError extends Error {
  constructor(message = '游戏手续费不足') {
    super(message);
    this.name = 'InsufficientGasError';
  }
}

export type ShadowSendRequest = {
  to: string;
  data: string;
  gasLimit: ethers.BigNumberish;
  value?: ethers.BigNumberish;
};

/** 从各种 provider 错误形状里挖出 revert data。 */
function revertData(error: unknown): string | undefined {
  const err = error as {
    data?: unknown;
    error?: { data?: unknown; body?: string };
    info?: { error?: { data?: unknown } };
    body?: string;
  };
  const direct = [err?.data, err?.error?.data, err?.info?.error?.data]
    .find(value => typeof value === 'string' && value.startsWith('0x') && value.length >= 10);
  if (typeof direct === 'string') return direct;
  // StaticJsonRpcProvider 有时只把原始 JSON-RPC 回应放在 body 里。
  const body = err?.body || err?.error?.body;
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body) as { error?: { data?: unknown } };
      const nested = parsed?.error?.data;
      if (typeof nested === 'string' && nested.startsWith('0x')) return nested;
    } catch { /* 不是 JSON 就当作没有 revert data */ }
  }
  return undefined;
}

function isInsufficientFunds(error: unknown): boolean {
  const err = error as { code?: string; message?: string };
  if (err?.code === ethers.utils.Logger.errors.INSUFFICIENT_FUNDS) return true;
  return /insufficient funds|gas \* price \+ value/i.test(err?.message || '');
}

/** 在具名锁内执行；没有 Web Locks（非 secure context）时退回同处理程序内的排队。 */
function createLock(name: string) {
  let chain: Promise<unknown> = Promise.resolve();
  return function withLock<T>(run: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks?.request) return locks.request(name, run) as Promise<T>;
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };
}

export type ShadowSender = {
  address: string;
  send: (request: ShadowSendRequest) => Promise<ethers.providers.TransactionReceipt>;
  /** 把余额全部转回主钱包（扣掉这笔转账自己的 gas）。 */
  sweep: (to: string) => Promise<ethers.providers.TransactionReceipt>;
};

/**
 * 【补充说明】建立游戏钱包的送交易器。
 * @param iface 用来把 revert data 解成 error 名字，让 handler 判断「别人已经做过」。
 * @param fallbackBroadcast 公开 RPC 送不出去时的退路（主钱包 provider）。
 */
export function createShadowSender(params: {
  privateKey: string;
  chainId: number;
  rpc: ethers.providers.JsonRpcProvider;
  reader: ethers.providers.Provider;
  iface: ethers.utils.Interface;
  fallbackBroadcast?: (raw: string) => Promise<string>;
}): ShadowSender {
  const signer = new ethers.Wallet(params.privateKey);
  const withLock = createLock(`shadow-send:${params.chainId}:${signer.address.toLowerCase()}`);

  async function sendOnce(request: ShadowSendRequest): Promise<ethers.providers.TransactionReceipt> {
    const gasLimit = ethers.BigNumber.from(request.gasLimit);
    const value = ethers.BigNumber.from(request.value ?? 0);

    // ① 试算：回 revert 就不送，省下一笔注定失败的 gas。
    try {
      await params.rpc.call({ from: signer.address, to: request.to, data: request.data, value });
    } catch (error) {
      const data = revertData(error);
      if (data && data !== '0x') {
        let revert: { name: string; args: readonly unknown[] } | undefined;
        try {
          const parsed = params.iface.parseError(data);
          revert = { name: parsed.name, args: parsed.args };
        } catch { /* 不在 ABI 里的 error 就只带 data */ }
        throw new PreflightError(revert ? `preflight reverted: ${revert.name}` : 'preflight reverted', revert);
      }
      throw error;
    }

    const [nonce, gasPrice, feeData, balance] = await Promise.all([
      params.rpc.getTransactionCount(signer.address, 'pending'),
      readGasPrice(params.rpc),
      params.rpc.getFeeData(),
      params.rpc.getBalance(signer.address),
    ]);

    // ② 送出前先确认付得起，付不起就不重试（避免 nonce 卡住与无谓的 RPC 压力）。
    if (balance.lt(gasLimit.mul(gasPrice).add(value))) throw new InsufficientGasError();

    const base: ethers.providers.TransactionRequest = {
      to: request.to, data: request.data, value, gasLimit, nonce, chainId: params.chainId,
    };
    const tx: ethers.providers.TransactionRequest = feeData.maxFeePerGas && feeData.maxPriorityFeePerGas
      ? { ...base, type: 2, maxFeePerGas: feeData.maxFeePerGas, maxPriorityFeePerGas: feeData.maxPriorityFeePerGas }
      : { ...base, gasPrice };

    const raw = await signer.signTransaction(tx);
    let hash: string;
    try {
      hash = (await params.rpc.perform('sendTransaction', { signedTransaction: raw })) as string;
    } catch (error) {
      if (isInsufficientFunds(error)) throw new InsufficientGasError();
      // 公开 RPC 不通（CORS、https 页面上的 http RPC）才退回主钱包 provider。
      if (!params.fallbackBroadcast) throw error;
      hash = await params.fallbackBroadcast(raw);
    }

    const receipt = await params.reader.waitForTransaction(hash, 1, 180_000);
    if (!receipt) throw new Error('交易回执缺失');
    return receipt;
  }

  /** 转回主钱包：legacy 交易、刚好那个 gas price，余额归零。 */
  async function sweepOnce(to: string): Promise<ethers.providers.TransactionReceipt> {
    const gasLimit = ethers.BigNumber.from(21_000);
    const [nonce, gasPrice, balance] = await Promise.all([
      params.rpc.getTransactionCount(signer.address, 'pending'),
      readGasPrice(params.rpc),
      params.rpc.getBalance(signer.address),
    ]);
    const fee = gasLimit.mul(gasPrice);
    if (balance.lte(fee)) throw new InsufficientGasError('余额不足以支付转回主钱包的 gas');
    const raw = await signer.signTransaction({
      to, value: balance.sub(fee), gasLimit, gasPrice, nonce, chainId: params.chainId,
    });
    let hash: string;
    try {
      hash = (await params.rpc.perform('sendTransaction', { signedTransaction: raw })) as string;
    } catch (error) {
      if (isInsufficientFunds(error)) throw new InsufficientGasError();
      if (!params.fallbackBroadcast) throw error;
      hash = await params.fallbackBroadcast(raw);
    }
    const receipt = await params.reader.waitForTransaction(hash, 1, 180_000);
    if (!receipt) throw new Error('交易回执缺失');
    return receipt;
  }

  return {
    address: signer.address,
    // 多分页共用同一把游戏钱包：拿到锁才读 nonce、签、广播，等回执才放锁。
    send: request => withLock(() => sendOnce(request)),
    sweep: to => withLock(() => sweepOnce(to)),
  };
}
