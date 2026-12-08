/**
 * 3値述語評価器（engine/naming/predicates.py の移植）。欠測は violated にも satisfied にも倒さず
 * indeterminate にする。入力は書き換えない。
 */
import { compareStr } from '../incident/pycompat.ts';
import { byIncidentId, clearlyOutsideChain, monthResolved, precisionOf, traceCauses } from './composite.ts';
import {
  INDETERMINATE, SATISFIED, VIOLATED, type EntityKind, type HistoryPattern, type NamingIncident,
  type Params, type PatternDictionaries, type Predicate, type Verdict, type WorldRef,
} from './schema.ts';

// engine/incident の FRIENDLY_KINDS に events.json の "peace" を加えた集合
export const FRIENDLY_RELATION_KINDS: ReadonlySet<string> = new Set(['alliance', 'subordinate', 'truce', 'peace']);

type Dict = Record<string, any>;
const get = (obj: Dict | null | undefined, key: string): any =>
  (obj && Object.hasOwn(obj, key) ? obj[key] : undefined);
/** Python の `if x:`（空の dict は偽）。 */
const nonEmpty = (obj: unknown): obj is Dict => typeof obj === 'object' && obj !== null && Object.keys(obj).length > 0;
const isNone = (v: unknown): v is null | undefined => v === null || v === undefined;

/** 1回の evaluate で使う索引と合成済み辞書。 */
export class EvaluationContext {
  readonly byId = new Map<string, NamingIncident>();
  readonly aliases: Record<string, Dict>;
  readonly hierarchy: Dict;
  readonly incidents: readonly NamingIncident[];
  readonly world: WorldRef;

  constructor(incidents: readonly NamingIncident[], world: WorldRef, dictionaries: PatternDictionaries) {
    this.incidents = incidents;
    this.world = world;
    for (const incident of incidents) {
      const id = incident.incident_id;
      if (this.byId.has(id)) throw new Error(`duplicate incident_id: ${id}`);
      this.byId.set(id, incident);
    }
    const overrides: Dict = world.aliases || {};
    this.aliases = Object.fromEntries(Object.entries(dictionaries.aliases)
      .map(([kind, table]) => [kind, { ...table, ...(overrides[kind] || {}) }]));
    const merged: Dict = { ...dictionaries.geography_hierarchy, ...(world.geography_hierarchy || {}) };
    this.hierarchy = Object.fromEntries(Object.entries(merged)
      .map(([c, p]) => [this.canon('regions', c), this.canon('regions', p as string)]));
  }

  canon(kind: EntityKind, value: string): string {
    return get(this.aliases[kind], value) ?? value;
  }

  /** キーを canonical ID にした写し。衝突時は canonical 表記の項目を優先する。 */
  canonKeys(kind: EntityKind, mapping: Dict | null | undefined): Dict {
    const rank = (k: string) => (this.canon(kind, k) === k ? 1 : 0);
    const items = Object.entries(mapping || {}).sort(([a], [b]) => rank(a) - rank(b) || compareStr(a, b));
    return Object.fromEntries(items.map(([k, v]) => [this.canon(kind, k), v]));
  }

  personOf(incident: NamingIncident): string | null {
    const value = incident.roles?.person;
    return isNone(value) || Array.isArray(value) ? null : this.canon('persons', value);
  }

  ancestors(region: string): string[] {
    const found = [region];
    for (;;) {
      const parent = get(this.hierarchy, found[found.length - 1]);
      if (isNone(parent) || found.includes(parent)) return found;
      found.push(parent);
    }
  }
}

/** [verdict, expected, observed, detail, missing_fields] */
export type Evaluation = [Verdict, unknown, unknown, string, string[]];

const result = (verdict: Verdict, expected: unknown, observed: unknown, detail = '', missing: string[] = []): Evaluation =>
  [verdict, expected, observed, detail, [...new Set(missing)].sort(compareStr)];

const combine = (verdicts: Verdict[], order: Verdict[]): Verdict => order.find((v) => verdicts.includes(v))!;

type Evaluator = (
  ctx: EvaluationContext, params: Params, primary: NamingIncident, dependents: NamingIncident[], pattern: HistoryPattern,
) => Evaluation;

