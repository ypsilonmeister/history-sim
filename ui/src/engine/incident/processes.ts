import { collectiveActive } from './collectiveDiplomacy.ts';
import { expeditionTroops, houseAuthorityDetail, houseCohesion, nominal } from './authority.ts';
import {
  killPerson, type Target, resolveFactions, markHeadChange, transferControl, resolveDeathsAndSuccession,
} from './succession.ts';
import { tenureConsentPercent, tenureMonths } from './aging.ts';
/** 月次の閉ループを構成する過程（§11-1）。各関数の doc コメントが read/write の契約。 */
import { abortCampaign, clearOccupation, closeCampaign, returnCampaignForces } from './forces.ts';
import * as lineage from './lineage.ts';
import { applyBattleLoyalty, isCloseKin, membersOf } from './loyalty.ts';
import { compareStr, compareTuple, floorDiv, IncidentValueError, req, safeInt, sortedKeys } from './pycompat.ts';
import {
  battlefieldDefense, crossingSupplyPercent, edgeClosed, isClosedVacancy, routeClosed, snowClosed,
  occupationMonthlySupply, routeOf, routeTroops, marchSupplyNeed, rearEasePercent, rearEdgeEasePercent,
} from './terrain.ts';
import { isRelated, type MeansOffer, offerValue, rankOffers } from './meansChoice.ts';
import { recordMeansFailure } from './meansFailures.ts';
import { attritionCost, refAppraisedKokudaka, targetCostTerm, targetValueTerm } from './targetValue.ts';
import * as repertoire from './repertoire.ts';
import { advanceGoal, idleKind, rankGoalCandidates, releaseReason } from './strategicGoal.ts';
import {
  type GoalCandidate, type MeansKind, type MeansComparison, type MeansRecord, type StrategyProbeEvent,
  type InvasionEvaluation, type InvasionEstimate,
} from './probes.ts';
import { launchSupply, resolveSchedule, sizeInvasion, type ScheduledInvasion } from './schedule.ts';
import {
  ACTIVE_PHASES, activeCampaigns, besiegedRegions, campaignSplit, factionTotalTroops, freeCommanders, FRIENDLY_KINDS, isActiveInfiltrationAgent, isCollapsed,
  isFriendly, effectiveAuthority, heldByStubFront, withReadCache, invasionDecisionMaker, InvariantViolationError, isNominalHouse,
  observationMonthsLeft,
  isStub, loyaltyOf, VALID_RELATION_KINDS, vitalityOf,
} from './state.ts';
import type {
  AllianceProposalIntent, AnyIntent, Campaign, ConfigValues, DecisionEntry, DefectionIntent, Incident,
  InfiltrationIntent, Intervention, IntrigueIntent, InvasionIntent, RebellionIntent, Region, RngTrace,
  ScheduledIntent, State, StateDiff, StrategicGoal, VassalIndependenceIntent,
} from './types.ts';
import { Context, type EmitArgs, type Rng, type Section } from './context.ts';
import {
  warGrievance, invasionMotives, isUnmotivated, recordReason, recordSeatWin, recordWarAttack, relationKind, isMutualPeace,
  activePassageRequests, hasPassageRequestFor, addWarGrievance, setPairRelation,
} from './relations.ts';
import {
  reconcileAbdication, reconcileInfiltrations, isCurrentAbdicationPair, reconcileFactionRetainerPressure, currentRetainerPressure,
  availableAbdicationHead, abdicationCandidates, retainerPressure, isCurrentBurdenPair, reconcileRetainerBurden,
  retainerBurden,
} from './reconcile.ts';
import { centralCommanders, corpsAttackBlockedByDiplomacy, corpsOfRegion, corpsRegionsOfFaction, guardedCorpsWard } from './theaterCorps.ts';

function retreat(ctx: Context, cid: string, phase: string, cause: string | null | undefined,
  objective: string | null = null): void {
  const c = req(ctx.state.campaigns, cid);
  if (objective) c.objective_outcome = objective;
  const target = req(ctx.state.regions, c.target);
  const holder = target.occupier ?? target.controller;
  const grievance = holder === null ? 0 : warGrievance(ctx.state, ctx.month_index, c.attacker, holder);
  const record = ctx.emit('retreat', {
    campaignId: cid,
    regionId: req(c, 'target'),
    roles: { attacker: c.attacker, attacker_commander: c.commander },
    causalLinks: [cause],
    preStateRef: { attacker_troops: c.troops_active, ...(grievance > 0 ? { withdrawal_burden: grievance } : {}) },
    outcome: { phase, objective_outcome: req(c, 'objective_outcome') },
  });
  returnCampaignForces(ctx, record.state_diffs, cid, phase);
}

/**
 * 地域の規模（収入 kokudaka ÷ REGION_SCALE_INCOME）で定数を比例伸縮する。
 * REGION_SCALE_INCOME <= 0（既定=無効）または kokudaka <= 0 のときは元の定数を返す。
 */
export const scaleForRegion = (cfg: ConfigValues, region: Region, base: number): number => {
  if (cfg.REGION_SCALE_INCOME <= 0 || region.kokudaka <= 0 || base <= 0) return base;
  return Math.max(1, floorDiv(safeInt(base * region.kokudaka), cfg.REGION_SCALE_INCOME));
};

const minTroopsForFaction = (state: State, cfg: ConfigValues, fid: string): number => {
  if (cfg.REGION_SCALE_INCOME <= 0) return cfg.MIN_INVASION_TROOPS;
  let min: number | null = null;
  for (const r of Object.values(state.regions)) {
    if (r.controller !== fid || r.kokudaka <= 0) continue;
    const s = scaleForRegion(cfg, r, cfg.MIN_INVASION_TROOPS);
    if (min === null || s < min) min = s;
  }
  return min ?? cfg.MIN_INVASION_TROOPS;
};

// ---------------------------------------------------------------- Stage 1

/**
 * 地域 n から勢力 fid へ投入されうる兵（§11-35）。n の支配者が fid 以外に存在し、n が占領されておらず、
 * fid と war か hostile の関係にあるときだけ、出撃可能兵に COMMIT_RATIO_PERCENT を掛けた値。そうでなければ 0。
 * 脅威床（reserveFloor）と背後の脅威（rearTerm）が共有する。
 * read: regions, relations
 */
function enemyLaunch(state: State, cfg: ConfigValues, fid: string, n: string, targetId: string, monthIdx?: number): number {
  const other = req(state.regions, n);
  if (other.controller === null || other.controller === fid || other.occupier !== null) return 0;
  const hostile = state.relations.some((rel) =>
    (rel.kind === 'war' || rel.kind === 'hostile') && rel.between.includes(fid) && rel.between.includes(other.controller!));
  if (!hostile) return 0;
  const raw = floorDiv(other.mobilizable_troops * cfg.COMMIT_RATIO_PERCENT, 100);
  if (edgeClosed(cfg, state.regions, n, targetId, monthIdx)) return 0;
  return routeTroops(cfg, state.regions, n, targetId, raw);
}

/**
 * 遠征の編成プール（§11-68、Issue #196）。起点地域と、CONCENTRATION 有効時は起点に隣接する
 * 自領（fid が支配し、占領されていない地域）について、各地域の動員可能兵に
 * COMMIT_RATIO_PERCENT を掛けた寄せ分を [起点, ...隣接（ID順）] の順で返す。
 * 寄せ分からは家臣の不参加分を地域ごとに引く（§11-85。既定は引かない）。
 * 起動時の引き落としも同じ順・同じ上限で行う。
 * read: regions, factions, persons
 */
export function concentrationShares(
  state: State, cfg: ConfigValues, fid: string, originId: string, monthIdx?: number,
): [string, number][] {
  const origin = req(state.regions, originId);
  const share = (rid: string, r: Region) => expeditionTroops(
    state, cfg, fid, rid, floorDiv(safeInt(r.mobilizable_troops) * cfg.COMMIT_RATIO_PERCENT, 100));
  const out: [string, number][] = [[originId, share(originId, origin)]];
  if (cfg.CONCENTRATION === 1) {
    // 判断と出陣の両方で、中央同士または同一軍団内の兵だけを集中する。
    const corps = corpsOfRegion(state, originId);
    for (const n of [...req(origin, 'neighbors')].sort(compareStr)) {
      if (n === originId) continue;
      if (corpsOfRegion(state, n) !== corps) continue;
      const r = req(state.regions, n);
      if (monthIdx !== undefined && snowClosed(cfg, state.regions, originId, n, monthIdx)) continue;
      if (r.controller === fid && r.occupier === null) out.push([n, share(n, r)]);
    }
  }
  return out;
}

/**
 * 背後の脅威の項（§11-35、0以下）。出撃元の留守の守りに対し、目標を除く隣接地域の敵が投入できる兵の優位を、
 * 勝算の項と同じ物差し（優位 × 100 / (守り + 100)）で測る。複数の敵は重ねず、最大だけを取る。
 * read: regions, relations
 */
export function rearTerm(state: State, cfg: ConfigValues, fid: string, originId: string, targetId: string, troops: number, monthIdx?: number): number {
  if (cfg.REAR_THREAT_PERCENT === 0) return 0;
  const origin = req(state.regions, originId);
  const home = safeInt(origin.garrison + (origin.mobilizable_troops - troops));
  let threat = 0;
  for (const n of req(origin, 'neighbors')) {
    if (n === targetId) continue;
    threat = Math.max(threat, enemyLaunch(state, cfg, fid, n, originId, monthIdx));
  }
  const pressure = floorDiv(Math.max(0, threat - home) * 100, home + 100);
  return 0 - floorDiv(pressure * cfg.REAR_THREAT_PERCENT, 100);
}

/**
 * hostile 相手への出兵に対する名分差の項（§11-35、0以下）。遺恨があるほど小さくなり、0で止まる。
 * war・関係なし・無主では 0。名分（justification）は加点側にだけ入るので、ここでは引かない。
 * read: relations, war_grievances
 */
export function pretextTerm(state: State, cfg: ConfigValues, month: number, fid: string, holder: string | null): number {
  if (cfg.HOSTILE_PRETEXT_PENALTY === 0 || holder === null) return 0;
  const rels = state.relations.filter((rel) => rel.between.includes(fid) && rel.between.includes(holder));
  if (rels.some((rel) => rel.kind === 'war') || !rels.some((rel) => rel.kind === 'hostile')) return 0;
  return 0 - Math.max(0, cfg.HOSTILE_PRETEXT_PENALTY - warGrievance(state, month, fid, holder));
}

/**
 * 守備隊の下限（§11-34）。人口由来の下限と、隣接する交戦・敵対勢力が投入できる兵に脅威床の係数を掛けた値の大きい方。
 * read: regions, relations
 */
function reserveFloor(state: State, cfg: ConfigValues, rid: string): { populationFloor: number; threatFloor: number; floor: number } {
  const { regions } = state;
  const r = regions[rid];
  const fid = r.controller;
  const populationFloor = floorDiv(floorDiv(r.population * cfg.MOBILIZATION_RATE_PERMILLE * (100 - r.devastation), 100000), 2);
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

/**
 * 維持できない勢力の兵を村へ帰す（§11-17）。占領されていない自領の兵だけが対象で、
 * 総数 min(超過, OVER_CAPACITY_DISBAND, 対象の兵) を兵数に比例して最大剰余法で配る。人口は変えない。
 * read: regions, factions, campaigns
 * write: regions.{mobilizable_troops,garrison}
 */
function disbandExcess(ctx: Context, fid: string, maintainable: number, floors: Map<string, number> | null): void {
  const { state, config: cfg } = ctx;
  const held = Object.entries(state.regions)
    .filter(([, r]) => r.controller === fid && r.occupier === null)
    .map(([rid, r]) => ({ rid, r, troops: safeInt(r.mobilizable_troops + r.garrison) }));
  const total = held.reduce((sum, h) => safeInt(sum + h.troops), 0);
  const count = Math.min(safeInt(factionTotalTroops(state, fid) - maintainable), cfg.OVER_CAPACITY_DISBAND, total);
  if (count <= 0) return;
  const shares = held.map((h) => {
    const scaled = safeInt(count * h.troops);
    return { ...h, quota: floorDiv(scaled, total), remainder: scaled % total };
  });
  let left = shares.reduce((rest, s) => safeInt(rest - s.quota), count);
  shares.sort((a, b) => compareTuple([-a.remainder, -a.troops, a.rid], [-b.remainder, -b.troops, b.rid]));
  for (const s of shares) {
    const quota = left > 0 ? s.quota + 1 : s.quota;
    left -= 1;
    // 削減順（§11-34）: 下限を超える守備隊 → 出撃可能兵 → 残りの守備隊。floors が null なら従来（出撃可能兵 → 守備隊）
    const surplus = floors === null ? 0
      : Math.min(quota, Math.max(0, safeInt(s.r.garrison - (floors.get(s.rid) ?? 0))));
    const mobile = Math.min(safeInt(quota - surplus), s.r.mobilizable_troops);
    const belowFloor = safeInt(quota - surplus - mobile);
    s.r.mobilizable_troops = safeInt(s.r.mobilizable_troops - mobile);
    s.r.garrison = safeInt(s.r.garrison - surplus - belowFloor);
    ctx.resourceProbe?.({ kind: 'disbanded', rid: s.rid, mobile, garrison: surplus + belowFloor,
      garrisonSurplus: surplus, garrisonBelowFloor: belowFloor }, state);
  }
}

/** 出征中の兵が村を離れたことによる労働の損失（百分率 0〜100）。 */
export function laborLossPercent(away: number, population: number, weightPercent: number): number {
  if (weightPercent === 0 || away === 0) return 0;
  const loss = BigInt(away) * BigInt(weightPercent) / BigInt(Math.max(1, population));
  return loss >= 100n ? 100 : Number(loss);
}

/** 生産量。`laborLoss` が 0 なら現行の算術そのもの、それ以外は BigInt で丸めを 1 回にする。 */
export function regionProduction(kokudaka: number, devastation: number, laborLoss: number): number {
  const a = kokudaka * (100 - devastation);
  if (laborLoss === 0) return floorDiv(a, 1000);
  if (!Number.isSafeInteger(a)) throw new RangeError(`not a safe integer: ${a}`);
  return Number(BigInt(a) * BigInt(100 - laborLoss) / 100000n);
}

/** 手取りが need（>= 1）になる最小の引き出し量。 */
export function forageDraw(need: number, lossPercent: number): number {
  return Math.floor(100 * (need - 1) / (100 - lossPercent)) + 1;
}

/**
 * read: regions, factions, campaigns
 * write: regions.{devastation,supply_stock,mobilizable_troops,garrison,population,occupier,
 * occupying_campaign_id,occupation_months}, factions.{treasury_supply,maintainable_troops,
 * exhaustion}, campaigns.{supply_carried,supply_line_ok,troops_active,phase},
 * persons.active_campaign_id（全滅による中止のみ）
 */
export function advanceEconomyAndSupply(ctx: Context): void {
  const { state, config: cfg } = ctx;
  lineage.syncMinors(state, ctx.month_index, cfg.ADULT_AGE);
  const { regions, factions } = state;

  // 戦場になっていない地域の戦禍は少しずつ戻る
  const targeted = new Set(activeCampaigns(state).map(([, c]) => req(c, 'target')));
  for (const rid of sortedKeys(regions)) {
    const r = regions[rid];
    if (!targeted.has(rid)) {
      const before = r.devastation;
      r.devastation = Math.max(0, safeInt(r.devastation - cfg.DEVASTATION_RECOVERY));
      if (r.devastation < before) ctx.economyProbe?.({ kind: 'recovery', month: ctx.month_index, rid, before, after: r.devastation });
    }
  }

  // 出征中の兵（出征元ごと）。生産の労働損失と徴募の余地の計算で共有する
  const away = new Map<string, number>();
  for (const [, c] of activeCampaigns(state)) {
    req(c, 'origin');
    for (const [o, troops] of campaignSplit(c, c.troops_active)) away.set(o, safeInt((away.get(o) ?? 0) + troops));
  }
  // 攻囲された地域は、被占領地と同じく生産・徴募・守備の補充を止める（§11-90）
  const besieged = besiegedRegions(state);

  const produced = new Map<string, number>();
  for (const rid of sortedKeys(regions)) {
    const r = regions[rid];
    let amount = 0;
    let share = 0;
    let treasuryShare = 0;
    if (r.controller !== null && r.occupier === null && !besieged.has(rid)) {
      const loss = laborLossPercent(away.get(rid) ?? 0, r.population, cfg.LEVY_LABOR_WEIGHT_PERCENT);
      amount = regionProduction(r.kokudaka, r.devastation, loss);
      const rawShare = floorDiv(amount * cfg.REGION_SUPPLY_SHARE_PERCENT, 100);
      treasuryShare = safeInt(amount - rawShare);
      if (cfg.SUPPLY_STOCK_CAP_PERCENT > 0) {
        const cap = floorDiv(r.kokudaka * cfg.SUPPLY_STOCK_CAP_PERCENT, 100);
        share = r.supply_stock < cap ? Math.min(rawShare, safeInt(cap - r.supply_stock)) : 0;
      } else {
        share = rawShare;
      }
      r.supply_stock = safeInt(r.supply_stock + share);
      const f = req(factions, r.controller);
      f.treasury_supply = safeInt(f.treasury_supply + treasuryShare);
    }
    produced.set(rid, amount);
    ctx.economyProbe?.({ kind: 'production', month: ctx.month_index, rid, controller: r.controller, amount,
      regionShare: share, treasuryShare });
  }

  const popCeiling = (r: Region) =>
    floorDiv(r.population * cfg.MOBILIZATION_RATE_PERMILLE * (100 - r.devastation), 100000);

  const overCapacity = new Set<string>();
  // 削減順の下限は月初の状態で固定する（勢力の処理順に依存させない。§11-34）
  let disbandFloors: Map<string, number> | null = null;
  if (cfg.DISBAND_GARRISON_SURPLUS_FIRST === 1) {
    disbandFloors = new Map();
    for (const rid of sortedKeys(regions)) disbandFloors.set(rid, reserveFloor(state, cfg, rid).floor);
  }
  for (const fid of sortedKeys(factions)) {
    const f = factions[fid];
    if (!f.exists) continue;
    let maintainable = 0;
    const probeRegions: { rid: string; popCeiling: number; upkeep: number }[] = [];
    for (const [rid, r] of Object.entries(regions)) {
      if (r.controller === fid && r.occupier === null) {
        const upkeep = safeInt(safeInt(r.supply_stock + produced.get(rid)!) * cfg.TROOPS_PER_SUPPLY_UPKEEP);
        maintainable = safeInt(maintainable + Math.min(popCeiling(r), upkeep));
        if (ctx.capacityProbe) probeRegions.push({ rid, popCeiling: popCeiling(r), upkeep });
      }
    }
    f.maintainable_troops = maintainable;
    ctx.capacityProbe?.({ month: ctx.month_index, faction: fid, total: factionTotalTroops(state, fid), maintainable,
      regions: probeRegions });
    if (factionTotalTroops(state, fid) > f.maintainable_troops) {
      overCapacity.add(fid);
      f.exhaustion = Math.min(100, safeInt(f.exhaustion + cfg.OVER_CAPACITY_EXHAUSTION));
      disbandExcess(ctx, fid, maintainable, disbandFloors);
    }
  }

  for (const rid of sortedKeys(regions)) {
    const r = regions[rid];
    const fid = r.controller;
    if (fid === null || r.occupier !== null || besieged.has(rid)) continue;
    const ceiling = popCeiling(r);
    const field = away.get(rid) ?? 0;
    const headroom = safeInt(ceiling - safeInt(safeInt(r.mobilizable_troops + r.garrison) + field));
    const recruitCap = scaleForRegion(cfg, r, cfg.MAX_MONTHLY_RECRUIT);
    const reinforceCap = scaleForRegion(cfg, r, cfg.MAX_MONTHLY_GARRISON_REINFORCE);
    ctx.resourceProbe?.({ kind: 'recruitment', rid, field, headroom,
      supplyLimit: r.supply_stock * cfg.TROOPS_PER_SUPPLY, monthlyLimit: recruitCap,
      overCapacity: overCapacity.has(fid) }, state);
    if (!overCapacity.has(fid) && headroom > 0 && r.supply_stock > 0) {
      const recruited = Math.min(headroom, safeInt(r.supply_stock * cfg.TROOPS_PER_SUPPLY), recruitCap);
      r.supply_stock = safeInt(r.supply_stock - floorDiv(recruited + cfg.TROOPS_PER_SUPPLY - 1, cfg.TROOPS_PER_SUPPLY));
      r.mobilizable_troops = safeInt(r.mobilizable_troops + recruited);
      ctx.resourceProbe?.({ kind: 'recruited', rid, amount: recruited }, state);
    }
    const shortfall = safeInt(floorDiv(ceiling, 2) - r.garrison);
    if (shortfall > 0 && r.mobilizable_troops > 0) {
      const transfer = Math.min(reinforceCap, shortfall, r.mobilizable_troops);
      r.mobilizable_troops = safeInt(r.mobilizable_troops - transfer);
      r.garrison = safeInt(r.garrison + transfer);
      ctx.resourceProbe?.({ kind: 'garrison_transfer', rid, amount: transfer }, state);
    }
  }

  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'occupying' || c.phase === 'besieging') settleOccupationUpkeep(ctx, cid);
  }

  const busy = new Set(activeCampaigns(state).map(([, c]) => c.attacker));
  for (const fid of sortedKeys(factions)) {
    const f = factions[fid];
    if (f.exists && !busy.has(fid) && !overCapacity.has(fid)) {
      f.exhaustion = Math.max(0, safeInt(f.exhaustion - cfg.EXHAUSTION_DECAY));
    }
  }
}

