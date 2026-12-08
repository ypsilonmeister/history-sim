/** Python 正本（engine/naming、無変更）の出力との一致を、テストのたびに Python を実行して確かめる。 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildRegistry, defaultRegistry, Namer, PatternValidationError, ratio4 } from './index.ts';

const script = fileURLToPath(new URL('../../../scripts/naming_oracle.py', import.meta.url));
const [CASES] = JSON.parse(execFileSync('python3', [script], {
  input: JSON.stringify([{ type: 'naming' }]), encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024,
})) as [any[]];

/** JSON を一度通して undefined を落とし、Python の出力と同じ形で比べる。 */
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

function registryOf(c: any) {
  if (!c.registry) return null;
  const built = buildRegistry(c.registry);
  // 分類評価の差し替えは、辞書と版を正本のままにしてパターンだけを替える
  return c.replaced_patterns ? { ...defaultRegistry(), patterns: built.patterns } : built;
}

describe('命名器の Python parity', () => {
  it('fixture と分類評価ケースが揃っている', () => {
    const ids = CASES.map((c) => c.id);
    for (const id of ['F01', 'F10', 'F15d-three', 'F15e-bridged-partial', 'F16', 'eval:positive-death']) {
      expect(ids).toContain(id);
    }
  });

  it.each(CASES.map((c) => [c.id, c]))('%s', (_id, c) => {
    const namer = new Namer(registryOf(c));
    const before = json([c.incidents, c.world]);
    expect(json(namer.evaluate(c.incidents, c.world))).toStrictEqual(c.report);
    expect([c.incidents, c.world]).toStrictEqual(before); // 入力を書き換えない
    // 入力順に依存しない
    expect(json(namer.evaluate([...c.incidents].reverse(), c.world))).toStrictEqual(c.report);
  });

  it('registry_version が一致する', () => {
    expect(defaultRegistry().registry_version).toBe(CASES.find((c) => c.id === 'F01').report.pattern_registry_version);
  });

  it('重複 ID と壊れた定義を拒否する', () => {
    const c = CASES.find((x) => x.id === 'F01');
    expect(() => new Namer().evaluate([c.incidents[0], c.incidents[0]], c.world)).toThrow(/duplicate/);
    expect(() => buildRegistry({ patterns: [{ pattern_id: 'x' }] })).toThrow(PatternValidationError);
  });

  it('確度の丸めは偶数丸め', () => {
    expect([ratio4(1, 32), ratio4(3, 32), ratio4(8, 9), ratio4(2, 3), ratio4(1, 1)])
      .toStrictEqual([0.0312, 0.0938, 0.8889, 0.6667, 1]);
  });
});
