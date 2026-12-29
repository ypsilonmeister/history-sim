/** 系譜（血統・家所属・婚姻関係・幼少・継承資格・出生）と系譜データ合成（DESIGN.md §11-7）。 */
import type { Context } from './context.ts';
import { compareTuple, IncidentValueError, req, safeInt, sortedKeys } from './pycompat.ts';
import type { Birth, Person, State, StateDiff } from './types.ts';

export const DEFAULT_HEIR_MEMBERSHIP_KINDS: readonly string[] = ['birth', 'adoption', 'founded'];
export const VALID_MEMBERSHIP_KINDS: readonly string[] = ['birth', 'adoption', 'marriage', 'founded'];
export const VALID_HEIR_STATUSES: readonly string[] = ['known', 'partial', 'unknown', 'none'];

/** engine.core.month_index と同じ。 */
export const monthIndex = (year: number, month: number | null): number => safeInt(year * 12 + (month || 1));

export const computeMinor = (birthMonth: number | null, monthIdx: number, adultAge: number): boolean =>
  birthMonth !== null && safeInt(monthIdx - birthMonth) < safeInt(adultAge * 12);

/** birth_month がある人物だけ minor を同期する（未設定ならキーを付けない）。 */
export function syncPersonMinor(person: Person, monthIdx: number, adultAge: number): void {
  const birthMonth = person.birth_month ?? null;
  if (birthMonth !== null) person.minor = computeMinor(birthMonth, monthIdx, adultAge);
}

export function syncMinors(state: State, monthIdx: number, adultAge: number): void {
  for (const person of Object.values(req(state, 'persons'))) syncPersonMinor(person, monthIdx, adultAge);
}

export function inInterval(monthIdx: number, start: number | null, end: number | null): boolean {
  if (start !== null && monthIdx < start) return false;
  if (end !== null && monthIdx > end) return false;
  return true;
}

export function hasHouseMembership(state: State, pid: string, house: string, kinds: readonly string[],
  monthIdx: number): boolean {
  return (state.lineage?.memberships ?? []).some((m) =>
    req(m, 'person') === pid && req(m, 'house') === house && kinds.includes(req(m, 'kind'))
    && inInterval(monthIdx, m.from ?? null, m.to ?? null));
}

export function hasUnion(state: State, a: string, b: string, monthIdx: number): boolean {
  return (state.lineage?.unions ?? []).some((u) => {
    const [x, y] = [req(u, 'a'), req(u, 'b')];
    const samePair = (x === a || x === b) && (y === a || y === b) && (a === x || a === y) && (b === x || b === y);
    return samePair && inInterval(monthIdx, u.from ?? null, u.to ?? null);
  });
}

/** 死亡した月はまだ生存とみなす。開始時点で死亡し died_month がない人物は常に不成立。 */
export function personAliveAt(person: Person, monthIdx: number): boolean {
  if (req(person, 'alive')) return true;
  const diedMonth = person.died_month ?? null;
  return diedMonth !== null && diedMonth >= monthIdx;
}

/** house が断絶しているか、断絶月（最大値）、原因 incident_id 列を返す。勢力を持たない house は断絶しない。 */
export function houseExtinction(state: State, house: string | null): [boolean, number | null, string[]] {
  const members = sortedKeys(state.factions)
    .map((fid) => state.factions[fid])
    .filter((f) => (f.house ?? null) === house);
  if (!members.length || members.some((f) => f.exists)) return [false, null, []];
  const months = members.map((f) => f.extinct_month ?? null).filter((m): m is number => m !== null);
  if (!months.length) return [true, null, []];
  const maxMonth = months.reduce((a, b) => Math.max(a, b));
  const causalIds = members
    .filter((f) => (f.extinct_month ?? null) === maxMonth && f.extinct_incident_id)
    .map((f) => f.extinct_incident_id!);
  return [true, maxMonth, causalIds];
}

