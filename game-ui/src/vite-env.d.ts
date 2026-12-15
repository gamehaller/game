/// <reference types="vite/client" />

/**
 * 【补充说明】Vite 注入的环境变量类型声明。
 * 使用场景：`import.meta.env.VITE_*` 的 TypeScript 提示。
 */
interface ImportMetaEnv {
  readonly VITE_GLOB_APP_TITLE: string;
  readonly VITE_PARTNER_SHARE_BASE_URL?: string;
  /** 合作平台名称：纯文字或按语系的 JSON。 */
  readonly VITE_PARTNER_SHARE_NAME?: string;
  readonly VITE_NIUNIU_RPC?: string;
  readonly VITE_NIUNIU_CHAIN_ID?: string;
  readonly VITE_NIUNIU_CHAIN_NAME?: string;
  readonly VITE_NIUNIU_SIMULATION_GAME?: string;
  readonly VITE_NIUNIU_REAL_GAME?: string;
  readonly VITE_NIUNIU_TEST_TOKEN?: string;
  readonly VITE_NIUNIU_TEST_TOKEN_DECIMALS?: string;
  readonly VITE_RPS_CHAIN_ID?: string;
  readonly VITE_RPS_RPC?: string;
  readonly VITE_RPS_CHAIN_NAME?: string;
  readonly VITE_RPS_ROUTER?: string;
  readonly VITE_RPS_NATIVE_SYMBOL?: string;
  readonly VITE_RPS_TOKENS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