/**
 * 占領中の作戦 1 件の月次の維持。FORAGE_ENABLED なら先に占領地の在庫から現地調達し、
 * 残りの必要量だけを持参・本国（origin → treasury）で賄う。賄えなければ supply_exhausted。
 */
export function settleOccupationUpkeep(ctx: Context, cid: string): void {
  const { state, config: cfg } = ctx;
  const { regions, factions } = state;
  const c = req(state.campaigns, cid);
  const originId = req(c, 'origin');
  const origin = req(regions, originId);
  const target = req(regions, req(c, 'target'));
  const besieging = c.phase === 'besieging';
  const faction = req(factions, c.attacker);
  const need = occupationMonthlySupply(cfg, regions, originId, c.target, c.troops_active);
  let remaining = need;
  let foraged = 0;
  let lost = 0;
  let fromOrigin = 0;
  let fromTreasury = 0;
  let devBefore = 0;
  // 攻囲は荒廃を増やさないので、現地調達をしない（§11-90）
  if (cfg.FORAGE_ENABLED === 1 && !besieging) {
    const p = cfg.FORAGE_LOSS_PERCENT;
    const taken = Math.min(forageDraw(need, p), target.supply_stock);
    if (taken > 0) {
      foraged = taken;
      lost = Number(BigInt(taken) * BigInt(p) / 100n);
      target.supply_stock = safeInt(target.supply_stock - taken);
      devBefore = target.devastation;
      // 増分を残り幅で先に制限する（巨大な増分でも安全整数を超えない）
      target.devastation = devBefore + Math.min(cfg.FORAGE_DEVASTATION, Math.max(0, 100 - devBefore));
      remaining = safeInt(need - (taken - lost));
    }
  }
  const originHeld = origin.controller === c.attacker && origin.occupier === null;
  const snowCut = snowClosed(cfg, regions, originId, c.target, ctx.month_index);
  if (originHeld && snowCut) ctx.snowClosureProbe?.('supply_cut', ctx.month_index, c.attacker, originId, c.target);
  c.supply_line_ok = originHeld && !snowCut;
  if (c.supply_line_ok) {
    const stores = [
      [origin as unknown as Record<string, number>, 'supply_stock'],
      [faction as unknown as Record<string, number>, 'treasury_supply'],
    ] as const;
    for (const [store, field] of stores) {
      const draw = Math.max(0, Math.min(safeInt(remaining - c.supply_carried), store[field]));
      store[field] = safeInt(store[field] - draw);
      c.supply_carried = safeInt(c.supply_carried + draw);
      if (store === stores[0][0]) fromOrigin = draw;
      else fromTreasury = draw;
    }
  }
  const exhausted = c.supply_carried < remaining;
  ctx.economyProbe?.({ kind: 'upkeep', month: ctx.month_index, cid, faction: c.attacker, origin: originId,
    target: c.target, need, foraged, lost, fromOrigin, fromTreasury, exhausted });
  let forageRecord: Incident | null = null;
  if (foraged > 0) {
    const defender = target.controller;
    forageRecord = ctx.emit('foraging', {
      campaignId: cid,
      regionId: c.target,
      roles: { attacker: c.attacker, attacker_commander: c.commander, ...(defender ? { defender } : {}) },
      causalLinks: [c.last_incident_id],
      outcome: { foraged, lost },
    });
    const diffs = forageRecord.state_diffs;
    // 在庫と荒廃は上で直接書いたので、差分だけを再構成する
    diffs.push({ path: `regions.${c.target}.supply_stock`, before: safeInt(target.supply_stock + foraged), after: target.supply_stock });
    if (target.devastation !== devBefore) {
      diffs.push({ path: `regions.${c.target}.devastation`, before: devBefore, after: target.devastation });
    }
  }
  if (!exhausted) {
    c.supply_carried = safeInt(c.supply_carried - remaining);
    return;
  }

  const record = ctx.emit('supply_exhausted', {
    campaignId: cid,
    regionId: req(c, 'target'),
    roles: { attacker: c.attacker, attacker_commander: c.commander },
    causalLinks: [c.last_incident_id],
    preStateRef: { attacker_troops: c.troops_active, supply_carried: c.supply_carried, need: remaining },
  });
  const diffs = record.state_diffs;
  const attrition = Math.min(c.troops_active,
    Math.max(1, floorDiv(c.troops_active * cfg.STARVATION_ATTRITION_PERCENT, 100)));
  ctx.set(diffs, 'campaigns', cid, 'supply_carried', 0);
  ctx.set(diffs, 'campaigns', cid, 'troops_active', safeInt(c.troops_active - attrition));
  losePopulation(ctx, diffs, c, attrition);
  if (!besieging) clearOccupation(ctx, diffs, c.target);
  record.outcome = { attrition };
  c.last_incident_id = record.incident_id;
  if (besieging) {
    c.objective_outcome = 'siege_lifted';
    siegeFailed(ctx, diffs, c, target.controller);
  }
  if (c.troops_active === 0) closeCampaign(ctx, diffs, cid, 'aborted');
  else ctx.set(diffs, 'campaigns', cid, 'phase', 'retreating');
}

/** 作戦の損耗を、兵を出した地域の人口から人数比で引く（§11-90。合力がなければ起点だけ）。 */
function losePopulation(ctx: Context, diffs: StateDiff[], c: Campaign, lost: number): void {
  for (const [rid, n] of campaignSplit(c, lost)) {
    ctx.set(diffs, 'regions', rid, 'population', Math.max(0, safeInt(req(ctx.state.regions, rid).population - n)));
  }
}

// ---------------------------------------------------------------- Stage 2

/** #225 終了済みも含む実出兵を経路ごとに数え、継続先は勢力単位で共有する。 */
function continuingFronts(snapshot: State, cfg: ConfigValues, month: number) {
  const counts = new Map<string, number>();
  const fronts = new Map<string, Set<string>>();
  for (const { attacker, origin, target, launch_month } of Object.values(snapshot.campaigns)) {
    const age = month - launch_month;
    if (age < 1 || age > cfg.FRONT_CONTINUITY_MONTHS) continue;
    const key = JSON.stringify([attacker, origin, target]);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count !== cfg.FRONT_CONTINUITY_MIN_LAUNCHES) continue;
    const region = snapshot.regions[target];
    const holder = region.occupier ?? region.controller;
    if (holder === null || holder === attacker) continue;
    if (!fronts.has(attacker)) fronts.set(attacker, new Set());
    fronts.get(attacker)!.add(target);
  }
  return fronts;
}

function stalemateContainmentPenalty(
  state: State, cfg: ConfigValues, attacker: string, defender: string | null, targetId: string,
): number {
  if (cfg.STALEMATE_CONTAIN_MIN_REPULSES <= 0 || cfg.STALEMATE_CONTAIN_PENALTY <= 0 || defender === null) return 0;
  const counts = state.repulse_counts;
  if (!counts) return 0;
  const k = `${attacker}->${targetId}:${defender}`;
  if ((counts[k] ?? 0) < cfg.STALEMATE_CONTAIN_MIN_REPULSES) return 0;
  const target = state.regions[targetId];
  if (!target || target.garrison < cfg.STALEMATE_CONTAIN_MIN_GARRISON) return 0;
  const headId = state.factions[defender]?.head;
  const headInt = headId ? (state.persons[headId]?.stats?.intellect ?? 0) : 0;
  if (headInt < cfg.STALEMATE_CONTAIN_MIN_INTELLECT) return 0;
  return -cfg.STALEMATE_CONTAIN_PENALTY;
}

/**
 * read: 読み取り専用の状態 / write: なし。
 * 渡された状態を書き換えず、戻り値と計測フックに渡す値は状態とオブジェクトを共有しない（§11-77）。
 * 状態の中のオブジェクトを持つ項目を意図や計測イベントに足すときは写して渡し、
 * evaluateDecisions.readonly.test.ts に人工世界を足す。
 * rng は呼び出し側が渡す複製で、通し番号の更新は呼び出し側が反映する。
 * 戻り値は (intents, trace, goals)。goals は STRATEGIC_GOAL_ENABLED が 1 のときだけ持つ（§11-75）。
 */
export function evaluateDecisions(...args: Parameters<typeof evaluateSnapshot>): ReturnType<typeof evaluateSnapshot> {
  // 評価の間は状態が変わらないので、同じ読み取りを使い回す
  return withReadCache(args[0], () => evaluateSnapshot(...args));
}

function hasAdjacentHostileOrWarEnemy(state: State, fid: string): boolean {
  for (const r of Object.values(state.regions)) {
    if (r.controller !== fid) continue;
    for (const n of req(r, 'neighbors')) {
      const other = req(state.regions, n).controller;
      if (other === null || other === fid) continue;
      const rk = relationKind(state, fid, other);
      if (rk === 'war' || rk === 'hostile') return true;
    }
  }
  return false;
}

/** 互いの和睦を自ら破って出兵できる条件（候補生成・出陣直前の両方で共用する）。 */
function canBreakMutualPeace(state: State, cfg: ConfigValues, fid: string, holder: string,
  adjacentEnemy?: boolean): boolean {
  if (cfg.PEACE_BREAK !== 1 || cfg.MUTUAL_PEACE !== 1 || cfg.PEACE_HOLDS !== 1) return false;
  if (!isMutualPeace(state, fid, holder) || isStub(state, fid) || isStub(state, holder)) return false;
  if (adjacentEnemy ?? hasAdjacentHostileOrWarEnemy(state, fid)) return false;
  return factionTotalTroops(state, holder) <= factionTotalTroops(state, fid);
}

