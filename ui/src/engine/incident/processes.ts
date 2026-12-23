import { clearNominal, afterConquest, houseAuthorityDetail, nominal } from './authority.ts';
import { tenureConsentPercent, tenureMonths } from './aging.ts';
/** 月次の閉ループを構成する過程（§11-1）。各関数の doc コメントが read/write の契約。 */
import { abortCampaign, clearOccupation, closeCampaign, disperse, returnCampaignForces } from './forces.ts';
import * as lineage from './lineage.ts';
import { applyBattleLoyalty, membersOf } from './loyalty.ts';
import {
  compareStr, compareTuple, deepEqual, floorDiv, IncidentValueError, pyJson, req, safeInt, sortedKeys,
} from './pycompat.ts';
import {
  battlefieldDefense, crossingSupplyPercent, edgeClosed, isClosedVacancy, routeClosed, snowClosed, occupationMonthlySupply, routeOf, routeTroops,
  marchSupplyNeed,
} from './terrain.ts';
import { isRelated, type MeansOffer, offerValue, rankOffers, recordMeansFailure } from './meansChoice.ts';
import { attritionCost, refAppraisedKokudaka, targetCostTerm, targetValueTerm } from './targetValue.ts';
import * as repertoire from './repertoire.ts';
import {
  advanceGoal, idleKind, rankGoalCandidates, releaseReason,
  type GoalCandidate, type MeansKind, type MeansComparison, type MeansRecord, type StrategyProbeEvent,
} from './strategicGoal.ts';
import { launchSupply, resolveSchedule, sizeInvasion, type ScheduledInvasion } from './schedule.ts';
import {
  abdicationHead, activeCampaigns, factionTotalTroops, freeCommanders, FRIENDLY_KINDS, isActiveInfiltrationAgent, isCollapsed, isFriendly,
  effectiveAuthority, heldByStubFront, invasionDecisionMaker,
  InvariantViolationError, isNominalHouse, isStub, VALID_RELATION_KINDS,
} from './state.ts';
import type {
  AllianceProposalIntent, AnyIntent, ConfigValues, DecisionEntry, DefenseObservation, DefectionIntent, Incident, InfiltrationIntent,
  Intervention, IntrigueIntent, InvasionIntent, RebellionIntent, Region, Relation, RetainerPressurePair, RngTrace, ScheduledIntent, State,
  StateDiff, StrategicGoal, VassalIndependenceIntent,
} from './types.ts';

export interface Rng {
  counters: Record<string, number>;
  roll(purpose: string, scopeId: string): [number, RngTrace];
}

interface EmitArgs {
  campaignId?: string | null;
  regionId?: string | null;
  roles?: Incident['roles'];
  causalLinks?: (string | null | undefined)[];
  preStateRef?: Record<string, unknown>;
  outcome?: Record<string, unknown>;
}

type ProbeEvent =
  | { kind: 'launch'; record: Incident }
  | { kind: 'battle_power'; record: Incident; atkPower: number; defEff: number;
      atkEff: number; unvariedOutcome: string; deployed: number; levyAvailable: number }
  | { kind: 'death'; record: Incident };

export interface InvasionCandidate {
  month: number;
  attacker: string;
  defender: string | null;
  target: string;
  origin: string;
  troops: number;
  supply: number;
  exhaustion: number;
  score: number;
}

export type ResourceProbeEvent =
  | { kind: 'recruitment'; rid: string; field: number; headroom: number; supplyLimit: number;
      monthlyLimit: number; overCapacity: boolean }
  | { kind: 'recruited'; rid: string; amount: number }
  | { kind: 'disbanded'; rid: string; mobile: number; garrison: number; garrisonSurplus: number; garrisonBelowFloor: number }
  | { kind: 'levy_return'; rid: string; deployed: number; levyLoss: number; returned: number }
  | { kind: 'garrison_transfer'; rid: string; amount: number }
  | { kind: 'reserve_release'; rid: string; populationFloor: number; threatFloor: number; floor: number; amount: number }
  | { kind: 'launch_resources'; rid: string; target: string; schedule: string | undefined;
      troops: number; supply: number; minTroops: number; minSupply: number }
  | { kind: 'battle_resources'; rid: string; campaign: string; deployed: number; attackerLosses: number;
      defenderLosses: number; atkPower: number; atkEff: number; defEff: number; attackerRisk: number;
      /** 秩序ある退却の補正を掛ける前の危険度（§11-35）と、補正の入力 */
      attackerRiskUncorrected: number; attackerInitial: number; attackerLeadership: number;
      marchCost: number; carried: number; reverseEdge: boolean; safeOrigin: boolean };

export type EconomyProbeEvent =
  | { kind: 'recovery'; month: number; rid: string; before: number; after: number }
  | { kind: 'production'; month: number; rid: string; controller: string | null; amount: number;
    regionShare: number; treasuryShare: number }
  | { kind: 'upkeep'; month: number; cid: string; faction: string; origin: string; target: string; need: number;
    foraged: number; lost: number; fromOrigin: number; fromTreasury: number; exhausted: boolean };

export interface CapacityProbeEvent {
  month: number;
  faction: string;
  total: number;
  maintainable: number;
  regions: { rid: string; popCeiling: number; upkeep: number }[];
}

export interface InvasionEvaluation extends InvasionCandidate {
  estimate: ReturnType<typeof estimateInvasion>;
  net?: number;
  terms: Record<'strength' | 'leader' | 'consent' | 'request' | 'justification' | 'rear' | 'pretext' | 'value' | 'cost' | 'noise' | 'burden' | 'adjustment' | 'nominal', number> & { continuity?: number };
  threshold: number;
  reason: 'below_threshold' | 'lower_priority' | 'selected' | 'no_relation_no_motive' | 'not_goal' | 'outbid' | 'not_worth';
  mainMotive: string;
  resource_unknown?: true;
}

/**
 * 判定の閾値までの符号付き距離の通知（Issue #133、§11-73）。margin >= 0 が「成立」。
 * 既存のプローブと年代記から取れない判定だけを通知し、状態・年代記・乱数・判断ログには触れない。
 */
export interface MarginProbeEvent {
  kind: 'launch_gate' | 'commander_death' | 'occupation';
  /** どの門・条件か。 */
  item: string;
  month: number;
  faction: string | null;
  /** 値を持たない場合（全滅）は null で、reason に理由を置く。 */
  value: number | null;
  reason?: string;
  person?: string;
  origin?: string;
  target?: string;
  campaign?: string;
}

/** 同盟・調略・浸透の判断の計測（Issue #227）。状態・年代記・乱数には触れない。 */
export interface DecisionProbeEvent {
  kind: 'alliance' | 'intrigue' | 'infiltration';
  month: number;
  actor: string;
  /** 評価した候補の数。門（gate）で止まった場合は0。 */
  candidates: number;
  targetKind?: 'faction' | 'person' | 'region';
  target?: string;
  /** 最良候補の点。候補が無い場合は持たない。 */
  score?: number;
  /** 次点の点。候補が2件以上ある場合だけ持つ。 */
  secondScore?: number;
  threshold: number;
  selected: boolean;
  /** 候補の評価以前に止まった理由。 */
  gate?: string;
  /** 閾値を通った候補を、手段の比較（§11-76）で出さなかった理由。 */
  compared?: 'outbid' | 'not_worth';
}

export type Section = 'factions' | 'persons' | 'regions' | 'campaigns' | 'births' | 'infiltrations';

/** 過程が共有する実行文脈。状態の書込みは set() を通して差分を記録する。 */
export class Context {
  state: State;
  config: ConfigValues;
  rng: Rng;
  amplitude: number;
  chronicle: Incident[];
  next_incident_seq: number;
  appraisedRef: number | null;
  month_index = null as unknown as number;
  invasionProbe?: (event: ProbeEvent, state: State) => void;
  invasionScore?: (candidate: InvasionCandidate) => number;
  /** 計測用の任意フック。状態・年代記・乱数には触れない（Issue #98）。 */
  resourceProbe?: (event: ResourceProbeEvent, state: State) => void;
  economyProbe?: (event: EconomyProbeEvent) => void;
  capacityProbe?: (event: CapacityProbeEvent) => void;
  stubFrontRejectionProbe?: (month: number, attacker: string, origin: string, target: string) => void;
  invasionDecisionProbe?: (candidate: InvasionEvaluation) => void;
  /**
   * 豪雪閉鎖の発火を判定時点で数える計測用フック（Issue #223）。candidate: 層A通過後に豪雪だけで外れた侵攻候補、
   * scheduled / launch: 予定・起動の却下、supply_cut: 出発地は健在なのに豪雪だけで補給線が切れた占領中の作戦。
   */
  snowClosureProbe?: (kind: 'candidate' | 'scheduled' | 'launch' | 'supply_cut', month: number, faction: string, origin: string, target: string) => void;
  decisionProbe?: (event: DecisionProbeEvent) => void;
  marginProbe?: (event: MarginProbeEvent) => void;
  /** 勢力・月ごとの戦略判断の計測（Issue #238）。状態・年代記・乱数・判断ログには触れない。 */
  strategyProbe?: (event: StrategyProbeEvent) => void;
  campaignEnded?: (id: string, month: number) => void;
  pending_deaths: [string, string, Incident][] = [];

  constructor(state: State, config: ConfigValues, rng: Rng, amplitude: number, chronicle: Incident[],
    nextIncidentSeq = 1, appraisedRef?: number | null) {
    this.state = state;
    this.config = config;
    this.rng = rng;
    this.amplitude = amplitude;
    this.chronicle = chronicle;
    this.next_incident_seq = nextIncidentSeq;
    this.appraisedRef = appraisedRef !== undefined ? appraisedRef : refAppraisedKokudaka(state.regions);
  }

