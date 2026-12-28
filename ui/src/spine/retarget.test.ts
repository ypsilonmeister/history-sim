import { expect, it } from 'vitest';
import { retention } from '../../scripts/retarget-hold.ts';
import { decisions } from '../../scripts/measure-retarget.ts';
import { changes, compare, firstHold } from '../../scripts/summarize-retarget.ts';

it('同月に相手が二度替わっても翌月の判断は一度。終了済みと新規の工作を除く', () => {
  const active = { phase: 'active', actor: 'a', target_region: 'r', target_faction: 'c', agent: 'p',
    progress: 20, start_month: 0, months_active: 2 };
  const event = (id: string) => ({ kind: 'infiltration_retargeted', outcome: { infiltration_id: id } });
  const events = [event('i'), event('i'), event('j'), { kind: 'infiltration_started', outcome: { infiltration_id: 'k' } }];
  expect(decisions(events, { infiltrations: { i: active, j: { ...active, phase: 'aborted' }, k: active } })).toEqual(['i']);
});

it('完了しても領有が短い場合と、中断しても再着手で拘束が増す場合を数える', () => {
  const row = { months: 12, outcome: 'completed', region: 'r', holder: 'b', restart: 1, reuse: { region: 'r', delay: 1 },
    continued: { held: 2, defended: 3, all: 12, busy: 2 }, stopped: { held: 5, defended: 3, all: 11, busy: 4 } };
  expect(compare([row, { ...row, months: 11 }])).toEqual({ complete: 1, short: 1, outcomes: { completed: 1 },
    target: { more: 0, same: 0, less: 1, difference: -3 }, territory: { more: 1, same: 0, less: 0, difference: 1 },
    defender: { more: 0, same: 1, less: 0, difference: 0 }, busy: { more: 0, same: 0, less: 1, difference: -2 },
    restartImmediately: 1, restartLater: 0, reuseHere: 1, reuseElsewhere: 0 });
});

it('同じ合格数でも背骨、トレース、参照事実の入れ替わりを検出する', () => {
  expect(changes({ passed: ['a'], trace: ['b'], facts: ['c'] }, { passed: ['d'], trace: ['e'], facts: ['f'] }))
    .toEqual([{ field: 'passed', lost: ['a'], gained: ['d'] }, { field: 'trace', lost: ['b'], gained: ['e'] },
      { field: 'facts', lost: ['c'], gained: ['f'] }]);
});

it('同月の最終移譲から翌年の初回喪失までを数え、期間末の保持と区別する', () => {
  const get = { month: '1560-12', to: 'a', via: 'infiltration' };
  const loss = { month: '1561-02', to: 'b', via: 'campaign' };
  const log = [{ ...get, to: 'c' }, get, loss];
  expect(firstHold('a', '1560-11', ['a', 'a', 'b', 'a'], log)).toEqual({ acquired: get, lost: loss, months: 2 });
  expect(firstHold('a', '1560-11', ['a', 'a'], log)).toEqual({ acquired: get, lost: null, months: 2 });
  expect(firstHold('c', '1560-11', ['a', 'a', 'b'], log)).toBeNull();
});

it('取得月の喪失と期末打ち切りを分離し、相手別に件数の異なる群の喪失率を比べる', () => {
  const own = { actor: 'a', region: 'r', defender: 'b', retargeted: false, occupation: 'own', outcome: 'lost' } as const;
  const none = { ...own, occupation: 'none' } as const;
  const result = retention([own, { ...own, outcome: 'kept' }, none, { ...none, defender: 'c', outcome: 'kept' },
    { ...own, outcome: 'sameMonth' }, { ...own, outcome: 'short' }, { ...own, occupation: 'third' }]);
  expect(result).toEqual({ total: 7, sameMonth: 1, short: 1, own: { n: 2, lost: 1 }, none: { n: 2, lost: 1 },
    third: { n: 1, lost: 1 }, matched: { fewer: 1, tied: 0, more: 0 } });
});