const incidentKind: Evaluator = (_ctx, params, primary) => {
  const observed = primary.kind ?? null;
  if (observed === null) return result(INDETERMINATE, params.kind, null, '', ['kind']);
  return result(observed === params.kind ? SATISFIED : VIOLATED, params.kind, observed);
};

const partyRole: Evaluator = (ctx, params, primary) => {
  const { role, entity } = params;
  const expected = ctx.canon(entity, params.equals);
  const raw = get(primary.roles, role);
  if (isNone(raw)) return result(INDETERMINATE, expected, null, `${role} is unknown`, [`roles.${role}`]);
  const observed = ctx.canon(entity, raw);
  return result(observed === expected ? SATISFIED : VIOLATED, expected, observed);
};

/** 順序を無視した集合一致。 */
const partySet: Evaluator = (ctx, params, primary) => {
  const { role, entity } = params;
  const canonSet = (values: string[]) => [...new Set(values.map((v) => ctx.canon(entity, v)))].sort(compareStr);
  const expected = canonSet(params.equals);
  const raw: unknown = get(primary.roles, role);
  const values = isNone(raw) ? [] : [raw].flat();
  if (!values.length || values.some(isNone)) {
    return result(INDETERMINATE, expected, null, `${role} is unknown`, [`roles.${role}`]);
  }
  const observed = canonSet(values as string[]);
  const same = observed.length === expected.length && observed.every((v, i) => v === expected[i]);
  return result(same ? SATISFIED : VIOLATED, expected, observed);
};

const location: Evaluator = (ctx, params, primary) => {
  const exact = new Set<string>((params.exact_regions as string[]).map((r) => ctx.canon('regions', r)));
  const hops: number = params.allow_neighbor_hops;
  const expected = { exact_regions: [...exact].sort(compareStr), allow_neighbor_hops: hops };
  const observed = [primary.region_id, ...(primary.route_regions || [])]
    .filter((r): r is string => !isNone(r)).map((r) => ctx.canon('regions', r));
  if (!observed.length) return result(INDETERMINATE, expected, observed, 'no region', ['region_id']);
  const inside = (r: string) => ctx.ancestors(r).some((a) => exact.has(a));
  if (observed.some(inside)) return result(SATISFIED, expected, observed, 'inside exact region');
  if (hops <= 0) return result(VIOLATED, expected, observed, 'outside exact region');

  const regions = ctx.canonKeys('regions', ctx.world.regions);
  const graph = new Map<string, Set<string>>();
  const link = (a: string, b: string) => (graph.get(a) ?? graph.set(a, new Set()).get(a)!).add(b);
  for (const [rid, region] of Object.entries(regions)) {
    for (const raw of region.neighbors || []) {
      const other = ctx.canon('regions', raw);
      link(rid, other);
      link(other, rid);
    }
  }
  const known = new Set([...Object.keys(regions), ...Object.keys(ctx.hierarchy)]);
  const targets = new Set([...exact, ...[...known].filter(inside)]);

  const verdicts: Verdict[] = [];
  const missing: string[] = [];
  for (const region of observed) {
    let frontier = new Set(ctx.ancestors(region).filter((r) => Object.hasOwn(regions, r)));
    if (!frontier.size) {
      verdicts.push(INDETERMINATE);
      missing.push(`unknown_region:${region}`);
      continue;
    }
    const seen = new Set(frontier);
    const undefinedNodes: string[] = [];
    let found = [...frontier].some((n) => targets.has(n));
    for (let hop = 0; hop < hops && !found; hop++) {
      undefinedNodes.push(...[...frontier].filter((n) => isNone(get(regions, n)?.neighbors)));
      frontier = new Set([...frontier].flatMap((n) => [...(graph.get(n) ?? [])]).filter((n) => !seen.has(n)));
      frontier.forEach((n) => seen.add(n));
      found = [...frontier].some((n) => targets.has(n));
    }
    if (found) verdicts.push(SATISFIED);
    else if (undefinedNodes.length) {
      verdicts.push(INDETERMINATE);
      missing.push(...undefinedNodes.map((n) => `region_neighbors:${n}`));
    } else verdicts.push(VIOLATED);
  }
  const verdict = combine(verdicts, [SATISFIED, INDETERMINATE, VIOLATED]);
  return result(verdict, expected, observed, 'neighbor search', verdict === INDETERMINATE ? missing : []);
};