export interface HeirCandidate {
  person: string;
  eligible: boolean;
  reason: string | null;
}

const headsElsewhere = (state: State, fid: string): Set<string | null> => new Set(
  Object.entries(state.factions)
    .filter(([otherFid, f]) => otherFid !== fid && f.exists && f.head !== null)
    .map(([, f]) => f.head),
);

/** heirs を順位順に調べ、[最初の適格者 or null, 調べた候補一覧] を返す。 */
export function evaluateHeirs(state: State, fid: string, monthIdx: number, exclude?: (pid: string) => string | null): [string | null, HeirCandidate[]] {
  const { factions, persons } = state;
  const faction = req(factions, fid);
  const otherHeads = headsElsewhere(state, fid);
  const house = faction.house ?? null;
  const kinds = faction.heir_membership_kinds ?? DEFAULT_HEIR_MEMBERSHIP_KINDS;

  const candidates: HeirCandidate[] = [];
  for (const pid of faction.heirs ?? []) {
    const person = req(persons, pid);
    let reason: string | null = null;
    if (!person.alive) reason = 'dead';
    else if (otherHeads.has(pid)) reason = 'head_elsewhere';
    else if (person.faction !== fid) reason = 'other_faction';
    else if (house !== null && !hasHouseMembership(state, pid, house, kinds, monthIdx)) reason = 'not_in_house';

    if (reason === null && exclude) reason = exclude(pid);
    candidates.push({ person: pid, eligible: reason === null, reason });
    if (reason === null) return [pid, candidates];
  }
  return [null, candidates];
}

export interface KinCandidate {
  person: string;
  /** 1: 家に属する当主の子、2: 家の成人、3: 家の未成年、4: 家の外の血縁（継ぐときに養子として家に入る。養子を認めない家では選ばない）。 */
  tier: 1 | 2 | 3 | 4;
}

/**
 * 一覧の後継ぎも復位する前当主もいない家で、当主 head の跡を継げる一門を順位順に返す
 * （docs/decisions/2026-12-29_issue-280_kin-succession.md）。
 * 同じ段の中は、他家へ養子に出ていない者、成人、年長（生年不明は後）、ID の順。
 */
export function kinHeirs(state: State, fid: string, head: string | null, monthIdx: number): KinCandidate[] {
  const faction = req(state.factions, fid);
  const house = faction.house ?? null;
  const kinds = faction.heir_membership_kinds ?? DEFAULT_HEIR_MEMBERSHIP_KINDS;
  const memberships = state.lineage?.memberships ?? [];
  const otherHeads = headsElsewhere(state, fid);
  const inHouse = (pid: string) => house !== null && hasHouseMembership(state, pid, house, kinds, monthIdx);
  // 継承を認めない所属（婚姻など）で家にいる者は、養子に入れ直さない
  const hasHouse = (pid: string) => house !== null && hasHouseMembership(state, pid, house, VALID_MEMBERSHIP_KINDS, monthIdx);
  const canAdopt = kinds.includes('adoption');
  const adoptedAway = (pid: string) => memberships.some((m) =>
    m.person === pid && m.kind === 'adoption' && m.house !== house && inInterval(monthIdx, m.from ?? null, m.to ?? null));

  const ranked: { candidate: KinCandidate; order: number[] }[] = [];
  for (const pid of sortedKeys(state.persons)) {
    const person = state.persons[pid];
    if (!person.alive || person.faction !== fid || pid === head || otherHeads.has(pid)) continue;
    const entry = state.lineage?.parentage?.[pid];
    const parents = [entry?.father, entry?.mother].filter((id): id is string => id != null);
    const childOfHead = head !== null && parents.includes(head);
    let tier: KinCandidate['tier'];
    if (inHouse(pid)) tier = childOfHead ? 1 : person.minor ? 3 : 2;
    else if (canAdopt && !hasHouse(pid) && (childOfHead || parents.some(inHouse))) tier = 4;
    else continue;
    ranked.push({
      candidate: { person: pid, tier },
      order: [tier, Number(adoptedAway(pid)), Number(!!person.minor), person.birth_month ?? Number.MAX_SAFE_INTEGER],
    });
  }
  // sort は安定なので、すべて同じなら ID 順が残る
  return ranked.sort((a, b) => compareTuple(a.order, b.order)).map((r) => r.candidate);
}

