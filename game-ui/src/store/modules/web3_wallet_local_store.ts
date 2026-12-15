import { defineStore } from 'pinia';

/**
 * 【补充说明】EVM 钱包连接态仓（与 user_local_store 分仓）。
 *
 * 用途：仅存 `walletAddress` / `paying`；不含 Login `userInfo`。
 * 使用场景：剪刀石头布连接钱包、写交易 paying；`wallet` hooks 写入。
 * 使用说明：业务判断「是否已连钱包」读本仓；「是否已登录」仍读 userInfo。
 */

const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_web3_wallet_local_store`;

export const useWeb3WalletStore = defineStore(storeId, {
  state: () => ({
    /** 当前注入钱包地址（小写）；null 表示未连接。 */
    walletAddress: null as string | null,
    /** 链上写交易进行中（开局/加入/开牌等）。 */
    paying: false,
  }),
  actions: {
    set_item(name: 'walletAddress' | 'paying', data: string | null | boolean) {
      if (name === 'walletAddress') this.walletAddress = data as string | null;
      if (name === 'paying') this.paying = Boolean(data);
    },
    update_item(values: { walletAddress?: string | null; paying?: boolean }) {
      Object.assign(this.$state, values);
    },
  },
});
