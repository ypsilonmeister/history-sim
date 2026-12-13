/** 未命名の年代記・状態と参照データの比較（engine/integration/reference_facts.py の移植）。 */
import type { Incident, Intervention, State } from '../incident/index.ts';
import { effectiveAuthority } from '../incident/state.ts';
import { req } from '../incident/pycompat.ts';
import { pySum } from './pyformat.ts';
import type { SeriesState } from './runner.ts';

const monthOf = (year: number, month: number): number => year * 12 + month;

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

export interface CounterfactualSpec {
  seed: number;
  amplitude: number;
  immediate_month: number;
  secondary_month: number;
  interventions: Intervention[];
}

export interface Reference {
  meta: { unverified_items?: string[] };
  reference_facts: ReferenceFact[];
  historical_series: SeriesItem[];
  final_state: {
    /** 採点する月 [年, 月]。無ければ実行の最終月で採点する。範囲外の実行はエラー（DESIGN.md §11）。 */
    month?: [number, number];
    region_controllers?: Record<string, string | null>;
    faction_heads?: Record<string, string | null>;
    persons_alive?: Record<string, boolean>;
  };
  counterfactual_check: CounterfactualSpec;
}

// 目的関数に使ってよいのは状態の照合だけ（§11-12: 個別の出来事を直接の報酬にしない）
const STATE_CHECKS = ['region_controller', 'faction_head'];
const EVENT_CHECKS = ['battle_in_region', 'person_alive'];

export function validateReference(reference: Reference): Reference {
  for (const item of reference.historical_series) {
    const kind = item.check_type;
    if (![...STATE_CHECKS, ...EVENT_CHECKS].includes(kind)) throw new Error(`${item.id}: unknown check_type ${kind}`);
    if (item.scored_in_fitting && !STATE_CHECKS.includes(kind)) {
      throw new Error(`${item.id}: ${kind} must not be scored in fitting`);
    }
    if ('weight' in item) throw new Error(`${item.id}: per-item weight is not allowed`);
  }
  return reference;
}

function battles(chronicle: Incident[], params: Record<string, any>): Incident[] {
  const [start, end] = params.window;
  return chronicle.filter((i) => i.kind === 'battle' && start <= i.month_index && i.month_index <= end
    && i.region_id === params.region
    && ['attacker', 'defender'].every((k) => !(k in params) || i.roles[k] === params[k]));
}

type MonthState = (month: number) => State;

export function matchingAbdications(chronicle: Incident[], params: ReferenceFact['params'],
  getStateAtMonth: MonthState): Incident[] {
  const [start, end] = params.window;
  return chronicle.filter((incident) => {
    if (incident.kind !== 'abdication' || incident.month_index < start || incident.month_index > end
        || !['faction', 'predecessor', 'successor'].every((role) => incident.roles[role] === params[role])) return false;
    const state = getStateAtMonth(incident.month_index);
    const f = state.factions[params.faction];
    return f?.exists && f.status === 'active' && f.head === params.successor
      && effectiveAuthority(state, params.faction) === params.predecessor;
  });
}

