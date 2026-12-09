import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// 速い層（L1 エンジン + L2 データ + L3 の node 部品）。実データの全走行（src/integration）とブラウザは含めない
export default mergeConfig(viteConfig, defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'src/integration/**', 'src/**/*.browser.test.ts'],
  },
}));
