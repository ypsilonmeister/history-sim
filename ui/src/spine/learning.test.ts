import { it, expect } from 'vitest';
import { scores } from '../../scripts/summarize-learning.ts';
import { predict } from '../../scripts/measure-learning.ts';

const trial = { actor: 'a', commander: 'c', region: 'r', start: 1, resolved: 1,
  victory: true, occupied: false, held: true };

it('出兵月の合戦や、先に出兵して未決着の経験は使わない', () => {
  const rows = predict([trial, { ...trial, start: 2, resolved: 5, occupied: true, held: false },
    { ...trial, start: 3, resolved: 3 }, { ...trial, start: 3, resolved: 4 }]);
  expect(rows).toHaveLength(3);
  for (const row of rows) expect(row).toMatchObject({
    experience: 1, personalWin: 2 / 3, personalOccupation: 1 / 3, afterHeld: true,
  });
  expect(rows.map(r => r.first)).toEqual([true, false, false]);
});

it('家や指揮官が違う経験は全軍の比較値だけに使う', () => {
  const rows = predict([trial, { ...trial, commander: 'd', victory: false, held: false },
    { ...trial, actor: 'b', occupied: true, held: false }, { ...trial, start: 2, resolved: 2 }]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ experience: 1, generalWin: 3 / 5, generalOccupation: 2 / 5 });
});

it('野戦勝利を占領の予測に流用した誤差を区別し、空の群を0点にしない', () => {
  const rows = predict([trial, { ...trial, start: 2, resolved: 2 }]);
  const s = scores(rows);
  expect(s.winError).toBeCloseTo(1 / 9);
  expect(s.transferError).toBeCloseTo(4 / 9);
  expect(s.occupationError).toBeCloseTo(1 / 9);
  expect(() => scores([])).toThrow('観測なし');
});

it('直前の一勝の誤認では、それ以前の失敗を成功に変えない', () => {
  const rows = predict([trial, { ...trial, start: 2, resolved: 2 }, { ...trial, start: 3, resolved: 3 }]);
  const s = scores(rows.slice(1));
  expect(s.latestOnlyError).toBeCloseTo(1 / 4);
  expect(s.transferError).toBeCloseTo(9 / 16);
  expect(s.occupationError).toBeCloseTo(1 / 16);
});