/** 家の外の血縁を、勢力の家へ養子として入れる。勢力に家がなければ何もしない。 */
export function adoptInto(ctx: Context, diffs: StateDiff[], pid: string, fid: string): void {
  const house = ctx.state.factions[fid].house ?? null;
  if (house === null) return;
  const membership = { person: pid, house, kind: 'adoption', from: ctx.month_index, to: null };
  ((ctx.state.lineage ??= {}).memberships ??= []).push(membership);
  diffs.push({ path: 'lineage.memberships', before: null, after: { ...membership } });
}

function windowOf(window: unknown[]): [unknown, unknown] {
  if (!Array.isArray(window) || window.length !== 2) throw new IncidentValueError('window must have two elements');
  return [window[0], window[1]];
}

/** Python の range(max(from, w_start), w_end + 1)。 */
function remainingMonths(birth: Birth, from: number): number[] {
  const [start, end] = windowOf(req(birth, 'window')) as [number, number];
  const months: number[] = [];
  for (let m = Math.max(from, safeInt(start)); m <= safeInt(end); m++) months.push(m);
  return months;
}

/** 出生月 birthMonth が成立するか（受胎月 c = birthMonth - gestationMonths）。 */
export function feasible(state: State, birth: Birth, birthMonth: number, gestationMonths: number): boolean {
  const c = safeInt(birthMonth - gestationMonths);
  const mother = req(state.persons, req(birth, 'mother'));
  const father = req(state.persons, req(birth, 'father'));
  if (!(req(mother, 'alive') && personAliveAt(mother, c))) return false;
  if (!personAliveAt(father, c)) return false;
  if (!hasUnion(state, birth.father, birth.mother, c)) return false;
  const [isExtinct, extMonth] = houseExtinction(state, req(birth, 'house'));
  if (isExtinct && (extMonth === null || c > extMonth)) return false;
  return true;
}

/** 受胎済みかつ成立可能な heir_to == fid の pending 出生 ID を ID 順で返す。 */
export function pregnantHeirs(state: State, fid: string, monthIdx: number, gestationMonths: number): string[] {
  const births = state.births ?? {};
  return sortedKeys(births).filter((childId) => {
    const b = births[childId];
    if (req(b, 'status') !== 'pending' || b.heir_to !== fid) return false;
    return remainingMonths(b, monthIdx).some((month) =>
      safeInt(month - gestationMonths) <= monthIdx && feasible(state, b, month, gestationMonths));
  });
}

function cancelReasonAndLinks(state: State, birth: Birth, monthIdx: number, gestationMonths: number):
  [string, string[]] {
  const remaining = remainingMonths(birth, monthIdx);
  if (!remaining.length) return ['window_closed', []];

  const mother = req(state.persons, req(birth, 'mother'));
  const father = req(state.persons, req(birth, 'father'));
  const [isExtinct, extMonth, extIds] = houseExtinction(state, req(birth, 'house'));

  const parentFails = remaining.map((b) =>
    !(mother.alive && personAliveAt(mother, b - gestationMonths) && personAliveAt(father, b - gestationMonths)));
  const unionFails = remaining.map((b) => !hasUnion(state, birth.father, birth.mother, b - gestationMonths));
  const houseFails = remaining.map((b) => isExtinct && (extMonth === null || b - gestationMonths > extMonth));

  const parentLinks = () => {
    const links: string[] = [];
    if (!mother.alive && mother.death_incident_id) links.push(mother.death_incident_id);
    if (remaining.some((b) => !personAliveAt(father, b - gestationMonths))) {
      const fidInc = father.death_incident_id;
      if (fidInc && !links.includes(fidInc)) links.push(fidInc);
    }
    return links;
  };

  const all = (xs: boolean[]) => xs.every(Boolean);
  const any = (xs: boolean[]) => xs.some(Boolean);
  for (const check of [all, any]) {
    if (check(parentFails)) return ['parent_dead', parentLinks()];
    if (check(unionFails)) return ['union_ended', []];
    if (check(houseFails)) return ['house_extinct', [...extIds]];
  }
  return ['window_closed', []];
}

