import type { ConfigValues, Person, State, StateDiff } from './types.ts';
import { IncidentValueError, floorDiv, safeInt } from './pycompat.ts';
import { ageGripPercent, personAgeMonths } from './aging.ts';
import { activeCampaigns, isNominalHouse, factionTotalTroops, invasionDecisionMaker } from './state.ts';
import type { Context } from './context.ts';

/**
 * 掌握。cfg と month を渡し AGING_ENABLED=1 のときだけ、平均の後に加齢係数を掛けて切り捨てる。
 * それ以外は従来の (統率+政治)/2 とビット単位で一致する。
 */
const grip = (leader?: Person, month?: number, cfg?: ConfigValues) => {
  if (!leader || leader.minor) return 0;
  const base = floorDiv(safeInt(leader.stats.leadership + leader.stats.politics), 2);
  if (!cfg || cfg.AGING_ENABLED !== 1 || month === undefined) return base;
  return floorDiv(safeInt(base * ageGripPercent(personAgeMonths(leader, month), cfg)), 100);
};

const rawPower = (troops: number, leader?: Person, month?: number, cfg?: ConfigValues) =>
  safeInt(troops * (100 + grip(leader, month, cfg)));

/** 家の内外で同じ式を使い、割合を求めるまで丸めない。 */
export function power(troops: number, leader?: Person) {
  return rawPower(troops, leader) / 200;
}
export function share(a: number, b: number) {
  return a + b ? Math.floor((100 * a) / (a + b)) : null;
}
export function factionPower(s: State, id: string) {
  const leader = invasionDecisionMaker(s, id);
  return power(factionTotalTroops(s, id), leader ? s.persons[leader] : undefined);
}

/** 勢力の兵（支配地域と出兵中の作戦）を100倍した整数で「本人」「家臣ごと」「帰属不明」へ振り分ける。 */
function allocateFactionTroops(
  s: State,
  fid: string,
  principal: string,
  basePercent: number,
): { self: number; vassals: Record<string, number>; unknown: number } {
  let self = 0;
  let unknown = 0;
  const vassals: Record<string, number> = {};
  const add = (rid: string, troops: number) => {
    if (troops === 0) return;
    const r = s.regions[rid];
    if (r.controller !== fid) {
      unknown = safeInt(unknown + safeInt(troops * 100));
      return;
    }
    const holder = r.resource_holder;
    if (holder) {
      const scaled = safeInt(troops * 100);
      if (holder.kind === 'head' || holder.person === principal) self = safeInt(self + scaled);
      else vassals[holder.person] = safeInt((vassals[holder.person] ?? 0) + scaled);
      return;
    }
    const bases = basePercent > 0 ? r.resource_bases : undefined;
    if (bases && bases.length > 0) {
      const totalPercent = safeInt(bases.length * basePercent);
      if (totalPercent > 100) throw new IncidentValueError(`regions.${rid}.resource_bases exceeds 100%`);
      const each = safeInt(troops * basePercent);
      for (const pid of bases) {
        if (pid === principal) self = safeInt(self + each);
        else vassals[pid] = safeInt((vassals[pid] ?? 0) + each);
      }
      unknown = safeInt(unknown + safeInt(troops * safeInt(100 - totalPercent)));
      return;
    }
    unknown = safeInt(unknown + safeInt(troops * 100));
  };
  for (const [rid, r] of Object.entries(s.regions)) {
    if (r.controller === fid) add(rid, safeInt(r.garrison + r.mobilizable_troops));
  }
  for (const [, c] of activeCampaigns(s)) {
    if (c.attacker === fid) add(c.origin, c.troops_active);
  }
  return { self, vassals, unknown };
}

/** 未帰属の兵を相手側、自分側に全て寄せた両端を返す。 */
export function internalShare(s: State, fid: string, pid: string): [number, number] | null {
  const head = s.factions[fid].head;
  if (!head || head === pid) return null;
  const { self, vassals, unknown: unknown100 } = allocateFactionTroops(s, fid, head, 0);
  const a = (vassals[pid] ?? 0) / 100;
  const b = self / 100;
  const unknown = unknown100 / 100;
  if (!a && !b && !unknown) return null;
  const fraction = (x: number, y: number) => share(power(x, s.persons[pid]), power(y, s.persons[head]))!;
  return [fraction(a, b + unknown), fraction(a + unknown, b)];
}

export interface HouseAuthorityDetail {
  bounds: { lower: number; upper: number };
  /** AGING_ENABLED=1 のとき、算定に入った人物（当主・帰属兵を持つ家臣・帰属不明兵の寄せ先）に生年月の欠測があれば true。 */
  ageUnknown: boolean;
}