function evaluateSnapshot(snapshot: State, cfg: ConfigValues, rng: Rng, amplitude: number,
  month: number, invasionScore?: Context['invasionScore'], probe?: Context['invasionDecisionProbe'],
  stubFrontRejectionProbe?: Context['stubFrontRejectionProbe'], appraisedRef?: number | null,
  decisionProbe?: Context['decisionProbe'], snowClosureProbe?: Context['snowClosureProbe'],
  marginProbe?: Context['marginProbe'],
  strategyProbe?: Context['strategyProbe']): [AnyIntent[], DecisionEntry[], StrategicGoal[] | undefined] {
  const { factions, persons, regions } = snapshot;
  const ref = appraisedRef !== undefined ? appraisedRef : refAppraisedKokudaka(regions);
  const intents: (InvasionIntent | ScheduledIntent)[] = [];
  const trace: DecisionEntry[] = [];
  const fronts = cfg.FRONT_CONTINUITY_PENALTY > 0 ? continuingFronts(snapshot, cfg, month) : undefined;
  const activePassage = cfg.PASSAGE_REQUEST === 1 ? activePassageRequests(snapshot, cfg, month) : [];
  const goalsEnabled = cfg.STRATEGIC_GOAL_ENABLED === 1;
  const comparisonEnabled = cfg.MEANS_COMPARISON_ENABLED === 1;
  const goals: StrategicGoal[] = [];
  // 手段の比較（§11-76）の入力。比較は全手段の採点の後に行う
  const comparing = new Map<string, Comparing>();
  const withdrawn = new Set<InvasionIntent | ScheduledIntent>();
  const deferred: (() => void)[] = [];
  // イベントは他の手段の評価が終わってから、勢力ID順に出す
  type Pending = Omit<StrategyProbeEvent, 'means' | 'chosen' | 'idle'> & { invasion: MeansRecord };
  const pending: Pending[] = [];

  for (const fid of sortedKeys(factions)) {
    const f = factions[fid];
    const head = invasionDecisionMaker(snapshot, fid);
    let goal: StrategicGoal | null = null;
    let ended: StrategyProbeEvent['ended'] = null;
    if (goalsEnabled) {
      goal = snapshot.strategic_goals?.find((g) => g.faction === fid) ?? null;
      const release = goal && releaseReason(snapshot, goal);
      if (release) {
        ended = { target: goal!.target, reason: release };
        goal = null;
      }
    }
    const observed = strategyProbe !== undefined && f.exists && !isNominalHouse(snapshot, fid) && !isStub(snapshot, fid);
    const goalView = (g: StrategicGoal | null) =>
      (g ? { target: g.target, decided_by: g.decided_by, since_month: g.since_month } : null);
    /** 侵攻の門で評価に入れない月。目標は保ち、選択も計算し直しもしない。 */
    const skip = (gate: string) => {
      if (goal) goals.push({ ...goal });
      if (comparisonEnabled) comparing.set(fid, { goal: goal?.target ?? null, source: goal ? 'held' : 'none' });
      if (!observed) return;
      pending.push({
        month, faction: fid, maker: head, goal: goalView(goal),
        status: !goalsEnabled ? 'disabled' : goal ? 'continued' : 'none',
        ended, recalculated: false, priority: null, leader: null, blocked: goal ? [gate] : [],
        invasion: { state: 'gated', gate },
      });
    };
    let reason: string | null = null;
    if (!f.exists) reason = 'extinct';
    else if (isNominalHouse(snapshot, fid)) reason = 'nominal_house';
    else if (isStub(snapshot, fid)) {
      // 仮勢力は野望を評価せず乱数も引かない。当月の予定をそのまま渡す
      reason = 'stub';
      for (const entry of f.stub!.schedule) {
        if (entry.month_index === month) intents.push({ kind: 'scheduled', faction_id: fid, entry: { ...entry } });
      }
    } else if (req(f, 'status') !== 'active') reason = f.status;
    else if (head === null || !req(persons, head).alive) reason = 'no_living_head';
    else if (persons[head].minor) reason = 'minor_head';
    else if (f.exhaustion >= cfg.MAX_EXHAUSTION_FOR_INVASION) reason = 'exhausted';
    const factionMinTroops = minTroopsForFaction(snapshot, cfg, fid);
    if (reason === null && f.maintainable_troops < factionMinTroops) reason = 'cannot_maintain_army';
    if (reason === null || reason === 'cannot_maintain_army') {
      marginProbe?.({ kind: 'launch_gate', item: 'maintainable_troops', month, faction: fid,
        value: f.maintainable_troops - factionMinTroops });
    }
    if (reason) {
      trace.push({ faction: fid, reason });
      skip(reason);
      continue;
    }

    const commander = persons[head!].active_campaign_id !== null
      || (effectiveAuthority(snapshot, fid) !== null && isActiveInfiltrationAgent(snapshot, head!))
      ? centralCommanders(snapshot, cfg, fid)[0] ?? null : head!;
    const leaderScoreOf = (pid: string) => {
      const stats = req(persons[pid], 'stats');
      return floorDiv(
        safeInt(
          safeInt(req(stats, 'ambition') * cfg.LEADER_WEIGHT_AMBITION)
          + safeInt(req(stats, 'leadership') * cfg.LEADER_WEIGHT_LEADERSHIP)
          + (cfg.INVASION_LEADER_INTELLECT && !cfg.INVASION_INTELLECT_NOISE
            ? safeInt(req(stats, 'intellect') * cfg.LEADER_WEIGHT_INTELLECT) : 0),
        ),
        100,
      );
    };
    const leaderScore = leaderScoreOf(head!);
    const over = factionTotalTroops(snapshot, fid) > f.maintainable_troops;
    const penalty = safeInt(f.exhaustion + (over ? cfg.OVER_CAPACITY_SCORE_PENALTY : 0));
    const authorityDetail = cfg.HOUSE_CONSENT_ENABLED === 1 ? houseAuthorityDetail(snapshot, cfg, fid, month) : null;
    const authority = authorityDetail?.bounds ?? null;
    const tenure = authority && cfg.TENURE_AUTHORITY_ENABLED === 1 ? tenureMonths(f, month) : null;
    const tenurePct = authority && cfg.TENURE_AUTHORITY_ENABLED === 1 ? tenureConsentPercent(tenure, cfg) : 100;
    const consentFor = (sharePercent: number) => {
      const raw = floorDiv(safeInt(leaderScore * safeInt(100 - sharePercent)), 100);
      return safeInt(0 - floorDiv(safeInt(raw * tenurePct), 100));
    };
    const consentScore = authority ? consentFor(authority.upper) : 0;

    // [passRank (0=passes, 1=fails), -rankScore, target, origin, troops, supply, thresholdScore, totalScore, resourceUnknown]
    const candidates: [number, number, string, string, number, number, number, number, boolean][] = [];
    const evaluations: InvasionEvaluation[] = [];
    const destinations = fronts?.get(fid);
    const rollByTarget = new Map<string, number>();
    /** 同盟相手の候補（出発地>対象）の抑止の量。 */
    const reluctanceOf = new Map<string, number>();
    const rngTraces: RngTrace[] = [];
    const passageRefused = (targetId: string, holder: string | null) =>
      holder !== null && activePassage.some((p) => p.acceptor === fid && p.target === targetId && p.blocker === holder);
    const scoreCandidate = (originId: string, targetId: string, holder: string | null, troops: number,
      supply: number, originShare: number, noise: number, commanderId: string, leader: number) => {
    const estimate = estimateInvasion(snapshot, cfg, month, fid, originId, targetId, troops, supply, commanderId);
    const motives = invasionMotives(snapshot, cfg, month, fid, holder, targetId);
    if (passageRefused(targetId, holder)) {
      motives.request = safeInt(motives.request + cfg.MOTIVE_REQUEST_POINTS);
    }
    const val = targetValueTerm(snapshot, cfg, fid, targetId, ref, month);
    const cost = targetCostTerm(snapshot, cfg, fid, originId, targetId, troops);
    const terms: InvasionEvaluation['terms'] = {
      nominal: nominal(snapshot, cfg, month, fid, holder).score,
      strength: estimate.strength, leader, consent: consentScore, ...motives,
      rear: rearTerm(snapshot, cfg, fid, originId, targetId, Math.min(troops, originShare), month),
      pretext: pretextTerm(snapshot, cfg, month, fid, holder),
      value: val.value,
      cost: safeInt(cost.cost + attritionCost(estimate.effVisible, estimate.attack, cfg.TARGET_ATTRITION_WEIGHT)),
      noise, burden: -penalty, adjustment: 0,
    };
    if (destinations && !destinations.has(targetId) && holder !== null
      && terms.request <= 0 && terms.justification <= 0 && terms.nominal <= 0
      && relationKind(snapshot, fid, holder) === null) {
      terms.continuity = -cfg.FRONT_CONTINUITY_PENALTY;
    }
    if (cfg.UNMOTIVATED_INVASION_PENALTY > 0 && isUnmotivated(snapshot, cfg, month, fid, holder, targetId,
      safeInt(terms.nominal + terms.request + terms.justification))) {
      terms.unmotivated = -cfg.UNMOTIVATED_INVASION_PENALTY;
    }
    // 第1巡で友好の相手が残るのは、破棄できる同盟相手だけ（§11-79）
    if (holder !== null && isFriendly(snapshot, fid, holder)) {
      const bond = Math.max(0, repertoire.allianceScore(snapshot, cfg, fid, holder));
      terms.alliance = 0 - floorDiv(safeInt(bond * cfg.ALLIANCE_BREAK_RELUCTANCE_PERCENT), 100);
    }
    if (cfg.INVASION_ODDS_ENABLED === 1 && cfg.INVASION_ODDS_LEVEL !== 0) terms.level = cfg.INVASION_ODDS_LEVEL;
    const score = safeInt(Object.values(terms).reduce((sum, term) => safeInt(sum + term), 0));
      return { estimate, terms, val, score };
    };
    const thresholdOf = (total: number, valueScore: number, costScore: number) =>
      (cfg.TARGET_VALUE_IN_THRESHOLD === 1 ? total : safeInt(safeInt(total - valueScore) - costScore));
    /** §11-71 関係ゲート: 関係のない相手には、動機（名分・要請・大義）が無ければ攻めない */
    const relationGated = (holder: string | null, terms: InvasionEvaluation['terms']) =>
      cfg.RELATION_GATE === 1 && holder !== null && relationKind(snapshot, fid, holder) === null
      && safeInt(terms.nominal + terms.request + terms.justification) <= 0;
    /** 揺らぎと補正まで含めた評価。中央も方面軍も同じ物差しで測る。maker は出兵を決める人物。 */
    const assess = (originId: string, targetId: string, holder: string | null, troops: number, supply: number,
      originShare: number, commanderId: string, maker: string, unit = fid) => {
      // 軍団は中央と別の通し番号で引く。軍団だけが判断した月に、中央の以後の目が変わらないように
      const scope = `${unit}:${targetId}`;
      if (amplitude && !rollByTarget.has(scope)) {
        const [roll, rngTrace] = rng.roll('decision', scope);
        rngTraces.push(rngTrace);
        rollByTarget.set(scope, roll);
      }
      const noise = amplitude ? invasionNoise(rollByTarget.get(scope)!, amplitude,
        cfg.INVASION_INTELLECT_NOISE ? req(req(persons[maker], 'stats'), 'intellect') : null) : 0;
      const { estimate, terms, val, score } = scoreCandidate(
        originId, targetId, holder, troops, supply, originShare, noise, commanderId, leaderScoreOf(maker));
      const candidate = {
        month, attacker: fid, defender: holder, target: targetId, origin: originId,
        troops, supply, exhaustion: f.exhaustion, score,
      };
      terms.adjustment = safeInt(stalemateContainmentPenalty(snapshot, cfg, fid, holder, targetId)
        + (invasionScore?.(candidate) ?? 0));
      const total = safeInt(score + terms.adjustment);
      return { candidate, estimate, terms, val, total, thresholdScore: thresholdOf(total, val.value, terms.cost),
        gated: relationGated(holder, terms) };
    };
    /**
     * 同盟を破る候補に入れてよい相手（§11-79）。目標維持の下では、同盟相手が占領した自領の
     * 奪回が目標の外でも通るので、入口で止める。
     */
    const breakable = (holder: string) => cfg.ALLIANCE_BREAK_ENABLED === 1 && cfg.STRATEGIC_GOAL_ENABLED !== 1
      && relationKind(snapshot, fid, holder) === 'alliance' && !isStub(snapshot, fid) && !isStub(snapshot, holder);
    const hasAdjacentEnemy = cfg.PEACE_BREAK === 1 && cfg.MUTUAL_PEACE === 1 && cfg.PEACE_HOLDS === 1
      ? hasAdjacentHostileOrWarEnemy(snapshot, fid) : true;
    const peaceBreakable = (holder: string) => canBreakMutualPeace(snapshot, cfg, fid, holder, hasAdjacentEnemy);
    const passagePeaceBreakable = (targetId: string, holder: string) => cfg.PASSAGE_REQUEST === 1
      && isMutualPeace(snapshot, fid, holder)
      && !isStub(snapshot, fid) && !isStub(snapshot, holder)
      && passageRefused(targetId, holder);
    // §11-112 占領自領の奪還は新しい戦線を開かない。両巡で同じ条件を使う。
    const frontSuppressed = (target: Region, holder: string | null) =>
      !(cfg.FRONT_SUPPRESSION_RECENT_MONTHS > 0 && target.controller === fid && target.occupier !== null)
      && heldByStubFront(snapshot, fid, holder, cfg.FRONT_SUPPRESSION_GENERAL === 1,
        cfg.FRONT_NEGLIGIBLE_PERCENT, cfg.FRONT_SUPPRESSION_RECENT_MONTHS, month);
    const goalCandidates: GoalCandidate[] = [];
    const ownSieges = new Set(Object.values(snapshot.campaigns)
      .filter((c) => c.attacker === fid && c.phase === 'besieging').map((c) => c.target));
    /** 地域ごとの、出兵の候補にならなかった理由（計測の blocked）。 */
    const blockers = new Map<string, Set<string>>();
    const block = (targetId: string, why: string) => {
      if (!blockers.has(targetId)) blockers.set(targetId, new Set());
      blockers.get(targetId)!.add(why);
    };
    const delegated = corpsRegionsOfFaction(snapshot, fid);
    /** 当月にこの家が出兵を決めた標的。同じ標的へ重ねて出さず、次点を選ばせる。 */
    const taken = new Set<string>();
    /** 継続的な方面軍の半自律出兵（Issue #32）。担当地域から、軍団長の能力値で決める。 */
    const planCorps = () => {
      const ward = guardedCorpsWard(snapshot, fid);
      if (f.head && persons[f.head].minor && ward === null) return;
      for (const corps of Object.values(snapshot.theater_corps ?? {}).sort((a, b) => compareStr(a.id, b.id))) {
        if (corps.faction !== fid || persons[corps.commander].active_campaign_id !== null) continue;
        const pinned = corps.regions.some((rid) => regions[rid].neighbors.some((n) => {
          if (edgeClosed(cfg, regions, rid, n, month)) return false;
          const other = regions[n].occupier ?? regions[n].controller;
          return other !== null && other !== fid && relationKind(snapshot, fid, other) === 'war';
        }));
        const found: [number, string, string, number, number][] = [];
        for (const originId of corps.regions) {
          const origin = regions[originId];
          if (origin.occupier !== null) continue;
          const shares = concentrationShares(snapshot, cfg, fid, originId, month);
          const baseTroops = shares.reduce((sum, [, v]) => safeInt(sum + v), 0);
          for (const targetId of [...origin.neighbors].sort(compareStr)) {
            const target = req(regions, targetId);
            const holder = target.occupier ?? target.controller;
            if (holder === fid || taken.has(targetId) || ownSieges.has(targetId)
              || corpsAttackBlockedByDiplomacy(snapshot, fid, holder) || isClosedVacancy(cfg, target)
              || edgeClosed(cfg, regions, originId, targetId, month)
              || (pinned && frontSuppressed(target, holder))) continue;
            const minTroops = scaleForRegion(cfg, origin, cfg.MIN_INVASION_TROOPS);
            const minSupply = scaleForRegion(cfg, origin, cfg.MIN_LAUNCH_SUPPLY);
            const troops = routeTroops(cfg, regions, originId, targetId, baseTroops);
            const supply = launchSupply(cfg, origin.supply_stock, troops,
              crossingSupplyPercent(cfg, regions, originId, targetId), minSupply);
            if (troops < minTroops || supply < minSupply) continue;
            const { total, thresholdScore, gated } = assess(
              originId, targetId, holder, troops, supply, shares[0][1], corps.commander, corps.commander, corps.id);
            if (!gated && thresholdScore >= cfg.INVASION_THRESHOLD) found.push([-total, targetId, originId, troops, supply]);
          }
        }
        if (!found.length) continue;
        const [score, targetId, originId, troops, supply] = found.sort(compareTuple)[0];
        const { cause } = nominal(snapshot, cfg, month, fid, regions[targetId].occupier ?? regions[targetId].controller);
        taken.add(targetId);
        intents.push({
          ...(cause ? { nominal_cause: { ...cause } } : {}),
          attacker_id: fid, deciding_head_id: head!, commander_id: corps.commander, corps_id: corps.id,
          ...(ward !== null ? { corps_ward_id: ward } : {}),
          origin_region: originId, target_region: targetId, troops_requested: troops, supply_requested: supply,
          priority_score: -score,
        });
      }
    };
    if (commander === null) {
      planCorps();
      trace.push({ faction: fid, reason: 'no_available_commander', ...(rngTraces.length ? { rng_traces: rngTraces } : {}) });
      skip('no_available_commander');
      continue;
    }
    for (const originId of sortedKeys(regions)) {
      if (delegated.has(originId)) continue;
      const origin = regions[originId];
      if (origin.controller !== fid || origin.occupier !== null) continue;
      const shares = concentrationShares(snapshot, cfg, fid, originId, month);
      const baseTroops = shares.reduce((sum, [, v]) => safeInt(sum + v), 0);
      const originShare = shares[0][1];
      const minTroops = scaleForRegion(cfg, origin, cfg.MIN_INVASION_TROOPS);
      const minSupply = scaleForRegion(cfg, origin, cfg.MIN_LAUNCH_SUPPLY);
      marginProbe?.({ kind: 'launch_gate', item: 'origin_troops', month, faction: fid, origin: originId,
        value: baseTroops - minTroops });
      marginProbe?.({ kind: 'launch_gate', item: 'origin_supply', month, faction: fid, origin: originId,
        value: origin.supply_stock - minSupply });
      if (baseTroops < minTroops || origin.supply_stock < minSupply) continue;
      for (const targetId of [...req(origin, 'neighbors')].sort(compareStr)) {
        const target = req(regions, targetId);
        const holder = target.occupier !== null ? target.occupier : target.controller;
        if (holder === fid || (holder !== null && isFriendly(snapshot, fid, holder)
          && !breakable(holder) && !peaceBreakable(holder) && !passagePeaceBreakable(targetId, holder))) continue;
        if (isClosedVacancy(cfg, target)) continue;
        if (ownSieges.has(targetId)) {
          block(targetId, 'besieging');
          continue;
        }
        if (edgeClosed(cfg, regions, originId, targetId, month)) {
          if (!routeClosed(cfg, regions, originId, targetId)) snowClosureProbe?.('candidate', month, fid, originId, targetId);
          continue;
        }
        if (frontSuppressed(target, holder)) {
          stubFrontRejectionProbe?.(month, fid, originId, targetId);
          continue;
        }
        if (Object.hasOwn(snapshot.campaigns, `cmp-${month}-${fid}-${targetId}`)) continue;
        const troops = routeTroops(cfg, regions, originId, targetId, baseTroops);
        marginProbe?.({ kind: 'launch_gate', item: 'route_troops', month, faction: fid, origin: originId,
          target: targetId, value: troops - minTroops });
        if (troops < minTroops) continue;
        const crossing = crossingSupplyPercent(cfg, regions, originId, targetId);
        const supply = launchSupply(cfg, origin.supply_stock, troops, crossing, minSupply);
        marginProbe?.({ kind: 'launch_gate', item: 'route_supply', month, faction: fid, origin: originId,
          target: targetId, value: supply - minSupply });
        if (supply < minSupply) continue;
        const { candidate, estimate, terms, val, total, thresholdScore, gated } = assess(
          originId, targetId, holder, troops, supply, originShare, commander, head!);
        if (terms.alliance !== undefined) reluctanceOf.set(`${originId}>${targetId}`, 0 - terms.alliance);
        const passes = thresholdScore >= cfg.INVASION_THRESHOLD;
        const rankScore = cfg.TARGET_VALUE_IN_THRESHOLD === 1 ? total : (passes ? total : thresholdScore);
        if (!gated) {
          candidates.push([passes ? 0 : 1, safeInt(-rankScore), targetId, originId, troops, supply, thresholdScore, total, val.resourceUnknown]);
          if (target.controller !== fid) {
            goalCandidates.push({ target: targetId, origin: originId, passes, short: false, score: rankScore, terms });
          }
        } else block(targetId, 'relation_gate');
        if (probe) {
          const mainMotive = (['strength', 'leader', 'request', 'justification', 'value'] as const)
            .reduce((best, term) => terms[term] > terms[best] ? term : best);
          evaluations.push({
            ...candidate, score: total, estimate, terms, mainMotive, threshold: cfg.INVASION_THRESHOLD,
            ...(cfg.TARGET_ATTRITION_WEIGHT ? { net: safeInt(terms.value + terms.cost) } : {}),
            reason: gated ? 'no_relation_no_motive' : (!passes ? 'below_threshold' : 'lower_priority'),
            ...(val.resourceUnknown ? { resource_unknown: true as const } : {}),
          });
        }
      }
    }

    // 第2巡（§11-75）: 兵・兵糧の不足だけで上の候補から落ちた組を採点する。乱数・フック・プローブに触れない
    if (goalsEnabled || comparisonEnabled || observed) {
      for (const originId of sortedKeys(regions)) {
        if (delegated.has(originId)) continue;
        const origin = regions[originId];
        if (origin.controller !== fid || origin.occupier !== null) continue;
        const shares = concentrationShares(snapshot, cfg, fid, originId, month);
        const baseTroops = shares.reduce((sum, [, v]) => safeInt(sum + v), 0);
        for (const targetId of [...req(origin, 'neighbors')].sort(compareStr)) {
          const target = req(regions, targetId);
          const holder = target.occupier !== null ? target.occupier : target.controller;
          if (holder === fid || (holder !== null && isFriendly(snapshot, fid, holder))) continue;
          if (ownSieges.has(targetId)) continue;
          if (isClosedVacancy(cfg, target) || edgeClosed(cfg, regions, originId, targetId, month)) {
            block(targetId, 'closed');
            continue;
          }
          if (frontSuppressed(target, holder)) {
            block(targetId, 'front_suppressed');
            continue;
          }
          if (Object.hasOwn(snapshot.campaigns, `cmp-${month}-${fid}-${targetId}`)) continue;
          const minTroops = scaleForRegion(cfg, origin, cfg.MIN_INVASION_TROOPS);
          const minSupply = scaleForRegion(cfg, origin, cfg.MIN_LAUNCH_SUPPLY);
          const troops = routeTroops(cfg, regions, originId, targetId, baseTroops);
          const supply = launchSupply(cfg, origin.supply_stock, troops,
            crossingSupplyPercent(cfg, regions, originId, targetId), minSupply);
          const fewTroops = baseTroops < minTroops || troops < minTroops;
          const fewSupply = origin.supply_stock < minSupply || supply < minSupply;
          if (!fewTroops && !fewSupply) continue;
          if (fewTroops) block(targetId, 'insufficient_troops');
          if (fewSupply) block(targetId, 'insufficient_supply');
          // 無主の地域は既存の候補に入るものだけを対象にする
          if (target.controller === fid || target.controller === null) continue;
          const { terms, val, score } = scoreCandidate(
            originId, targetId, holder, troops, supply, shares[0][1], 0, commander, leaderScore);
          if (relationGated(holder, terms)) {
            block(targetId, 'relation_gate');
            continue;
          }
          goalCandidates.push({
            target: targetId, origin: originId, passes: false, short: true, terms,
            score: cfg.TARGET_VALUE_IN_THRESHOLD === 1 ? score : thresholdOf(score, val.value, terms.cost),
          });
        }
      }
    }

    const ranked = rankGoalCandidates(goalCandidates);
    let status: StrategyProbeEvent['status'] = 'disabled';
    let recalculated = false;
    if (goalsEnabled) {
      const step = advanceGoal(snapshot, fid, goal, ranked, head!, month);
      ({ goal, status, recalculated } = step);
      if (step.replaced !== null) ended = { target: step.replaced, reason: 'maker_changed' };
      if (goal) goals.push({ ...goal });
    }
    // 目標の地域と、占領された自領の奪回だけに絞る
    const allows = (targetId: string) => !goalsEnabled || targetId === goal?.target
      || (regions[targetId].controller === fid && regions[targetId].occupier !== null);
    const allowed = candidates.filter((c) => allows(c[2]));

    const entry: DecisionEntry = { faction: fid, rng_traces: rngTraces };
    if (authority) {
      entry.authority = authority;
      if (cfg.AGING_ENABLED === 1 && authorityDetail!.ageUnknown) entry.authority_age_unknown = true;
      if (cfg.TENURE_AUTHORITY_ENABLED === 1) {
        entry.tenure_months = tenure;
        entry.tenure_consent_percent = tenurePct;
      }
    }
    if (cfg.VASSAL_LEVY_WITHHELD_PERCENT > 0) {
      const cohesion = houseCohesion(snapshot, cfg, fid);
      if (cohesion) entry.cohesion = cohesion;
    }
    const best = allowed.length
      ? [...allowed].sort((a, b) => compareTuple([a[0], a[1], a[2], a[3]], [b[0], b[1], b[2], b[3]]))[0]
      : null;
    let intent: InvasionIntent | null = null;
    if (best === null) {
      entry.reason = 'no_candidate';
    } else {
      const [, , targetId, originId, troops, supply, thresholdScore, total, resourceUnknown] = best;
      if (authority) {
        const lowerScore = safeInt(safeInt(thresholdScore - consentScore) + consentFor(authority.lower));
        if ((thresholdScore >= cfg.INVASION_THRESHOLD) !== (lowerScore >= cfg.INVASION_THRESHOLD)) {
          entry.authority_undetermined = true;
        }
      }
      if (thresholdScore < cfg.INVASION_THRESHOLD) {
        Object.assign(entry, { reason: 'below_threshold', score: thresholdScore });
      } else {
        const target = regions[targetId];
        const holder = target.occupier ?? target.controller;
        const { cause } = nominal(snapshot, cfg, month, fid, holder);
        intent = {
          ...(holder !== null && isFriendly(snapshot, fid, holder)
            ? (isMutualPeace(snapshot, fid, holder)
              ? {
                  breaks_peace: {
                    with: holder,
                    reluctance: reluctanceOf.get(`${originId}>${targetId}`)!,
                    via: passagePeaceBreakable(targetId, holder) ? 'passage_request' as const : 'peace_break' as const,
                  },
                }
              : { breaks_alliance: { with: holder, reluctance: reluctanceOf.get(`${originId}>${targetId}`)! } })
            : {}),
          ...(cause ? {nominal_cause: { ...cause }} : {}),
          attacker_id: fid, deciding_head_id: head!, commander_id: commander, origin_region: originId,
          target_region: targetId, troops_requested: troops, supply_requested: supply, priority_score: total,
        };
        intents.push(intent);
        taken.add(targetId);
        const routeUnknown = cfg.ROUTE_PASSAGE_ENABLED === 1 && routeOf(regions, originId, targetId) === 'unknown';
        Object.assign(entry, {
          reason: 'invade', score: total, origin: originId, target: targetId,
          ...(routeUnknown ? { route_unknown: true as const } : {}),
          ...(resourceUnknown ? { resource_unknown: true as const } : {}),
        });
      }
    }
    let pendingEvent: Pending | null = null;
    if (observed) {
      let blocked: string[] = [];
      if (goal && regions[goal.target].occupier === fid) blocked = ['self_occupied'];
      else if (goal && !candidates.some((c) => c[2] === goal!.target)) {
        blocked = [...blockers.get(goal.target) ?? []].sort(compareStr);
      }
      pendingEvent = {
        month, faction: fid, maker: head, goal: goalView(goal), status, ended, recalculated,
        priority: ranked.find((c) => c.target === goal?.target) ?? null,
        leader: ranked.length ? { target: ranked[0].target, score: ranked[0].score } : null,
        blocked,
        invasion: best === null ? { state: 'no_candidates' } : {
          state: entry.reason === 'invade' ? 'chosen' : 'declined',
          target: best[2], score: best[6], threshold: cfg.INVASION_THRESHOLD,
        },
      };
      pending.push(pendingEvent);
    }
    const emitEvaluations = () => {
      for (const evaluation of evaluations) {
        if (!allows(evaluation.target) && evaluation.reason !== 'no_relation_no_motive') evaluation.reason = 'not_goal';
        if (entry.origin === evaluation.origin && entry.target === evaluation.target) {
          if (entry.reason === 'invade') evaluation.reason = 'selected';
          else if (entry.reason === 'outbid' || entry.reason === 'not_worth') evaluation.reason = entry.reason;
        }
        probe?.(evaluation);
      }
    };
    if (!comparisonEnabled) emitEvaluations();
    else {
      // 目標維持が無効なら、その月の首位を目標にする（保存しない）
      const target = goalsEnabled ? goal?.target ?? null : ranked[0]?.target ?? null;
      const comparison: Comparing = {
        goal: target, source: target === null ? 'none' : goalsEnabled ? 'held' : 'monthly',
      };
      comparing.set(fid, comparison);
      deferred.push(emitEvaluations);
      if (intent && best) {
        const [, , targetId, originId, troops, supply, , total] = best;
        const r = regions[targetId];
        const { attack, effVisible } = estimateInvasion(
          snapshot, cfg, month, fid, originId, targetId, troops, supply, commander);
        const issued = intent;
        comparison.invasion = {
          offer: {
            means: 'invasion', kind: 'region', target: targetId, score: total, agent: originId,
            force: { troops, attack, effVisible },
          },
          // 占領された自領の奪回は比較の外
          recapture: r.controller === fid && r.occupier !== null,
          withdraw: (result) => {
            withdrawn.add(issued);
            entry.reason = result;
            if (pendingEvent) pendingEvent.invasion.state = result;
          },
        };
      }
    }
    trace.push(entry);
    planCorps();
  }
  const others = new Map<string, Partial<Record<MeansKind, MeansRecord>>>();
  const outcomes = new Map<string, ComparisonOutcome>();
  const relay: Context['decisionProbe'] = strategyProbe && ((event) => {
    if (!others.has(event.actor)) others.set(event.actor, {});
    others.get(event.actor)![event.kind] = {
      state: event.selected ? 'chosen' : event.gate === 'no_candidates' ? 'no_candidates'
        : event.gate ? 'gated' : 'declined',
      ...(event.target ? { target: event.target } : {}),
      ...(event.score !== undefined ? { score: event.score } : {}),
      threshold: event.threshold,
      ...(event.gate && event.gate !== 'no_candidates' ? { gate: event.gate } : {}),
    };
    if (event.compared) others.get(event.actor)![event.kind]!.state = event.compared;
    decisionProbe?.(event);
  });
  const compare = (fid: string, plans: repertoire.MeansPlan[]) => {
    const outcome = compareMeans(snapshot, cfg, month, fid, comparing.get(fid) ?? { goal: null, source: 'none' }, plans);
    outcomes.set(fid, outcome);
    return outcome.issue;
  };
  const rest = repertoire.evaluateIntents(snapshot, cfg, rng, amplitude, month, relay ?? decisionProbe,
    comparisonEnabled ? compare : undefined);
  // 当主が幼少などで侵攻だけを評価する勢力は、ここで比べる
  for (const fid of comparing.keys()) {
    if (!outcomes.has(fid)) compare(fid, []);
  }
  for (const emit of deferred) emit();
  for (const { invasion, ...event } of pending) {
    const found = others.get(event.faction) ?? {};
    const of = (kind: MeansKind): MeansRecord => found[kind] ?? { state: 'gated', gate: 'cannot_act' };
    const means = { invasion, alliance: of('alliance'), intrigue: of('intrigue'), infiltration: of('infiltration') };
    const outcome = outcomes.get(event.faction);
    if (outcome) {
      for (const [kind, comparison] of Object.entries(outcome.records)) means[kind as MeansKind].comparison = comparison;
    }
    strategyProbe!({
      ...(outcome ? outcome.summary : {}),
      ...event, means, idle: idleKind(means),
      chosen: (Object.keys(means) as MeansKind[]).filter((kind) => means[kind].state === 'chosen'),
    });
  }
  return [[...intents.filter((i) => !withdrawn.has(i)), ...rest], trace, goalsEnabled ? goals : undefined];
}

