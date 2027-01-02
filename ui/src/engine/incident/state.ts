import { collectiveActive } from './collectiveDiplomacy.ts';
/** 状態の参照ヘルパ、正規化ハッシュ、不変条件の検査（§11-2, §11-7）。 */
import { floorDiv, compareStr, compareTuple, IncidentValueError, pyJson, req, safeInt, sha256Strict, sortedKeys } from './pycompat.ts';
import { VALID_MEMBERSHIP_KINDS } from './lineage.ts';
import { isClosedIsolated, normalizeCrossingValue } from './terrain.ts';
import type {
  DefenseObservation, Campaign, ConfigValues, Faction, Infiltration, Person, Region, Relation, State } from './types.ts';

export const ACTIVE_PHASES: readonly string[] = ['marching', 'occupying', 'retreating', 'besieging'];
export const TERMINAL_PHASES: readonly string[] = ['completed', 'retreated', 'aborted'];
export const FRIENDLY_KINDS: readonly string[] = ['alliance', 'subordinate', 'truce'];
export const VALID_RELATION_KINDS: readonly string[] = ['war', 'alliance', 'subordinate', 'truce', 'hostile'];
export const INFILTRATION_PHASES: readonly string[] = ['active', 'completed', 'aborted', 'exposed'];
export const NON_AGENT_ROLES: readonly string[] = ['head', 'de_facto_leader', 'house_authority'];
export const isNonAgentRole = (role: string, excludeWife = false): boolean =>
  NON_AGENT_ROLES.includes(role) || (excludeWife && role === 'wife');
export const DEFAULT_LOYALTY = 80;
export const HEALTH_KINDS: readonly string[] = ['robust', 'normal', 'frail'];

const DISPLAY_KEYS: readonly string[] = [
  'name', 'tuning_note', 'provisional_note', 'comment', 'replace_with', 'evidence_type',
];
const SCHEDULE_ACTIONS: readonly string[] = ['invade', 'withdraw', 'relation'];
const SCHEDULE_RELATIONS: readonly (string | null)[] = ['alliance', 'war', 'hostile', null];

export class InvariantViolationError extends Error {
  override name = 'InvariantViolationError';
}

/**
 * 状態を変えない区間（月ごとの判断の評価）だけで使う、読み取り結果の控え。種類ごとに、引数をキーにして持つ。
 * 状態は期間を通して同じオブジェクトを書き換えて使うので、状態に結び付けて区間の外へ残してはいけない。
 */
export interface ReadCache {
  state: State;
  memos: Record<string, Map<string, unknown>>;
  pairIndex?: Map<string, Relation>;
  friendlyPairs?: Set<string>;
  heads?: Set<string>;
  regionIds?: string[];
  factionIds?: string[];
  personIds?: string[];
  regionsByController?: Map<string, [string, Region][]>;
  freeNeighborsByFaction?: Map<string, Set<string>>;
  personsByFaction?: Map<string, [string, Person][]>;
  activeCampaigns?: readonly [string, Campaign][];
  activeInfiltrations?: readonly [string, Infiltration][];
  troops?: Map<string, number>;
  collapsed?: Map<string, boolean>;
}

const EMPTY_REGIONS: [string, Region][] = [];
const EMPTY_PERSONS: [string, Person][] = [];
const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

let readCache: ReadCache | null = null;

/** fn の間だけ state の読み取り結果を控える。fn は state を書き換えてはいけない。 */
export function withReadCache<T>(state: State, fn: () => T): T {
  const outer = readCache;
  readCache = { state, memos: {} };
  try {
    return fn();
  } finally {
    readCache = outer;
  }
}

export const getReadCache = (state: State): ReadCache | null => (readCache?.state === state ? readCache : null);

export const caching = (state: State): boolean => readCache?.state === state;

/** 区間の中なら kind と key の控えを返し、なければ計算して控える。区間の外と別の状態では毎回計算する。 */
export function cached<T>(state: State, kind: string, key: string, compute: () => T): T {
  const rc = getReadCache(state);
  if (!rc) return compute();
  const memo = rc.memos[kind] ??= new Map();
  const hit = memo.get(key);
  if (hit !== undefined || memo.has(key)) return hit as T;
  const value = compute();
  memo.set(key, value);
  return value;
}

export function sortedRegionIds(state: State): string[] {
  const rc = getReadCache(state);
  if (!rc) return sortedKeys(state.regions);
  return (rc.regionIds ??= sortedKeys(state.regions));
}

export function sortedFactionIds(state: State): string[] {
  const rc = getReadCache(state);
  if (!rc) return sortedKeys(state.factions);
  return (rc.factionIds ??= sortedKeys(state.factions));
}

export function sortedPersonIds(state: State): string[] {
  const rc = getReadCache(state);
  if (!rc) return sortedKeys(state.persons);
  return (rc.personIds ??= sortedKeys(state.persons));
}

export function regionsOfFaction(state: State, fid: string): [string, Region][] {
  const rc = getReadCache(state);
  if (!rc) return Object.entries(state.regions).filter(([, r]) => r.controller === fid);
  let index = rc.regionsByController;
  if (!index) {
    index = new Map<string, [string, Region][]>();
    for (const entry of Object.entries(state.regions)) {
      const controller = entry[1].controller;
      if (controller === null) continue;
      let list = index.get(controller);
      if (!list) { list = []; index.set(controller, list); }
      list.push(entry);
    }
    rc.regionsByController = index;
  }
  return index.get(fid) ?? EMPTY_REGIONS;
}

export function personsOfFaction(state: State, fid: string): [string, Person][] {
  const rc = getReadCache(state);
  if (!rc) return Object.entries(state.persons).filter(([, p]) => p.faction === fid);
  let index = rc.personsByFaction;
  if (!index) {
    index = new Map<string, [string, Person][]>();
    for (const entry of Object.entries(state.persons)) {
      const faction = entry[1].faction;
      if (faction == null) continue;
      let list = index.get(faction);
      if (!list) { list = []; index.set(faction, list); }
      list.push(entry);
    }
    rc.personsByFaction = index;
  }
  return index.get(fid) ?? EMPTY_PERSONS;
}

