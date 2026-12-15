/**
 * 【补充说明】构建后把环境变量写成 dist/config.json（Vercel 用）。
 * 使用说明：`pnpm build:hall` 最后一步自动执行。没设定任何 GAME_* 变数时只提醒、不写档
 * （Cloudflare 由 Worker 在执行时提供 config.json；手动部署可自行放一份）；设定有误时让构建失败。
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildGameConfig } from '../deploy/game-config.mjs';

try {
  const config = buildGameConfig(process.env);
  if (!config) {
    console.warn('[write-config] 没有 GAME_CONFIG 或 GAME_* 环境变数，不产生 dist/config.json；请在网站根目录另外放一份。');
  } else {
    writeFileSync(resolve('dist', 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
    console.log(`[write-config] 已写入 dist/config.json（chainId ${config.chainId}，${Object.keys(config.routersV2).length} 款游戏）`);
  }
} catch (error) {
  console.error(`[write-config] ${error.message}`);
  process.exit(1);
}