interface Comparing {
  goal: string | null;
  source: 'held' | 'monthly' | 'none';
  invasion?: { offer: MeansOffer; recapture: boolean; withdraw: (result: 'outbid' | 'not_worth') => void };
}

interface ComparisonOutcome {
  /** 同盟・調略・浸透で出す命令。 */
  issue: Map<repertoire.MeansPlan['kind'], repertoire.PlanIssue>;
  records: Partial<Record<MeansKind, MeansComparison>>;
  summary: Pick<StrategyProbeEvent,
    'comparisonGoal' | 'goalSource' | 'selected' | 'waitReason' | 'displaced' | 'failureChanged'>;
}

/**
 * 1勢力の手段の比較（§11-76）。目標に関係し閾値を通る候補を評価点で比べ、1点以上の最大の1件だけを出す。
 * 目標に関係しない手段は従来どおり。侵攻を出さない場合は withdraw で取り下げる。
 */
function compareMeans(state: State, cfg: ConfigValues, month: number, fid: string, comparing: Comparing,
  plans: repertoire.MeansPlan[]): ComparisonOutcome {
  const { goal, invasion } = comparing;
  const related = (offer: Pick<MeansOffer, 'means' | 'kind' | 'target'>) =>
    goal !== null && isRelated(state, fid, goal, offer);
  const offers: MeansOffer[] = [];
  if (invasion && !invasion.recapture && related(invasion.offer)) offers.push(invasion.offer);
  for (const plan of plans) {
    for (const c of plan.ranked) {
      const offer: MeansOffer = { means: plan.kind, kind: c.kind, target: c.target, score: c.score, agent: plan.agent };
      if (c.score >= plan.threshold && related(offer)) offers.push(offer);
    }
  }
  const ranked = rankOffers(offers.map((o) => ({ ...o, detail: offerValue(state, cfg, month, fid, o) })));
  const winner = ranked.length && ranked[0].detail.value > 0 ? ranked[0] : null;
  // 失敗補正がなければ別の結果になったか（計測用）
  const [unpenalized] = rankOffers(ranked.map((o) =>
    ({ ...o, detail: { ...o.detail, value: o.detail.value + o.detail.failure } })));
  const failureChanged = (unpenalized && unpenalized.detail.value > 0
    ? `${unpenalized.means}:${unpenalized.target}:${unpenalized.agent}` : null)
    !== (winner ? `${winner.means}:${winner.target}:${winner.agent}` : null);

  const records: ComparisonOutcome['records'] = {};
  for (const offer of ranked) {
    if (records[offer.means] && offer !== winner) continue;
    records[offer.means] = {
      target: offer.target, ...offer.detail,
      result: offer === winner ? 'won' : offer.detail.value > 0 ? 'outbid' : 'not_worth',
    };
  }
  const resultOf = (means: MeansKind) => {
    const found = records[means];
    return found && found.result !== 'won' ? found.result : undefined;
  };
  const lost = resultOf('invasion');
  if (lost) invasion!.withdraw(lost);

  const issue: ComparisonOutcome['issue'] = new Map();
  let displaced: NonNullable<StrategyProbeEvent['displaced']> | undefined;
  for (const plan of plans) {
    const top = plan.ranked[0];
    const passing = plan.ranked.filter((c) => c.score >= plan.threshold);
    if (winner && winner.means === plan.kind) {
      issue.set(plan.kind, { chosen: passing.find((c) => c.kind === winner.kind && c.target === winner.target)! });
      if (top.score >= plan.threshold && !related({ means: plan.kind, kind: top.kind, target: top.target })) {
        displaced = [...displaced ?? [], { means: plan.kind, target: top.target, score: top.score }];
      }
      continue;
    }
    const other = passing.find((c) => !related({ means: plan.kind, kind: c.kind, target: c.target })) ?? null;
    const compared = other ? undefined : resultOf(plan.kind);
    issue.set(plan.kind, { chosen: other, ...(compared ? { compared } : {}) });
  }
  return {
    issue,
    records,
    summary: {
      comparisonGoal: goal, goalSource: comparing.source,
      selected: winner ? { means: winner.means, target: winner.target } : null,
      ...(winner ? {} : { waitReason: ranked.length ? 'not_worth' as const : 'no_candidates' as const }),
      ...(displaced ? { displaced } : {}),
      ...(failureChanged ? { failureChanged } : {}),
    },
  };
}

/** 指揮官補正（100 + 統率 + 武勇/2 + 知略/2）。合戦解決と侵攻評価で共有する。 */
export const commanderModifier = (s: Record<string, number>): number =>
  safeInt(safeInt(safeInt(100 + req(s, 'leadership')) + floorDiv(req(s, 'valor'), 2))
    + floorDiv(req(s, 'intellect'), 2));

export function invasionNoise(roll: number, amplitude: number, intellect: number | null): number {
  const delta = safeInt((roll - 500) * amplitude);
  if (intellect === null) return floorDiv(delta, 5000);
  const scale = 100 - floorDiv(Math.min(100, Math.max(0, intellect)), 2);
  // 分子全体に倍率を掛けても安全整数を超えないように、商と余りに分ける。
  const remainder = delta % 500000;
  const whole = floorDiv(delta - remainder, 500000);
  return safeInt(whole * scale + floorDiv(remainder * scale, 500000));
}


export function expireDefenseObservations(ctx: Context): void {
  if (!ctx.state.defense_observations) return;
  ctx.state.defense_observations = ctx.state.defense_observations.filter((o) => {
    const region = ctx.state.regions[o.target];
    return region && (region.occupier ?? region.controller) === o.defender
      && observationMonthsLeft(o, ctx.config, ctx.month_index) > 0;
  });
}

/**
 * 侵攻の判断に使う攻守の見積もり。INVASION_ODDS_ENABLED なら、合戦と同じ動員と守将、出兵する指揮官を
 * 見込む（§11-81）。掌握限度は入れない。守備の観測と初接触の割引は、同じ守備を二重に数えるので使わない。
 */
export function estimateInvasion(state: State, cfg: ConfigValues, month: number, attacker: string,
  origin: string, targetId: string, troops: number, supply: number, commanderId?: string): InvasionEstimate {
  const odds = cfg.INVASION_ODDS_ENABLED === 1;
  if (odds && commanderId === undefined) {
    throw new IncidentValueError('estimateInvasion needs the commander when INVASION_ODDS_ENABLED is 1');
  }
  const target = req(state.regions, targetId);
  const holder = target.occupier ?? target.controller;
  const occupation = target.occupying_campaign_id === null
    ? null : req(state.campaigns, target.occupying_campaign_id);
  const observation = odds ? undefined : (state.defense_observations ?? []).find((o) =>
    o.attacker === attacker && o.target === targetId && o.defender === holder
    && observationMonthsLeft(o, cfg, month) > 0);
  const left = observation ? observationMonthsLeft(observation, cfg, month) : 0;
  const initial = odds ? cfg.DEFENDER_IMMEDIATE_LEVY_PERCENT : cfg.INVASION_FIRST_CONTACT_PERCENT;
  const levyPercent = observation ? initial + floorDiv(
    ((observation.levyAvailable === 0 ? 0
      : Math.min(100, floorDiv(observation.deployed * 100, observation.levyAvailable))) - initial) * left,
    cfg.INVASION_MEMORY_MONTHS,
  ) : initial;
  const levy = occupation || levyPercent === 0 ? 0 : floorDiv(expectedLevy(cfg, target) * levyPercent, 100);
  const visible = occupation ? occupation.troops_active : safeInt(target.garrison + levy);
  const garrisonMod = commanderModifier(cfg.DEFAULT_GARRISON_COMMANDER);
  const commander = observation?.commander;
  const available = commander && holder && (occupation?.commander === commander
    ? state.persons[commander]?.alive && state.persons[commander].faction === holder
    : freeCommanders(state, holder, cfg.NON_COMBATANT_WIFE_ENABLED === 1).includes(commander));
  const modifierOf = (id: string) => commanderModifier(req(req(state.persons, id), 'stats'));
  let commanderDelta = observation && available
    ? floorDiv((observation.modifier - garrisonMod) * left, cfg.INVASION_MEMORY_MONTHS) : 0;
  if (odds) {
    const defender = occupation ? occupation.commander : expectedDefender(state, cfg, holder, visible, targetId,undefined,month);
    commanderDelta = defender === null ? 0 : safeInt(modifierOf(defender) - garrisonMod);
  }
  const attackerModifier = odds ? modifierOf(commanderId!) : undefined;
  const force = attackerModifier === undefined ? troops : floorDiv(safeInt(troops * attackerModifier), garrisonMod);
  const terrain = floorDiv(
    battlefieldDefense(cfg, state.regions, origin, targetId) * cfg.TERRAIN_EVAL_PERCENT, 100,
  );
  const eff = Math.max(0, floorDiv(visible * safeInt(garrisonMod + commanderDelta + terrain), garrisonMod));
  const effVisible = occupation && cfg.INVASION_OCCUPATION_SUPPLY_EVAL && occupation.supply_carried <= 0
    ? floorDiv(eff * cfg.NO_SUPPLY_POWER_PERCENT, 100) : eff;
  const attack = cfg.INVASION_ATTACK_SUPPLY_EVAL && supply < marchSupplyNeed(
    cfg, troops, crossingSupplyPercent(cfg, state.regions, origin, targetId),
  )
    ? floorDiv(force * cfg.NO_SUPPLY_POWER_PERCENT, 100) : force;
  const strengthPad = scaleForRegion(cfg, target, 100);
  const strength = floorDiv(floorDiv(attack * 100, Math.max(1, effVisible + strengthPad)) * cfg.INVASION_STRENGTH_PERCENT, 100);
  return {
    attack, visible, effVisible, strength, observation: observation && { ...observation }, levyPercent, commanderDelta, terrain,
    ...(attackerModifier === undefined ? {} : { attackerModifier }),
  };
}

export function battlePowers(cfg: ConfigValues, input: {
  atkTroops: number; atkStats: Record<string, number>; atkHasSupply: boolean;
  defTroops: number; defStats: Record<string, number>; defHasSupply: boolean;
  defense: number;
  atkLimitLeadership?: number;
  defLimitLeadership?: number;
}): { atkPower: number; defEff: number } {
  const { atkTroops: atkInitial, atkStats: a, atkHasSupply, defTroops, defStats: d, defHasSupply, defense, atkLimitLeadership, defLimitLeadership } = input;
  const modifier = commanderModifier;
  let atkMod = modifier(a);
  if (!atkHasSupply) atkMod = floorDiv(atkMod * cfg.NO_SUPPLY_POWER_PERCENT, 100);
  let defMod = safeInt(modifier(d) + defense);
  if (!defHasSupply) defMod = floorDiv(defMod * cfg.NO_SUPPLY_POWER_PERCENT, 100);
  // 指揮の掌握限度: 統率で率いきれる人数を超えた兵は、戦力への寄与が減る（損耗は実際の兵数で計算する）
  const commanded = (troops: number, s: Record<string, number>, isDefender: boolean, capLead?: number) => {
    const effLead = capLead === undefined ? req(s, 'leadership') : Math.min(req(s, 'leadership'), capLead);
    let limit = safeInt(effLead * cfg.COMMAND_TROOPS_PER_LEADERSHIP);
    if (isDefender) limit = floorDiv(safeInt(limit * cfg.COMMAND_DEFENDER_PERCENT), 100);
    return troops <= limit ? troops : safeInt(limit + floorDiv((troops - limit) * cfg.COMMAND_EXCESS_PERCENT, 100));
  };
  const atkPower = Math.max(1, floorDiv(commanded(atkInitial, a, false, atkLimitLeadership) * atkMod, 100));
  const defEff = defTroops === 0 ? 0 : Math.max(1, floorDiv(commanded(defTroops, d, true, defLimitLeadership) * defMod, 100));
  return { atkPower, defEff };
}

function lordCommandCap(state: State, cfg: ConfigValues, faction: string | null): number | undefined {
  if (cfg.LORD_COMMAND_CAP_PERCENT <= 0 || faction === null) return undefined;
  const ruler = invasionDecisionMaker(state, faction);
  if (ruler === null) return undefined;
  return floorDiv(safeInt(req(req(req(state.persons, ruler), 'stats'), 'leadership') * cfg.LORD_COMMAND_CAP_PERCENT), 100);
}

export function expectedLevy(cfg: ConfigValues, target: Region): number {
  if (target.controller === null || target.supply_stock <= 0 || target.mobilizable_troops <= 0) return 0;
  return Math.min(floorDiv(target.mobilizable_troops, 2), safeInt(target.supply_stock * cfg.TROOPS_PER_SUPPLY));
}

function expectedDefender(
  state: State,
  cfg: ConfigValues,
  faction: string | null,
  troops: number,
  rid?: string,
  defendedRegion?: ReadonlyMap<string, string>, month?:number,
): string | null {
  if (faction === null || troops <= 0 || troops < cfg.MIN_NAMED_DEFENDER_TROOPS) return null;
  const d=state.collective_military?.defense,f=state.factions[faction]?.collective_diplomacy;
  const scoped=d&&d.faction===faction&&d.region===rid&&d.month===month&&d.assent===true
    &&f?.active&&f.generation===d.generation&&f.revision===d.revision?d.commander:undefined;
  let candidates = freeCommanders(state, faction, cfg.NON_COMBATANT_WIFE_ENABLED === 1, scoped);
  if (cfg.DEFENDER_SINGLE_REGION_ENABLED === 1 && rid !== undefined && defendedRegion) {
    candidates = candidates.filter((pid) => {
      const used = defendedRegion.get(pid);
      return used === undefined || used === rid;
    });
  }
  if (candidates.length === 0) return null;
  if (rid !== undefined) {
    const corps = corpsOfRegion(state, rid);
    if (corps && candidates.includes(corps.commander)) return corps.commander;
  }
  if (cfg.DEFENDER_RULER_FIRST_ENABLED === 1) {
    const ruler = invasionDecisionMaker(state, faction);
    if (ruler !== null && candidates.includes(ruler)) return ruler;
  }
  return candidates[0];
}

// ---------------------------------------------------------------- Stage 3

const RESOURCE_FIELDS: Record<string, [Section, readonly string[]]> = {
  region: ['regions', ['population', 'kokudaka', 'devastation', 'garrison', 'mobilizable_troops', 'supply_stock']],
  faction: ['factions', ['treasury_supply', 'maintainable_troops', 'exhaustion']],
  campaign: ['campaigns', ['troops_active', 'supply_carried']],
};

const isNonNegativeInt = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** read: interventions, state / write: 対象エンティティの指定フィールド。 */
export function applyInterventions(ctx: Context, interventions: Intervention[]): void {
  const state = ctx.state;
  for (const iv of interventions) {
    if (req(iv, 'month_index') !== ctx.month_index) continue;
    const kind = iv.kind ?? null;
    let pid = '';
    if (kind === 'kill_person' || kind === 'set_stat') {
      pid = req(iv, 'person_id');
      if (!Object.hasOwn(state.persons, pid)) throw new IncidentValueError(`unknown person: ${pid}`);
    }
    if (kind === 'kill_person') {
      const { alive, faction } = state.persons[pid];
      if (!alive) continue;
      if (isStub(state, faction)) rejectStubIntervention(ctx, kind, { faction, person: pid });
      else killPerson(ctx, pid, null, 'intervention');
    } else if (kind === 'set_stat') {
      const stats = req(state.persons[pid], 'stats');
      const stat = req(iv, 'stat');
      const value = req(iv, 'value');
      if ((!Object.hasOwn(stats, stat) && stat !== 'loyalty' && stat !== 'vitality') || !isNonNegativeInt(value)
        || ((stat === 'loyalty' || stat === 'vitality') && value > 100)) {
        throw new IncidentValueError(`invalid stat intervention: ${JSON.stringify(iv)}`);
      }
      const { faction } = state.persons[pid];
      if (stat === 'loyalty' && isStub(state, faction)) {
        rejectStubIntervention(ctx, kind, { faction, person: pid });
        continue;
      }
      // 丈夫さの手入れは、その月から先の積算だけを変える。それまでの分は直前の値で確定しておく。
      const vitality = stat === 'vitality' ? vitalityOf(state.persons[pid]) : null;
      if (vitality !== null) ctx.set(null, 'persons', pid, 'mortality_load', mortalityLoad(ctx, pid, vitality));
      const record = ctx.emit('intervention', { roles: { person: pid } });
      record.state_diffs.push({ path: `persons.${pid}.stats.${stat}`, before: Object.hasOwn(stats, stat) ? stats[stat] : null, after: value });
      stats[stat] = value;
    } else if (kind === 'set_resource') {
      const targetType = iv.target_type;
      if (targetType === undefined || !Object.hasOwn(RESOURCE_FIELDS, targetType)) {
        throw new IncidentValueError(`unknown target_type: ${targetType}`);
      }
      const [section, fields] = RESOURCE_FIELDS[targetType];
      const key = req(iv, 'target_id');
      const field = req(iv, 'field');
      const value = req(iv, 'value');
      if (!Object.hasOwn(req(state, section) as object, key) || !fields.includes(field)) {
        throw new IncidentValueError(`unknown target or field: ${JSON.stringify(iv)}`);
      }
      if (!isNonNegativeInt(value)) {
        throw new IncidentValueError(`resource value must be a non-negative integer: ${JSON.stringify(iv)}`);
      }
      if ((field === 'devastation' || field === 'exhaustion') && value > 100) {
        throw new IncidentValueError(`${field} must be <= 100: ${JSON.stringify(iv)}`);
      }
      if (section === 'campaigns') {
        const active = ACTIVE_PHASES.includes(req(state.campaigns[key], 'phase'));
        if (active && field === 'troops_active' && value === 0) {
          throw new IncidentValueError('an active campaign needs troops_active > 0');
        }
        if (!active && value !== 0) throw new IncidentValueError('a terminal campaign cannot hold forces');
      }
      // 地域は支配者で決める（占領者だけが仮勢力なら実勢力の地域）
      const owner = section === 'regions' ? state.regions[key].controller
        : section === 'campaigns' ? state.campaigns[key].attacker : key;
      if (isStub(state, owner)) {
        rejectStubIntervention(ctx, kind, { faction: owner }, section === 'regions' ? key : null);
        continue;
      }
      const record = ctx.emit('intervention');
      ctx.set(record.state_diffs, section, key, field, value);
    } else if (kind === 'set_relation') {
      applySetRelation(ctx, iv);
    } else {
      throw new IncidentValueError(`unknown intervention kind: ${kind}`);
    }
  }
}

