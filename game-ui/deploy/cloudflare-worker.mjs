/**
 * 【补充说明】Cloudflare Workers 入口：只接管 /config.json，其余请求交给静态资源。
 * 用途：营运方在 Cloudflare 后台改 GAME_CONFIG（或 GAME_* 分项）后立即生效，不必重新构建。
 * 使用说明：wrangler.jsonc 的 assets.run_worker_first 只列 /config.json；设定有误回 503，游戏页显示「暂未开放」。
 */
import { buildGameConfig } from './game-config.mjs';

// 允许跨网域读取：营运后台的「游戏页设定」可输入本站网址读回目前设定（内容本来就公开）。
const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' };

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/config.json') return env.ASSETS.fetch(request);
    try {
      const config = buildGameConfig(env);
      if (!config) return new Response(JSON.stringify({ error: '尚未设定 GAME_CONFIG' }), { status: 503, headers });
      return new Response(JSON.stringify(config), { headers });
    } catch (error) {
      return new Response(JSON.stringify({ error: error.message }), { status: 503, headers });
    }
  },
};
