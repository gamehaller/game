import {resolve} from 'node:path';
import {defineConfig} from 'vite';
import {createBaseConfig} from '@yingzhixiaoyi/vite-config';

const base = createBaseConfig({
  port: 5190,
  allowedHosts: ['.trycloudflare.com'],
  host: '0.0.0.0',
  title: '游戏大厅',
  enableCors: false,
});

export default defineConfig(({ mode }) => ({
  ...base,
  base: `./`,
  // 通用包（hall）不带任何 config.json：由部署平台的环境变数产生，或营运方自行放置；开发模式读 public/config.json。
  publicDir: mode === 'hall' ? false : resolve(__dirname, 'public'),
  resolve: {
    ...base.resolve,
    alias: {
      ...(base.resolve as { alias?: Record<string, string> })?.alias,
      '@': resolve(__dirname, 'src'),
    },
  },
}));
