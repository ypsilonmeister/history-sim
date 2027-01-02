/**
 * 固有名・年に依存した特別扱いがないことを調べる対照変換（DESIGN.md §11-6、T12）。
 * 匿名化は元 ID の辞書順を保つ全単射にする（同点処理が ID 順のため）。
 */
import type { Intervention, State } from '../incident/index.ts';
import { compareStr, req } from '../incident/pycompat.ts';

const DISPLAY_KEYS = ['name', 'tuning_note', 'provisional_note', 'comment', 'replace_with', 'evidence_type'];
const PREFIXES = { factions: 'fac', persons: 'per', regions: 'reg', houses: 'hou' } as const;
const KINDS = ['factions', 'persons', 'regions', 'houses'] as const;

type Kind = (typeof KINDS)[number] | 'campaigns';
/** schedules は仮勢力の予定がある世界にだけ入る。 */
export type IdMaps = Record<Kind, Record<string, string>> & { schedules?: Record<string, string> };
type Rec = Record<string, any>;

const isDict = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

export function stripDisplay<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripDisplay) as T;
  if (!isDict(value)) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([k]) => !DISPLAY_KEYS.includes(k)).map(([k, v]) => [k, stripDisplay(v)])) as T;
}

function houses(world: Rec): Set<string> {
  const lineage = world.lineage || {};
  const found = [
    ...Object.keys(lineage.houses ?? {}),
    ...Object.values<Rec>(world.factions).map((f) => f.house),
    ...(lineage.memberships ?? []).map((m: Rec) => m.house),
    ...Object.values<Rec>(world.births || {}).map((b) => b.house),
  ];
  return new Set(found.filter((h) => h !== null && h !== undefined));
}

/** 事前配置の作戦 ID。実行時の形式なら写像後の ID で組み直し、それ以外も順序を保つ。 */
function campaignIds(world: Rec, maps: Omit<IdMaps, 'campaigns'>): Record<string, string> {
  const renamed: Record<string, string> = {};
  Object.keys(world.campaigns || {}).sort(compareStr).forEach((cid, i) => {
    const c = world.campaigns[cid];
    if (cid === `cmp-${c.launch_month ?? 'None'}-${c.attacker}-${c.target}`) {
      renamed[cid] = `cmp-${c.launch_month}-${req(maps.factions, c.attacker)}-${req(maps.regions, c.target)}`;
    } else {
      // 実行時に生成される "cmp-" 形式との前後関係を保つ接頭辞を選ぶ
      const sep = compareStr(cid, 'cmp-') < 0 ? '+' : cid.startsWith('cmp-') ? '-0000-' : '~';
      renamed[cid] = `cmp${sep}${String(i + 1).padStart(4, '0')}`;
    }
  });
  return renamed;
}