const unresolvedField = (incident: NamingIncident): string => {
  const precision = precisionOf(incident);
  const name = precision === 'year' || precision === 'unknown' ? 'month_precision' : 'month_index';
  return `${name}:${incident.incident_id}`;
};

const timeWindow: Evaluator = (_ctx, params, primary) => {
  const start: number = params.start_month_index;
  const end: number = params.end_month_index;
  const expected = { start_month_index: start, end_month_index: end };
  const idx = primary.month_index ?? null;
  const date = primary.date ?? null;
  const id = primary.incident_id;
  const observed = { month_index: idx, date: structuredClone(date) };
  if (precisionOf(primary) === 'year') {
    let year = date!.year;
    if (!Number.isInteger(year)) {
      if (!Number.isInteger(idx)) return result(INDETERMINATE, expected, observed, 'year unknown', [`date_year:${id}`]);
      year = Math.floor((idx! - 1) / 12);
    }
    const first = year! * 12 + 1;
    const last = year! * 12 + 12;
    if (start <= first && last <= end) return result(SATISFIED, expected, observed, 'whole year inside window');
    if (last < start || first > end) return result(VIOLATED, expected, observed, 'whole year outside window');
    return result(INDETERMINATE, expected, observed, 'year overlaps window only partly', [`month_precision:${id}`]);
  }
  if (!monthResolved(primary)) {
    return result(INDETERMINATE, expected, observed, 'month unknown', [unresolvedField(primary)]);
  }
  return result(start <= idx! && idx! <= end ? SATISFIED : VIOLATED, expected, observed);
};

const battleOutcome: Evaluator = (_ctx, params, primary) => {
  const expected = params.equals;
  const observed = primary.outcome?.battle_outcome ?? null;
  if (observed === null) {
    return result(INDETERMINATE, expected, null, 'outcome unknown', ['outcome.battle_outcome']);
  }
  return result(observed === expected ? SATISFIED : VIOLATED, expected, observed);
};

const deathReason = (death: NamingIncident) => (death.outcome?.reason ?? null) as string | null;

const observedDeath = (death: NamingIncident) => ({
  incident_id: death.incident_id,
  month_index: death.month_index ?? null,
  reason: deathReason(death),
  causal_links: structuredClone(death.causal_links ?? null),
});

type Judgement = [Verdict, string, string[]];

function judgeLinked(death: NamingIncident, primary: NamingIncident, allowed: string[], window: number): Judgement {
  const reason = deathReason(death);
  if (reason === null) return [INDETERMINATE, 'death reason unknown', [`death_reason:${death.incident_id}`]];
  if (!allowed.includes(reason)) return [VIOLATED, `different death reason: ${reason}`, []];
  const unresolved = [primary, death].filter((i) => !monthResolved(i)).map(unresolvedField);
  if (unresolved.length) return [INDETERMINATE, 'chain window cannot be confirmed', unresolved];
  if (clearlyOutsideChain(primary, death, window)) return [VIOLATED, 'outside chain window', []];
  return [SATISFIED, 'died through the causal chain of this battle', []];
}

function judgeUnlinked(
  ctx: EvaluationContext, death: NamingIncident, primary: NamingIncident, allowed: string[], pattern: HistoryPattern,
): Judgement {
  const chain = pattern.composite_chain!;
  const reason = deathReason(death);
  if (reason !== null && !allowed.includes(reason)) return [VIOLATED, `different death reason: ${reason}`, []];
  if (clearlyOutsideChain(primary, death, chain.max_chain_months)) return [VIOLATED, 'outside chain window', []];
  let [reached, broken] = traceCauses(death, ctx.byId, pattern.primary_kind, chain.max_causal_depth);
  if ([...reached].some((id) => id !== primary.incident_id)) return [VIOLATED, 'caused by another battle', []];
  if (!broken.length) return [VIOLATED, 'no causal path to this battle', []];
  if (reason === null) broken = [...broken, `death_reason:${death.incident_id}`];
  return [INDETERMINATE, 'causal path is missing', broken];
}

