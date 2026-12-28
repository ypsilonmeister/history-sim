import { expect, it } from 'vitest';
import { breakdown } from '../../scripts/summarize-third-party.ts';

const row = { actor: 'a', region: 'r', defender: 'b', previous: ['c'], resists: true, complete: true,
  route: 'third' as const, end: 'infiltration_completed', delay: 11, third: true, pivotal: true, held: 1 };

it('開始月を含む12か月で打ち切り、観測期間不足と区別する', () => {
  const s = breakdown([row, { ...row, delay: 12, held: 0 }, { ...row, complete: false, held: null }]);
  expect(s.starts).toBe(3);
  expect(s.eligible[0]).toMatchObject({ starts: 2, completed: 1, third: 1, pivotal: 1, censored: 1, held: 1 });
});

it('工作側・地域・相手が同じで、第三者の戦歴の有無が両方ある組だけを比較する', () => {
  const other = { ...row, previous: [], route: undefined, end: 'infiltration_resisted', third: false, pivotal: false, held: 0 };
  expect(breakdown([row, { ...other, defender: 'd' }]).overlap).toHaveLength(0);
  expect(breakdown([row, other]).overlap[0].groups.map(g => g.completed)).toEqual([1, 0]);
});

it('第三者の占領中でも自軍の勝利で抵抗を免れる場合は区別する', () => {
  const s = breakdown([row, { ...row, pivotal: false, route: 'win' }]);
  expect(s.eligible[0]).toMatchObject({ third: 2, pivotal: 1, routes: { win: 1, third: 1 } });
});