/** 仮勢力（史実の予定で動く勢力）かどうか。判定はこれだけで、固有名や年では分けない。 */
export const isStub = (state: { factions: Record<string, { stub?: unknown }> }, fid: string | null | undefined): boolean =>
  fid != null && state.factions[fid]?.stub != null;

export const isNominalHouse = (state: State, fid: string | null | undefined): boolean =>
  fid != null && !!state.factions[fid]?.nominal_house;

/** 崩壊: 存続しているが、領地も進行中の作戦も無い。名義の家は除く。 */
export const isCollapsed = (state: State, fid: string): boolean => {
  const rc = getReadCache(state);
  if (rc) {
    const map = (rc.collapsed ??= new Map<string, boolean>());
    const hit = map.get(fid);
    if (hit !== undefined) return hit;
    const value = req(state.factions, fid).exists && !isNominalHouse(state, fid)
      && regionsOfFaction(state, fid).length === 0
      && !activeCampaigns(state).some(([, c]) => c.attacker === fid);
    map.set(fid, value);
    return value;
  }
  return req(state.factions, fid).exists && !isNominalHouse(state, fid)
    && !Object.values(state.regions).some((r) => r.controller === fid)
    && !activeCampaigns(state).some(([, c]) => c.attacker === fid);
};

/** A mediated agreement may persist for an explicitly active collective even
 * when it has no territory or campaign. Outside the managed pair, preserve
 * territorial collapse semantics; this does not confer military capacity. */
export const isDiplomaticallyCollapsed = (state: State, fid: string, counterpart: string): boolean =>
  isCollapsed(state, fid) && !(collectiveActive(state.factions[fid])
    && state.mediated_pairs?.some(([a,b])=>(a===fid&&b===counterpart)||(b===fid&&a===counterpart)));

/** 無領（または層Cの孤立地域のみ）のまま数えている勢力（§11-79）。月の途中で領地・作戦・宗主を得た変化も拾う。 */
export const isAdrift = (state: State, fid: string, cfg?: ConfigValues): boolean => {
  const f = req(state.factions, fid);
  if ((f.landless?.since_month ?? null) === null || f.overlord || !f.exists || isNominalHouse(state, fid) || collectiveActive(f)) return false;
  if (isCollapsed(state, fid)) return true;
  if (!cfg || cfg.PROVISIONAL_VACANCY_CLOSED !== 1) return false;
  return regionsOfFaction(state, fid).every(([, r]) => isClosedIsolated(cfg, state.regions, r))
    && !activeCampaigns(state).some(([, c]) => c.attacker === fid);
};

/** [campaign_id, campaign] を ID 順で返す（呼び出し時点の一覧。要素は生きた参照）。返した配列は書き換えない。 */
export function activeCampaigns(state: State): readonly [string, Campaign][] {
  const rc = getReadCache(state);
  if (rc?.activeCampaigns) return rc.activeCampaigns;
  // 終わった作戦は期間とともに増え続けるので、絞り込んでから並べる（並びは全件を並べてから絞るのと同じ）
  const campaigns = state.campaigns;
  const active = Object.keys(campaigns).filter((cid) => ACTIVE_PHASES.includes(req(campaigns[cid], 'phase')));
  const result = active.sort(compareStr).map((cid): [string, Campaign] => [cid, campaigns[cid]]);
  if (rc) rc.activeCampaigns = result;
  return result;
}

/** 攻囲されている地域（§11-90）。 */
export function besiegedRegions(state: State): Set<string> {
  return new Set(Object.values(state.campaigns).filter((c) => c.phase === 'besieging').map((c) => c.target));
}

/**
 * 作戦の兵 amount を出した地域へ人数比で分ける（§11-90）。端数は起点。先頭は必ず起点で、
 * 後方からの合力がない作戦では全量が起点になる。
 */
export function campaignSplit(c: Campaign, amount: number): [string, number][] {
  const levy = c.rear_levy;
  if (!levy) return [[c.origin, amount]];
  const rear = levy.sources.map(([rid, n]): [string, number] => [rid, floorDiv(safeInt(amount * n), levy.total)]);
  return [[c.origin, rear.reduce((left, [, v]) => safeInt(left - v), amount)], ...rear];
}

export function factionTotalTroops(state: State, fid: string): number {
  const rc = getReadCache(state);
  if (rc) {
    const map = (rc.troops ??= new Map<string, number>());
    const hit = map.get(fid);
    if (hit !== undefined) return hit;
    let total = 0;
    for (const [, r] of regionsOfFaction(state, fid)) {
      total = safeInt(total + safeInt(r.garrison + r.mobilizable_troops));
    }
    for (const [, c] of activeCampaigns(state)) {
      if (c.attacker === fid) total = safeInt(total + c.troops_active);
    }
    map.set(fid, total);
    return total;
  }
  let total = 0;
  for (const r of Object.values(state.regions)) {
    if (r.controller === fid) total = safeInt(total + safeInt(r.garrison + r.mobilizable_troops));
  }
  for (const [, c] of activeCampaigns(state)) {
    if (c.attacker === fid) total = safeInt(total + c.troops_active);
  }
  return total;
}

export function isFriendly(state: State, a: string, b: string): boolean {
  const rc = getReadCache(state);
  if (!rc) {
    return req(state, 'relations').some((rel) => {
      if (!FRIENDLY_KINDS.includes(req(rel, 'kind'))) return false;
      const between = req(rel, 'between');
      return between.includes(a) && between.includes(b) && between.every((x) => x === a || x === b);
    });
  }
  let pairs = rc.friendlyPairs;
  if (!pairs) {
    pairs = new Set<string>();
    for (const rel of req(state, 'relations')) {
      if (!FRIENDLY_KINDS.includes(req(rel, 'kind'))) continue;
      const [x, y = x, ...rest] = new Set(req(rel, 'between'));
      if (x !== undefined && !rest.length) pairs.add(pairKeyOf(x, y));
    }
    rc.friendlyPairs = pairs;
  }
  return pairs.has(pairKeyOf(a, b));
}