/** 死亡者不明で、この戦いの対象人物の死かもしれない記録の欠測フィールド。 */
function unnamedDeathGaps(
  ctx: EvaluationContext, primary: NamingIncident, dependents: NamingIncident[], allowed: string[], pattern: HistoryPattern,
): string[] {
  const chain = pattern.composite_chain!;
  const linked = new Set(dependents.map((d) => d.incident_id));
  const missing: string[] = [];
  for (const death of ctx.incidents) {
    if (death.kind !== 'person_died' || ctx.personOf(death) !== null) continue;
    const reason = deathReason(death);
    if (reason !== null && !allowed.includes(reason)) continue;
    if (clearlyOutsideChain(primary, death, chain.max_chain_months)) continue;
    if (!linked.has(death.incident_id)) {
      // 因果と人物の二重欠測も、対象人物である可能性を排除できない
      const [reached, broken] = traceCauses(death, ctx.byId, pattern.primary_kind, chain.max_causal_depth);
      if (reached.size || !broken.length) continue;
      missing.push(...broken);
    }
    missing.push(`roles.person:${death.incident_id}`);
  }
  return missing;
}

function judgeNoRecord(
  ctx: EvaluationContext, target: string, primary: NamingIncident, dependents: NamingIncident[],
  expected: unknown, allowed: string[], pattern: HistoryPattern,
): Evaluation {
  const window = pattern.composite_chain!.max_chain_months;
  const observation: Dict = ctx.world.observation || {};
  const status = ctx.canonKeys('persons', observation.person_death_status);
  if (get(status, target) === 'unknown') {
    return result(INDETERMINATE, expected, 'unknown', 'death status explicitly unknown', [`person_death_status:${target}`]);
  }
  const gaps = unnamedDeathGaps(ctx, primary, dependents, allowed, pattern);
  if (gaps.length) return result(INDETERMINATE, expected, 'unnamed_death', 'an unnamed death may be the target', gaps);

  const resolved = monthResolved(primary);
  const deadline = resolved ? primary.month_index! + window : null;
  const through = observation.observed_through_month;
  const complete = Object.hasOwn(observation, 'death_records_complete') ? observation.death_records_complete : true;
  if (resolved && complete === true && Number.isInteger(through) && through >= deadline!) {
    return result(VIOLATED, expected, 'no_death_record', 'confirmed_alive_through_observation_window');
  }

  const post: Dict = ctx.world.post_state_snapshots || {};
  const snapshots: Dict[] = [];
  if (resolved) {
    for (const [month, s] of Object.entries(post.by_month || {})) {
      if (Number(month) >= deadline!) snapshots.push(s as Dict);
    }
  }
  if (window === 0) snapshots.push(get(post.by_incident || {}, primary.incident_id) || {});
  for (const snapshot of snapshots) {
    const person = get(ctx.canonKeys('persons', snapshot.persons), target) || {};
    if (person.alive === true) {
      return result(VIOLATED, expected, 'alive', 'confirmed_alive_in_post_state_snapshot');
    }
  }

  const field = resolved ? 'observation_window_incomplete' : unresolvedField(primary);
  return result(INDETERMINATE, expected, 'no_death_record', 'survival is not confirmed', [field]);
}

