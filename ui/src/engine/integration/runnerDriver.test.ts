import { describe, expect, it, vi } from 'vitest';
import { canonicalStateHash, IncidentConfig, IncidentEngine, type EngineOptions, type State } from '../incident/index.ts';
import { twoSides } from '../../test-fixtures/twoSides.ts';
import { KEYFRAME_INTERVAL } from './keyframe.ts';
import { startRun, runWithNaming } from './runner.ts';

const shortWorld = (): State => {
  const world = twoSides();
  world.period.end = [1, 8]; // 6か月の通常キーフレーム間隔をまたぐ
  return world;
};

describe('月次ドライバー付き統合ランナー', () => {
  it('実処理の後の月末状態・ハッシュ・年代記を全月保存し、未計算の月を素の処理で補わない', () => {
    const world = shortWorld(), initial = structuredClone(world);
    const expected = new Map<number, State>();
    const engineOptions: EngineOptions = { worldSeed: 7, amplitude: 0, config: new IncidentConfig() };
    const createDriver = vi.fn((w: State, options: EngineOptions) => {
      const core = new IncidentEngine(w, options);
      return {
        core,
        stepMonth(idx: number) {
          core.stepMonth(idx);
          const event = core.ctx.emit('driver_probe', { regionId: 'r1', outcome: { month: idx } });
          core.ctx.set(event.state_diffs, 'regions', 'r1', 'devastation', 10 + idx % 10);
          expected.set(idx, structuredClone(core.state));
        },
      };
    });
    const configureEngine = vi.fn();
    const run = startRun(world, { ...engineOptions, enableNaming: false, createDriver, configureEngine });
    expect(createDriver).toHaveBeenCalledOnce();
    expect(createDriver).toHaveBeenCalledWith(world, { ...engineOptions, interventions: undefined });
    expect(configureEngine).toHaveBeenCalledWith(createDriver.mock.results[0].value.core);

    const before = run.partial();
    const timeline = before.timeline;
    expect(timeline.getStateAtMonth(run.first - 1)).toEqual(createDriver.mock.results[0].value.core.state);
    expect(() => timeline.getStateAtMonth(run.first)).toThrow(RangeError);
    while (run.step()) {
      const month = run.through();
      expect(timeline.getStateAtMonth(month)).toEqual(expected.get(month));
      expect(run.partial().chronicle.at(-1)).toMatchObject({ kind: 'driver_probe', month_index: month });
      if (month < run.last) expect(() => timeline.getStateAtMonth(month + 1)).toThrow(RangeError);
    }
    const result = run.finish();
    const months = [...expected.keys()];
    expect(months).toHaveLength(run.last - run.first + 1);
    // 順方向だけでなく、キャッシュにない過去月へ戻ってもドライバーの効果が消えない。
    for (const [month, state] of [...expected].reverse()) {
      expect(result.timeline.getStateAtMonth(month)).toEqual(state);
      expect(result.seriesStates[month].regions.r1.controller).toBe(state.regions.r1.controller);
    }
    expect([...result.timeline.keyframes.keys()]).toEqual([run.first - 1, ...months]);
    expect(result.stateHashes).toEqual([...expected.values()].map(canonicalStateHash));
    expect(result.chronicle.filter(e => e.kind === 'driver_probe').map(e => e.month_index)).toEqual(months);
    expect(before.chronicle).toEqual([]); // 途中経過は呼出時点の控え
    expect(result.state).toEqual(expected.get(run.last));
    expect(world).toEqual(initial);
  });

  it('ドライバーなしの月次・年代記・状態ハッシュ・キーフレーム間隔は従来のまま', () => {
    const world = shortWorld(), opts = { worldSeed: 7, amplitude: 0, enableNaming: false };
    const result = runWithNaming(world, opts);
    const direct = new IncidentEngine(world, opts);
    const expectedHashes: string[] = [];
    const expectedStates = new Map<number, State>();
    for (let month = result.first; month <= result.last; month++) {
      direct.stepMonth(month);
      expectedStates.set(month, structuredClone(direct.state));
      expectedHashes.push(canonicalStateHash(direct.state));
    }
    expect(result.state).toEqual(direct.state);
    expect(result.chronicle).toEqual(direct.chronicle);
    expect(result.decisionLog).toEqual(direct.decisionLog);
    expect(result.stateHashes).toEqual(expectedHashes);
    expect([...result.timeline.keyframes.keys()]).toEqual([
      result.first - 1, result.first - 1 + KEYFRAME_INTERVAL, result.last,
    ]);
    for (const [month, state] of expectedStates) expect(result.timeline.getStateAtMonth(month)).toEqual(state);
    const every = runWithNaming(world, { ...opts, captureEveryMonth: true });
    expect([...every.timeline.keyframes.keys()]).toEqual([result.first - 1, ...expectedStates.keys()]);
  });
});