/** 仮勢力への手入れは例外にせず見送る。支配は実行中に変わり、事前に組んだ手入れが後から当たりうる。 */
function rejectStubIntervention(ctx: Context, intervention: string, roles: Incident['roles'],
  regionId: string | null = null): void {
  ctx.emit('intent_rejected', { regionId, roles, outcome: { kind: 'intervention', reason: 'stub_target', intervention } });
}

function applySetRelation(ctx: Context, iv: Intervention): void {
  const factions = ctx.state.factions;
  const { between, relation = null } = iv;
  if (!(Array.isArray(between) && between.length === 2 && between[0] !== between[1]
    && between.every((fid) => Object.hasOwn(factions, fid) && factions[fid].exists)
    && Object.hasOwn(iv, 'relation') && (relation === null || VALID_RELATION_KINDS.includes(relation)))) {
    throw new IncidentValueError(`invalid relation intervention: ${JSON.stringify(iv)}`);
  }
  const [a, b] = between;
  const pair = [...between].sort(compareStr);
  const stub = pair.find((fid) => isStub(ctx.state, fid));
  if (stub !== undefined) {
    rejectStubIntervention(ctx, 'set_relation', { faction: stub, factions: pair });
    return;
  }
  if (relation === 'alliance') {
    const collapsed = pair.find((fid) => isCollapsed(ctx.state, fid));
    if (collapsed !== undefined) {
      ctx.emit('intent_rejected', {
        roles: { faction: collapsed, factions: pair },
        outcome: { kind: 'intervention', reason: 'collapsed', intervention: 'set_relation' },
      });
      return;
    }
  }
  const record = ctx.emit('intervention', { roles: { factions: pair } });
  if (relation === 'war' && relationKind(ctx.state, a, b) !== 'war') {
    addWarGrievance(ctx, a, b);
    addWarGrievance(ctx, b, a);
  }
  setPairRelation(ctx, record.state_diffs, a, b, relation);
  if (relation !== null && FRIENDLY_KINDS.includes(relation)) {
    repertoire.abortCampaignsBetween(ctx, a, b, record.incident_id);
    reconcileInfiltrations(ctx, record.incident_id);
  }
}

// ---------------------------------------------------------------- 自然死

/** 月ごとの積算量 [40歳未満, 40〜59歳, 60歳以上]。frail は24か月で限度に達する。 */
const MORTALITY_INCREMENTS: Record<string, readonly [number, number, number]> = {
  robust: [10, 20, 50],
  normal: [20, 40, 100],
  frail: [650, 650, 650],
};
/** 丈夫さに応じた月ごとの積算量。50 で倍率1、50 から上下に同じだけ離れると倍率は逆数になる。 */
function mortalityIncrements(health: string | undefined, vitality: number): readonly number[] {
  return MORTALITY_INCREMENTS[health ?? 'normal'].map((n) => floorDiv(n * (150 - vitality), 50 + vitality));
}
/** 年齢による初期化（§11-62）とあわせて較正した限度。normal の病死年齢は約52歳になる。 */
const MORTALITY_LIMIT = 15600;
const LIMIT_SWING_PERCENT = 50;

/** 振幅 > 0 では、人物ごとに最初の評価で1回だけ限度を決めて保存する。振幅 0 は乱数を引かない。 */
function mortalityLimit(ctx: Context, pid: string): number {
  const stored = ctx.state.persons[pid].mortality_limit;
  if (stored !== undefined) return stored;
  if (!ctx.amplitude) return MORTALITY_LIMIT;
  const limit = variedLimit(ctx, MORTALITY_LIMIT, 'mortality', pid);
  ctx.set(null, 'persons', pid, 'mortality_limit', limit);
  return limit;
}

function variedLimit(ctx: Context, base: number, purpose: string, scope: string): number {
  if (!ctx.amplitude) return base;
  const [roll] = ctx.rng.roll(purpose, scope);
  // この振幅で出目 ±1 でも振れ幅の上下限に届く。先に丸めて積が安全整数を超えないようにする。
  const amplitude = Math.min(ctx.amplitude, LIMIT_SWING_PERCENT * 1000);
  const swing = Math.min(LIMIT_SWING_PERCENT,
    Math.max(-LIMIT_SWING_PERCENT, floorDiv((roll - 500) * amplitude, 1000)));
  return floorDiv(base * (100 + swing), 100);
}

/**
 * 生存者の積算を進め、限度に達した人物を病死させる。積算そのものは出来事にしない。
 * 生年が無い人物は、年齢によらず増分が一定の frail だけ積算する（e4-0.10）。それ以外は積算しない。
 * MORTALITY_AGE_INIT が有効なときは、積算が未保存の人物について、開始時点の年齢まで
 * 生まれてから積み上がった分を初期値とする（保存済みの積算は介入・標本の値を尊重する）。
 * frail は「あと約24か月」の予後を表す属性であり、生まれてからの蓄積ではないため初期化しない。
 * MORTALITY_INIT_KNEE_MONTHS が正なら、その月齢を超える分の初期値を限度の手前へ圧縮する（§11-113、既定420）。
 * read: persons / write: persons.{mortality_load,mortality_limit,alive,died_month,death_incident_id}
 */
/** 開始時点の年齢まで、生まれてから積み上がったはずの積算量（年齢帯ごとの増分で数える）。 */
function initialMortalityLoad(ctx: Context, inc: readonly number[], born: number, limit: number): number {
  const lived = ctx.month_index - born;
  if (lived <= 0) return 0;
  const loadAt = (months: number, inc: readonly number[]) => safeInt(inc[0] * Math.min(months, 480)
    + inc[1] * Math.min(Math.max(months - 480, 0), 240) + inc[2] * Math.max(months - 720, 0));
  let load = loadAt(lived, inc);
  // 開始時点で生きている人物は限度に達していない。超過分 x を room*x/(room+x) に写す（傾きは境目で1、限度未満）。
  const knee = ctx.config.MORTALITY_INIT_KNEE_MONTHS;
  // 弱い人物は境目の積算だけで限度を超えうるので、中立の人物の境目を上限にする。
  const floor = Math.min(loadAt(knee, inc), loadAt(knee, MORTALITY_INCREMENTS.normal));
  if (knee > 0 && load > floor) {
    const room = limit - floor;
    const excess = load - floor;
    if (room > 0) load = floor + floorDiv(room * excess, room + excess);
  }
  return load;
}

/** 保存済みの積算量。未保存なら、開始時点の年齢から決まる初期値。 */
function mortalityLoad(ctx: Context, pid: string, vitality: number): number {
  const p = ctx.state.persons[pid];
  if (p.mortality_load !== undefined) return p.mortality_load;
  const born = p.birth_month ?? null;
  if (ctx.config.MORTALITY_AGE_INIT <= 0 || born === null || p.health === 'frail') return 0;
  return initialMortalityLoad(ctx, mortalityIncrements(p.health, vitality), born, mortalityLimit(ctx, pid));
}

export function advanceMortality(ctx: Context): void {
  for (const pid of sortedKeys(ctx.state.persons)) {
    const p = ctx.state.persons[pid];
    const born = p.birth_month ?? null;
    const vitality = vitalityOf(p);
    if (!p.alive || vitality === null) continue;
    const band = born === null ? 0 : ctx.month_index - born < 480 ? 0 : ctx.month_index - born < 720 ? 1 : 2;
    const limit = mortalityLimit(ctx, pid);
    const load = safeInt(mortalityLoad(ctx, pid, vitality) + mortalityIncrements(p.health, vitality)[band]);
    ctx.set(null, 'persons', pid, 'mortality_load', load);
    if (load >= limit) killPerson(ctx, pid, null, 'illness');
  }
}

// ---------------------------------------------------------------- Stage 4

/**
 * read: births, lineage, persons, factions, regions, campaigns, relations
 * write: births.*, persons.*, lineage.*, factions.*, regions.*, campaigns.*, relations
 */
export function resolveBirthsAndRegencies(ctx: Context): void {
  const bornThisMonth = lineage.resolveBirths(ctx);
  const targets = new Map<string, Target>();
  for (const [fid, f] of Object.entries(ctx.state.factions)) {
    if (f.exists && req(f, 'status') === 'regency') targets.set(fid, { mode: 'regency_reeval', causeId: null });
  }
  if (targets.size) resolveFactions(ctx, targets, bornThisMonth);
}

export function validateAbdicationProgress(state: State, month: number): void {
  for (const [fid, f] of Object.entries(state.factions)) {
    const progress = f.abdication_progress;
    if (progress != null && !(typeof progress.head === 'string' && typeof progress.successor === 'string'
        && Number.isSafeInteger(progress.load) && Number.isSafeInteger(progress.limit)
        && progress.load > 0 && progress.load < progress.limit && isCurrentAbdicationPair(state, fid, month))) {
      throw new InvariantViolationError(`factions.${fid}.abdication_progress is invalid or stale`);
    }
    const burden = f.retainer_burden_progress;
    if (burden != null && !(typeof burden.head === 'string' && typeof burden.successor === 'string'
        && Number.isSafeInteger(burden.load) && burden.load > 0 && burden.load < RETAINER_BURDEN_LIMIT
        && isCurrentBurdenPair(state, fid, month))) {
      throw new InvariantViolationError(`factions.${fid}.retainer_burden_progress is invalid or stale`);
    }
  }
}

// basis=model, evidence_type=unverified, confidence=possible
const RETAINER_PRESSURE_MONTHS = 2;

export function reconcileRetainerPressure(ctx: Context): void {
  for (const fid of sortedKeys(ctx.state.factions)) reconcileFactionRetainerPressure(ctx, fid, null);
}

export function validateRetainerPressure(state: State, processedMonth: number | null): void {
  for (const [pid, person] of Object.entries(state.persons)) {
    const profile = person.retainer_pressure_profile;
    if (profile == null) continue;
    const support = profile.support;
    if (!person.alive || typeof profile.faction !== 'string' || profile.faction !== person.faction
      || !Object.hasOwn(state.factions, profile.faction) || typeof profile.independent_authority !== 'boolean'
      || !(support === null || (support && typeof support.head === 'string' && typeof support.successor === 'string'
        && support.head !== support.successor && Object.hasOwn(state.persons, support.head)
        && Object.hasOwn(state.persons, support.successor)
        && state.factions[profile.faction].head === support.head
        && [support.head, support.successor].every((id) =>
          state.persons[id].alive && state.persons[id].faction === profile.faction)))) {
      throw new InvariantViolationError(`persons.${pid}.retainer_pressure_profile is invalid`);
    }
  }
  for (const [fid, faction] of Object.entries(state.factions)) {
    const progress = faction.retainer_pressure_progress;
    if (progress != null && !(processedMonth !== null && Number.isSafeInteger(progress.last_month)
      && progress.last_month === processedMonth && Number.isSafeInteger(progress.months)
      && typeof progress.head === 'string' && typeof progress.successor === 'string'
      && progress.months >= 1 && progress.months < RETAINER_PRESSURE_MONTHS
      && currentRetainerPressure(state, fid, progress, processedMonth))) {
      throw new InvariantViolationError(`factions.${fid}.retainer_pressure_progress is invalid or stale`);
    }
  }
}

// basis=model, evidence_type=unverified, confidence=possible（§11-84）。
// 限度は「全兵力を家臣団が握る家の全所領が荒廃100」で減衰を除き1か月の量（単位の正規化）。
export const RETAINER_BURDEN_LIMIT = 100;
const RETAINER_BURDEN_DECAY = 5;

// basis=model, evidence_type=unverified, confidence=possible
const ABDICATION_LIMIT = 10000;
const ABDICATION_RATE = { priorSplit: [400, 500, 1000], other: [50, 50, 250] };

export function resolveAbdications(ctx: Context): void {
  const { state, month_index: month } = ctx;
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    if (f.abdication_progress && !isCurrentAbdicationPair(state, fid, month)) {
      ctx.set(null, 'factions', fid, 'abdication_progress', null);
    }
    reconcileRetainerBurden(ctx, fid, null);
    const head = availableAbdicationHead(state, fid);
    const [successor, candidates] = head === null ? [null, []] : abdicationCandidates(state, fid, month);
    const pressure = head !== null && successor !== null ? retainerPressure(state, fid, head, successor) : null;
    if (pressure && head !== null && successor !== null) {
      const previous = f.retainer_pressure_progress;
      const months = previous?.head === head && previous.successor === successor && previous.last_month === month - 1
        ? previous.months + 1 : 1;
      if (months >= RETAINER_PRESSURE_MONTHS) {
        applyAbdication(ctx, fid, head, successor, {
          trigger: 'retainer_pressure', candidates, ...pressure, months, first_month: month - months + 1, last_month: month,
        }, [...new Set([f.head_change_incident_id, f.authority_transfer_incident_id])]);
        continue;
      }
      ctx.set(null, 'factions', fid, 'retainer_pressure_progress', { head, successor, months, last_month: month });
    } else {
      ctx.set(null, 'factions', fid, 'retainer_pressure_progress', null);
    }
    if (head === null || successor === null) continue;
    // 個人支持型の条件が成り立つ月は、負担型を評価せず積算を保つ。
    if (ctx.config.RETAINER_BURDEN_ENABLED === 1 && !pressure
      && resolveRetainerBurden(ctx, fid, head, successor, candidates)) continue;
    const predecessor = state.persons[head];
    const ageMonths = predecessor.birth_month == null ? 0 : month - predecessor.birth_month;
    const band = ageMonths < 480 ? 0 : ageMonths < 720 ? 1 : 2;
    const priorSplit = f.house != null && state.lineage?.houses?.[f.house]?.prior_split_authority;
    const heir = state.persons[successor];
    const rate = ABDICATION_RATE[priorSplit ? 'priorSplit' : 'other'][band]
      * (heir.birth_month != null && !heir.minor ? 2 : 1);
    const previous = f.abdication_progress;
    const limit = previous?.limit ?? variedLimit(ctx, ABDICATION_LIMIT, 'abdication', fid);
    const ceiling = priorSplit ? 2 * limit : Math.floor(3 * limit / 4);
    const currentLoad = previous?.load ?? 0;
    const increment = Math.ceil(rate * (ceiling - currentLoad) / (1.5 * limit));
    const load = Math.min(ceiling, currentLoad + increment);
    if (load < limit) {
      ctx.set(null, 'factions', fid, 'abdication_progress', { head, successor, load, limit });
      continue;
    }

    applyAbdication(ctx, fid, head, successor, { candidates, load, limit });
  }
}

/** 負担型（§11-84）。積算が限度に達して家督を譲ったら true。乱数は使わない。 */
function resolveRetainerBurden(ctx: Context, fid: string, head: string, successor: string,
  candidates: lineage.HeirCandidate[]): boolean {
  const { state } = ctx;
  const heir = state.persons[successor];
  const burden = retainerBurden(state, ctx.config, fid, head);
  const preferred = !heir.minor && commanderModifier(heir.stats) > commanderModifier(state.persons[head].stats);
  const previous = state.factions[fid].retainer_burden_progress?.load ?? 0;
  const load = Math.max(0, safeInt(previous + (preferred ? burden : 0) - RETAINER_BURDEN_DECAY));
  if (load < RETAINER_BURDEN_LIMIT) {
    ctx.set(null, 'factions', fid, 'retainer_burden_progress', load > 0 ? { head, successor, load } : null);
    return false;
  }
  applyAbdication(ctx, fid, head, successor, {
    trigger: 'retainer_burden', candidates, load, burden,
    unattested_percent: ctx.config.RETAINER_BURDEN_UNATTESTED_PERCENT,
  });
  return true;
}

function applyAbdication(ctx: Context, fid: string, head: string, successor: string,
  outcome: Record<string, unknown>, causalLinks?: EmitArgs['causalLinks']): void {
  const record = ctx.emit('abdication', { roles: { faction: fid, predecessor: head, successor }, outcome, causalLinks });
  const diffs = record.state_diffs;
  ctx.set(diffs, 'factions', fid, 'head', successor);
  ctx.set(diffs, 'persons', successor, 'role', 'head');
  ctx.set(diffs, 'persons', head, 'role', 'de_facto_leader');
  ctx.set(diffs, 'factions', fid, 'de_facto_leader', head);
  ctx.set(diffs, 'factions', fid, 'heirs', ctx.state.factions[fid].heirs!.filter((pid) => pid !== successor));
  markHeadChange(ctx, diffs, fid, record.incident_id, false);
}

// ---------------------------------------------------------------- Stage 5

/**
 * 仮勢力の予定（撤収 → 即時の関係 → 出兵・打診）を先に解決してから、
 * 謀反 → 5a 従属勢力の自立 → 5b 同盟 → 5c 離反 → 5d 調略 → 5e 浸透 → 5f 侵攻の順に解決する。
 * read: intents（全種別の混在リスト）, 現在の状態
 * write: relations, persons.*, factions.*, lineage.memberships, infiltrations, regions.*,
 * campaigns.*
 */
export function resolveConflictsAndLaunch(ctx: Context, intents: AnyIntent[]): void {
  const invasions: InvasionIntent[] = ctx.collectiveMilitary?.plan(ctx) ?? [];
  const alliances: AllianceProposalIntent[] = [];
  const defections: DefectionIntent[] = [];
  const intrigues: IntrigueIntent[] = [];
  const infiltrations: InfiltrationIntent[] = [];
  const independences: VassalIndependenceIntent[] = [];
  const rebellions: RebellionIntent[] = [];
  const scheduled: ScheduledIntent[] = [];
  for (const intent of intents) {
    switch (intent.kind) {
      case 'alliance': alliances.push(intent); break;
      case 'defection': defections.push(intent); break;
      case 'intrigue': intrigues.push(intent); break;
      case 'infiltration': infiltrations.push(intent); break;
      case 'vassal_independence': independences.push(intent); break;
      case 'rebellion': rebellions.push(intent); break;
      case 'scheduled': scheduled.push(intent); break;
      default: invasions.push(intent);
    }
  }
  const queue = resolveSchedule(ctx, scheduled);
  const plannedInvasions = queue.filter((item): item is ScheduledInvasion => 'target_region' in item);
  const aggression = repertoire.hostilePairs(ctx.state, [...plannedInvasions, ...invasions], intrigues);
  // 予定の出兵と打診は種類で分けず、列の順に1件ずつ解決する（§11-18）
  const approved: Approved = new Map();
  for (const item of queue) {
    if ('reject' in item) item.reject();
    else if ('proposer_id' in item) repertoire.resolveAlliances(ctx, [item], aggression);
    else launchInvasions(ctx, [sizeInvasion(ctx, item)], approved);
  }
  // 当主の座の争いを先に決め、代わった当主の下で当月の外交・出陣を再検証する
  repertoire.resolveRebellions(ctx, rebellions);
  // 自立が同盟より先なのは、当月に自立した勢力にも外交の待機を効かせるため。
  // 家臣の離反より先なので、家臣の独立先は本拠を除いた残りから選び直される
  repertoire.resolveVassalIndependence(ctx, independences);
  repertoire.resolveAlliances(ctx, alliances, aggression);
  repertoire.resolveAllianceDissolutions(ctx);
  repertoire.resolveDefections(ctx, defections);
  repertoire.resolveIntrigues(ctx, intrigues);
  repertoire.resolveInfiltrations(ctx, infiltrations);
  const key = (i: InvasionIntent) => [-i.priority_score, i.attacker_id, i.target_region, i.origin_region];
  launchInvasions(ctx, [...invasions].sort((a, b) => compareTuple(key(a), key(b))), approved);
  markContested(ctx, approved);
}

