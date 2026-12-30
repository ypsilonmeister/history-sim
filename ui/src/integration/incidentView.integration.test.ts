/** 実データの無介入・手入れで作るカットイン（L4 統合）。部品としての cutInsFor は src/adapter/incidentView.test.ts。 */
import { describe, expect, it } from 'vitest';
import { cutInsFor } from '../adapter/incidentView.ts';
import type { Intervention } from '../engine/incident/index.ts';
import { toIndex } from '../engine/integration/runner.ts';
import { WORLD } from '../engine/integration/world.ts';
import { runWithNaming } from './realRuns.ts';

describe('cutInsFor', () => {
  it('実データ: 無介入は完全一致3件と部分一致2件、信長の統率30は部分一致と無名の大事件', () => {
    const all = (interventions: Intervention[]) => {
      const run = runWithNaming(WORLD, { interventions });
      return Array.from({ length: run.last - run.first + 1 }, (_, i) => cutInsFor(run, run.first + i)).flat();
    };
    // 無名の大事件は §11-51（e4-0.23）で1件減り、e4-0.46（攻囲・妻非戦闘の既定化）でさらに3件減った。完全一致・部分一致の件数は変わらない
    expect(all([]).map((c) => c.type)).toStrictEqual([
      'exact', 'exact', ...Array<string>(3).fill('unnamed'), 'partial', ...Array<string>(2).fill('unnamed'),
      'exact', ...Array<string>(2).fill('unnamed'), 'partial', 'unnamed',
    ]);
    const changed = all([{
      month_index: toIndex(WORLD.period.start), kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 30,
    }]);
    const partial = changed.filter((c) => c.type === 'partial');
    // 桶狭間の部分一致と、時期の遅れた義龍の死
    expect(partial).toHaveLength(2);
    expect(partial[0]).toMatchObject({ diffs: ['結果: 期待=今川義元の戦死 / 実測=生存'] });
    // 統率30でも織田は守りきるので静かな世界になる。統率0まで下げると最初の合戦が今川の勝ちになり、無名の大事件が出る（#51）
    expect(changed.some((c) => c.type === 'unnamed')).toBe(false);
    const collapsed = all([{
      month_index: toIndex(WORLD.period.start), kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 0,
    }]);
    expect(collapsed.some((c) => c.type === 'unnamed')).toBe(true);
  });
});
