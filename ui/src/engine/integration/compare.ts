/**
 * 世界線の比較。incident_id / match_id は通し番号で、手入れ1件でもずれるので対応付けに使わない。
 */
import type { Incident, State } from '../incident/index.ts';
import { compareStr, pyJson } from '../incident/pycompat.ts';
import type { NamingReport, PatternMatch } from '../naming/index.ts';

export const UNNAMED_MAJOR_KINDS = [
  'battle', 'person_died', 'faction_extinct', 'faction_dispersed', 'control_changed', 'vassal_independence',
  'rebellion_succeeded', 'rebellion_failed', 'rebellion_reconciled',
] as const;
export type MajorKind = (typeof UNNAMED_MAJOR_KINDS)[number];
export const isMajorKind = (kind: string): kind is MajorKind => (UNNAMED_MAJOR_KINDS as readonly string[]).includes(kind);

/** (月, kind, 地域, 正規化した roles, 同一組の出現順)。intervention は含めない（incident_id -> キー）。 */
export function matchKeys(chronicle: readonly Incident[]): Map<string, string> {
  const seen = new Map<string, number>();
  const keys = new Map<string, string>();
  for (const incident of chronicle) {
    if (incident.kind === 'intervention') continue;
    const roles = Object.keys(incident.roles).sort(compareStr).map((k) => `${k}=${incident.roles[k] ?? ''}`).join(',');
    const base = `${incident.month_index}|${incident.kind}|${incident.region_id ?? ''}|${roles}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    keys.set(incident.incident_id, `${base}|${n}`);
  }
  return keys;
}

/** 通し番号を含む項目を落とした値。 */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([k]) => k !== 'incident_id' && k !== 'causal_links').map(([k, v]) => [k, withoutIds(v)]));
}

export const acceptedMatches = (report: NamingReport | null, incidentId: string): PatternMatch[] =>
  (report?.matches ?? []).filter((m) => m.resolution_state === 'accepted' && m.candidate_incident_ids.includes(incidentId));

const namingSignature = (report: NamingReport | null, incidentId: string) => pyJson(
  acceptedMatches(report, incidentId).map((m) => ({
    pattern_id: m.pattern_id, status: m.status, resolution_state: m.resolution_state,
    diffs: withoutIds(m.diffs.map((d) => ({ id: d.predicate_id, observed: d.observed }))),
  })));

export interface ComparableRun {
  chronicle: Incident[];
  namingReport: NamingReport | null;
}

export interface ChangedIncident {
  before: Incident;
  after: Incident;
  reasons: ('outcome' | 'naming')[];
}

export interface ChronicleDiff {
  added: Incident[];
  removed: Incident[];
  changed: ChangedIncident[];
}

/** roles はキーの一部なので、指揮官などが変われば「消滅＋新規」になる。 */
export function diffChronicles(base: ComparableRun, current: ComparableRun): ChronicleDiff {
  const baseKeys = matchKeys(base.chronicle);
  const currentKeys = matchKeys(current.chronicle);
  const byKey = new Map(base.chronicle.filter((i) => baseKeys.has(i.incident_id))
    .map((i) => [baseKeys.get(i.incident_id)!, i]));
  const added: Incident[] = [];
  const changed: ChangedIncident[] = [];
  const matched = new Set<string>();
  for (const after of current.chronicle) {
    const key = currentKeys.get(after.incident_id);
    if (key === undefined) continue;
    const before = byKey.get(key);
    if (!before) {
      added.push(after);
      continue;
    }
    matched.add(key);
    const reasons: ChangedIncident['reasons'] = [];
    if (pyJson(withoutIds(before.outcome)) !== pyJson(withoutIds(after.outcome))) reasons.push('outcome');
    if (namingSignature(base.namingReport, before.incident_id) !== namingSignature(current.namingReport, after.incident_id)) {
      reasons.push('naming');
    }
    if (reasons.length) changed.push({ before, after, reasons });
  }
  const removed = [...byKey].filter(([key]) => !matched.has(key)).map(([, i]) => i);
  return { added, removed, changed };
}

export type HighlightMark = 'intervention' | 'added' | 'changed' | 'downstream';

/**
 * 現在の世界線で強調する出来事（incident_id -> 理由）。差分が主経路で、causal_links の下流追跡は補助。
 */
export function highlightIncidents(chronicle: Incident[], diff: ChronicleDiff): Map<string, HighlightMark> {
  const marks = new Map<string, HighlightMark>();
  for (const i of chronicle) if (i.kind === 'intervention') marks.set(i.incident_id, 'intervention');
  for (const i of diff.added) {
    marks.set(i.incident_id, i.kind === 'person_died' && i.outcome.reason === 'intervention' ? 'intervention' : 'added');
  }
  for (const c of diff.changed) marks.set(c.after.incident_id, 'changed');
  // 年代記は発生順なので、1回の走査で下流まで届く
  for (const i of chronicle) {
    if (!marks.has(i.incident_id) && i.causal_links.some((l) => marks.has(l))) marks.set(i.incident_id, 'downstream');
  }
  return marks;
}

export interface FinalSummary {
  regionControllers: Record<string, string | null>;
  factionStatuses: Record<string, { exists: boolean; status: string; head: string | null; extinctMonth: number | null }>;
  personStatuses: Record<string, { name: string; alive: boolean; faction: string | null; diedMonth: number | null }>;
}

export const summarizeState = (state: State): FinalSummary => ({
  regionControllers: Object.fromEntries(Object.entries(state.regions).map(([k, r]) => [k, r.controller])),
  factionStatuses: Object.fromEntries(Object.entries(state.factions).map(([k, f]) =>
    [k, { exists: f.exists, status: f.status, head: f.head, extinctMonth: f.extinct_month ?? null }])),
  personStatuses: Object.fromEntries(Object.entries(state.persons).map(([k, p]) =>
    [k, { name: p.name ?? k, alive: p.alive, faction: p.faction, diedMonth: p.died_month ?? null }])),
});

export interface SummaryDiff {
  regions: string[];
  factions: string[];
  persons: string[];
}

/** 地域支配・勢力の存続と断絶・人物の生死が食い違う対象。 */
export function diffSummaries(a: FinalSummary, b: FinalSummary): SummaryDiff {
  const differing = <T>(x: Record<string, T>, y: Record<string, T>, same: (p: T, q: T) => boolean) =>
    [...new Set([...Object.keys(x), ...Object.keys(y)])].sort(compareStr)
      .filter((k) => !(k in x && k in y && same(x[k], y[k])));
  return {
    regions: differing(a.regionControllers, b.regionControllers, (p, q) => p === q),
    factions: differing(a.factionStatuses, b.factionStatuses,
      (p, q) => p.exists === q.exists && p.extinctMonth === q.extinctMonth),
    persons: differing(a.personStatuses, b.personStatuses, (p, q) => p.alive === q.alive && p.diedMonth === q.diedMonth),
  };
}
