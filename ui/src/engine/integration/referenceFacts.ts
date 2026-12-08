/** 未命名の年代記・状態と参照データの比較（engine/integration/reference_facts.py の移植）。 */
import type { Incident } from '../incident/index.ts';
import type { SeriesState } from './runner.ts';

export interface ReferenceFact {
  id: string;
  check_type: string;
  ref?: string;
  params: Record<string, any>;
}

export interface SeriesItem {
  id: string;
  window: number[];
  check_type: string;
  params: Record<string, any>;
  scored_in_fitting: boolean;
  verified: boolean;
  source_note: string;
}

export interface Reference {
  reference_facts: ReferenceFact[];
  historical_series: SeriesItem[];
}

function battles(chronicle: Incident[], params: Record<string, any>): Incident[] {
  const [start, end] = params.window;
  return chronicle.filter((i) => i.kind === 'battle' && start <= i.month_index && i.month_index <= end
    && i.region_id === params.region
    && ['attacker', 'defender'].every((k) => !(k in params) || i.roles[k] === params[k]));
}

/** {事実ID: 成否}。後の事実は ref で指した事実を満たすインシデントから因果で辿る。 */
export function checkReferenceFacts(chronicle: Incident[], reference: Reference): Record<string, boolean> {
  const found: Record<string, Incident[]> = {};
  const result: Record<string, boolean> = {};
  for (const fact of reference.reference_facts) {
    const { check_type: kind, params } = fact;
    const base = (fact.ref && found[fact.ref]) || [];
    const ids = new Set(base.map((i) => i.incident_id));
    const fromBase = (i: Incident) => i.causal_links.some((l) => ids.has(l));
    let hits: Incident[];
    if (kind === 'battle') hits = battles(chronicle, params);
    else if (kind === 'battle_outcome') hits = base.filter((i) => i.outcome.battle_outcome === params.equals);
    else if (kind === 'death_from_battle') {
      hits = chronicle.filter((i) => i.kind === 'person_died' && i.roles.person === params.person
        && params.reasons.includes(i.outcome.reason) && fromBase(i));
    } else if (kind === 'succession_after_death') {
      hits = chronicle.filter((i) => i.kind === 'succession' && i.roles.faction === params.faction
        && i.roles.successor === params.successor && fromBase(i));
    } else throw new Error(`unknown reference fact check_type: ${kind}`);
    found[fact.id] = hits;
    result[fact.id] = hits.length > 0;
  }
  return result;
}

export function holds(state: SeriesState, kind: string, params: Record<string, any>): boolean {
  if (kind === 'region_controller') return state.regions[params.region].controller === params.controller;
  if (kind === 'faction_head') return state.factions[params.faction].head === params.head;
  const person = state.persons[params.person];
  return person !== undefined && person.alive === params.alive;
}

/** 窓内で実行した月。 */
export const windowMonths = (seriesStates: Record<number, SeriesState>, [start, end]: number[]): number[] =>
  Object.keys(seriesStates).map(Number).filter((m) => start <= m && m <= end).sort((a, b) => a - b);

/**
 * 検証済みチェックポイントの達成度。状態の照合は窓内で成立した月の割合、
 * battle_in_region は窓内に発生すれば 1。実行期間が窓に重ならない項目は含めない。
 */
export function checkpointScores(
  chronicle: Incident[], seriesStates: Record<number, SeriesState>, reference: Reference,
): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const item of reference.historical_series) {
    if (!item.verified) continue;
    const months = windowMonths(seriesStates, item.window);
    if (!months.length) continue;
    if (item.check_type === 'battle_in_region') {
      scores[item.id] = battles(chronicle, { ...item.params, window: item.window }).length ? 1 : 0;
    } else {
      scores[item.id] = months.filter((m) => holds(seriesStates[m], item.check_type, item.params)).length / months.length;
    }
  }
  return scores;
}