/**
 * 国境を接する交戦中の仮勢力が自分か同盟相手へ出兵したことのある実勢力は、交戦していない勢力へ新しい戦線を開かない（§11-20）。
 * general が真（`FRONT_SUPPRESSION_GENERAL`、§11-52）なら、相手が仮勢力でなくてもよい。
 */
export function heldByStubFront(state: State, actor: string, holder: string | null, general = false, negligiblePercent = 0,
  recentMonths = 0, month?: number): boolean {
  if (holder === null) return false;
  // 無視できる弱さの相手は「前線」と数えない（§11-64）。前線抑制は対等な相手との二正面を避けるためのもの。
  if (negligiblePercent > 0
    && factionTotalTroops(state, holder) * 100 < factionTotalTroops(state, actor) * negligiblePercent) return false;
  const enemies = cached(state, 'enemies', actor, () => new Set<string | null>(req(state, 'relations')
    .filter((rel) => rel.kind === 'war' && rel.between.includes(actor))
    .flatMap((rel) => rel.between.filter((fid) => fid !== actor))));
  if (enemies.has(holder)) return false;
  // ここから先は相手に依らない
  return cached(state, general ? 'pinnedGeneral' : 'pinned', JSON.stringify([actor, recentMonths, month]), () =>
    regionsOfFaction(state, actor).some(([, r]) => req(r, 'neighbors').some((n) => {
      const neighbor = req(state.regions, n).controller;
      return enemies.has(neighbor) && (general || isStub(state, neighbor)) && hasMarchedOn(state, neighbor!, actor, recentMonths, month);
    })));
}

/** 終わった作戦も含め、attacker が actor の前線（今の支配地域に隣接する地域）または actor かその同盟相手の今の支配地域へ出兵した記録があるか。予定は読まない。 */
export const hasMarchedOn = (state: State, attacker: string, actor: string, recentMonths = 0, month?: number): boolean =>
  Object.values(state.campaigns).some((c) => {
    if (recentMonths > 0 && month !== undefined && !ACTIVE_PHASES.includes(c.phase)
      && month - c.launch_month > recentMonths) return false;
    const target = req(state.regions, c.target);
    const holder = target.controller;
    return c.attacker === attacker && (
      req(target, 'neighbors').some((n) => req(state.regions, n).controller === actor)
      || (holder !== null && (holder === actor
        || req(state, 'relations').some((rel) => rel.kind === 'alliance' && rel.between.includes(actor) && rel.between.includes(holder))))
    );
  });

export const loyaltyOf = (person: Person): number => {
  const stats = req(person, 'stats');
  return Object.hasOwn(stats, 'loyalty') ? stats.loyalty : DEFAULT_LOYALTY;
};

/** 丈夫さ（0〜100、未記入は50）。病死の計算が無い人物（生年が無く frail でもない）は null。 */
export function vitalityOf(person: Person): number | null {
  if (person.birth_month == null && person.health !== 'frail') return null;
  return person.stats.vitality ?? 50;
}

/** role の表記がずれた入力でも当主を当主として扱う。 */
export function isFactionHead(state: State, pid: string): boolean {
  if (req(req(state.persons, pid), 'role') === 'head') return true;
  const rc = getReadCache(state);
  if (!rc) return Object.values(state.factions).some((f) => f.head === pid);
  let heads = rc.heads;
  if (!heads) {
    heads = new Set<string>();
    for (const f of Object.values(state.factions)) if (f.head != null) heads.add(f.head);
    rc.heads = heads;
  }
  return heads.has(pid);
}

/** 指定が有効な間だけ、当主に代わって出陣を判断する。 */
export function effectiveAuthority(state: State, fid: string): string | null {
  const f = state.factions[fid];
  const id = f.de_facto_leader;
  const person = typeof id === 'string' && Object.hasOwn(state.persons, id) ? state.persons[id] : null;
  return f.exists && id != null && id !== f.head && person?.alive && !person.minor
    && person.faction === fid && person.role === 'de_facto_leader' ? id : null;
}

export const invasionDecisionMaker = (state: State, fid: string): string | null =>
  effectiveAuthority(state, fid) ?? state.factions[fid].head;

export function abdicationHead(state: State, fid: string): string | null {
  const f = state.factions[fid];
  const head = f.head === null ? null : state.persons[f.head];
  return f.exists && f.status === 'active' && !isStub(state, fid)
    && head?.alive && !head.minor && head.faction === fid ? f.head : null;
}

export function latestLeadershipChange(faction: Faction) {
  const legacy = faction.leadership_head_changed_month === undefined;
  const head = (legacy ? faction.head_changed_month : faction.leadership_head_changed_month) ?? null;
  const headId = legacy ? faction.head_change_incident_id : faction.leadership_head_change_incident_id;
  const authority = faction.authority_transferred_month ?? null;
  return authority !== null && (head === null || authority > head)
    ? { month: authority, incidentId: faction.authority_transfer_incident_id }
    : { month: head, incidentId: headId };
}

/** 自律領主は勢力の指揮系統の外にいる領主。当主は除く。 */
export const isAutonomousLord = (state: State, pid: string): boolean =>
  req(req(state.persons, pid), 'role') === 'lord' && !isFactionHead(state, pid);

/** [infiltration_id, infiltration] を ID 順で返す（呼び出し時点の一覧。要素は生きた参照）。返した配列は書き換えない。 */
export function activeInfiltrations(state: State): readonly [string, Infiltration][] {
  const rc = getReadCache(state);
  if (rc?.activeInfiltrations) return rc.activeInfiltrations;
  const all = state.infiltrations ?? {};
  const result = sortedKeys(all)
    .map((iid): [string, Infiltration] => [iid, all[iid]])
    .filter(([, i]) => req(i, 'phase') === 'active');
  if (rc) rc.activeInfiltrations = result;
  return result;
}

export const isActiveInfiltrationAgent = (state: State, pid: string): boolean =>
  activeInfiltrations(state).some(([, i]) => i.agent === pid);

