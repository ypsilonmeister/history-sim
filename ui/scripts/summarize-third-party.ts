import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

type Row = { actor: string; region: string; defender: string | null; resists: boolean; complete: boolean;
  route?: 'third' | 'own' | 'win' | 'open'; previous: string[]; third: boolean; pivotal: boolean; end?: string; delay?: number; held: number | null };
type Run = { seed: number; amplitude: number; rows: Row[] };

function outcomes(rows: Row[]) {
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const key = r.end ?? 'pending';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function breakdown(rows: Row[]) {
  const eligible = rows.filter(r => r.complete && r.resists);
  const group = (list: Row[]) => [true, false].map(prior => {
    const g = list.filter(r => !!r.previous.length === prior);
    const ended = g.filter(r => r.delay !== undefined && r.delay < 12);
    const successes = ended.filter(r => r.end === 'infiltration_completed');
    const routes = { third: 0, own: 0, win: 0, open: 0 };
    for (const r of successes) {
      assert(r.route && Object.hasOwn(routes, r.route));
      assert.equal(r.route === 'third', r.pivotal);
      routes[r.route]++;
    }
    return { prior, starts: g.length, outcomes: outcomes(ended), routes, completed: successes.length, third: successes.filter(r => r.third).length,
      pivotal: successes.filter(r => r.pivotal).length, censored: g.length - ended.length,
      held: g.reduce((total, r) => { assert(r.held !== null); return total + r.held; }, 0) };
  });
  const pairs = new Map<string, Row[]>();
  for (const row of eligible) {
    const id = JSON.stringify([row.actor, row.region, row.defender]);
    if (!pairs.has(id)) pairs.set(id, []);
    pairs.get(id)!.push(row);
  }
  const overlap = [...pairs].map(([id, g]) => ({ id, groups: group(g) }))
    .filter(r => r.groups.every(g => g.starts > 0));
  return { starts: rows.length, outcomes: outcomes(rows), completed: rows.filter(r => r.end === 'infiltration_completed').length,
    third: rows.filter(r => r.third).length, pivotal: rows.filter(r => r.pivotal).length,
    eligible: group(eligible), outsideNorth: group(eligible.filter(r => r.region !== 'omi_north')), overlap };
}

export function main(files: string[]) {
  const runs: Run[] = files.flatMap(file => readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)));
  const base = runs.filter(r => r.amplitude === 0);
  const spread = runs.filter(r => r.amplitude === 20).sort((a, b) => a.seed - b.seed);
  assert(runs.length === 21 && base.length === 1 && base[0].seed === 0 && spread.length === 20
    && spread.every((r, i) => r.seed === i), '振幅0を1件、振幅20をシード0〜19で指定する');
  console.log(JSON.stringify({ base: breakdown(base[0].rows), spread: breakdown(spread.flatMap(r => r.rows)) }, null, 2));
}