const scheduledRef = ({ scheduled }: InvasionIntent) => (scheduled === undefined ? {} : { scheduled });

/** 当月に出陣を認めた作戦。target -> [campaign_id] */
type Approved = Map<string, string[]>;

/** 渡された順に出陣させる。 */
function launchInvasions(ctx: Context, intents: InvasionIntent[], approved: Approved): void {
  const { state, config: cfg } = ctx;
  const persons = state.persons;

  const reject = (intent: InvasionIntent, reason: string) => {
    ctx.emit('intent_rejected', {
      regionId: intent.target_region,
      roles: { attacker: intent.attacker_id, attacker_commander: intent.commander_id },
      outcome: { reason, origin: intent.origin_region, ...scheduledRef(intent) },
    });
  };

  for (const intent of intents) {
    const fid = intent.attacker_id;
    const faction = req(state.factions, fid);
    const scoped = intent.collective_order !== undefined;
    const head = intent.deciding_head_id === null ? null : persons[intent.deciding_head_id];
    const commander = persons[intent.commander_id];
    if (!(faction.exists && commander?.alive && (scoped
      ? intent.deciding_head_id === null && collectiveActive(faction)
        && ctx.collectiveMilitary?.approve(ctx,intent)
      : faction.status === 'active' && head?.alive && !commander.collective_command_only
        && invasionDecisionMaker(state, fid) === intent.deciding_head_id))) {
      reject(intent, 'head_or_commander_dead');
      continue;
    }
    if (commander.faction !== fid) {
      reject(intent, 'commander_defected');
      continue;
    }

    const target = req(state.regions, intent.target_region);
    const holder = target.occupier !== null ? target.occupier : target.controller;
    // 破るのは判断の対象にした相手との同盟だけ。保持者が別の友好勢力に替わっていれば見送る（§11-79）
    const breaking = intent.breaks_alliance !== undefined && holder === intent.breaks_alliance.with
      && relationKind(state, fid, holder) === 'alliance' ? intent.breaks_alliance : null;
    const breakingPeace = intent.breaks_peace !== undefined && holder === intent.breaks_peace.with && (
      intent.breaks_peace.via === 'passage_request'
        ? (isMutualPeace(state, fid, holder) && !isStub(state, fid) && !isStub(state, holder)
          && hasPassageRequestFor(state, cfg, ctx.month_index, fid, holder, intent.target_region))
        : canBreakMutualPeace(state, cfg, fid, holder)
    ) ? intent.breaks_peace : null;
    if (holder === fid || (!breaking && !breakingPeace && holder !== null && isFriendly(state, fid, holder))) {
      reject(intent, 'target_already_friendly_or_owned');
      continue;
    }
    if (isClosedVacancy(cfg, target)) {
      reject(intent, 'provisional_vacancy');
      continue;
    }

    const authority = effectiveAuthority(state, fid);
    const corpsId = intent.corps_id;
    const corps = corpsId === undefined ? undefined : state.theater_corps?.[corpsId];
    let commanderId: string;
    if (scoped) commanderId = intent.commander_id;
    else if (corpsId !== undefined) {
      // 判断後の外交・支配移転と委任の失効を確認し、中央の命令には振り替えない。
      if (corpsAttackBlockedByDiplomacy(state, fid, holder)) {
        reject(intent, 'target_already_friendly_or_owned');
        continue;
      }
      const ward = guardedCorpsWard(state, fid);
      if ((faction.head && persons[faction.head].minor && ward === null) || (intent.corps_ward_id ?? null) !== ward) {
        reject(intent, 'no_available_commander');
        continue;
      }
      if (!corps || corps.commander !== intent.commander_id || corps.faction !== fid || !corps.regions.includes(intent.origin_region)
        || persons[corps.commander].active_campaign_id !== null
        || isActiveInfiltrationAgent(state, corps.commander)
        || !persons[corps.commander].alive || persons[corps.commander].minor) {
        reject(intent, 'no_available_commander');
        continue;
      }
      commanderId = corps.commander;
    } else {
      commanderId = authority !== null && persons[authority].active_campaign_id === null
        && !isActiveInfiltrationAgent(state, authority) ? authority : intent.commander_id;
      if (commander.minor) {
        reject(intent, 'commander_minor');
        continue;
      }
      if ((authority !== null && commanderId !== authority)
        || persons[commanderId].active_campaign_id !== null || isActiveInfiltrationAgent(state, commanderId)) {
        const free = centralCommanders(state, cfg, fid);
        if (!free.length) {
          reject(intent, 'no_available_commander');
          continue;
        }
        commanderId = free[0];
      }
    }

    const cid = `cmp-${ctx.month_index}-${fid}-${intent.target_region}`;
    if (Object.hasOwn(state.campaigns, cid)) {
      reject(intent, 'duplicate_campaign');
      continue;
    }
    const origin = req(state.regions, intent.origin_region);
    if (origin.controller !== fid || origin.occupier !== null) {
      reject(intent, 'origin_unavailable');
      continue;
    }
    if (routeClosed(cfg, state.regions, intent.origin_region, intent.target_region)) {
      reject(intent, 'no_passable_route');
      continue;
    }
    if (snowClosed(cfg, state.regions, intent.origin_region, intent.target_region, ctx.month_index)) {
      ctx.snowClosureProbe?.('launch', ctx.month_index, fid, intent.origin_region, intent.target_region);
      reject(intent, 'snow_closed');
      continue;
    }
    const launchShares = scoped ? [[intent.origin_region, Math.min(origin.mobilizable_troops,intent.troops_requested)] as [string,number]] : concentrationShares(state, cfg, fid, intent.origin_region, ctx.month_index);
    const launchCap = scoped || cfg.CONCENTRATION === 1
      ? launchShares.reduce((sum, [, v]) => safeInt(sum + v), 0)
      : expeditionTroops(state, cfg, fid, intent.origin_region, origin.mobilizable_troops);
    const troops = routeTroops(
      cfg, state.regions, intent.origin_region, intent.target_region,
      Math.min(safeInt(intent.troops_requested), launchCap),
    );
    if (activeCampaigns(state).some(([, c]) => c.phase === 'besieging' && c.attacker === fid
      && c.target === intent.target_region)) {
      reject(intent, 'target_under_own_siege');
      continue;
    }
    const minTroops = scaleForRegion(cfg, origin, cfg.MIN_INVASION_TROOPS);
    const minSupply = scaleForRegion(cfg, origin, cfg.MIN_LAUNCH_SUPPLY);
    let supply = Math.min(safeInt(intent.supply_requested), origin.supply_stock);
    ctx.resourceProbe?.({ kind: 'launch_resources', rid: intent.origin_region, target: intent.target_region,
      schedule: intent.scheduled, troops, supply, minTroops, minSupply }, state);
    ctx.marginProbe?.({ kind: 'launch_gate', item: 'launch_troops', month: ctx.month_index, faction: fid,
      origin: intent.origin_region, target: intent.target_region, value: troops - minTroops });
    ctx.marginProbe?.({ kind: 'launch_gate', item: 'launch_supply', month: ctx.month_index, faction: fid,
      origin: intent.origin_region, target: intent.target_region, value: supply - minSupply });
    if (troops < minTroops || supply < minSupply) {
      reject(intent, 'insufficient_resources');
      continue;
    }

    // 出陣の検査をすべて通ってから破る。出陣できなければ同盟は残る
    let broken: string | null = null;
    if (breaking) {
      const pair = [fid, breaking.with].sort(compareStr);
      const breach = ctx.emit('alliance_broken', {
        regionId: intent.target_region,
        roles: { faction: fid, factions: pair },
        outcome: { target: intent.target_region, score: intent.priority_score, reluctance: breaking.reluctance },
      });
      setPairRelation(ctx, breach.state_diffs, pair[0], pair[1], 'hostile');
      repertoire.addAffinity(ctx, breach.state_diffs, pair[0], pair[1], -cfg.AFFINITY_DISSOLUTION_LOSS);
      broken = breach.incident_id;
    } else if (breakingPeace) {
      const pair = [fid, breakingPeace.with].sort(compareStr);
      const breach = ctx.emit('relation_changed', {
        regionId: intent.target_region,
        roles: { faction: fid, factions: pair },
        outcome: {
          relation: 'hostile', previous: 'truce', reason: 'peace_broken',
          target: intent.target_region, score: intent.priority_score, reluctance: breakingPeace.reluctance,
        },
      });
      setPairRelation(ctx, breach.state_diffs, pair[0], pair[1], 'hostile');
      recordReason(ctx, 'alliance', pair[0], pair[1]);
      recordReason(ctx, 'alliance', pair[1], pair[0]);
      broken = breach.incident_id;
    }

    // 後方からの合力（§11-90）。出兵の可否は起点の兵で決めた後に足す。仮勢力の予定出兵には足さない
    const delegated = corpsRegionsOfFaction(state, fid);
    const allowRear = (rid: string) => (corps ? corps.regions.includes(rid) : !delegated.has(rid));
    const rear = !scoped && cfg.REAR_LEVY_ENABLED === 1 && intent.scheduled === undefined
      ? rearLevy(state, cfg, fid, intent.origin_region, intent.target_region, commanderId, troops, ctx.month_index, allowRear) : [];
    const rearTotal = rear.reduce((sum, s) => safeInt(sum + s.mobilizable + s.garrison), 0);
    const total = safeInt(troops + rearTotal);
    if (rearTotal > 0) {
      supply = launchSupply(cfg, origin.supply_stock, total,
        crossingSupplyPercent(cfg, state.regions, intent.origin_region, intent.target_region), minSupply);
    }

    const record = ctx.emit('invasion_launched', {
      causalLinks: [intent.nominal_cause?.against === holder ? intent.nominal_cause?.incident_id : null,
        ...(broken ? [broken] : [])],
      campaignId: cid,
      regionId: intent.target_region,
      roles: { attacker: fid, attacker_commander: commanderId },
      preStateRef: {
        origin: intent.origin_region,
        mobilizable_troops: origin.mobilizable_troops,
        supply_stock: origin.supply_stock,
      },
      outcome: {
        troops: total, supply, ...scheduledRef(intent), ...(scoped?{collective_order:intent.collective_order}:{}),
        ...(rearTotal > 0 ? { rear_levy: rear.map((s) => [s.rid, s.mobilizable + s.garrison]) } : {}),
      },
    });
    ctx.invasionProbe?.({ kind: 'launch', record }, state);
    const diffs = record.state_diffs;
    // 引き落としは編成プールと同じ順（起点→隣接のID順）・同じ上限で行う（§11-68）。
    // 無効時は起点から全量を引く従来の形になる
    const drawList: [string, number][] = scoped || cfg.CONCENTRATION === 1 ? launchShares : [[intent.origin_region, troops]];
    let remaining = troops;
    for (const [rid, cap] of drawList) {
      if (remaining <= 0) break;
      const r = req(state.regions, rid);
      const take = Math.min(cap, safeInt(r.mobilizable_troops), remaining);
      if (take > 0) {
        ctx.set(diffs, 'regions', rid, 'mobilizable_troops', safeInt(r.mobilizable_troops - take));
      }
      remaining = safeInt(remaining - take);
    }
    for (const s of rear) {
      const r = req(state.regions, s.rid);
      ctx.set(diffs, 'regions', s.rid, 'mobilizable_troops', safeInt(r.mobilizable_troops - s.mobilizable));
      ctx.set(diffs, 'regions', s.rid, 'garrison', safeInt(r.garrison - s.garrison));
    }
    ctx.set(diffs, 'regions', intent.origin_region, 'supply_stock', safeInt(origin.supply_stock - supply));
    state.campaigns[cid] = {
      attacker: fid,
      ...(scoped?{collective_order:intent.collective_order}:{}),
      commander: commanderId,
      origin: intent.origin_region,
      target: intent.target_region,
      troops_active: total,
      supply_carried: supply,
      supply_line_ok: true,
      phase: 'marching',
      contested: false,
      objective_outcome: null,
      launch_month: ctx.month_index,
      last_incident_id: record.incident_id,
      ...(rearTotal > 0 ? { rear_levy: {
        total, sources: rear.map((s): [string, number] => [s.rid, s.mobilizable + s.garrison]),
      } } : {}),
    };
    ctx.set(diffs, 'persons', commanderId, 'active_campaign_id', cid);
    if(scoped)ctx.collectiveMilitary!.consume(ctx,intent,record);
    reconcileFactionRetainerPressure(ctx, fid, diffs);
    if (!approved.has(intent.target_region)) approved.set(intent.target_region, []);
    approved.get(intent.target_region)!.push(cid);
  }
}

/**
 * 兵を送れる自領（§11-90・§11-99）を地域ID順に返す。toId に隣接し、占領・攻囲されておらず、当主の代わりに
 * 個人が握っておらず、辺が開いていて、内地（隣がすべて自領・友好勢力・閉じた空白地）であること。
 * except は隣に数えない（援軍の行き先）。援軍を準備した場合だけ、辺の条件で同月に兵を寄せられない方面も除く。
 * toId 自身を個人が握っていれば空。
 */
function rearSources(state: State, cfg: ConfigValues, fid: string, toId: string, monthIdx?: number,
  except: string | null = null, preparedRelief = false): string[] {
  const { regions } = state;
  const maker = invasionDecisionMaker(state, fid);
  const ownHeld = (r: Region) => r.resource_holder?.kind !== 'person' || r.resource_holder.person === maker;
  const to = req(regions, toId);
  if (!ownHeld(to)) return [];
  const besieged = besiegedRegions(state);
  return [...req(to, 'neighbors')].sort(compareStr).filter((rid) => {
    const r = req(regions, rid);
    return r.controller === fid && r.occupier === null && !besieged.has(rid) && ownHeld(r)
      && !edgeClosed(cfg, regions, rid, toId, monthIdx) && req(r, 'neighbors').every((n) => {
        if (n === except) return true;
        if (preparedRelief && rearEdgeEasePercent(cfg, regions, n, rid) === 0) return true;
        const other = req(regions, n);
        const holder = other.occupier ?? other.controller;
        return holder === null ? isClosedVacancy(cfg, other) : holder === fid || isFriendly(state, fid, holder);
      });
  });
}

interface RearDraw { rid: string; mobilizable: number; garrison: number }

/**
 * 後方からの合力（§11-90、Issue #32）。起点に隣接する内地の自領から、動員可能兵と守備兵を
 * それぞれ COMMIT_RATIO_PERCENT に動かしやすさ（§11-98）を掛けた分まで寄せる。上限は指揮官の掌握限度から起点の兵（と経路の通行上限）を
 * 引いた残りで、地域ID順に、地域内では動員可能兵から引く。
 * read: regions, factions, persons, relations, campaigns
 */
export function rearLevy(state: State, cfg: ConfigValues, fid: string, originId: string, targetId: string,
  commanderId: string, troops: number, monthIdx?: number, allowOrigin?: (rid: string) => boolean): RearDraw[] {
  const { regions } = state;
  const limit = safeInt(req(req(req(state.persons, commanderId), 'stats'), 'leadership')
    * cfg.COMMAND_TROOPS_PER_LEADERSHIP);
  let left = Math.max(0, routeTroops(cfg, regions, originId, targetId, limit) - troops);
  const share = (rid: string, held: number) =>
    expeditionTroops(state, cfg, fid, rid, floorDiv(
      safeInt(held * cfg.COMMIT_RATIO_PERCENT * rearEasePercent(cfg, regions, rid, originId)), 10000));
  const out: RearDraw[] = [];
  for (const rid of rearSources(state, cfg, fid, originId, monthIdx)) {
    if (left <= 0) break;
    if (allowOrigin && !allowOrigin(rid)) continue;
    const r = req(regions, rid);
    const mobilizable = Math.min(left, share(rid, r.mobilizable_troops));
    left -= mobilizable;
    const garrison = Math.min(left, share(rid, r.garrison));
    left -= garrison;
    if (mobilizable + garrison > 0) out.push({ rid, mobilizable, garrison });
  }
  return out;
}

/**
 * 守る側の援軍（§11-99、Issue #32）。本領を攻められた地域へ、隣接する内地の自領から、動員可能兵に
 * COMMIT_RATIO_PERCENT と動かしやすさ（§11-98）を掛けた分が駆けつける。守備兵は動かさない。地域ID順。
 * read: regions, factions, persons, relations, campaigns
 */
export function defenseRelief(state: State, cfg: ConfigValues, fid: string, targetId: string,
  monthIdx?: number): [string, number][] {
  const { regions } = state;
  const plan = req(regions, targetId).relief_preparation;
  const prepared = cfg.PREPARED_RELIEF_ENABLED === 1 && cfg.DEFENSE_RELIEF_ENABLED === 1
    && plan?.phase === 'prepared' && monthIdx !== undefined && monthIdx > plan.since_month;
  return rearSources(state, cfg, fid, targetId, monthIdx, targetId, prepared).map((rid): [string, number] => [rid,
    routeTroops(cfg, regions, rid, targetId, floorDiv(safeInt(req(regions, rid).mobilizable_troops
      * cfg.COMMIT_RATIO_PERCENT * rearEasePercent(cfg, regions, rid, targetId, prepared)), 10000))])
    .filter(([, troops]) => troops > 0);
}

/**
 * 守備側の損耗を、援軍を出した地域と守る地域へ人数比で分ける（§11-99）。端数は守る地域が負い、
 * 守る地域の兵を超える分だけ援軍がID順に負う。返り値は relief と同じ順の損耗。
 */
export function reliefLosses(relief: [string, number][], defTroops: number, defLosses: number): number[] {
  const out = relief.map(([, n]) => floorDiv(safeInt(defLosses * n), defTroops));
  const local = relief.reduce((left, [, n]) => safeInt(left - n), defTroops);
  let over = Math.max(0, out.reduce((left, n) => safeInt(left - n), defLosses) - local);
  relief.forEach(([, n], i) => {
    const more = Math.min(over, n - out[i]);
    out[i] += more;
    over -= more;
  });
  return out;
}

/**
 * 攻囲の優勢（§11-90）。籠る側の兵は、守備兵と即時の動員に、隣接する守備側の自領の後詰を足した見込み。
 * 後詰は数えるだけで兵は動かさない。戦力は合戦と同じ battlePowers で比べる。
 * read: regions, persons, factions, campaigns
 */
function siegeSuperior(ctx: Context, c: Campaign): boolean {
  const { state, config: cfg } = ctx;
  const { regions } = state;
  const rid = c.target;
  const target = req(regions, rid);
  const holder = target.controller;
  const besieged = besiegedRegions(state);
  let relief = 0;
  if (holder !== null) {
    for (const n of req(target, 'neighbors')) {
      const r = req(regions, n);
      if (r.controller !== holder || r.occupier !== null || besieged.has(n)
        || edgeClosed(cfg, regions, n, rid, ctx.month_index)) continue;
      relief = safeInt(relief + floorDiv(safeInt(r.mobilizable_troops * cfg.COMMIT_RATIO_PERCENT), 100));
    }
  }
  const defTroops = safeInt(safeInt(target.garrison + expectedLevy(cfg, target)) + relief);
  const defender = expectedDefender(state, cfg, holder, defTroops, rid,undefined,ctx.month_index);
  const { atkPower, defEff } = battlePowers(cfg, {
    atkTroops: c.troops_active, atkStats: req(req(state.persons, c.commander), 'stats'), atkHasSupply: true,
    defTroops, defStats: defender ? req(req(state.persons, defender), 'stats') : cfg.DEFAULT_GARRISON_COMMANDER,
    defHasSupply: target.supply_stock > 0,
    defense: battlefieldDefense(cfg, regions, c.origin, rid),
    atkLimitLeadership: lordCommandCap(state, cfg, c.attacker),
    defLimitLeadership: lordCommandCap(state, cfg, holder),
  });
  return atkPower > floorDiv(safeInt(defEff * cfg.BATTLE_DECISIVE_RATIO_PERCENT), 100);
}

/** 野戦に勝って占領できなかったときと同じ扱いの、目的失敗の疲弊と手段の失敗（§11-90）。 */
function siegeFailed(ctx: Context, diffs: StateDiff[], c: Campaign, holder: string | null): void {
  const { state, config: cfg } = ctx;
  if (cfg.FAILED_OBJECTIVE_EXHAUSTION > 0) {
    ctx.set(diffs, 'factions', c.attacker, 'exhaustion',
      Math.min(100, safeInt(req(state.factions, c.attacker).exhaustion + cfg.FAILED_OBJECTIVE_EXHAUSTION)));
  }
  recordMeansFailure(ctx, {
    faction: c.attacker, means: 'invasion', target_kind: 'region', target: c.target, against: holder, cause: 'defense',
  });
}