/** 勢力が指揮官に任命できる成人の生存者を (leadership, valor, intellect) の高い順で返す。 */
export function freeCommanders(state: State, fid: string, excludeWife = false, scoped?:string): string[] {
  return Object.entries(state.persons)
    .filter(([pid, p]) => req(p, 'alive') && p.faction === fid && p.active_campaign_id === null && !p.minor
      && (!p.collective_command_only || pid===scoped) && p.role !== 'house_authority' && !(excludeWife && p.role === 'wife')
      && !isActiveInfiltrationAgent(state, pid) && !isAutonomousLord(state, pid))
    .map(([pid, p]) => {
      const s = req(p, 'stats');
      return [-req(s, 'leadership'), -req(s, 'valor'), -req(s, 'intellect'), pid] as const;
    })
    .sort(compareTuple)
    .map((key) => key[3]);
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (value !== null && typeof value === 'object') {
    const kept: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (!DISPLAY_KEYS.includes(k)) kept[k] = strip(v);
    return kept;
  }
  return value;
}

const sortByJson = <T>(items: T[], ensureAscii: boolean): T[] => items
  .map((item): [string, T] => [pyJson(item, { ensureAscii }), item])
  .sort((a, b) => compareStr(a[0], b[0]))
  .map(([, item]) => item);

