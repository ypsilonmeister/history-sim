import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

/**
 * CI で同時に走らせる組。環境変数 INTEGRATION_GROUP で選び、指定がなければ全ファイルを走らせる。
 * 残りはすべて rest に入るので、ファイルを足しても抜けない。realRuns.ts の走行を共有するファイルは rest にまとめる
 */
const GROUPS: Record<string, string[]> = {
  gates: ['gates', 'owari'],
  audit: ['decisionRngAudit', 'authority'],
  rest: [],
};
const files = (names: string[]) => names.map((name) => `src/integration/${name}.integration.test.ts`);
const group = process.env.INTEGRATION_GROUP;
if (group && !Object.hasOwn(GROUPS, group)) throw new Error(`unknown INTEGRATION_GROUP: ${group}`);

// L4 統合（node）。同一ワーカーでモジュールを共有し、realRuns.ts の memo で同じ実走行を 1 回にする
export default mergeConfig(viteConfig, defineConfig({
  test: {
    environment: 'node',
    include: group && group !== 'rest' ? files(GROUPS[group]) : ['src/integration/**/*.integration.test.ts'],
    exclude: [...configDefaults.exclude, ...(group === 'rest' ? files(Object.values(GROUPS).flat()) : [])],
    isolate: false,
    fileParallelism: false,
    testTimeout: 120_000,
  },
}));
