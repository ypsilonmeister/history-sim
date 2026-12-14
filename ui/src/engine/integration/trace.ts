/**
 * 台本の出来事に対応する出来事が起きたかの計測（DESIGN.md §11-3・§11-12）。
 * 年代記と照合結果を読むだけで、目標はエンジンにもフィッティングの目的関数にも渡さない。
 */
import targetData from '@data/integration/trace_targets.json';
import type { Incident } from '../incident/index.ts';
import { compareStr, compareTuple } from '../incident/pycompat.ts';
import { isStub } from '../incident/state.ts';
import type { PatternMatch, PatternRegistry } from '../naming/index.ts';
import { mean } from './pyformat.ts';
import type { IntegrationResult } from './runner.ts';

const TIERS = ['exact', 'partial', 'equivalent', 'subsumed', 'excluded'] as const;
export type TraceTier = (typeof TIERS)[number];
export type ScoredTier = 'exact' | 'partial' | 'equivalent';

export interface RuleItem {
  kind: string;
  region_ids: string[];
  window: [number, number];
  /** roles と outcome は指定したキーだけを比べる。 */
  roles?: Record<string, string>;
  outcome?: Record<string, unknown>;
}

export interface TraceTarget {
  event_id: string;
  order: number;
  tier: TraceTier;
  in_digest: boolean;
  pattern_id?: string;
  /** follows は、after_event と同じ作戦か、その出来事を直接の原因とすることを要求する。 */
  rule?: { any_of: RuleItem[]; after_event?: string; follows?: boolean };
  parent?: string;
  reason?: string;
}

export interface TraceTargets {
  targets: TraceTarget[];
}

const isScored = (t: TraceTarget): t is TraceTarget & { tier: ScoredTier } =>
  t.tier === 'exact' || t.tier === 'partial' || t.tier === 'equivalent';
const byOrder = (a: TraceTarget, b: TraceTarget) => a.order - b.order || compareStr(a.event_id, b.event_id);

/** 読込検査。入力は変更しない。 */
export function parseTraceTargets(data: unknown): TraceTargets {
  const targets = structuredClone((data as TraceTargets).targets);
  const fail = (id: string, message: string): never => {
    throw new Error(`trace target ${id}: ${message}`);
  };
  if (!Array.isArray(targets)) throw new Error('trace targets: targets must be an array');
  const byId = new Map(targets.map((t) => [t.event_id, t]));
  if (byId.size !== targets.length) throw new Error('trace targets: duplicate event_id');
  for (const t of targets) {
    const id = t.event_id;
    if (!TIERS.includes(t.tier)) fail(id, `unknown tier ${t.tier}`);
    if (!Number.isInteger(t.order)) fail(id, 'order must be an integer');
    if (typeof t.in_digest !== 'boolean') fail(id, 'in_digest must be a boolean');
    if ((t.tier === 'exact' || t.tier === 'partial') && !t.pattern_id) fail(id, 'needs pattern_id');
    if (t.tier === 'excluded' && !t.reason) fail(id, 'needs reason');
    if (t.tier === 'subsumed') {
      const parent = byId.get(t.parent!);
      if (!parent || !isScored(parent)) fail(id, 'parent must be a scored target');
    }
    if (t.tier !== 'equivalent') continue;
    if (!t.rule?.any_of?.length) fail(id, 'needs rule.any_of');
    for (const item of t.rule!.any_of) {
      if (!item.kind || !item.region_ids?.length || item.window?.length !== 2 || item.window[0] > item.window[1]) {
        fail(id, 'rule item needs kind, region_ids and window');
      }
    }
    const { after_event: after, follows } = t.rule!;
    if (follows !== undefined && typeof follows !== 'boolean') fail(id, 'follows must be a boolean');
    if (follows && after === undefined) fail(id, 'follows needs after_event');
    if (after === undefined) continue;
    const before = byId.get(after);
    // equivalent は order 順に割り当てるので、後ろや自分は参照できない
    if (!before || !isScored(before) || (before.tier === 'equivalent' && before.order >= t.order)) {
      fail(id, `bad after_event ${after}`);
    }
  }
  return { targets };
}

