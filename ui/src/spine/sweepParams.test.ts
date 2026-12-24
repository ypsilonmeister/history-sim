import { describe, expect, it } from 'vitest';
import { expandInput, merge, rankRows, resolveConfig, type Metrics, type SweepRow } from '../../scripts/sweep-params.ts';

const metrics = (over: Partial<Metrics>): Metrics => ({
  passed: 9, total: 24, required: 2, requiredTotal: 7, spine13: true, spine01: true,
  facts: 6, factsTotal: 6, unhistorical: 100, headDeaths: [], ...over,
});
const row = (index: number, m: Metrics | null): SweepRow => ({ index, overrides: {}, metrics: m });

describe('パラメータースイープ', () => {
  it('直積と列挙を展開し、先頭に現行既定を置く', () => {
    expect(expandInput({ grid: { A: [1, 2], B: [{ x: 1 }, { x: 2 }] } })).toStrictEqual(
      [{}, { A: 1, B: { x: 1 } }, { A: 1, B: { x: 2 } }, { A: 2, B: { x: 1 } }, { A: 2, B: { x: 2 } }]);
    expect(expandInput([{ A: 1 }])).toStrictEqual([{}, { A: 1 }]);
    for (const bad of [[], [1], {}, { grid: { A: [] } }, { grid: {}, points: [] }]) expect(() => expandInput(bad)).toThrow();
  });

  it('表は書いた欄だけを重ね、綴り違いと型違いを拒否する', () => {
    expect(resolveConfig({ CROSSING_DEFENSE: { pass: 0 } })).toStrictEqual({ CROSSING_DEFENSE: { none: 0, river: 10, pass: 0 } });
    expect(resolveConfig({ ROUTE_TROOP_CAP: { highway: 900 } }).ROUTE_TROOP_CAP).toMatchObject({ highway: 900, mountain_road: 600 });
    expect(resolveConfig({ ROUTE_TROOP_CAP: { mountain_road: null } }).ROUTE_TROOP_CAP).toMatchObject({ highway: null, mountain_road: null });
    for (const bad of [{ NOPE: 1 }, { CROSSING_DEFENSE: { bridge: 1 } }, { CROSSING_DEFENSE: 10 },
      { COMMANDER_DEATH_RISK: '700' }, { COMMANDER_DEATH_RISK: null }, { FORAGE_ENABLED: 2 }]) {
      expect(() => resolveConfig(bad)).toThrow();
    }
  });

  it('spine-13、spine-01、必須、背骨、大事件の順に並べ、同点は同順位、測定失敗は最後', () => {
    const rows = [
      row(0, null),
      row(1, metrics({ spine13: false, passed: 24, required: 7, unhistorical: 0 })),
      row(2, metrics({ spine01: false, passed: 20, required: 7 })),
      row(3, metrics({ passed: 12, required: 2 })),
      row(4, metrics({ passed: 9, required: 3 })),
      row(5, metrics({ passed: 12, required: 2, unhistorical: 99 })),
      row(6, metrics({ passed: 12, required: 2 })),
    ];
    expect(rankRows(rows).map((r) => [r.rank, r.row.index])).toStrictEqual([[1, 4], [2, 5], [3, 3], [3, 6], [5, 2], [6, 1], [7, 0]]);
  });

  it('分割の結果は、全点がちょうど1回そろうときだけ結合する', () => {
    const conditions = { world: 'w', rule_version: 'v', seed: 0, amplitude: 0, fingerprints: {}, points: [{}, { A: 1 }] };
    const [a, b] = [0, 1].map((i) => ({ conditions, rows: [row(i, metrics({}))] }));
    expect(merge([b, a]).rows.map((r) => r.index)).toStrictEqual([0, 1]);
    expect(() => merge([a])).toThrow(/exactly once/);
    expect(() => merge([a, a, b])).toThrow(/exactly once/);
    expect(() => merge([a, { ...b, conditions: { ...conditions, rule_version: 'x' } }])).toThrow(/conditions/);
  });
});
