import { describe, expect, it } from 'vitest';
import { nationalWorld } from '../data/worlds/national.ts';
import { owariWorld } from '../data/worlds/owari.ts';
import { cutInsFor } from '../adapter/incidentView.ts';
import { runWithNaming, startRun } from '../engine/integration/runner.ts';
import { isNotifyMonth, runChunk } from './progressiveRun.ts';

/** 呼ぶたびに 10ms 進む時計。 */
const clock = () => { let t = 0; return () => (t += 10); };

describe.each([['全国版', nationalWorld], ['尾張版', owariWorld]])('分割実行（%s）', (_, world) => {
  const def = world();
  const options = { registry: def.registry, captureStateHashes: false } as const;
  let cachedWhole: ReturnType<typeof runWithNaming> | null = null;
  const getWhole = () => (cachedWhole ??= runWithNaming(def.world, options));

  it('区切って進めても一括実行と同じ結果になり、途中で年末ごとに知らせる', () => {
    const whole = getWhole();
    const steps = startRun(def.world, options);
    expect(steps.through()).toBe(steps.first - 1);
    const notified: number[] = [];
    while (steps.through() < steps.last) {
      const before = steps.through();
      const { through, notify } = runChunk(steps, 25, clock());
      expect(through).toBeGreaterThan(before);
      expect(through - before).toBeLessThanOrEqual(3);
      if (notify) notified.push(through);
      // 途中で経過を読んでも、結果は変わらない
      if (notify) steps.partial({ naming: true }).timeline.getStateAtMonth(through);
    }
    expect(notified).toEqual(Array.from({ length: steps.last - steps.first + 1 }, (__, i) => steps.first + i)
      .filter((m) => isNotifyMonth(m, steps.last)));
    const done = steps.finish();
    for (const key of ['state', 'chronicle', 'decisionLog', 'namingReport', 'diagnostics', 'rngCounters', 'seriesStates'] as const) {
      expect(done[key]).toEqual(whole[key]);
    }
    for (const month of [done.first - 1, done.first, done.first + 13, done.last]) {
      expect(done.timeline.getStateAtMonth(month)).toEqual(whole.timeline.getStateAtMonth(month));
    }
  }, 120_000);

  it('途中の年代記は、その月までの一括実行の年代記と一致する', () => {
    const whole = getWhole();
    const steps = startRun(def.world, options);
    for (let i = 0; i < 20; i += 1) steps.step();
    const part = steps.partial({ naming: true });
    expect(part.chronicle).toEqual(whole.chronicle.filter((i) => i.month_index <= steps.through()));
    expect(part.timeline.getStateAtMonth(steps.through())).toEqual(whole.timeline.getStateAtMonth(steps.through()));
    // 開始月のカットインは、途中の命名でも同じになる
    const keys = (run: typeof whole) => cutInsFor(run, run.first).map((c) => c.key);
    expect(keys(part)).toEqual(keys(whole));
  }, 120_000);
});
