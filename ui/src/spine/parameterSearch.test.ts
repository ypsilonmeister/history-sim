import { expect, it } from 'vitest';
import { parameterGrid } from './parameterGrid.ts';
import { analyzeSearch, windowGap, type Measurement } from './parameterSearch.ts';

function point(ids: string, offset: number | null = 1): Measurement {
  return {
    spine: ['A', 'B', 'C', 'D'].map(id => ({
      id, label: id, window: [10, 12], month: null, reasons: [], notes: [], inputs: [],
      required: id === 'B', offset: id === 'A' ? offset : null,
      status: ids.includes(id) ? '合格（発生）' : '不合格',
    })),
    trace: ['event'], facts: ['fact'],
  };
}

const grid = parameterGrid(['X=1', 'Y=1'], { X: 0, Y: 0 }, 4);

it('既定の合格と別の合格を相殺しない。単独で失い組み合わせで回復した場合も残す', () => {
  const report = analyzeSearch(grid, [point('A'), point('B'), point('AC'), point('AC')]);
  expect(report.rows.map(r => r.rank)).toEqual([3, null, 1, 1]);
  expect(report.rows[1]).toMatchObject({ gained: ['B'], lost: ['A'] });
  expect(report.rows[3].recovered).toEqual([1]);
  expect(report.best).toEqual([2, 3]);
  expect(report.never).toEqual(['D']);
  expect(report.rejectedOnly).toEqual(['B']);
  expect(report.rows[2].safe).toEqual([0, 3]);
  expect(report.rows[2].retained).toEqual([3]);
});

it('トレースと参照事実もIDで守り、入力による一致は合格に数えない', () => {
  const input = point('AB');
  input.spine[0].status = '入力による一致';
  const { rows, preserved } = analyzeSearch(grid, [
    point('A'), { ...point('AB'), trace: ['other'] }, { ...point('AB'), facts: ['other'] }, input,
  ]);
  expect(preserved).toBe(1);
  expect(rows.map(r => r.lost)).toEqual([[], ['trace/event'], ['fact/fact'], ['A']]);
});

it('必須、合格総数、固定したIDの時期差の絶対値合計の順。欠測で有利にならない', () => {
  const line = parameterGrid(['X=1,2,3,4,5'], { X: 0 }, 6);
  const { rows, timed } = analyzeSearch(line, [
    point('A', -3), point('ACD', 0), point('AB', 8), point('A', null), point('A', 2), point('A', 3),
  ]);
  expect(timed).toEqual(['A']);
  expect(rows.map(r => r.months)).toEqual([3, 0, 8, null, 2, 3]);
  expect(rows.map(r => r.rank)).toEqual([4, 2, 1, 6, 3, 4]);
  expect(rows[3].missing).toEqual(['A']);
});

it('時期の母数や近傍がなければ値を捏造しない。走行不足は拒む', () => {
  const one = parameterGrid(['X=0'], { X: 0 }, 1);
  const result = analyzeSearch(one, [point('B')]);
  expect(result.rows[0]).toMatchObject({ months: null, safe: [], retained: [], rank: 1 });
  expect(() => analyzeSearch(grid, [point('A')])).toThrow();
});

it('史実の基準月ではなく許容期間の端から測り、両端は期間内とする', () => {
  expect([7, 10, 11, 12, 14].map(month =>
    windowGap({ month, window: [10, 12], status: '不合格' }))).toEqual([-3, 0, 0, 0, 2]);
});

it('観測できなかった月や候補の記録を0か月の差にしない', () => {
  const data = [point('A'), point('A'), point('A'), point('A')];
  data[0].spine[1].reasons.push({ month: 11, reason: '候補（勝敗不一致）' });
  Object.assign(data[1].spine[1], { month: 10, status: '測れない' });
  Object.assign(data[2].spine[1], { month: 12, status: '打ち切り未達' });
  const { proximity, rows } = analyzeSearch(grid, data);
  expect(proximity[0]).toEqual({ id: 'B', distance: null, closest: [] });
  expect(rows.every(r => r.measurement.spine[1].windowGap === null)).toBe(true);
});

it('既存合格を失った最短点を除外し、同距離の早い点と遅い点を残す。順位は変えない', () => {
  const data = [point('A'), point('A'), point('A'), { ...point('A'), facts: [] }];
  [16, 9, 13, 11].forEach((month, i) => { data[i].spine[1].month = month; });
  data[2].spine.reverse();
  const { proximity, rows } = analyzeSearch(grid, data);
  expect(proximity[0]).toEqual({ id: 'B', distance: 1, closest: [1, 2] });
  expect(rows.map(r => r.rank)).toEqual([1, 1, 1, null]);
});

it('期間内でも保持を失えば不合格。同距離の合格点、入力による一致と区別する', () => {
  const data = [point('A'), point('A'), point('AB'), point('A')];
  for (const m of data.slice(1)) m.spine[1].month = 11;
  data[1].spine[1].reasons.push({ month: 13, reason: '保持の喪失' });
  data[3].spine[1].status = '入力による一致';
  data[3].spine[1].inputs.push('介入');
  const { proximity, rows, best } = analyzeSearch(grid, data);
  expect(proximity[0]).toEqual({ id: 'B', distance: 0, closest: [1, 2, 3] });
  expect(rows[1].measurement.spine[1]).toMatchObject({
    status: '不合格', windowGap: 0, reasons: [{ month: 13, reason: '保持の喪失' }],
  });
  expect(rows[3].measurement.spine[1].inputs).toEqual(['介入']);
  expect(best).toEqual([2]);
});