/** 匿名化した世界・{種類: {元ID: 新ID}}・変換した介入を返す。入力は変更しない。 */
export function anonymizedWorld(world: State, interventions: Intervention[] = []) {
  const source = world as unknown as Rec;
  const out: Rec = stripDisplay(structuredClone(source));
  const ids = {
    factions: new Set(Object.keys(source.factions)),
    persons: new Set([...Object.keys(source.persons), ...Object.keys(source.births || {}),
      ...(source.passage_requests ?? []).map((r: Rec) => r.requester as string)]),
    regions: new Set(Object.keys(source.regions)),
    houses: houses(source),
  };
  const base = Object.fromEntries(KINDS.map((kind) => [kind, Object.fromEntries(
    [...ids[kind]].sort(compareStr).map((old, i) => [old, `${PREFIXES[kind]}_${String(i + 1).padStart(4, '0')}`]),
  )])) as Omit<IdMaps, 'campaigns'>;
  const maps: IdMaps = { ...base, campaigns: campaignIds(source, base) };
  // 予定 ID は固有名を含みうるので、辞書順を保つ連番にする
  const scheduleIds = Object.values<Rec>(source.factions)
    .flatMap((f) => (f.stub?.schedule ?? []).map((e: Rec) => e.id as string)).sort(compareStr);
  if (scheduleIds.length) {
    maps.schedules = Object.fromEntries(scheduleIds.map((old, i) => [old, `sch_${String(i + 1).padStart(4, '0')}`]));
  }

  const sub = (kind: Kind, value: string | null) => (value === null ? null : req(maps[kind], value));
  const fields = (record: Rec, kind: Kind, ...keys: string[]) => {
    for (const key of keys) if (key in record) record[key] = sub(kind, record[key]);
  };
  const rekey = (kind: Kind, table: Rec): Rec =>
    Object.fromEntries(Object.entries(table).map(([k, v]) => [req(maps[kind], k), v]));

  out.meta = { anonymized: true };
  for (const f of Object.values<Rec>(out.factions)) {
    fields(f, 'persons', 'head', 'de_facto_leader', 'favored_heir');
    if (f.guardian) fields(f.guardian, 'persons', 'person', 'ward');
    fields(f, 'houses', 'house');
    if (f.abdication_progress) fields(f.abdication_progress, 'persons', 'head', 'successor');
    if (f.retainer_burden_progress) fields(f.retainer_burden_progress, 'persons', 'head', 'successor');
    if (f.retainer_pressure_progress) fields(f.retainer_pressure_progress, 'persons', 'head', 'successor');
    fields(f, 'factions', 'nominal_superior');
    if (f.nominal_house) {
      fields(f.nominal_house, 'factions', 'host', 'lean_to');
      if (f.nominal_house.pending_refuge) fields(f.nominal_house.pending_refuge, 'factions', 'against');
    }
    if (f.nominal_cause) fields(f.nominal_cause, 'factions', 'against');
    if ('heirs' in f) f.heirs = f.heirs.map((v: string) => sub('persons', v));
    if ('absorbers' in f) f.absorbers = f.absorbers.map((v: string) => sub('factions', v));
    fields(f, 'factions', 'overlord');
    fields(f, 'regions', 'home_region', 'seat_region');
    if (f.landless) fields(f.landless, 'regions', 'region');
    if (f.split_origin) fields(f.split_origin, 'factions', 'faction');
    // 集団の世代・代表版・委任IDは不透明な台帳トークン。参照先勢力だけを写像する。
    for (const mandate of f.collective_diplomacy?.mandates ?? []) fields(mandate, 'factions', 'counterpart');
    if (f.stub) {
      f.stub.replace_with = 'anonymized'; // 表示キーとして落ちるが、読込検査は非空を要求する
      for (const e of f.stub.schedule) {
        e.id = req(maps.schedules!, e.id);
        fields(e, 'regions', 'origin', 'target');
        fields(e, 'factions', 'with');
        fields(e, 'persons', 'commander');
      }
    }
  }
  for (const p of Object.values<Rec>(out.persons)) {
    fields(p, 'factions', 'faction');
    if (p.location) fields(p, 'regions', 'location');
    fields(p, 'campaigns', 'active_campaign_id');
    const profile = p.retainer_pressure_profile;
    if (profile) {
      fields(profile, 'factions', 'faction');
      if (profile.support) fields(profile.support, 'persons', 'head', 'successor');
    }
  }
  for (const r of Object.values<Rec>(out.regions)) {
    if (r.resource_holder) fields(r.resource_holder, 'persons', 'person');
    if (r.resource_bases) r.resource_bases = r.resource_bases.map((p: string) => sub('persons', p));
    if (r.late_base) fields(r, 'persons', 'late_base');
    r.neighbors = r.neighbors.map((n: string) => sub('regions', n));
    if (r.snow_edges) r.snow_edges = r.snow_edges.map((n: string) => sub('regions', n));
    if (r.crossings) r.crossings = rekey('regions', r.crossings);
    fields(r, 'factions', 'controller', 'occupier');
    fields(r, 'campaigns', 'occupying_campaign_id');
  }
  if (out.mediated_pairs) out.mediated_pairs = out.mediated_pairs.map((pair: string[]) => pair.map(f => sub('factions', f)));
  for (const rel of out.relations) {
    rel.between = rel.between.map((f: string) => sub('factions', f));
    if (rel.attacks) rel.attacks = rekey('factions', rel.attacks);
    if (rel.mutual_peace?.heads) rel.mutual_peace.heads = rel.mutual_peace.heads.map((p: string | null) => sub('persons', p));
  }
  for (const c of Object.values<Rec>(out.campaigns)) {
    fields(c, 'factions', 'attacker');
    fields(c, 'persons', 'commander');
    fields(c, 'regions', 'origin', 'target');
    if (c.rear_levy) c.rear_levy.sources = c.rear_levy.sources.map(([r, n]: [string, number]) => [sub('regions', r), n]);
  }
  for (const o of out.defense_observations ?? []) {
    fields(o, 'factions', 'attacker', 'defender');
    fields(o, 'regions', 'target');
    fields(o, 'persons', 'commander');
  }
  for (const g of out.strategic_goals ?? []) {
    fields(g, 'factions', 'faction');
    fields(g, 'regions', 'target');
    fields(g, 'persons', 'decided_by');
  }
  for (const f of out.means_failures ?? []) {
    fields(f, 'factions', 'faction', 'against');
    fields(f, `${f.target_kind}s` as Kind, 'target');
  }
  for (const r of out.alliance_refusals ?? []) {
    fields(r, 'factions', 'proposer', 'target');
    fields(r, 'persons', 'target_head');
  }
  for (const m of out.invasion_motives ?? []) {
    fields(m, 'factions', 'attacker', 'defender', 'requester');
    fields(m, 'regions', 'target');
  }
  for (const r of out.passage_requests ?? []) {
    fields(r, 'persons', 'requester');
    fields(r, 'regions', 'destination');
  }
  for (const g of out.war_grievances ?? []) fields(g, 'factions', 'actor', 'opponent');
  for (const r of out.reason_records ?? []) fields(r, 'factions', 'actor', 'other');
  for (const w of out.seat_wins ?? []) {
    fields(w, 'factions', 'actor', 'other');
    fields(w, 'regions', 'region');
  }
  for (const r of out.seat_resistances ?? []) {
    fields(r, 'factions', 'actor', 'other');
    fields(r, 'regions', 'region');
    fields(r, 'persons', 'head');
  }
  if (out.repulse_counts) {
    const mapped: Record<string, number> = {};
    for (const [key, count] of Object.entries<number>(out.repulse_counts)) {
      const m = /^(.+)->([^:]+):(.+)$/.exec(key);
      if (m) mapped[`${sub('factions', m[1])}->${sub('regions', m[2])}:${sub('factions', m[3])}`] = count;
      else mapped[key] = count;
    }
    out.repulse_counts = mapped;
  }
  if (out.released_corps_hqs) {
    for (const old of Object.values<Rec>(out.released_corps_hqs)) {
      fields(old, 'factions', 'faction');
      fields(old, 'regions', 'hq');
    }
    out.released_corps_hqs = rekey('persons', out.released_corps_hqs);
  }
  if (out.theater_corps) {
    const mapped: Record<string, Rec> = {};
    for (const [, c] of Object.entries<Rec>(out.theater_corps)) {
      const fac = sub('factions', c.faction)!;
      const hq = sub('regions', c.hq)!;
      const nextId = `corps-${fac}-${hq}`;
      mapped[nextId] = {
        ...c, id: nextId, faction: fac, commander: sub('persons', c.commander)!, hq,
        regions: c.regions.map((r: string) => sub('regions', r)!).sort(compareStr),
      };
    }
    out.theater_corps = mapped;
  }
  const lineage = out.lineage || {};
  if (source.lineage?.houses) lineage.houses = rekey('houses', structuredClone(source.lineage.houses));
  for (const m of lineage.memberships ?? []) {
    fields(m, 'persons', 'person');
    fields(m, 'houses', 'house');
  }
  for (const u of lineage.unions ?? []) fields(u, 'persons', 'a', 'b');
  if ('parentage' in lineage) {
    for (const entry of Object.values<Rec>(lineage.parentage)) fields(entry, 'persons', 'father', 'mother');
    lineage.parentage = rekey('persons', lineage.parentage);
  }
  if ('births' in out) {
    for (const b of Object.values<Rec>(out.births)) {
      fields(b, 'persons', 'father', 'mother');
      fields(b, 'factions', 'heir_to');
      fields(b, 'houses', 'house');
    }
    out.births = rekey('persons', out.births);
  }
  for (const kind of ['factions', 'persons', 'regions', 'campaigns'] as const) out[kind] = rekey(kind, out[kind]);

  const converted = structuredClone(interventions) as unknown as Rec[];
  for (const iv of converted) {
    fields(iv, 'persons', 'person_id');
    if ('target_id' in iv) fields(iv, `${iv.target_type}s` as Kind, 'target_id');
  }
  return { world: out as unknown as State, maps, interventions: converted as unknown as Intervention[] };
}

