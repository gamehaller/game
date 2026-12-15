import { useNineThirtyVaultStore } from '@/store';
import type { NineThirtyPending, NineThirtyVault, NineThirtyVaultRound } from '@/type';
import { ensureNineThirtyConfig, getNineThirtyRouterAddress } from './config';
import { getRuntimeChainId } from '@/web3/runtimeConfig';

const emptyVault = (): NineThirtyVault => ({ rounds: {}, pending: [] });
const clone = (vault: NineThirtyVault): NineThirtyVault => JSON.parse(JSON.stringify(vault)) as NineThirtyVault;
const normalize = (value: unknown): NineThirtyVault => {
  const data = value as Partial<NineThirtyVault> | null;
  return { rounds: data?.rounds && typeof data.rounds === 'object' ? data.rounds : {}, pending: Array.isArray(data?.pending) ? data.pending : [] };
};

export function nineThirtyVaultKey(account: string): string {
  return `nh_v2_vault:${getRuntimeChainId()}:${getNineThirtyRouterAddress().toLowerCase()}:${account.toLowerCase()}`;
}

export function loadNineThirtyVault(account: string): NineThirtyVault {
  const key = nineThirtyVaultKey(account);
  const store = useNineThirtyVaultStore();
  const cached = store.vaults[key];
  if (cached) return clone(cached);
  try {
    const raw = localStorage.getItem(key);
    const vault = raw ? normalize(JSON.parse(raw)) : emptyVault();
    store.set_item('vaults', { ...store.vaults, [key]: vault });
    return clone(vault);
  } catch {
    return emptyVault();
  }
}

function save(account: string, vault: NineThirtyVault): void {
  const key = nineThirtyVaultKey(account);
  const next = { ...useNineThirtyVaultStore().vaults, [key]: normalize(vault) };
  try {
    localStorage.setItem(key, JSON.stringify(vault));
  } catch {
    throw new Error('无法写入浏览器存储，为避免遗失 seed 已中止。');
  }
  useNineThirtyVaultStore().set_item('vaults', next);
}

export function pushNineThirtyPending(account: string, pending: NineThirtyPending): void {
  const vault = loadNineThirtyVault(account);
  vault.pending.push(pending);
  save(account, vault);
}

export function attachNineThirtyPendingTx(account: string, commitment: string, txHash: string): void {
  const vault = loadNineThirtyVault(account);
  const item = vault.pending.find((row) => row.commitment.toLowerCase() === commitment.toLowerCase());
  if (item) { item.txHash = txHash; save(account, vault); }
}

export function dropNineThirtyPending(account: string, commitment: string): void {
  const vault = loadNineThirtyVault(account);
  vault.pending = vault.pending.filter((row) => row.commitment.toLowerCase() !== commitment.toLowerCase());
  save(account, vault);
}

export function adoptNineThirtyPending(account: string, commitment: string, roundId: string, createBlock?: number): void {
  const vault = loadNineThirtyVault(account);
  const item = vault.pending.find((row) => row.commitment.toLowerCase() === commitment.toLowerCase());
  if (!item) return;
  vault.rounds[roundId] = {
    seed: item.seed,
    commitment: item.commitment,
    token: item.token,
    role: item.kind,
    amountWei: item.amountWei,
    depositWei: item.depositWei,
    amountDisplay: item.amountDisplay,
    txHash: item.txHash,
    at: item.at,
    ...(createBlock == null ? {} : { createBlock }),
  };
  vault.pending = vault.pending.filter((row) => row !== item);
  save(account, vault);
}

/**
 * 【补充说明】补写开局区块号（从日志找回对局时用）。
 * 使用说明：庄家的牌取决于这个区块的 hash，没有它既无法验证，也不知道何时能开牌。
 */
export function setNineThirtyRoundCreateBlock(account: string, roundId: string, createBlock: number): void {
  const vault = loadNineThirtyVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round || round.createBlock === createBlock) return;
  round.createBlock = createBlock;
  save(account, vault);
}

/**
 * 【补充说明】标记本机 seed 与链上 commitment 不符。
 * 使用说明：这局永远开不了牌（`CommitmentMismatch`），只能等逾时结算。
 */
export function markNineThirtyRoundBroken(account: string, roundId: string): void {
  const vault = loadNineThirtyVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round || round.broken) return;
  round.broken = true;
  save(account, vault);
}

export function getNineThirtyVaultRound(account: string, roundId: string): NineThirtyVaultRound | null {
  return loadNineThirtyVault(account).rounds[String(roundId)] || null;
}

/** 保存本账号本局最近一次开牌交易 hash，记录页据此链接到区块浏览器。 */
export function setNineThirtyRoundTxHash(account: string, roundId: string, txHash?: string): void {
  const vault = loadNineThirtyVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round) return;
  round.revealTxHash = txHash;
  save(account, vault);
}

export function markNineThirtyRoundFinished(account: string, roundId: string, outcome: number, data: Partial<NineThirtyVaultRound> = {}): void {
  const vault = loadNineThirtyVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round) return;
  Object.assign(round, data, { finished: true, outcome });
  save(account, vault);
}

export async function ensureNineThirtyVaultConfig(): Promise<void> {
  await ensureNineThirtyConfig();
}

export function exportNineThirtyVaultPayload(account: string) {
  return { key: nineThirtyVaultKey(account), data: loadNineThirtyVault(account) };
}

export function importNineThirtyVaultPayload(account: string, payload: { key?: string; data?: NineThirtyVault }): void {
  if (payload.key !== nineThirtyVaultKey(account) || !payload.data?.rounds || !Array.isArray(payload.data.pending)) throw new Error('备份属于其他账号、链或 Router，或文件格式无效');
  const current = loadNineThirtyVault(account);
  for (const row of [...Object.values(payload.data.rounds), ...payload.data.pending]) {
    if (!/^0x[0-9a-f]{64}$/i.test(row.seed) || !/^0x[0-9a-f]{64}$/i.test(row.commitment)) throw new Error('备份 seed 或承诺格式无效');
  }
  for (const [id, row] of Object.entries(payload.data.rounds)) {
    if (current.rounds[id] && current.rounds[id]!.commitment !== row.commitment) throw new Error('备份与本机记录不一致');
    current.rounds[id] = { ...row, ...current.rounds[id] };
  }
  for (const row of payload.data.pending) if (!current.pending.some(item => item.commitment === row.commitment)) current.pending.push(row);
  save(account, current);
}
