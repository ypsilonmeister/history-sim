import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// L3 UI（Chromium）。state fixture を渡す部品テストと、短い fixture 世界（src/test-fixtures/worlds.ts）で <App /> を操作するテスト。
// 実データの全期間の再生と世界の結果の照合は L4 node（src/integration）
// vitest.config.ts を土台にすると include が連結され、node:child_process を使うテストが混ざる
export default mergeConfig(viteConfig, defineConfig({
  test: {
    include: ['src/engine/incident/browser.test.ts', 'src/**/*.browser.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', 'src/integration/**'],
    browser: { enabled: true, provider: playwright(), headless: true, instances: [{ browser: 'chromium' }] },
  },
}));