function resolveBirthFaction(state: State, birth: Birth): string | null {
  const { factions, persons } = state;
  const existing = (fid: string | null): fid is string =>
    fid !== null && Object.hasOwn(factions, fid) && factions[fid].exists;

  const heirTo = birth.heir_to ?? null;
  if (existing(heirTo)) return heirTo;

  const house = req(birth, 'house');
  const motherFac = req(persons, birth.mother).faction;
  const fatherFac = req(persons, birth.father).faction;
  const houseFactions = sortedKeys(factions)
    .filter((fid) => factions[fid].exists && (factions[fid].house ?? null) === house);
  if (houseFactions.length) {
    if (motherFac !== null && houseFactions.includes(motherFac)) return motherFac;
    if (fatherFac !== null && houseFactions.includes(fatherFac)) return fatherFac;
    return houseFactions[0];
  }

  if (existing(motherFac)) return motherFac;
  if (existing(fatherFac)) return fatherFac;
  return null;
}

/** pending 出生を ID 順に評価し、生成または中止を行う。戻り値は当月生まれた child_id -> incident_id。 */
export function resolveBirths(ctx: Context): Map<string, string> {
  const state = ctx.state;
  const births = state.births;
  const bornThisMonth = new Map<string, string>();
  if (!births) return bornThisMonth;

  const now = ctx.month_index;
  const gestation = ctx.config.GESTATION_MONTHS;

  for (const childId of sortedKeys(births)) {
    const b = births[childId];
    if (req(b, 'status') !== 'pending') continue;
    const [wStart, wEnd] = windowOf(req(b, 'window')) as [number, number];
    if (wStart <= now && now <= wEnd && feasible(state, b, now, gestation)) {
      const assignedFaction = resolveBirthFaction(state, b);
      const heirTo = b.heir_to ?? null;
      const addHeir = heirTo !== null && Object.hasOwn(state.factions, heirTo) && state.factions[heirTo].exists;
      const record = ctx.emit('person_born', {
        roles: { person: childId, father: b.father, mother: b.mother, faction: assignedFaction },
        outcome: { house: req(b, 'house'), faction: assignedFaction, heir_to: addHeir ? heirTo : null },
      });
      const diffs = record.state_diffs;
      ctx.set(diffs, 'births', childId, 'status', 'born');

      const person: Person = {
        alive: true,
        faction: assignedFaction,
        role: 'retainer',
        active_campaign_id: null,
        birth_month: now,
        stats: structuredClone(req(b, 'stats')),
      };
      if ((b.name ?? null) !== null) person.name = b.name;
      syncPersonMinor(person, now, ctx.config.ADULT_AGE);
      state.persons[childId] = person;
      diffs.push({ path: `persons.${childId}`, before: null, after: structuredClone(person) });

      const lin = (state.lineage ??= {});
      const parentage = (lin.parentage ??= {});
      const parentRec = { father: b.father, mother: b.mother };
      parentage[childId] = parentRec;
      diffs.push({ path: `lineage.parentage.${childId}`, before: null, after: { ...parentRec } });

      const membership = { person: childId, house: b.house, kind: 'birth', from: now, to: null };
      (lin.memberships ??= []).push(membership);
      diffs.push({ path: 'lineage.memberships', before: null, after: { ...membership } });

      if (addHeir) {
        const afterHeirs = [...req(state.factions[heirTo], 'heirs'), childId];
        ctx.set(diffs, 'factions', heirTo, 'heirs', afterHeirs);
      }

      bornThisMonth.set(childId, record.incident_id);
      continue;
    }

    const stillPossible = remainingMonths(b, now).some((month) => feasible(state, b, month, gestation));
    if (!stillPossible) {
      const [reason, links] = cancelReasonAndLinks(state, b, now, gestation);
      const record = ctx.emit('birth_cancelled', {
        roles: { person: childId, father: req(b, 'father'), mother: req(b, 'mother') },
        causalLinks: links,
        outcome: { reason, house: req(b, 'house') },
      });
      const diffs = record.state_diffs;
      ctx.set(diffs, 'births', childId, 'status', 'cancelled');
      ctx.set(diffs, 'births', childId, 'cancel_incident_id', record.incident_id);
    }
  }

  return bornThisMonth;
}

