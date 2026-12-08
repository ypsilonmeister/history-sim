/** 標本カード: 世界を作り直せる条件と要約を localStorage に残す。 */
import { RULE_VERSION, type Incident, type Intervention, type State } from '../engine/incident/index.ts';
import {
  acceptedMatches, isMajorKind, matchKeys, summarizeState, type FinalSummary, type MajorKind,
} from '../engine/integration/compare.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { compareStr } from '../engine/incident/pycompat.ts';
import { factionFullLabel, factionLabel, formatDiff, incidentTitle, interventionLabel, monthLabel, regionLabel } from '../engine/integration/text.ts';
import { WORLD_ID } from '../engine/integration/world.ts';
import type { MatchStatus, PatternRegistry, ResolutionState } from '../engine/naming/index.ts';
import { EVENT_BY_ID } from '../engine/pack';
import { eventResults } from '../engine/timeline';
import type { SimulationRun, WorldConfig } from '../engine/types';
import { OUTCOME_LABELS } from '../data/metadata';

export interface Specimen {
  id: string;
  savedAt: string;
  title: string;
  config: WorldConfig;
  highlights: string[];
  deaths: string[];
  tools: string[];
}

const KEY = 'history-sim.specimens';

export function topDivergences(run: SimulationRun, limit = 3) {
  return Object.values(eventResults(run))
    .filter((r) => r.outcome !== 'fired')
    .sort((a, b) => EVENT_BY_ID[a.eventId].layer.localeCompare(EVENT_BY_ID[b.eventId].layer)
      || EVENT_BY_ID[a.eventId].order - EVENT_BY_ID[b.eventId].order)
    .slice(0, limit);
}

export function makeSpecimen(run: SimulationRun, now = new Date()): Specimen {
  const top = topDivergences(run);
  const end = run.months[run.months.length - 1].state.persons;
  return {
    id: `${now.getTime()}`,
    savedAt: now.toISOString(),
    title: top.length ? `${EVENT_BY_ID[top[0].eventId].title}が${OUTCOME_LABELS[top[0].outcome]}した世界` : '史実の世界',
    config: structuredClone(run.config),
    highlights: top.map((r) => `${EVENT_BY_ID[r.eventId].title}: ${OUTCOME_LABELS[r.outcome]}`),
    deaths: Object.values(end).filter((p) => !p.alive).map((p) => p.name),
    tools: run.config.interventions.map((iv) => iv.label),
  };
}

export function loadSpecimens(): Specimen[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => s?.config?.interventions) : [];
  } catch {
    return [];
  }
}

/** 保存できたら新しい一覧、容量超過や保存禁止なら null */
export function storeSpecimens(list: Specimen[]): Specimen[] | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return list;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 発生型エンジンの標本

export const INCIDENT_SPECIMEN_SCHEMA = 2;

export interface IncidentSpecimen {
  id: string;
  schemaVersion: typeof INCIDENT_SPECIMEN_SCHEMA;
  savedAt: string;
  title: string;
  /** 再現条件（これだけで世界線を再実行でき、版ずれも検出できる）。 */
  replay: {
    worldId: string;
    worldSeed: number;
    amplitude: number;
    ruleVersion: string;
    registryVersion: string;
    interventions: Intervention[];
  };
  namedEvents: Array<{
    patternId: string;
    displayName: string;
    status: MatchStatus;
    resolutionState: ResolutionState;
    monthIndex: number;
    diffs: Array<{ predicateId: string; expected: unknown; observed: unknown; detail: string }>;
  }>;
  unnamedMajorIncidents: Array<{
    matchKey: string;
    kind: MajorKind;
    monthIndex: number;
    regionId: string | null;
    summary: string;
  }>;
  interventionLogs: Array<{ monthIndex: number; label: string; intervention: Intervention }>;
  finalSummary: FinalSummary;
}

export type IncidentSettings = Pick<IncidentSpecimen['replay'], 'worldSeed' | 'amplitude' | 'interventions'>;

/** 手入れの表記。変更前の値は年代記の差分から引く。 */
export function describeInterventions(chronicle: Incident[], state: State, interventions: Intervention[]) {
  return interventions.map((iv) => {
    const record = chronicle.find((i) => i.kind === 'intervention' && i.month_index === iv.month_index
      && i.state_diffs.some((d) => (iv.kind === 'set_stat' ? d.path === `persons.${iv.person_id}.stats.${iv.stat}`
        : iv.kind === 'set_relation' ? d.path === 'relations'
          && String(i.roles.factions) === String([...iv.between!].sort(compareStr))
          : d.path === `${iv.target_type}s.${iv.target_id}.${iv.field}`)));
    return { monthIndex: iv.month_index, label: interventionLabel(iv, state, record?.state_diffs[0]?.before), intervention: iv };
  });
}

