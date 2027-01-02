/** 作戦と占領の後始末。processes・repertoire・succession などが使う（engine/incident/forces.py の移植）。 */
import type { Context } from './context.ts';
import { floorDiv, req, safeInt, sortedKeys } from './pycompat.ts';
import { ACTIVE_PHASES, activeCampaigns, campaignSplit, isFriendly } from './state.ts';
import { edgeClosed, routeClosed, routeTroops } from './terrain.ts';
import type { ConfigValues, Region, State, StateDiff } from './types.ts';

export function popCeiling(cfg: ConfigValues, r: Region): number {
  return floorDiv(r.population * cfg.MOBILIZATION_RATE_PERMILLE * (100 - r.devastation), 100000);
}

/** 地域 n から勢力 fid へ投入されうる兵（§11-35）。脅威床と背後の脅威が共有する。 */
export function enemyLaunch(state: State, cfg: ConfigValues, fid: string, n: string, targetId: string, monthIdx?: number): number {
  const other = req(state.regions, n);
  if (other.controller === null || other.controller === fid || other.occupier !== null) return 0;
  const hostile = state.relations.some((rel) =>
    (rel.kind === 'war' || rel.kind === 'hostile') && rel.between.includes(fid) && rel.between.includes(other.controller!));
  if (!hostile) return 0;
  const raw = floorDiv(other.mobilizable_troops * cfg.COMMIT_RATIO_PERCENT, 100);
  if (edgeClosed(cfg, state.regions, n, targetId, monthIdx)) return 0;
  return routeTroops(cfg, state.regions, n, targetId, raw);
}

/** 守備隊の下限（§11-34）。人口由来の下限と、隣接する交戦・敵対勢力の脅威床の大きい方。 */
export function reserveFloor(state: State, cfg: ConfigValues, rid: string): { populationFloor: number; threatFloor: number; floor: number } {
  const { regions } = state;
  const r = regions[rid];
  const fid = r.controller;
  const populationFloor = floorDiv(popCeiling(cfg, r), 2);
  let threatFloor = 0;
  if (fid !== null) {
    for (const n of req(r, 'neighbors')) {
      let launch = enemyLaunch(state, cfg, fid, n, rid);
      if (launch === 0) continue;
      if (cfg.RESERVE_THREAT_SHARED === 1) {
        const own = req(regions[n], 'neighbors')
          .filter((m) => regions[m].controller === fid && regions[m].occupier === null && !routeClosed(cfg, regions, n, m)).length;
        launch = floorDiv(launch, Math.max(1, own));
      }
      threatFloor = Math.max(threatFloor, floorDiv(launch * cfg.RESERVE_THREAT_FLOOR_PERCENT, 100));
    }
  }
  return { populationFloor, threatFloor, floor: Math.max(populationFloor, threatFloor) };
}

/** 支配獲得時の守備上限（CONQUEST_RETURN_EXCESS、#384 G2）。 */
export function conquestGarrisonCap(state: State, cfg: ConfigValues, rid: string): number {
  return Math.max(popCeiling(cfg, req(state.regions, rid)), reserveFloor(state, cfg, rid).floor);
}

/** 攻囲中浸透の守備目標（SIEGE_INFILTRATION_GARRISON、#280/#448 EC）。 */
export function siegeInfiltrationTarget(state: State, cfg: ConfigValues, rid: string): number {
  return floorDiv(popCeiling(cfg, req(state.regions, rid)), 2);
}

/** 作戦の余り兵（および任意で携行兵糧）を出撃元・合力元へ帰還させる。帰還先がなければ false。 */
export function returnTroopsToOrigins(
  ctx: Context, diffs: StateDiff[], cid: string, troops: number, supply: number,
  excluded: readonly string[] = [],
): boolean {
  const state = ctx.state;
  const c = req(state.campaigns, cid);
  const fid = c.attacker;
  const alive = req(state.factions, fid).exists;
  let home: string | null = null;
  if (alive) {
    for (const rid of c.collective_order ? [c.origin] : [req(c, 'origin'), ...sortedKeys(state.regions)]) {
      const r = req(state.regions, rid);
      if (!excluded.includes(rid) && r.controller === fid && r.occupier === null) {
        home = rid;
        break;
      }
    }
  }
  if (home === null) return false;
  if (troops > 0) {
    const rear: [string, number][] = campaignSplit(c, troops).slice(1).filter(([rid]) => {
      const r = req(state.regions, rid);
      return rid !== home && !excluded.includes(rid) && r.controller === fid && r.occupier === null;
    });
    const r = state.regions[home];
    const homeTroops = rear.reduce((left, [, v]) => safeInt(left - v), troops);
    ctx.set(diffs, 'regions', home, 'mobilizable_troops', safeInt(r.mobilizable_troops + homeTroops));
    for (const [rid, v] of rear) {
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', safeInt(state.regions[rid].mobilizable_troops + v));
    }
  }
  if (supply > 0) {
    const r = state.regions[home];
    ctx.set(diffs, 'regions', home, 'supply_stock', safeInt(r.supply_stock + supply));
  }
  return true;
}

export function disperse(diffs: StateDiff[], section: string, key: string, label: string, amount: number): void {
  if (amount) diffs.push({ path: `${section}.${key}.dispersed_${label}`, before: 0, after: amount });
}

export function clearOccupation(ctx: Context, diffs: StateDiff[], rid: string): void {
  ctx.set(diffs, 'regions', rid, 'occupier', null);
  ctx.set(diffs, 'regions', rid, 'occupying_campaign_id', null);
  ctx.set(diffs, 'regions', rid, 'occupation_months', 0);
}

