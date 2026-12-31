/** 盤面の変化を、進行中の譲渡圧と浸透へ反映する整合処理。 */
import { regionHoldings } from './authority.ts';
import * as lineage from './lineage.ts';
import type { ConfigValues, State, StateDiff, RetainerPressurePair, Infiltration } from './types.ts';
import {
  activeCampaigns, campaignSplit, getReadCache, isActiveInfiltrationAgent, abdicationHead, effectiveAuthority, NON_AGENT_ROLES, isFactionHead, isStub, isFriendly,
  activeInfiltrations,
} from './state.ts';
import type { Context } from './context.ts';
import { sortedKeys, req, floorDiv, safeInt } from './pycompat.ts';

export function abdicationCandidates(state: State, fid: string, month: number) {
  return lineage.evaluateHeirs(state, fid, month, (pid) => {
    if (pid === state.factions[fid].head) return 'current_head';
    return isActiveInfiltrationAgent(state, pid) ? 'active_infiltration_agent' : null;
  });
}

export function isCurrentAbdicationPair(state: State, fid: string, month: number): boolean {
  const progress = state.factions[fid].abdication_progress!;
  return progress.head === abdicationHead(state, fid)
    && progress.successor === abdicationCandidates(state, fid, month)[0];
}

/** 当主か後継第1位が積算を始めた組と違えば false。指揮中・潜入中の当主は組を保つ（§11-84）。 */
export function isCurrentBurdenPair(state: State, fid: string, month: number): boolean {
  const progress = state.factions[fid].retainer_burden_progress!;
  return progress.head === abdicationHead(state, fid)
    && progress.successor === abdicationCandidates(state, fid, month)[0];
}

export function reconcileRetainerBurden(ctx: Context, fid: string, diffs: StateDiff[] | null): void {
  if (ctx.state.factions[fid].retainer_burden_progress && !isCurrentBurdenPair(ctx.state, fid, ctx.month_index)) {
    ctx.set(diffs, 'factions', fid, 'retainer_burden_progress', null);
  }
}

/**
 * 名のない家臣団が握る所領の荒廃（0〜100。§11-84、basis=model）。兵で重み付けし、丸めは最後の1回だけ。
 * 掌握の振り分け（authority.ts）と違い、支配外の出発地を持つ作戦の兵は数えない。
 */
export function retainerBurden(state: State, cfg: ConfigValues, fid: string, head: string): number {
  let total = 0;
  let weighted = 0; // Σ 兵 × 家臣団の割合（%の100倍） × 荒廃
  const add = (rid: string, troops: number) => {
    const r = state.regions[rid];
    if (r.controller !== fid || troops === 0) return;
    const { self, unknown } = regionHoldings(r, rid, head, cfg.ATTESTED_BASE_PERCENT);
    const vassals = 100 - self - unknown;
    const q100 = vassals * 100 + unknown * cfg.RETAINER_BURDEN_UNATTESTED_PERCENT;
    total = safeInt(total + troops);
    weighted = safeInt(weighted + safeInt(safeInt(troops * q100) * r.devastation));
  };
  for (const [rid, r] of Object.entries(state.regions)) add(rid, safeInt(r.garrison + r.mobilizable_troops));
  for (const [, c] of activeCampaigns(state)) {
    if (c.attacker !== fid) continue;
    for (const [rid, troops] of campaignSplit(c, c.troops_active)) add(rid, troops);
  }
  return total === 0 ? 0 : floorDiv(weighted, safeInt(10000 * total));
}

export function reconcileAbdication(ctx: Context, fid: string, diffs: StateDiff[] | null): void {
  reconcileFactionRetainerPressure(ctx, fid, diffs);
  reconcileRetainerBurden(ctx, fid, diffs);
  if (ctx.state.factions[fid].abdication_progress && !isCurrentAbdicationPair(ctx.state, fid, ctx.month_index)) {
    ctx.set(diffs, 'factions', fid, 'abdication_progress', null);
  }
}

// basis=model, evidence_type=unverified, confidence=possible
const MIN_SUPPORTERS = 2;
const MIN_SUPPORT_INFLUENCE = 4;

export function availableAbdicationHead(state: State, fid: string): string | null {
  const head = abdicationHead(state, fid);
  return head !== null && effectiveAuthority(state, fid) === null
    && state.persons[head].active_campaign_id === null && !isActiveInfiltrationAgent(state, head) ? head : null;
}

export function retainerPressure(state: State, fid: string, head: string, successor: string) {
  const faction = state.factions[fid];
  const supporters: { person: string; influence: number }[] = [];
  let totalInfluence = 0;
  let supportInfluence = 0;
  for (const pid of sortedKeys(state.persons)) {
    const person = state.persons[pid];
    if (!person.alive || person.minor || person.faction !== fid || pid === head
      || pid === faction.de_facto_leader || faction.heirs?.includes(pid)) continue;
    const profile = person.retainer_pressure_profile;
    const influence = profile?.independent_authority ? 2 : 1;
    totalInfluence += influence;
    if (profile?.support?.head !== head || profile.support.successor !== successor) continue;
    supporters.push({ person: pid, influence });
    supportInfluence += influence;
  }
  // 人数の下限は影響力のモデル値を変更しても維持する。
  if (supporters.length < MIN_SUPPORTERS || supportInfluence < MIN_SUPPORT_INFLUENCE
    || 2 * supportInfluence <= totalInfluence) return null;
  return { supporters, support_influence: supportInfluence, total_influence: totalInfluence };
}

