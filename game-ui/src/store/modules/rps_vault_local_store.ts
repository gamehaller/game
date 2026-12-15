import { defineStore } from 'pinia';
import type { RpsVault } from '@/type';

const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_rps_vault_local_store`;

/**
 * 【补充说明】剪刀石头布 vault 内存镜像。
 * 用途：缓存按账号隔离的 rounds/pending；真正读写 localStorage 在 `web3/rps/vault.ts`。
 * 使用场景：开局/开牌/备份前由 vault 封装更新。
 * 使用说明：actions 仅 `set_item`/`update_item`；跨会话持久化是产品契约，保留 localStorage。
 */
export const useRpsVaultStore = defineStore(storeId, {
  state: () => ({
    /** 账号 vault 映射：key 见 `rpsVaultKey`。 */
    vaults: {} as Record<string, RpsVault>,
  }),
  actions: {
    set_item(name: 'vaults', data: Record<string, RpsVault>) {
      this[name] = data;
    },
    update_item(values: { vaults?: Record<string, RpsVault> }) {
      if (values.vaults !== undefined) this.set_item('vaults', values.vaults);
    },
  },
});
