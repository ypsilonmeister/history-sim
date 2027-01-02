import { describe, expect, it } from 'vitest';
import { nationalWorld } from '../data/worlds/national.ts';
import { startRun } from '../engine/integration/runner.ts';
import { withCorpsLog } from './corpsLog.ts';
import { runChunk } from './progressiveRun.ts';

describe('月ごとの方面軍の控え', () => {
  const { world } = nationalWorld();
  const start = () => startRun(world, { end: [1560, 12], enableNaming: false });

  it('一括でも分割でも、どの月もその月末の状態と同じで、計算の結果は変わらない', () => {
    const plain = start().finish();
    const whole = withCorpsLog(start()).finish();
    const steps = withCorpsLog(start());
    while (steps.through() < steps.last) {
      runChunk(steps, 0);
      // 途中の結果からも、計算済みの月まで読める
      expect(steps.partial().corpsLog!.has(steps.through())).toBe(true);
    }
    for (const run of [whole, steps.finish()]) {
      const months = [...run.corpsLog!.keys()];
      expect(months).toStrictEqual(Array.from({ length: run.last - run.first + 1 }, (_, i) => run.first + i));
      for (const month of months) expect(run.corpsLog!.get(month)).toStrictEqual(run.timeline.getStateAtMonth(month).theater_corps);
      for (const key of ['state', 'chronicle', 'decisionLog', 'rngCounters', 'stateHashes'] as const) expect(run[key]).toStrictEqual(plain[key]);
    }
    expect(Object.keys(whole.corpsLog!.get(whole.first)!).length).toBeGreaterThan(0);
  }, 60_000);
});
