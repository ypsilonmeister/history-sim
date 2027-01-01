/** 史料の日付の台帳（Issue #476、docs/decisions/2027-01-01_issue-476_source-dates.md）。 */
import { describe, expect, it } from 'vitest';
import ledger from '@data/national/sources/message_times.json';

const cases = ledger.cases as any[];
const sources = new Map((ledger.sources as any[]).map((s) => [s.id, s]));
const span = (day: number | number[]): [number, number] => (Array.isArray(day) ? [day[0], day[1]] : [day, day]);

/** 旧暦の1か月を29日または30日として、2つの日付の差を幅で求める。 */
function daysBetween(a: any, b: any): [number, number] {
  const months = b.year * 12 + b.month - (a.year * 12 + a.month);
  const [a0, a1] = span(a.day);
  const [b0, b1] = span(b.day);
  return [months * 29 - a1 + b0, months * 30 - a0 + b1];
}

describe('史料の日付の台帳（Issue #476）', () => {
  it('出典・根拠の種類・確度がそろい、推定には何から推したかがある', () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    const used = new Set<string>();
    for (const c of cases) {
      expect(new Set(c.points.map((p: any) => p.id)).size, c.id).toBe(c.points.length);
      for (const p of c.points) {
        const label = `${c.id}:${p.id}`;
        expect(Object.keys(ledger.meta.kinds), label).toContain(p.kind);
        expect(Object.keys(ledger.meta.bounds), label).toContain(p.date.bound);
        expect(['source', 'inference'], label).toContain(p.basis);
        expect(['confirmed', 'probable', 'possible', 'uncertain'], label).toContain(p.confidence);
        expect(Boolean(p.inferred_from), label).toBe(p.basis === 'inference');
        expect(p.date.bound === 'unknown', label).toBe(p.date.month === null);
        expect(p.source_ids.length, label).toBeGreaterThan(0);
        for (const id of p.source_ids) {
          expect(sources.has(id), `${label}:${id}`).toBe(true);
          used.add(id);
        }
      }
    }
    expect([...sources.keys()].filter((id) => !used.has(id))).toEqual([]);
  });

  it('日数は両端の日付から計算した幅と一致し、遅くともの日付を実測と呼ばない', () => {
    for (const c of cases) {
      for (const lag of c.lags) {
        const label = `${c.id}:${lag.from}-${lag.to}`;
        const [a, b] = [lag.from, lag.to].map((id) => c.points.find((p: any) => p.id === id));
        expect(lag.days, label).toEqual(daysBetween(a.date, b.date));
        expect(lag.days[0], label).toBeGreaterThanOrEqual(0);
        expect(Object.keys(ledger.meta.meanings), label).toContain(lag.meaning);
        if (lag.meaning === 'measured') {
          for (const p of [a, b]) expect(['on', 'about'], label).toContain(p.date.bound);
        }
      }
    }
  });
});
