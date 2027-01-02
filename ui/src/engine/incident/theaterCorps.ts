/** 継続的な方面軍（Issue #32）。循環を避け、下位層のみを参照する。 */
import { rememberReleasedHqs } from './independenceSeat.ts';
import type { Context } from './context.ts';
import { DEFAULT_HEIR_MEMBERSHIP_KINDS, hasHouseMembership } from './lineage.ts';
import { compareStr, compareTuple, floorDiv, safeInt, sortedKeys } from './pycompat.ts';
import { relationKind, seatOf } from './relations.ts';
import {
  activeCampaigns, effectiveAuthority, factionTotalTroops, freeCommanders, isActiveInfiltrationAgent,
  isAutonomousLord, isFactionHead, isFriendly, isNominalHouse, isStub,
  latestLeadershipChange, loyaltyOf,
} from './state.ts';
import { isClosedVacancy } from './terrain.ts';
import type { ConfigValues, State, TheaterCorps } from './types.ts';

const MIN_APPOINT_LOYALTY = 55;

export function corpsOfRegion(state: State, rid: string): TheaterCorps | null {
  for (const c of Object.values(state.theater_corps ?? {})) {
    if (c.regions.includes(rid)) return c;
  }
  return null;
}

export function corpsOfCommander(state: State, pid: string): TheaterCorps | null {
  for (const c of Object.values(state.theater_corps ?? {})) {
    if (c.commander === pid) return c;
  }
  return null;
}

/** 中央の出兵を率いられる人物。軍団長は担当方面に残す。能力の高い順。 */
export function centralCommanders(state: State, cfg: ConfigValues, fid: string): string[] {
  return freeCommanders(state, fid, cfg.NON_COMBATANT_WIFE_ENABLED === 1).filter((pid) => !corpsOfCommander(state, pid));
}

export function corpsRegionsOfFaction(state: State, fid: string): Set<string> {
  const out = new Set<string>();
  for (const c of Object.values(state.theater_corps ?? {})) {
    if (c.faction === fid) for (const r of c.regions) out.add(r);
  }
  return out;
}

/** 家の総兵力に占める軍団の兵（%）。担当地域の兵と、そこから軍団長が率いて出た兵を数える。 */
export function corpsTroopShare(state: State, corps: TheaterCorps): number {
  const total = factionTotalTroops(state, corps.faction);
  if (total <= 0) return 0;
  let held = 0;
  for (const rid of corps.regions) {
    const r = state.regions[rid];
    if (r?.controller === corps.faction) held = safeInt(held + safeInt(r.garrison + r.mobilizable_troops));
  }
  for (const [, camp] of activeCampaigns(state)) {
    if (camp.attacker === corps.faction && camp.commander === corps.commander
      && corps.regions.includes(camp.origin)) {
      held = safeInt(held + camp.troops_active);
    }
  }
  return floorDiv(safeInt(held * 100), total);
}

export function isOwnHouseMember(state: State, fid: string, pid: string, month: number): boolean {
  const f = state.factions[fid];
  const house = f?.house ?? null;
  if (!house) return false;
  return hasHouseMembership(state, pid, house, f.heir_membership_kinds ?? DEFAULT_HEIR_MEMBERSHIP_KINDS, month);
}

/** 軍団長が自制する外交先: 友好相手（同盟・従属・停戦）および同盟相手の従属勢力（#494 の教訓）。 */
export function corpsAttackBlockedByDiplomacy(state: State, fid: string, holder: string | null): boolean {
  if (holder === null || holder === fid) return false;
  if (isFriendly(state, fid, holder)) return true;
  const lord = state.factions[holder]?.overlord;
  return lord != null && relationKind(state, fid, lord) === 'alliance';
}

/** 方面軍長の自律勾配（忠誠の月次低下量 >= 0）。自一門は誤離反を防ぐため厳格化する。 */
export function corpsAutonomyDecay(state: State, cfg: ConfigValues, corps: TheaterCorps, month: number): number {
  if (corpsTroopShare(state, corps) < cfg.THEATER_CORPS_MIN_SHARE_PERCENT) return 0;
  const f = state.factions[corps.faction];
  const cmd = state.persons[corps.commander];
  const head = f?.head ? state.persons[f.head] : null;
  if (!f?.exists || !cmd?.alive || !head?.alive) return 0;
  const changed = latestLeadershipChange(f).month;
  const unsettled = changed !== null && month - changed <= cfg.SUCCESSION_UNSETTLED_MONTHS;
  const exhausted = f.exhaustion >= 70;
  const subverted = cmd.subverted_by != null && cmd.subverted_by !== corps.faction;
  if (isOwnHouseMember(state, corps.faction, corps.commander, month)) {
    return (subverted || (exhausted && unsettled)) ? 1 : 0;
  }
  const outmatches = safeInt(cmd.stats.ambition + cmd.stats.leadership) > safeInt(head.stats.politics + head.stats.leadership);
  let decay = 0;
  if (exhausted) decay += 1;
  if (unsettled) decay += 1;
  if (subverted) decay += 1;
  if (outmatches && (f.exhaustion >= 50 || unsettled)) decay += 1;
  return Math.min(2, decay);
}