  emit(kind: string, args: EmitArgs = {}): Incident {
    const record: Incident = {
      incident_id: `inc-${this.month_index}-${String(this.next_incident_seq).padStart(4, '0')}`,
      kind,
      month_index: this.month_index,
      campaign_id: args.campaignId ?? null,
      region_id: args.regionId ?? null,
      roles: args.roles ?? {},
      causal_links: (args.causalLinks ?? []).filter((link): link is string => !!link),
      pre_state_ref: args.preStateRef ?? {},
      outcome: args.outcome ?? {},
      state_diffs: [],
      rng_traces: [],
    };
    this.next_incident_seq += 1;
    this.chronicle.push(record);
    return record;
  }

  /** diffs が null の場合は記録しない。 */
  set(diffs: StateDiff[] | null, section: Section, key: string, field: string, value: unknown): void {
    const entities = req(this.state, section) as Record<string, object>;
    const target = req(entities, key) as Record<string, unknown>;
    const before = Object.hasOwn(target, field) ? target[field] : null;
    if (deepEqual(before, value)) return;
    target[field] = value;
    if (section === 'regions' && field === 'controller'
      && Array.isArray(target.resource_bases) && target.resource_bases.length > 0) {
      this.set(diffs, 'regions', key, 'resource_bases', []);
    }
    if (section === 'regions' && field === 'controller' && !Object.hasOwn(target, 'resource_bases')
      && Object.values(this.state.regions).some((r) => Object.hasOwn(r, 'resource_holder'))) {
      this.set(diffs, 'regions', key, 'resource_holder', value === null ? null : { kind: 'head' });
    }
    const relinquished = section === 'persons' && (field === 'faction' || (field === 'alive' && !value))
      ? key : section === 'factions' && field === 'head' ? value : null;
    if (relinquished) {
      for (const [id, r] of Object.entries(this.state.regions)) {
        if (r.resource_holder?.kind === 'person' && r.resource_holder.person === relinquished) {
          this.set(diffs, 'regions', id, 'resource_holder', { kind: 'head' });
        }
        if (r.resource_bases?.includes(relinquished as string)) {
          this.set(diffs, 'regions', id, 'resource_bases', r.resource_bases.filter((p) => p !== relinquished));
        }
      }
    }
    if (section === 'regions' && (field === 'controller' || field === 'occupier')
      && this.state.defense_observations) {
      this.state.defense_observations = this.state.defense_observations.filter((o) => o.target !== key);
    }
    if (section === 'regions' && (field === 'controller' || field === 'occupier')
      && this.state.means_failures) {
      this.state.means_failures = this.state.means_failures.filter((f) => f.target_kind !== 'region' || f.target !== key);
    }
    if (diffs !== null) diffs.push({ path: `${section}.${key}.${field}`, before, after: value });
    if (section === 'persons' && (field === 'faction' || (field === 'alive' && value === false))) {
      this.set(diffs, 'persons', key, 'retainer_pressure_profile', null);
      clearRetainerSupport(this, diffs, (pair) => pair.head === key || pair.successor === key);
    }
    if (section === 'factions' && field === 'head') {
      this.set(diffs, 'factions', key, 'retainer_pressure_progress', null);
      clearRetainerSupport(this, diffs, (pair, faction) => faction === key && pair.head !== value);
    }
  }
}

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

// ---------------------------------------------------------------- Stage 1

/**
 * 地域 n から勢力 fid へ投入されうる兵（§11-35）。n の支配者が存在し、n が占領されておらず、
 * fid と war か hostile の関係にあるときだけ、出撃可能兵に COMMIT_RATIO_PERCENT を掛けた値。そうでなければ 0。
 * 脅威床（reserveFloor）と背後の脅威（rearTerm）が共有する。
 * read: regions, relations
 */