/**
 * 囲まれた地域に拠点を持つ家臣のうち、忠誠が最も低い1人が、持ち分の兵ごと寄せ手に付く（#280）。
 * 当主・実権者・一門・出陣中の者は動かない。兵の総数は変えず、守備から攻囲軍へ移す。
 * read: regions, persons, factions, campaigns, lineage
 * write: persons.*, regions.{garrison,resource_bases}, campaigns.{troops_active,siege_turned}, lineage.memberships
 */
function turnBesiegedBase(ctx: Context, cid: string): void {
  const { state, config: cfg } = ctx;
  const c = req(state.campaigns, cid);
  const r = req(state.regions, c.target);
  const fid = r.controller;
  if (fid === null || !r.resource_bases?.length) return;
  const { head } = state.factions[fid];
  const authority = effectiveAuthority(state, fid);
  const kin = new Set(lineage.kinHeirs(state, fid, head, ctx.month_index).map((k) => k.person));
  const [pid] = r.resource_bases
    .filter((p) => p !== head && p !== authority && !kin.has(p) && state.persons[p].active_campaign_id === null
      && !(head !== null && isCloseKin(state, p, head, ctx.month_index)))
    .sort((x, y) => loyaltyOf(state.persons[x]) - loyaltyOf(state.persons[y]) || compareStr(x, y));
  if (!pid) return;
  const turned = c.siege_turned ?? [];
  // 先に付いた人の分は守備から抜けているので、残りに対する割合へ直す
  const troops = floorDiv(safeInt(r.garrison * cfg.ATTESTED_BASE_PERCENT),
    safeInt(100 - turned.length * cfg.ATTESTED_BASE_PERCENT));
  const record = ctx.emit('siege_base_turned', {
    campaignId: cid, regionId: c.target, causalLinks: [c.last_incident_id],
    roles: { attacker: c.attacker, defender: fid, person: pid },
    preStateRef: { attacker_troops: c.troops_active, garrison: r.garrison },
    outcome: { troops, months: c.siege_months ?? 0 },
  });
  const diffs = record.state_diffs;
  c.last_incident_id = record.incident_id;
  ctx.set(diffs, 'regions', c.target, 'garrison', safeInt(r.garrison - troops));
  ctx.set(diffs, 'campaigns', cid, 'troops_active', safeInt(c.troops_active + troops));
  ctx.set(diffs, 'campaigns', cid, 'siege_turned', [...turned, pid]);
  repertoire.movePerson(ctx, diffs, pid, fid, c.attacker, 'retainer');
  repertoire.setLoyalty(ctx, diffs, pid, cfg.DEFECTION_NEW_LOYALTY);
  reconcileAbdication(ctx, fid, diffs);
  reconcileAbdication(ctx, c.attacker, diffs);
  reconcileInfiltrations(ctx, record.incident_id);
}

/**
 * 攻囲の月次（§11-90）。月初の兵糧の消費の後、当月の合戦の後に呼ぶ。
 * count は当月より前に囲んでいた作戦だけ true（囲んだ月は数えない）。
 * read: campaigns, regions, persons, factions, relations
 * write: campaigns.*, regions.{occupier,occupying_campaign_id,occupation_months,supply_stock}
 */
function resolveSiege(ctx: Context, cid: string, count: boolean): void {
  const { state, config: cfg } = ctx;
  const c = req(state.campaigns, cid);
  const rid = c.target;
  const target = req(state.regions, rid);
  const holder = target.occupier ?? target.controller;
  if (holder === c.attacker || (holder !== null && isFriendly(state, c.attacker, holder))) {
    retreat(ctx, cid, 'retreated', c.last_incident_id, 'aborted_ally_occupied');
    return;
  }
  const thirdParty = target.occupier !== null;
  if (thirdParty || (count && !siegeSuperior(ctx, c))) {
    const record = ctx.emit('siege_lifted', {
      campaignId: cid, regionId: rid, causalLinks: [c.last_incident_id],
      roles: { attacker: c.attacker, attacker_commander: c.commander, defender: target.controller },
      preStateRef: { attacker_troops: c.troops_active, garrison: target.garrison },
      outcome: { reason: thirdParty ? 'occupied_by_other' : 'no_superiority', months: c.siege_months ?? 0 },
    });
    c.last_incident_id = record.incident_id;
    c.objective_outcome = 'siege_lifted';
    if (!thirdParty) siegeFailed(ctx, record.state_diffs, c, holder);
    retreat(ctx, cid, 'retreated', record.incident_id);
    return;
  }
  if (!count) return;
  c.siege_months = safeInt((c.siege_months ?? 0) + 1);
  if (cfg.SIEGE_BASE_TURN_ENABLED === 1) turnBesiegedBase(ctx, cid);
  // 籠城の兵糧（#313）。囲まれた地域は生産が止まるので、蓄えは減るだけになる。食べる量は合戦の守備側と同じ式
  if (cfg.SIEGE_SUPPLY_ENABLED === 1) {
    target.supply_stock = Math.max(0, safeInt(target.supply_stock
      - Math.max(1, floorDiv(safeInt(target.garrison * cfg.SUPPLY_PER_100_TROOPS), 100))));
  }
  const starved = cfg.SIEGE_SUPPLY_ENABLED === 1 && target.supply_stock === 0;
  const needed = cfg.SIEGE_GARRISON_RATIO > 0
    ? Math.max(cfg.SIEGE_MONTHS, floorDiv(safeInt(target.garrison * cfg.SIEGE_GARRISON_RATIO), Math.max(1, c.troops_active)))
    : cfg.SIEGE_MONTHS;
  if (!starved && c.siege_months < needed) return;
  const record = ctx.emit('siege_surrendered', {
    campaignId: cid, regionId: rid, causalLinks: [c.last_incident_id],
    roles: { attacker: c.attacker, attacker_commander: c.commander, defender: target.controller },
    preStateRef: {
      attacker_troops: c.troops_active, garrison: target.garrison, devastation: target.devastation,
    },
    outcome: { months: c.siege_months },
  });
  const diffs = record.state_diffs;
  c.last_incident_id = record.incident_id;
  c.objective_outcome = 'occupied';
  ctx.set(diffs, 'regions', rid, 'occupier', c.attacker);
  ctx.set(diffs, 'regions', rid, 'occupying_campaign_id', cid);
  ctx.set(diffs, 'regions', rid, 'occupation_months', 1);
  ctx.set(diffs, 'campaigns', cid, 'phase', 'occupying');
  reconcileInfiltrations(ctx, record.incident_id);
}

function markContested(ctx: Context, approved: Approved): void {
  const { state } = ctx;
  for (const target of [...approved.keys()].sort(compareStr)) {
    const cids = approved.get(target)!;
    if (cids.length < 2) continue;
    const order = initiativeOrder(state, cids);
    for (const cid of order) state.campaigns[cid].contested = true;
    ctx.emit('conflict_resolved', {
      regionId: target,
      causalLinks: order.map((cid) => state.campaigns[cid].last_incident_id),
      outcome: { order },
    });
  }
}

function initiativeOrder(state: State, cids: string[]): string[] {
  return cids
    .map((cid) => {
      const c = state.campaigns[cid];
      const stats = req(req(state.persons, c.commander), 'stats');
      const score = safeInt(safeInt(req(stats, 'leadership') + req(stats, 'intellect')) + floorDiv(c.troops_active, 10));
      return [-score, c.attacker, cid] as const;
    })
    .sort(compareTuple)
    .map((key) => key[2]);
}

// ---------------------------------------------------------------- Stage 6

/**
 * read: campaigns, regions, factions, persons, relations
 * write: campaigns.*, regions.{garrison,mobilizable_troops,supply_stock,occupier,
 * occupying_campaign_id,occupation_months,controller,population,devastation},
 * persons.{alive,role,faction,active_campaign_id},
 * factions.{exhaustion,treasury_supply,head,status,exists}
 */
export function resolveCampaignsAndBattles(ctx: Context): void {
  const { state, config: cfg } = ctx;
  const occupying = activeCampaigns(state).filter(([, c]) => c.phase === 'occupying').map(([cid]) => cid);
  const besieging = new Set(activeCampaigns(state).filter(([, c]) => c.phase === 'besieging').map(([cid]) => cid));

  // 6a: 撤退の確定
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'retreating') retreat(ctx, cid, 'retreated', c.last_incident_id);
  }

  // 6b: 進軍中の作戦
  const byTarget = new Map<string, string[]>();
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'marching') {
      const target = req(c, 'target');
      if (!byTarget.has(target)) byTarget.set(target, []);
      byTarget.get(target)!.push(cid);
    }
  }
  const defendedRegion = new Map<string, string>();
  const minCid = (cids: string[]) => [...cids].sort(compareStr)[0];
  for (const cids of [...byTarget.values()].sort((a, b) => compareStr(minCid(a), minCid(b)))) {
    for (const cid of initiativeOrder(state, cids)) {
      if (state.campaigns[cid].phase === 'marching') resolveMarching(ctx, cid, defendedRegion);
    }
  }

  // 6b': 攻囲。当月の合戦で囲みに入った作戦は、占領者と友好の確認だけをする
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'besieging') resolveSiege(ctx, cid, besieging.has(cid));
  }

  // 6c: 占領の定着
  for (const cid of occupying) {
    const c = state.campaigns[cid];
    if (c.phase !== 'occupying') continue;
    const r = req(state.regions, req(c, 'target'));
    if (safeInt(r.occupation_months + 1) >= cfg.CONSOLIDATION_MONTHS) {
      if (r.controller !== null && isFriendly(state, c.attacker, r.controller)) {
        abortCampaign(ctx, cid, c.last_incident_id, 'aborted_alliance_formed');
      } else {
        transferControl(ctx, cid, c.last_incident_id);
      }
    } else {
      r.occupation_months = safeInt(r.occupation_months + 1);
    }
  }
}

/**
 * 敗北した指揮官の戦死危険度（揺らぎ加算前）を整数演算で求める。
 *
 * 参照する値:
 * - 戦場地域の controller・terrain・neighbors
 * - 隣接地域の controller・occupier
 * - 自軍指揮官の能力（leadership・intellect）と追撃側指揮官の能力（leadership・valor）
 */
export function commanderDeathRisk(
  state: State,
  cfg: ConfigValues,
  regionId: string,
  ownFaction: string | null,
  ownStats: Record<string, number>,
  enemyStats: Record<string, number>,
  initial: number,
  lost: number,
  routeOrigin: string | null = null,
  isDefender = false,
  monthIdx?: number,
): number {
  const regions = state.regions;
  const target = req(regions, regionId);
  let risk = floorDiv(safeInt(lost * 1000), initial);
  const pursuit = safeInt(100 + floorDiv(safeInt(req(enemyStats, 'leadership') + req(enemyStats, 'valor')), 2));
  const retreat = safeInt(100 + floorDiv(safeInt(req(ownStats, 'leadership') + req(ownStats, 'intellect')), 2));
  risk = floorDiv(safeInt(risk * pursuit), retreat);
  if (ownFaction !== null && target.controller === ownFaction) {
    risk = floorDiv(safeInt(risk * cfg.HOME_REFUGE_PERCENT), 100);
  } else {
    const terrainMod = safeInt(100 + battlefieldDefense(cfg, regions, routeOrigin, regionId));
    risk = floorDiv(safeInt(risk * terrainMod), 100);
  }
  const hasRoute = ownFaction !== null && req(target, 'neighbors').some((n) => {
    const neighbor = req(regions, n);
    return neighbor.controller === ownFaction && neighbor.occupier === null && !edgeClosed(cfg, regions, regionId, n, monthIdx);
  });
  if (!hasRoute) {
    risk = floorDiv(safeInt(risk * cfg.NO_ROUTE_RISK_PERCENT), 100);
  }
  if (cfg.ORDERLY_RETREAT_PERCENT < 100) {
    // 掌握できている兵の割合が高いほど、秩序立って退けて指揮官を失いにくい（§11-35）。battlePowers と同じ掌握限度
    let limit = safeInt(req(ownStats, 'leadership') * cfg.COMMAND_TROOPS_PER_LEADERSHIP);
    if (isDefender) limit = floorDiv(safeInt(limit * cfg.COMMAND_DEFENDER_PERCENT), 100);
    const share = Math.min(100, floorDiv(safeInt(limit * 100), initial));
    risk = floorDiv(safeInt(risk * (100 - floorDiv((100 - cfg.ORDERLY_RETREAT_PERCENT) * share, 100))), 100);
  }
  return risk;
}

/**
 * 戦闘後の指揮官1名の戦死理由（'wipeout' / 'battle' / null）を返す。
 *
 * 参照する値:
 * - 戦場地域の controller・terrain・neighbors
 * - 隣接地域の controller・occupier
 * - 自軍指揮官の能力（leadership・intellect）と追撃側指揮官の能力（leadership・valor）
 */
export function evaluateCommanderCasualty(
  ctx: Context,
  cid: string,
  regionId: string,
  pid: string | null,
  ownFaction: string | null,
  ownStats: Record<string, number>,
  enemyStats: Record<string, number>,
  initial: number,
  lost: number,
  isLoser: boolean,
  rngTraces: RngTrace[],
  routeOrigin: string | null = null,
  isDefender = false,
): string | null {
  if (pid === null) return null;
  if (initial - lost === 0) {
    ctx.marginProbe?.({ kind: 'commander_death', item: 'risk', month: ctx.month_index, faction: ownFaction,
      person: pid, target: regionId, campaign: cid, value: null, reason: 'wipeout' });
    return 'wipeout';
  }
  if (!isLoser) return null;
  const cfg = ctx.config;
  let risk = commanderDeathRisk(ctx.state, cfg, regionId, ownFaction, ownStats, enemyStats, initial, lost, routeOrigin, isDefender, ctx.month_index);
  if (ctx.amplitude) {
    const [roll, trace] = ctx.rng.roll('battle_casualty', `${cid}:${pid}`);
    rngTraces.push(trace);
    const jitter = floorDiv(safeInt(safeInt(500 - roll) * ctx.amplitude), cfg.CASUALTY_JITTER_DIVISOR);
    risk = safeInt(risk + jitter);
  }
  ctx.marginProbe?.({ kind: 'commander_death', item: 'risk', month: ctx.month_index, faction: ownFaction,
    person: pid, target: regionId, campaign: cid, value: risk - cfg.COMMANDER_DEATH_RISK });
  return risk >= cfg.COMMANDER_DEATH_RISK ? 'battle' : null;
}

/** 合戦1回の荒廃の増分（§11-83）。守備側が勝った合戦だけ軽くする。 */
export function battleDevastation(cfg: ConfigValues, battleOutcome: string): number {
  if (battleOutcome !== 'defender_victory') return cfg.BATTLE_DEVASTATION;
  return floorDiv(safeInt(cfg.BATTLE_DEVASTATION * (100 - cfg.REPULSED_DEVASTATION_RELIEF_PERCENT)), 100);
}

