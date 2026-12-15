/**
 * 【补充说明】游戏钱包私钥的 IndexedDB 保管（资料库 `shadow-wallet`）。
 *
 * 用途：依（主钱包地址, chainId）各存一把，五款游戏共用同一把。
 * 使用场景：`shadowWallet/index` 开启钱包、设置页导入备份。
 * 使用说明：用 IndexedDB 而非 localStorage，容量与结构化存取都较稳；读不到才要求签章。
 */

const DB_NAME = 'shadow-wallet';
const STORE = 'keys';
const DB_VERSION = 1;

/** 一把游戏钱包的持久化记录。 */
export type ShadowKeyRecord = {
  /** `<主钱包地址小写>:<chainId>`。 */
  id: string;
  privateKey: string;
  /** 由签章推导（可在其他装置还原）；false 表示随机私钥，仅限此装置。 */
  recoverable: boolean;
  createdAt: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('浏览器不支持 IndexedDB，无法保存游戏钱包'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('无法打开游戏钱包数据库'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('游戏钱包数据库读写失败'));
    });
  } finally {
    db.close();
  }
}

/** 拼出记录 key；同一位玩家在不同链上各有一把。 */
export function shadowKeyId(account: string, chainId: number): string {
  return `${account.toLowerCase()}:${chainId}`;
}

export async function readShadowKey(account: string, chainId: number): Promise<ShadowKeyRecord | null> {
  const record = await withStore<ShadowKeyRecord | undefined>('readonly', store => store.get(shadowKeyId(account, chainId)));
  return record && typeof record.privateKey === 'string' ? record : null;
}

export async function writeShadowKey(record: ShadowKeyRecord): Promise<void> {
  await withStore('readwrite', store => store.put(record) as IDBRequest<IDBValidKey>);
}

export async function deleteShadowKey(account: string, chainId: number): Promise<void> {
  await withStore('readwrite', store => store.delete(shadowKeyId(account, chainId)) as unknown as IDBRequest<undefined>);
}