/** 匿名世界の出力（複合 ID や差分パスを含む）を元の ID へ戻す。 */
export function restoreIds<T>(value: T, maps: IdMaps): T {
  const inverse = new Map<string, string>();
  for (const table of Object.values(maps)) for (const [old, renamed] of Object.entries(table)) inverse.set(renamed, old);
  const ordered = [...inverse.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(ordered.map((k) => k.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'), 'g');
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (isDict(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k), walk(x)]));
    // 事前配置の作戦 ID は丸ごと一致で先に戻す
    if (typeof v === 'string') return inverse.get(v) ?? v.replace(pattern, (m) => inverse.get(m)!);
    return v;
  };
  return walk(value) as T;
}

const shift = (value: number | null, offset: number) => (value === null ? null : value + offset);
const shiftAll = (table: Record<string, number>, offset: number) =>
  Object.fromEntries(Object.entries(table).map(([k, m]) => [k, m + offset]));

/** 絶対月の欄をすべて平行移動する。occupation_months は期間なので動かさない。 */
export function timeShiftedWorld(world: State, yearOffset = 100, interventions: Intervention[] = []) {
  const out = structuredClone(world) as unknown as Rec;
  const offset = yearOffset * 12;
  for (const rel of out.relations ?? []) {
    for (const key of ['since_month', 'expires_month', 'last_month']) {
      if (typeof rel[key] === 'number') rel[key] += offset;
    }
    if (rel.attacks) rel.attacks = shiftAll(rel.attacks, offset);
    const progress = rel.war_progress;
    if (progress) {
      progress.last_month += offset;
      for (const key of ['attacks_a', 'attacks_b']) progress[key] = progress[key].map((m: number) => m + offset);
    }
  }
  for (const key of ['start', 'end']) out.period[key] = [out.period[key][0] + yearOffset, out.period[key][1]];
  const lineage = out.lineage || {};
  const targets: [Rec[], string[]][] = [
    [Object.values<Rec>(out.factions).flatMap(f=>f.nominal_cause ?? []), ['expires_month']],
    [Object.values<Rec>(out.factions).flatMap(f=>f.split_origin ?? []), ['since_month']],
    [Object.values<Rec>(out.factions).flatMap(f => f.collective_diplomacy?.mandates ?? []), ['from_month', 'expires_month']],
    [Object.values<Rec>(out.factions).flatMap(f => f.landless ?? []), ['since_month']],
    [Object.values(out.persons), ['birth_month', 'died_month', 'pardoned_month']],
    [lineage.memberships ?? [], ['from', 'to']],
    [lineage.unions ?? [], ['from', 'to']],
    [Object.values(out.factions), ['extinct_month', 'head_changed_month', 'leadership_head_changed_month', 'authority_transferred_month', 'independent_since_month']],
    [Object.values(out.regions), ['last_control_change_month']],
    [Object.values<Rec>(out.regions).flatMap(r => r.relief_preparation ?? []), ['since_month']],
    [Object.values<Rec>(out.factions).flatMap((f) => f.retainer_pressure_progress ?? []), ['last_month']],
    [Object.values(out.campaigns), ['launch_month']],
    [Object.values(out.infiltrations || {}), ['start_month']],
    [out.defense_observations ?? [], ['month_index']],
    [out.invasion_motives ?? [], ['start_month', 'expires_month']],
    [out.passage_requests ?? [], ['start_month', 'fulfilled_month']],
    [out.war_grievances ?? [], ['month_index']],
    [out.reason_records ?? [], ['month_index']],
    [out.seat_wins ?? [], ['month_index']],
    [out.strategic_goals ?? [], ['since_month']],
    [Object.values<Rec>(out.released_corps_hqs || {}), ['released_month']],
    [Object.values<Rec>(out.theater_corps || {}), ['formed_month', 'commander_since']],
    [out.means_failures ?? [], ['month_index']],
    [Object.values<Rec>(out.factions).flatMap((f) => f.stub?.schedule ?? []), ['month_index']],
  ];
  for (const [records, keys] of targets) {
    for (const record of records) {
      for (const key of keys) if (key in record) record[key] = shift(record[key], offset);
    }
  }
  for (const birth of Object.values<Rec>(out.births || {})) {
    birth.window = birth.window.map((m: number | null) => shift(m, offset));
  }
  for (const f of Object.values<Rec>(out.factions)) {
    for (const link of [f.nominal_cause, f.nominal_house?.pending_refuge, f.landless]) {
      if (link) link.incident_id = shiftGeneratedId(link.incident_id, offset);
    }
    for (const field of ['head_change_incident_id', 'leadership_head_change_incident_id', 'authority_transfer_incident_id']) {
      if (typeof f[field] === 'string') f[field] = shiftGeneratedId(f[field], offset);
    }
  }
  const converted = structuredClone(interventions);
  for (const iv of converted) iv.month_index += offset;
  return { world: out as unknown as State, interventions: converted };
}