function enemyLaunch(state: State, cfg: ConfigValues, fid: string, n: string, targetId: string, monthIdx?: number): number {
  const other = req(state.regions, n);
  if (other.controller === null || other.occupier !== null) return 0;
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
 * 起動時の引き落としも同じ順・同じ上限で行う。
 * read: regions
 */
export function concentrationShares(
  state: State, cfg: ConfigValues, fid: string, originId: string, monthIdx?: number,
): [string, number][] {
  const origin = req(state.regions, originId);
  const share = (r: Region) => floorDiv(safeInt(r.mobilizable_troops) * cfg.COMMIT_RATIO_PERCENT, 100);
  const out: [string, number][] = [[originId, share(origin)]];
  if (cfg.CONCENTRATION === 1) {
    for (const n of [...req(origin, 'neighbors')].sort(compareStr)) {
      if (n === originId) continue;
      const r = req(state.regions, n);
      if (monthIdx !== undefined && snowClosed(cfg, state.regions, originId, n, monthIdx)) continue;
      if (r.controller === fid && r.occupier === null) out.push([n, share(r)]);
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
    const o = req(c, 'origin');
    away.set(o, safeInt((away.get(o) ?? 0) + c.troops_active));
  }

  const produced = new Map<string, number>();
  for (const rid of sortedKeys(regions)) {
    const r = regions[rid];
    let amount = 0;
    let share = 0;
    if (r.controller !== null && r.occupier === null) {
      const loss = laborLossPercent(away.get(rid) ?? 0, r.population, cfg.LEVY_LABOR_WEIGHT_PERCENT);
      amount = regionProduction(r.kokudaka, r.devastation, loss);
      share = floorDiv(amount * cfg.REGION_SUPPLY_SHARE_PERCENT, 100);
      r.supply_stock = safeInt(r.supply_stock + share);
      const f = req(factions, r.controller);
      f.treasury_supply = safeInt(f.treasury_supply + safeInt(amount - share));
    }
    produced.set(rid, amount);
    ctx.economyProbe?.({ kind: 'production', month: ctx.month_index, rid, controller: r.controller, amount,
      regionShare: share, treasuryShare: safeInt(amount - share) });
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
    if (fid === null || r.occupier !== null) continue;
    const ceiling = popCeiling(r);
    const field = away.get(rid) ?? 0;
    const headroom = safeInt(ceiling - safeInt(safeInt(r.mobilizable_troops + r.garrison) + field));
    ctx.resourceProbe?.({ kind: 'recruitment', rid, field, headroom,
      supplyLimit: r.supply_stock * cfg.TROOPS_PER_SUPPLY, monthlyLimit: cfg.MAX_MONTHLY_RECRUIT,
      overCapacity: overCapacity.has(fid) }, state);
    if (!overCapacity.has(fid) && headroom > 0 && r.supply_stock > 0) {
      const recruited = Math.min(headroom, safeInt(r.supply_stock * cfg.TROOPS_PER_SUPPLY), cfg.MAX_MONTHLY_RECRUIT);
      r.supply_stock = safeInt(r.supply_stock - floorDiv(recruited + cfg.TROOPS_PER_SUPPLY - 1, cfg.TROOPS_PER_SUPPLY));
      r.mobilizable_troops = safeInt(r.mobilizable_troops + recruited);
      ctx.resourceProbe?.({ kind: 'recruited', rid, amount: recruited }, state);
    }
    const shortfall = safeInt(floorDiv(ceiling, 2) - r.garrison);
    if (shortfall > 0 && r.mobilizable_troops > 0) {
      const transfer = Math.min(cfg.MAX_MONTHLY_GARRISON_REINFORCE, shortfall, r.mobilizable_troops);
      r.mobilizable_troops = safeInt(r.mobilizable_troops - transfer);
      r.garrison = safeInt(r.garrison + transfer);
      ctx.resourceProbe?.({ kind: 'garrison_transfer', rid, amount: transfer }, state);
    }
  }

  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'occupying') settleOccupationUpkeep(ctx, cid);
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
  const faction = req(factions, c.attacker);
  const need = occupationMonthlySupply(cfg, regions, originId, c.target, c.troops_active);
  let remaining = need;
  let foraged = 0;
  let lost = 0;
  let fromOrigin = 0;
  let fromTreasury = 0;
  let devBefore = 0;
  if (cfg.FORAGE_ENABLED === 1) {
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
  ctx.set(diffs, 'regions', originId, 'population', Math.max(0, safeInt(origin.population - attrition)));
  clearOccupation(ctx, diffs, c.target);
  record.outcome = { attrition };
  c.last_incident_id = record.incident_id;
  if (c.troops_active === 0) closeCampaign(ctx, diffs, cid, 'aborted');
  else ctx.set(diffs, 'campaigns', cid, 'phase', 'retreating');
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

/**
 * read: 月次の判断用スナップショット / write: なし。
 * rng は呼び出し側が渡す複製で、通し番号の更新は呼び出し側が反映する。
 * 戻り値は (intents, trace, goals)。goals は STRATEGIC_GOAL_ENABLED が 1 のときだけ持つ（§11-75）。
 */
export function evaluateDecisions(snapshot: State, cfg: ConfigValues, rng: Rng, amplitude: number,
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
      if (goal) goals.push(goal);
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
        if (entry.month_index === month) intents.push({ kind: 'scheduled', faction_id: fid, entry });
      }
    } else if (req(f, 'status') !== 'active') reason = f.status;
    else if (head === null || !req(persons, head).alive) reason = 'no_living_head';
    else if (persons[head].minor) reason = 'minor_head';
    else if (f.exhaustion >= cfg.MAX_EXHAUSTION_FOR_INVASION) reason = 'exhausted';
    else if (f.maintainable_troops < cfg.MIN_INVASION_TROOPS) reason = 'cannot_maintain_army';
    if (reason === null || reason === 'cannot_maintain_army') {
      marginProbe?.({ kind: 'launch_gate', item: 'maintainable_troops', month, faction: fid,
        value: f.maintainable_troops - cfg.MIN_INVASION_TROOPS });
    }
    if (reason) {
      trace.push({ faction: fid, reason });
      skip(reason);
      continue;
    }

    let commander = head!;
    if (persons[head!].active_campaign_id !== null
      || (effectiveAuthority(snapshot, fid) !== null && isActiveInfiltrationAgent(snapshot, head!))) {
      const free = freeCommanders(snapshot, fid);
      if (!free.length) {
        trace.push({ faction: fid, reason: 'no_available_commander' });
        skip('no_available_commander');
        continue;
      }
      commander = free[0];
    }

    const stats = req(persons[head!], 'stats');
    const leaderScore = floorDiv(
      safeInt(
        safeInt(req(stats, 'ambition') * cfg.LEADER_WEIGHT_AMBITION)
        + safeInt(req(stats, 'leadership') * cfg.LEADER_WEIGHT_LEADERSHIP)
        + (cfg.INVASION_LEADER_INTELLECT && !cfg.INVASION_INTELLECT_NOISE
          ? safeInt(req(stats, 'intellect') * cfg.LEADER_WEIGHT_INTELLECT) : 0),
      ),
      100,
    );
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
    const noiseByTarget = new Map<string, number>();
    const rngTraces: RngTrace[] = [];
    const scoreCandidate = (originId: string, targetId: string, holder: string | null, troops: number,
      supply: number, originShare: number, noise: number) => {
    const estimate = estimateInvasion(snapshot, cfg, month, fid, originId, targetId, troops, supply);
    const motives = invasionMotives(snapshot, cfg, month, fid, holder, targetId);
    const val = targetValueTerm(snapshot, cfg, fid, targetId, ref, month);
    const cost = targetCostTerm(snapshot, cfg, fid, originId, targetId, troops);
    const terms: InvasionEvaluation['terms'] = {
      nominal: nominal(snapshot, cfg, month, fid, holder).score,
      strength: estimate.strength, leader: leaderScore, consent: consentScore, ...motives,
      rear: rearTerm(snapshot, cfg, fid, originId, targetId, Math.min(troops, originShare), month),
      pretext: pretextTerm(snapshot, cfg, month, fid, holder),
      value: val.value,
      cost: safeInt(cost.cost + attritionCost(estimate.effVisible, estimate.attack, cfg.TARGET_ATTRITION_WEIGHT)),
      noise, burden: -penalty, adjustment: 0,
    };
    if (destinations && !destinations.has(targetId) && holder !== null
      && terms.request <= 0 && terms.justification <= 0 && terms.nominal <= 0
      && repertoire.relationKind(snapshot, fid, holder) === null) {
      terms.continuity = -cfg.FRONT_CONTINUITY_PENALTY;
    }
    const score = safeInt(Object.values(terms).reduce((sum, term) => safeInt(sum + term), 0));
      return { estimate, terms, val, score };
    };
    const thresholdOf = (total: number, valueScore: number, costScore: number) =>
      (cfg.TARGET_VALUE_IN_THRESHOLD === 1 ? total : safeInt(safeInt(total - valueScore) - costScore));
    /** §11-71 関係ゲート: 関係のない相手には、動機（名分・要請・大義）が無ければ攻めない */
    const relationGated = (holder: string | null, terms: InvasionEvaluation['terms']) =>
      cfg.RELATION_GATE === 1 && holder !== null && repertoire.relationKind(snapshot, fid, holder) === null
      && safeInt(terms.nominal + terms.request + terms.justification) <= 0;
    const goalCandidates: GoalCandidate[] = [];
    /** 地域ごとの、出兵の候補にならなかった理由（計測の blocked）。 */
    const blockers = new Map<string, Set<string>>();
    const block = (targetId: string, why: string) => {
      if (!blockers.has(targetId)) blockers.set(targetId, new Set());
      blockers.get(targetId)!.add(why);
    };
    for (const originId of sortedKeys(regions)) {
      const origin = regions[originId];
      if (origin.controller !== fid || origin.occupier !== null) continue;
      const shares = concentrationShares(snapshot, cfg, fid, originId, month);
      const baseTroops = shares.reduce((sum, [, v]) => safeInt(sum + v), 0);
      const originShare = shares[0][1];
      marginProbe?.({ kind: 'launch_gate', item: 'origin_troops', month, faction: fid, origin: originId,
        value: baseTroops - cfg.MIN_INVASION_TROOPS });
      marginProbe?.({ kind: 'launch_gate', item: 'origin_supply', month, faction: fid, origin: originId,
        value: origin.supply_stock - cfg.MIN_LAUNCH_SUPPLY });
      if (baseTroops < cfg.MIN_INVASION_TROOPS || origin.supply_stock < cfg.MIN_LAUNCH_SUPPLY) continue;
      for (const targetId of [...req(origin, 'neighbors')].sort(compareStr)) {
        const target = req(regions, targetId);
        const holder = target.occupier !== null ? target.occupier : target.controller;
        if (holder === fid || (holder !== null && isFriendly(snapshot, fid, holder))) continue;
        if (isClosedVacancy(cfg, target)) continue;
        if (edgeClosed(cfg, regions, originId, targetId, month)) {
          if (!routeClosed(cfg, regions, originId, targetId)) snowClosureProbe?.('candidate', month, fid, originId, targetId);
          continue;
        }
        if (heldByStubFront(snapshot, fid, holder, cfg.FRONT_SUPPRESSION_GENERAL === 1, cfg.FRONT_NEGLIGIBLE_PERCENT)) {
          stubFrontRejectionProbe?.(month, fid, originId, targetId);
          continue;
        }
        if (Object.hasOwn(snapshot.campaigns, `cmp-${month}-${fid}-${targetId}`)) continue;
        const troops = routeTroops(cfg, regions, originId, targetId, baseTroops);
        marginProbe?.({ kind: 'launch_gate', item: 'route_troops', month, faction: fid, origin: originId,
          target: targetId, value: troops - cfg.MIN_INVASION_TROOPS });
        if (troops < cfg.MIN_INVASION_TROOPS) continue;
        const crossing = crossingSupplyPercent(cfg, regions, originId, targetId);
        const supply = launchSupply(cfg, origin.supply_stock, troops, crossing);
        marginProbe?.({ kind: 'launch_gate', item: 'route_supply', month, faction: fid, origin: originId,
          target: targetId, value: supply - cfg.MIN_LAUNCH_SUPPLY });
        if (supply < cfg.MIN_LAUNCH_SUPPLY) continue;
        if (!noiseByTarget.has(targetId)) {
          let noise = 0;
          if (amplitude) {
            const [roll, rngTrace] = rng.roll('decision', `${fid}:${targetId}`);
            rngTraces.push(rngTrace);
            noise = invasionNoise(roll, amplitude, cfg.INVASION_INTELLECT_NOISE ? req(stats, 'intellect') : null);
          }
          noiseByTarget.set(targetId, noise);
        }
        const { estimate, terms, val, score } = scoreCandidate(
          originId, targetId, holder, troops, supply, originShare, noiseByTarget.get(targetId)!);
        const candidate = {
          month, attacker: fid, defender: holder, target: targetId, origin: originId,
          troops, supply, exhaustion: f.exhaustion, score,
        };
        terms.adjustment = invasionScore?.(candidate) ?? 0;
        const total = safeInt(score + terms.adjustment);
        const thresholdScore = thresholdOf(total, val.value, terms.cost);
        const passes = thresholdScore >= cfg.INVASION_THRESHOLD;
        const rankScore = cfg.TARGET_VALUE_IN_THRESHOLD === 1 ? total : (passes ? total : thresholdScore);
        const gated = relationGated(holder, terms);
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
        const origin = regions[originId];
        if (origin.controller !== fid || origin.occupier !== null) continue;
        const shares = concentrationShares(snapshot, cfg, fid, originId, month);
        const baseTroops = shares.reduce((sum, [, v]) => safeInt(sum + v), 0);
        for (const targetId of [...req(origin, 'neighbors')].sort(compareStr)) {
          const target = req(regions, targetId);
          const holder = target.occupier !== null ? target.occupier : target.controller;
          if (holder === fid || (holder !== null && isFriendly(snapshot, fid, holder))) continue;
          if (isClosedVacancy(cfg, target) || edgeClosed(cfg, regions, originId, targetId, month)) {
            block(targetId, 'closed');
            continue;
          }
          if (heldByStubFront(snapshot, fid, holder, cfg.FRONT_SUPPRESSION_GENERAL === 1, cfg.FRONT_NEGLIGIBLE_PERCENT)) {
            block(targetId, 'front_suppressed');
            continue;
          }
          if (Object.hasOwn(snapshot.campaigns, `cmp-${month}-${fid}-${targetId}`)) continue;
          const troops = routeTroops(cfg, regions, originId, targetId, baseTroops);
          const supply = launchSupply(cfg, origin.supply_stock, troops,
            crossingSupplyPercent(cfg, regions, originId, targetId));
          const fewTroops = baseTroops < cfg.MIN_INVASION_TROOPS || troops < cfg.MIN_INVASION_TROOPS;
          const fewSupply = origin.supply_stock < cfg.MIN_LAUNCH_SUPPLY || supply < cfg.MIN_LAUNCH_SUPPLY;
          if (!fewTroops && !fewSupply) continue;
          if (fewTroops) block(targetId, 'insufficient_troops');
          if (fewSupply) block(targetId, 'insufficient_supply');
          // 無主の地域は既存の候補に入るものだけを対象にする
          if (target.controller === fid || target.controller === null) continue;
          const { terms, val, score } = scoreCandidate(originId, targetId, holder, troops, supply, shares[0][1], 0);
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
      if (goal) goals.push(goal);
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
        const { cause } = nominal(snapshot, cfg, month, fid, target.occupier ?? target.controller);
        intent = {
          ...(cause ? {nominal_cause: cause} : {}),
          attacker_id: fid, deciding_head_id: head!, commander_id: commander, origin_region: originId,
          target_region: targetId, troops_requested: troops, supply_requested: supply, priority_score: total,
        };
        intents.push(intent);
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
        const { attack, effVisible } = estimateInvasion(snapshot, cfg, month, fid, originId, targetId, troops, supply);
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

export function invasionMotives(state: State, cfg: ConfigValues, month: number, attacker: string,
  defender: string | null, target: string): { request: number; justification: number } {
  const terms = { request: 0, justification: 0 };
  for (const motive of state.invasion_motives ?? []) {
    const expires = motive.expires_month ?? motive.start_month + cfg.MOTIVE_MONTHS;
    if (!motive.source || motive.attacker !== attacker || motive.defender !== defender
      || (motive.target !== undefined && motive.target !== target)
      || month < motive.start_month || month >= expires
      || (motive.kind === 'request' && !state.factions[motive.requester]?.exists)) continue;
    const points = motive.kind === 'request'
      ? floorDiv((motive.points ?? cfg.MOTIVE_REQUEST_POINTS) * (expires - month), expires - motive.start_month)
      : safeInt(motive.points ?? cfg.MOTIVE_JUSTIFICATION_POINTS);
    terms[motive.kind] = safeInt(terms[motive.kind] + points);
  }
  return terms;
}

/**
 * 本拠 `target` を保持者 `holder` に押さえられ、`attacker` にその回復を求める勢力（§11-57）。
 * `attacker` が保持者と戦争・敵対しているときだけ求め、保持者と友好（従属を含む）の勢力は求めない。
 * read: factions, relations
 */
export function askingFactions(state: State, attacker: string, holder: string | null, target: string): string[] {
  if (holder === null || holder === attacker) return [];
  if (!state.relations.some((r) => (r.kind === 'war' || r.kind === 'hostile')
    && r.between.includes(attacker) && r.between.includes(holder))) return [];
  return sortedKeys(state.factions).filter((fid) => {
    const f = state.factions[fid];
    return f.exists && f.home_region === target && fid !== holder && fid !== attacker
      && !isFriendly(state, fid, holder);
  });
}

/**
 * 状態から導く要請の点。内応の評価だけに足す。本拠を追われた勢力の旧臣は内応の手づるになるが、
 * 公然の出兵の理由にはしない。期間を持たず、条件が続く間は同じ点を返す。複数の勢力が求めても点は重ねない。
 */
export function derivedRequest(state: State, cfg: ConfigValues, attacker: string,
  holder: string | null, target: string): number {
  if (cfg.DERIVED_REQUEST_POINTS === 0) return 0;
  return askingFactions(state, attacker, holder, target).length ? cfg.DERIVED_REQUEST_POINTS : 0;
}

/** 公開の対立から生じる、戦争を終える判断の負担。月に1点ずつ失う。 */
export function warGrievance(state: State, month: number, actor: string, opponent: string): number {
  const entry = state.war_grievances?.find((g) => g.actor === actor && g.opponent === opponent);
  return entry ? Math.max(0, entry.points - Math.max(0, month - entry.month_index)) : 0;
}

export function expireWarGrievances(ctx: Context): void {
  const { state, month_index: month } = ctx;
  if (!state.war_grievances) return;
  state.war_grievances = state.war_grievances.filter((g) => state.factions[g.actor]?.exists
    && state.factions[g.opponent]?.exists && g.points > month - g.month_index);
}

export function addWarGrievance(ctx: Context, actor: string, opponent: string): void {
  const { state, month_index: month, config: cfg } = ctx;
  if (actor === opponent || cfg.WAR_GRIEVANCE_EVENT_POINTS <= 0) return;
  const points = Math.min(cfg.WAR_GRIEVANCE_CAP,
    safeInt(warGrievance(state, month, actor, opponent) + cfg.WAR_GRIEVANCE_EVENT_POINTS));
  const others = (state.war_grievances ?? []).filter((g) => g.actor !== actor || g.opponent !== opponent);
  state.war_grievances = [...others, { actor, opponent, month_index: month, points }];
}

export function observationMonthsLeft(observation: DefenseObservation, cfg: ConfigValues, month: number): number {
  const age = month - observation.month_index;
  return age < 0 ? 0 : Math.max(0, cfg.INVASION_MEMORY_MONTHS - age);
}

export function expireDefenseObservations(ctx: Context): void {
  if (!ctx.state.defense_observations) return;
  ctx.state.defense_observations = ctx.state.defense_observations.filter((o) => {
    const region = ctx.state.regions[o.target];
    return region && (region.occupier ?? region.controller) === o.defender
      && observationMonthsLeft(o, ctx.config, ctx.month_index) > 0;
  });
}

export function estimateInvasion(state: State, cfg: ConfigValues, month: number, attacker: string,
  origin: string, targetId: string, troops: number, supply: number) {
  const target = req(state.regions, targetId);
  const holder = target.occupier ?? target.controller;
  const occupation = target.occupying_campaign_id === null
    ? null : req(state.campaigns, target.occupying_campaign_id);
  const observation = (state.defense_observations ?? []).find((o) =>
    o.attacker === attacker && o.target === targetId && o.defender === holder
    && observationMonthsLeft(o, cfg, month) > 0);
  const left = observation ? observationMonthsLeft(observation, cfg, month) : 0;
  const initial = cfg.INVASION_FIRST_CONTACT_PERCENT;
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
    : freeCommanders(state, holder).includes(commander));
  const commanderDelta = observation && available
    ? floorDiv((observation.modifier - garrisonMod) * left, cfg.INVASION_MEMORY_MONTHS) : 0;
  const terrain = floorDiv(
    battlefieldDefense(cfg, state.regions, origin, targetId) * cfg.TERRAIN_EVAL_PERCENT, 100,
  );
  const eff = Math.max(0, floorDiv(visible * safeInt(garrisonMod + commanderDelta + terrain), garrisonMod));
  const effVisible = occupation && cfg.INVASION_OCCUPATION_SUPPLY_EVAL && occupation.supply_carried <= 0
    ? floorDiv(eff * cfg.NO_SUPPLY_POWER_PERCENT, 100) : eff;
  const attack = cfg.INVASION_ATTACK_SUPPLY_EVAL && supply < marchSupplyNeed(
    cfg, troops, crossingSupplyPercent(cfg, state.regions, origin, targetId),
  )
    ? floorDiv(troops * cfg.NO_SUPPLY_POWER_PERCENT, 100) : troops;
  const strength = floorDiv(floorDiv(attack * 100, Math.max(1, effVisible + 100)) * cfg.INVASION_STRENGTH_PERCENT, 100);
  return { attack, visible, effVisible, strength, observation, levyPercent, commanderDelta, terrain };
}

export function battlePowers(cfg: ConfigValues, input: {
  atkTroops: number; atkStats: Record<string, number>; atkHasSupply: boolean;
  defTroops: number; defStats: Record<string, number>; defHasSupply: boolean;
  defense: number;
}): { atkPower: number; defEff: number } {
  const { atkTroops: atkInitial, atkStats: a, atkHasSupply, defTroops, defStats: d, defHasSupply, defense } = input;
  const modifier = commanderModifier;
  let atkMod = modifier(a);
  if (!atkHasSupply) atkMod = floorDiv(atkMod * cfg.NO_SUPPLY_POWER_PERCENT, 100);
  let defMod = safeInt(modifier(d) + defense);
  if (!defHasSupply) defMod = floorDiv(defMod * cfg.NO_SUPPLY_POWER_PERCENT, 100);
  // 指揮の掌握限度: 統率で率いきれる人数を超えた兵は、戦力への寄与が減る（損耗は実際の兵数で計算する）
  const commanded = (troops: number, s: Record<string, number>, isDefender: boolean) => {
    let limit = safeInt(req(s, 'leadership') * cfg.COMMAND_TROOPS_PER_LEADERSHIP);
    if (isDefender) limit = floorDiv(safeInt(limit * cfg.COMMAND_DEFENDER_PERCENT), 100);
    return troops <= limit ? troops : safeInt(limit + floorDiv((troops - limit) * cfg.COMMAND_EXCESS_PERCENT, 100));
  };
  const atkPower = Math.max(1, floorDiv(commanded(atkInitial, a, false) * atkMod, 100));
  const defEff = defTroops === 0 ? 0 : Math.max(1, floorDiv(commanded(defTroops, d, true) * defMod, 100));
  return { atkPower, defEff };
}

export function expectedLevy(cfg: ConfigValues, target: Region): number {
  if (target.controller === null || target.supply_stock <= 0 || target.mobilizable_troops <= 0) return 0;
  return Math.min(floorDiv(target.mobilizable_troops, 2), safeInt(target.supply_stock * cfg.TROOPS_PER_SUPPLY));
}

function expectedDefender(state: State, cfg: ConfigValues, faction: string | null, troops: number): string | null {
  if (faction === null || troops <= 0 || troops < cfg.MIN_NAMED_DEFENDER_TROOPS) return null;
  return freeCommanders(state, faction)[0] ?? null;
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
      if ((!Object.hasOwn(stats, stat) && stat !== 'loyalty') || !isNonNegativeInt(value)
        || (stat === 'loyalty' && value > 100)) {
        throw new IncidentValueError(`invalid stat intervention: ${JSON.stringify(iv)}`);
      }
      const { faction } = state.persons[pid];
      if (stat === 'loyalty' && isStub(state, faction)) {
        rejectStubIntervention(ctx, kind, { faction, person: pid });
        continue;
      }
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
        const active = ['marching', 'occupying', 'retreating'].includes(req(state.campaigns[key], 'phase'));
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
  if (relation === 'war' && repertoire.relationKind(ctx.state, a, b) !== 'war') {
    addWarGrievance(ctx, a, b);
    addWarGrievance(ctx, b, a);
  }
  repertoire.setPairRelation(ctx, record.state_diffs, a, b, relation);
  if (relation !== null && FRIENDLY_KINDS.includes(relation)) {
    repertoire.abortCampaignsBetween(ctx, a, b, record.incident_id);
    repertoire.reconcileInfiltrations(ctx, record.incident_id);
  }
}

/** 死亡を記録する。後始末は resolveDeathsAndSuccession が行う。 */
export function killPerson(ctx: Context, pid: string, cause: string | null, reason: string): Incident {
  const record = ctx.emit('person_died', {
    roles: { person: pid, faction: req(req(ctx.state.persons, pid), 'faction') },
    causalLinks: [cause],
    outcome: { reason },
  });
  ctx.invasionProbe?.({ kind: 'death', record }, ctx.state);
  ctx.set(record.state_diffs, 'persons', pid, 'alive', false);
  ctx.set(record.state_diffs, 'persons', pid, 'died_month', ctx.month_index);
  ctx.set(record.state_diffs, 'persons', pid, 'death_incident_id', record.incident_id);
  const fid = ctx.state.persons[pid].faction;
  if (fid !== null) reconcileAbdication(ctx, fid, record.state_diffs);
  ctx.pending_deaths.push([pid, record.incident_id, record]);
  return record;
}

// ---------------------------------------------------------------- 自然死

/** 月ごとの積算量 [40歳未満, 40〜59歳, 60歳以上]。frail は24か月で限度に達する。 */
const MORTALITY_INCREMENTS: Record<string, readonly [number, number, number]> = {
  robust: [10, 20, 50],
  normal: [20, 40, 100],
  frail: [650, 650, 650],
};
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
 * read: persons / write: persons.{mortality_load,mortality_limit,alive,died_month,death_incident_id}
 */
/** 開始時点の年齢まで、生まれてから積み上がったはずの積算量（年齢帯ごとの増分で数える）。 */
function initialMortalityLoad(ctx: Context, health: string | undefined, born: number): number {
  const lived = ctx.month_index - born;
  if (lived <= 0) return 0;
  const inc = MORTALITY_INCREMENTS[health ?? 'normal'];
  const band0 = Math.min(lived, 480);
  const band1 = Math.min(Math.max(lived - 480, 0), 240);
  const band2 = Math.max(lived - 720, 0);
  return safeInt(inc[0] * band0 + inc[1] * band1 + inc[2] * band2);
}

export function advanceMortality(ctx: Context): void {
  for (const pid of sortedKeys(ctx.state.persons)) {
    const p = ctx.state.persons[pid];
    const born = p.birth_month ?? null;
    if (!p.alive || (born === null && p.health !== 'frail')) continue;
    const band = born === null ? 0 : ctx.month_index - born < 480 ? 0 : ctx.month_index - born < 720 ? 1 : 2;
    const base = p.mortality_load
      ?? (ctx.config.MORTALITY_AGE_INIT > 0 && born !== null && p.health !== 'frail' ? initialMortalityLoad(ctx, p.health, born) : 0);
    const load = safeInt(base + MORTALITY_INCREMENTS[p.health ?? 'normal'][band]);
    const limit = mortalityLimit(ctx, pid);
    ctx.set(null, 'persons', pid, 'mortality_load', load);
    if (load >= limit) killPerson(ctx, pid, null, 'illness');
  }
}

// ---------------------------------------------------------------- Stage 4

/**
 * read: persons, factions, regions, campaigns, lineage, births, relations
 * write: factions.{head,status,exists,treasury_supply,regency_incident_id,
 * extinct_month,extinct_incident_id}, persons.{role,faction,active_campaign_id},
 * regions.{controller,occupier,occupying_campaign_id,occupation_months,garrison,
 * mobilizable_troops,supply_stock}, campaigns.{phase,troops_active,supply_carried},
 * relations
 */
export function resolveDeathsAndSuccession(ctx: Context): void {
  const state = ctx.state;
  const deaths = ctx.pending_deaths;
  ctx.pending_deaths = [];
  if (!deaths.length) return;

  for (const [pid, , deathRecord] of deaths) {
    const isHead = Object.values(state.factions).some((f) => f.head === pid);
    ctx.set(deathRecord.state_diffs, 'persons', pid, 'role', isHead ? 'former_head' : 'deceased');
  }

  // 継承より先に、死者が指揮する作戦をすべて止める（作戦ID順で入力順に依らない）
  const deadMap = new Map<string | null, string>(deaths.map(([pid, deathId]) => [pid, deathId]));
  for (const [cid, c] of activeCampaigns(state)) {
    if (deadMap.has(c.commander)) abortCampaign(ctx, cid, deadMap.get(c.commander)!);
  }
  for (const [pid, , deathRecord] of deaths) {
    ctx.set(deathRecord.state_diffs, 'persons', pid, 'active_campaign_id', null);
  }

  const targets = new Map<string, Target>();
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    const authority = f.de_facto_leader;
    const causeId = authority == null ? undefined : deadMap.get(authority);
    if (causeId !== undefined) {
      const head = f.head;
      if (f.exists && f.status === 'active' && head !== null && state.persons[head].alive) {
        recordAuthorityTransfer(ctx, fid, authority!, head, causeId);
      } else {
        const death = deaths.find(([pid]) => pid === authority)![2];
        ctx.set(death.state_diffs, 'factions', fid, 'de_facto_leader', null);
      }
    }
    if (f.exists && deadMap.has(f.head)) targets.set(fid, { mode: 'head_died', causeId: deadMap.get(f.head)! });
  }
  if (targets.size) resolveFactions(ctx, targets);
  repertoire.reconcileInfiltrations(ctx);
}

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

export function recordAuthorityTransfer(ctx: Context, fid: string, predecessor: string, successor: string,
  causeId: string): void {
  const transfer = ctx.emit('authority_transferred', {
    roles: { faction: fid, predecessor, successor }, causalLinks: [causeId],
  });
  ctx.set(transfer.state_diffs, 'factions', fid, 'de_facto_leader', null);
  ctx.set(transfer.state_diffs, 'factions', fid, 'authority_transferred_month', ctx.month_index);
  ctx.set(transfer.state_diffs, 'factions', fid, 'authority_transfer_incident_id', transfer.incident_id);
}

function abdicationCandidates(state: State, fid: string, month: number) {
  return lineage.evaluateHeirs(state, fid, month, (pid) => {
    if (pid === state.factions[fid].head) return 'current_head';
    return isActiveInfiltrationAgent(state, pid) ? 'active_infiltration_agent' : null;
  });
}

function isCurrentAbdicationPair(state: State, fid: string, month: number): boolean {
  const progress = state.factions[fid].abdication_progress!;
  return progress.head === abdicationHead(state, fid)
    && progress.successor === abdicationCandidates(state, fid, month)[0];
}

export function reconcileAbdication(ctx: Context, fid: string, diffs: StateDiff[] | null): void {
  reconcileFactionRetainerPressure(ctx, fid, diffs);
  if (ctx.state.factions[fid].abdication_progress && !isCurrentAbdicationPair(ctx.state, fid, ctx.month_index)) {
    ctx.set(diffs, 'factions', fid, 'abdication_progress', null);
  }
}

export function validateAbdicationProgress(state: State, month: number): void {
  for (const [fid, f] of Object.entries(state.factions)) {
    const progress = f.abdication_progress;
    if (progress != null && !(typeof progress.head === 'string' && typeof progress.successor === 'string'
        && Number.isSafeInteger(progress.load) && Number.isSafeInteger(progress.limit)
        && progress.load > 0 && progress.load < progress.limit && isCurrentAbdicationPair(state, fid, month))) {
      throw new InvariantViolationError(`factions.${fid}.abdication_progress is invalid or stale`);
    }
  }
}

function clearRetainerSupport(ctx: Context, diffs: StateDiff[] | null,
  invalid: (pair: RetainerPressurePair, faction: string) => boolean): void {
  for (const pid of sortedKeys(ctx.state.persons)) {
    const profile = ctx.state.persons[pid].retainer_pressure_profile;
    if (profile?.support && invalid(profile.support, profile.faction)) {
      ctx.set(diffs, 'persons', pid, 'retainer_pressure_profile', { ...profile, support: null });
    }
  }
}

// basis=model, evidence_type=unverified, confidence=possible
const RETAINER_PRESSURE_MONTHS = 2;
const MIN_SUPPORTERS = 2;
const MIN_SUPPORT_INFLUENCE = 4;

function availableAbdicationHead(state: State, fid: string): string | null {
  const head = abdicationHead(state, fid);
  return head !== null && effectiveAuthority(state, fid) === null
    && state.persons[head].active_campaign_id === null && !isActiveInfiltrationAgent(state, head) ? head : null;
}

function retainerPressure(state: State, fid: string, head: string, successor: string) {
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

function currentRetainerPressure(state: State, fid: string, pair: RetainerPressurePair, month: number) {
  return pair.head === availableAbdicationHead(state, fid)
    && pair.successor === abdicationCandidates(state, fid, month)[0]
    && retainerPressure(state, fid, pair.head, pair.successor) !== null;
}

function reconcileFactionRetainerPressure(ctx: Context, fid: string, diffs: StateDiff[] | null): void {
  const { state, month_index: month } = ctx;
  const progress = state.factions[fid].retainer_pressure_progress;
  if (progress && !currentRetainerPressure(state, fid, progress, month)) {
    ctx.set(diffs, 'factions', fid, 'retainer_pressure_progress', null);
  }
}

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

interface Target {
  mode: 'head_died' | 'regency_reeval';
  causeId: string | null;
}

interface Plan {
  action: 'succeed' | 'regency_unknown' | 'regency_pending_birth' | 'stay_regency' | 'extinct';
  successor: string | null;
  candidates: lineage.HeirCandidate[];
  pending: string[] | null;
}

function incOrder(incId: unknown): [number, number] | null {
  if (typeof incId !== 'string') return null;
  const parts = incId.split('-');
  const isInt = (s: string | undefined): s is string => s !== undefined && /^\d+$/.test(s);
  return isInt(parts[1]) && isInt(parts[2]) ? [Number(parts[1]), Number(parts[2])] : null;
}

/** 家督履歴を更新し、指導者交代を伴うときは自立・忠誠判定向けの履歴にも記録する。 */
export function markHeadChange(ctx: Context, diffs: StateDiff[], fid: string, incidentId: string, leadershipChanged = true): void {
  if (ctx.state.factions[fid].de_facto_leader != null && effectiveAuthority(ctx.state, fid) === null) {
    ctx.set(diffs, 'factions', fid, 'de_facto_leader', null);
  }
  ctx.set(diffs, 'factions', fid, 'head_changed_month', ctx.month_index);
  ctx.set(diffs, 'factions', fid, 'head_change_incident_id', incidentId);
  if (leadershipChanged) {
    ctx.set(diffs, 'factions', fid, 'leadership_head_changed_month', ctx.month_index);
    ctx.set(diffs, 'factions', fid, 'leadership_head_change_incident_id', incidentId);
  }
  ctx.set(diffs, 'factions', fid, 'abdication_progress', null);
  ctx.set(diffs, 'factions', fid, 'favored_heir', null);
}

/** 対象勢力を 4 段階（判定 → 継承・摂政 → 断絶1段 → 断絶2段）で一括処理する。 */
function resolveFactions(ctx: Context, targets: Map<string, Target>, bornThisMonth?: Map<string, string>): void {
  const state = ctx.state;
  const fids = [...targets.keys()].sort(compareStr);

  // 1. 判定（状態を変えない）
  const plans = new Map<string, Plan>();
  for (const fid of fids) {
    const f = state.factions[fid];
    const { mode } = targets.get(fid)!;
    const [heir, candidates] = lineage.evaluateHeirs(state, fid, ctx.month_index);
    const successor = heir ?? (mode === 'head_died' ? effectiveAuthority(state, fid) : null);
    if (successor !== null) {
      plans.set(fid, { action: 'succeed', successor, candidates, pending: null });
      continue;
    }
    const hs = req(f, 'heir_status');
    if (hs === 'partial' || hs === 'unknown') {
      const action = mode === 'head_died' ? 'regency_unknown' : 'stay_regency';
      plans.set(fid, { action, successor: null, candidates, pending: null });
    } else {
      const pending = lineage.pregnantHeirs(state, fid, ctx.month_index, ctx.config.GESTATION_MONTHS);
      if (pending.length) {
        const action = mode === 'head_died' ? 'regency_pending_birth' : 'stay_regency';
        plans.set(fid, { action, successor: null, candidates, pending });
      } else {
        plans.set(fid, { action: 'extinct', successor: null, candidates, pending: null });
      }
    }
  }

  // 2. 継承と摂政を fid 順に反映
  const extinctFids: string[] = [];
  for (const fid of fids) {
    const { action, successor, candidates, pending } = plans.get(fid)!;
    const f = state.factions[fid];
    const { mode, causeId } = targets.get(fid)!;

    if (action === 'succeed') {
      let roles: Incident['roles'];
      let links: (string | null)[];
      if (mode === 'head_died') {
        roles = { faction: fid, predecessor: f.head, successor };
        links = [causeId];
      } else {
        roles = { faction: fid, predecessor: null, successor };
        links = [];
        if (bornThisMonth?.has(successor!)) links.push(bornThisMonth.get(successor!)!);
        if (f.regency_incident_id) links.push(f.regency_incident_id);
      }
      const record = ctx.emit('succession', { roles, causalLinks: links, outcome: { candidates } });
      const diffs = record.state_diffs;
      ctx.set(diffs, 'factions', fid, 'head', successor);
      ctx.set(diffs, 'factions', fid, 'status', 'active');
      ctx.set(diffs, 'factions', fid, 'regency_incident_id', null);
      ctx.set(diffs, 'persons', successor!, 'role', 'head');
      markHeadChange(ctx, diffs, fid, record.incident_id);
    } else if (action === 'regency_unknown' || action === 'regency_pending_birth') {
      const unknown = action === 'regency_unknown';
      const record = ctx.emit(unknown ? 'succession_unknown' : 'succession_pending_birth', {
        roles: { faction: fid, predecessor: f.head },
        causalLinks: [causeId],
        outcome: unknown ? { reason: 'heirs_unknown', candidates } : { pending, candidates },
      });
      const diffs = record.state_diffs;
      ctx.set(diffs, 'factions', fid, 'head', null);
      ctx.set(diffs, 'factions', fid, 'status', 'regency');
      ctx.set(diffs, 'factions', fid, 'regency_incident_id', record.incident_id);
      // 摂政が続く間の再判定（stay_regency）は交代に数えない
      markHeadChange(ctx, diffs, fid, record.incident_id);
    } else if (action === 'extinct') {
      extinctFids.push(fid);
    }
  }

  if (!extinctFids.length) {
    repertoire.reconcileInfiltrations(ctx);
    return;
  }

  // 3. 断絶の第 1 段: exists=false、作戦中止、占領解除
  const extinctRecords = new Map<string, Incident>();
  for (const fid of extinctFids) {
    const f = state.factions[fid];
    const { mode, causeId } = targets.get(fid)!;
    let roles: Incident['roles'];
    let links: (string | null)[];
    if (mode === 'head_died') {
      roles = { faction: fid, predecessor: f.head };
      links = [causeId];
    } else {
      roles = { faction: fid, predecessor: null };
      const regencyId = f.regency_incident_id;
      const regencyOrd = regencyId ? incOrder(regencyId) : null;
      links = regencyId ? [regencyId] : [];
      const births = state.births ?? {};
      for (const bid of sortedKeys(births)) {
        const b = births[bid];
        const cid = b.cancel_incident_id;
        if (req(b, 'status') === 'cancelled' && b.heir_to === fid && cid) {
          const cidOrd = incOrder(cid);
          if (regencyOrd === null || cidOrd === null || compareTuple(cidOrd, regencyOrd) >= 0) {
            if (!links.includes(cid)) links.push(cid);
          }
        }
      }
    }

    const record = ctx.emit('faction_extinct', { roles, causalLinks: links });
    extinctRecords.set(fid, record);
    clearNominal(ctx, record.state_diffs, fid);
    retireFaction(ctx, fid, record, causeId);
  }

  // 4. 断絶の第 2 段: 吸収先決定、地域・物資・人物・relations の処分
  for (const fid of extinctFids) {
    const f = state.factions[fid];
    const record = extinctRecords.get(fid)!;
    const { candidates } = plans.get(fid)!;
    const transferCause = targets.get(fid)!.causeId || record.incident_id;

    let absorbedBy: string | null = null;
    for (const cand of f.absorbers ?? []) {
      if (cand !== fid && Object.hasOwn(state.factions, cand) && state.factions[cand].exists) {
        absorbedBy = cand;
        break;
      }
    }

    distributeFaction(ctx, fid, record, absorbedBy, transferCause, candidates);
  }
  repertoire.reconcileInfiltrations(ctx);
}

export function retireFaction(ctx: Context, fid: string, record: Incident, causeId: string | null): void {
  const { state } = ctx;
  const f = state.factions[fid];
  const diffs = record.state_diffs;
  ctx.set(diffs, 'factions', fid, 'exists', false);
  if (f.de_facto_leader != null) ctx.set(diffs, 'factions', fid, 'de_facto_leader', null);
  ctx.set(diffs, 'factions', fid, 'status', 'extinct');
  ctx.set(diffs, 'factions', fid, 'head', null);
  ctx.set(diffs, 'factions', fid, 'abdication_progress', null);
  ctx.set(diffs, 'factions', fid, 'extinct_month', ctx.month_index);
  ctx.set(diffs, 'factions', fid, 'extinct_incident_id', record.incident_id);
  ctx.set(diffs, 'factions', fid, 'regency_incident_id', null);
  ctx.set(diffs, 'factions', fid, 'favored_heir', null);

  const abortCause = causeId || record.incident_id;
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.attacker === fid) abortCampaign(ctx, cid, abortCause);
  }
  for (const rid of sortedKeys(state.regions)) {
    if (state.regions[rid].occupier === fid) clearOccupation(ctx, diffs, rid);
  }
}

export function distributeFaction(ctx: Context, fid: string, record: Incident, absorbedBy: string | null,
  transferCause: string, candidates: unknown): void {
  const { state } = ctx;
  const f = state.factions[fid];
  const diffs = record.state_diffs;
  const regionsOutcome: Record<string, { disposition: string; controller: string | null }> = {};
  for (const rid of sortedKeys(state.regions)) {
    const r = state.regions[rid];
    if (r.controller !== fid) continue;
    if (r.occupier !== null) {
      const newOwner = r.occupier;
      // 断絶処理の途中なので、浸透の整合は末尾でまとめて取る
      transferControl(ctx, r.occupying_campaign_id!, transferCause, false);
      regionsOutcome[rid] = { disposition: 'occupied', controller: newOwner };
    } else if (absorbedBy !== null) {
      ctx.set(diffs, 'regions', rid, 'controller', absorbedBy);
      regionsOutcome[rid] = { disposition: 'absorbed', controller: absorbedBy };
    } else {
      disperse(diffs, 'regions', rid, 'garrison', r.garrison);
      disperse(diffs, 'regions', rid, 'mobilizable', r.mobilizable_troops);
      ctx.set(diffs, 'regions', rid, 'controller', null);
      ctx.set(diffs, 'regions', rid, 'garrison', 0);
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', 0);
      regionsOutcome[rid] = { disposition: 'fragmented', controller: null };
    }
  }

  if (absorbedBy !== null) {
    const treasury = f.treasury_supply;
    if (treasury > 0) {
      ctx.set(diffs, 'factions', absorbedBy, 'treasury_supply',
        safeInt(state.factions[absorbedBy].treasury_supply + treasury));
      ctx.set(diffs, 'factions', fid, 'treasury_supply', 0);
    }
  }

  for (const pid of sortedKeys(state.persons)) {
    const p = state.persons[pid];
    if (p.alive && p.faction === fid) {
      ctx.set(diffs, 'persons', pid, 'faction', absorbedBy);
      ctx.set(diffs, 'persons', pid, 'role', 'retainer');
      ctx.set(diffs, 'persons', pid, 'active_campaign_id', null);
    }
  }

  if (absorbedBy !== null) reconcileAbdication(ctx, absorbedBy, diffs);

  const removed: Relation[] = [];
  const kept: Relation[] = [];
  for (const rel of req(state, 'relations')) {
    if (req(rel, 'between').includes(fid)) removed.push({ ...rel, between: [...rel.between].sort(compareStr) });
    else kept.push(rel);
  }
  if (removed.length) {
    const key = (rel: Relation) => pyJson(rel, { compact: true, ensureAscii: false });
    removed.sort((a, b) => compareStr(key(a), key(b)));
    state.relations = kept;
    for (const rel of removed) diffs.push({ path: 'relations', before: rel, after: null });
  }

  record.outcome = {
    disposition: absorbedBy !== null ? 'absorbed' : 'fragmented',
    absorbed_by: absorbedBy,
    regions: regionsOutcome,
    candidates,
  };
  for (const pid of sortedKeys(state.persons)) {
    if (state.persons[pid].subverted_by === fid) ctx.set(diffs, 'persons', pid, 'subverted_by', null);
  }
  // 断絶した勢力の従属関係は、どちら側でも解く
  ctx.set(diffs, 'factions', fid, 'overlord', null);
  for (const other of sortedKeys(state.factions)) {
    if (state.factions[other].overlord === fid) ctx.set(diffs, 'factions', other, 'overlord', null);
  }
}

/** 占領軍を守備隊にして支配を確定する。旧支配者の兵は離散し、現地の物資は残る。 */
function transferControl(ctx: Context, cid: string, cause: string | null | undefined, reconcile = true): void {
  const state = ctx.state;
  const c = req(state.campaigns, cid);
  const rid = req(c, 'target');
  const r = req(state.regions, rid);
  const record = ctx.emit('control_changed', {
    campaignId: cid,
    regionId: rid,
    roles: { attacker: c.attacker, defender: r.controller, attacker_commander: c.commander },
    causalLinks: [cause],
    preStateRef: { controller: r.controller, occupier: r.occupier },
    outcome: { controller: c.attacker },
  });
  const diffs = record.state_diffs;
  repertoire.acceptPatron(ctx, diffs, c.attacker, r.controller, rid);
  disperse(diffs, 'regions', rid, 'garrison', r.garrison);
  disperse(diffs, 'regions', rid, 'mobilizable', r.mobilizable_troops);
  ctx.set(diffs, 'regions', rid, 'mobilizable_troops', 0);
  ctx.set(diffs, 'regions', rid, 'controller', c.attacker);
  clearOccupation(ctx, diffs, rid);
  ctx.set(diffs, 'regions', rid, 'garrison', c.troops_active);
  ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(r.supply_stock + c.supply_carried));
  closeCampaign(ctx, diffs, cid, 'completed');
  if (reconcile) afterConquest(ctx, record);
  if (reconcile) repertoire.reconcileInfiltrations(ctx, record.incident_id);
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
  const invasions: InvasionIntent[] = [];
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
    const head = req(persons, intent.deciding_head_id);
    const commander = req(persons, intent.commander_id);
    if (!(faction.exists && req(faction, 'status') === 'active' && head.alive
      && invasionDecisionMaker(state, fid) === intent.deciding_head_id && commander.alive)) {
      reject(intent, 'head_or_commander_dead');
      continue;
    }
    if (commander.faction !== fid) {
      reject(intent, 'commander_defected');
      continue;
    }

    const target = req(state.regions, intent.target_region);
    const holder = target.occupier !== null ? target.occupier : target.controller;
    if (holder === fid || (holder !== null && isFriendly(state, fid, holder))) {
      reject(intent, 'target_already_friendly_or_owned');
      continue;
    }
    if (isClosedVacancy(cfg, target)) {
      reject(intent, 'provisional_vacancy');
      continue;
    }

    const authority = effectiveAuthority(state, fid);
    let commanderId = authority !== null && persons[authority].active_campaign_id === null
      && !isActiveInfiltrationAgent(state, authority) ? authority : intent.commander_id;
    if (commander.minor) {
      reject(intent, 'commander_minor');
      continue;
    }
    if ((authority !== null && commanderId !== authority)
      || persons[commanderId].active_campaign_id !== null || isActiveInfiltrationAgent(state, commanderId)) {
      const free = freeCommanders(state, fid);
      if (!free.length) {
        reject(intent, 'no_available_commander');
        continue;
      }
      commanderId = free[0];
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
    const launchShares = concentrationShares(state, cfg, fid, intent.origin_region, ctx.month_index);
    const launchCap = cfg.CONCENTRATION === 1
      ? launchShares.reduce((sum, [, v]) => safeInt(sum + v), 0)
      : origin.mobilizable_troops;
    const troops = routeTroops(
      cfg, state.regions, intent.origin_region, intent.target_region,
      Math.min(safeInt(intent.troops_requested), launchCap),
    );
    const supply = Math.min(safeInt(intent.supply_requested), origin.supply_stock);
    ctx.resourceProbe?.({ kind: 'launch_resources', rid: intent.origin_region, target: intent.target_region,
      schedule: intent.scheduled, troops, supply, minTroops: cfg.MIN_INVASION_TROOPS, minSupply: cfg.MIN_LAUNCH_SUPPLY }, state);
    ctx.marginProbe?.({ kind: 'launch_gate', item: 'launch_troops', month: ctx.month_index, faction: fid,
      origin: intent.origin_region, target: intent.target_region, value: troops - cfg.MIN_INVASION_TROOPS });
    ctx.marginProbe?.({ kind: 'launch_gate', item: 'launch_supply', month: ctx.month_index, faction: fid,
      origin: intent.origin_region, target: intent.target_region, value: supply - cfg.MIN_LAUNCH_SUPPLY });
    if (troops < cfg.MIN_INVASION_TROOPS || supply < cfg.MIN_LAUNCH_SUPPLY) {
      reject(intent, 'insufficient_resources');
      continue;
    }

    const record = ctx.emit('invasion_launched', {
      causalLinks: [intent.nominal_cause?.against === holder ? intent.nominal_cause?.incident_id : null],
      campaignId: cid,
      regionId: intent.target_region,
      roles: { attacker: fid, attacker_commander: commanderId },
      preStateRef: {
        origin: intent.origin_region,
        mobilizable_troops: origin.mobilizable_troops,
        supply_stock: origin.supply_stock,
      },
      outcome: { troops, supply, ...scheduledRef(intent) },
    });
    ctx.invasionProbe?.({ kind: 'launch', record }, state);
    const diffs = record.state_diffs;
    // 引き落としは編成プールと同じ順（起点→隣接のID順）・同じ上限で行う（§11-68）。
    // 無効時は起点から全量を引く従来の形になる
    const drawList: [string, number][] = cfg.CONCENTRATION === 1 ? launchShares : [[intent.origin_region, troops]];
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
    ctx.set(diffs, 'regions', intent.origin_region, 'supply_stock', safeInt(origin.supply_stock - supply));
    state.campaigns[cid] = {
      attacker: fid,
      commander: commanderId,
      origin: intent.origin_region,
      target: intent.target_region,
      troops_active: troops,
      supply_carried: supply,
      supply_line_ok: true,
      phase: 'marching',
      contested: false,
      objective_outcome: null,
      launch_month: ctx.month_index,
      last_incident_id: record.incident_id,
    };
    ctx.set(diffs, 'persons', commanderId, 'active_campaign_id', cid);
    reconcileFactionRetainerPressure(ctx, fid, diffs);
    if (!approved.has(intent.target_region)) approved.set(intent.target_region, []);
    approved.get(intent.target_region)!.push(cid);
  }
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
  const minCid = (cids: string[]) => [...cids].sort(compareStr)[0];
  for (const cids of [...byTarget.values()].sort((a, b) => compareStr(minCid(a), minCid(b)))) {
    for (const cid of initiativeOrder(state, cids)) {
      if (state.campaigns[cid].phase === 'marching') resolveMarching(ctx, cid);
    }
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

function resolveMarching(ctx: Context, cid: string): void {
  const { state, config: cfg } = ctx;
  const persons = state.persons;
  const c = state.campaigns[cid];
  const attacker = c.attacker;
  const rid = req(c, 'target');
  const target = req(state.regions, rid);

  let holder = target.occupier !== null ? target.occupier : target.controller;
  if (holder === attacker || (holder !== null && isFriendly(state, attacker, holder))) {
    retreat(ctx, cid, 'retreated', c.last_incident_id, 'aborted_ally_occupied');
    return;
  }

  const record = ctx.emit('battle', { campaignId: cid, regionId: rid, causalLinks: [c.last_incident_id] });
  const battleId = record.incident_id;
  c.last_incident_id = battleId;
  const diffs = record.state_diffs;

  // 1. 守備側の特定
  const occCid = target.occupying_campaign_id;
  let defCommander: string | null = null;
  // 守備側の退路の辺（§11-21）。占領軍だけが入ってきた辺を退路に持つ。本領の守備側は使わない
  let defRouteOrigin: string | null = null;
  let defFaction: string | null;
  let defTroops: number;
  let defHasSupply: boolean;
  let levyAvailable = 0;
  let deployed = 0;
  if (occCid !== null) {
    const occ = req(state.campaigns, occCid);
    defFaction = target.occupier;
    defTroops = occ.troops_active;
    defCommander = occ.commander;
    defHasSupply = occ.supply_carried > 0;
    defRouteOrigin = occ.origin;
  } else {
    defFaction = target.controller;
    if (defFaction !== null && target.supply_stock > 0 && target.mobilizable_troops > 0) {
      levyAvailable = expectedLevy(cfg, target);
      deployed = floorDiv(levyAvailable * cfg.DEFENDER_IMMEDIATE_LEVY_PERCENT, 100);
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', safeInt(target.mobilizable_troops - deployed));
      ctx.set(diffs, 'regions', rid, 'garrison', safeInt(target.garrison + deployed));
    }
    defTroops = target.garrison;
    defHasSupply = target.supply_stock > 0;
    if (defTroops > 0 && defFaction !== null) {
      if (target.supply_stock > 0) {
        const used = Math.min(target.supply_stock,
          Math.max(1, floorDiv(defTroops * cfg.SUPPLY_PER_100_TROOPS, 100)));
        ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(target.supply_stock - used));
      }
      defCommander = expectedDefender(state, cfg, defFaction, defTroops);
    }
  }

  record.roles = {
    attacker, defender: defFaction,
    attacker_commander: c.commander, defender_commander: defCommander,
  };
  // 交戦の関係化（§11-60、Issue #178 の 1a）: 関係が未設定の組にだけ hostile を立てる。
  // 既存の war・alliance・subordinate・truce は一切変えない（上書きすると前線抑制や従属が壊れる）。
  // 敵対は反復から生まれる（Issue #183）: 窓の内に MIN_BATTLES 回交戦した組に限る。
  // 1回だけの移行期の交戦（松平×織田 1560-11）で立てると、翌月に成立する同盟が潰れる
  if (cfg.BATTLE_HOSTILE_DERIVATION > 0 && defFaction !== null && defFaction !== attacker
    && repertoire.relationKind(state, attacker, defFaction) === null) {
    const since = ctx.month_index - cfg.BATTLE_HOSTILE_WINDOW_MONTHS;
    const battles = ctx.chronicle.filter((e) => e.kind === 'battle' && e.month_index > since
      && ((e.roles.attacker === attacker && e.roles.defender === defFaction)
        || (e.roles.attacker === defFaction && e.roles.defender === attacker))).length;
    if (battles >= cfg.BATTLE_HOSTILE_MIN_BATTLES) {
      repertoire.setPairRelation(ctx, diffs, attacker, defFaction, 'hostile');
    }
  }
  // 友好度の蓄積（§11-70、Issue #201 第1段）: 交戦で下がり、守備側と交戦したことのある
  // 第三者とは「共通の敵」を持つとして上がる。判断への効果はまだ持たない。
  if (cfg.AFFINITY_ENABLED === 1 && defFaction !== null && defFaction !== attacker) {
    repertoire.addAffinity(ctx, diffs, attacker, defFaction, -cfg.AFFINITY_BATTLE_LOSS);
    const since = ctx.month_index - cfg.AFFINITY_COMMON_ENEMY_WINDOW_MONTHS;
    const partners = new Set<string>();
    for (const e of ctx.chronicle) {
      if (e.kind !== 'battle' || e.month_index <= since) continue;
      const ea = e.roles.attacker;
      const ed = e.roles.defender;
      if (ea === defFaction && typeof ed === 'string' && ed !== attacker && ed !== defFaction) partners.add(ed);
      if (ed === defFaction && typeof ea === 'string' && ea !== attacker && ea !== defFaction) partners.add(ea);
    }
    for (const b of partners) repertoire.addAffinity(ctx, diffs, attacker, b, cfg.AFFINITY_COMMON_ENEMY_GAIN);
  }
  record.pre_state_ref = {
    attacker_troops: c.troops_active, defender_troops: defTroops,
    controller: target.controller, occupier: target.occupier,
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

    const originId = req(c, 'origin');
    const origin = req(state.regions, originId);
    ctx.set(diffs, 'campaigns', cid, 'troops_active', safeInt(atkInitial - atkLosses));
    ctx.set(diffs, 'regions', originId, 'population', Math.max(0, safeInt(origin.population - atkLosses)));
    if (occCid !== null) {
      const home = req(state.campaigns[occCid], 'origin');
      ctx.set(diffs, 'campaigns', occCid, 'troops_active', safeInt(defTroops - defLosses));
      ctx.set(diffs, 'regions', home, 'population',
        Math.max(0, safeInt(req(state.regions, home).population - defLosses)));
    } else {
      ctx.set(diffs, 'regions', rid, 'garrison', safeInt(defTroops - defLosses));
      ctx.set(diffs, 'regions', rid, 'population', Math.max(0, safeInt(target.population - defLosses)));
    }
    // 敗死の後始末で兵が戻る前の値を、占領判定に使う
    defenderRemaining = safeInt(defTroops - defLosses);
    ctx.set(diffs, 'regions', rid, 'devastation',
      Math.min(100, safeInt(target.devastation + cfg.BATTLE_DEVASTATION)));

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
    const loyaltySides: [string, string[], boolean][] = !decided ? [] : [
      [attacker, membersOf(state, attacker), battleOutcome === 'attacker_victory'],
      ...(defFaction === null ? [] : [
        [defFaction, membersOf(state, defFaction), battleOutcome === 'defender_victory'] as [string, string[], boolean],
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
    for (const [fid, members, won] of loyaltySides) applyBattleLoyalty(ctx, diffs, fid, members, won, battleId);
  }

  // 6. 戦略目的の判定（戦闘中の断絶による持ち主変化を反映するため holder を取り直す）
  holder = target.occupier !== null ? target.occupier : target.controller;
  const liberation = target.controller === attacker;
  let objective: string;
  if (c.phase === 'aborted') objective = 'aborted_commander_died';
  else if (battleOutcome === 'stalemate') objective = 'stalemate_withdrawal';
  else if (battleOutcome === 'defender_victory') objective = 'repulsed';
  else if (defenderRemaining > cfg.MAX_RESIDUAL_GARRISON_FOR_OCCUPATION) objective = 'failed_garrison_held';
  else if (c.troops_active < cfg.MIN_OCCUPATION_GARRISON || c.supply_carried < cfg.MIN_OCCUPATION_SUPPLY) {
    objective = 'failed_insufficient_force_or_supply';
  } else if (liberation) objective = 'liberated';
  else if (holder !== null && isFriendly(state, attacker, holder)) objective = 'aborted_ally_occupied';
  else objective = 'occupied';
  const succeeded = objective === 'occupied' || objective === 'liberated';
  // 目的失敗の疲弊（Issue #178 候補A'）: 野戦勝利でも占領に失敗した攻めは、攻める側にも疲弊が付く。
  // 敗北（repulsed）・引き分けは既に敗者側の疲弊が付いているので対象外。量は設定値（既定0=無効）で、
  // 有効時は DEFEAT_EXHAUSTION_GAIN と同量を想定する。作戦終了の疲弊（closeCampaign）とは別に積む
  if (cfg.FAILED_OBJECTIVE_EXHAUSTION > 0
    && (objective === 'failed_garrison_held' || objective === 'failed_insufficient_force_or_supply')) {
    ctx.set(diffs, 'factions', attacker, 'exhaustion',
      Math.min(100, safeInt(req(state.factions, attacker).exhaustion + cfg.FAILED_OBJECTIVE_EXHAUSTION)));
  }
  // 占領の3条件は、攻撃側が勝ち作戦が続いている場合だけ判定される
  if (ctx.marginProbe && c.phase !== 'aborted' && battleOutcome === 'attacker_victory') {
    const at = { kind: 'occupation' as const, month: ctx.month_index, faction: attacker, target: rid, campaign: cid };
    ctx.marginProbe({ ...at, item: 'residual_garrison', value: cfg.MAX_RESIDUAL_GARRISON_FOR_OCCUPATION - defenderRemaining });
    ctx.marginProbe({ ...at, item: 'occupation_troops', value: c.troops_active - cfg.MIN_OCCUPATION_GARRISON });
    ctx.marginProbe({ ...at, item: 'occupation_supply', value: c.supply_carried - cfg.MIN_OCCUPATION_SUPPLY });
  }
  c.objective_outcome = objective;
  record.outcome = {
    battle_outcome: battleOutcome, objective_outcome: objective,
    attacker_losses: atkLosses, defender_losses: defLosses,
  };

  // 手段の失敗（§11-76）。占領解除より前に書き、相手が替われば続く set() が消す。
  // 奪回の失敗と、戦闘中に持ち主が替わった相手は記録しない
  const defenseFailed = ['repulsed', 'stalemate_withdrawal', 'failed_garrison_held'].includes(objective)
    || (objective === 'aborted_commander_died' && battleOutcome === 'defender_victory');
  if ((defenseFailed || objective === 'failed_insufficient_force_or_supply') && !liberation && holder === defFaction) {
    recordMeansFailure(ctx, {
      faction: attacker, means: 'invasion', target_kind: 'region', target: rid, against: defFaction,
      cause: defenseFailed ? 'defense' : 'other',
    });
  }

  // 先客の占領軍: 追い落とされたか、守りきれない兵数なら撤退
  if (occCid !== null && state.campaigns[occCid].phase === 'occupying') {
    if (succeeded || state.campaigns[occCid].troops_active < cfg.MIN_OCCUPATION_GARRISON) {
      clearOccupation(ctx, diffs, rid);
      retreat(ctx, occCid, 'retreated', battleId);
    }
  }

  if (objective === 'occupied') {
    ctx.set(diffs, 'regions', rid, 'occupier', attacker);
    ctx.set(diffs, 'regions', rid, 'occupying_campaign_id', cid);
    ctx.set(diffs, 'regions', rid, 'occupation_months', 1);
    ctx.set(diffs, 'campaigns', cid, 'phase', 'occupying');
    repertoire.reconcileInfiltrations(ctx, battleId);
  } else if (objective === 'liberated') {
    ctx.set(diffs, 'regions', rid, 'garrison', safeInt(target.garrison + c.troops_active));
    ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(target.supply_stock + c.supply_carried));
    closeCampaign(ctx, diffs, cid, 'completed');
  } else if (c.phase === 'marching') {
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
  for (const rid of sortedKeys(regions)) {
    const r = regions[rid];
    const fid = r.controller;
    if (fid === null || r.occupier !== null) continue;
    const { populationFloor, threatFloor, floor } = reserveFloor(state, cfg, rid);
    const amount = Math.min(cfg.MAX_MONTHLY_GARRISON_REINFORCE, Math.max(0, safeInt(r.garrison - floor)));
    ctx.resourceProbe?.({ kind: 'reserve_release', rid, populationFloor, threatFloor, floor, amount }, state);
    if (amount > 0) moves.push([r, amount]);
  }
  for (const [r, amount] of moves) {
    r.garrison = safeInt(r.garrison - amount);
    r.mobilizable_troops = safeInt(r.mobilizable_troops + amount);
  }
}
