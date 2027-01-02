/** 数値表記・分類性能・入力検証（実データを走らせない L1）。実走行を伴う計測は src/integration/measure.integration.test.ts。 */
import { describe, expect, it } from 'vitest';
import { evaluateClassification } from '../naming/metrics.ts';
import { fitParameters, type FitOptions } from './fitting.ts';
import { evaluateFourAxes, parseNamingEvalCases } from './gates.ts';
import { fixed4, floatRepr, pyRepr, pySum, signed4 } from './pyformat.ts';
import { REFERENCE } from './okehazamaReference.ts';
import { WORLD } from './world.ts';


describe('Python と同じ数値表記', () => {
  it('和は補償加算、4桁は偶数丸め、float の repr', () => {
    expect(pySum(Array(10).fill(0.1))).toBe(1);
    expect([fixed4(0.03125), fixed4(0.09375), fixed4(-0.03125), fixed4(1 / 3), fixed4(-0)])
      .toStrictEqual(['0.0312', '0.0938', '-0.0312', '0.3333', '-0.0000']);
    expect([signed4(0), signed4(-0.5), signed4(0.5)]).toStrictEqual(['+0.0000', '-0.5000', '+0.5000']);
    expect([floatRepr(1), floatRepr(0), floatRepr(0.05), floatRepr(1e-5), floatRepr(1.5e-7)])
      .toStrictEqual(['1.0', '0.0', '0.05', '1e-05', '1.5e-07']);
    expect(pyRepr({ tp: 1, precision: 1, ok: true, none: null, list: ['a'] }, (k) => k === 'precision'))
      .toBe("{'tp': 1, 'precision': 1.0, 'ok': True, 'none': None, 'list': ['a']}");
  });
});

describe('分類性能', () => {
  it('ゼロ分母は undefined、未知のステータスは拒否', () => {
    expect(evaluateClassification([['x', 'non_match', 'non_match']]).exact)
      .toStrictEqual({ tp: 0, fp: 0, fn: 0, precision: 'undefined', recall: 'undefined' });
    expect(() => evaluateClassification([['x', 'exact', 'other' as 'exact']])).toThrow(/unknown status/);
  });

  it('評価ケースの読込は不正な分類と by_month のキーを拒否する', () => {
    const base = { id: 'c', category: 'positive', world_ref: { pre_state_snapshots: { by_month: { 18725: {} } } } };
    expect(parseNamingEvalCases({ cases: [base] })).toHaveLength(1);
    expect(() => parseNamingEvalCases({ cases: [{ ...base, category: 'x' }] })).toThrow(/unknown category/);
    expect(() => parseNamingEvalCases({
      cases: [{ ...base, world_ref: { post_state_snapshots: { by_month: { may: {} } } } }],
    })).toThrow(/by_month key/);
  });
});

describe('4軸ゲート', () => {
  it('空の seeds / amplitudes は拒否する', () => {
    expect(() => evaluateFourAxes(WORLD, REFERENCE, { seeds: [] })).toThrow(/must not be empty/);
  });
});

describe('フィッティング', () => {
  const fit = (options: FitOptions = {}) => fitParameters(WORLD, REFERENCE, {
    searchSpace: { COMMANDER_DEATH_RISK: [600, 650] }, trainSeeds: [0], evalSeeds: [1], amplitudes: [0, 40],
    ...options,
  });
  it('不正な入力を拒否する', () => {
    const bad: FitOptions[] = [
      { searchSpace: { ADULT_AGE: [15] } }, { searchSpace: { COMMANDER_DEATH_RISK: [] } },
      { searchSpace: { COMMANDER_DEATH_RISK: [-1] } }, { trainSeeds: [1] }, { evalSeeds: [] },
      { mode: 'random' }, { weights: { series: -1 } }, { weights: { other: 1 } as never },
    ];
    for (const options of bad) expect(() => fit(options)).toThrow();
  });

});
