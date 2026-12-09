import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// vitest.config.ts を土台にすると include が連結され、node:child_process を使うテストが混ざる
export default mergeConfig(viteConfig, defineConfig({
  test: {
    include: [
      'src/engine/incident/browser.test.ts',
      'src/engine/integration/browser.test.ts',
      'src/components/IncidentViewer.browser.test.tsx',
      'src/components/IncidentShell.browser.test.tsx',
      'src/components/IncidentLayout.browser.test.tsx',
      'src/components/StubFaction.browser.test.tsx',
      'src/components/NationalViewer.browser.test.tsx',
    ],
    browser: { enabled: true, provider: playwright(), headless: true, instances: [{ browser: 'chromium' }] },
  },
}));