const best = (keys: (number | string)[][]) => (keys.sort(compareTuple)[0]?.[3] ?? null) as string | null;

/** 石高が最大の地域。同じならID順で先。 */
const richest = (state: State, rids: string[]): string =>
  rids.reduce((b, r) => (state.regions[r].kokudaka > state.regions[b].kokudaka ? r : b), rids[0]);

function commanderEligible(state: State, cfg: ConfigValues, fid: string, pid: string): boolean {
  // 当主の父系の直系尊属は中央に残す。血縁が欠けた先は推定しない。
  const seen = new Set<string>();
  for (let id = state.factions[fid].head; id && !seen.has(id); id = state.lineage?.parentage?.[id]?.father ?? null) {
    if (id === pid) return false;
    seen.add(id);
  }
  const p = state.persons[pid];
  return p.alive && !p.minor && p.faction === fid && !isFactionHead(state, pid) && effectiveAuthority(state, fid) !== pid
    && p.role !== 'house_authority' && !(cfg.NON_COMBATANT_WIFE_ENABLED === 1 && p.role === 'wife')
    && !isActiveInfiltrationAgent(state, pid);
}

/** 支配交代・死亡・断絶・工作員化などで無効になった軍団と地域を即座に整理する。 */
export function reconcileTheaterCorps(ctx: Context): void {
  const { state, config: cfg } = ctx;
  const table = state.theater_corps;
  if (!table) return;
  const next: Record<string, TheaterCorps> = {};
  for (const cid of sortedKeys(table)) {
    const c = table[cid];
    const f = state.factions[c.faction];
    if (!f?.exists || isStub(state, c.faction) || isNominalHouse(state, c.faction)) continue;
    if (!commanderEligible(state, cfg, c.faction, c.commander)) continue;
    const regs = c.regions.filter((rid) => state.regions[rid].controller === c.faction);
    if (!regs.length) continue;
    const hq = regs.includes(c.hq) ? c.hq : richest(state, regs);
    next[cid] = { ...c, hq, regions: regs };
  }
  state.theater_corps = next;
}

/** 既任方面軍の委任を維持できる、現に後見されている当主。空位や単なる実権者は後見としない。 */
export function guardedCorpsWard(state: State, fid: string): string | null {
  const f = state.factions[fid];
  const head = f.head ? state.persons[f.head] : null;
  const g = f.guardian;
  return head?.alive && head.minor && head.birth_month != null && head.faction === fid && g && g.ward === f.head
    && effectiveAuthority(state, fid) === g.person && !isActiveInfiltrationAgent(state, g.person) ? g.ward : null;
}