export function currentRetainerPressure(state: State, fid: string, pair: RetainerPressurePair, month: number) {
  return pair.head === availableAbdicationHead(state, fid)
    && pair.successor === abdicationCandidates(state, fid, month)[0]
    && retainerPressure(state, fid, pair.head, pair.successor) !== null;
}

export function reconcileFactionRetainerPressure(ctx: Context, fid: string, diffs: StateDiff[] | null): void {
  const { state, month_index: month } = ctx;
  const progress = state.factions[fid].retainer_pressure_progress;
  if (progress && !currentRetainerPressure(state, fid, progress, month)) {
    ctx.set(diffs, 'factions', fid, 'retainer_pressure_progress', null);
  }
}

export function adjacentToOwn(state: State, fid: string, rid: string): boolean {
  const rc = getReadCache(state);
  if (!rc) {
    return Object.values(state.regions).some(
      (r) => r.controller === fid && r.occupier === null && req(r, 'neighbors').includes(rid));
  }
  let index = rc.freeNeighborsByFaction;
  if (!index) {
    index = new Map<string, Set<string>>();
    for (const r of Object.values(state.regions)) {
      if (r.controller === null || r.occupier !== null) continue;
      let set = index.get(r.controller);
      if (!set) { set = new Set<string>(); index.set(r.controller, set); }
      for (const n of req(r, 'neighbors')) set.add(n);
    }
    rc.freeNeighborsByFaction = index;
  }
  return index.get(fid)?.has(rid) ?? false;
}

function infiltrationAbortReason(state: State, i: Infiltration): string | null {
  const { actor, agent, target_region: rid } = i;
  const p = req(state.persons, agent);
  if (!req(state.factions, actor).exists) return 'actor_extinct';
  if (!req(p, 'alive')) return 'agent_dead';
  if (p.faction !== actor) return 'agent_defected';
  if (NON_AGENT_ROLES.includes(req(p, 'role')) || isFactionHead(state, agent)) return 'agent_became_head';
  if (p.active_campaign_id !== null || p.minor) return 'agent_unavailable';
  const r = req(state.regions, rid);
  if (r.controller === actor) return 'target_owned';
  if (isStub(state, r.controller)) return 'target_stub';
  if (r.controller !== null && isFriendly(state, actor, r.controller)) return 'allied_with_target';
  if (r.occupier !== null && isFriendly(state, actor, r.occupier)) return 'occupied_by_ally';
  if (!adjacentToOwn(state, actor, rid)) return 'not_adjacent';
  return null;
}

export function abortInfiltration(ctx: Context, iid: string, reason: string, cause: string | null = null): void {
  const i = req(ctx.state.infiltrations!, iid);
  const record = ctx.emit('infiltration_aborted', {
    regionId: i.target_region,
    roles: { actor: i.actor, agent: i.agent, target_faction: i.target_faction },
    causalLinks: [cause, i.last_incident_id],
    outcome: { infiltration_id: iid, reason, progress: i.progress },
  });
  ctx.set(record.state_diffs, 'infiltrations', iid, 'phase', 'aborted');
  reconcileAbdication(ctx, i.actor, record.state_diffs);
  ctx.set(record.state_diffs, 'infiltrations', iid, 'last_incident_id', record.incident_id);
}

/** 支配・関係・人物の変化を進行中の浸透へ反映する。何度呼んでもよい。 */
export function reconcileInfiltrations(ctx: Context, cause: string | null = null): void {
  const state = ctx.state;
  for (const [iid, i] of activeInfiltrations(state)) {
    const reason = infiltrationAbortReason(state, i);
    if (reason) {
      const death = reason === 'agent_dead' ? state.persons[i.agent].death_incident_id ?? null : null;
      abortInfiltration(ctx, iid, reason, cause || death);
      continue;
    }
    const holder = state.regions[i.target_region].controller;
    if (holder !== i.target_faction) {
      const record = ctx.emit('infiltration_retargeted', {
        regionId: i.target_region,
        roles: { actor: i.actor, agent: i.agent, target_faction: holder },
        causalLinks: [cause, i.last_incident_id],
        outcome: { infiltration_id: iid },
      });
      const diffs = record.state_diffs;
      ctx.set(diffs, 'infiltrations', iid, 'target_faction', holder);
      ctx.set(diffs, 'infiltrations', iid, 'progress', floorDiv(i.progress, 2));
      ctx.set(diffs, 'infiltrations', iid, 'last_incident_id', record.incident_id);
    }
  }
}