let cached: TraceTargets | null = null;
/** data/integration/trace_targets.json（正本）。 */
export const defaultTraceTargets = (): TraceTargets => (cached ??= parseTraceTargets(targetData));

/** exact を要求するパターン。目標データで exact 以外とされたものだけを除く。 */
export function exactPatternIds(registry: PatternRegistry, { targets }: TraceTargets): string[] {
  const relaxed = new Set(targets.filter((t) => t.tier !== 'exact').map((t) => t.pattern_id));
  return registry.patterns.map((p) => p.pattern_id).filter((id) => !relaxed.has(id));
}

export interface Assignment {
  tier: ScoredTier;
  passed: boolean;
  /** 割り当てた出来事（複合一致は構成する全件）。 */
  incident_ids: string[];
  /** パターン目標の観測。目標段位に届かなくても記録する。 */
  exact: boolean;
  partial_or_better: boolean;
  /** 仮勢力の予定に因果で依存する場合だけ付く（§11-18）。 */
  scheduled_dependency?: true;
}

/** 出来事そのものか、因果リンクの祖先に、予定が出した出来事があるか。 */
function dependsOnSchedule(ids: string[], byId: Map<string, Incident>): boolean {
  const queue = [...ids];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.pop()!;
    const incident = byId.get(id);
    if (!incident || seen.has(id)) continue;
    seen.add(id);
    if (incident.outcome.scheduled !== undefined) return true;
    queue.push(...incident.causal_links);
  }
  return false;
}

const FACTION_ROLES = ['attacker', 'defender', 'faction', 'factions', 'overlord', 'actor', 'target_faction','host','against'] as const;

/** 出来事の時点の値。以後の最初の変更の変更前、変更が無ければ最終状態の値。 */
function valueAt(run: IntegrationResult, path: string, incident: Incident, last: unknown): unknown {
  const changed = run.chronicle.slice(Math.max(run.chronicle.indexOf(incident), 0))
    .flatMap((i) => i.state_diffs).find((d) => d.path === path);
  return changed ? changed.before : last;
}

const RELATION_CAUSES = ['battle', 'alliance_formed', 'relation_changed', 'intervention'];

/**
 * 撤退の相手。原因（指揮官の戦死はその原因）が合戦・関係の変化・支配の移転ならその当事者、
 * 違えば同じ作戦の最後の合戦の当事者、戦っていなければその時点で対象地域を押さえる勢力。
 */
function opponentsOf(run: IntegrationResult, retreat: Incident, byId: Map<string, Incident>): unknown[] {
  const causes = retreat.causal_links.flatMap((id) => {
    const cause = byId.get(id);
    return cause?.kind === 'person_died' ? cause.causal_links.map((link) => byId.get(link)) : [cause];
  });
  const named = causes.flatMap((cause) => {
    if (cause?.kind === 'control_changed') return [cause.roles.attacker];
    return cause && RELATION_CAUSES.includes(cause.kind) ? partiesOf(run, cause, byId) : [];
  });
  if (named.length) return named;

  const [fought] = run.chronicle.slice(0, run.chronicle.indexOf(retreat))
    .filter((i) => i.kind === 'battle' && i.campaign_id !== null && i.campaign_id === retreat.campaign_id)
    .reverse();
  if (fought) return partiesOf(run, fought, byId);

  const rid = retreat.region_id!;
  const held = (field: 'occupier' | 'controller') =>
    valueAt(run, `regions.${rid}.${field}`, retreat, run.state.regions[rid]?.[field]);
  return [held('occupier') ?? held('controller')];
}

