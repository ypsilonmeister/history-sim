import { describe, expect, it } from 'vitest';
import { parseSettings } from '../../scripts/diff-runs.ts';
import { snapshot, type Snapshot, type SpineRow } from '../../scripts/diff-snapshot.ts';
import { decisionLines, eventChanges, firstStateDivergence, renderDiff } from './runDiff.ts';

const row = (id: string, passed: boolean): SpineRow =>
  ({ id, label: id, required: false, passed, status: passed ? '合格（発生）' : '不合格', month: null });

function side(controller: string, troops: number, spine: SpineRow[]): Snapshot {
  const month = (c: string) => ({ regions: { mino: c }, heads: {}, alive: {} });
  return {
    ruleVersion: 'v', seeds: [{ seed: 0, spine }], first: 100, labels: { mino: '美濃', saito: '斎藤', oda: '織田' },
    events: [{ incident_id: 'i1', kind: 'battle', month_index: 101, region_id: 'mino', roles: { attacker: 'oda' },
      outcome: { troops }, causal_links: [] }],
    decisions: { 101: [{ faction: 'oda', reason: 'invade', score: troops }] },
    months: [month('saito'), month('saito'), month(controller)],
  };
}

const render = (before: Snapshot, after: Snapshot) =>
  renderDiff({ world: 'w', limit: 5, beforeLabel: 'a', afterLabel: 'b', before, after });

describe('走行の比較', () => {
  const base = side('saito', 100, [row('s1', true), row('s2', false)]);
  const next = side('oda', 200, [row('s1', false), row('s2', false), row('s3', false)]);

  it('同じ走行は違いなし', () => {
    expect(eventChanges(base, base, base.labels)).toEqual([]);
    expect(firstStateDivergence(base, base)).toBeNull();
    expect(render(base, base)).toContain('出来事と月末の支配・当主・生死は同じです。');
  });

  it('分かれた月・判断・期末・背骨を出す', () => {
    expect(firstStateDivergence(base, next)).toBe(102);
    expect(eventChanges(base, next, base.labels)[0].line).toContain('troops: 100 → 200');
    expect(decisionLines(base, next, 101, base.labels)).toEqual(
      ['- 変更前 織田: reason="invade" score=100', '- 変更後 織田: reason="invade" score=200']);
    const report = render(base, next);
    expect(report).toContain('最初の違いは 8-05 です。');
    expect(report).toContain('- 支配 美濃: 斎藤 → 織田');
    expect(report).toContain('| s1 | s1 | 合格（発生） | 不合格 | 悪化 |');
    expect(report).toContain('| s3 | s3 | 項目なし | 不合格 | 項目追加 |');
  });

  it('設定の指定は JSON で、--set が --config に勝つ', () => {
    expect(parseSettings('{"A":1,"B":2}', ['B=3', 'T={"pass":0}'])).toEqual({ A: 1, B: 3, T: { pass: 0 } });
    expect(() => parseSettings(undefined, ['A'])).toThrow();
    expect(() => parseSettings(undefined, ['A=yes'])).toThrow();
  });

  it('実データを走らせて写しを取れる（同じ条件は同じ写し）', () => {
    const job = { world: 'okehazama_world', config: {}, amplitude: 0, seeds: [0] };
    const first = snapshot(job);
    expect(first.events.length).toBeGreaterThan(0);
    expect(first.months.length).toBeGreaterThan(0);
    expect(first.seeds[0].spine).toBeNull();
    expect(snapshot(job)).toEqual(first);
  });
});
