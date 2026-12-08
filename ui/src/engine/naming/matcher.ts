/** Namer 本体: 分類、照合確度、競合の検出と解決（engine/naming/matcher.py の移植）。世界状態は書き換えない。 */
import { compareStr } from '../incident/pycompat.ts';
import { buildCandidates } from './composite.ts';
import { defaultRegistry } from './loader.ts';
import { EvaluationContext, evaluatePredicate } from './predicates.ts';
import {
  EXACT, INDETERMINATE, NON_MATCH, PARTIAL, SATISFIED, VIOLATED, type ConflictRecord, type HistoryPattern,
  type MatchStatus, type NamingIncident, type NamingReport, type PatternMatch, type PatternRegistry,
  type PredicateResult, type ResolutionState, type WorldRef,
} from './schema.ts';

export function classify(results: PredicateResult[]): MatchStatus {
  const required = results.filter((r) => r.exact_required);
  if (required.every((r) => r.verdict === SATISFIED)) return EXACT;
  const core = results.filter((r) => r.partial_core);
  if (core.some((r) => r.verdict === VIOLATED)) return NON_MATCH;
  if (!required.some((r) => r.verdict === VIOLATED) || core.some((r) => r.verdict === INDETERMINATE)) {
    return INDETERMINATE;
  }
  return PARTIAL;
}

/** Python の round(k / n, 4)。同値の中間は偶数へ丸める。 */
export function ratio4(k: number, n: number): number {
  const scaled = k * 10000;
  let q = Math.floor(scaled / n);
  const twice = (scaled - q * n) * 2;
  if (twice > n || (twice === n && q % 2 === 1)) q += 1;
  return q / 10000;
}

function matchOf(
  ctx: EvaluationContext, pattern: HistoryPattern, primary: NamingIncident, dependents: NamingIncident[],
): PatternMatch {
  const results: PredicateResult[] = pattern.predicates.map((p) => {
    const [verdict, expected, observed, detail, missing] = evaluatePredicate(ctx, p, primary, dependents, pattern);
    return {
      predicate_id: p.predicate_id, category: p.category, verdict, exact_required: p.exact_required,
      partial_core: p.partial_core, expected, observed, detail, missing_fields: missing,
    };
  });
  const status = classify(results);
  const required = results.filter((r) => r.exact_required);
  const primaryId = primary.incident_id;
  const candidateIds = [primaryId, ...dependents.map((d) => d.incident_id)].sort(compareStr);
  return {
    match_id: `${pattern.pattern_id}::${candidateIds.join('+')}`,
    pattern_id: pattern.pattern_id,
    pattern_version: pattern.version,
    display_name: status === EXACT ? pattern.display_name
      : status === PARTIAL ? pattern.partial_display_template : null,
    primary_incident_id: primaryId,
    candidate_incident_ids: candidateIds,
    is_composite: candidateIds.length > 1,
    campaign_id: primary.campaign_id ?? null,
    status,
    match_confidence: ratio4(required.filter((r) => r.verdict === SATISFIED).length, required.length),
    source_confidence: structuredClone(pattern.source_confidence),
    evidence: results,
    diffs: status !== PARTIAL ? [] : required.filter((r) => r.verdict === VIOLATED).map((r) => ({
      predicate_id: r.predicate_id, category: r.category, expected: r.expected, observed: r.observed, detail: r.detail,
    })),
    missing_info: results.filter((r) => r.verdict === INDETERMINATE)
      .flatMap((r) => r.missing_fields.map((field) => ({ predicate_id: r.predicate_id, field, reason: r.detail }))),
    resolution_state: status === NON_MATCH ? 'not_applicable' : status === INDETERMINATE ? 'deferred' : 'accepted',
  };
}

type Rank = [number, number];
const rankOf = (m: PatternMatch): Rank => [m.status === EXACT ? 1 : 0, m.match_confidence];
const compareRank = (a: Rank, b: Rank) => a[0] - b[0] || a[1] - b[1];

/** 直接の競合: 候補が重なる、または一意パターンが同じ。 */
const linked = (a: PatternMatch, b: PatternMatch, unique: Set<string>) =>
  a.candidate_incident_ids.some((id) => b.candidate_incident_ids.includes(id))
  || (a.pattern_id === b.pattern_id && unique.has(a.pattern_id));

/** 直接の競合で結ばれた連結成分。 */
function components(matches: PatternMatch[], unique: Set<string>): PatternMatch[][] {
  let remaining = [...matches];
  const groups: PatternMatch[][] = [];
  while (remaining.length) {
    const group = [remaining.shift()!];
    for (let i = 0; i < group.length; i++) { // group は走査中に伸びる
      const near = remaining.filter((m) => linked(group[i], m, unique));
      group.push(...near);
      remaining = remaining.filter((m) => !near.includes(m));
    }
    groups.push(group);
  }
  return groups;
}

/**
 * 順位の高い層から確定し、[同順位の勝者群, それに直接阻まれた照合] の組を返す。
 * 上位の確定済み照合と直接競合するものは敗者になる。敗者は下位を阻まないため、
 * 弱い照合を介してつながるだけの照合どうしは互いに影響しない。
 */
