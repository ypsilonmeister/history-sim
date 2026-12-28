import { expect, it } from 'vitest';
import { compareSeeds } from '../../scripts/summarize-foresight.ts';

const base = { passed: ['a', 'b'], trace: ['t'], facts: ['f'], launches: 3 };
const pairs = Array.from({ length: 20 }, (_, seed) => ({ seed, base, damage: base }));
const first = pairs.slice(0, 5);
const extended = pairs.slice(5);
const spread = first.map(() => base);

it('先頭5件は疲弊込みの結果を使い、合格数が等しい入れ替わりも拾う', () => {
  const recovery = [{ mode: 'damage', spread: spread.map((r, seed) => seed === 2
    ? { ...r, passed: ['b', 'c'], launches: 1 } : r) }];
  expect(compareSeeds(first, recovery, [...extended].reverse())).toEqual({
    seeds: 20, changedLaunches: [2], differences: [{ seed: 2, field: 'passed', lost: ['a'], gained: ['c'] }],
  });
});

it('比較に欠けた走行や重複したシードを混ぜない', () => {
  const recovery = [{ mode: 'damage', spread }];
  expect(() => compareSeeds(first, [], extended)).toThrow('シード0〜4');
  expect(() => compareSeeds(first, recovery, extended.slice(1))).toThrow('シード0〜19');
  expect(() => compareSeeds(first, recovery, [...extended.slice(1), extended[1]])).toThrow('シード0〜19');
});