export function makeIncidentSpecimen(
  run: IntegrationResult, settings: IncidentSettings, registry: PatternRegistry,
  now = new Date(), title?: string,
): IncidentSpecimen {
  const byId = new Map(run.chronicle.map((i) => [i.incident_id, i]));
  const keys = matchKeys(run.chronicle);
  const namedEvents = (run.namingReport?.matches ?? [])
    .filter((m) => m.resolution_state === 'accepted' || m.resolution_state === 'contested' || m.resolution_state === 'deferred')
    .map((m) => ({
      patternId: m.pattern_id,
      displayName: m.display_name ?? registry.patterns.find((p) => p.pattern_id === m.pattern_id)!.display_name,
      status: m.status,
      resolutionState: m.resolution_state,
      monthIndex: byId.get(m.primary_incident_id)!.month_index,
      diffs: m.diffs.map((d) => ({ predicateId: d.predicate_id, expected: d.expected, observed: d.observed, detail: d.detail })),
    }));
  const unnamed = run.chronicle.flatMap((i) => (
    isMajorKind(i.kind) && !acceptedMatches(run.namingReport, i.incident_id).length ? [{
      matchKey: keys.get(i.incident_id)!, kind: i.kind, monthIndex: i.month_index, regionId: i.region_id,
      summary: incidentTitle(i, run.state),
    }] : []));
  const count = settings.interventions.length;
  return {
    id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    schemaVersion: INCIDENT_SPECIMEN_SCHEMA,
    savedAt: now.toISOString(),
    title: title ?? `${count ? `手入れ${count}件` : '無介入'}の世界（seed ${settings.worldSeed}・振幅 ${settings.amplitude}）`,
    replay: {
      worldId: WORLD_ID,
      ...structuredClone(settings),
      ruleVersion: RULE_VERSION,
      registryVersion: registry.registry_version,
    },
    namedEvents,
    unnamedMajorIncidents: unnamed,
    interventionLogs: describeInterventions(run.chronicle, run.state, settings.interventions),
    finalSummary: summarizeState(run.state),
  };
}

export interface CompareRow {
  id: string;
  label: string;
  left: string;
  right: string;
  differs: boolean;
}

/** 年代記・勢力図・生死と断絶を、左右の標本で1行1対象に並べる。 */
export function compareWorlds(a: IncidentSpecimen, b: IncidentSpecimen) {
  const row = (id: string, label: string, left: string, right: string): CompareRow =>
    ({ id, label, left, right, differs: left !== right });
  const union = (x: string[], y: string[]) => [...new Set([...x, ...y])];

  const named = (s: IncidentSpecimen, id: string) => s.namedEvents
    .filter((e) => e.patternId === id && e.resolutionState === 'accepted')
    .map((e) => `${monthLabel(e.monthIndex)} ${e.displayName}${e.diffs.length
      ? `［${e.diffs.map((d) => formatDiff(d.expected, d.observed, { persons: s.finalSummary.personStatuses })).join('、')}］` : ''}`).join(' / ') || '未発生';
  const patterns = union(a.namedEvents.map((e) => e.patternId), b.namedEvents.map((e) => e.patternId)).sort();
  const unnamed = (s: IncidentSpecimen) => new Map(s.unnamedMajorIncidents.map((i) => [i.matchKey, i]));
  const [ua, ub] = [unnamed(a), unnamed(b)];
  const incidentKeys = union([...ua.keys()], [...ub.keys()])
    .sort((x, y) => (ua.get(x) ?? ub.get(x))!.monthIndex - (ua.get(y) ?? ub.get(y))!.monthIndex);

  const faction = (s: IncidentSpecimen, id: string) => {
    const f = s.finalSummary.factionStatuses[id];
    return !f ? '—' : f.exists ? '存続' : `断絶${f.extinctMonth ? `（${monthLabel(f.extinctMonth)}）` : ''}`;
  };
  const person = (s: IncidentSpecimen, id: string) => {
    const p = s.finalSummary.personStatuses[id];
    return !p ? '—' : p.alive ? '生存' : `死亡${p.diedMonth ? `（${monthLabel(p.diedMonth)}）` : ''}`;
  };
  const keys = (pick: (s: IncidentSpecimen) => object) => union(Object.keys(pick(a)), Object.keys(pick(b)));
  // 独立勢力の名前は人物名から作る
  const people = { persons: { ...a.finalSummary.personStatuses, ...b.finalSummary.personStatuses } };

  return {
    chronicle: [
      ...patterns.map((id) => row(id, (a.namedEvents.concat(b.namedEvents).find((e) => e.patternId === id)!).displayName,
        named(a, id), named(b, id))),
      ...incidentKeys.map((k) => {
        const i = (ua.get(k) ?? ub.get(k))!;
        const text = (m: typeof ua) => m.get(k)?.summary ?? '未発生';
        return row(k, `${monthLabel(i.monthIndex)} 無名の大事件`, text(ua), text(ub));
      }),
    ],
    regions: keys((s) => s.finalSummary.regionControllers).map((id) => row(id, regionLabel(id),
      factionLabel(a.finalSummary.regionControllers[id], people), factionLabel(b.finalSummary.regionControllers[id], people))),
    factions: keys((s) => s.finalSummary.factionStatuses).map((id) => row(id, factionFullLabel(id, people), faction(a, id), faction(b, id))),
    persons: keys((s) => s.finalSummary.personStatuses).map((id) => row(id,
      (a.finalSummary.personStatuses[id] ?? b.finalSummary.personStatuses[id]).name, person(a, id), person(b, id))),
  };
}
