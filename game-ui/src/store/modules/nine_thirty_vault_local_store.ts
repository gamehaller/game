import { defineStore } from 'pinia';
import type { NineThirtyVault } from '@/type';

const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_nine_thirty_vault_local_store`;

export const useNineThirtyVaultStore = defineStore(storeId, {
  state: () => ({ vaults: {} as Record<string, NineThirtyVault> }),
  actions: {
    set_item(name: 'vaults', data: Record<string, NineThirtyVault>) { this[name] = data; },
    update_item(values: { vaults?: Record<string, NineThirtyVault> }) {
      if (values.vaults !== undefined) this.set_item('vaults', values.vaults);
    },
  },
});