function decide(eligible: PatternMatch[], unique: Set<string>): [PatternMatch[], PatternMatch[]][] {
  const decided: [PatternMatch[], PatternMatch[]][] = [];
  const ranks = eligible.map(rankOf).sort((a, b) => compareRank(b, a))
    .filter((r, i, all) => i === 0 || compareRank(r, all[i - 1]) !== 0);
  for (const rank of ranks) {
    const free: PatternMatch[] = [];
    for (const m of eligible.filter((e) => compareRank(rankOf(e), rank) === 0)) {
      const blockers = decided.filter(([heads]) => heads.some((head) => linked(m, head, unique)));
      for (const [, losers] of blockers) losers.push(m);
      if (!blockers.length) free.push(m);
    }
    decided.push(...components(free, unique).map((heads): [PatternMatch[], PatternMatch[]] => [heads, []]));
  }
  return decided;
}

const pyFloat = (x: number) => (Number.isInteger(x) ? `${x}.0` : String(x));

/** resolution_state を確定し、勝者群ごとの競合記録を返す。 */
function resolve(matches: PatternMatch[], unique: Set<string>): [PatternMatch[], ConflictRecord[]] {
  const eligible = matches.filter((m) => m.status === EXACT || m.status === PARTIAL);
  const states = new Map<string, ResolutionState>();
  const conflicts: ConflictRecord[] = [];
  for (const [winners, losers] of decide(eligible, unique)) {
    const group = [...winners, ...losers].sort((a, b) => compareStr(a.match_id, b.match_id));
    if (group.length === 1) continue;
    for (const m of winners) states.set(m.match_id, winners.length === 1 ? 'accepted' : 'contested');
    for (const m of losers) states.set(m.match_id, 'superseded');
    const patternIds = [...new Set(group.map((m) => m.pattern_id))].sort(compareStr);
    const statuses = new Set(group.map((m) => m.status));
    const type = statuses.size === 2 && statuses.has(EXACT) && statuses.has(PARTIAL) ? 'exact_vs_partial'
      : patternIds.length > 1 ? 'multi_pattern_same_candidate' : 'multi_candidate_same_pattern';
    let policy: string;
    let reason: string;
    if (winners.length > 1) {
      const [tier, confidence] = rankOf(winners[0]);
      policy = 'defer_on_tie';
      reason = `${winners.length} matches tie at rank (${tier}, ${pyFloat(confidence)}); left contested`;
    } else {
      policy = type === 'exact_vs_partial' ? 'exact_beats_partial' : 'higher_match_confidence';
      reason = `${winners[0].match_id} outranks the matches in direct conflict with it`;
    }
    const matchIds = group.map((m) => m.match_id);
    conflicts.push({
      conflict_id: `conflict::${matchIds.join('|')}`,
      conflict_type: type,
      pattern_ids: patternIds,
      candidate_incident_ids: group.map((m) => [...m.candidate_incident_ids]),
      match_ids: matchIds,
      resolution_policy: policy,
      winner_match_id: winners.length === 1 ? winners[0].match_id : null,
      reason,
    });
  }
  return [
    matches.map((m) => ({ ...m, resolution_state: states.get(m.match_id) ?? m.resolution_state })),
    conflicts.sort((a, b) => compareStr(a.conflict_id, b.conflict_id)),
  ];
}

function unverifiedScope(registry: PatternRegistry, matches: PatternMatch[]): string[] {
  const scope = ['生成器との統合と命名率は未検証（E2a は命名器単体の照合のみ）'];
  scope.push(...registry.patterns.filter((p) => p.source_confidence.evidence_type !== 'primary')
    .map((p) => `${p.pattern_id}: 原史料の直接照合は未実施（evidence_type=${p.source_confidence.evidence_type}）`));
  const lacking = matches.filter((m) => m.evidence
    .some((r) => r.category === 'pre_state' && r.verdict === INDETERMINATE)).length;
  if (lacking) scope.push(`解決前状態（pre_state_snapshots 等）の欠測で前提を判定できない照合: ${lacking}件`);
  return scope;
}

const compareIds = (a: string[], b: string[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = compareStr(a[i], b[i]);
    if (c) return c;
  }
  return a.length - b.length;
};

export class Namer {
  readonly registry: PatternRegistry;

  constructor(registry?: PatternRegistry | null) {
    this.registry = registry ?? defaultRegistry();
  }

  evaluate(incidents: readonly NamingIncident[], worldRef: WorldRef): NamingReport {
    const registry = this.registry;
    const ctx = new EvaluationContext(incidents, worldRef, registry.dictionaries);
    const found = registry.patterns.flatMap((pattern) => buildCandidates(pattern, incidents, ctx.byId)
      .map(([primary, dependents]) => matchOf(ctx, pattern, primary, dependents)));
    found.sort((a, b) => compareStr(a.pattern_id, b.pattern_id)
      || compareStr(a.primary_incident_id, b.primary_incident_id)
      || compareIds(a.candidate_incident_ids, b.candidate_incident_ids)
      || compareStr(a.match_id, b.match_id));
    const [matches, conflicts] = resolve(found,
      new Set(registry.patterns.filter((p) => p.unique_per_world).map((p) => p.pattern_id)));
    const annotations: Record<string, string[]> = {};
    for (const m of matches) {
      if (m.resolution_state !== 'accepted') continue;
      for (const id of m.candidate_incident_ids) (annotations[id] ??= []).push(m.match_id);
    }
    return {
      pattern_registry_version: registry.registry_version,
      matches,
      conflicts,
      incident_annotations: Object.fromEntries(Object.keys(annotations).sort(compareStr)
        .map((k) => [k, annotations[k].sort(compareStr)])),
      unverified_scope: unverifiedScope(registry, matches),
    };
  }
}