const causalPersonDeath: Evaluator = (ctx, params, primary, dependents, pattern) => {
  const target = ctx.canon('persons', params.target_person);
  const allowed: string[] = [...params.allowed_reasons];
  const window = pattern.composite_chain!.max_chain_months;
  const expected = { target_person: target, allowed_reasons: allowed, max_chain_months: window };
  const deaths = ctx.incidents
    .filter((i) => i.kind === 'person_died' && ctx.personOf(i) === target).sort(byIncidentId);
  const linkedIds = new Set(dependents.map((d) => d.incident_id));
  const linked = deaths.filter((d) => linkedIds.has(d.incident_id));

  let judged: Judgement[];
  let order: Verdict[];
  if (linked.length) {
    judged = linked.map((d) => judgeLinked(d, primary, allowed, window));
    order = [SATISFIED, INDETERMINATE, VIOLATED];
  } else if (deaths.length) {
    judged = deaths.map((d) => judgeUnlinked(ctx, d, primary, allowed, pattern));
    order = [INDETERMINATE, VIOLATED];
  } else {
    return judgeNoRecord(ctx, target, primary, dependents, expected, allowed, pattern);
  }

  const verdict = combine(judged.map((j) => j[0]), order);
  const observed = (linked.length ? linked : deaths).map(observedDeath);
  const chosen = judged.filter((j) => j[0] === verdict);
  return result(verdict, expected, observed, chosen.map((j) => j[1]).join('; '), chosen.flatMap((j) => j[2]));
};

/** 主イベントの outcome の1項目。 */
const outcomeField: Evaluator = (_ctx, params, primary) => {
  const { field } = params;
  const expected = { field, equals: params.equals };
  const observed = get(primary.outcome, field) ?? null;
  if (observed === null) return result(INDETERMINATE, expected, null, `${field} is unknown`, [`outcome.${field}`]);
  return result(observed === params.equals ? SATISFIED : VIOLATED, expected, observed);
};

function judgeSuccession(
  ctx: EvaluationContext, succession: NamingIncident, primary: NamingIncident, successor: string,
): Judgement {
  const id = succession.incident_id;
  const missing: string[] = [];
  if (isNone(succession.roles?.faction)) missing.push(`roles.faction:${id}`);
  const raw = succession.roles?.successor;
  if (isNone(raw)) missing.push(`roles.successor:${id}`);
  else if (ctx.canon('persons', raw as string) !== successor) return [VIOLATED, 'different successor', []];
  missing.push(...[primary, succession].filter((i) => !monthResolved(i)).map(unresolvedField));
  if (missing.length) return [INDETERMINATE, 'succession cannot be confirmed', missing];
  return [SATISFIED, 'succeeded through the causal chain of this death', []];
}

/** 主イベント（死亡）に因果でつながる、指定した勢力の継承。 */
const causalSuccession: Evaluator = (ctx, params, primary, dependents, pattern) => {
  const faction = ctx.canon('factions', params.faction);
  const successor = ctx.canon('persons', params.successor);
  const expected = { faction, successor };
  const chain = pattern.composite_chain!;
  const mayBeFaction = (i: NamingIncident) =>
    isNone(i.roles?.faction) || ctx.canon('factions', i.roles!.faction as string) === faction;
  const seen = (list: NamingIncident[]) => list.map((i) => ({
    incident_id: i.incident_id, month_index: i.month_index ?? null, successor: i.roles?.successor ?? null,
  }));

  const linked = dependents.filter((i) => i.kind === 'succession' && mayBeFaction(i));
  if (linked.length) {
    const judged = linked.map((i) => judgeSuccession(ctx, i, primary, successor));
    const verdict = combine(judged.map((j) => j[0]), [SATISFIED, INDETERMINATE, VIOLATED]);
    const chosen = judged.filter((j) => j[0] === verdict);
    return result(verdict, expected, seen(linked), chosen.map((j) => j[1]).join('; '), chosen.flatMap((j) => j[2]));
  }

  // 因果が欠けていて、この死の継承かもしれない記録
  const gaps: string[] = [];
  for (const other of ctx.incidents) {
    if (other.kind !== 'succession' || !mayBeFaction(other)) continue;
    if (clearlyOutsideChain(primary, other, chain.max_chain_months)) continue;
    const [reached, broken] = traceCauses(other, ctx.byId, pattern.primary_kind, chain.max_causal_depth);
    if (!reached.size) gaps.push(...broken);
  }
  if (gaps.length) return result(INDETERMINATE, expected, 'unlinked_succession', 'causal path is missing', gaps);

  if (!monthResolved(primary)) {
    return result(INDETERMINATE, expected, 'no_succession_record', 'month unknown', [unresolvedField(primary)]);
  }
  const observation: Dict = ctx.world.observation || {};
  const complete = Object.hasOwn(observation, 'succession_records_complete')
    ? observation.succession_records_complete : true;
  const through = observation.observed_through_month;
  if (complete === true && Number.isInteger(through) && through >= primary.month_index! + chain.max_chain_months) {
    return result(VIOLATED, expected, 'no_succession_record', 'no succession through the observation window');
  }
  return result(INDETERMINATE, expected, 'no_succession_record', 'succession is not confirmed',
    ['observation_window_incomplete']);
};

