import type { RpsPendingEntry, RpsVault, RpsVaultRound } from '@/type';
import { useRpsVaultStore } from '@/store';
import { getRpsChainId, getRpsRouterAddress } from './config';

/**
 * 【补充说明】剪刀石头布本地 seed vault（localStorage + Pinia 镜像）。
 *
 * 用途：保管 choice+seed，开牌时提交；清站点数据会导致无法 reveal。
 * 使用场景：开局/加入写交易前、对局详情 reveal、我的对局备份。
 * 使用说明：key 按 chainId + router + account 隔离；写失败须中止发交易。
 * 持久化介质：产品要求跨会话保留 seed，使用 localStorage（非 sessionStorage）。
 */

const STORAGE_KEY = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}:rps-vaults`;

/** 是否已从 localStorage 注水到 Pinia；避免空 vaults 被反复读盘。 */
let vaultsHydrated = false;

/** 空 vault 结构。 */
const emptyVault = (): RpsVault => ({ rounds: {}, pending: [] });

/** 规范化未知 JSON 为 RpsVault。 */
function normalizeVault(value: unknown): RpsVault {
  const data = value as Partial<RpsVault> | null;
  return {
    rounds: data?.rounds && typeof data.rounds === 'object' ? data.rounds : {},
    pending: Array.isArray(data?.pending) ? data.pending : [],
  };
}

/** 深拷贝 vault，避免调用方误改 store 引用。 */
function cloneVault(vault: RpsVault): RpsVault {
  return JSON.parse(JSON.stringify(vault)) as RpsVault;
}

/** 从 localStorage 读取全部账号 vault 映射。 */
function readPersistedVaults(): Record<string, RpsVault> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const values = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, normalizeVault(value)]));
  } catch {
    return {};
  }
}

/** 确保 Pinia 镜像已从 localStorage 注水（懒加载一次）。 */
function ensureVaultsHydrated(): Record<string, RpsVault> {
  const store = useRpsVaultStore();
  if (!vaultsHydrated) {
    store.set_item('vaults', readPersistedVaults());
    vaultsHydrated = true;
  }
  return store.vaults;
}

/**
 * 【补充说明】拼装当前账号的 vault storage key。
 */
export function rpsVaultKey(account: string): string {
  const router = getRpsRouterAddress().toLowerCase();
  const chainId = getRpsChainId();
  return `ssp_v2_vault:${chainId}:${router}:${account.toLowerCase()}`;
}

/**
 * 【补充说明】读取当前账号 vault；无数据返回空结构。
 */
export function loadRpsVault(account: string): RpsVault {
  const key = rpsVaultKey(account);
  const vaults = ensureVaultsHydrated();
  const cached = vaults[key];
  if (cached) return cloneVault(cached);

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const legacy = normalizeVault(JSON.parse(raw));
        try {
          saveRpsVaultByKey(key, legacy);
          window.localStorage.removeItem(key);
        } catch {
          // 中央持久化失败时保留旧数据，后续写入会明确报错。
        }
        return cloneVault(legacy);
      }
    } catch {
      // 无法解析旧数据时按空 vault 返回。
    }
  }

  return emptyVault();
}

/**
 * 【补充说明】按 key 持久化 vault；失败抛错，避免丢 seed 仍发交易。
 */
function saveRpsVaultByKey(key: string, value: RpsVault): void {
  const store = useRpsVaultStore();
  const current = ensureVaultsHydrated();
  const next = { ...current, [key]: normalizeVault(value) };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      throw new Error('无法写入浏览器存储，为避免遗失 seed 已中止。');
    }
  }
  store.set_item('vaults', next);
}

/**
 * 【补充说明】持久化 vault；失败抛错，避免丢 seed 仍发交易。
 */
export function saveRpsVault(account: string, vault: RpsVault): void {
  saveRpsVaultByKey(rpsVaultKey(account), vault);
}

/**
 * 【补充说明】向 pending 追加一条待确认对局（发交易前调用）。
 */
export function pushRpsPending(account: string, entry: RpsPendingEntry): void {
  const vault = loadRpsVault(account);
  vault.pending.push(entry);
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】按 commitment 更新 pending 的 txHash。
 */
export function attachRpsPendingTx(account: string, commitment: string, txHash: string): void {
  const vault = loadRpsVault(account);
  const pending = vault.pending.find(item => item.commitment.toLowerCase() === commitment.toLowerCase());
  if (pending) {
    pending.txHash = txHash;
    saveRpsVault(account, vault);
  }
}

/**
 * 【补充说明】删除 pending（用户拒签或交易失败且未上链押注时）。
 */
export function dropRpsPending(account: string, commitment: string): void {
  const vault = loadRpsVault(account);
  vault.pending = vault.pending.filter(item => item.commitment.toLowerCase() !== commitment.toLowerCase());
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】将 pending 转为正式 rounds[id]，并从 pending 移除。
 */
export function adoptRpsPending(account: string, commitment: string, roundId: string, createBlock?: number): void {
  const vault = loadRpsVault(account);
  const pending = vault.pending.find(item => item.commitment.toLowerCase() === commitment.toLowerCase());
  if (!pending) return;
  vault.rounds[String(roundId)] = {
    choice: pending.choice,
    seed: pending.seed,
    commitment: pending.commitment,
    token: pending.token,
    role: pending.kind,
    amountWei: pending.amountWei,
    amountDisplay: pending.amountDisplay,
    txHash: pending.txHash,
    at: pending.at,
    via: pending.via,
    ...(createBlock == null ? {} : { createBlock }),
  };
  vault.pending = vault.pending.filter(item => item !== pending);
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】补写开局区块号（从日志找回对局时用）。
 * 使用说明：庄家出拳取决于这个区块的 hash，没有它就无法验证，也不知道何时能开牌。
 */
export function setRpsRoundCreateBlock(account: string, roundId: string, createBlock: number): void {
  const vault = loadRpsVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round || round.createBlock === createBlock) return;
  round.createBlock = createBlock;
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】标记本机 seed 与链上 commitment 不符。
 * 使用说明：这局永远开不了牌（`CommitmentMismatch`），只能等逾时结算，不要再重试开牌。
 */
export function markRpsRoundBroken(account: string, roundId: string): void {
  const vault = loadRpsVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round || round.broken) return;
  round.broken = true;
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】读取某局本地记录（含 seed）；无则 null。
 */
export function getRpsVaultRound(account: string, roundId: string): RpsVaultRound | null {
  return loadRpsVault(account).rounds[String(roundId)] ?? null;
}

export function setRpsRoundRevealTxHash(account: string, roundId: string, hash?: string): void {
  const vault = loadRpsVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round) return;
  round.revealTxHash = hash;
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】标记对局已结束并写入 outcome / payout / 盈亏文案（记录列表用）。
 */
export function markRpsRoundFinished(
  account: string,
  roundId: string,
  outcome: number,
  params?: { payoutWei?: string; profitDisplay?: string; amountWei?: string; amountDisplay?: string },
): void {
  const vault = loadRpsVault(account);
  const round = vault.rounds[String(roundId)];
  if (!round) return;
  if (params?.amountWei && !round.amountWei) round.amountWei = params.amountWei;
  if (params?.amountDisplay && !round.amountDisplay) round.amountDisplay = params.amountDisplay;
  if (round.finished) {
    if (params?.payoutWei !== undefined) round.payoutWei = params.payoutWei;
    if (params?.profitDisplay !== undefined) round.profitDisplay = params.profitDisplay;
    saveRpsVault(account, vault);
    return;
  }
  round.finished = true;
  round.outcome = outcome as RpsVaultRound['outcome'];
  if (params?.payoutWei !== undefined) round.payoutWei = params.payoutWei;
  if (params?.profitDisplay !== undefined) round.profitDisplay = params.profitDisplay;
  saveRpsVault(account, vault);
}

/**
 * 【补充说明】导出备份 JSON（含 key 校验字段）。
 */
export function exportRpsVaultPayload(account: string): { key: string; data: RpsVault } {
  return { key: rpsVaultKey(account), data: loadRpsVault(account) };
}

/**
 * 【补充说明】导入备份；key 必须与当前账号/链/Router 一致。
 */
export function importRpsVaultPayload(
  account: string,
  payload: { key?: string; data?: Partial<RpsVault> },
): void {
  const expected = rpsVaultKey(account);
  if (!payload?.key || payload.key !== expected) {
    throw new Error('备份属于其他账号、链或 Router。');
  }
  const vault = loadRpsVault(account);
  if (!payload.data?.rounds || !Array.isArray(payload.data.pending)) throw new Error('备份文件格式无效');
  for (const row of [...Object.values(payload.data.rounds), ...payload.data.pending]) {
    if (!/^0x[0-9a-f]{64}$/i.test(row.seed) || !/^0x[0-9a-f]{64}$/i.test(row.commitment) || ![1, 2, 3].includes(row.choice)) throw new Error('备份 seed 或承诺格式无效');
  }
  for (const [id, row] of Object.entries(payload.data.rounds)) {
    if (vault.rounds[id] && vault.rounds[id]!.commitment !== row.commitment) throw new Error('备份与本机记录不一致');
    vault.rounds[id] = { ...row, ...vault.rounds[id] };
  }
  for (const pending of payload.data?.pending || []) {
    if (!vault.pending.some(item => item.commitment === pending.commitment)) {
      vault.pending.push(pending);
    }
  }
  saveRpsVault(account, vault);
}
