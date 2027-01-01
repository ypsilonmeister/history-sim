import { describe, expect, it } from 'vitest';
import { main, minimalCause, parseUntil, shakeChanges, STATS } from '../../scripts/shake-spine.ts';

const stats = Object.fromEntries(STATS.map((s) => [s, 50]));

describe('能力値の揺らし', () => {
  it('人物の並びに依らず、同じシードで同じ変更を返し、幅を越えない', () => {
    const changes = shakeChanges({ b: { stats }, a: { stats } }, 5, 0);
    expect(shakeChanges({ a: { stats }, b: { stats } }, 5, 0)).toStrictEqual(changes);
    expect(shakeChanges({ a: { stats }, b: { stats } }, 5, 1)).not.toStrictEqual(changes);
    expect(changes.length).toBeGreaterThan(0);
    for (const c of changes) {
      expect(c.to).not.toBe(c.from);
      expect(Math.abs(c.to - c.from)).toBeLessThanOrEqual(5);
    }
  });

  it('値を1〜100に収め、元の能力値を書き換えない', () => {
    const persons = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`p${i}`, { stats: { valor: i % 2 ? 1 : 100 } }]));
    const before = structuredClone(persons);
    for (const c of shakeChanges(persons, 9, 3, ['valor'])) {
      expect(c.to).toBeGreaterThanOrEqual(1);
      expect(c.to).toBeLessThanOrEqual(100);
    }
    expect(persons).toStrictEqual(before);
  });

  it('組でだけ落ちる変更も、除けない最小の集合まで減らす', () => {
    const all = Array.from({ length: 100 }, (_, i) => i);
    expect(minimalCause(all, (s) => s.includes(37))).toStrictEqual([37]);
    expect(minimalCause(all, (s) => [3, 50, 99].every((x) => s.includes(x))).sort((a, b) => a - b)).toStrictEqual([3, 50, 99]);
    const either = minimalCause(all, (s) => s.includes(4) || (s.includes(10) && s.includes(90)));
    expect(either).toStrictEqual([4]);
    expect(() => minimalCause(all, () => false)).toThrow('落ちません');
  });

  it('誤った引数は走らせる前に止める', () => {
    expect(parseUntil('1560-06')).toStrictEqual([1560, 6]);
    for (const bad of ['1560-13', '1560', 'x']) expect(() => parseUntil(bad)).toThrow('YYYY-MM');
    for (const bad of [['--size', '0'], ['--seeds', '3:3'], ['--stats', 'luck']]) expect(() => main(bad)).toThrow();
  });
});
