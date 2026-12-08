/** 命名器の回帰検出（golden）。 */
import { describe, expect, it } from 'vitest';
import golden from '../golden/golden.json';
import { digest, NAMING } from '../golden/producers.ts';
import { buildRegistry, defaultRegistry, Namer, PatternValidationError, ratio4 } from './index.ts';

const expected = golden.groups.naming as Record<string, string>;

describe('命名器の golden', () => {
  it('fixture と分類評価ケースが揃っている', () => {
    const ids = NAMING.map((c) => c.id);
    for (const id of ['F01', 'F10', 'F15d-three', 'F15e-bridged-partial', 'F16', 'eval:positive-death']) {
      expect(ids).toContain(id);
    }
  });

  it.each(NAMING.map((c) => [c.id, c] as const))('%s', (id, c) => {
    const namer = new Namer(c.registry());
    const before = structuredClone([c.incidents, c.world]);
    expect(digest(namer.evaluate(c.incidents, c.world))).toBe(expected[id]);
    expect([c.incidents, c.world]).toStrictEqual(before); // 入力を書き換えない
    // 入力順に依存しない
    expect(digest(namer.evaluate([...c.incidents].reverse(), c.world))).toBe(expected[id]);
  });

  it('報告はレジストリの版を持つ', () => {
    const c = NAMING.find((x) => x.id === 'F01')!;
    expect(new Namer().evaluate(c.incidents, c.world).pattern_registry_version).toBe(defaultRegistry().registry_version);
  });

  it('重複 ID と壊れた定義を拒否する', () => {
    const c = NAMING.find((x) => x.id === 'F01')!;
    expect(() => new Namer().evaluate([c.incidents[0], c.incidents[0]], c.world)).toThrow(/duplicate/);
    expect(() => buildRegistry({ patterns: [{ pattern_id: 'x' }] })).toThrow(PatternValidationError);
  });

  it('確度の丸めは偶数丸め', () => {
    expect([ratio4(1, 32), ratio4(3, 32), ratio4(8, 9), ratio4(2, 3), ratio4(1, 1)])
      .toStrictEqual([0.0312, 0.0938, 0.8889, 0.6667, 1]);
  });
});
