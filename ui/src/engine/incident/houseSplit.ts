/** 先代の実子でない者が継いだ家から、当主側を上回る家外の有力者が離れた地盤ごと分かれる（Issue #280）。 */
import type { Context } from './context.ts';
import { abortFriendlySiege } from './forces.ts';
import { compareStr, compareTuple, safeInt, sortedKeys } from './pycompat.ts';
import { reconcileInfiltrations } from './reconcile.ts';
import { seatOf, setPairRelation } from './relations.ts';
import { foundFaction, movePerson } from './repertoire.ts';
import { effectiveAuthority, isActiveInfiltrationAgent, isFactionHead, isNominalHouse, isStub } from './state.ts';
import { lastHead } from './succession.ts';
import { isOwnHouseMember } from './theaterCorps.ts';
import type { Person, State } from './types.ts';

const ability = (p: Person) => (p.minor ? 0 : safeInt(p.stats.leadership + p.stats.politics));

/** 地域に地盤を持つ者。死んで外れた最後の持ち主も含む。 */
function basesOf(state: State, rid: string): string[] {
  const r = state.regions[rid];
  const held = r.resource_holder?.kind === 'person' ? [r.resource_holder.person] : r.resource_bases ?? [];
  return held.length || !r.late_base ? held : [r.late_base];
}

/** 本拠を外した自領のつながり。 */
function outerParts(state: State, own: string[], seat: string): string[][] {
  const left = new Set(own.filter((rid) => rid !== seat && state.regions[rid].occupier === null));
  const parts: string[][] = [];
  for (const start of own) {
    if (!left.delete(start)) continue;
    const part = [start];
    for (const rid of part) for (const n of state.regions[rid].neighbors) if (left.delete(n)) part.push(n);
    parts.push(part);
  }
  return parts;
}

/**
 * read: factions, persons, regions, lineage, relations
 * write: factions, persons.faction, regions.controller, relations, lineage.memberships, infiltrations
 */
export function resolveHouseSplits(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (cfg.HOUSE_SPLIT === 0) return;
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    if (!f.exists || f.status !== 'active' || !f.head || f.leadership_head_changed_month !== month
      || isStub(state, fid) || isNominalHouse(state, fid)) continue;
    const previous = lastHead(state, fid);
    const parents = state.lineage?.parentage?.[f.head];
    if (previous === null || parents?.father === previous || parents?.mother === previous) continue;

    const own = sortedKeys(state.regions).filter((rid) => state.regions[rid].controller === fid);
    const manned = (rid: string) => state.regions[rid].garrison + state.regions[rid].mobilizable_troops > 0;
    if (own.filter(manned).length < cfg.THEATER_CORPS_MIN_REGIONS) continue;

    const koku = (rids: string[]) => rids.reduce((n, rid) => safeInt(n + state.regions[rid].kokudaka), 0);
    const richest = (rids: string[]) => rids.map((rid) => [-koku([rid]), rid] as [number, string]).sort(compareTuple)[0][1];
    const named = seatOf(f);
    const seat = named !== null && own.includes(named) ? named : richest(own);

    // 当主の父系の直系尊属は当主の側に残る
    const elders = new Set<string>();
    for (let id: string | null = f.head; id && !elders.has(id); id = state.lineage?.parentage?.[id]?.father ?? null) elders.add(id);
    const ruler = effectiveAuthority(state, fid) ?? f.head;
    // 本拠の外に地盤を持つ家外の者だけが、家を割れる
    const outsiders = sortedKeys(state.persons).filter((pid) => {
      const p = state.persons[pid];
      return p.alive && !p.minor && p.faction === fid && pid !== ruler && !elders.has(pid) && p.role !== 'wife'
        && !isFactionHead(state, pid) && p.active_campaign_id === null && !isActiveInfiltrationAgent(state, pid)
        && !isOwnHouseMember(state, fid, pid, month) && own.some((rid) => rid !== seat && basesOf(state, rid).includes(pid));
    });
    const leader = outsiders.map((pid) => [-ability(state.persons[pid]), pid] as [number, string]).sort(compareTuple)[0]?.[1];
    if (!leader || ability(state.persons[leader]) <= ability(state.persons[ruler])) continue;
    const newFid = `fac_ind_${leader}`;
    if (Object.hasOwn(state.factions, newFid)) continue;

    const based = (rid: string) => basesOf(state, rid).includes(leader);
    // 隣のない拠点は、本人の地盤なら付いていく
    const enclaves = own.filter((rid) => rid !== seat && !state.regions[rid].neighbors.length
      && state.regions[rid].occupier === null && based(rid));
    const part = outerParts(state, own, seat)
      .filter((rids) => (enclaves.length > 0 || rids.some(based)) && rids.some(manned)
        && !rids.some((rid) => basesOf(state, rid).some((pid) => isOwnHouseMember(state, fid, pid, month))))
      .map((rids) => ({ rids, order: [Number(!rids.some(based)), -koku(rids), rids[0]] }))
      .sort((a, b) => compareTuple(a.order, b.order))[0]?.rids;
    if (!part) continue;

    const leaving = [...new Set([...part, ...enclaves])].sort(compareStr);
    const hq = richest(part);
    const followers = outsiders.filter((pid) => pid !== leader && part.some((rid) => basesOf(state, rid).includes(pid)));
    const record = ctx.emit('defection_succeeded', {
      regionId: hq, roles: { person: leader, faction: fid, target_faction: newFid },
      causalLinks: [f.leadership_head_change_incident_id],
      outcome: { mode: 'house_split', regions: leaving, followers },
    });
    const diffs = record.state_diffs;
    foundFaction(ctx, diffs, leader, fid, hq, leaving);
    for (const rid of leaving) {
      if (rid !== hq) ctx.set(diffs, 'regions', rid, 'controller', newFid);
      abortFriendlySiege(ctx, rid, newFid, record.incident_id);
    }
    for (const pid of followers) if (state.persons[pid].faction === fid) movePerson(ctx, diffs, pid, fid, newFid, 'retainer');
    // 元の家が外と結んだ停戦・同盟・戦は、分かれた家にも続く。条件つきの和睦は、当主を空にして月末に条件を見直させる
    for (const rel of [...state.relations]) {
      const other = rel.between.find((id) => id !== fid);
      if (!rel.between.includes(fid) || !other || other === newFid || rel.kind === 'subordinate') continue;
      setPairRelation(ctx, diffs, newFid, other, rel.kind, {
        addGrievance: false, expiresMonth: rel.expires_month,
        mutualPeace: rel.mutual_peace && { from_war: rel.mutual_peace.from_war, heads: [null, null], ahead: rel.mutual_peace.ahead },
      });
    }
    reconcileInfiltrations(ctx, record.incident_id);
  }
}
