import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// L4 統合（node）。同一ワーカーでモジュールを共有し、realRuns.ts の memo で同じ実走行を 1 回にする
export default mergeConfig(viteConfig, defineConfig({
  test: {
    environment: 'node',
    include: ['src/integration/**/*.integration.test.ts'],
    isolate: false,
    fileParallelism: false,
    testTimeout: 120_000,
  },
}));