export function canonicalStateHash(state: object): string {
  const data = strip(state) as Partial<State>;
  data.relations = sortByJson(
    (data.relations ?? []).map((rel) => ({ ...rel, between: [...req(rel, 'between')].sort(compareStr) })),
    true,
  );
  for (const region of Object.values(data.regions ?? {})) {
    region.neighbors = [...req(region, 'neighbors')].sort(compareStr);
    if (region.resource_bases) region.resource_bases = [...region.resource_bases].sort(compareStr);
    if (region.snow_edges) region.snow_edges = [...region.snow_edges].sort(compareStr);
  }
  // 予定の記述順は意味を持たない
  for (const f of Object.values(data.factions ?? {})) {
    if (f.stub) f.stub.schedule = [...req(f.stub, 'schedule')].sort((a, b) => compareStr(a.id, b.id));
  }
  for (const c of Object.values(data.theater_corps ?? {})) {
    c.regions = [...req(c, 'regions')].sort(compareStr);
  }
  const lin = data.lineage;
  if (lin !== null && typeof lin === 'object' && !Array.isArray(lin)) {
    if (lin.unions !== undefined) {
      lin.unions = sortByJson(lin.unions.map((u) => {
        const [a, b] = [req(u, 'a'), req(u, 'b')];
        return compareStr(a, b) <= 0 ? { ...u, a, b } : { ...u, a: b, b: a };
      }), false);
    }
    if (lin.memberships !== undefined) lin.memberships = sortByJson(lin.memberships, false);
  }
  const digest = sha256Strict(pyJson(data, { compact: true, ensureAscii: false }));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 仮勢力のデータ形式。隣接・相手の断絶・支配は実行時に変わるので、ここでは調べない。 */
function validateStubs(state: State, require: (ok: boolean, message: string) => void): void {
  const ids = new Set<string>();
  const has = (table: object | undefined, key: unknown) => typeof key === 'string' && Object.hasOwn(table ?? {}, key);
  for (const [fid, f] of Object.entries(state.factions)) {
    const stub: unknown = f.stub;
    if (stub === undefined) continue;
    const at = `factions.${fid}.stub`;
    require(isRecord(stub), `${at} must be an object`);
    const { replace_with: replaceWith, schedule } = stub as Record<string, unknown>;
    require(typeof replaceWith === 'string' && replaceWith.trim() !== '', `${at}.replace_with is empty`);
    require(Array.isArray(schedule), `${at}.schedule must be an array`);
    for (const entry of schedule as unknown[]) {
      require(isRecord(entry), `${at}.schedule has a non-object entry`);
      const e = entry as Record<string, unknown>;
      const id = e.id;
      require(typeof id === 'string' && id !== '' && !ids.has(id), `${at}.schedule id is empty or duplicated: ${id}`);
      ids.add(id as string);
      const where = `${at}.schedule.${id}`;
      require(Number.isSafeInteger(e.month_index), `${where}.month_index is not an integer`);
      require(SCHEDULE_ACTIONS.includes(e.action as string), `${where}.action is unknown`);
      if (e.action === 'relation') {
        require(has(state.factions, e.with) && e.with !== fid, `${where}.with is not another faction`);
        require(Object.hasOwn(e, 'relation') && SCHEDULE_RELATIONS.includes(e.relation as string | null),
          `${where}.relation is invalid`);
        continue;
      }
      require(has(state.regions, e.target), `${where}.target is not a region`);
      if (e.action !== 'invade') continue;
      require(has(state.regions, e.origin) && e.origin !== e.target, `${where}.origin is not another region`);
      require(!('commander' in e) || has(state.persons, e.commander) || has(state.births, e.commander),
        `${where}.commander is unknown`);
      const percent = e.commit_percent as number;
      require(!('commit_percent' in e) || (Number.isSafeInteger(percent) && percent >= 1 && percent <= 100),
        `${where}.commit_percent is out of range`);
    }
  }
}

export function validateInvariants(state: State): void {
  const factions = req(state, 'factions');
  const persons = req(state, 'persons');
  const regions = req(state, 'regions');
  const campaigns = req(state, 'campaigns');

  const require = (ok: boolean, message: string) => {
    if (!ok) throw new InvariantViolationError(message);
  };
  const exists = (fid: string) => Object.hasOwn(factions, fid) && req(factions[fid], 'exists');

  for (const [id, f] of Object.entries(factions)) {
    if (f.nominal_superior) {
      const seen = new Set([id]);
      for (let k: string|null|undefined=f.nominal_superior;k;k=factions[k].nominal_superior) {
        require(exists(k) && !seen.has(k), 'invalid nominal chain '+id);
        seen.add(k);
      }
    }
    const n=f.nominal_house;
    if (n) {
      require(!f.stub && !f.nominal_superior && Number.isSafeInteger(n.lean) && n.lean>=0, 'invalid nominal house '+id);
      for (const k of [n.host, n.lean_to]) if (k!==null) require(exists(k) && !factions[k].stub && !factions[k].nominal_house, 'invalid host '+k);
      if (n.pending_refuge) require(f.exists && f.status==='regency' && !f.head && !n.host && !n.lean_to && !n.lean
        && !!factions[n.pending_refuge.against] && !!n.pending_refuge.incident_id, 'invalid pending refuge');
    }
    if (f.nominal_cause) require(exists(f.nominal_cause.against) && Number.isSafeInteger(f.nominal_cause.expires_month), 'invalid cause');
  }
  for (const [id, f] of Object.entries(factions)) {
    const l = f.landless;
    if (!l) continue;
    require(f.exists && !f.stub && !f.nominal_house && Object.hasOwn(regions, l.region)
      && typeof l.incident_id === 'string' && l.incident_id !== ''
      && (l.since_month === null || Number.isSafeInteger(l.since_month)), 'invalid landless ' + id);
  }
  const goalFactions = new Set<string>();
  for (const g of state.strategic_goals ?? []) {
    require(Object.hasOwn(factions, g.faction) && Object.hasOwn(regions, g.target)
      && Object.hasOwn(persons, g.decided_by) && Number.isSafeInteger(g.since_month),
    'invalid strategic goal ' + g.faction);
    require(!goalFactions.has(g.faction), 'duplicate strategic goal ' + g.faction);
    goalFactions.add(g.faction);
  }
  // 月中にも走るので構造だけを検査する（相手の存続・生存・所属は月初の掃除が扱う）
  const failureKeys = new Set<string>();
  const targets = { region: regions, person: persons, faction: factions };
  const kinds: Record<string, string[]> = {
    invasion: ['region'], infiltration: ['region'], alliance: ['faction'], intrigue: ['person', 'region'],
  };
  for (const f of state.means_failures ?? []) {
    const label = 'invalid means failure ' + f.faction;
    require(Object.hasOwn(kinds, f.means) && kinds[f.means].includes(f.target_kind)
      && (f.cause === 'other' || (f.cause === 'defense' && f.means === 'invasion')), label);
    require(Object.hasOwn(factions, f.faction) && Object.hasOwn(targets[f.target_kind], f.target)
      && (f.against === null ? f.target_kind === 'region' : Object.hasOwn(factions, f.against))
      && Number.isSafeInteger(f.month_index) && Number.isSafeInteger(f.points) && f.points >= 1 && f.points <= 100, label);
    const key = JSON.stringify([f.faction, f.means, f.target_kind, f.target, f.against, f.cause]);
    require(!failureKeys.has(key), 'duplicate means failure ' + f.faction);
    failureKeys.add(key);
  }
  // 断絶や死亡の後も記録は残りうるので、存続・生存は問わない
  const refusalKeys = new Set<string>();
  for (const r of state.alliance_refusals ?? []) {
    const label = 'invalid alliance refusal ' + r.proposer;
    require(Object.hasOwn(factions, r.proposer) && Object.hasOwn(factions, r.target) && r.proposer !== r.target
      && Object.hasOwn(persons, r.target_head)
      && [r.common_enemy, r.adjacent_threat, r.hostile].every((v) => typeof v === 'boolean'), label);
    const key = JSON.stringify([r.proposer, r.target]);
    require(!refusalKeys.has(key), 'duplicate alliance refusal ' + r.proposer);
    refusalKeys.add(key);
  }
  // 頼んだ者は盤上の人物とは限らない（還俗前の者・領地も兵も持たない者を記録だけで置く）
  for (const r of state.passage_requests ?? []) {
    require(!!r.requester && !!r.source && Object.hasOwn(regions, r.destination)
      && Number.isSafeInteger(r.start_month), 'invalid passage request ' + r.requester);
  }
  const resistanceKeys = new Set<string>();
  for (const r of state.seat_resistances ?? []) {
    require(Object.hasOwn(factions, r.actor) && Object.hasOwn(factions, r.other) && r.actor !== r.other
      && Object.hasOwn(regions, r.region) && Object.hasOwn(persons, r.head), 'invalid seat resistance ' + r.actor);
    const key = JSON.stringify([r.actor, r.region]);
    require(!resistanceKeys.has(key), 'duplicate seat resistance ' + r.actor);
    resistanceKeys.add(key);
  }
  if (state.repulse_counts !== undefined) {
    require(state.repulse_counts !== null && typeof state.repulse_counts === 'object' && !Array.isArray(state.repulse_counts),
      'invalid repulse_counts');
    for (const [k, v] of Object.entries(state.repulse_counts)) {
      const m = /^(.+)->([^:]+):(.+)$/.exec(k);
      require(!!m && Object.hasOwn(factions, m[1]) && Object.hasOwn(regions, m[2]) && Object.hasOwn(factions, m[3])
        && m[1] !== m[3], 'invalid repulse_count key ' + k);
      require(typeof v === 'number' && Number.isSafeInteger(v) && v >= 1, 'invalid repulse_count value ' + k);
    }
  }
  for (const [rid, r] of Object.entries(regions)) {
    if (r.controller) require(!isNominalHouse(state, r.controller), 'nominal domain '+rid);
    const holder=r.resource_holder;
    if (holder) require(!!r.controller && (holder.kind==='head' || (holder.kind==='person'
      && persons[holder.person]?.alive && persons[holder.person].faction===r.controller)), 'invalid resource holder '+rid);
    if (r.resource_bases !== undefined) {
      require(Array.isArray(r.resource_bases), 'invalid resource_bases ' + rid);
      require(!holder, 'conflicting resource_holder and resource_bases ' + rid);
      const seen = new Set<string>();
      for (const pid of r.resource_bases) {
        require(typeof pid === 'string' && Object.hasOwn(persons, pid), `unknown resource_base ${rid}:${pid}`);
        require(!seen.has(pid), `duplicate resource_base ${rid}:${pid}`);
        seen.add(pid);
        require(!!r.controller && persons[pid].alive && persons[pid].faction === r.controller
          && !isFactionHead(state, pid), `invalid resource_base ${rid}:${pid}`);
      }
    }
    if (r.late_base != null) {
      require(Object.hasOwn(persons, r.late_base) && !persons[r.late_base].alive, 'invalid late_base ' + rid);
    }
    for (const field of ['population', 'kokudaka', 'devastation', 'garrison',
      'mobilizable_troops', 'supply_stock', 'occupation_months'] as const) {
      require(req(r, field) >= 0, `negative regions.${rid}.${field}`);
    }
    require(r.devastation <= 100, `regions.${rid}.devastation > 100`);
    if (r.provisional !== undefined && r.provisional !== true) {
      throw new IncidentValueError(`regions.${rid}.provisional must be true when set`);
    }
    if (r.appraised_kokudaka !== undefined && (!Number.isSafeInteger(r.appraised_kokudaka) || r.appraised_kokudaka <= 0)) {
      throw new IncidentValueError(`regions.${rid}.appraised_kokudaka must be a positive safe integer`);
    }
    for (const [nid, raw] of Object.entries(r.crossings ?? {})) {
      const fwd = normalizeCrossingValue(raw, `regions.${rid}.crossings.${nid}`);
      if (!req(r, 'neighbors').includes(nid)) throw new IncidentValueError(`regions.${rid}.crossings.${nid} is not a neighbor`);
      const backRaw = regions[nid]?.crossings?.[rid];
      const back = backRaw === undefined
        ? { obstacle: 'none' as const, route: 'unknown' as const }
        : normalizeCrossingValue(backRaw, `regions.${nid}.crossings.${rid}`);
      if (fwd.obstacle !== back.obstacle || fwd.route !== back.route) {
        throw new IncidentValueError(`asymmetric crossing between ${rid} and ${nid}`);
      }
    }
    if (r.snow_edges !== undefined) {
      if (!Array.isArray(r.snow_edges)) throw new IncidentValueError(`regions.${rid}.snow_edges must be an array`);
      if (new Set(r.snow_edges).size !== r.snow_edges.length) {
        throw new IncidentValueError(`regions.${rid}.snow_edges has duplicates`);
      }
      for (const nid of r.snow_edges) {
        if (typeof nid !== 'string' || !req(r, 'neighbors').includes(nid)) {
          throw new IncidentValueError(`regions.${rid}.snow_edges.${String(nid)} is not a neighbor`);
        }
        if (regions[nid]?.snow_edges?.includes(rid) !== true) {
          throw new IncidentValueError(`asymmetric snow_edges between ${rid} and ${nid}`);
        }
      }
    }
    for (const field of ['controller', 'occupier'] as const) {
      const fid = req(r, field);
      require(fid === null || exists(fid), `regions.${rid}.${field} is not an existing faction`);
    }
    if (r.relief_preparation != null) {
      const { phase, since_month } = r.relief_preparation;
      require(
        r.controller !== null && (phase === 'acquired' || phase === 'prepared')
          && Number.isInteger(since_month) && since_month >= 0,
        `regions.${rid}.relief_preparation is invalid`,
      );
    }
    if (r.last_control_change_month !== undefined) {
      require(
        Number.isInteger(r.last_control_change_month) && r.last_control_change_month >= 0,
        `regions.${rid}.last_control_change_month must be a non-negative integer`,
      );
    }
    const cid = req(r, 'occupying_campaign_id');
    require((r.occupier === null) === (cid === null), `regions.${rid} occupier/campaign mismatch`);
    if (r.occupier === null) {
      require(r.occupation_months === 0, `regions.${rid} occupation_months without occupier`);
    } else {
      const c = cid !== null && Object.hasOwn(campaigns, cid) ? campaigns[cid] : null;
      require(
        c !== null && req(c, 'phase') === 'occupying' && req(c, 'attacker') === r.occupier
          && req(c, 'target') === rid && r.occupation_months >= 1,
        `regions.${rid} occupation is inconsistent`,
      );
    }
  }

  for (const [fid, f] of Object.entries(factions)) {
    for (const field of ['treasury_supply', 'maintainable_troops', 'exhaustion'] as const) {
      require(req(f, field) >= 0, `negative factions.${fid}.${field}`);
    }
    require(f.exhaustion <= 100, `factions.${fid}.exhaustion > 100`);
    const head = req(f, 'head');
    const collective = f.collective_diplomacy;
    if (collective) {
      const label = `factions.${fid}.collective_diplomacy`;
      require(typeof collective.active === 'boolean'
        && typeof collective.generation === 'string' && !!collective.generation
        && typeof collective.revision === 'string' && !!collective.revision
        && Array.isArray(collective.mandates), `${label} invalid identity`);
      require(!collective.active || (collectiveActive(f) && f.de_facto_leader == null), `${label} must be headless`);
      const ids = new Set<string>();
      for (const m of collective.mandates) {
        require(typeof m.id === 'string' && !!m.id && !ids.has(m.id)
          && typeof m.generation === 'string' && !!m.generation && typeof m.revision === 'string' && !!m.revision
          && m.counterpart !== fid && Object.hasOwn(factions, m.counterpart)
          && (m.counterpart_generation === undefined || (typeof m.counterpart_generation === 'string' && !!m.counterpart_generation))
          && ['propose_alliance', 'accept_alliance', 'make_peace', 'renew_peace'].includes(m.purpose)
          && Number.isSafeInteger(m.from_month) && Number.isSafeInteger(m.expires_month)
          && m.from_month < m.expires_month && [true, false, null].includes(m.assent), `${label} invalid mandate`);
        ids.add(m.id);
      }
    }
    if (head !== null) {
      require(Object.hasOwn(persons, head), `factions.${fid} head ${head} not in persons`);
      require(req(persons[head], 'alive'), `factions.${fid} has a dead head`);
      require(req(persons[head], 'faction') === fid, `factions.${fid} head ${head} of another faction`);
    }
    require(f.de_facto_leader == null || effectiveAuthority(state, fid) !== null,
      `factions.${fid}.de_facto_leader must be a living adult of that faction, distinct from the head`);
    require(f.authority_transferred_month == null || Number.isSafeInteger(f.authority_transferred_month),
      `factions.${fid}.authority_transferred_month must be an integer`);
    require(f.authority_transfer_incident_id == null || typeof f.authority_transfer_incident_id === 'string',
      `factions.${fid}.authority_transfer_incident_id must be a string`);
    for (const hid of f.heirs ?? []) {
      require(Object.hasOwn(persons, hid), `factions.${fid} heir ${hid} not in persons`);
    }
    const favored = f.favored_heir ?? null;
    require(favored === null || Object.hasOwn(persons, favored), `factions.${fid}.favored_heir not in persons`);
    const overlord = f.overlord ?? null;
    if (overlord !== null) {
      require(overlord !== fid && exists(overlord), `factions.${fid}.overlord is not another existing faction`);
      require(!isNominalHouse(state, fid) && !isNominalHouse(state, overlord),
        `factions.${fid}.overlord involves nominal house`);
      const seenOverlords = new Set<string>([fid]);
      let cur: string | null | undefined = overlord;
      while (cur != null) {
        require(!seenOverlords.has(cur), `factions.${fid}.overlord cycle involving ${cur}`);
        seenOverlords.add(cur);
        cur = factions[cur]?.overlord;
      }
      const lordRel = (state.relations ?? []).find((rel) =>
        rel.between.includes(fid) && rel.between.includes(overlord) && rel.between.every((x) => x === fid || x === overlord));
      require(lordRel === undefined || lordRel.kind === 'subordinate',
        `factions.${fid}.overlord ${overlord} conflicts with relation ${lordRel?.kind}`);
    }
    const home = f.home_region ?? null;
    require(home === null || Object.hasOwn(regions, home), `factions.${fid}.home_region is not a region`);
    const seat = f.seat_region ?? null;
    require(seat === null || Object.hasOwn(regions, seat), `factions.${fid}.seat_region is not a region`);
    if (!req(f, 'exists')) {
      require(req(f, 'status') === 'extinct' && head === null, `factions.${fid} extinct but has status/head`);
    }
  }

  validateStubs(state, require);

  const besieged = new Set<string>();
  for (const [cid, c] of Object.entries(campaigns)) {
    require(req(c, 'troops_active') >= 0 && req(c, 'supply_carried') >= 0, `negative campaign ${cid}`);
    if (ACTIVE_PHASES.includes(req(c, 'phase'))) {
      const commander = req(persons, req(c, 'commander'));
      require(c.troops_active > 0, `active campaign ${cid} has no troops`);
      require(!isNominalHouse(state, c.attacker), 'nominal campaign');
      require(exists(req(c, 'attacker')), `active campaign ${cid} of a non-existing faction`);
      require(req(commander, 'alive'), `active campaign ${cid} has a dead commander`);
      require(!commander.minor, `active campaign ${cid} has a minor commander`);
      require(req(commander, 'faction') === c.attacker, `campaign ${cid} commander of another faction`);
      require(req(commander, 'active_campaign_id') === cid, `campaign ${cid} commander link broken`);
      if (c.phase === 'occupying') {
        require(req(regions, req(c, 'target')).occupying_campaign_id === cid, `campaign ${cid} holds no region`);
      }
      if (c.phase === 'besieging') {
        require(!besieged.has(req(c, 'target')), `region ${c.target} has two besiegers`);
        const targetController = req(regions, c.target).controller;
        require(targetController !== c.attacker, `campaign ${cid} besieges own region ${c.target}`);
        require(targetController === null || !isFriendly(state, c.attacker, targetController),
          `campaign ${cid} besieges friendly region ${c.target}`);
        besieged.add(c.target);
      }
    } else {
      require(TERMINAL_PHASES.includes(c.phase), `campaign ${cid} unknown phase`);
      require(c.troops_active === 0 && c.supply_carried === 0, `terminal campaign ${cid} holds forces`);
    }
  }

  for (const [pid, p] of Object.entries(persons)) {
    if (p.location != null) {
      require(Object.hasOwn(regions, p.location) && (p.faction === null || !p.alive), `persons.${pid}.location is invalid`);
    }
    if (req(p, 'alive') && req(p, 'faction') !== null) {
      require(exists(p.faction!), `living person ${pid} belongs to non-existing faction ${p.faction}`);
    }
    const cid = req(p, 'active_campaign_id');
    if (cid !== null) {
      require(p.alive, `dead person ${pid} is on a campaign`);
      const c = Object.hasOwn(campaigns, cid) ? campaigns[cid] : null;
      require(
        c !== null && ACTIVE_PHASES.includes(c.phase) && c.commander === pid,
        `persons.${pid}.active_campaign_id is stale`,
      );
    }
  }

  const pairs = new Set<string>();
  for (const rel of state.relations ?? []) {
    require(VALID_RELATION_KINDS.includes(req(rel, 'kind')), `relation has unknown kind: ${rel.kind}`);
    for (const fid of req(rel, 'between')) {
      require(exists(fid), `relation includes non-existing faction ${fid}`);
    }
    const pair = [...new Set(rel.between)].sort(compareStr);
    require(pair.length === 2, `relation is not between two factions: ${rel.between}`);
    const key = JSON.stringify(pair);
    require(!pairs.has(key), `duplicate relation for ${pair}`);
    pairs.add(key);
    for (const field of ['since_month', 'expires_month', 'last_month'] as const) {
      require(rel[field] === undefined || Number.isSafeInteger(rel[field]), `invalid ${field} for ${key}`);
    }
    for (const [fid, month] of Object.entries(rel.attacks ?? {})) {
      require(rel.kind === 'war' && rel.between.includes(fid) && Number.isSafeInteger(month), `invalid war progress for ${key}`);
    }
    const progress = rel.war_progress;
    if (progress !== undefined) {
      require(Number.isSafeInteger(progress?.last_month), `invalid war progress for ${key}`);
      for (const months of [progress.attacks_a, progress.attacks_b]) {
        require(Array.isArray(months) && months.every(Number.isSafeInteger), `invalid attacks for ${key}`);
      }
    }
  }

  for (const [pid, p] of Object.entries(persons)) {
    const loyalty = loyaltyOf(p);
    require(loyalty >= 0 && loyalty <= 100, `persons.${pid} loyalty out of range`);
    const vitality = p.stats.vitality ?? 50;
    require(vitality >= 0 && vitality <= 100, `persons.${pid} vitality out of range`);
    const by = p.subverted_by ?? null;
    require(by === null || exists(by), `persons.${pid}.subverted_by is not an existing faction`);
    require(by === null || !p.alive || by !== p.faction, `persons.${pid}.subverted_by is own faction ${by}`);
    require(p.health === undefined || HEALTH_KINDS.includes(p.health), `persons.${pid}.health is unknown`);
    const load = p.mortality_load;
    require(load === undefined || (Number.isSafeInteger(load) && load >= 0), `persons.${pid}.mortality_load is invalid`);
    const limit = p.mortality_limit;
    require(limit === undefined || (Number.isSafeInteger(limit) && limit >= 1),
      `persons.${pid}.mortality_limit is invalid`);
  }

  const agents = new Set<string>();
  for (const [iid, i] of Object.entries(state.infiltrations ?? {})) {
    require(INFILTRATION_PHASES.includes(req(i, 'phase')), `infiltration ${iid} unknown phase`);
    const progress = req(i, 'progress');
    require(progress >= 0 && progress <= 100 && req(i, 'months_active') >= 0, `infiltration ${iid} out of range`);
    if (i.phase !== 'active') continue;
    const actor = req(i, 'actor');
    require(!isNominalHouse(state, actor) && !isNominalHouse(state, i.target_faction), 'nominal infiltration');
    require(!isStub(state, actor) && !isStub(state, i.target_faction), `infiltration ${iid} involves a stub faction`);
    const agent = req(i, 'agent');
    require(exists(actor), `infiltration ${iid} of a non-existing faction`);
    require(Object.hasOwn(regions, req(i, 'target_region')), `infiltration ${iid} unknown region`);
    const region = regions[i.target_region];
    const holder = region.controller;
    require(holder !== actor, `infiltration ${iid} targets its own region`);
    require(req(i, 'target_faction') === holder, `infiltration ${iid} target_faction is stale`);
    for (const other of [holder, region.occupier]) {
      require(other === null || !isFriendly(state, actor, other), `infiltration ${iid} targets a friendly faction`);
    }
    require(Object.hasOwn(persons, agent), `infiltration ${iid} unknown agent`);
    const p = persons[agent];
    require(p.alive && !p.minor && p.faction === actor && !NON_AGENT_ROLES.includes(req(p, 'role'))
      && !isFactionHead(state, agent) && p.active_campaign_id === null,
    `infiltration ${iid} has an unavailable agent`);
    require(!agents.has(agent), `agent ${agent} holds two infiltrations`);
    agents.add(agent);
  }

  for (const m of state.lineage?.memberships ?? []) {
    require(VALID_MEMBERSHIP_KINDS.includes(req(m, 'kind')), `invalid membership kind: ${m.kind}`);
    const start = m.from ?? null;
    const end = m.to ?? null;
    require(start === null || end === null || start <= end, `membership of ${m.person} ends before start`);
  }

  if (state.released_corps_hqs !== undefined) {
    require(isRecord(state.released_corps_hqs), 'invalid released_corps_hqs');
    const sites = new Set<string>();
    for (const [pid, r] of Object.entries(state.released_corps_hqs)) {
      require(isRecord(r) && Object.hasOwn(persons, pid) && Object.hasOwn(factions, r.faction)
        && Object.hasOwn(regions, r.hq) && !sites.has(r.hq) && Number.isSafeInteger(r.released_month),
        `invalid released_corps_hqs ${pid}`);
      sites.add(r.hq);
    }
  }
  if (state.theater_corps !== undefined) {
    require(state.theater_corps !== null && typeof state.theater_corps === 'object' && !Array.isArray(state.theater_corps),
      'invalid theater_corps');
    const seenCmd = new Set<string>();
    const seenReg = new Set<string>();
    for (const [cid, c] of Object.entries(state.theater_corps)) {
      const label = `invalid theater_corps ${cid}`;
      require(c !== null && typeof c === 'object' && c.id === cid, label);
      require(exists(c.faction) && !isStub(state, c.faction) && !isNominalHouse(state, c.faction), label);
      const p = Object.hasOwn(persons, c.commander) ? persons[c.commander] : null;
      require(p !== null && p.alive && !p.minor && p.faction === c.faction
        && !isFactionHead(state, c.commander) && effectiveAuthority(state, c.faction) !== c.commander
        && p.role !== 'house_authority' && !isActiveInfiltrationAgent(state, c.commander), label);
      require(!seenCmd.has(c.commander), `duplicate corps commander ${c.commander}`);
      seenCmd.add(c.commander);
      require(Array.isArray(c.regions) && c.regions.length > 0 && c.regions.includes(c.hq), label);
      for (const rid of c.regions) {
        require(Object.hasOwn(regions, rid) && regions[rid].controller === c.faction, `${label} region ${rid}`);
        require(!seenReg.has(rid), `duplicate corps region ${rid}`);
        seenReg.add(rid);
      }
      require(Number.isSafeInteger(c.formed_month) && Number.isSafeInteger(c.commander_since), label);
    }
  }

  for (const [bid, b] of Object.entries(state.births ?? {})) {
    if (req(b, 'status') === 'pending') {
      require(!Object.hasOwn(persons, bid), `pending birth ${bid} already exists in persons`);
    }
  }

  const parentage = state.lineage?.parentage ?? {};
  const color = new Map<string, number>();
  const checkCycle = (node: string) => {
    color.set(node, 1);
    const entry = Object.hasOwn(parentage, node) ? parentage[node] : null;
    if (entry) {
      for (const field of ['father', 'mother'] as const) {
        const parent = entry[field] ?? null;
        if (parent !== null) {
          require(color.get(parent) !== 1, `lineage cycle involving ${parent}`);
          if ((color.get(parent) ?? 0) === 0 && Object.hasOwn(parentage, parent)) checkCycle(parent);
        }
      }
    }
    color.set(node, 2);
  };
  for (const child of sortedKeys(parentage)) {
    if ((color.get(child) ?? 0) === 0) checkCycle(child);
  }
}

/** 守備の観測（§11-35）があと何か月有効か。 */
export function observationMonthsLeft(observation: DefenseObservation, cfg: ConfigValues, month: number): number {
  const age = month - observation.month_index;
  return age < 0 ? 0 : Math.max(0, cfg.INVASION_MEMORY_MONTHS - age);
}