/** 解決前状態の参照元を優先順で返す。実行後の現在状態は参照しない。 */
function preStateSources(ctx: EvaluationContext, primary: NamingIncident): Dict[] {
  const snapshots: Dict = ctx.world.pre_state_snapshots || {};
  const sources: unknown[] = [primary.pre_state_ref, get(snapshots.by_incident || {}, primary.incident_id)];
  if (monthResolved(primary)) sources.push(get(snapshots.by_month || {}, String(primary.month_index)));
  return sources.filter(nonEmpty);
}

const preState: Evaluator = (ctx, params, primary) => {
  const sources = preStateSources(ctx, primary);
  const verdicts: Verdict[] = [];
  const missing: string[] = [];
  const observed: Dict = {};

  for (const raw of params.persons_alive ?? []) {
    const pid = ctx.canon('persons', raw);
    let alive: unknown = null;
    for (const source of sources) {
      alive = (get(ctx.canonKeys('persons', source.persons), pid) || {}).alive ?? null;
      if (alive !== null) break;
    }
    observed[`persons.${pid}.alive`] = alive;
    if (alive === null) {
      verdicts.push(INDETERMINATE);
      missing.push(`pre_state.persons.${pid}.alive`);
    } else verdicts.push(alive ? SATISFIED : VIOLATED);
  }

  const relations: Dict[] | null = sources.find((s) => !isNone(s.relations))?.relations ?? null;
  for (const rawPair of params.relation_not_friendly ?? []) {
    const pair = new Set<string>((rawPair as string[]).map((f) => ctx.canon('factions', f)));
    const key = `relations.${[...pair].sort(compareStr).join('+')}`;
    if (relations === null) {
      observed[key] = null;
      verdicts.push(INDETERMINATE);
      missing.push('pre_state.relations');
      continue;
    }
    const samePair = (between: string[]) => {
      const other = new Set(between.map((f) => ctx.canon('factions', f)));
      return other.size === pair.size && [...other].every((f) => pair.has(f));
    };
    const kinds = relations.filter((r) => samePair(r.between ?? [])).map((r) => r.kind ?? null);
    observed[key] = kinds;
    if (kinds.some((k) => k && FRIENDLY_RELATION_KINDS.has(k))) verdicts.push(VIOLATED);
    else if (kinds.includes(null)) {
      verdicts.push(INDETERMINATE);
      missing.push(`pre_state.${key}.kind`);
    } else verdicts.push(SATISFIED);
  }

  const verdict = combine(verdicts, [VIOLATED, INDETERMINATE, SATISFIED]);
  const expected = {
    persons_alive: [...(params.persons_alive ?? [])],
    relation_not_friendly: (params.relation_not_friendly ?? []).map((p: string[]) => [...p]),
  };
  return result(verdict, expected, observed, 'state before resolution', verdict === INDETERMINATE ? missing : []);
};

const EVALUATORS: Record<string, Evaluator> = {
  incident_kind: incidentKind,
  party_role: partyRole,
  party_set: partySet,
  location,
  time_window: timeWindow,
  pre_state: preState,
  battle_outcome: battleOutcome,
  causal_person_death: causalPersonDeath,
  outcome_field: outcomeField,
  causal_succession: causalSuccession,
};

export function evaluatePredicate(
  ctx: EvaluationContext, predicate: Predicate, primary: NamingIncident, dependents: NamingIncident[],
  pattern: HistoryPattern,
): Evaluation {
  const key = predicate.category === 'outcome' ? predicate.params.type : predicate.category;
  return EVALUATORS[key](ctx, predicate.params, primary, dependents, pattern);
}
