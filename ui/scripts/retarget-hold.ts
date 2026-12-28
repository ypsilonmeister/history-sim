// #226 振幅20で見つかった取得直後の喪失を、別の振幅の全浸透完了で照合する。
import assert from 'node:assert/strict';
import { worlds } from '../src/data/worlds.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

type Case = { actor: string; region: string; defender: string | null; retargeted: boolean;
  occupation: 'own' | 'none' | 'third'; outcome: 'sameMonth' | 'short' | 'lost' | 'kept' };

function sample(amplitude: number, seed: number) {
  const run = runWithNaming(worlds().national_1560.world,
    { amplitude, worldSeed: seed, enableNaming: false, captureStateHashes: false });
  assert.deepEqual(run.invariantViolations, []);
  const changed = new Set(run.chronicle.filter(e => e.kind === 'infiltration_retargeted').map(e => e.outcome.infiltration_id));
  const done = run.chronicle.filter(e => e.kind === 'infiltration_completed');
  const cases = done.map(work => {
    const e = run.chronicle.find(i => i.kind === 'control_changed' && i.causal_links.includes(work.incident_id));
    const { region_id: region, month_index: m, roles: { actor, target_faction: defender } } = work;
    assert(typeof actor === 'string' && region && (defender === null || typeof defender === 'string'));
    assert(e && e.region_id === region && e.roles.attacker === actor && e.month_index === m && e.roles.defender === defender);
    const { occupier } = e.pre_state_ref;
    assert(occupier === null || typeof occupier === 'string');
    const owns = (month: number) => run.seriesStates[month].regions[region].controller === actor;
    return { seed, date: monthLabel(m), actor, region, defender, retargeted: changed.has(work.outcome.infiltration_id),
      occupation: occupier === actor ? 'own' : occupier === null ? 'none' : 'third',
      outcome: !owns(m) ? 'sameMonth' : m + 2 > run.last ? 'short' : owns(m + 1) && owns(m + 2) ? 'kept' : 'lost',
    } satisfies Case & { date: string; seed: number };
  });
  return cases;
}

export function retention(rows: Case[]) {
  const full = rows.filter(x => x.outcome === 'lost' || x.outcome === 'kept');
  const tally = (g: Case[], kind: Case['occupation']) => {
    const selected = g.filter(x => x.occupation === kind);
    return { n: selected.length, lost: selected.filter(x => x.outcome === 'lost').length };
  };
  const pairs = new Map<string, Case[]>();
  for (const x of full) {
    const key = JSON.stringify([x.actor, x.region, x.defender]);
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key)!.push(x);
  }
  const matched = { fewer: 0, tied: 0, more: 0 };
  for (const g of pairs.values()) {
    const a = tally(g, 'own'), b = tally(g, 'none');
    if (!a.n || !b.n) continue;
    const diff = a.lost * b.n - b.lost * a.n;
    matched[diff < 0 ? 'fewer' : diff > 0 ? 'more' : 'tied']++;
  }
  return { total: rows.length, sameMonth: rows.filter(x => x.outcome === 'sameMonth').length,
    short: rows.filter(x => x.outcome === 'short').length,
    own: tally(full, 'own'), none: tally(full, 'none'), third: tally(full, 'third'), matched };
}

export function main([arg]: string[]) {
  const amplitude = Number(arg);
  assert(amplitude === 10 || amplitude === 40);
  const rows = Array.from({ length: 20 }, (_, seed) => sample(amplitude, seed)).flat();
  const outside = rows.filter(r => r.region !== 'omi_north');
  console.log(JSON.stringify({ amplitude, total: retention(rows), outside: retention(outside),
    unchangedOutside: retention(outside.filter(r => !r.retargeted)), rows }));
}
