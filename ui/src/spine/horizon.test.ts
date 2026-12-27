import { expect, it } from 'vitest';
import { compareControl, firstLaunches, summarize, type Campaign } from '../../scripts/horizon.ts';
import { twoSides } from '../test-fixtures/twoSides.ts';
import type { Incident } from '../engine/incident/index.ts';

const x: Campaign = { kind: 'invasion', actor: 'a', region: 'r2', month: 12 };
const initial = twoSides().regions;
const both = { r1: { controller: 'a' }, r2: { controller: 'a' } };
const exchanged = { r1: { controller: 'b' }, r2: { controller: 'a' } };

it('同じ月末支配に戻っても累積の差を残し、途中の再取得を数える', () => {
  const acted = [exchanged, exchanged, both, initial, both, initial];
  expect(compareControl(x, initial, acted, Array(6).fill(initial))).toEqual([
    { months: 6, immediate: 4, delayed: 0, target: 4, retained: -2, endpoint: 0 },
  ]);
});

it('短い期間と長い期間で領有月数の差が逆転し、期間未満は含めない', () => {
  const a = Array.from({ length: 35 }, (_, i) => i < 4 ? both : initial);
  const b = Array.from({ length: 35 }, (_, i) => i < 6 ? initial : both);
  const rows = compareControl(x, initial, a, b);
  expect(rows.map(r => [r.months, r.target])).toEqual([[6, 4], [12, -2]]);
  expect(() => compareControl(x, initial, a, [])).toThrow('不一致');
});

it('予定と奪回を外し、同じ目標の侵攻と浸透はそれぞれ最初の1件を採る', () => {
  const attack: Incident = {
    incident_id: 'i', month_index: 12, kind: 'invasion_launched', region_id: 'r2',
    campaign_id: 'c', roles: { attacker: 'a' }, causal_links: [], outcome: {},
    pre_state_ref: {}, state_diffs: [], rng_traces: [],
  };
  const log = [
    { ...attack, month_index: 10, outcome: { scheduled: 's' } },
    { ...attack, month_index: 11 }, attack, { ...attack, month_index: 13 },
    { ...attack, kind: 'infiltration_started', roles: { actor: 'a' }, month_index: 14 },
  ];
  expect(firstLaunches(log, m => m === 11 ? twoSides({ r2: { controller: 'a' } }) : twoSides()))
    .toEqual([x, { ...x, kind: 'infiltration', month: 14 }]);
});

it('観測期間をそろえ、逆転と同点、旧領の損失と獲得の併存を区別する', () => {
  const a = Array.from({ length: 36 }, (_, i) => i < 4 ? exchanged : initial);
  const b = Array.from({ length: 36 }, (_, i) => i < 6 ? initial : both);
  const rows = [[a, b], [a, a], [a.slice(0, 12), b.slice(0, 12)]].map(([actual, skipped]) =>
    ({ horizons: compareControl(x, initial, actual, skipped) }));
  const summary = summarize(rows);
  expect(summary).toMatchObject({ complete: 2, incomplete: 1, reversed: 1 });
  expect(summary.at[0]).toMatchObject({ gain: 1, tied: 1, loss: 0, homeLoss: 1, tradeoff: 1, hidden: 1 });
  expect(summary.at[2]).toMatchObject({ gain: 0, tied: 1, loss: 1, homeLoss: 1, tradeoff: 0 });
});
