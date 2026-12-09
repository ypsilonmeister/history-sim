/** 実データの無介入・手入れで作るカットイン（L4 統合）。部品としての cutInsFor は src/adapter/incidentView.test.ts。 */
import { describe, expect, it } from 'vitest';
import { cutInsFor } from '../adapter/incidentView.ts';
import type { Intervention } from '../engine/incident/index.ts';
import { toIndex } from '../engine/integration/runner.ts';
import { WORLD } from '../engine/integration/world.ts';
import { runWithNaming } from './realRuns.ts';

describe('cutInsFor', () => {
  it('実データ: 無介入は完全一致2件と部分一致3件、信長の統率30は部分一致と無名の大事件', () => {
    const all = (interventions: Intervention[]) => {
      const run = runWithNaming(WORLD, { interventions });
      return Array.from({ length: run.last - run.first + 1 }, (_, i) => cutInsFor(run, run.first + i)).flat();
    };
    expect(all([]).map((c) => c.type)).toStrictEqual([
      'exact', 'exact', 'unnamed', 'unnamed', 'unnamed', 'partial', ...Array<string>(4).fill('unnamed'),
      'partial', 'partial', ...Array<string>(4).fill('unnamed'),
    ]);
    const changed = all([{
      month_index: toIndex(WORLD.period.start), kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 30,
    }]);
    const partial = changed.filter((c) => c.type === 'partial');
    // 桶狭間の部分一致と、時期の遅れた義龍の死
    expect(partial).toHaveLength(2);
    expect(partial[0]).toMatchObject({ diffs: ['結果: 期待=今川義元の戦死 / 実測=生存'] });
    expect(changed.some((c) => c.type === 'unnamed')).toBe(true);
  });
});