/** 侵攻判断者の実権の両端（§11-41）。upper は帰属不明を本人へ、lower は掌握最大の成人家臣へ寄せる。 */
export function houseAuthorityDetail(
  s: State,
  cfg: ConfigValues,
  fid: string,
  month?: number,
): HouseAuthorityDetail | null {
  const aging = cfg.AGING_ENABLED === 1;
  if (aging && month === undefined) throw new IncidentValueError('houseAuthority requires month when AGING_ENABLED=1');
  const maker = invasionDecisionMaker(s, fid);
  if (!maker) return null;
  const { self, vassals, unknown } = allocateFactionTroops(s, fid, maker, cfg.ATTESTED_BASE_PERCENT);
  let vassalPower = 0;
  let ageUnknown = false;
  const noBirth = (p?: Person) => p !== undefined && (p.birth_month ?? null) === null;
  for (const [pid, troops100] of Object.entries(vassals)) {
    vassalPower = safeInt(vassalPower + rawPower(troops100, s.persons[pid], month, cfg));
    if (aging && noBirth(s.persons[pid])) ageUnknown = true;
  }
  const me = s.persons[maker];
  if (aging && noBirth(me)) ageUnknown = true;
  let best: Person | undefined;
  let bestGrip = -1;
  for (const [pid, p] of Object.entries(s.persons)) {
    if (pid !== maker && p.alive && p.faction === fid && !p.minor) {
      const g = grip(p, month, cfg);
      if (g > bestGrip) {
        bestGrip = g;
        best = p;
      }
    }
  }
  if (aging && unknown > 0 && noBirth(best)) ageUnknown = true;
  const lower = share(rawPower(self, me, month, cfg), safeInt(vassalPower + rawPower(unknown, best, month, cfg)));
  const upper = share(rawPower(safeInt(self + unknown), me, month, cfg), vassalPower);
  if (lower === null || upper === null) return null;
  return { bounds: { lower, upper }, ageUnknown };
}

export function houseAuthority(
  s: State,
  cfg: ConfigValues,
  fid: string,
  month?: number,
): { lower: number; upper: number } | null {
  return houseAuthorityDetail(s, cfg, fid, month)?.bounds ?? null;
}

export function rebellionBase(s: State, cfg: ConfigValues, fid: string, pid: string) {
  if (
    !Object.values(s.regions).some(
      (r) => r.controller === fid && r.resource_holder?.kind === 'person' && r.resource_holder.person === pid,
    )
  )
    return null;
  const lower = internalShare(s, fid, pid)?.[0];
  return lower != null && lower >= cfg.REBELLION_BASE_PERCENT ? lower : null;
}

export function root(s: State, id: string): string | null {
  let next = s.factions[id].nominal_superior;
  while (next) {
    id = next;
    next = s.factions[id].nominal_superior;
  }
  return s.factions[id].nominal_house ? id : null;
}
export function real(s: State, id: string) {
  const f = s.factions[id];
  return f?.exists && !f.stub && !isNominalHouse(s, id);
}
export function nominal(s: State, cfg: ConfigValues, m: number, a: string, h: string | null) {
  if (!h || a === h || !real(s, a) || !real(s, h)) return { score: 0 };
  const cause = s.factions[a].nominal_cause;
  if (cause?.against === h && m < cause.expires_month)
    return { score: cfg.NOMINAL_CAUSE_BONUS, kind: 'house_absorbed', cause };
  const tree = root(s, a);
  if (!tree || root(s, h) !== tree) return { score: 0 };
  return s.factions[tree].nominal_house!.host === a
    ? { score: 0, kind: 'house_absorbed' }
    : { score: -cfg.NOMINAL_DEFIANCE_PENALTY, kind: 'house_usurped' };
}

export function clearNominal(ctx: Context, d: StateDiff[], id: string, successor: string | null = null) {
  const { factions } = ctx.state;
  const oldHost = factions[id].nominal_house?.host;
  // 勝者が敗者の下位にいる場合は、残る枝を引き継ぐ前に循環を防ぐ。
  if (successor) {
    let parent = factions[successor].nominal_superior;
    while (parent && parent !== id) parent = factions[parent].nominal_superior;
    if (parent === id) ctx.set(d, 'factions', successor, 'nominal_superior', factions[id].nominal_superior ?? null);
  }
  for (const [key, f] of Object.entries(factions)) {
    const set = (field: string, v: unknown) => ctx.set(d, 'factions', key, field, v);
    if (f.nominal_superior === id) set('nominal_superior', successor);
    if (f.nominal_cause && (key === id || key === oldHost || f.nominal_cause.against === id))
      set('nominal_cause', null);
    const n = f.nominal_house;
    if (n && (key === id || n.host === id || n.lean_to === id))
      set('nominal_house', {
        host: key === id || n.host === id ? null : n.host,
        lean_to: null,
        lean: 0,
        pending_refuge: key === id ? null : (n.pending_refuge ?? null),
      });
  }
  if (factions[id].nominal_superior) ctx.set(d, 'factions', id, 'nominal_superior', null);
}

/** 私領の兵は家の総兵力には入るが、当主の直轄軍として寄寓を保証できない。 */
export function protectionGain(s: State, fid: string, excess: number) {
  const total = factionTotalTroops(s, fid);
  if (!total) return 0;
  const privateLand = (id: string) => {
    const r = s.regions[id];
    return r.controller === fid && r.resource_holder?.kind === 'person' && r.resource_holder.person !== s.factions[fid].head;
  };
  let privateTroops = 0;
  for (const [id, r] of Object.entries(s.regions)) {
    if (privateLand(id)) privateTroops += r.garrison + r.mobilizable_troops;
  }
  for (const [, campaign] of activeCampaigns(s)) {
    if (campaign.attacker === fid && privateLand(campaign.origin)) privateTroops += campaign.troops_active;
  }
  return Math.floor(excess * (total - privateTroops) / total);
}
