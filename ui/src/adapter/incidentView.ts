/** 発生型エンジンの型から画面の表示モデルを作る純関数（React に依存しない）。 */
import { EVENT_PLACES, OKEHAZAMA_GEO, sitePoint, type GeoSet, type Point } from '../data/geography.ts';
import type { Incident, Person, State } from '../engine/incident/index.ts';
import { acceptedMatches, isMajorKind, type ChronicleDiff, type SummaryDiff } from '../engine/integration/compare.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { factionLabel, formatDiff, incidentTitle } from '../engine/integration/text.ts';

export const HEIR_LABELS: Record<string, string> = {
  known: '決まっている', partial: '一部のみ判明', unknown: '不明', none: 'なし',
};
/**
 * 画面に出す後継。断絶した家は出さない。一覧には当主になった人や死者も残るので、
 * いま跡を継げる人（生きていて、その家にいて、当主でない）だけを返す。
 */
export function heirSummary(
  state: Pick<State, 'factions' | 'persons'>, fid: string,
): { label: string; heirs: string[] } | null {
  const f = state.factions[fid];
  if (!f.exists) return null;
  const heirs = (f.heirs ?? []).filter((id) => {
    const p = state.persons[id];
    return !!p?.alive && p.faction === fid && id !== f.head;
  });
  const emptied = heirs.length ? undefined : ({ known: '未定', partial: '不明' } as Record<string, string>)[f.heir_status];
  return { label: emptied ?? HEIR_LABELS[f.heir_status] ?? f.heir_status, heirs };
}

export const TERRAIN_LABELS: Record<string, string> = {
  plain: '平地', hill: '丘陵', mountain: '山地', fort: '要害',
};

export type CutInCard =
  | {
    type: 'exact' | 'partial'; patternId: string; key: string; month: number; title: string; region: string | null;
    diffs: string[]; events: string[]; fallen: string[];
  }
  | {
    type: 'unnamed'; key: string; month: number;
    events: { id: string; title: string; note: '競合' | '判定保留' | null }[];
  };

export function cutInPoint(card: CutInCard, geo: GeoSet): Point | null {
  if (card.type !== 'exact') return null;
  const place = EVENT_PLACES[card.patternId];
  const id = geo.sites[place] ? place : card.region;
  return id && geo.sites[id] ? sitePoint(geo, id) : null;
}

type CutInSource = Pick<IntegrationResult, 'chronicle' | 'namingReport' | 'state'>;

/**
 * その月に出すカットイン。命名は、構成する出来事が出そろう月（最も遅い月）に1回だけ出す。
 * 命名に含まれない大事件は、同じ月の分を1枚の「無名の大事件」にまとめる。
 */
export function cutInsFor({ chronicle, namingReport, state }: CutInSource, month: number): CutInCard[] {
  const byId = new Map(chronicle.map((i) => [i.incident_id, i]));
  const matches = namingReport?.matches ?? [];
  const cards: CutInCard[] = [];
  for (const m of matches) {
    if (m.resolution_state !== 'accepted' || (m.status !== 'exact' && m.status !== 'partial')) continue;
    const parts = m.candidate_incident_ids.map((id) => byId.get(id)).filter((i): i is Incident => !!i);
    if (!parts.length || Math.max(...parts.map((i) => i.month_index)) !== month) continue;
    cards.push({
      type: m.status, patternId: m.pattern_id, key: m.match_id, month, title: m.display_name!,
      region: byId.get(m.primary_incident_id)?.region_id ?? null,
      diffs: m.diffs.map((d) => formatDiff(d.expected, d.observed, state)),
      events: parts.map((i) => incidentTitle(i, state)),
      fallen: parts.filter((i) => i.kind === 'person_died').map((i) => i.roles.person as string),
    });
  }
  const noteOf = (id: string) => {
    const open = matches.find((m) => m.primary_incident_id === id
      && (m.resolution_state === 'contested' || m.resolution_state === 'deferred'));
    return !open ? null : open.resolution_state === 'contested' ? '競合' : '判定保留';
  };
  const unnamed = chronicle.filter((i) => i.month_index === month && isMajorKind(i.kind)
    && !acceptedMatches(namingReport, i.incident_id).length);
  if (unnamed.length) {
    cards.push({
      type: 'unnamed', key: `unnamed-${month}`, month,
      events: unnamed.map((i) => ({ id: i.incident_id, title: incidentTitle(i, state), note: noteOf(i.incident_id) })),
    });
  }
  return cards;
}