/** {事実ID: 根拠となる事件}。後の事実は ref で指した事実を満たすインシデントから因果で辿る。 */
export function matchReferenceFacts(chronicle: Incident[], reference: Reference, getStateAtMonth?: MonthState): Record<string, Incident[]> {
  const found: Record<string, Incident[]> = {};
  for (const fact of reference.reference_facts) {
    const { check_type: kind, params } = fact;
    const base = (fact.ref && found[fact.ref]) || [];
    const ids = new Set(base.map((i) => i.incident_id));
    const fromBase = (i: Incident) => i.causal_links.some((l) => ids.has(l));
    let hits: Incident[];
    if (kind === 'control_changed') hits = chronicle.filter(i=>i.kind===kind && i.region_id===params.region
      && i.roles.attacker===params.attacker && i.roles.defender===params.defender
      && i.month_index>=params.window[0] && i.month_index<=params.window[1]);
    else if (kind === 'battle') hits = battles(chronicle, params);
    else if (kind === 'battle_outcome') hits = base.filter((i) => i.outcome.battle_outcome === params.equals);
    else if (kind === 'death_from_battle') {
      hits = chronicle.filter((i) => i.kind === 'person_died' && i.roles.person === params.person
        && params.reasons.includes(i.outcome.reason) && fromBase(i));
    } else if (kind === 'succession_after_death') {
      hits = chronicle.filter((i) => i.kind === 'succession' && i.roles.faction === params.faction
        && i.roles.successor === params.successor && fromBase(i));
    } else if (kind === 'authority_transfer_after_death') {
      hits = chronicle.filter((i) => i.kind === 'authority_transferred'
        && i.roles.faction === params.faction && i.roles.predecessor === params.predecessor
        && i.roles.successor === params.successor && fromBase(i));
    } else if (kind === 'abdication_with_authority') {
      if (!getStateAtMonth) throw new Error(`${fact.id}: month-end timeline is required`);
      hits = matchingAbdications(chronicle, params, getStateAtMonth);
    } else throw new Error(`unknown reference fact check_type: ${kind}`);
    found[fact.id] = hits;
  }
  return found;
}

export function checkReferenceFacts(chronicle: Incident[], reference: Reference, getStateAtMonth?: MonthState): Record<string, boolean> {
  return Object.fromEntries(Object.entries(matchReferenceFacts(chronicle, reference, getStateAtMonth))
    .map(([id, hits]) => [id, hits.length > 0]));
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

/** 状態チェックだけの均等平均。 */
export function seriesAlignment(
  chronicle: Incident[], seriesStates: Record<number, SeriesState>, reference: Reference,
): number {
  const scores = checkpointScores(chronicle, seriesStates, reference);
  const used = reference.historical_series
    .filter((i) => i.scored_in_fitting && STATE_CHECKS.includes(i.check_type) && Object.hasOwn(scores, i.id))
    .map((i) => scores[i.id]);
  return used.length ? pySum(used) / used.length : 0;
}

export interface FinalAlignment {
  score: number;
  region_controllers_rate: number | null;
  faction_heads_rate: number | null;
  persons_alive_rate: number | null;
}

export const FINAL_RATES = ['region_controllers_rate', 'faction_heads_rate', 'persons_alive_rate'] as const;

/** `final_state` を採点する月の状態。`month` が無ければ最終状態、実行範囲外ならエラー（黙って代替しない）。 */
export function scoringState(
  run: { state: SeriesState; seriesStates: Record<number, SeriesState>; first: number; last: number },
  reference: Reference,
): SeriesState {
  const month = reference.final_state.month;
  if (!month) return run.state;
  const idx = monthOf(month[0], month[1]);
  if (idx < run.first || idx > run.last || !Object.hasOwn(run.seriesStates, idx)) {
    throw new Error(`final_state.month ${month[0]}-${month[1]} is outside the run range`);
  }
  return run.seriesStates[idx];
}

/** 期末状態の一致率（全項目の均等平均）と 3 内訳。 */
export function finalStateAlignment(state: SeriesState, reference: Reference): FinalAlignment {
  const final = reference.final_state;
  const groups = [
    Object.entries(final.region_controllers ?? {}).map(([r, v]) => req(state.regions, r).controller === v),
    Object.entries(final.faction_heads ?? {}).map(([f, v]) => req(state.factions, f).head === v),
    Object.entries(final.persons_alive ?? {}).map(([p, v]) =>
      Object.hasOwn(state.persons, p) && state.persons[p].alive === v),
  ];
  const rate = (items: boolean[]) => (items.length ? pySum(items) / items.length : null);
  return {
    score: rate(groups.flat()) ?? 0,
    region_controllers_rate: rate(groups[0]),
    faction_heads_rate: rate(groups[1]),
    persons_alive_rate: rate(groups[2]),
  };
}
