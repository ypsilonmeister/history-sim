import { describe, expect, it } from 'vitest';
import golden from './golden.json';
import { canonicalJson, GROUPS, type GroupName } from './producers.ts';

describe('golden の一覧', () => {
  it('golden.json の群とケースが過不足ない', () => {
    expect(Object.keys(golden.groups)).toStrictEqual(Object.keys(GROUPS));
    for (const group of Object.keys(GROUPS) as GroupName[]) {
      expect(GROUPS[group].map(([name]) => name), group).toStrictEqual(Object.keys(golden.groups[group]));
    }
  });

  it('正規化 JSON はキー順に依らず、float を扱い、非有限値を拒否する', () => {
    expect(canonicalJson({ b: 0.5, a: [{ d: 1, c: null }] })).toBe('{"a":[{"c":null,"d":1}],"b":0.5}');
    expect(() => canonicalJson({ a: NaN })).toThrow(RangeError);
  });
});
