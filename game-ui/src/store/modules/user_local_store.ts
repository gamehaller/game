import { defineStore } from 'pinia';

/** 当前 niuniu 暂无中心化登录；预留独立用户仓，避免与钱包仓混用。 */
const storeId = `${import.meta.env.VITE_GLOB_APP_TITLE || 'niuniu'}_user_local_store`;

export const useUserStore = defineStore(storeId, {
  state: () => ({
    userInfo: null as unknown,
  }),
  actions: {
    set_item(name: 'userInfo', data: unknown) {
      this.userInfo = data;
    },
    update_item(values: { userInfo?: unknown }) {
      Object.assign(this.$state, values);
    },
  },
});
