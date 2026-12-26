import { describe, expect, it } from 'vitest';
import { worlds } from '../../data/worlds.ts';
import { historyDeviations } from './digest.ts';
import { runWithNaming } from './runner.ts';

describe('命名されなかった大事件の順位（Issue #306）', () => {
  it('全国版の手入れ0では、支配の変化が人物の病死と合戦より先に並ぶ', () => {
    const def = worlds().national_1560;
    const run = runWithNaming(def.world, { worldSeed: 0, amplitude: 0, registry: def.registry, captureStateHashes: false });
    const unnamed = historyDeviations(run, def.reference, def.registry, def.traceTargets)
      .filter((d) => d.title.startsWith('史実にない大事件'));
    expect(unnamed.slice(0, 4).every((d) => d.title.includes('の支配変化'))).toBe(true);
    // 重みは昇順で、同じ重みの中は月の順
    const order = unnamed.map((d) => [d.rank[1] as number, d.rank[2] as number]);
    expect(order).toStrictEqual([...order].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  }, 60_000); // 全国版を通しで1回実行するので、既定の5秒では CI で足りない
});