function resolveMarching(ctx: Context, cid: string, defendedRegion?: Map<string, string>): void {
  const { state, config: cfg } = ctx;
  const persons = state.persons;
  const c = state.campaigns[cid];
  if(c.collective_order&&!ctx.collectiveMilitary?.continue(ctx,cid)){retreat(ctx,cid,'retreated',c.last_incident_id,'collective_scope_ended');return;}
  const attacker = c.attacker;
  const rid = req(c, 'target');
  const target = req(state.regions, rid);

  const occCid = target.occupying_campaign_id;
  const siegeEntry = occCid === null
    ? activeCampaigns(state).find(([, other]) => other.phase === 'besieging' && other.target === rid)
    : undefined;
  const siegeCid = siegeEntry ? siegeEntry[0] : null;
  const campDefCid = occCid ?? siegeCid;

  let holder = target.occupier !== null
    ? target.occupier
    : (siegeCid !== null ? state.campaigns[siegeCid].attacker : target.controller);
  if (holder === attacker || (holder !== null && isFriendly(state, attacker, holder))) {
    retreat(ctx, cid, 'retreated', c.last_incident_id, 'aborted_ally_occupied');
    return;
  }

  const record = ctx.emit('battle', { campaignId: cid, regionId: rid, causalLinks: [c.last_incident_id] });
  const battleId = record.incident_id;
  c.last_incident_id = battleId;
  const diffs = record.state_diffs;

  // 1. 守備側の特定（占領軍または攻囲軍がいる場合は城の守備隊ではなくその軍と交戦する）
  let defCommander: string | null = null;
  // 守備側の退路の辺（§11-21）。占領軍・攻囲軍だけが入ってきた辺を退路に持つ。本領の守備側は使わない
  let defRouteOrigin: string | null = null;
  let defFaction: string | null;
  let defTroops: number;
  let defHasSupply: boolean;
  let levyAvailable = 0;
  let deployed = 0;
  let relief: [string, number][] = [];
  if (campDefCid !== null) {
    const defCamp = req(state.campaigns, campDefCid);
    defFaction = defCamp.attacker;
    defTroops = defCamp.troops_active;
    defCommander = defCamp.commander;
    defHasSupply = defCamp.supply_carried > 0;
    defRouteOrigin = defCamp.origin;
  } else {
    defFaction = target.controller;
    if (defFaction !== null && target.supply_stock > 0 && target.mobilizable_troops > 0) {
      levyAvailable = expectedLevy(cfg, target);
      deployed = floorDiv(levyAvailable * cfg.DEFENDER_IMMEDIATE_LEVY_PERCENT, 100);
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', safeInt(target.mobilizable_troops - deployed));
      ctx.set(diffs, 'regions', rid, 'garrison', safeInt(target.garrison + deployed));
    }
    // 守る側の援軍（§11-99）。守備に加え、合戦の直後に生き残りを元の地域へ戻す
    if (cfg.DEFENSE_RELIEF_ENABLED === 1 && defFaction !== null) {
      relief = defenseRelief(state, cfg, defFaction, rid, ctx.month_index);
      for (const [from, n] of relief) {
        ctx.set(diffs, 'regions', from, 'mobilizable_troops', safeInt(req(state.regions, from).mobilizable_troops - n));
        ctx.set(diffs, 'regions', rid, 'garrison', safeInt(target.garrison + n));
      }
    }
    defTroops = target.garrison;
    defHasSupply = target.supply_stock > 0;
    if (defTroops > 0 && defFaction !== null) {
      if (target.supply_stock > 0) {
        const used = Math.min(target.supply_stock,
          Math.max(1, floorDiv(defTroops * cfg.SUPPLY_PER_100_TROOPS, 100)));
        ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(target.supply_stock - used));
      }
      defCommander = expectedDefender(state, cfg, defFaction, defTroops, rid, defendedRegion,ctx.month_index);
      if (defCommander !== null && defendedRegion && !defendedRegion.has(defCommander)) {
        defendedRegion.set(defCommander, rid);
      }
    }
  }

  record.roles = {
    attacker, defender: defFaction,
    attacker_commander: c.commander, defender_commander: defCommander,
  };
  if (defFaction !== null) recordReason(ctx, 'attack', attacker, defFaction);
  if (defFaction !== null) recordWarAttack(ctx, attacker, defFaction);
  // 交戦の関係化（§11-60、Issue #178 の 1a）: 関係が未設定の組にだけ hostile を立てる。
  // 既存の war・alliance・subordinate・truce は一切変えない（上書きすると前線抑制や従属が壊れる）。
  // 敵対は反復から生まれる（Issue #183）: 窓の内に MIN_BATTLES 回交戦した組に限る。
  // 1回だけの移行期の交戦（松平×織田 1560-11）で立てると、翌月に成立する同盟が潰れる
  if (cfg.BATTLE_HOSTILE_DERIVATION > 0 && defFaction !== null && defFaction !== attacker
    && relationKind(state, attacker, defFaction) === null) {
    const since = ctx.month_index - cfg.BATTLE_HOSTILE_WINDOW_MONTHS;
    let battles = 0;
    for (const e of ctx.battlesSince(since)) {
      if ((e.attacker === attacker && e.defender === defFaction)
        || (e.attacker === defFaction && e.defender === attacker)) battles++;
    }
    if (battles >= cfg.BATTLE_HOSTILE_MIN_BATTLES) {
      setPairRelation(ctx, diffs, attacker, defFaction, 'hostile');
    }
  }
  // 友好度の蓄積（§11-70、Issue #201 第1段）: 交戦で下がり、守備側と交戦したことのある
  // 第三者とは「共通の敵」を持つとして上がる。判断への効果はまだ持たない。
  if (cfg.AFFINITY_ENABLED === 1 && defFaction !== null && defFaction !== attacker) {
    repertoire.addAffinity(ctx, diffs, attacker, defFaction, -cfg.AFFINITY_BATTLE_LOSS);
    const since = ctx.month_index - cfg.AFFINITY_COMMON_ENEMY_WINDOW_MONTHS;
    const partners = new Set<string>();
    for (const { attacker: ea, defender: ed } of ctx.battlesSince(since)) {
      if (ea === defFaction && ed !== attacker && ed !== defFaction) partners.add(ed);
      if (ed === defFaction && ea !== attacker && ea !== defFaction) partners.add(ea);
    }
    for (const b of partners) repertoire.addAffinity(ctx, diffs, attacker, b, cfg.AFFINITY_COMMON_ENEMY_GAIN);
  }
  record.pre_state_ref = {
    attacker_troops: c.troops_active, defender_troops: defTroops,
    controller: target.controller, occupier: target.occupier,
    ...(relief.length ? { defense_relief: relief } : {}),
  };

  // 2. 攻撃側の行軍・戦闘の補給
  // 辺を越える倍率は初月だけ。連戦の2月目以降と占領中の維持は、越え終えた後の費用
  const crossPercent = c.launch_month === ctx.month_index
    ? crossingSupplyPercent(cfg, state.regions, c.origin, rid) : 100;
  const need = marchSupplyNeed(cfg, c.troops_active, crossPercent);
  const atkHasSupply = c.supply_carried >= need;
  ctx.set(diffs, 'campaigns', cid, 'supply_carried', atkHasSupply ? safeInt(c.supply_carried - need) : 0);

  // 3-5. 戦闘・損耗・指揮官の生死
  let atkLosses = 0;
  let defLosses = 0;
  let battleOutcome = 'attacker_victory';
  let defenderRemaining = 0;
  if (defTroops > 0) {
    const atkInitial = c.troops_active;
    const a = req(req(persons, c.commander), 'stats');
    const d = defCommander ? req(req(persons, defCommander), 'stats') : cfg.DEFAULT_GARRISON_COMMANDER;
    if (cfg.INVASION_MEMORY_MONTHS > 0 && !c.defense_observed) {
      c.defense_observed = true;
      if (defFaction !== null) {
        const others = (state.defense_observations ?? []).filter((o) =>
          o.attacker !== attacker || o.target !== rid || o.defender !== defFaction);
        state.defense_observations = [...others, {
          attacker, target: rid, defender: defFaction, month_index: ctx.month_index,
          commander: defCommander, modifier: commanderModifier(d), deployed, levyAvailable,
        }];
      }
    }
    if (defFaction !== null) addWarGrievance(ctx, defFaction, attacker);
    const { atkPower, defEff } = battlePowers(cfg, {
      atkTroops: atkInitial, atkStats: a, atkHasSupply,
      defTroops, defStats: d, defHasSupply,
      defense: battlefieldDefense(cfg, state.regions, c.origin, rid),
      atkLimitLeadership: lordCommandCap(state, cfg, attacker),
      defLimitLeadership: lordCommandCap(state, cfg, defFaction),
    });
    let swing = 0;
    if (ctx.amplitude) {
      const [roll, trace] = ctx.rng.roll('battle', cid);
      record.rng_traces.push(trace);
      swing = floorDiv((roll - 500) * ctx.amplitude, 2500);
    }
    const atkEff = Math.max(1, floorDiv(atkPower * (100 + swing), 100));

    const outcomeAtPower = (attack: number) => {
      if (attack > floorDiv(safeInt(defEff * cfg.BATTLE_DECISIVE_RATIO_PERCENT), 100)) return 'attacker_victory';
      if (defEff > floorDiv(safeInt(attack * cfg.BATTLE_DECISIVE_RATIO_PERCENT), 100)) return 'defender_victory';
      return 'stalemate';
    };
    battleOutcome = outcomeAtPower(atkEff);
    ctx.invasionProbe?.({
      kind: 'battle_power', record, atkPower, defEff, atkEff,
      unvariedOutcome: outcomeAtPower(atkPower), deployed, levyAvailable,
    }, state);

    const losses = (troops: number, own: number, enemy: number) => {
      let permille = floorDiv(cfg.BASE_LOSS_PERMILLE * enemy, own);
      permille = Math.min(cfg.MAX_LOSS_PERMILLE, Math.max(cfg.MIN_LOSS_PERMILLE, permille));
      return Math.min(troops, Math.max(1, floorDiv(troops * permille, 1000)));
    };

    atkLosses = losses(atkInitial, atkEff, defEff);
    defLosses = losses(defTroops, defEff, atkEff);
    if (ctx.resourceProbe) ctx.resourceProbe({
      kind: 'battle_resources', rid, campaign: cid, deployed, attackerLosses: atkLosses, defenderLosses: defLosses,
      atkPower, atkEff, defEff,
      attackerRisk: commanderDeathRisk(state, cfg, rid, attacker, a, d, atkInitial, atkLosses, c.origin, false, ctx.month_index),
      attackerRiskUncorrected: commanderDeathRisk(state, { ...cfg, ORDERLY_RETREAT_PERCENT: 100 } as ConfigValues,
        rid, attacker, a, d, atkInitial, atkLosses, c.origin, false, ctx.month_index),
      attackerInitial: atkInitial, attackerLeadership: req(a, 'leadership'),
      marchCost: need, carried: c.supply_carried, reverseEdge: target.neighbors.includes(c.origin),
      safeOrigin: state.regions[c.origin].controller === attacker && state.regions[c.origin].occupier === null,
    }, state);

    ctx.set(diffs, 'campaigns', cid, 'troops_active', safeInt(atkInitial - atkLosses));
    losePopulation(ctx, diffs, c, atkLosses);
    if (campDefCid !== null) {
      ctx.set(diffs, 'campaigns', campDefCid, 'troops_active', safeInt(defTroops - defLosses));
      losePopulation(ctx, diffs, req(state.campaigns, campDefCid), defLosses);
    } else {
      const reliefLost = relief.length ? reliefLosses(relief, defTroops, defLosses) : [];
      let garrison = safeInt(defTroops - defLosses);
      let localLosses = defLosses;
      relief.forEach(([from, n], i) => {
        const r = req(state.regions, from);
        ctx.set(diffs, 'regions', from, 'mobilizable_troops', safeInt(r.mobilizable_troops + n - reliefLost[i]));
        ctx.set(diffs, 'regions', from, 'population', Math.max(0, safeInt(r.population - reliefLost[i])));
        garrison = safeInt(garrison - (n - reliefLost[i]));
        localLosses = safeInt(localLosses - reliefLost[i]);
      });
      ctx.set(diffs, 'regions', rid, 'garrison', garrison);
      ctx.set(diffs, 'regions', rid, 'population', Math.max(0, safeInt(target.population - localLosses)));
    }
    // 敗死の後始末で兵が戻る前の値を、占領判定に使う
    defenderRemaining = safeInt(defTroops - defLosses);
    ctx.set(diffs, 'regions', rid, 'devastation',
      Math.min(100, safeInt(target.devastation + battleDevastation(cfg, battleOutcome))));

    const gain = cfg.DEFEAT_EXHAUSTION_GAIN;
    const gains: [string | null, number][] = battleOutcome === 'attacker_victory' ? [[defFaction, gain]]
      : battleOutcome === 'defender_victory' ? [[attacker, gain]]
        : [[attacker, floorDiv(gain, 2)], [defFaction, floorDiv(gain, 2)]];
    for (const [fid, amount] of gains) {
      if (fid !== null) {
        ctx.set(diffs, 'factions', fid, 'exhaustion',
          Math.min(100, safeInt(req(state.factions, fid).exhaustion + amount)));
      }
    }

    const fallen: [string, string][] = [];
    const sides: [string | null, string | null, Record<string, number>, Record<string, number>, number, number, boolean, string | null, boolean][] = [
      [c.commander, attacker, a, d, atkInitial, atkLosses, battleOutcome === 'defender_victory', c.origin, false],
      [defCommander, defFaction, d, a, defTroops, defLosses, battleOutcome === 'attacker_victory', defRouteOrigin, true],
    ];
    for (const [pid, ownFaction, ownStats, enemyStats, initial, lost, isLoser, routeOrigin, isDefender] of sides) {
      const reason = evaluateCommanderCasualty(
        ctx, cid, rid, pid, ownFaction, ownStats, enemyStats, initial, lost, isLoser, record.rng_traces, routeOrigin, isDefender,
      );
      if (reason !== null) fallen.push([pid!, reason]);
    }
    const decided = battleOutcome !== 'stalemate';
    const loyaltySides: [string, string[], boolean, string | null][] = !decided ? [] : [
      [attacker, membersOf(state, attacker), battleOutcome === 'attacker_victory', c.commander],
      ...(defFaction === null ? [] : [
        [defFaction, membersOf(state, defFaction), battleOutcome === 'defender_victory', defCommander] as [string, string[], boolean, string | null],
      ]),
    ];
    for (const [pid, reason] of fallen) {
      if (defFaction !== null) {
        if (pid === c.commander) addWarGrievance(ctx, attacker, defFaction);
        else addWarGrievance(ctx, defFaction, attacker);
      }
      killPerson(ctx, pid, battleId, reason);
    }
    if (fallen.length) resolveDeathsAndSuccession(ctx);
    // 継承の後なので、この戦で当主になった人物は増減を受けない
    for (const [fid, members, won, cmdr] of loyaltySides) applyBattleLoyalty(ctx, diffs, fid, members, won, battleId, cmdr);
  }

  // 6. 戦略目的の判定（戦闘中の断絶による持ち主変化を反映するため holder を取り直す）
  holder = target.occupier !== null
    ? target.occupier
    : (siegeCid !== null ? state.campaigns[siegeCid].attacker : target.controller);
  const maxResidual = scaleForRegion(cfg, target, cfg.MAX_RESIDUAL_GARRISON_FOR_OCCUPATION);
  const minOccGarrison = scaleForRegion(cfg, target, cfg.MIN_OCCUPATION_GARRISON);
  const minOccSupply = scaleForRegion(cfg, target, cfg.MIN_OCCUPATION_SUPPLY);
  const liberation = target.controller === attacker;
  let objective: string;
  if (c.phase === 'aborted') objective = 'aborted_commander_died';
  else if (battleOutcome === 'stalemate') objective = 'stalemate_withdrawal';
  else if (battleOutcome === 'defender_victory') objective = 'repulsed';
  else if (siegeCid !== null) objective = liberation ? 'liberated' : 'failed_garrison_held';
  else if (defenderRemaining > maxResidual) objective = 'failed_garrison_held';
  else if (c.troops_active < minOccGarrison || c.supply_carried < minOccSupply) {
    objective = 'failed_insufficient_force_or_supply';
  } else if (liberation) objective = 'liberated';
  else if (holder !== null && isFriendly(state, attacker, holder)) objective = 'aborted_ally_occupied';
  else objective = 'occupied';
  const succeeded = objective === 'occupied' || objective === 'liberated';
  if (c.collective_order && succeeded) objective = 'limited_mission_complete';
  const droveOffBesieger = siegeCid !== null && battleOutcome === 'attacker_victory';
  // 攻囲に入れる形（§11-90）。優勢の確認は防衛招集を戻した後に行うので、失敗の記録はそこまで待つ
  const siegeCandidate = !c.collective_order && cfg.SIEGE_MONTHS > 0 && objective === 'failed_garrison_held' && campDefCid === null
    && !liberation && c.phase === 'marching' && c.troops_active >= minOccGarrison
    && c.supply_carried >= minOccSupply && !besiegedRegions(state).has(rid);
  // 目的失敗の疲弊（Issue #178 候補A'）: 野戦勝利でも占領に失敗した攻めは、攻める側にも疲弊が付く。
  // 敗北（repulsed）・引き分けは既に敗者側の疲弊が付いているので対象外。量は設定値（既定0=無効）で、
  // 有効時は DEFEAT_EXHAUSTION_GAIN と同量を想定する。作戦終了の疲弊（closeCampaign）とは別に積む
  if (cfg.FAILED_OBJECTIVE_EXHAUSTION > 0 && !siegeCandidate && !droveOffBesieger
    && (objective === 'failed_garrison_held' || objective === 'failed_insufficient_force_or_supply')) {
    ctx.set(diffs, 'factions', attacker, 'exhaustion',
      Math.min(100, safeInt(req(state.factions, attacker).exhaustion + cfg.FAILED_OBJECTIVE_EXHAUSTION)));
  }
  // 占領の3条件は、攻撃側が勝ち作戦が続いている場合だけ判定される
  if (ctx.marginProbe && c.phase !== 'aborted' && battleOutcome === 'attacker_victory' && siegeCid === null) {
    const at = { kind: 'occupation' as const, month: ctx.month_index, faction: attacker, target: rid, campaign: cid };
    ctx.marginProbe({ ...at, item: 'residual_garrison', value: maxResidual - defenderRemaining });
    ctx.marginProbe({ ...at, item: 'occupation_troops', value: c.troops_active - minOccGarrison });
    ctx.marginProbe({ ...at, item: 'occupation_supply', value: c.supply_carried - minOccSupply });
  }
  c.objective_outcome = objective;
  record.outcome = {
    battle_outcome: battleOutcome, objective_outcome: objective,
    attacker_losses: atkLosses, defender_losses: defLosses,
  };
  if (battleOutcome === 'attacker_victory' && defFaction !== null) recordSeatWin(ctx, attacker, defFaction, rid);
  if (cfg.STALEMATE_CONTAIN_MIN_REPULSES > 0 && objective === 'repulsed' && defFaction !== null && !liberation && holder === defFaction) {
    const k = `${attacker}->${rid}:${defFaction}`;
    const counts = (state.repulse_counts ??= {});
    counts[k] = safeInt((counts[k] ?? 0) + 1);
  }

  // 手段の失敗（§11-76）。占領解除より前に書き、相手が替われば続く set() が消す。
  // 奪回の失敗と、戦闘中に持ち主が替わった相手は記録しない
  const defenseFailed = ['repulsed', 'stalemate_withdrawal', 'failed_garrison_held'].includes(objective)
    || (objective === 'aborted_commander_died' && battleOutcome === 'defender_victory');
  if ((defenseFailed || objective === 'failed_insufficient_force_or_supply') && !siegeCandidate && !droveOffBesieger
    && !liberation && holder === defFaction) {
    recordMeansFailure(ctx, {
      faction: attacker, means: 'invasion', target_kind: 'region', target: rid, against: defFaction,
      cause: defenseFailed ? 'defense' : 'other',
    });
  }

  // 先客の占領軍: 追い落とされたか、守りきれない兵数なら撤退
  if (occCid !== null && state.campaigns[occCid].phase === 'occupying') {
    if (succeeded || state.campaigns[occCid].troops_active < minOccGarrison) {
      clearOccupation(ctx, diffs, rid);
      retreat(ctx, occCid, 'retreated', battleId);
    }
  }
  // 先客の攻囲軍: 野戦で敗れるか、攻囲維持の下限を割ったら囲みを解いて撤退
  if (siegeCid !== null && state.campaigns[siegeCid].phase === 'besieging') {
    if (battleOutcome === 'attacker_victory' || state.campaigns[siegeCid].troops_active < minOccGarrison) {
      const sc = state.campaigns[siegeCid];
      const lifted = ctx.emit('siege_lifted', {
        campaignId: siegeCid, regionId: rid, causalLinks: [battleId],
        roles: { attacker: sc.attacker, attacker_commander: sc.commander, defender: target.controller },
        preStateRef: { attacker_troops: sc.troops_active, garrison: target.garrison },
        outcome: { reason: 'driven_off', months: sc.siege_months ?? 0 },
      });
      sc.last_incident_id = lifted.incident_id;
      sc.objective_outcome = 'siege_lifted';
      siegeFailed(ctx, lifted.state_diffs, sc, target.controller);
      retreat(ctx, siegeCid, 'retreated', lifted.incident_id);
    }
  }

  if (objective === 'occupied') {
    ctx.set(diffs, 'regions', rid, 'occupier', attacker);
    ctx.set(diffs, 'regions', rid, 'occupying_campaign_id', cid);
    ctx.set(diffs, 'regions', rid, 'occupation_months', 1);
    ctx.set(diffs, 'campaigns', cid, 'phase', 'occupying');
    reconcileInfiltrations(ctx, battleId);
  } else if (objective === 'liberated') {
    ctx.set(diffs, 'regions', rid, 'garrison', safeInt(target.garrison + c.troops_active));
    ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(target.supply_stock + c.supply_carried));
    closeCampaign(ctx, diffs, cid, 'completed');
  } else if (c.phase === 'marching' && !siegeCandidate) {
    retreat(ctx, cid, 'retreated', battleId);
  }

  // 防衛臨時招集の生存分を出撃可能兵へ戻す（§11-34）。占領判定の後。月の上限には数えない
  if (occCid === null && deployed > 0 && defTroops > 0 && objective !== 'occupied'
    && cfg.DEFENDER_LEVY_RETURN_PERCENT > 0 && target.controller === defFaction && target.occupier === null) {
    const levyLoss = floorDiv(defLosses * deployed, defTroops);
    const returned = Math.min(floorDiv(safeInt(deployed - levyLoss) * cfg.DEFENDER_LEVY_RETURN_PERCENT, 100),
      Math.max(0, target.garrison));
    ctx.resourceProbe?.({ kind: 'levy_return', rid, deployed, levyLoss, returned }, state);
    if (returned > 0) {
      ctx.set(diffs, 'regions', rid, 'garrison', safeInt(target.garrison - returned));
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', safeInt(target.mobilizable_troops + returned));
    }
  }

  if (siegeCandidate && siegeSuperior(ctx, c)) {
    c.objective_outcome = 'besieged';
    record.outcome.objective_outcome = 'besieged';
    ctx.set(diffs, 'campaigns', cid, 'siege_months', 0);
    ctx.set(diffs, 'campaigns', cid, 'phase', 'besieging');
    return;
  }
  if (siegeCandidate) {
    siegeFailed(ctx, diffs, c, holder);
    retreat(ctx, cid, 'retreated', battleId);
  }
  // #366 新領で防戦に敗れたが占領を防いだ。支配が続く間は最初の準備月を保つ。
  if (cfg.PREPARED_RELIEF_ENABLED === 1 && cfg.DEFENSE_RELIEF_ENABLED === 1
    && objective === 'failed_garrison_held' && campDefCid === null && defFaction !== null
    && target.controller === defFaction && target.relief_preparation?.phase === 'acquired'
    && ctx.month_index > target.relief_preparation.since_month) {
    ctx.set(diffs, 'regions', rid, 'relief_preparation', { phase: 'prepared', since_month: ctx.month_index });
  }
}

// ---------------------------------------------------------------- 月末の動員

/**
 * 守備の下限を超える守備隊を出撃可能兵に移す。
 * 下限は人口上限の半分と、隣接する交戦・敵対勢力が投入できる兵の大きい方。
 * read: regions, relations（隣接地域は移す前の値） / write: regions.{garrison,mobilizable_troops}
 */
export function mobilizeReserves(ctx: Context): void {
  const { state, config: cfg } = ctx;
  const { regions } = state;
  const moves: [Region, number][] = [];
  const besieged = besiegedRegions(state);
  for (const rid of sortedKeys(regions)) {
    const r = regions[rid];
    const fid = r.controller;
    if (fid === null || r.occupier !== null || besieged.has(rid)) continue;
    const { populationFloor, threatFloor, floor } = reserveFloor(state, cfg, rid);
    const amount = Math.min(scaleForRegion(cfg, r, cfg.MAX_MONTHLY_GARRISON_REINFORCE), Math.max(0, safeInt(r.garrison - floor)));
    ctx.resourceProbe?.({ kind: 'reserve_release', rid, populationFloor, threatFloor, floor, amount }, state);
    if (amount > 0) moves.push([r, amount]);
  }
  for (const [r, amount] of moves) {
    r.garrison = safeInt(r.garrison - amount);
    r.mobilizable_troops = safeInt(r.mobilizable_troops + amount);
  }
}