const shiftGeneratedId = (id: string, offset: number): string =>
  id.replace(/(?<![\p{L}\p{N}_])(inc|cmp|inf)-(\d+)-/gu, (_, p, n) => `${p}-${Number(n) + offset}-`);

const MONTH_KEYS = [
  'month_index', 'since_month', 'birth_month', 'died_month', 'pardoned_month', 'extinct_month', 'launch_month', 'head_changed_month', 'authority_transferred_month',
  'leadership_head_changed_month', 'independent_since_month', 'last_control_change_month', 'start_month', 'fulfilled_month', 'first_month', 'last_month', 'expires_month', 'from', 'to',
  'formed_month', 'commander_since', 'released_month',
];

/** 年号シフト世界の出力（年代記・状態）の絶対月を元へ戻す。 */
export function restoreMonths<T>(value: T, yearOffset = 100): T {
  const offset = -yearOffset * 12;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (isDict(v)) {
      const out: Rec = Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k), walk(x)]));
      for (const key of MONTH_KEYS) if (Number.isInteger(out[key])) out[key] += offset;
      if ('period' in out) {
        out.period = Object.fromEntries(Object.entries<number[]>(out.period)
          .map(([k, [y, m]]) => [k, [y - yearOffset, m]]));
      }
      if (isDict(out.attacks)) out.attacks = shiftAll(out.attacks as Record<string, number>, offset);
      for (const key of ['attacks_a', 'attacks_b']) {
        if (Array.isArray(out[key])) out[key] = out[key].map((m: number) => m + offset);
      }
      if ('window' in out) out.window = out.window.map((m: number) => m + offset);
      if (typeof out.path === 'string' && MONTH_KEYS.includes(out.path.split('.').at(-1)!)) {
        for (const key of ['before', 'after']) out[key] = shift(req(out, key), offset);
      }
      return out;
    }
    if (typeof v === 'string') {
      return shiftGeneratedId(v, offset);
    }
    return v;
  };
  return walk(value) as T;
}
