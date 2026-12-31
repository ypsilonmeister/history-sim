import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// 速い層（L1 エンジン + L2 データ + L3 の node 部品 + 全国版の芯 src/core）。
// 振幅を振った実データの走行（src/integration）とブラウザは含めない（Issue #162）
export default mergeConfig(viteConfig, defineConfig({
  test: {
    environment: 'node',
    isolate: false,
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'src/integration/**', 'src/**/*.browser.test.ts'],
  },
}));