/** 出来事の当事勢力。役割に相手が出ない撤退と戦死は、因果と作戦の記録から補う。 */
function partiesOf(run: IntegrationResult, incident: Incident, byId: Map<string, Incident>): unknown[] {
  const { roles } = incident;
  const parties: unknown[] = FACTION_ROLES.flatMap((k) => roles[k] ?? []);
  if (incident.kind === 'retreat') parties.push(...opponentsOf(run, incident, byId));
  if (incident.kind === 'person_died') {
    const pid = roles.person as string;
    parties.push(valueAt(run, `persons.${pid}.faction`, incident, run.state.persons[pid]?.faction));
    for (const cause of incident.causal_links.map((id) => byId.get(id))) {
      if (cause?.kind === 'battle') parties.push(...partiesOf(run, cause, byId));
    }
  }
  return parties.filter((fid) => fid != null);
}

/** 仮勢力どうしだけで成立する出来事は目標にしない（§11-18）。 */
function stubOnly(run: IntegrationResult, ids: string[], byId: Map<string, Incident>): boolean {
  const parties = ids.flatMap((id) => partiesOf(run, byId.get(id)!, byId));
  return parties.length > 0 && parties.every((fid) => isStub(run.state, fid as string));
}

/** 同じパターン内の同順位は、その出来事が起きたことに変わりはないので成立とする。 */
function samePatternTie(run: IntegrationResult, match: PatternMatch): boolean {
  const byId = new Map(run.namingReport!.matches.map((m) => [m.match_id, m]));
  return run.namingReport!.conflicts.filter((c) => c.match_ids.includes(match.match_id))
    .every((c) => c.match_ids.map((id) => byId.get(id)!)
      .every((m) => m.resolution_state !== 'contested' || m.pattern_id === match.pattern_id));
}

function ruleMatches(item: RuleItem, incident: Incident): boolean {
  const same = (expected: Record<string, unknown> | undefined, actual: Record<string, unknown>) =>
    Object.entries(expected ?? {}).every(([k, v]) => actual[k] === v);
  return incident.kind === item.kind && item.region_ids.includes(incident.region_id!)
    && item.window[0] <= incident.month_index && incident.month_index <= item.window[1]
    && same(item.roles, incident.roles) && same(item.outcome, incident.outcome);
}

const earliest = (a: Incident, b: Incident) => a.month_index - b.month_index || compareStr(a.incident_id, b.incident_id);

/** 目標ごとに、対応する出来事を高々1件割り当てる。1つの出来事は1つの目標にしか使わない。 */
export function assignTargets(run: IntegrationResult, { targets }: TraceTargets): Record<string, Assignment> {
  const scored = targets.filter(isScored).sort(byOrder);
  const out: Record<string, Assignment> = Object.fromEntries(scored.map((t) =>
    [t.event_id, { tier: t.tier, passed: false, incident_ids: [], exact: false, partial_or_better: false }]));
  // 途中終了した run の年代記には解決途中の月が残るので、何も成立させない
  if (run.abortedOnInvariantViolation || !run.namingReport) return out;

  const byId = new Map(run.chronicle.map((i) => [i.incident_id, i]));
  const used = new Set<string>();
  const primaries = new Map<string, Incident>(); // 割り当てた目標の主となる出来事
  const assign = (id: string, primary: Incident, incidentIds: string[]) => {
    out[id].passed = true;
    out[id].incident_ids = [...incidentIds];
    primaries.set(id, primary);
    for (const incidentId of incidentIds) used.add(incidentId);
  };

  for (const target of scored) {
    if (target.tier === 'equivalent') continue;
    const candidates = run.namingReport.matches.filter((m) => m.pattern_id === target.pattern_id
      && (m.status === 'exact' || m.status === 'partial')
      && (m.resolution_state === 'accepted'
        || (target.tier === 'partial' && m.resolution_state === 'contested' && samePatternTie(run, m)))
      && !m.candidate_incident_ids.some((id) => used.has(id))
      && !stubOnly(run, m.candidate_incident_ids, byId));
    const entry = out[target.event_id];
    entry.exact = candidates.some((m) => m.status === 'exact');
    entry.partial_or_better = candidates.length > 0;
    const key = (m: PatternMatch) => [byId.get(m.primary_incident_id)!.month_index, m.primary_incident_id, m.match_id];
    const best = candidates.filter((m) => target.tier === 'partial' || m.status === 'exact')
      .sort((a, b) => compareTuple(key(a), key(b)))[0];
    if (best) assign(target.event_id, byId.get(best.primary_incident_id)!, best.candidate_incident_ids);
  }

  for (const target of scored) {
    if (target.tier !== 'equivalent') continue;
    const { any_of: items, after_event: after, follows } = target.rule!;
    const prior = after === undefined ? undefined : primaries.get(after);
    if (after !== undefined && !prior) continue;
    const linked = (i: Incident) => (prior!.campaign_id !== null && i.campaign_id === prior!.campaign_id)
      || i.causal_links.some((link) => out[after!].incident_ids.includes(link));
    const [found] = run.chronicle.filter((i) => !used.has(i.incident_id)
      && (!prior || i.month_index >= prior.month_index) && (!follows || linked(i))
      && items.some((item) => ruleMatches(item, i)) && !stubOnly(run, [i.incident_id], byId)).sort(earliest);
    if (found) assign(target.event_id, found, [found.incident_id]);
  }
  for (const entry of Object.values(out)) {
    if (dependsOnSchedule(entry.incident_ids, byId)) entry.scheduled_dependency = true;
  }
  return out;
}