/** 外縁の連結成分を、複数前線（距離2以上で互いに別の敵）または直径3以上のときに方面ごとへ分ける。 */
export function partitionTheaterComponent(
  state: State,
  cfg: ConfigValues,
  fid: string,
  comp: string[],
  prevCorps: TheaterCorps[],
): string[][] {
  if (comp.length <= 2) return [comp];
  const compSet = new Set(comp);
  const dists = new Map<string, Map<string, number>>();
  let maxDiam = 0;
  for (const start of comp) {
    const dm = new Map<string, number>([[start, 0]]);
    const q = [start];
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      const du = dm.get(u)!;
      for (const nb of state.regions[u].neighbors) {
        if (compSet.has(nb) && !dm.has(nb)) {
          dm.set(nb, du + 1);
          if (du + 1 > maxDiam) maxDiam = du + 1;
          q.push(nb);
        }
      }
    }
    dists.set(start, dm);
  }
  const dist = (a: string, b: string) => dists.get(a)?.get(b) ?? Infinity;

  const fronts = new Map<string, Set<string>>();
  for (const rid of comp) {
    const s = new Set<string>();
    for (const nb of state.regions[rid].neighbors) {
      const nr = state.regions[nb];
      if (!isClosedVacancy(cfg, nr) && nr.controller !== null && nr.controller !== fid && !isFriendly(state, fid, nr.controller)) {
        s.add(nr.controller);
      }
    }
    fronts.set(rid, s);
  }
  let distinctFronts = false;
  for (let i = 0; i < comp.length && !distinctFronts; i++) {
    const fu = fronts.get(comp[i])!;
    if (!fu.size) continue;
    for (let j = i + 1; j < comp.length; j++) {
      const fv = fronts.get(comp[j])!;
      if (!fv.size || dist(comp[i], comp[j]) < 2) continue;
      if ([...fu].some((e) => !fv.has(e)) && [...fv].some((e) => !fu.has(e))) {
        distinctFronts = true;
        break;
      }
    }
  }
  if (maxDiam < 3 && !distinctFronts) return [comp];

  const seeds: string[] = [];
  const koku = (r: string) => state.regions[r].kokudaka;
  const minDist = (r: string) => seeds.reduce((m, s) => Math.min(m, dist(r, s)), Infinity);
  const prevHqs = [...new Set(prevCorps.map((c) => c.hq).filter((hq) => compSet.has(hq)))]
    .sort((a, b) => compareTuple([-koku(a), a], [-koku(b), b]));
  for (const hq of prevHqs) if (seeds.every((s) => dist(s, hq) >= 2)) seeds.push(hq);
  if (!seeds.length) {
    const fronted = comp.filter((r) => fronts.get(r)!.size > 0);
    seeds.push(richest(state, fronted.length ? fronted : comp));
  }
  if (distinctFronts) {
    const covered = new Set<string>(seeds.flatMap((s) => [...fronts.get(s)!]));
    while (true) {
      const pick = comp
        .filter((r) => minDist(r) >= 2 && [...fronts.get(r)!].some((e) => !covered.has(e)))
        .sort((a, b) => compareTuple([-minDist(a), -koku(a), a], [-minDist(b), -koku(b), b]))[0];
      if (!pick) break;
      seeds.push(pick);
      for (const e of fronts.get(pick)!) covered.add(e);
    }
  }
  while (true) {
    const pick = comp
      .filter((r) => minDist(r) >= 2)
      .sort((a, b) => compareTuple([-minDist(a), -koku(a), a], [-minDist(b), -koku(b), b]))[0];
    if (!pick) break;
    seeds.push(pick);
  }
  if (seeds.length <= 1) return [comp];

  const prevByHq = new Map<string, Set<string>>();
  for (const c of prevCorps) prevByHq.set(c.hq, new Set(c.regions));
  const buckets = new Map<string, string[]>(seeds.map((s) => [s, []]));
  for (const rid of comp) {
    const owner = [...seeds].sort((a, b) => compareTuple(
      [dist(a, rid), prevByHq.get(a)?.has(rid) ? 0 : 1, -koku(a), a],
      [dist(b, rid), prevByHq.get(b)?.has(rid) ? 0 : 1, -koku(b), b],
    ))[0];
    buckets.get(owner)!.push(rid);
  }
  return [...buckets.values()].filter((b) => b.length > 0).map((b) => b.sort(compareStr));
}

