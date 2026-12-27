import { expect, it } from 'vitest';
import { controlReversalDiagnostics, formatControlReversals } from './controlReversals.ts';

function diagnose(values: Record<string, (string | null)[]>) {
  const first = 1;
  const last = Math.max(0, ...Object.values(values).map(v => v.length - 1));
  return controlReversalDiagnostics({
    first, last, controller: (id, m) => values[id][Math.min(m, values[id].length - 1)],
  }, Object.keys(values));
}

it('開始直前の支配を含めて連続値を圧縮し、ABAB は2件、ABCA は0件', () => {
  const d = diagnose({
    omi_north: ['A', 'B', 'B', 'A', 'B'],
    shimotsuke: ['A', 'B', 'C', 'A', 'A'],
  });
  expect(d).toMatchObject({ regionCount: 2, n3bScopeRegionCount: 1, returns: 2, shortReturns: 2,
    inScopeReturns: 2, outOfScopeReturns: 0 });
  expect(d.regions[0].reversals).toEqual([
    { controller: 'A', interimController: 'B', lostMonth: 1, returnedMonth: 3, months: 2, n3bWarning: null },
    { controller: 'B', interimController: 'A', lostMonth: 3, returnedMonth: 4, months: 1, n3bWarning: null },
  ]);
});

it('短期は喪失月と復帰月の差12を含み、13を含まない', () => {
  const d = diagnose({
    omi_north: ['A', ...Array(12).fill('B'), 'A'],
    shimotsuke: ['A', ...Array(13).fill('B'), 'A'],
  });
  expect(d).toMatchObject({ returns: 2, shortReturns: 1, inScopeReturns: 1,
    outOfScopeReturns: 1, inScopeShortReturns: 1, outOfScopeShortReturns: 0 });
  expect(d.regions.map(r => r.reversals[0].months)).toEqual([12, 13]);
});

it('無支配から／無支配を経た往復も、それぞれ1件として数える（N3b と同じ比較）', () => {
  const d = diagnose({ sagami: ['A', null, 'A'], shimotsuke: [null, 'A', null] });
  expect(d).toMatchObject({ returns: 2, shortReturns: 2, outOfScopeReturns: 2, inScopeReturns: 0 });
  expect(d.regions.map(r => r.reversals[0].controller)).toEqual(['A', null]);
  expect(d.regions.map(r => r.reversals[0].interimController)).toEqual([null, 'A']);
});

it('対象外の区画も列挙し、一回の往復も集計する。地域の重複は数えない', () => {
  const d = controlReversalDiagnostics({
    first: 1, last: 2,
    controller: (r, m) => r === 'owari' ? 'A' : ['X', 'Y', 'X'][m],
  }, ['new_region', 'owari', 'new_region']);
  expect(d).toMatchObject({ regionCount: 2, n3bScopeRegionCount: 1, returns: 1, shortReturns: 1,
    inScopeReturns: 0, outOfScopeReturns: 1 });
  expect(d.regions.map(r => [r.region, r.n3bScope, r.returns])).toEqual([
    ['new_region', false, 1], ['owari', true, 0],
  ]);
  const md = formatControlReversals(d).join('\n');
  expect(md).toContain('| new_region | 対象外 | 1 | 1 | 未照合 | 未照合 |');
  expect(md).toContain('往復0件の 1 地域は表から省略。');
});

it('0件と地域なしを区別し、期間末の未復帰や同一値は往復にしない', () => {
  const d = diagnose({ owari: ['A', 'A', 'A'], new_region: ['A', 'B', 'B'] });
  expect(d).toMatchObject({ regionCount: 2, returns: 0, shortReturns: 0 });
  expect(formatControlReversals(d)).toContain('往復の該当なし（全地域0件）。');
  const empty = diagnose({});
  expect(empty).toMatchObject({ regionCount: 0, returns: 0, shortReturns: 0, regions: [] });
  expect(formatControlReversals(empty)).toContain('観測対象地域なし。');
});

it('対象内での1回の往復と実際の警告の有無を分け、警告は地域×月で重複除外する', () => {
  const values: Record<string, string[]> = {
    omi_north: ['A', 'B', 'A', 'B'],
    sagami: ['A', 'B', 'A', 'A'],
    mino: ['A', 'B', 'A', 'A'],
  };
  const d = controlReversalDiagnostics({
    first: 1, last: 3, controller: (id, m) => values[id][m],
  }, Object.keys(values), [
    { code: 'N3b', region: 'omi_north', month: 2 },
    { code: 'N3b', region: 'omi_north', month: 2 },
    { code: 'N3b', region: 'omi_north', month: 3 },
    { code: 'N1', region: 'mino', month: 2 },
  ]);
  expect(d).toMatchObject({ returns: 4, inScopeReturns: 3, outOfScopeReturns: 1,
    existingWarnings: { count: 2, overlap: 2, shortOverlap: 2, nonoverlap: 2, shortNonoverlap: 2, unmatchedWarnings: 0 } });
  expect(d.regions.map(r => [r.region, r.warningOverlap])).toEqual([['mino', 0], ['omi_north', 2], ['sagami', 0]]);
  expect(formatControlReversals(d).join('\n')).toContain('| 美濃 (mino) | 対象 | 1 | 1 | 0 | 1 |');
});

it('警告照合なしと警告0件を区別し、観測外の警告を明示する', () => {
  const o = { first: 1, last: 2, controller: () => 'A' };
  const unobserved = controlReversalDiagnostics(o, ['owari']);
  expect(unobserved.existingWarnings).toBeNull();
  expect(controlReversalDiagnostics(o, ['owari'], []).existingWarnings).toMatchObject({ count: 0, overlap: 0, nonoverlap: 0 });
  const unmatched = controlReversalDiagnostics(o, ['owari'], [{ code: 'N3b', region: 'owari', month: 2 }]);
  expect(unmatched.existingWarnings).toMatchObject({ count: 1, overlap: 0, unmatchedWarnings: 1 });
});

it('同月でも地域が異なれば独立の警告と往復として照合する', () => {
  const d = controlReversalDiagnostics({
    first: 1, last: 2, controller: (_id, m) => ['A', 'B', 'A'][m],
  }, ['omi_north', 'mino'], [
    { code: 'N3b', region: 'omi_north', month: 2 },
    { code: 'N3b', region: 'mino', month: 2 },
  ]);
  expect(d.existingWarnings).toMatchObject({ count: 2, overlap: 2, shortOverlap: 2, nonoverlap: 0 });
});