export interface TraceRate {
  runs: number;
  exact_rate: number | null;
  partial_or_better_rate: number | null;
  equivalent_rate: number | null;
}

/** 1つの振幅の目標ごとの率。不変条件違反の run は数えず、残りが 0 件なら null。 */
export function traceRates(results: IntegrationResult[], targets: TraceTargets) {
  const ok = results.filter((r) => !r.abortedOnInvariantViolation);
  const assigned = ok.map((r) => assignTargets(r, targets));
  const rates: Record<string, TraceRate> = {};
  const passed: Record<string, number | null> = {};
  for (const target of targets.targets.filter(isScored).sort(byOrder)) {
    const id = target.event_id;
    const rate = (pick: (a: Assignment) => boolean) => mean(assigned.map((a) => pick(a[id])));
    const equivalent = target.tier === 'equivalent';
    rates[id] = {
      runs: ok.length,
      exact_rate: equivalent ? null : rate((a) => a.exact),
      partial_or_better_rate: equivalent ? null : rate((a) => a.partial_or_better),
      equivalent_rate: equivalent ? rate((a) => a.passed) : null,
    };
    passed[id] = rate((a) => a.passed);
  }
  return { rates, passed };
}

/** 4軸ゲートの generation.trace。分母は exact・partial・equivalent の目標だけ。 */
export function traceReport(
  runs: Map<number, IntegrationResult[]>, zero: IntegrationResult, targets: TraceTargets,
) {
  const sorted = [...targets.targets].sort(byOrder);
  const byAmplitude = [...runs].map(([a, results]) => [String(a), traceRates(results, targets)] as const);
  const assigned = assignTargets(zero, targets);
  const zeroTargets = Object.fromEntries(Object.entries(assigned).map(([id, a]) =>
    [id, {
      tier: a.tier, passed: a.passed, incident_ids: a.incident_ids,
      ...(a.scheduled_dependency && { scheduled_dependency: a.scheduled_dependency }),
    }]));
  const results = Object.values(zeroTargets);
  return {
    denominator: sorted.filter(isScored).length,
    by_amplitude: Object.fromEntries(byAmplitude.map(([a, r]) => [a, r.rates])),
    subsumed: Object.fromEntries(sorted.filter((t) => t.tier === 'subsumed').map((t) => [t.event_id, {
      parent: t.parent!,
      by_amplitude: Object.fromEntries(byAmplitude.map(([a, r]) => [a, r.passed[t.parent!]])),
    }])),
    excluded: Object.fromEntries(sorted.filter((t) => t.tier === 'excluded').map((t) => [t.event_id, t.reason!])),
    amplitude_zero: { passed: results.length > 0 && results.every((t) => t.passed), targets: zeroTargets },
  };
}

export type TraceReport = ReturnType<typeof traceReport>;