export function closeCampaign(ctx: Context, diffs: StateDiff[], cid: string, phase: string): void {
  const c = req(ctx.state.campaigns, cid);
  // 進行中でなくなる瞬間に1回だけ、存続する攻撃側が疲弊する
  const faction = req(ctx.state.factions, c.attacker);
  const ending = ACTIVE_PHASES.includes(c.phase) && !ACTIVE_PHASES.includes(phase);
  if (ACTIVE_PHASES.includes(c.phase) && faction.exists) {
    ctx.set(diffs, 'factions', c.attacker, 'exhaustion',
      Math.min(100, safeInt(faction.exhaustion + ctx.config.CAMPAIGN_END_EXHAUSTION)));
  }
  ctx.set(diffs, 'campaigns', cid, 'troops_active', 0);
  ctx.set(diffs, 'campaigns', cid, 'supply_carried', 0);
  ctx.set(diffs, 'campaigns', cid, 'phase', phase);
  if (ending) ctx.campaignEnded?.(cid, ctx.month_index);
  if (req(ctx.state.persons, c.commander).active_campaign_id === cid) {
    ctx.set(diffs, 'persons', c.commander, 'active_campaign_id', null);
  }
}

/** 3段階の帰還先: 出撃元 → 自領（ID順で最初） → 離散。作戦を phase で閉じる。 */
export function returnCampaignForces(ctx: Context, diffs: StateDiff[], cid: string, phase: string,
  excluded: readonly string[] = []): void {
  const state = ctx.state;
  const c = req(state.campaigns, cid);
  const fid = c.attacker;
  const alive = req(state.factions, fid).exists;
  let home: string | null = null;
  if (alive) {
    for (const rid of c.collective_order ? [c.origin] : [req(c, 'origin'), ...sortedKeys(state.regions)]) {
      const r = req(state.regions, rid);
      if (!excluded.includes(rid) && r.controller === fid && r.occupier === null) {
        home = rid;
        break;
      }
    }
  }
  if (home !== null) {
    // 後方から合力した兵は出した地域へ返す（§11-90）。失った地域の分は帰還先へ合流する
    const rear: [string, number][] = campaignSplit(c, c.troops_active).slice(1).filter(([rid]) => {
      const r = req(state.regions, rid);
      return rid !== home && !excluded.includes(rid) && r.controller === fid && r.occupier === null;
    });
    const r = state.regions[home];
    const homeTroops = rear.reduce((left, [, v]) => safeInt(left - v), c.troops_active);
    ctx.set(diffs, 'regions', home, 'mobilizable_troops', safeInt(r.mobilizable_troops + homeTroops));
    ctx.set(diffs, 'regions', home, 'supply_stock', safeInt(r.supply_stock + c.supply_carried));
    for (const [rid, v] of rear) {
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', safeInt(state.regions[rid].mobilizable_troops + v));
    }
  } else {
    disperse(diffs, 'campaigns', cid, 'troops', c.troops_active);
    if (alive && !c.collective_order) {
      // 兵糧は国庫へ戻る。同じ兵糧に離散の記録（年代記では「失った兵糧」）と
      // 国庫への加算を重ねると記録が実態と矛盾するため、生存勢力では離散を記録しない（Issue #208）。
      const f = state.factions[fid];
      ctx.set(diffs, 'factions', fid, 'treasury_supply', safeInt(f.treasury_supply + c.supply_carried));
    } else {
      disperse(diffs, 'campaigns', cid, 'supply', c.supply_carried);
    }
  }
  closeCampaign(ctx, diffs, cid, phase);
}

export function abortCampaign(ctx: Context, cid: string, cause: string | null | undefined,
  objective = 'aborted_commander_died', excluded: readonly string[] = [],
  extraOutcome: Record<string, unknown> = {}): void {
  const c = req(ctx.state.campaigns, cid);
  const held = c.phase === 'occupying'
    && req(ctx.state.regions, req(c, 'target')).occupying_campaign_id === cid;
  c.objective_outcome = objective;
  const record = ctx.emit('retreat', {
    campaignId: cid,
    regionId: req(c, 'target'),
    roles: { attacker: c.attacker, attacker_commander: c.commander },
    causalLinks: [cause],
    preStateRef: { attacker_troops: c.troops_active },
    outcome: { phase: 'aborted', objective_outcome: c.objective_outcome, ...extraOutcome },
  });
  if (held) clearOccupation(ctx, record.state_diffs, c.target);
  returnCampaignForces(ctx, record.state_diffs, cid, 'aborted', excluded);
}

/** 相手の支配・占領地域へ向けて進軍中または占領・攻囲中の作戦 ID。 */
export function campaignsBetween(state: State, a: string, b: string): string[] {
  const found: string[] = [];
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'retreating' || (c.attacker !== a && c.attacker !== b)) continue;
    const other = c.attacker === a ? b : a;
    const r = req(state.regions, req(c, 'target'));
    if (r.controller === other || r.occupier === other) found.push(cid);
  }
  return found;
}

export function abortCampaignsBetween(ctx: Context, a: string, b: string, cause: string | null | undefined,
  objective = 'aborted_alliance_formed'): void {
  for (const cid of campaignsBetween(ctx.state, a, b)) abortCampaign(ctx, cid, cause, objective);
}

/** 支配交代で新支配者本人または友好勢力が攻囲中となった作戦を打ち切って帰還させる（Issue #465）。 */
export function abortFriendlySiege(
  ctx: Context, rid: string, newController: string, cause: string | null | undefined,
): void {
  const siegeEntry = activeCampaigns(ctx.state).find(
    ([, c]) => c.phase === 'besieging' && c.target === rid
      && (c.attacker === newController || isFriendly(ctx.state, c.attacker, newController)),
  );
  if (siegeEntry) abortCampaign(ctx, siegeEntry[0], cause, 'aborted_ally_occupied');
}