/** 年代記が出来事ごとに添える命名: その出来事が主役の照合と、構成の一部として含まれる成立済みの照合。 */
export function namingOfIncident(run: Pick<IntegrationResult, 'namingReport'>, incident: Incident) {
  const shown = (run.namingReport?.matches ?? [])
    .filter((m) => ['accepted', 'contested', 'deferred'].includes(m.resolution_state));
  return {
    matches: shown.filter((m) => m.primary_incident_id === incident.incident_id),
    partOf: shown.filter((m) => m.resolution_state === 'accepted'
      && m.primary_incident_id !== incident.incident_id && m.candidate_incident_ids.includes(incident.incident_id)),
  };
}

export const personFactionLabel = (faction: string | null, state: Pick<State, 'persons' | 'factions'>) =>
  (faction ? factionLabel(faction, state) : '無所属');

/** PortraitFrame が読む形。無所属は空文字（紋と帯は代替色になる）。 */
export const portraitPerson = (id: string, person: Person) =>
  ({ name: person.name ?? id, alive: person.alive, role: person.role, faction: person.faction ?? '' });

/** 関係線と人物チップの起点。固定位置はその地域を本人（無領なら庇護者）が支配している間だけ使う。 */
export function factionAnchor(
  state: Pick<State, 'regions' | 'factions'>,
  faction: string,
  geo: GeoSet = OKEHAZAMA_GEO,
): Point | null {
  const owns = (fid: string) => Object.values(state.regions).some((r) => r.controller === fid);
  const resolve = (fid: string, followPatron: boolean): Point | null => {
    const landed = owns(fid);
    const info = state.factions[fid];
    const patron = landed ? null : (info?.overlord ?? info?.nominal_house?.host ?? null);
    const controller = landed ? fid : patron;
    const anchor = geo.anchors[fid];
    if (anchor && controller !== null && state.regions[anchor.region]?.controller === controller) {
      return anchor.at;
    }
    if (landed) {
      const held = Object.keys(state.regions).find((id) => state.regions[id].controller === fid && geo.sites[id]);
      return held ? geo.sites[held].display : null;
    }
    if (followPatron && patron !== null && owns(patron)) {
      return resolve(patron, false);
    }
    return null;
  };
  return resolve(faction, true);
}

/** 人物がいずれかの役で登場する、表示月までの出来事。 */
export const incidentsOfPerson = (chronicle: Incident[], person: string, month: number) =>
  chronicle.filter((i) => i.month_index <= month && Object.values(i.roles).flat().includes(person));

/** 表示月までの支配の移り変わり。 */
export const controlHistory = (chronicle: Incident[], region: string, month: number) =>
  chronicle.filter((i) => i.month_index <= month).flatMap((i) => i.state_diffs
    .filter((d) => d.path === `regions.${region}.controller`)
    .map((d) => ({ id: i.incident_id, month: i.month_index, from: d.before as string | null, to: d.after as string | null })));

/** 無介入との差のうち、表示月までのもの。 */
export const diffUntil = (diff: ChronicleDiff, month: number): ChronicleDiff => ({
  added: diff.added.filter((i) => i.month_index <= month),
  removed: diff.removed.filter((i) => i.month_index <= month),
  changed: diff.changed.filter((c) => c.after.month_index <= month),
});

type Lives = Pick<State, 'factions' | 'persons'>;

/**
 * 盤面の違いから、断絶・死亡の時期がずれただけのものを落とす。要約（outcomeView）と同じ基準で、
 * 家はその月に存続しているか、人物は両方の世界にいて生死が違うかだけを見る。
 */
export const withoutMonthShifts = (changed: SummaryDiff, base: Lives, now: Lives): SummaryDiff => ({
  regions: changed.regions,
  factions: changed.factions.filter((id) => !!base.factions[id]?.exists !== !!now.factions[id]?.exists),
  persons: changed.persons.filter((id) => !!base.persons[id] && !!now.persons[id]
    && base.persons[id].alive !== now.persons[id].alive),
});
