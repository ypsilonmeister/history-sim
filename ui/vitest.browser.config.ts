import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// L3 UI（Chromium）。state fixture を渡す部品テストだけ。<App /> で本物の世界を再生するものは src/integration
// vitest.config.ts を土台にすると include が連結され、node:child_process を使うテストが混ざる
export default mergeConfig(viteConfig, defineConfig({
  test: {
    include: ['src/engine/incident/browser.test.ts', 'src/**/*.browser.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', 'src/integration/**'],
    browser: { enabled: true, provider: playwright(), headless: true, instances: [{ browser: 'chromium' }] },
  },
}));