export interface GenealogyDoc {
  persons?: {
    id: string;
    name?: string | null;
    birth?: unknown;
    add?: { faction?: string | null; role?: string; stats: Record<string, number> } | null;
  }[];
  factions?: {
    id: string;
    house?: string | null;
    heirs?: string[];
    heir_status?: string;
    absorbers?: string[];
    heir_membership_kinds?: string[];
  }[];
  parentage?: { child: string; father?: string | null; mother?: string | null }[];
  memberships?: { person: string; house: string; kind: string; from?: unknown; to?: unknown }[];
  unions?: { a: string; b: string; from?: unknown; to?: unknown }[];
  births?: {
    child: string;
    name?: string | null;
    father: string;
    mother: string;
    house: string;
    heir_to?: string | null;
    window: unknown[];
    stats: Record<string, number>;
  }[];
}

function ymToIndex(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val) && val.length === 2 && val.every((x) => Number.isSafeInteger(x))) {
    return monthIndex(val[0] as number, val[1] as number);
  }
  throw new IncidentValueError(`expected [year, month] or null, got: ${JSON.stringify(val)}`);
}

/** E1 形式の state に系譜データ doc を合成した新しい state を返す。source・calendar は落とす。 */
export function applyGenealogy(state: State, doc: GenealogyDoc): State {
  const out = structuredClone(state);
  const persons = req(out, 'persons');
  const factions = req(out, 'factions');
  const hasPerson = (id: string) => Object.hasOwn(persons, id);
  const hasFaction = (id: string) => Object.hasOwn(factions, id);
  const fail = (message: string): never => {
    throw new IncidentValueError(message);
  };

  for (const entry of doc.persons ?? []) {
    const pid = req(entry, 'id');
    const add = entry.add ?? null;
    if (add !== null) {
      if (hasPerson(pid)) fail(`person already exists: ${pid}`);
      const fac = add.faction ?? null;
      if (fac !== null && !hasFaction(fac)) fail(`unknown faction for added person ${pid}: ${fac}`);
      const p: Person = {
        alive: true,
        faction: fac,
        role: Object.hasOwn(add, 'role') ? add.role! : 'retainer',
        active_campaign_id: null,
        stats: structuredClone(req(add, 'stats')),
      };
      if ((entry.name ?? null) !== null) p.name = entry.name!;
      persons[pid] = p;
    } else if (!hasPerson(pid)) {
      fail(`unknown person: ${pid}`);
    }
    if ((entry.birth ?? null) !== null) persons[pid].birth_month = ymToIndex(entry.birth);
  }

  for (const entry of doc.factions ?? []) {
    const fid = req(entry, 'id');
    if (!hasFaction(fid)) fail(`unknown faction: ${fid}`);
    const f = factions[fid];
    for (const hid of entry.heirs ?? []) {
      if (!hasPerson(hid)) fail(`unknown heir ${hid} in faction ${fid}`);
    }
    for (const afid of entry.absorbers ?? []) {
      if (!hasFaction(afid)) fail(`unknown absorber ${afid} in faction ${fid}`);
    }
    if (Object.hasOwn(entry, 'heir_status') && !VALID_HEIR_STATUSES.includes(entry.heir_status!)) {
      fail(`invalid heir_status for ${fid}: ${entry.heir_status}`);
    }
    if (Object.hasOwn(entry, 'house')) f.house = entry.house;
    if (Object.hasOwn(entry, 'heirs')) f.heirs = [...entry.heirs!];
    if (Object.hasOwn(entry, 'heir_status')) f.heir_status = entry.heir_status!;
    if (Object.hasOwn(entry, 'absorbers')) f.absorbers = [...entry.absorbers!];
    if (Object.hasOwn(entry, 'heir_membership_kinds')) f.heir_membership_kinds = [...entry.heir_membership_kinds!];
  }

  if (!Object.hasOwn(out, 'lineage')) out.lineage = { parentage: {}, memberships: [], unions: [] };
  const lin = out.lineage!;
  const parentage = (lin.parentage ??= {});
  const memberships = (lin.memberships ??= []);
  const unions = (lin.unions ??= []);

  for (const entry of doc.parentage ?? []) {
    const child = req(entry, 'child');
    const father = entry.father ?? null;
    const mother = entry.mother ?? null;
    if (!hasPerson(child)) fail(`unknown child in parentage: ${child}`);
    if (father !== null && !hasPerson(father)) fail(`unknown father in parentage: ${father}`);
    if (mother !== null && !hasPerson(mother)) fail(`unknown mother in parentage: ${mother}`);
    parentage[child] = { father, mother };
  }

  for (const entry of doc.memberships ?? []) {
    const pid = req(entry, 'person');
    if (!hasPerson(pid)) fail(`unknown person in membership: ${pid}`);
    const kind = req(entry, 'kind');
    if (!VALID_MEMBERSHIP_KINDS.includes(kind)) fail(`invalid membership kind: ${kind}`);
    memberships.push({
      person: pid,
      house: req(entry, 'house'),
      kind,
      from: ymToIndex(entry.from),
      to: ymToIndex(entry.to),
    });
  }

  for (const entry of doc.unions ?? []) {
    const a = req(entry, 'a');
    const b = req(entry, 'b');
    if (!hasPerson(a)) fail(`unknown person in union: ${a}`);
    if (!hasPerson(b)) fail(`unknown person in union: ${b}`);
    unions.push({ a, b, from: ymToIndex(entry.from), to: ymToIndex(entry.to) });
  }

  const births = (out.births ??= {});
  for (const entry of doc.births ?? []) {
    const child = req(entry, 'child');
    if (hasPerson(child)) fail(`birth child already in persons: ${child}`);
    const father = req(entry, 'father');
    const mother = req(entry, 'mother');
    if (!hasPerson(father)) fail(`unknown father in birth ${child}: ${father}`);
    if (!hasPerson(mother)) fail(`unknown mother in birth ${child}: ${mother}`);
    const heirTo = entry.heir_to ?? null;
    if (heirTo !== null) {
      if (!hasFaction(heirTo)) fail(`unknown heir_to in birth ${child}: ${heirTo}`);
      const fHouse = factions[heirTo].house ?? null;
      if (fHouse !== null && fHouse !== req(entry, 'house')) {
        fail(`birth ${child} house ${entry.house} != faction ${heirTo} house ${fHouse}`);
      }
    }
    const [wStart, wEnd] = windowOf(req(entry, 'window'));
    const rec: Birth = {
      status: 'pending',
      father,
      mother,
      house: req(entry, 'house'),
      window: [ymToIndex(wStart), ymToIndex(wEnd)] as number[],
      stats: structuredClone(req(entry, 'stats')),
      heir_to: heirTo,
      cancel_incident_id: null,
    };
    if ((entry.name ?? null) !== null) rec.name = entry.name!;
    births[child] = rec;
  }

  return out;
}
