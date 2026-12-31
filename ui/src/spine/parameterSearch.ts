import type { parameterGrid } from './parameterGrid.ts';
import type { Row } from './score.ts';

type Grid = ReturnType<typeof parameterGrid>;
export interface Measurement {
  spine: Pick<Row, 'id' | 'status' | 'required' | 'offset'>[];
  trace: string[];
  facts: string[];
}

function passes(m: Measurement) {
  const spine = m.spine.filter(x => x.status === '合格（発生）');
  const ids = [...spine.map(x => x.id), ...m.trace.map(x => 'trace/' + x), ...m.facts.map(x => 'fact/' + x)];
  return { ids, passed: spine.length, required: spine.filter(x => x.required).length };
}

const minus = (a: string[], b: string[]) => a.filter(id => !b.includes(id));

/** 既定で合格した項目を固定する。時期の欠測は0か月として扱わない。 */
export function analyzeSearch(grid: Grid, measurements: Measurement[]) {
  if (measurements.length !== grid.points.length || !measurements.length) throw new Error('探索点と計測結果の件数が不一致');
  const all = measurements.map(passes);
  const baseline = all[0].ids;
  const timed = measurements[0].spine.filter(x => baseline.includes(x.id) && x.offset !== null).map(x => x.id);
  const lost = all.map(x => minus(baseline, x.ids));
  const rows = grid.points.map(({ settings, neighbors }, index) => {
    const measurement = measurements[index];
    const { ids, required, passed } = all[index];
    const offsets = new Map(measurement.spine.map(x => [x.id, x.offset]));
    const missing = timed.filter(id => offsets.get(id) == null);
    const months = missing.length || !timed.length ? null : timed.reduce((n, id) => n + Math.abs(offsets.get(id)!), 0);
    const safe = neighbors.filter(j => !lost[j].length);
    const retained = safe.filter(j => !minus(ids, all[j].ids).length);
    // その組み合わせに含まれる単独変更のうち、単独では既存合格を失ったもの。
    const recovered = !lost[index].length && Object.keys(settings).length > 1
      ? grid.points.flatMap((p, j) => {
        const keys = Object.keys(p.settings);
        return keys.length === 1 && p.settings[keys[0]] === settings[keys[0]] && lost[j].length ? [j] : [];
      }) : [];
    return {
      index, settings, measurement, required, passed, months, missing, gained: minus(ids, baseline), lost: lost[index],
      neighbors, safe, retained, recovered, rank: null as number | null,
    };
  });
  type Result = typeof rows[number];
  const compare = (a: Result, b: Result) => b.required - a.required || b.passed - a.passed
    || (a.months === null || b.months === null ? Number(a.months === null) - Number(b.months === null) : a.months - b.months);
  const eligible = rows.filter(r => !r.lost.length).sort(compare);
  eligible.forEach((row, i) => {
    row.rank = i && compare(row, eligible[i - 1]) === 0 ? eligible[i - 1].rank : i + 1;
  });
  const remaining = measurements[0].spine.map(x => x.id).filter(id => !baseline.includes(id));
  const never = remaining.filter(id => !all.some(x => x.ids.includes(id)));
  const rejectedOnly = remaining.filter(id => !never.includes(id) && !eligible.some(r => r.gained.includes(id)));
  return { rows, timed, never, rejectedOnly, preserved: eligible.length, best: eligible.filter(r => r.rank === 1).map(r => r.index) };
}
