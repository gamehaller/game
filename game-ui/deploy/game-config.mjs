/**
 * 【补充说明】由环境变量组出游戏页的 config.json，给 Vercel 构建脚本与 Cloudflare Worker 共用。
 * 用途：营运方在部署平台填环境变量，不必改代码或手动上传 config.json。
 * 使用说明（二选一，GAME_CONFIG 优先）：
 *   - GAME_CONFIG：整份 config.json（部署页「GAME_CONFIG」那一行）。
 *   - 分项（与 smartcontracts 的 Go webserver 同名）：GAME_CHAIN_ID、GAME_RPC_URL、
 *     GAME_ROUTER_V2_<游戏>（如 GAME_ROUTER_V2_COIN）、GAME_TOKENS（逗号分隔地址，0x000…000 为原生币），
 *     以及选填的 GAME_CHAIN_NAME、GAME_NATIVE_SYMBOL、GAME_EXPLORER_URL、GAME_READ_RPC。
 * 纯 JS、不依赖 Node API，Worker 里也能直接用。
 */
export const GAME_KEYS = ['ssp', 'ninehalf', 'coin', 'lucky', 'dice', 'blackjack', 'paigow', 'fruit', 'niuniu', 'zhajinhua'];

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HTTP_URL = /^https?:\/\/[^/\s]+\S*$/i;

const text = value => (typeof value === 'string' ? value.trim() : '');

/** 有设定就回传 config 物件；完全没设定回传 null；设定有误丢出错误（讯息列出每一项问题）。 */
export function buildGameConfig(env) {
  const raw = text(env.GAME_CONFIG);
  let config;
  if (raw) {
    try {
      config = JSON.parse(raw);
    } catch (error) {
      throw new Error(`GAME_CONFIG 不是有效的 JSON：${error.message}`);
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('GAME_CONFIG 必须是 JSON 物件');
  } else {
    const routersV2 = {};
    for (const key of GAME_KEYS) {
      const value = text(env[`GAME_ROUTER_V2_${key.toUpperCase()}`]);
      if (value) routersV2[key] = value;
    }
    if (!text(env.GAME_CHAIN_ID) && !text(env.GAME_RPC_URL) && !Object.keys(routersV2).length) return null;
    config = {
      chainId: Number(text(env.GAME_CHAIN_ID)),
      rpcUrl: text(env.GAME_RPC_URL),
      routersV2,
      tokens: text(env.GAME_TOKENS).split(/[\s,]+/).filter(Boolean),
    };
    for (const [field, name] of [['chainName', 'GAME_CHAIN_NAME'], ['nativeSymbol', 'GAME_NATIVE_SYMBOL'], ['explorerUrl', 'GAME_EXPLORER_URL'], ['readRpc', 'GAME_READ_RPC']]) {
      if (text(env[name])) config[field] = text(env[name]);
    }
  }
  const problems = validateGameConfig(config);
  if (problems.length) throw new Error(`游戏设定有误：\n- ${problems.join('\n- ')}`);
  return config;
}

/** 只检查游戏页一定会用到的栏位；多出来的栏位照样保留。 */
export function validateGameConfig(config) {
  const problems = [];
  if (!Number.isSafeInteger(Number(config.chainId)) || Number(config.chainId) <= 0) problems.push('chainId 必须是正整数');
  if (!HTTP_URL.test(text(config.rpcUrl))) problems.push('rpcUrl 必须是 http(s) 网址（游戏钱包经由它送出开奖、领奖交易）');
  const routers = config.routersV2;
  if (!routers || typeof routers !== 'object' || !Object.keys(routers).length) problems.push('routersV2 至少要有一款游戏的 router 地址');
  else for (const [key, value] of Object.entries(routers)) if (!ADDRESS.test(text(value))) problems.push(`routersV2.${key} 不是有效地址`);
  if (config.tokens != null) {
    if (!Array.isArray(config.tokens)) problems.push('tokens 必须是阵列');
    else config.tokens.forEach((item, index) => {
      const address = typeof item === 'string' ? item : item?.address;
      if (!ADDRESS.test(text(address))) problems.push(`tokens[${index}] 不是有效地址`);
    });
  }
  if (config.explorerUrl != null && config.explorerUrl !== '' && !HTTP_URL.test(text(config.explorerUrl))) problems.push('explorerUrl 必须是 http(s) 网址');
  return problems;
}
