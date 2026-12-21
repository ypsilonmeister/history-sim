import { worlds } from '../data/worlds.ts';
import { IncidentConfig, type ConfigValues, type State } from '../engine/incident/index.ts';
import { checkReferenceFacts } from '../engine/integration/referenceFacts.ts';
import { runWithNaming, type IntegrationResult } from '../engine/integration/runner.ts';
import { assignTargets, type Assignment } from '../engine/integration/trace.ts';
import type { Incident, SpineObservation } from './score.ts';

export function battleTrace(entry: Assignment, chronicle: Incident[]) {
  if (!entry.passed || !entry.exact) return null;
  const battle = chronicle.find(i => i.kind === 'battle' && entry.incident_ids.includes(i.incident_id));
  if (!battle) throw new Error('exact の主事件（合戦）がありません');
  return { month: battle.month_index, incident_ids: entry.incident_ids,
    scheduled_dependency: entry.scheduled_dependency ?? false };
}

export function observe(run: IntegrationResult, assignments: Record<string, Assignment>,
  facts: Record<string, boolean>): SpineObservation {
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
    trace: id => battleTrace(assignments[id], chronicle),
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
    observation: observe(run, assignTargets(run, traceTargets), facts),
    decisionLog: run.decisionLog,
  };
}

export function runNational(layerC: boolean, layerA = false, options: Partial<ConfigValues> = {}): SpineObservation {
  return runNationalDetailed(layerC, layerA, undefined, options).observation;
}