/** 月末に外縁の連結成分から方面軍を編成・継続・解散する。 */
export function syncTheaterCorps(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  const prev = state.theater_corps ?? {};
  const next: Record<string, TheaterCorps> = {};
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    if (!f.exists || isStub(state, fid) || isNominalHouse(state, fid) || f.status !== 'active' || !f.head) continue;
    const head = state.persons[f.head];
    if (!head?.alive) continue;
    // 幼主の下では、#384 の正式な後見人がその当主の実権を持つ間だけ、
    // 所属・担当地が今も有効な軍団を継続する。別人の新任や委任範囲の拡張はしない。
    let previousDistrict: Map<string, string> | undefined;
    if (head.minor) {
      if (guardedCorpsWard(state, fid) === null) continue;
      previousDistrict = new Map();
      for (const c of Object.values(prev)) if (c.faction === fid && commanderEligible(state, cfg, fid, c.commander)) {
        for (const rid of c.regions) previousDistrict.set(rid, c.id);
      }
    }
    const own = sortedKeys(state.regions).filter((rid) => state.regions[rid].controller === fid);
    const activeCount = own.filter((rid) => {
      const r = state.regions[rid];
      return r.garrison + r.mobilizable_troops > 0 || r.kokudaka >= 200;
    }).length;
    if (activeCount < cfg.THEATER_CORPS_MIN_REGIONS) continue;

    const ownSet = new Set(own);
    const seatCand = seatOf(f);
    const seat = seatCand && ownSet.has(seatCand) ? seatCand : richest(state, own);

    // 本拠とその隣を除く自領。飛び地も含む
    const near = state.regions[seat].neighbors;
    const outer = own.filter((rid) => {
      const r = state.regions[rid];
      return rid !== seat && !near.includes(rid) && r.garrison + r.mobilizable_troops > 0
        && (!previousDistrict || previousDistrict.has(rid));
    });
    if (!outer.length) continue;
    const outerSet = new Set(outer);
    const visited = new Set<string>();
    const totalTroops = Math.max(1, factionTotalTroops(state, fid));
    const comps: { regions: string[]; bases: string[]; troops: number; kokudaka: number; previous?: TheaterCorps; commander?: string }[] = [];

    const prevFactionCorps = Object.values(prev).filter((c) => c.faction === fid);
    for (const start of outer) {
      if (visited.has(start)) continue;
      const comp: string[] = [];
      const cq = [start];
      visited.add(start);
      for (let i = 0; i < cq.length; i++) {
        const u = cq[i];
        comp.push(u);
        for (const nb of state.regions[u].neighbors) {
          if (outerSet.has(nb) && !visited.has(nb)
            && (!previousDistrict || previousDistrict.get(u) === previousDistrict.get(nb))) {
            visited.add(nb);
            cq.push(nb);
          }
        }
      }
      comp.sort(compareStr);
      const parts = previousDistrict ? [comp] : partitionTheaterComponent(state, cfg, fid, comp, prevFactionCorps);
      for (const part of parts) {
        let troops = 0;
        let kokudaka = 0;
        let hasFront = false;
        const bases = part.flatMap((rid) => state.regions[rid].resource_bases ?? []);
        for (const rid of part) {
          const r = state.regions[rid];
          troops = safeInt(troops + safeInt(r.garrison + r.mobilizable_troops));
          kokudaka = safeInt(kokudaka + r.kokudaka);
          for (const nb of r.neighbors) {
            const nr = state.regions[nb];
            if (isClosedVacancy(cfg, nr)) continue;
            if (nr.controller !== fid && (nr.controller === null || !isFriendly(state, fid, nr.controller))) hasFront = true;
          }
        }
        const sharePct = floorDiv(safeInt(troops * 100), totalTroops);
        if (!hasFront && sharePct < cfg.THEATER_CORPS_MIN_SHARE_PERCENT) continue;

        comps.push({ regions: part, bases, troops, kokudaka });
      }
    }

    // 担当地域の重なりが大きい順に前の軍団を引き継ぐ。1つの軍団を引き継ぐのは1つだけ
    const links = comps.flatMap((comp) => Object.values(prev).filter((c) => c.faction === fid).map((c) => ({
      comp, c, shared: c.regions.filter((rid) => comp.regions.includes(rid)).length,
    }))).filter((l) => l.shared > 0)
      .sort((a, b) => compareTuple([-a.shared, a.c.id, a.comp.regions[0]], [-b.shared, b.c.id, b.comp.regions[0]]));
    const assigned = new Set<string>();
    const inherited = new Set<string>();
    for (const { comp, c } of links) {
      if (comp.previous || inherited.has(c.id)) continue;
      comp.previous = c;
      inherited.add(c.id);
      if (commanderEligible(state, cfg, fid, c.commander)) {
        comp.commander = c.commander;
        assigned.add(c.commander);
      }
    }

    // 続投をすべて決めてから、規模の大きい方面から空席を埋める
    comps.sort((a, b) => compareTuple([-a.troops, -a.kokudaka, a.regions[0]], [-b.troops, -b.kokudaka, b.regions[0]]));
    for (const { regions, bases, previous, commander } of comps) {
      if (previousDistrict && !commander) continue;
      const pick = (pids: string[]) => best(pids.filter((p) => commanderEligible(state, cfg, fid, p) && !assigned.has(p)
        && loyaltyOf(state.persons[p]) >= MIN_APPOINT_LOYALTY).map((p) => {
        const s = state.persons[p].stats;
        return [-s.leadership, -s.valor, -s.intellect, p];
      }));
      const cmd = commander ?? pick(bases)
        ?? pick(Object.keys(state.persons).filter((p) => !isAutonomousLord(state, p)));
      if (!cmd) continue;
      assigned.add(cmd);
      const hq = previous && regions.includes(previous.hq) ? previous.hq : richest(state, regions);
      const id = `corps-${fid}-${hq}`;
      next[id] = {
        id, faction: fid, commander: cmd, hq, regions,
        formed_month: previous?.formed_month ?? month,
        commander_since: previous?.commander === cmd ? previous.commander_since : month,
      };
    }
  }
  rememberReleasedHqs(state, prev, next, month);
  state.theater_corps = next;
}
