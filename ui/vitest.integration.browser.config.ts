import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// L4 統合（Chromium）。<App /> を通した本物の世界の再生
export default mergeConfig(viteConfig, defineConfig({
  test: {
    include: ['src/integration/**/*.integration.browser.test.tsx'],
    browser: { enabled: true, provider: playwright(), headless: true, instances: [{ browser: 'chromium' }] },
  },
}));
