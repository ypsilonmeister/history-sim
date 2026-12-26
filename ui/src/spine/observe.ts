import { worlds } from '../data/worlds.ts';
import { IncidentConfig, type ConfigValues, type State } from '../engine/incident/index.ts';
import { compareTuple } from '../engine/incident/pycompat.ts';
import { isStub } from '../engine/incident/state.ts';
import { checkReferenceFacts } from '../engine/integration/referenceFacts.ts';
import { runWithNaming, type IntegrationResult } from '../engine/integration/runner.ts';
import { assignTargets, type Assignment, type TraceTargets } from '../engine/integration/trace.ts';
import type { Incident, SpineObservation } from './score.ts';

export function battleTrace(entry: Assignment, chronicle: Incident[]) {
  if (!entry.passed || !entry.exact) return null;
  const battle = chronicle.find(i => i.kind === 'battle' && entry.incident_ids.includes(i.incident_id));
  if (!battle) throw new Error('exact の主事件（合戦）がありません');
  return { month: battle.month_index, incident_ids: entry.incident_ids,
    scheduled_dependency: entry.scheduled_dependency ?? false };
}

// 受け入れ期間より先の合戦はゲートの分母に入れず、背骨だけで照合する。
export function patternBattleTrace(run: IntegrationResult, id: string, targets: TraceTargets) {
  const pattern = targets.targets.find(t => t.event_id === id && t.tier === 'excluded')?.pattern_id;
  if (!pattern || run.abortedOnInvariantViolation || !run.namingReport) return null;
  const byId = new Map(run.chronicle.map(i => [i.incident_id, i]));
  const candidates = run.namingReport.matches.flatMap(match => {
    if (match.pattern_id !== pattern || match.status !== 'exact' || match.resolution_state !== 'accepted') return [];
    const battle = byId.get(match.primary_incident_id);
    if (battle?.kind !== 'battle' || [battle.roles.attacker, battle.roles.defender]
      .some(fid => typeof fid !== 'string' || isStub(run.state, fid))) return [];
    return [{ match, key: [battle.month_index, battle.incident_id, match.match_id], month: battle.month_index }];
  });
  const best = candidates.sort((a, b) => compareTuple(a.key, b.key))[0];
  if (!best) return null;
  const ids = best.match.candidate_incident_ids;
  // Set の挿入順に祖先をたどり、循環・重複を除く。
  const causes = new Set(ids);
  for (const cause of causes) {
    const incident = byId.get(cause);
    if (!incident) continue;
    if (incident.outcome.scheduled !== undefined) {
      return { month: best.month, incident_ids: ids, scheduled_dependency: true };
    }
    for (const parent of incident.causal_links) causes.add(parent);
  }
  return { month: best.month, incident_ids: ids, scheduled_dependency: false };
}

export function observe(run: IntegrationResult, assignments: Record<string, Assignment>,
  facts: Record<string, boolean>, traceTargets?: TraceTargets): SpineObservation {
  const { first, last, chronicle, seriesStates, timeline } = run;
  const initial = timeline.getStateAtMonth(first - 1);
  const state = (m: number) => m === first - 1 ? initial : seriesStates[m];
  // seriesStates には断絶の印も外交もない。各月の写しから必要な部分だけ残す。
  const diplomacy = new Map<number, typeof initial.relations>();
  const surviving = new Map<number, Set<string>>();
  for (let m = first - 1; m <= last; m++) {
    const s = m === first - 1 ? initial : timeline.getStateAtMonth(m);
    diplomacy.set(m, s.relations);
    surviving.set(m, new Set(Object.keys(s.factions).filter(id => s.factions[id].exists)));
  }
  return {
    first, last, chronicle,
    controller: (id, m) => state(m).regions[id].controller,
    head: (id, m) => state(m).factions[id].head,
    alive: (id, m) => state(m).persons[id].alive,
    factionExists: (id, m) => surviving.get(m)!.has(id),
    relation: (a, b, m) => diplomacy.get(m)!.find(r => r.between.includes(a) && r.between.includes(b))?.kind ?? null,
    trace: id => assignments[id] ? battleTrace(assignments[id], chronicle)
      : traceTargets ? patternBattleTrace(run, id, traceTargets) : null,
    referenceFact: id => facts[id],
  };
}

export function runNationalDetailed(
  layerC: boolean,
  layerA = false,
  world: State = worlds().national_1560.world,
  options: Partial<ConfigValues> = {},
) {
  const { registry, traceTargets, reference } = worlds().national_1560;
  const run = runWithNaming(world, {
    registry, worldSeed: 0, amplitude: 0, captureEveryMonth: true,
    config: new IncidentConfig({
      ...options,
      PROVISIONAL_VACANCY_CLOSED: layerC ? 1 : 0,
      ROUTE_PASSAGE_ENABLED: layerA ? 1 : 0,
    }),
  });
  // runWithNaming は既定で不変条件違反を送出する。
  const facts = checkReferenceFacts(run.chronicle, reference, m => run.timeline.getStateAtMonth(m));
  return {
    observation: observe(run, assignTargets(run, traceTargets), facts, traceTargets),
    decisionLog: run.decisionLog,
  };
}

export function runNational(layerC: boolean, layerA = false, options: Partial<ConfigValues> = {}): SpineObservation {
  return runNationalDetailed(layerC, layerA, undefined, options).observation;
}
