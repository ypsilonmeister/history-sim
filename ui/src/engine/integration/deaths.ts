/** 戦死率表。対象人物・理由・時期窓は参照データの death_from_battle 事実から取る。 */
import type { Runs } from './gates.ts';
import type { Reference, ReferenceFact } from './referenceFacts.ts';

/** 時期窓は事実自体になく、ref を辿った先の合戦にある。 */
function windowOf(fact: ReferenceFact, byId: Map<string, ReferenceFact>): [number, number] {
  const seen = new Set<string>();
  for (let f: ReferenceFact | undefined = fact; f && !seen.has(f.id); f = byId.get(f.ref ?? '')) {
    if (f.params.window) return f.params.window;
    seen.add(f.id);
  }
  throw new Error(`${fact.id}: no window along ref chain`);
}

export interface DeathRow {
  amplitude: number;
  scored_runs: number;
  window_death_runs: number;
  person_death_runs: number;
  battle_deaths: number;
  succession: number;
  succession_unknown: number;
  faction_extinct: number;
}

/** 不変条件違反で途中終了した run は、4軸の scored_runs と同じく除く。 */
export function deathTables(runs: Runs, reference: Reference) {
  const byId = new Map(reference.reference_facts.map((f) => [f.id, f]));
  return reference.reference_facts.filter((f) => f.check_type === 'death_from_battle').map((fact) => {
    const person: string = fact.params.person;
    const reasons: string[] = fact.params.reasons;
    const window = windowOf(fact, byId);
    const rows: DeathRow[] = [...runs].map(([amplitude, results]) => {
      const ok = results.filter((r) => !r.abortedOnInvariantViolation);
      const deaths = ok.map((r) => r.chronicle.filter((i) =>
        i.kind === 'person_died' && reasons.includes(i.outcome.reason as string)));
      const count = (kind: string) => ok.reduce((n, r) => n + r.chronicle.filter((i) => i.kind === kind).length, 0);
      return {
        amplitude,
        scored_runs: ok.length,
        window_death_runs: deaths.filter((d) => d.some((i) =>
          i.roles.person === person && window[0] <= i.month_index && i.month_index <= window[1])).length,
        person_death_runs: deaths.filter((d) => d.some((i) => i.roles.person === person)).length,
        battle_deaths: deaths.reduce((n, d) => n + d.length, 0),
        succession: count('succession'),
        succession_unknown: count('succession_unknown'),
        faction_extinct: count('faction_extinct'),
      };
    });
    return { fact_id: fact.id, person, reasons, window, rows };
  });
}
