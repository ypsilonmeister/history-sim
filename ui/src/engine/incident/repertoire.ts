import { nominal, rebellionBase, factionPower, share, clearNominal } from './authority.ts';
import { afterConquest } from './succession.ts';
/**
 * E4 の行動レパートリー: 調略・離反・同盟打診・浸透（engine/incident/repertoire.py の移植）。
 *
 * evaluateIntents は状態を読むだけで、書き込みは resolve* が最新状態を
 * 再検証してから行う（§11-5）。数値はすべて IncidentConfig の仮値。
 */
import { abortCampaign, clearOccupation, closeCampaign, disperse } from './forces.ts';
import * as lineage from './lineage.ts';
import { applyGrudge, isCloseKin, isHeirCandidate, isSlighted, membersOf } from './loyalty.ts';
import {
  warGrievance, derivedRequest, invasionMotives, isUnmotivated, relationKind, isMutualPeace, hasRecentReason,
  seatOf, setPairRelation, samePair, acceptPatron, recordSeatResistance, remembersSeatResistance,
} from './relations.ts';
import type { Context, Rng } from './context.ts';
import type { AllianceTerms, DecisionProbeEvent } from './probes.ts';
import {
  distributeFaction, killPerson, markHeadChange, recordAuthorityTransfer, resolveDeathsAndSuccession, retireFaction,
} from './succession.ts';
import { reconcileAbdication, abortInfiltration, adjacentToOwn, reconcileInfiltrations } from './reconcile.ts';
import { recordMeansFailure } from './meansFailures.ts';
import { edgeClosed, isClosedIsolated, isClosedVacancy } from './terrain.ts';
import { compareStr, compareTuple, floorDiv, req, safeInt, sortedKeys } from './pycompat.ts';
import {
  ACTIVE_PHASES, activeCampaigns, activeInfiltrations, cached, factionTotalTroops, isActiveInfiltrationAgent, isCollapsed,
  isAdrift, isFactionHead, isFriendly, heldByStubFront, hasMarchedOn,
  isNominalHouse, isStub, loyaltyOf, isNonAgentRole, personsOfFaction, regionsOfFaction,
  sortedFactionIds, sortedPersonIds, sortedRegionIds, validateInvariants,
  effectiveAuthority, latestLeadershipChange, withReadCache,
} from './state.ts';
import type {
  AllianceProposalIntent, ConfigValues, DefectionIntent, Faction, Incident, Infiltration,
  InfiltrationIntent, IntrigueIntent, InvasionIntent, Membership, MutualPeaceMeta, RebellionIntent, RepertoireIntent, RngTrace, State,
  StateDiff, VassalIndependenceIntent,
} from './types.ts';

const ENEMY_KINDS: readonly (string | null)[] = ['war', 'hostile'];
// 同盟の評価式の加減点
const COMMON_ENEMY_BONUS = 40;
const ADJACENT_THREAT_BONUS = 20;
const HOSTILE_PENALTY = 50;

// ---------------------------------------------------------------- 共通ヘルパ

function rngDelta(rng: Rng, amplitude: number, purpose: string, scopeId: string, divisor: number,
  traces: RngTrace[] | null = null): number {
  if (!amplitude) return 0;
  const [roll, trace] = rng.roll(purpose, scopeId);
  traces?.push(trace);
  // floor((roll - 500) * amplitude / divisor)。大きい振幅で積があふれないよう、振幅を商と余りに分ける
  const centered = roll - 500;
  const rest = amplitude % divisor;
  return safeInt(centered * ((amplitude - rest) / divisor) + floorDiv(centered * rest, divisor));
}

/** 無主地・摂政中・当主死亡では代替値を返す。 */
export function headStat(cfg: ConfigValues, state: State, fid: string | null, stat: string): number {
  if (fid !== null && Object.hasOwn(state.factions, fid)) {
    const head = req(state.factions[fid], 'head');
    if (head !== null && req(req(state.persons, head), 'alive')) {
      return req(req(state.persons[head], 'stats'), stat);
    }
  }
  return cfg.REGENCY_DEFAULT_STAT;
}

const isHostile = (state: State, a: string, b: string) => relationKind(state, a, b) === 'hostile';

/** 友好度（§11-70、Issue #201 第1段）のペアキー。 */
export function affinityKey(a: string, b: string): string {
  return [a, b].sort(compareStr).join('|');
}

export function affinityOf(state: State, a: string, b: string): number {
  return state.affinities?.[affinityKey(a, b)] ?? 0;
}

/**
 * 友好度を出来事から動かす（§11-70）。−100〜+100 に丸める。
 * diffs があれば変化を記録し、null なら月次の漂移として静かに動かす。
 */
export function addAffinity(ctx: Context, diffs: StateDiff[] | null, a: string, b: string, delta: number): void {
  if (ctx.config.AFFINITY_ENABLED !== 1 || a === b || delta === 0) return;
  const key = affinityKey(a, b);
  const cur = affinityOf(ctx.state, a, b);
  const next = Math.max(-100, Math.min(100, safeInt(cur + delta)));
  if (next === cur) return;
  (ctx.state.affinities ??= {})[key] = next;
  if (diffs) diffs.push({ path: `affinities.${key}`, before: cur, after: next });
}

/** 同盟の成立で友好度を下限まで引き上げる（§11-70）。 */
export function raiseAffinityFloor(ctx: Context, diffs: StateDiff[] | null, a: string, b: string, floor: number): void {
  const cur = affinityOf(ctx.state, a, b);
  if (cur < floor) addAffinity(ctx, diffs, a, b, floor - cur);
}

/**
 * 友好度の月次の漂移（§11-70）: 減衰と「背中合わせ」の蓄積。
 * 背中合わせ = 隣接し、直近の窓で互いに交戦しておらず、双方が第三者と戦争・敵対中のペア。
 * 背中合わせのペアは減衰しない（純増 +GAIN/月）。それ以外は 0 へ向けて DECAY/月 戻る。
 */
export function advanceAffinity(ctx: Context): void {
  const { state, config: cfg } = ctx;
  if (cfg.AFFINITY_ENABLED !== 1) return;
  const since = ctx.month_index - cfg.AFFINITY_BACK_TO_BACK_WINDOW_MONTHS;
  const battled = new Set<string>();
  for (const { attacker: ea, defender: ed } of ctx.battlesSince(since)) {
    if (ea !== ed) battled.add(affinityKey(ea, ed));
  }
  const embattled = new Set<string>();
  for (const rel of state.relations) {
    if (rel.kind === 'war' || rel.kind === 'hostile') {
      embattled.add(rel.between[0]);
      embattled.add(rel.between[1]);
    }
  }
  const backToBack = new Set<string>();
  for (const r of Object.values(state.regions)) {
    if (!r.controller) continue;
    for (const n of r.neighbors ?? []) {
      const other = state.regions[n]?.controller;
      if (!other || other === r.controller) continue;
      const key = affinityKey(r.controller, other);
      if (battled.has(key)) continue;
      const [a, b] = key.split('|');
      const own = relationKind(state, a, b);
      if (own === 'war' || own === 'hostile') continue;
      if (embattled.has(a) && embattled.has(b)) backToBack.add(key);
    }
  }
  for (const key of backToBack) {
    const [a, b] = key.split('|');
    addAffinity(ctx, null, a, b, cfg.AFFINITY_BACK_TO_BACK_GAIN);
  }
  if (state.affinities) {
    for (const key of Object.keys(state.affinities)) {
      if (backToBack.has(key)) continue;
      const cur = state.affinities[key];
      const [a, b] = key.split('|');
      if (cur > 0) addAffinity(ctx, null, a, b, -Math.min(cfg.AFFINITY_DECAY, cur));
      else if (cur < 0) addAffinity(ctx, null, a, b, Math.min(cfg.AFFINITY_DECAY, -cur));
    }
  }
}

/** 相手の支配・占領地域へ向けて進軍中または占領中の作戦 ID。 */
function campaignsBetween(state: State, a: string, b: string): string[] {
  const found: string[] = [];
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.phase === 'retreating' || (c.attacker !== a && c.attacker !== b)) continue;
    const other = c.attacker === a ? b : a;
    const r = req(state.regions, req(c, 'target'));
    if (r.controller === other || r.occupier === other) found.push(cid);
  }
  return found;
}

export function abortCampaignsBetween(ctx: Context, a: string, b: string, cause: string,
  objective = 'aborted_alliance_formed'): void {
  for (const cid of campaignsBetween(ctx.state, a, b)) abortCampaign(ctx, cid, cause, objective);
}

/** 勢力が自分の意思で動ける: 存続・active・成人の当主が生存。 */
export function canAct(state: State, fid: string): boolean {
  const f = req(state.factions, fid);
  if (isNominalHouse(state,fid)) return false;
  if (!(req(f, 'exists') && req(f, 'status') === 'active' && req(f, 'head') !== null)) return false;
  const head = req(state.persons, f.head!);
  return req(head, 'alive') && !head.minor;
}

function isFreeAgent(state: State, pid: string, fid: string, excludeWife = false): boolean {
  const p = req(state.persons, pid);
  return req(p, 'alive') && p.faction === fid && !p.minor && !isNonAgentRole(req(p, 'role'), excludeWife)
    && !isFactionHead(state, pid) && p.active_campaign_id === null && !isActiveInfiltrationAgent(state, pid);
}

export function setLoyalty(ctx: Context, diffs: StateDiff[], pid: string, value: number): void {
  const stats = req(req(ctx.state.persons, pid), 'stats');
  const before = Object.hasOwn(stats, 'loyalty') ? stats.loyalty : null;
  if (before !== value) {
    stats.loyalty = value;
    diffs.push({ path: `persons.${pid}.stats.loyalty`, before, after: value });
  }
}

function reject(ctx: Context, kind: string, reason: string, roles: Incident['roles'],
  regionId: string | null = null): void {
  ctx.emit('intent_rejected', { regionId, roles, outcome: { kind, reason } });
}

// ---------------------------------------------------------------- 浸透の維持

/** read: infiltrations, factions / write: factions.treasury_supply, infiltrations.phase */
export function advanceInfiltrationUpkeep(ctx: Context): void {
  const cost = ctx.config.INFILTRATION_MONTHLY_SUPPLY;
  for (const [iid, i] of activeInfiltrations(ctx.state)) {
    const faction = req(ctx.state.factions, i.actor);
    if (faction.treasury_supply >= cost) faction.treasury_supply = safeInt(faction.treasury_supply - cost);
    else abortInfiltration(ctx, iid, 'insufficient_supply');
  }
}

// ---------------------------------------------------------------- Stage 2

export interface PlanCandidate {
  kind: 'faction' | 'person' | 'region';
  target: string;
  score: number;
}

/** 1勢力・1手段の採点。選んで命令にするのは issue。 */
export interface MeansPlan {
  kind: 'alliance' | 'intrigue' | 'infiltration';
  actor: string;
  threshold: number;
  gate?: string;
  /** 工作員のID（浸透だけ。ほかは空）。 */
  agent: string;
  /** 既存の点の順。 */
  ranked: PlanCandidate[];
  /** 同盟の提案側の規則（§11-86）で外した候補の数。規則が有効なときだけ持つ。 */
  excluded?: DecisionProbeEvent['excluded'];
  intent: (c: PlanCandidate) => RepertoireIntent;
}

export interface PlanIssue {
  chosen: PlanCandidate | null;
  compared?: 'outbid' | 'not_worth';
}

const defaultIssue = (plan: MeansPlan): PlanIssue =>
  ({ chosen: plan.ranked.length && plan.ranked[0].score >= plan.threshold ? plan.ranked[0] : null });

const gated = (kind: MeansPlan['kind'], actor: string, threshold: number, gate: string): MeansPlan =>
  ({ kind, actor, threshold, gate, agent: '', ranked: [], intent: () => { throw new Error('gated plan'); } });

/** 命令を作り、計測（Issue #227）を1件出す。 */
function issue(plan: MeansPlan, month: number, { chosen, compared }: PlanIssue,
  probe?: Context['decisionProbe']): RepertoireIntent | null {
  const { kind, actor, threshold, gate, ranked, excluded } = plan;
  if (probe) {
    const shown = chosen ?? ranked[0];
    const second = shown === ranked[0] ? ranked[1]?.score : undefined;
    probe(gate ? { kind, month, actor, candidates: 0, threshold, selected: false, gate } : {
      kind, month, actor, candidates: ranked.length,
      ...(shown ? { targetKind: shown.kind, target: shown.target, score: shown.score } : {}),
      ...(second !== undefined ? { secondScore: second } : {}),
      threshold, selected: chosen !== null,
      ...(shown ? {} : { gate: 'no_candidates' }),
      ...(compared ? { compared } : {}),
      ...(excluded ? { excluded: { ...excluded } } : {}),
    });
  }
  return chosen && plan.intent(chosen);
}

/**
 * read: 月次の判断用スナップショット / write: なし。
 * 渡された状態を書き換えず、戻り値と計測フックに渡す値は状態とオブジェクトを共有しない（§11-77）。
 * compare があれば、同盟・調略・浸透の採点を渡して出す命令を受け取る（§11-76）。
 */
export function evaluateIntents(snapshot: State, cfg: ConfigValues, rng: Rng, amplitude: number,
  month: number, probe?: Context['decisionProbe'],
  compare?: (fid: string, plans: MeansPlan[]) => Map<MeansPlan['kind'], PlanIssue>): RepertoireIntent[] {
  const intents: RepertoireIntent[] = [];
  for (const fid of sortedFactionIds(snapshot)) {
    if (isStub(snapshot, fid) || !canAct(snapshot, fid)) continue;
    // 乱数の消費順は 同盟 → 調略 → 浸透
    const plans = [
      proposeAlliance(snapshot, cfg, rng, amplitude, fid, month),
      planIntrigue(snapshot, cfg, rng, amplitude, fid, month),
      planInfiltration(snapshot, cfg, rng, amplitude, fid, month),
    ];
    const issues = compare?.(fid, plans);
    for (const intent of [
      ...plans.map((plan) => issue(plan, month, issues?.get(plan.kind) ?? defaultIssue(plan), probe)),
      planVassalIndependence(snapshot, cfg, fid, month),
    ]) {
      if (intent) intents.push(intent);
    }
  }
  for (const pid of sortedPersonIds(snapshot)) {
    if (isStub(snapshot, snapshot.persons[pid].faction) || isNominalHouse(snapshot,snapshot.persons[pid].faction)) continue;
    // 謀反に立つ人物は、その月は外へ出ない
    const intent = planRebellion(snapshot, cfg, pid) ?? planDefection(snapshot, cfg, pid);
    if (intent) intents.push(intent);
  }
  return intents;
}

function enemiesOf(state: State, fid: string): string[] {
  return cached(state, 'hostile', fid, () => Object.keys(state.factions).filter(
    (other) => other !== fid && state.factions[other].exists && ENEMY_KINDS.includes(relationKind(state, fid, other))));
}

/** a から見た [b との共通の強敵がいる, 隣接する敵の合計が自軍を上回る]。 */
function strategicMotives(state: State, a: string, b: string): [boolean, boolean] {
  const troops = (fid: string) => factionTotalTroops(state, fid);
  const own = troops(a);
  const enemies = enemiesOf(state, a);
  const theirs = new Set(enemiesOf(state, b));
  const common = enemies.some((e) => theirs.has(e) && e !== a && e !== b && troops(e) > own);
  const adjacent = cached(state, 'adjacent', a, () => {
    const regions = state.regions;
    const found = new Set<string | null>();
    for (const [, r] of regionsOfFaction(state, a)) {
      for (const n of req(r, 'neighbors')) found.add(req(regions, n).controller);
    }
    return found;
  });
  let total = 0;
  for (const e of enemies) {
    if (adjacent.has(e)) total = safeInt(total + troops(e));
  }
  return [common, total > own];
}

/** a から見た b との同盟の点と内訳。 */
export function allianceTerms(state: State, cfg: ConfigValues, a: string, b: string,
  stat: (name: string) => number = (name) => headStat(cfg, state, a, name)): AllianceTerms {
  const [common, adjacent] = strategicMotives(state, a, b);
  const politics = stat('politics');
  const hostile = isHostile(state, a, b);
  const ambition = stat('ambition');
  const score = safeInt(politics
    + (common ? COMMON_ENEMY_BONUS : 0)
    + (adjacent ? ADJACENT_THREAT_BONUS : 0)
    - floorDiv(ambition, 4)
    - (hostile ? HOSTILE_PENALTY : 0));
  return { politics, ambition, common_enemy: common, adjacent_threat: adjacent, hostile, score };
}

export const allianceScore = (state: State, cfg: ConfigValues, a: string, b: string): number =>
  allianceTerms(state, cfg, a, b).score;

/** a の人柄を代替値にした承諾点。公に見える関係と兵力だけから出す（§11-76 の見込み）。 */
export const publicAllianceScore = (state: State, cfg: ConfigValues, a: string, b: string): number =>
  allianceTerms(state, cfg, a, b, () => cfg.REGENCY_DEFAULT_STAT).score;

const best = <T extends (number | string)[]>(candidates: T[]): T | null =>
  (candidates.length ? [...candidates].sort(compareTuple)[0] : null);

/** 自立して間もない勢力は、まだ同盟を結ばない。 */
function isSettling(state: State, cfg: ConfigValues, fid: string, month: number): boolean {
  const since = req(state.factions, fid).independent_since_month ?? null;
  return since !== null && month - since < cfg.DIPLOMACY_SETTLE_MONTHS;
}

/** 断られた相手に、断られたときより事情が良くなっていないか（§11-86）。 */
function stillRefused(state: State, a: string, b: string): boolean {
  const past = state.alliance_refusals?.find((r) => r.proposer === a && r.target === b);
  if (!past || state.factions[b].head !== past.target_head) return false;
  const [common, adjacent] = strategicMotives(state, b, a);
  return !(common && !past.common_enemy) && !(adjacent && !past.adjacent_threat)
    && !(past.hostile && !isHostile(state, a, b));
}

/** 相手が断った提案の、判定時の相手の事情を (提案者, 相手) ごとに1件残す。 */
function rememberRefusal(state: State, proposer: string, target: string, terms: AllianceTerms): void {
  const { common_enemy, adjacent_threat, hostile } = terms;
  state.alliance_refusals = [
    ...(state.alliance_refusals ?? []).filter((r) => r.proposer !== proposer || r.target !== target),
    { proposer, target, target_head: state.factions[target].head!, common_enemy, adjacent_threat, hostile },
  ];
}

function proposeAlliance(state: State, cfg: ConfigValues, rng: Rng, amplitude: number, a: string, month: number): MeansPlan {
  if (isSettling(state, cfg, a, month) || isCollapsed(state, a)) {
    return gated('alliance', a, cfg.ALLIANCE_PROPOSE_THRESHOLD,
      isSettling(state, cfg, a, month) ? 'settling' : 'collapsed');
  }
  const candidates: [number, string][] = [];
  const mutual = cfg.ALLIANCE_MUTUAL_MOTIVE === 1;
  const remembers = cfg.ALLIANCE_REFUSAL_MEMORY === 1;
  const excluded = { no_motive: 0, refused: 0 };
  for (const b of sortedFactionIds(state)) {
    if (b === a || isStub(state, b) || !canAct(state, b) || isCollapsed(state, b)
      || (isFriendly(state, a, b) && !(cfg.MUTUAL_PEACE === 1 && isMutualPeace(state, a, b))) || relationKind(state, a, b) === 'war'
      || campaignsBetween(state, a, b).length || !strategicMotives(state, a, b).some(Boolean)) continue;
    const score = safeInt(allianceScore(state, cfg, a, b)
      + rngDelta(rng, amplitude, 'alliance_decision', `${a}:${b}`, 5000));
    // 乱数を引いた後に外す。外れた候補が後で戻ったときの通し番号を、規則がない場合とそろえる（§11-86）
    if (mutual && !strategicMotives(state, b, a).some(Boolean)) excluded.no_motive++;
    else if (remembers && stillRefused(state, a, b)) excluded.refused++;
    else candidates.push([safeInt(-score), b]);
  }
  return {
    kind: 'alliance', actor: a, threshold: cfg.ALLIANCE_PROPOSE_THRESHOLD, agent: '',
    ...(mutual || remembers ? { excluded } : {}),
    ranked: [...candidates].sort(compareTuple).map(([score, b]) =>
      ({ kind: 'faction', target: b, score: safeInt(-score) })),
    intent: (c) => ({
      kind: 'alliance', proposer_id: a, deciding_head_id: state.factions[a].head!, target_id: c.target,
      priority_score: c.score,
    }),
  };
}

function planIntrigue(state: State, cfg: ConfigValues, rng: Rng, amplitude: number, actor: string, month:number): MeansPlan {
  const faction = state.factions[actor];
  if (faction.treasury_supply < cfg.INTRIGUE_MIN_TREASURY || faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT) {
    return gated('intrigue', actor, cfg.INTRIGUE_THRESHOLD,
      faction.treasury_supply < cfg.INTRIGUE_MIN_TREASURY ? 'insufficient_treasury' : 'exhaustion');
  }
  const intellect = headStat(cfg, state, actor, 'intellect');
  const candidates: [number, 'person' | 'region', string][] = [];

  const consider = (kind: 'person' | 'region', targetId: string, base: number) => {
    const score = safeInt(base
      + rngDelta(rng, amplitude, 'intrigue_decision', `${actor}:${kind}:${targetId}`, 5000));
    candidates.push([safeInt(-score), kind, targetId]);
  };

  for (const pid of cached(state, 'intrigueTargets', '',
    () => sortedKeys(state.persons).filter((id) => intrigueTargetBaseOk(state, id)))) {
    const p = state.persons[pid];
    if (p.faction !== actor && !isFriendly(state, actor, p.faction!) && intriguePersonGateOk(state, cfg, actor, p.faction) && loyaltyOf(p) <= cfg.INTRIGUE_MAX_TARGET_LOYALTY
      && !(cfg.INTRIGUE_SUBVERTED_EXCLUSION > 0 && loyaltyOf(p) <= cfg.DEFECTION_LOYALTY_THRESHOLD)) {
      consider('person', pid, safeInt(intellect + (cfg.INTRIGUE_MAX_TARGET_LOYALTY - loyaltyOf(p)) * 2
        - floorDiv(req(p.stats, 'intellect'), 2)
        - floorDiv(headStat(cfg, state, p.faction, 'intellect'), 2)));
    }
  }
  const infiltrated = new Set(
    activeInfiltrations(state).filter(([, i]) => i.actor === actor).map(([, i]) => i.target_region));
  for (const rid of [...infiltrated].sort(compareStr)) {
    if (intrigueRegionOk(state, actor, rid)) {
      const r = state.regions[rid];
      consider('region', rid, safeInt(intellect + r.devastation + 30 + nominal(state,cfg,month,actor,r.controller).score
        - floorDiv(headStat(cfg, state, r.controller, 'intellect'), 2)));
    }
  }

  return {
    kind: 'intrigue', actor, threshold: cfg.INTRIGUE_THRESHOLD, agent: '',
    ranked: [...candidates].sort(compareTuple).map(([score, kind, target]) =>
      ({ kind, target, score: safeInt(-score) })),
    intent: (c) => ({
      kind: 'intrigue', actor_id: actor, deciding_head_id: faction.head!,
      target_kind: c.kind as 'person' | 'region', target_id: c.target, priority_score: c.score,
    }),
  };
}

/** 調略の守りの値。解決（resolveIntrigues）と手段の見込みで共有する。 */
export function intrigueDefense(state: State, cfg: ConfigValues, kind: 'person' | 'region', targetId: string): number {
  if (kind === 'person') {
    const p = req(state.persons, targetId);
    return floorDiv(safeInt(loyaltyOf(p) + req(p.stats, 'intellect') + headStat(cfg, state, p.faction, 'intellect')), 3);
  }
  const region = req(state.regions, targetId);
  return floorDiv(safeInt(headStat(cfg, state, region.controller, 'intellect')
    + Math.min(100, floorDiv(region.garrison, 5))), 2);
}


/** 人物調略の門（0:なし / 1:隣接 / 2:敵対・交戦 / 3:隣接または敵対 / 4:隣接かつ敵対）。 */
function intriguePersonGateOk(state: State, cfg: ConfigValues, actor: string, target: string | null): boolean {
  const mode = cfg.INTRIGUE_PERSON_GATE;
  if (mode === 0) return true;
  if (!target) return false;
  const adj = adjacentFactionSet(state, actor).has(target);
  const enemy = ENEMY_KINDS.includes(relationKind(state, actor, target));
  if (mode === 1) return adj;
  if (mode === 2) return enemy;
  if (mode === 3) return adj || enemy;
  if (mode === 4) return adj && enemy;
  return true;
}
function intriguePersonOk(state: State, cfg: ConfigValues, actor: string, pid: string): boolean {
  const p = req(state.persons, pid);
  const fid = p.faction;
  // 離反可能域まで落ちた人物は既に寝返っているも同然で、調略の対象にしない（§11-61）。
  // 計画時だけでなく解決時にも見るため、同月の重なり（最初の成功で閾値を割った後の追随）も止まる
  if (cfg.INTRIGUE_SUBVERTED_EXCLUSION > 0 && loyaltyOf(p) <= cfg.DEFECTION_LOYALTY_THRESHOLD) return false;
  return intrigueTargetBaseOk(state, pid) && fid !== actor && !isFriendly(state, actor, fid!) && intriguePersonGateOk(state, cfg, actor, fid);
}

/** 調略の相手になりうる人物の条件のうち、仕掛ける側に依らない部分。 */
function intrigueTargetBaseOk(state: State, pid: string): boolean {
  const p = req(state.persons, pid);
  const fid = p.faction;
  return req(p, 'alive') && !p.minor && !isFactionHead(state, pid) && fid !== null
    && req(state.factions, fid).exists && !isNominalHouse(state,fid) && !isStub(state, fid);
}

function intrigueRegionOk(state: State, actor: string, rid: string): boolean {
  const r = req(state.regions, rid);
  const holder = r.controller;
  return holder !== actor && !isStub(state, holder) && r.occupier === null
    && (holder === null || !isFriendly(state, actor, holder))
    && activeInfiltrations(state).some(([, i]) => i.actor === actor && i.target_region === rid);
}

/** 名分の相手には寄寓した家が、それ以外では家中をまとめた寄寓先が保護を約束する。 */
export function infiltrationAuthority(state: State, cfg: ConfigValues, month: number, actor: string, target: string | null) {
  const term = nominal(state, cfg, month, actor, target);
  if (!target || term.kind !== 'house_absorbed') return term.score;
  if (!term.cause && Object.keys(state.persons).some((pid) =>
    state.persons[pid].faction === actor && isHeirCandidate(state, actor, pid)
    && rebellionBase(state, cfg, actor, pid) !== null)) return term.score;
  const ratio = share(factionPower(state, actor), factionPower(state, target));
  return term.score + Math.max(0, (ratio ?? 0) - 50);
}

/**
 * 内応の評価に足す動機の点。記録の動機（要請・名分、`state.invasion_motives`）は
 * INFILTRATION_MOTIVE が 1 のときに侵攻と同じ点を足し（§11-54）、状態から導く要請（§11-57）は
 * DERIVED_REQUEST_POINTS が 0 でないときに足す。
 * read: invasion_motives, factions, relations
 */
export function infiltrationMotive(state: State, cfg: ConfigValues, month: number, actor: string,
  holder: string | null, rid: string): number {
  const derived = derivedRequest(state, cfg, actor, holder, rid);
  if (cfg.INFILTRATION_MOTIVE !== 1) return derived;
  const { request, justification } = invasionMotives(state, cfg, month, actor, holder, rid);
  return safeInt(derived + request + justification);
}

/** 理由のない浸透から引く点（§11-100）。 */
function unmotivatedInfiltration(state: State, cfg: ConfigValues, month: number, actor: string, rid: string): number {
  if (cfg.UNMOTIVATED_INFILTRATION_PENALTY === 0) return 0;
  const holder = state.regions[rid].controller;
  const motive = safeInt(infiltrationMotive(state, cfg, month, actor, holder, rid)
    + nominal(state, cfg, month, actor, holder).score);
  return isUnmotivated(state, cfg, month, actor, holder, rid, motive) ? cfg.UNMOTIVATED_INFILTRATION_PENALTY : 0;
}

/** 本領抵抗の経験はこの地域の交戦加点だけに効く。ほかの動機や実行条件には触れない。 */
function infiltrationWarBonus(state: State, cfg: ConfigValues, actor: string, region: string): number {
  const other = state.regions[region].controller;
  if (!cfg.INFILTRATION_WAR_BONUS || other === null || relationKind(state, actor, other) !== 'war') return 0;
  if (remembersSeatResistance(cfg) && state.seat_resistances?.some(e =>
    e.actor === actor && e.region === region && e.other === other && e.head === state.factions[other].head)) return 0;
  return cfg.INFILTRATION_WAR_BONUS;
}

function planInfiltration(state: State, cfg: ConfigValues, rng: Rng, amplitude: number, actor: string,
  month: number): MeansPlan {
  const faction = state.factions[actor];
  if (faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT || faction.treasury_supply < cfg.INFILTRATION_MIN_TREASURY) {
    return gated('infiltration', actor, cfg.INFILTRATION_THRESHOLD,
      faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT ? 'exhaustion' : 'insufficient_treasury');
  }
  const persons = state.persons;
  const agents: [number, number, string][] = [];
  for (const [pid, p] of personsOfFaction(state, actor)) {
    if (isFreeAgent(state, pid, actor, cfg.NON_COMBATANT_WIFE_ENABLED === 1) && req(p.stats, 'intellect') >= cfg.INFILTRATION_MIN_AGENT_INTELLECT) {
      agents.push([-p.stats.intellect, -req(p.stats, 'politics'), pid]);
    }
  }
  const chosen = best(agents);
  if (chosen === null) return gated('infiltration', actor, cfg.INFILTRATION_THRESHOLD, 'no_agent');
  const agent = chosen[2];
  const base = safeInt(persons[agent].stats.intellect
    + floorDiv(headStat(cfg, state, actor, 'intellect'), 2)
    + floorDiv(headStat(cfg, state, actor, 'politics'), 2));

  const candidates: [number, string][] = [];
  for (const rid of sortedRegionIds(state)) {
    if (infiltrationTargetProblem(state, cfg, month, actor, rid)) continue;
    const r = state.regions[rid];
    const score = safeInt(base + infiltrationAuthority(state, cfg, month, actor, r.controller) - floorDiv(headStat(cfg, state, r.controller, 'intellect'), 2)
      - floorDiv(r.garrison, 10) + floorDiv(r.devastation, 2)
      + infiltrationWarBonus(state, cfg, actor, rid)
      + infiltrationMotive(state, cfg, month, actor, r.controller, rid)
      - unmotivatedInfiltration(state, cfg, month, actor, rid)
      + rngDelta(rng, amplitude, 'infiltration_decision', `${actor}:${rid}`, 5000));
    candidates.push([safeInt(-score), rid]);
  }
  return {
    kind: 'infiltration', actor, threshold: cfg.INFILTRATION_THRESHOLD, agent,
    ranked: [...candidates].sort(compareTuple).map(([score, rid]) =>
      ({ kind: 'region', target: rid, score: safeInt(-score) })),
    intent: (c) => {
      const { cause } = nominal(state, cfg, month, actor, state.regions[c.target].controller);
      return {
        ...(cause ? { nominal_cause: { ...cause } } : {}),
        kind: 'infiltration', actor_id: actor, deciding_head_id: faction.head!, agent_id: agent,
        target_region: c.target, priority_score: c.score,
      };
    },
  };
}

function infiltrationTargetProblem(state: State, cfg: ConfigValues, month: number, actor: string, rid: string): string | null {
  const r = req(state.regions, rid);
  const holder = r.controller;
  if (holder === actor) return 'target_owned';
  if (isStub(state, holder)) return 'target_stub';
  if (holder !== null && isFriendly(state, actor, holder)) return 'target_friendly';
  // §11-71 関係ゲート: 関係のない相手には、動機が無ければ浸透も始めない
  if (cfg.RELATION_GATE === 1 && holder !== null && relationKind(state, actor, holder) === null
    && infiltrationMotive(state, cfg, month, actor, holder, rid) <= 0) return 'no_relation_no_motive';
  if (r.occupier !== null) return 'target_occupied';
  if (cfg.INFILTRATION_CONTROL_COOLDOWN_MONTHS > 0 && r.last_control_change_month !== undefined
    && month - r.last_control_change_month < cfg.INFILTRATION_CONTROL_COOLDOWN_MONTHS) {
    return 'recent_control_change';
  }
  if (isClosedVacancy(cfg, r)) return 'provisional_vacancy';
  if (heldByStubFront(state, actor, holder, cfg.FRONT_SUPPRESSION_GENERAL === 1, cfg.FRONT_NEGLIGIBLE_PERCENT,
    cfg.FRONT_SUPPRESSION_RECENT_MONTHS, month)) return 'stub_front';
  if (!adjacentToOwn(state, actor, rid)) return 'not_adjacent';
  if (activeInfiltrations(state).some(([, i]) => i.actor === actor && i.target_region === rid)) {
    return 'duplicate_infiltration';
  }
  return null;
}

const freeRegions = (state: State, fid: string): string[] => sortedKeys(state.regions)
  .filter((rid) => state.regions[rid].controller === fid && state.regions[rid].occupier === null);

/** 本拠（石高最大）を除き、守備隊・石高の多い順で 1 地域。2 地域未満なら null。 */
function independenceRegion(state: State, fid: string): string | null {
  const regions = state.regions;
  const owned = freeRegions(state, fid);
  if (owned.length < 2) return null;
  const capital = best(owned.map((rid) => [-regions[rid].kokudaka, rid]))![1];
  return best(owned.filter((rid) => rid !== capital)
    .map((rid) => [-regions[rid].garrison, -regions[rid].kokudaka, rid]))![2] as string;
}

/** 家を出た人物を受け入れられる勢力。 */
function canTakeIn(state: State, fid: string, origin: string): boolean {
  const f = state.factions[fid];
  return fid !== origin && f.exists && f.status === 'active' && !isNominalHouse(state, fid) && !isStub(state, fid);
}

/** 漂流中の勢力が最後に失った地域の支配者（占領者ではない）。受け入れられなければ null。 */
function lastLandHolder(state: State, origin: string): string | null {
  const rid = state.factions[origin].landless?.region;
  const holder = rid === undefined ? null : req(state.regions, rid).controller;
  return holder !== null && canTakeIn(state, holder, origin) ? holder : null;
}

function switchTarget(state: State, cfg: ConfigValues, pid: string, origin: string): string | null {
  const { factions, regions } = state;
  const candidates = Object.keys(factions).filter((fid) => canTakeIn(state, fid, origin));
  if (!candidates.length) return null;
  const subverter = req(state.persons, pid).subverted_by ?? null;
  if (subverter !== null && candidates.includes(subverter)) return subverter;
  if (cfg.LANDLESS_LOYALTY_DECAY > 0 && isAdrift(state, origin, cfg)) {
    const successor = lastLandHolder(state, origin);
    if (successor !== null) return successor;
  }
  const neighbors = new Set<string | null>();
  for (const r of Object.values(regions)) {
    if (r.controller === origin) {
      for (const n of req(r, 'neighbors')) neighbors.add(req(regions, n).controller);
    }
  }
  const near = candidates.filter((fid) => neighbors.has(fid));
  return best((near.length ? near : candidates).map((fid) => [-factionTotalTroops(state, fid), fid]))![1] as string;
}

export interface Backing { base: string; backer: string; threshold: number }

/** 本人が持つか、拠点を置く地域か。 */
const holdsBase = (r: State['regions'][string], pid: string): boolean => r.resource_holder
  ? r.resource_holder.kind === 'person' && r.resource_holder.person === pid
  : (r.resource_bases ?? []).includes(pid);

/** 移り先を通常の離反で決めたとき、持って出られる地盤（移り先の領に隣る自勢力の地盤）。敵対は問わない。 */
function adjacentBase(state: State, pid: string, origin: string, target: string): BaseRoute | null {
  const base = sortedRegionIds(state).find((rid) => {
    const r = state.regions[rid];
    return r.controller === origin && r.occupier === null && holdsBase(r, pid)
      && req(r, 'neighbors').some((n) => state.regions[n].controller === target);
  });
  return base === undefined ? null : { base, backer: target };
}

/** 持ち出す地盤と、その行き先。 */
type BaseRoute = Pick<Backing, 'base' | 'backer'>;

const troopsIn = (state: State, rid: string): number =>
  safeInt(state.regions[rid].garrison + state.regions[rid].mobilizable_troops);

/**
 * 地盤（本人が持つか拠点を置く自勢力の地域）と、そこに隣る敵。敵の隣接兵が主家の隣接兵に比べて多いほど、
 * 離反に踏み切る忠誠の閾値が上がる。無効・地盤なし・隣に敵がいない場合は null。
 */
export function backingOf(state: State, cfg: ConfigValues, pid: string): Backing | null {
  if (cfg.BACKED_DEFECTION_ENABLED !== 1) return null;
  const p = req(state.persons, pid);
  const origin = p.faction;
  if (origin === null) return null;
  if (cfg.BACKED_DEFECTION_FALL_ONLY === 1
      && !(p.loyalty_baseline?.faction === origin && loyaltyOf(p) < p.loyalty_baseline.value)) return null;
  let best: Backing & { share: number } | null = null;
  for (const base of sortedRegionIds(state)) {
    const r = state.regions[base];
    if (r.controller !== origin || r.occupier !== null) continue;
    if (!holdsBase(r, pid)) continue;
    const near = req(r, 'neighbors');
    const lord = near.filter((n) => state.regions[n].controller === origin)
      .reduce((sum, n) => safeInt(sum + troopsIn(state, n)), 0);
    const enemies = [...new Set(near.map((n) => state.regions[n].controller))]
      .filter((f): f is string => f !== null && canTakeIn(state, f, origin)
        && ['war', 'hostile'].includes(relationKind(state, origin, f) ?? ''))
      .sort(compareStr);
    for (const f of enemies) {
      const rescue = near.filter((n) => state.regions[n].controller === f)
        .reduce((sum, n) => safeInt(sum + troopsIn(state, n)), 0);
      if (rescue === 0) continue;
      const share = floorDiv(safeInt(rescue * 100), safeInt(rescue + lord));
      if (best === null || share > best.share || (share === best.share && f === p.subverted_by)) {
        const bonus = floorDiv(safeInt(cfg.BACKED_DEFECTION_MAX_BONUS * share), 100);
        best = { base, backer: f, share, threshold: cfg.DEFECTION_LOYALTY_THRESHOLD + bonus };
      }
    }
  }
  return best === null ? null : { base: best.base, backer: best.backer, threshold: best.threshold };
}

function defectorOk(state: State, cfg: ConfigValues, pid: string, backing = backingOf(state, cfg, pid)): boolean {
  const p = req(state.persons, pid);
  if (!(req(p, 'alive') && !p.minor && !isFactionHead(state, pid) && p.faction !== null
    && req(state.factions, p.faction).exists)) return false;
  return loyaltyOf(p) <= (backing?.threshold ?? cfg.DEFECTION_LOYALTY_THRESHOLD);
}

const BASE_FIELDS = ['population', 'kokudaka', 'appraised_kokudaka', 'garrison', 'mobilizable_troops',
  'supply_stock'] as const;

/** 地盤を持って出るときに移る範囲。決済の前の盤面で決め、同じ月の処理順で変わらないようにする。 */
interface BaseClaim {
  route: BaseRoute;
  /** 地域ごと移る。 */
  whole: boolean;
  /** 分ける場合の持ち分。 */
  share: Partial<Record<typeof BASE_FIELDS[number], number>>;
  /** 地盤に隣る後ろ盾の領。 */
  outside: string[];
  /** 城に分けない場合に兵が移る先。 */
  dest: string | undefined;
}

/**
 * 地盤が本拠でなく、他の家臣の拠点でもなければ地域ごと移る。そうでなければ本人の持ち分
 * （ATTESTED_BASE_PERCENT、拠点を置く家臣が多ければ 100/(人数+1) まで下げる）だけが移る。
 * 先に離れた拠点持ちがいる地域では地域ごと移らず、持ち分は先の人と同じ割合で決める（月をまたいでも順番で変わらない）。
 */
function baseClaim(state: State, cfg: ConfigValues, pid: string, route: BaseRoute): BaseClaim {
  const origin = state.persons[pid].faction!;
  const r = state.regions[route.base];
  const others = (r.resource_bases ?? []).filter((id) => id !== pid && id !== state.factions[origin].head
    && state.persons[id].alive && state.persons[id].faction === origin);
  const percent = Math.min(cfg.ATTESTED_BASE_PERCENT, floorDiv(100, others.length + 2));
  const share: BaseClaim['share'] = {};
  for (const field of BASE_FIELDS) {
    const total = r[field];
    if (total === undefined) continue;
    const before = r.base_split?.[field];
    const part = before && before.share > 0 && before.rest > 0
      ? Math.min(total, floorDiv(safeInt(before.share * total), before.rest))
      : floorDiv(safeInt(total * percent), 100);
    if (field !== 'appraised_kokudaka' || part > 0) share[field] = part;
  }
  const outside = req(r, 'neighbors').filter((n) => state.regions[n].controller === route.backer);
  const dest = [...outside].sort((x, y) => troopsIn(state, y) - troopsIn(state, x) || compareStr(x, y))[0];
  return { route, whole: !r.base_split && seatOf(state.factions[origin]) !== route.base && others.length === 0,
    share, outside, dest };
}

/** 持ち分が移った後に呼ぶ。次に離れる人が同じ割合を取れるように、移った量と残った量を地域に残す。 */
function recordBaseSplit(ctx: Context, diffs: StateDiff[], base: string, moved: BaseClaim['share']): void {
  const r = ctx.state.regions[base];
  const next = { ...r.base_split };
  for (const field of BASE_FIELDS) {
    const share = moved[field];
    if (share !== undefined) next[field] = { share, rest: r[field] ?? 0 };
  }
  ctx.set(diffs, 'regions', base, 'base_split', next);
}

function carryBase(ctx: Context, record: Incident, pid: string, origin: string, claim: BaseClaim): void {
  const { state, config: cfg } = ctx;
  const { base, backer } = claim.route;
  const r = state.regions[base];
  if (claim.whole) {
    const change = ctx.emit('control_changed', {
      regionId: base,
      roles: { attacker: backer, defender: origin },
      causalLinks: [record.incident_id],
      preStateRef: { controller: r.controller, occupier: r.occupier },
      outcome: { controller: backer, reason: 'base_defected' },
    });
    ctx.takeControl(change.state_diffs, base, backer);
    afterConquest(ctx, change);
    return;
  }
  if (cfg.BACKED_DEFECTION_SPLIT_SEAT === 1) {
    splitSeat(ctx, record, pid, claim);
    return;
  }
  if (claim.dest === undefined) return;
  const diffs = record.state_diffs;
  const garrison = claim.share.garrison ?? 0;
  const levy = claim.share.mobilizable_troops ?? 0;
  ctx.set(diffs, 'regions', base, 'garrison', safeInt(r.garrison - garrison));
  ctx.set(diffs, 'regions', base, 'mobilizable_troops', safeInt(r.mobilizable_troops - levy));
  ctx.set(diffs, 'regions', claim.dest, 'mobilizable_troops',
    safeInt(state.regions[claim.dest].mobilizable_troops + garrison + levy));
  if (r.resource_bases) {
    ctx.set(diffs, 'regions', base, 'resource_bases', r.resource_bases.filter((id) => id !== pid));
  }
  recordBaseSplit(ctx, diffs, base, { garrison, mobilizable_troops: levy });
}

function planDefection(state: State, cfg: ConfigValues, pid: string): DefectionIntent | null {
  if (!defectorOk(state, cfg, pid)) return null;
  const p = state.persons[pid];
  const origin = p.faction!;
  const ambition = req(p.stats, 'ambition');
  const backing = backingOf(state, cfg, pid);
  const urgency = safeInt(((backing?.threshold ?? cfg.DEFECTION_LOYALTY_THRESHOLD) - loyaltyOf(p)) * 2 + ambition);
  const base = { kind: 'defection', person_id: pid, origin_faction_id: origin, priority_score: urgency } as const;
  if (backing && cfg.BACKED_DEFECTION_REDIRECT === 1) {
    return { ...base, mode: 'switch_faction', target_faction_id: backing.backer, base_region: backing.base };
  }
  if (ambition >= cfg.INDEPENDENCE_MIN_AMBITION && independenceRegion(state, origin)) {
    return { ...base, mode: 'independence', target_faction_id: null };
  }
  const target = switchTarget(state, cfg, pid, origin);
  if (target === null) return null;
  return { ...base, mode: 'switch_faction', target_faction_id: target };
}

/** 冷遇された後継候補で、忠誠が尽き野望があり、当主の座を争える状態。 */
function rebelOk(state: State, cfg: ConfigValues, pid: string): boolean {
  const p = req(state.persons, pid);
  const fid = p.faction;
  return req(p, 'alive') && !p.minor && fid !== null && !isFactionHead(state, pid) && effectiveAuthority(state, fid) !== pid
    && p.active_campaign_id === null && !isActiveInfiltrationAgent(state, pid) && canAct(state, fid) && isHeirCandidate(state, fid, pid)
    && (isSlighted(state, fid, pid) || rebellionBase(state,cfg,fid,pid) !== null) && loyaltyOf(p) <= cfg.REBELLION_MAX_LOYALTY
    && req(p.stats, 'ambition') >= cfg.REBELLION_MIN_AMBITION;
}

function planRebellion(state: State, cfg: ConfigValues, pid: string): RebellionIntent | null {
  if (!rebelOk(state, cfg, pid)) return null;
  const p = state.persons[pid];
  const fid = p.faction!;
  const lower = rebellionBase(state,cfg,fid,pid);
  return {
    ...(lower !== null ? {base_lower:lower} : {}),
    kind: 'rebellion', person_id: pid, faction_id: fid, deciding_head_id: state.factions[fid].head!,
    priority_score: safeInt((cfg.REBELLION_MAX_LOYALTY - loyaltyOf(p)) * 2 + p.stats.ambition),
  };
}

type IndependenceProblem = 'head_changed' | 'overlord_unavailable' | 'home_unavailable';

/** 従属勢力が当主 headId の判断で自立できない理由。できるなら null。 */
function independenceProblem(state: State, cfg: ConfigValues, fid: string, overlord: string, headId: string,
  month: number): IndependenceProblem | null {
  const faction = req(state.factions, fid);
  // 当主の交代・行動不能・野望の低下
  if (!(canAct(state, fid) && faction.head === headId
    && req(state.persons[headId].stats, 'ambition') >= cfg.INDEPENDENCE_MIN_AMBITION)) return 'head_changed';
  const lord = req(state.factions, overlord);
  const changed = latestLeadershipChange(lord).month;
  if (!(faction.overlord === overlord && lord.exists && relationKind(state, fid, overlord) === 'subordinate'
    && changed !== null && month - changed <= cfg.SUCCESSION_UNSETTLED_MONTHS)) return 'overlord_unavailable';
  const home = faction.home_region ?? null;
  const r = home === null ? null : req(state.regions, home);
  return r !== null && r.controller === overlord && r.occupier === null ? null : 'home_unavailable';
}

/** 宗主の代替わりが落ち着かないうちに、野望のある従属勢力が本拠を持って自立する。 */
function planVassalIndependence(state: State, cfg: ConfigValues, fid: string, month: number):
  VassalIndependenceIntent | null {
  const faction = state.factions[fid];
  const overlord = faction.overlord ?? null;
  const head = faction.head!;
  if (overlord === null || independenceProblem(state, cfg, fid, overlord, head, month)) return null;
  return {
    kind: 'vassal_independence', faction_id: fid, overlord_id: overlord, deciding_head_id: head,
    priority_score: req(state.persons[head].stats, 'ambition'),
  };
}

// ---------------------------------------------------------------- Stage 5b: 同盟

/** 順序を無視した 2 者の組（Python の frozenset） */
const setKey = (x: string | null, y: string | null) =>
  JSON.stringify([...new Set([x, y])].map((v) => JSON.stringify(v)).sort(compareStr));

/** 同月の敵対行動の組。支配・所属が変わる前（Stage 5 の冒頭）に集める。 */
export function hostilePairs(state: State,
  invasions: Pick<InvasionIntent, 'attacker_id' | 'target_region'>[], intrigues: IntrigueIntent[]): Set<string> {
  const aggression = new Set<string>();
  for (const i of invasions) {
    const r = req(state.regions, i.target_region);
    for (const f of [r.controller, r.occupier]) aggression.add(setKey(i.attacker_id, f));
  }
  for (const i of intrigues) {
    const holder = i.target_kind === 'person'
      ? req(req(state.persons, i.target_id), 'faction')
      : req(req(state.regions, i.target_id), 'controller');
    aggression.add(setKey(i.actor_id, holder));
  }
  return aggression;
}

/**
 * read: intents, factions, persons, regions, campaigns, relations
 * write: relations, campaigns（撤収）, infiltrations（中断）
 */
export function resolveAlliances(ctx: Context, proposals: AllianceProposalIntent[],
  aggression: ReadonlySet<string>): void {
  const { state, config: cfg } = ctx;
  type Entry = { pair: [string, string]; list: AllianceProposalIntent[] };
  const pairs = new Map<string, Entry>();
  const stale = new Map<string, Entry>();
  for (const p of proposals) {
    // 打診した当主が死亡・交代していれば、その提案は無効
    const valid = canAct(state, p.proposer_id) && state.factions[p.proposer_id].head === p.deciding_head_id;
    const pair = [p.proposer_id, p.target_id].sort(compareStr) as [string, string];
    const key = JSON.stringify(pair);
    const group = valid ? pairs : stale;
    if (!group.has(key)) group.set(key, { pair, list: [] });
    group.get(key)!.list.push(p);
  }
  // 有効な提案が一つも無い組は、拒否の記録だけ残す
  const lapsed = new Set<string>();
  for (const [key, entry] of stale) {
    if (!pairs.has(key)) {
      lapsed.add(key);
      pairs.set(key, entry);
    }
  }

  const rank = ({ pair, list }: Entry) => [-Math.max(...list.map((p) => p.priority_score)), ...pair];
  for (const [key, { pair, list }] of [...pairs].sort((x, y) => compareTuple(rank(x[1]), rank(y[1])))) {
    const [a, b] = pair;
    if (isFriendly(state, a, b) && !(cfg.MUTUAL_PEACE === 1 && isMutualPeace(state, a, b))) {
      // 予定の打診は、先の打診で同盟が成った後でも見送りの理由を残す（§11-18）
      for (const { proposer_id: faction, scheduled } of list) {
        if (scheduled === undefined) continue;
        ctx.emit('intent_rejected', {
          roles: { faction, factions: [...pair] }, outcome: { kind: 'relation', reason: 'no_change', scheduled },
        });
      }
      continue;
    }
    const proposers = [...new Set(list.map((p) => p.proposer_id))].sort(compareStr);
    const acceptors = [...new Set(list.map((p) => p.target_id))].sort(compareStr);
    const traces: RngTrace[] = [];
    let score: number | null = null;
    let noise = 0;
    let reason: string | null = null;
    if (relationKind(state, a, b) === 'war') {
      reason = 'at_war';
    } else if (aggression.has(setKey(a, b))) {
      reason = 'conflicting_hostile_action';
    } else if (!acceptors.every((fid) => canAct(state, fid))) {
      reason = 'target_incapacitated';
    } else if (lapsed.has(key)) {
      reason = 'proposer_incapacitated';
    } else if (pair.some((fid) => isCollapsed(state, fid))) {
      reason = 'collapsed';
    } else if (pair.some((fid) => isSettling(state, cfg, fid, ctx.month_index))) {
      reason = 'settling';
    } else {
      score = Math.min(...acceptors.map((fid) => allianceScore(state, cfg, fid, fid === a ? b : a)));
      noise = rngDelta(ctx.rng, ctx.amplitude, 'alliance_response', `${a}:${b}:${ctx.month_index}`, 2500, traces);
      score = safeInt(score + noise);
      if (score < cfg.ALLIANCE_ACCEPT_THRESHOLD) reason = 'target_refused';
    }

    // 点で判定した提案ごとの内訳。関係が変わる前の状態で取る
    const judged = score === null ? [] : list.map((proposal) => {
      const targetTerms = allianceTerms(state, cfg, proposal.target_id, proposal.proposer_id);
      return { proposal, targetTerms, answer: safeInt(targetTerms.score + noise) };
    });
    if (ctx.allianceProbe) {
      for (const { proposal: { proposer_id: proposer, target_id: target, scheduled }, targetTerms, answer } of judged) {
        ctx.allianceProbe({
          month: ctx.month_index, proposer, target, ...(scheduled !== undefined && { scheduled }),
          proposerTerms: allianceTerms(state, cfg, proposer, target), targetTerms: { ...targetTerms },
          noise, answer, acceptScore: score!, formed: reason === null,
        });
      }
    }

    const [scheduled] = list.flatMap((p) => (p.scheduled === undefined ? [] : [p.scheduled])).sort(compareStr);
    const record = ctx.emit(reason ? 'alliance_rejected' : 'alliance_formed', {
      roles: { factions: [...pair], proposers },
      outcome: { reason, accept_score: score, ...(scheduled !== undefined && { scheduled }) },
    });
    record.rng_traces.push(...traces);
    if (reason === 'target_refused' && cfg.ALLIANCE_REFUSAL_MEMORY === 1) {
      // 記憶は相手自身が断った提案だけ（§11-86）。失敗補正には入れず、二重に効かせない
      for (const { proposal, targetTerms, answer } of judged) {
        if (proposal.scheduled === undefined && answer < cfg.ALLIANCE_ACCEPT_THRESHOLD) {
          rememberRefusal(state, proposal.proposer_id, proposal.target_id, targetTerms);
        }
      }
    } else if (reason === 'target_refused') {
      // 拒否は年代記のイベントでなく提案ごとに記録する。予定の打診は数えない
      const refused = new Map(list.filter((p) => p.scheduled === undefined)
        .map((p) => [JSON.stringify([p.proposer_id, p.target_id]), p]));
      for (const { proposer_id: faction, target_id: target } of refused.values()) {
        recordMeansFailure(ctx, {
          faction, means: 'alliance', target_kind: 'faction', target, against: target, cause: 'other',
        });
      }
    }
    if (reason === null) {
      setPairRelation(ctx, record.state_diffs, a, b, 'alliance');
      // 形成時の兵力比を解消の低下条件の基準として記録する（§11-63）
      const formed = state.relations.find((r) => r.kind === 'alliance' && samePair(r.between, a, b));
      if (formed) {
        const ta = factionTotalTroops(state, a);
        const tb = factionTotalTroops(state, b);
        const hi = Math.max(ta, tb);
        if (hi > 0) formed.alliance_baseline_percent = floorDiv(Math.min(ta, tb) * 100, hi);
      }
      // 同盟の成立で友好度を下限まで引き上げる（§11-70）
      raiseAffinityFloor(ctx, record.state_diffs, a, b, cfg.AFFINITY_ALLIANCE_FLOOR);
      abortCampaignsBetween(ctx, a, b, record.incident_id);
      reconcileInfiltrations(ctx, record.incident_id);
    }
  }
}

function collapseCause(ctx: Context, fid: string): string | null {
  for (let i = ctx.chronicle.length - 1; i >= 0; i--) {
    const inc = ctx.chronicle[i];
    if (inc.month_index !== ctx.month_index) break;
    const hit = inc.state_diffs.some((d) => {
      if (/^regions\.[^.]+\.controller$/.test(d.path) && d.before === fid && d.after !== fid) return true;
      const m = /^campaigns\.([^.]+)\.phase$/.exec(d.path);
      return m !== null && ctx.state.campaigns[m[1]]?.attacker === fid
        && ACTIVE_PHASES.includes(String(d.before)) && !ACTIVE_PHASES.includes(String(d.after));
    });
    if (hit) return inc.incident_id;
  }
  return null;
}

/**
 * 両勢力の家（factions.*.house）が、生存中の所属または有効な婚姻で結ばれているか（§11-91）。
 * 家臣の離反による偽の結合を防ぐため parentage は辿らず、家所属と婚姻に限定する。
 */
export function hasHouseBridge(state: State, b: string, c: string, month: number): boolean {
  const hb = state.factions[b]?.house ?? null;
  const hc = state.factions[c]?.house ?? null;
  if (hb === null || hc === null || hb === hc) return false;
  const membersHb = new Set<string>();
  const membersHc = new Set<string>();
  for (const m of state.lineage?.memberships ?? []) {
    if (m.house !== hb && m.house !== hc) continue;
    if (!lineage.inInterval(month, m.from ?? null, m.to ?? null)) continue;
    const p = state.persons[m.person];
    if (!p || !p.alive || (p.faction !== b && p.faction !== c)) continue;
    if (m.house === hb) membersHb.add(m.person);
    if (m.house === hc) membersHc.add(m.person);
  }
  for (const pid of membersHb) {
    if (membersHc.has(pid)) return true;
  }
  for (const u of state.lineage?.unions ?? []) {
    if (!lineage.inInterval(month, u.from ?? null, u.to ?? null)) continue;
    if (u.a === u.b) continue;
    if ((membersHb.has(u.a) && membersHc.has(u.b)) || (membersHb.has(u.b) && membersHc.has(u.a))) {
      return true;
    }
  }
  return false;
}

function hasDeepTie(state: State, b: string, c: string, month: number): 'subordinate' | 'alliance_house_bridge' | null {
  const kind = relationKind(state, b, c);
  if (kind === 'subordinate') return 'subordinate';
  if (kind === 'alliance' && hasHouseBridge(state, b, c, month)) return 'alliance_house_bridge';
  return null;
}

/**
 * 同盟相手が、自分と縁の深い第三国を公然と攻めた（battle または control_changed）とき、
 * 同盟を解消して敵対へ転じる（§11-91、Issue #264）。決定式で乱数は引かない。
 * resolveCampaignsAndBattles の直後、dissolveCollapsedAlliances の直前に実行する。
 */
export function resolveThirdPartyAllianceDissolutions(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (cfg.ALLIANCE_THIRD_PARTY_DISSOLUTION !== 1) return;

  let start = ctx.chronicle.length;
  while (start > 0 && ctx.chronicle[start - 1].month_index === month) start--;

  const triggers = new Map<string, { aggressor: string; victim: string; event: Incident }>();
  for (let i = start; i < ctx.chronicle.length; i++) {
    const e = ctx.chronicle[i];
    if (e.kind !== 'battle' && e.kind !== 'control_changed') continue;
    const aggressor = e.roles.attacker;
    const victim = e.roles.defender;
    if (typeof aggressor !== 'string' || typeof victim !== 'string' || aggressor === victim) continue;
    const key = JSON.stringify([aggressor, victim]);
    if (!triggers.has(key)) triggers.set(key, { aggressor, victim, event: e });
  }
  if (triggers.size === 0) return;

  const sortedTriggers = [...triggers.values()].sort((x, y) =>
    compareTuple([x.victim, x.aggressor], [y.victim, y.aggressor]));
  const factionIds = sortedKeys(state.factions);

  type Pending = {
    pair: [string, string];
    observer: string;
    aggressor: string;
    victim: string;
    event: Incident;
    tie: 'subordinate' | 'alliance_house_bridge';
  };
  const pending = new Map<string, Pending>();
  for (const { aggressor, victim, event } of sortedTriggers) {
    if (!state.factions[aggressor]?.exists || isStub(state, aggressor)) continue;
    for (const observer of factionIds) {
      if (observer === aggressor || observer === victim) continue;
      if (!state.factions[observer].exists || isStub(state, observer)) continue;
      if (!canAct(state, observer) || isSettling(state, cfg, observer, month)) continue;
      if (relationKind(state, observer, aggressor) !== 'alliance') continue;
      const tie = hasDeepTie(state, observer, victim, month);
      if (tie === null) continue;
      const pair = [aggressor, observer].sort(compareStr) as [string, string];
      const pairKey = JSON.stringify(pair);
      if (!pending.has(pairKey)) {
        pending.set(pairKey, { pair, observer, aggressor, victim, event, tie });
      }
    }
  }

  for (const item of [...pending.values()].sort((x, y) => compareTuple(x.pair, y.pair))) {
    const [p0, p1] = item.pair;
    if (relationKind(state, p0, p1) !== 'alliance') continue;
    const record = ctx.emit('alliance_dissolved', {
      regionId: item.event.region_id,
      roles: { faction: item.observer, factions: [p0, p1], aggressor: item.aggressor, victim: item.victim },
      causalLinks: [item.event.incident_id],
      outcome: { reason: 'third_party_aggression', trigger_kind: item.event.kind, tie: item.tie },
    });
    setPairRelation(ctx, record.state_diffs, p0, p1, 'hostile');
    addAffinity(ctx, record.state_diffs, p0, p1, -cfg.AFFINITY_DISSOLUTION_LOSS);
  }
}

/**
 * 領地も進行中の作戦も失った勢力の同盟を解消する（§11-43）。
 * read: factions, regions, campaigns, relations, chronicle（当月）
 * write: relations
 */
export function dissolveCollapsedAlliances(ctx: Context): void {
  const { state } = ctx;
  for (const { pair } of orderedRelations(state, 'alliance')) dissolveIfCollapsed(ctx, pair);
}

function dissolveIfCollapsed(ctx: Context, pair: [string, string], previous?: string): boolean {
  const collapsed = pair.find(fid => isCollapsed(ctx.state, fid));
  if (collapsed === undefined) return false;
  const record = ctx.emit('relation_changed', {
    roles: { faction: collapsed, factions: pair },
    causalLinks: [collapseCause(ctx, collapsed)],
    outcome: { relation: null, reason: 'collapsed', ...(previous ? { previous } : {}) },
  });
  setPairRelation(ctx, record.state_diffs, pair[0], pair[1], null);
  return true;
}

/**
 * 弱体化した同盟の解消（§11-63、Issue #187）。
 * 形成スコアは継続の物差しにならない（武田→今川は期間中ほぼ一定で、閾値との比較では
 * 「初月に解消」か「永遠に解消しない」になる）ため、量は総兵力の比で測る。
 * 弱い方が強い方の ALLIANCE_DISSOLUTION_PERCENT 未満に落ち、かつ形成時の比から
 * ALLIANCE_DISSOLUTION_DECLINE_PERCENT 未満へ低下した同盟を、関係なしへ戻す。
 * 最初から小さい同盟（静的な弱小）は「弱体化」ではないため対象外。
 */
export function resolveAllianceDissolutions(ctx: Context): void {
  const { state, config: cfg } = ctx;
  if (cfg.ALLIANCE_DISSOLUTION <= 0) return;
  // 解消の処理順はペアの辞書順で固定する（dissolveCollapsedAlliances と同じ作法）。
  // state.relations の挿入順に依存すると、同じ月の複数解消で結果が入力順に揺れる（Issue #208）。
  for (const { rel, pair: [a, b] } of orderedRelations(state, 'alliance')) {
    if (isStub(state, a) || isStub(state, b) || !canAct(state, a) || !canAct(state, b)) continue;
    if (isSettling(state, cfg, a, ctx.month_index) || isSettling(state, cfg, b, ctx.month_index)) continue;
    const troopsA = factionTotalTroops(state, a);
    const troopsB = factionTotalTroops(state, b);
    const weaker = troopsA <= troopsB ? a : b;
    const stronger = weaker === a ? b : a;
    const weakTroops = Math.min(troopsA, troopsB);
    const strongTroops = Math.max(troopsA, troopsB);
    if (strongTroops <= 0) continue;
    const ratioPercent = floorDiv(weakTroops * 100, strongTroops);
    // 基準が無い同盟は初回観測として現在の比を記録し、解消しない（初期同盟の静的な弱小を守る）
    if (rel.alliance_baseline_percent === undefined) {
      rel.alliance_baseline_percent = ratioPercent;
      continue;
    }
    if (weakTroops * 100 >= strongTroops * cfg.ALLIANCE_DISSOLUTION_PERCENT) continue;
    // 低下条件: 結んだ頃と比べても大きく弱くなっていること（§11-63）
    if (ratioPercent * 100 >= rel.alliance_baseline_percent * cfg.ALLIANCE_DISSOLUTION_DECLINE_PERCENT) continue;
    const record = ctx.emit('alliance_dissolved', {
      roles: { factions: [a, b] },
      outcome: {
        weaker, stronger, ratio_percent: ratioPercent,
        baseline_percent: rel.alliance_baseline_percent,
      },
    });
    setPairRelation(ctx, record.state_diffs, a, b, null);
    // 同盟の解消で友好度が下がる（§11-70）
    addAffinity(ctx, record.state_diffs, a, b, -cfg.AFFINITY_DISSOLUTION_LOSS);
  }
}

// ---------------------------------------------------------------- 無領勢力の離散（§11-79）

export const tracksLandless = (cfg: ConfigValues): boolean =>
  cfg.LANDLESS_LOYALTY_DECAY > 0 || cfg.LANDLESS_DISPERSAL_MONTHS > 0;

/** 当月の年代記で、fid が地域の支配を失った最後の差分。 */
function lastLandLoss(ctx: Context, fid: string): { region: string; incident_id: string } | null {
  for (let i = ctx.chronicle.length - 1; i >= 0; i--) {
    const inc = ctx.chronicle[i];
    if (inc.month_index !== ctx.month_index) break;
    for (let j = inc.state_diffs.length - 1; j >= 0; j--) {
      const d = inc.state_diffs[j];
      const m = /^regions\.([^.]+)\.controller$/.exec(d.path);
      if (m && d.before === fid && d.after !== fid) return { region: m[1], incident_id: inc.incident_id };
    }
  }
  return null;
}

/**
 * 失領の記録と計時を更新し、期限を過ぎた勢力を離散させる。失領は起きた月に状態へ書く
 * （履歴なしのスナップショットから再開しても同じ結果になる）。
 * read: factions, regions, campaigns, chronicle（当月）/ write: factions.landless ほか（離散）
 */
export function advanceLandless(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (!tracksLandless(cfg)) return;
  const holders = new Set(
    Object.values(state.regions)
      .filter((r) => r.controller !== null && !isClosedIsolated(cfg, state.regions, r))
      .map((r) => r.controller),
  );
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    if (!f.exists || isStub(state, fid) || isNominalHouse(state, fid)) continue;
    if (holders.has(fid)) {
      if (f.landless) ctx.set(null, 'factions', fid, 'landless', null);
      continue;
    }
    let landless = f.landless ?? null;
    if (landless === null) {
      const loss = lastLandLoss(ctx, fid);
      if (loss === null) continue;
      landless = { ...loss, since_month: null };
    }
    const noActiveCampaign = !activeCampaigns(state).some(([, c]) => c.attacker === fid);
    const since = noActiveCampaign && !f.overlord ? landless.since_month ?? month : null;
    ctx.set(null, 'factions', fid, 'landless', { ...landless, since_month: since });
  }
  if (cfg.LANDLESS_DISPERSAL_MONTHS === 0) return;
  for (const fid of sortedKeys(state.factions)) {
    if (isAdrift(state, fid, cfg) && month - state.factions[fid].landless!.since_month! >= cfg.LANDLESS_DISPERSAL_MONTHS) {
      disperseFaction(ctx, fid);
    }
  }
}

/** 家の人は無所属になり、家臣は旧領の支配者へ移る。勢力は終わる。乱数は引かず、人物は死なない。 */
function disperseFaction(ctx: Context, fid: string): void {
  const { state, month_index: month } = ctx;
  const f = state.factions[fid];
  const { region, incident_id: cause, since_month: since } = f.landless!;
  const head = f.head;
  const destination = lastLandHolder(state, fid);
  const members = membersOf(state, fid).filter((pid) => state.persons[pid].alive);
  const released = members.filter((pid) => pid === head || state.persons[pid].minor
    || (head !== null && isCloseKin(state, pid, head, month)) || isHeirCandidate(state, fid, pid));
  const retainers = members.filter((pid) => !released.includes(pid));
  const record = ctx.emit('faction_dispersed', { roles: { faction: fid, head }, causalLinks: [cause] });
  for (const pid of retainers) leaveHouse(ctx, record.state_diffs, pid, fid, destination, 'retainer');
  clearNominal(ctx, record.state_diffs, fid);
  retireFaction(ctx, fid, record, null);
  distributeFaction(ctx, fid, record, null, record.incident_id, []);
  // distributeFaction は outcome を置き換えるので、その後に足す
  record.outcome = {
    ...record.outcome, months: month - since!, last_region: region, destination, retainers, released,
  };
  reconcileInfiltrations(ctx, record.incident_id);
  validateInvariants(state);
}

// ---------------------------------------------------------------- Stage 5: 謀反

function removeHeirs(ctx: Context, diffs: StateDiff[], fid: string, ...pids: string[]): void {
  const heirs = req(ctx.state.factions, fid).heirs;
  if (heirs?.some((pid) => pids.includes(pid))) {
    ctx.set(diffs, 'factions', fid, 'heirs', heirs.filter((pid) => !pids.includes(pid)));
  }
}

/** 他家へ移す。移り先が無ければ無所属になる。移った先では忠誠を仕切り直す。 */
function leaveHouse(ctx: Context, diffs: StateDiff[], pid: string, origin: string, destination: string | null,
  role: string): void {
  movePerson(ctx, diffs, pid, origin, destination, role);
  reconcileAbdication(ctx, origin, diffs);
  if (destination !== null) {
    reconcileAbdication(ctx, destination, diffs);
    setLoyalty(ctx, diffs, pid, ctx.config.DEFECTION_NEW_LOYALTY);
  }
}

/** 謀反の成功。先に当主を替える（逆順だと後継順位の先頭が継ぐ）。 */
function overthrow(ctx: Context, record: Incident, fid: string, rebel: string, head: string, killed: boolean): void {
  const { state } = ctx;
  const diffs = record.state_diffs;
  const succession = ctx.emit('succession', {
    roles: { faction: fid, predecessor: head, successor: rebel }, causalLinks: [record.incident_id],
  });
  ctx.set(succession.state_diffs, 'factions', fid, 'head', rebel);
  ctx.set(succession.state_diffs, 'persons', rebel, 'role', 'head');
  markHeadChange(ctx, succession.state_diffs, fid, succession.incident_id);
  setLoyalty(ctx, diffs, rebel, 100);
  ctx.set(diffs, 'persons', rebel, 'subverted_by', null);
  removeHeirs(ctx, diffs, fid, rebel, head);

  if (killed) {
    const death = killPerson(ctx, head, record.incident_id, 'rebellion');
    resolveDeathsAndSuccession(ctx);
    // 後始末は現在の当主かどうかで役を決めるので、討たれた当主は前当主に直す
    state.persons[head].role = 'former_head';
    death.state_diffs.find((d) => d.path === `persons.${head}.role`)!.after = 'former_head';
    applyGrudge(ctx, diffs, fid, head, record.incident_id);
  } else {
    const cid = state.persons[head].active_campaign_id;
    if (cid !== null) abortCampaign(ctx, cid, record.incident_id, 'aborted_commander_exiled');
    const destination = record.outcome.destination as string | undefined;
    leaveHouse(ctx, diffs, head, fid, destination ?? null, 'exiled');
  }
}

/**
 * read: intents, factions, persons, regions, lineage
 * write: factions.{head,heirs,favored_heir,exhaustion}, persons.*, lineage.memberships, campaigns, regions,
 * infiltrations
 */
export function resolveRebellions(ctx: Context, intents: RebellionIntent[]): void {
  const { state, config: cfg } = ctx;
  const key = (i: RebellionIntent) => [loyaltyOf(req(state.persons, i.person_id)), i.person_id];
  const resolved = new Set<string>();
  for (const intent of [...intents].sort((x, y) => compareTuple(key(x), key(y)))) {
    const { person_id: pid, faction_id: fid, deciding_head_id: head } = intent;
    const roles = { person: pid, faction: fid, head };
    const reason = resolved.has(fid) ? 'rebellion_already_resolved'
      : !(canAct(state, fid) && state.factions[fid].head === head) ? 'head_unavailable'
        : !(state.persons[pid].faction === fid && rebelOk(state, cfg, pid)) ? 'person_unavailable' : null;
    if (reason) {
      reject(ctx, 'rebellion', reason, roles);
      continue;
    }
    resolved.add(fid);

    const p = state.persons[pid];
    const lord = state.persons[head];
    const loyalty = loyaltyOf(p);
    const born = lord.birth_month ?? null;
    const traces: RngTrace[] = [];
    const margin = safeInt(floorDiv(req(p.stats, 'leadership') + req(p.stats, 'intellect'), 2)
      + (cfg.REBELLION_MAX_LOYALTY - loyalty)
      - floorDiv(req(lord.stats, 'politics') + req(lord.stats, 'leadership'), 2)
      + floorDiv(state.factions[fid].exhaustion * (intent.base_lower ?? 100), 400)
      + (born !== null && ctx.month_index - born >= 720 ? cfg.REBELLION_ELDERLY_HEAD_BONUS : 0)
      + Math.floor((intent.base_lower ?? 0)/2)
      + rngDelta(ctx.rng, ctx.amplitude, 'rebellion', `${pid}:${ctx.month_index}`, 2500, traces));

    const success = margin >= cfg.REBELLION_SUCCESS_MARGIN;
    const failure = margin < cfg.REBELLION_FAILURE_MARGIN || (!success && intent.base_lower != null && p.pardoned_month != null);
    const outcome: Record<string, unknown> = { margin };
    if (success || failure) {
      const killed = success && loyalty <= cfg.REBELLION_KILL_MAX_LOYALTY;
      const leaving = success ? head : pid;
      const destination = killed ? null : switchTarget(state, cfg, leaving, fid);
      outcome.fate = success ? (killed ? 'killed' : 'exiled') : (destination === null ? 'killed' : 'fled');
      if (destination !== null) outcome.destination = destination;
    }
    const regionId = sortedKeys(state.regions).find((id) => {
      const r = state.regions[id];
      return r.controller === fid && r.resource_holder?.kind === 'person' && r.resource_holder.person === pid;
    });
    const record = ctx.emit(success ? 'rebellion_succeeded' : failure ? 'rebellion_failed' : 'rebellion_reconciled',
      { roles, outcome, regionId });
    record.rng_traces.push(...traces);
    const diffs = record.state_diffs;

    if (success) {
      overthrow(ctx, record, fid, pid, head, outcome.fate === 'killed');
    } else if (failure) {
      removeHeirs(ctx, diffs, fid, pid);
      reconcileAbdication(ctx, fid, diffs);
      if (outcome.fate === 'fled') {
        leaveHouse(ctx, diffs, pid, fid, outcome.destination as string, 'retainer');
      } else {
        killPerson(ctx, pid, record.incident_id, 'rebellion');
        resolveDeathsAndSuccession(ctx);
        applyGrudge(ctx, diffs, fid, pid, record.incident_id);
      }
    } else {
      if (intent.base_lower != null) ctx.set(diffs,'persons',pid,'pardoned_month',ctx.month_index);
      setLoyalty(ctx, diffs, pid, Math.min(100, safeInt(loyalty + cfg.REBELLION_RECONCILED_LOYALTY_GAIN)));
      ctx.set(diffs, 'factions', fid, 'exhaustion',
        Math.min(100, safeInt(state.factions[fid].exhaustion + cfg.REBELLION_RECONCILED_EXHAUSTION_GAIN)));
    }
    reconcileInfiltrations(ctx, record.incident_id);
    validateInvariants(state);
  }
}

// ---------------------------------------------------------------- Stage 5a・5c: 従属勢力の自立と離反

/** 隣接する占領されていない自領（ID順で最初）へ兵を退かせ、いなくなる分は離散させる。 */
function withdrawFrom(ctx: Context, diffs: StateDiff[], rid: string, owner: string, kept: number): void {
  const { regions } = ctx.state;
  const r = req(regions, rid);
  const refuge = [...req(r, 'neighbors')].sort(compareStr).find((n) => {
    const neighbor = req(regions, n);
    return neighbor.controller === owner && neighbor.occupier === null && !edgeClosed(ctx.config, regions, rid, n, ctx.month_index);
  });
  if (refuge !== undefined) {
    ctx.set(diffs, 'regions', refuge, 'garrison', safeInt(regions[refuge].garrison + r.garrison - kept));
    ctx.set(diffs, 'regions', refuge, 'mobilizable_troops',
      safeInt(regions[refuge].mobilizable_troops + r.mobilizable_troops));
  } else {
    disperse(diffs, 'regions', rid, 'troops', safeInt(r.garrison - kept + r.mobilizable_troops));
  }
}

/**
 * read: intents, factions, persons, regions, relations
 * write: factions.{overlord,independent_since_month}, regions.{controller,garrison,mobilizable_troops},
 * relations, infiltrations
 */
export function resolveVassalIndependence(ctx: Context, intents: VassalIndependenceIntent[]): void {
  const { state, config: cfg } = ctx;
  for (const intent of [...intents].sort((x, y) => compareStr(x.faction_id, y.faction_id))) {
    const { faction_id: fid, overlord_id: overlord, deciding_head_id: head } = intent;
    const rid = req(state.factions, fid).home_region ?? null;
    const roles = { faction: fid, overlord, person: head };
    const reason = independenceProblem(state, cfg, fid, overlord, head, ctx.month_index);
    if (reason) {
      reject(ctx, 'vassal_independence', reason, roles, rid);
      continue;
    }
    const r = state.regions[rid!];
    const kept = floorDiv(safeInt(r.garrison * cfg.INDEPENDENCE_GARRISON_KEEP_PERCENT), 100);
    const record = ctx.emit('vassal_independence', {
      regionId: rid, roles, causalLinks: [latestLeadershipChange(state.factions[overlord]).incidentId],
      outcome: { controller: fid, garrison_kept: kept },
    });
    const diffs = record.state_diffs;
    withdrawFrom(ctx, diffs, rid!, overlord, kept);
    ctx.set(diffs, 'regions', rid!, 'controller', fid);
    ctx.set(diffs, 'regions', rid!, 'garrison', kept);
    ctx.set(diffs, 'regions', rid!, 'mobilizable_troops', 0);
    setPairRelation(ctx, diffs, fid, overlord, 'hostile');
    ctx.set(diffs, 'factions', fid, 'overlord', null);
    ctx.set(diffs, 'factions', fid, 'independent_since_month', ctx.month_index);
    reconcileInfiltrations(ctx, record.incident_id);
  }
}

/**
 * read: intents, persons, factions, regions, campaigns, lineage
 * write: persons, factions, regions, campaigns, relations, lineage.memberships, infiltrations
 */
export function resolveDefections(ctx: Context, intents: DefectionIntent[]): void {
  const { state, config: cfg } = ctx;
  const key = (i: DefectionIntent) => [-i.priority_score, i.person_id];
  // 後ろ盾と持ち分は、この月の決済を始める前の盤面でまとめて決める
  const backings = new Map(intents.map((i) => [i.person_id, backingOf(state, cfg, i.person_id)]));
  const claims = new Map<string, BaseClaim>();
  if (cfg.BACKED_DEFECTION_ENABLED === 1 && cfg.BACKED_DEFECTION_CARRY === 1) {
    for (const i of intents) {
      const route = i.base_region !== undefined ? backings.get(i.person_id)
        : cfg.BACKED_DEFECTION_REDIRECT === 0 && i.mode === 'switch_faction'
          ? adjacentBase(state, i.person_id, i.origin_faction_id, i.target_faction_id!) : null;
      if (route) claims.set(i.person_id, baseClaim(state, cfg, i.person_id, route));
    }
  }
  for (const intent of [...intents].sort((x, y) => compareTuple(key(x), key(y)))) {
    const pid = intent.person_id;
    const origin = intent.origin_faction_id;
    const independence = intent.mode === 'independence';
    const roles: Incident['roles'] = { person: pid, faction: origin, target_faction: intent.target_faction_id };
    const regionId = independence ? independenceRegion(state, origin) : null;
    const claim = claims.get(pid) ?? null;
    // 行き先を変えるときは、後ろ盾つきの意図にだけ閾値の上乗せを使う
    const backing = cfg.BACKED_DEFECTION_REDIRECT === 1 && intent.base_region === undefined
      ? null : backings.get(pid) ?? null;
    if (!(defectorOk(state, cfg, pid, backing) && state.persons[pid].faction === origin)) {
      reject(ctx, 'defection', 'person_unavailable', roles);
      continue;
    }
    if (independence) {
      if (regionId === null || Object.hasOwn(state.factions, `fac_ind_${pid}`)) {
        reject(ctx, 'defection', 'independence_unavailable', roles);
        continue;
      }
    } else {
      const target = req(state.factions, intent.target_faction_id!);
      if (!(target.exists && target.status === 'active')) {
        reject(ctx, 'defection', 'target_unavailable', roles);
        continue;
      }
    }

    const p = state.persons[pid];
    const traces: RngTrace[] = [];
    // 漂流中の勢力には引き留める領地も兵もないので、判定せず成功とし、乱数も引かない（§11-79）
    const certain = cfg.LANDLESS_LOYALTY_DECAY > 0 && isAdrift(state, origin, cfg);
    // 後ろ盾は決済前の盤面で取り直した。相手や地盤が変わっていれば、その月は見送る
    if (intent.base_region !== undefined
        && (backing?.backer !== intent.target_faction_id || backing?.base !== intent.base_region
          || state.regions[intent.base_region].controller !== origin)) {
      reject(ctx, 'defection', 'target_unavailable', roles);
      continue;
    }
    const threshold = backing?.threshold ?? cfg.DEFECTION_LOYALTY_THRESHOLD;
    const margin = certain ? 0 : safeInt((threshold - loyaltyOf(p)) * 2 + req(p.stats, 'ambition')
      - headStat(cfg, state, origin, 'politics')
      + rngDelta(ctx.rng, ctx.amplitude, 'defection', `${pid}:${ctx.month_index}`, 2500, traces));
    const success = certain || margin >= cfg.DEFECTION_SUCCESS_MARGIN;
    const record = ctx.emit(success ? 'defection_succeeded' : 'defection_failed', {
      regionId, roles, outcome: { mode: intent.mode, ...(certain ? { reason: 'landless' } : { margin }),
        ...(backing && intent.base_region !== undefined ? { backed: true, base: backing.base } : {}) },
    });
    record.rng_traces.push(...traces);
    const diffs = record.state_diffs;
    if (!success) {
      ctx.set(diffs, 'factions', origin, 'exhaustion',
        Math.min(100, safeInt(state.factions[origin].exhaustion + cfg.DEFECTION_FAILED_EXHAUSTION_GAIN)));
      // §11-69: 失敗で機を逸する。本人の忠誠を「閾値＋届かなかった分」へ戻し、離反可能域を抜けさせる。
      // 成功時に忠誠が再設定されるのと対称に、失敗も本人の状態を変える（反復に出口を作る）。
      if (cfg.DEFECTION_FAILURE_SETTLES > 0) {
        setLoyalty(ctx, diffs, pid, Math.min(100,
          safeInt(threshold + (cfg.DEFECTION_SUCCESS_MARGIN - margin))));
      }
      continue;
    }

    if (p.active_campaign_id !== null) {
      // 独立する地域へは帰還させない（兵力・物資は元勢力に残る）
      abortCampaign(ctx, p.active_campaign_id, record.incident_id, 'aborted_commander_defected', regionId);
    }
    const authority = effectiveAuthority(state, origin);
    const head = state.factions[origin].head;
    if (independence) {
      foundFaction(ctx, diffs, pid, origin, regionId!);
      record.roles.target_faction = `fac_ind_${pid}`;
    } else {
      movePerson(ctx, diffs, pid, origin, intent.target_faction_id!, 'retainer');
      setLoyalty(ctx, diffs, pid, cfg.DEFECTION_NEW_LOYALTY);
      // 同じ月の独立などで地盤が先に移っていれば、持ち出さない
      if (claim && state.regions[claim.route.base].controller === origin) carryBase(ctx, record, pid, origin, claim);
    }
    reconcileAbdication(ctx, origin, diffs);
    const destination = state.persons[pid].faction!;
    reconcileAbdication(ctx, destination, diffs);
    const f = state.factions[origin];
    if (authority !== null && state.persons[authority].faction !== origin
        && f.exists && f.status === 'active' && head !== null && f.head === head && state.persons[head].alive) {
      recordAuthorityTransfer(ctx, origin, authority, head, record.incident_id);
    }
    reconcileInfiltrations(ctx, record.incident_id);
  }
}

/**
 * 国の持ち分を城 `seat_<人物>` として分け、後ろ盾の支配にする。
 * 城は元の国と、元の国に隣る後ろ盾の領だけに接する。渡河・雪の辺は元の国のものを引き継ぐ。
 */
function splitSeat(ctx: Context, record: Incident, pid: string, claim: BaseClaim): void {
  const { state } = ctx;
  const { base, backer } = claim.route;
  const r = state.regions[base];
  const id = `seat_${pid}`;
  if (state.regions[id]) return;
  const diffs = record.state_diffs;
  for (const field of BASE_FIELDS) {
    const part = claim.share[field];
    if (part !== undefined) ctx.set(diffs, 'regions', base, field, safeInt((r[field] ?? 0) - part));
  }
  const { outside } = claim;
  const neighbors = [base, ...outside].sort(compareStr);
  const crossings = Object.fromEntries(outside.flatMap((n) => (r.crossings?.[n] ? [[n, r.crossings[n]]] : [])));
  const snow = outside.filter((n) => r.snow_edges?.includes(n));
  const seat = {
    split_from: base, controller: backer, occupier: null, occupying_campaign_id: null, occupation_months: 0,
    neighbors, terrain: r.terrain, devastation: r.devastation, resource_bases: [pid], ...claim.share,
    ...(Object.keys(crossings).length ? { crossings } : {}), ...(snow.length ? { snow_edges: snow } : {}),
  } as unknown as typeof r;
  state.regions[id] = seat;
  diffs.push({ path: `regions.${id}`, before: null, after: structuredClone(seat) });
  ctx.set(diffs, 'regions', base, 'resource_bases', (r.resource_bases ?? []).filter((p) => p !== pid));
  recordBaseSplit(ctx, diffs, base, claim.share);
  for (const n of neighbors) {
    const other = state.regions[n];
    ctx.set(diffs, 'regions', n, 'neighbors', [...req(other, 'neighbors'), id].sort(compareStr));
    if (n === base) continue;
    if (other.crossings?.[base]) {
      ctx.set(diffs, 'regions', n, 'crossings', { ...other.crossings, [id]: other.crossings[base] });
    }
    if (other.snow_edges?.includes(base)) {
      ctx.set(diffs, 'regions', n, 'snow_edges', [...other.snow_edges, id].sort(compareStr));
    }
  }
  (record.outcome as Record<string, unknown>).seat = id;
}

/**
 * 分けた城は、元の国と支配者が同じになったら国へ戻す（鎮圧、または後ろ盾が国ごと取った）。
 * 城を指す作戦が続く間は待つ。古い記録の地域参照は元の国へ付け替えるか外す。
 */
export function returnSplitSeats(ctx: Context): void {
  const { state } = ctx;
  for (const id of sortedKeys(state.regions)) {
    const seat = state.regions[id];
    const base = seat.split_from;
    if (base === undefined) continue;
    const r = state.regions[base];
    if (r.controller !== seat.controller || r.occupier !== null || seat.occupier !== null) continue;
    const campaigns = Object.values(state.campaigns);
    if (campaigns.some((c) => ACTIVE_PHASES.includes(c.phase)
      && (c.target === id || c.origin === id || c.rear_levy?.sources.some(([rid]) => rid === id)))) continue;
    const record = ctx.emit('seat_returned', {
      regionId: base, roles: { actor: r.controller }, causalLinks: [], outcome: { seat: id },
    });
    const diffs = record.state_diffs;
    for (const field of BASE_FIELDS) {
      if (seat[field] === undefined) continue;
      ctx.set(diffs, 'regions', base, field, safeInt((r[field] ?? 0) + seat[field]!));
    }
    if (r.base_split) {
      // 戻った人の持ち分は残りに数え直す（城で増減した量には左右させない）
      ctx.set(diffs, 'regions', base, 'base_split', Object.fromEntries(Object.entries(r.base_split).map(([field, v]) =>
        [field, { share: v!.share, rest: safeInt(v!.rest + v!.share) }])));
    }
    const holders = (seat.resource_bases ?? []).filter((pid) => state.persons[pid].alive
      && state.persons[pid].faction === r.controller && !(r.resource_bases ?? []).includes(pid));
    if (holders.length) ctx.set(diffs, 'regions', base, 'resource_bases', [...(r.resource_bases ?? []), ...holders]);
    for (const n of req(seat, 'neighbors')) {
      const other = state.regions[n];
      ctx.set(diffs, 'regions', n, 'neighbors', req(other, 'neighbors').filter((x) => x !== id));
      if (other.crossings?.[id]) {
        const { [id]: _, ...rest } = other.crossings;
        ctx.set(diffs, 'regions', n, 'crossings', rest);
      }
      if (other.snow_edges?.includes(id)) {
        ctx.set(diffs, 'regions', n, 'snow_edges', other.snow_edges.filter((x) => x !== id));
      }
    }
    for (const c of campaigns) {
      if (c.target === id) c.target = base;
      if (c.origin === id) c.origin = base;
    }
    for (const i of Object.values(state.infiltrations ?? {})) {
      if (i.target_region !== id) continue;
      if (i.phase === 'active') i.phase = 'aborted';
      i.target_region = base;
    }
    if (state.seat_wins) state.seat_wins = state.seat_wins.filter((w) => w.region !== id);
    if (state.seat_resistances) state.seat_resistances = state.seat_resistances.filter((w) => w.region !== id);
    if (state.means_failures) {
      state.means_failures = state.means_failures.filter((f) => !(f.target_kind === 'region' && f.target === id));
    }
    if (state.strategic_goals) state.strategic_goals = state.strategic_goals.filter((g) => g.target !== id);
    if (state.passage_requests) state.passage_requests = state.passage_requests.filter((g) => g.destination !== id);
    diffs.push({ path: `regions.${id}`, before: structuredClone(seat), after: null });
    delete state.regions[id];
  }
}

/** 所属を移し、元の家の家所属を前月で閉じる。血統（parentage）は変えない。 */
export function movePerson(ctx: Context, diffs: StateDiff[], pid: string, origin: string, newFaction: string | null,
  role: string): void {
  const state = ctx.state;
  if (state.persons[pid].loyalty_baseline) state.persons[pid].loyalty_baseline = null;
  const house = req(state.factions, origin).house ?? null;
  const lin = state.lineage;
  if (house !== null && lin?.memberships?.length) {
    const kept: Membership[] = [];
    for (const m of lin.memberships) {
      if (m.person === pid && m.house === house && ((m.to ?? null) === null || m.to! >= ctx.month_index)) {
        const before = { ...m };
        // 当月以降に始まる所属は取り消す
        if ((m.from ?? null) !== null && m.from! >= ctx.month_index) {
          diffs.push({ path: 'lineage.memberships', before, after: null });
          continue;
        }
        m.to = ctx.month_index - 1;
        diffs.push({ path: 'lineage.memberships', before, after: { ...m } });
      }
      kept.push(m);
    }
    lin.memberships = kept;
  }
  if (state.factions[origin].de_facto_leader === pid) {
    ctx.set(diffs, 'factions', origin, 'de_facto_leader', null);
  }
  ctx.set(diffs, 'persons', pid, 'faction', newFaction);
  ctx.set(diffs, 'persons', pid, 'role', role);
  ctx.set(diffs, 'persons', pid, 'subverted_by', null);
}

/** 独立。兵力と物資は元勢力から移すだけで、新しくは作らない（§11-2）。 */
function foundFaction(ctx: Context, diffs: StateDiff[], pid: string, origin: string, rid: string): void {
  const { state, config: cfg } = ctx;
  const newFid = `fac_ind_${pid}`;
  const newHouse = `house_ind_${pid}`;
  const { persons, regions } = state;
  const r = regions[rid];

  const birthOrder = (child: string) => {
    const month = persons[child].birth_month ?? null;
    return [month === null ? 1 : 0, month || 0, child];
  };

  const children = Object.entries(state.lineage?.parentage ?? {})
    .filter(([child, parents]) => {
      if (parents.father !== pid && parents.mother !== pid) return false;
      const p = req(persons, child);
      return p.alive && p.faction === origin && !isFactionHead(state, child) && p.active_campaign_id === null
        && !isActiveInfiltrationAgent(state, child);
    })
    .map(([child]) => child)
    .sort((x, y) => compareTuple(birthOrder(x), birthOrder(y)));

  const treasury = req(state.factions, origin).treasury_supply;
  const transfer = floorDiv(safeInt(treasury * cfg.INDEPENDENCE_TREASURY_SHARE_PERCENT), 100);
  ctx.set(diffs, 'factions', origin, 'treasury_supply', safeInt(treasury - transfer));

  const kept = floorDiv(safeInt(r.garrison * cfg.INDEPENDENCE_GARRISON_KEEP_PERCENT), 100);
  withdrawFrom(ctx, diffs, rid, origin, kept);

  const popCeiling = floorDiv(
    safeInt(r.population * cfg.MOBILIZATION_RATE_PERMILLE * (100 - r.devastation)), 100000);
  const faction: Faction = {
    exists: true, status: 'active', head: pid, house: newHouse,
    leadership_head_changed_month: null, leadership_head_change_incident_id: null,
    heir_status: children.length ? 'partial' : 'none', heirs: children,
    treasury_supply: transfer,
    maintainable_troops: Math.min(popCeiling, safeInt(r.supply_stock * cfg.TROOPS_PER_SUPPLY_UPKEEP)),
    exhaustion: 0,
  };
  state.factions[newFid] = faction;
  diffs.push({ path: `factions.${newFid}`, before: null, after: { ...faction, heirs: [...children] } });
  ctx.set(diffs, 'regions', rid, 'controller', newFid);
  ctx.set(diffs, 'regions', rid, 'garrison', kept);
  ctx.set(diffs, 'regions', rid, 'mobilizable_troops', 0);

  state.lineage ??= { parentage: {}, memberships: [], unions: [] };
  const lin = state.lineage;
  for (const [member, role] of [[pid, 'head'], ...children.map((child) => [child, 'retainer'])]) {
    movePerson(ctx, diffs, member, origin, newFid, role);
    const membership: Membership = {
      person: member, house: newHouse, kind: 'founded', from: ctx.month_index, to: null,
    };
    (lin.memberships ??= []).push(membership);
    diffs.push({ path: 'lineage.memberships', before: null, after: { ...membership } });
  }
  setLoyalty(ctx, diffs, pid, 100);
  setPairRelation(ctx, diffs, newFid, origin, 'hostile');
}

// ---------------------------------------------------------------- Stage 5d: 調略

/**
 * read: intents, factions, persons, regions, relations, infiltrations
 * write: factions.{treasury_supply,exhaustion}, persons.{stats.loyalty,subverted_by},
 * regions.garrison, relations, infiltrations.progress
 */
export function resolveIntrigues(ctx: Context, intents: IntrigueIntent[]): void {
  const { state, config: cfg } = ctx;
  const key = (i: IntrigueIntent) => [-i.priority_score, i.actor_id, i.target_kind, i.target_id];
  for (const intent of [...intents].sort((x, y) => compareTuple(key(x), key(y)))) {
    const { actor_id: actor, target_kind: kind, target_id: targetId } = intent;
    const onPerson = kind === 'person';
    const regionId = onPerson ? null : targetId;
    const roles = { actor, target_kind: kind, target: targetId };
    const faction = req(state.factions, actor);
    let reason: string | null = null;
    if (!(canAct(state, actor) && faction.head === intent.deciding_head_id)) reason = 'actor_unavailable';
    else if (faction.treasury_supply < cfg.INTRIGUE_SUPPLY_COST) reason = 'insufficient_supply';
    else if (!(onPerson ? intriguePersonOk(state, cfg, actor, targetId) : intrigueRegionOk(state, actor, targetId))) reason = 'target_unavailable';
    if (reason) {
      reject(ctx, 'intrigue', reason, roles, regionId);
      continue;
    }

    const targetFaction = onPerson ? state.persons[targetId].faction : state.regions[targetId].controller;
    const defense = intrigueDefense(state, cfg, kind, targetId);
    const traces: RngTrace[] = [];
    const margin = safeInt(headStat(cfg, state, actor, 'intellect') - defense
      + rngDelta(ctx.rng, ctx.amplitude, 'intrigue', `${actor}:${kind}:${targetId}:${ctx.month_index}`, 2500, traces));
    const result = margin >= cfg.INTRIGUE_SUCCESS_MARGIN ? 'intrigue_succeeded'
      : margin >= cfg.INTRIGUE_EXPOSE_MARGIN ? 'intrigue_failed' : 'intrigue_exposed';
    const record = ctx.emit(result, {
      regionId, roles: { ...roles, target_faction: targetFaction }, outcome: { margin },
    });
    record.rng_traces.push(...traces);
    const diffs = record.state_diffs;
    ctx.set(diffs, 'factions', actor, 'treasury_supply',
      safeInt(faction.treasury_supply - cfg.INTRIGUE_SUPPLY_COST));
    if (result !== 'intrigue_succeeded') {
      recordMeansFailure(ctx, {
        faction: actor, means: 'intrigue', target_kind: kind, target: targetId, against: targetFaction, cause: 'other',
      });
    }

    if (result === 'intrigue_succeeded') {
      if (onPerson) {
        setLoyalty(ctx, diffs, targetId,
          Math.max(0, safeInt(loyaltyOf(state.persons[targetId]) - cfg.INTRIGUE_LOYALTY_DROP)));
        ctx.set(diffs, 'persons', targetId, 'subverted_by', actor);
      } else {
        for (const [iid, i] of activeInfiltrations(state)) {
          if (i.actor === actor && i.target_region === targetId) {
            ctx.set(diffs, 'infiltrations', iid, 'progress',
              Math.min(100, safeInt(i.progress + cfg.INTRIGUE_INFILTRATION_BOOST)));
          }
        }
        const region = state.regions[targetId];
        const dropped = Math.min(region.garrison, cfg.INTRIGUE_GARRISON_DROP);
        disperse(diffs, 'regions', targetId, 'garrison', dropped);
        ctx.set(diffs, 'regions', targetId, 'garrison', safeInt(region.garrison - dropped));
      }
    } else if (result === 'intrigue_exposed') {
      if (targetFaction !== null && relationKind(state, actor, targetFaction) !== 'war') {
        setPairRelation(ctx, diffs, actor, targetFaction, 'hostile');
      }
      // 調略の露見で友好度が下がる（§11-70）
      if (targetFaction !== null) addAffinity(ctx, diffs, actor, targetFaction, -cfg.AFFINITY_EXPOSED_LOSS);
      if (onPerson) {
        setLoyalty(ctx, diffs, targetId,
          Math.min(100, safeInt(loyaltyOf(state.persons[targetId]) + cfg.INTRIGUE_EXPOSED_LOYALTY_GAIN)));
      }
      ctx.set(diffs, 'factions', actor, 'exhaustion',
        Math.min(100, safeInt(faction.exhaustion + cfg.INTRIGUE_EXPOSED_EXHAUSTION_GAIN)));
    }
  }
}

// ---------------------------------------------------------------- Stage 5e: 浸透

/**
 * 既存の浸透の進捗 → 完了による支配移譲 → 新規開始。
 * write: infiltrations, factions.treasury_supply, regions, campaigns, relations
 */
export function resolveInfiltrations(ctx: Context, intents: InfiltrationIntent[]): void {
  reconcileInfiltrations(ctx);
  for (const [iid] of activeInfiltrations(ctx.state)) advanceInfiltration(ctx, iid);
  completeInfiltrations(ctx);
  const key = (i: InfiltrationIntent) => [-i.priority_score, i.actor_id, i.target_region];
  for (const intent of [...intents].sort((x, y) => compareTuple(key(x), key(y)))) startInfiltration(ctx, intent);
}

function advanceInfiltration(ctx: Context, iid: string): void {
  const { state, config: cfg } = ctx;
  const i = state.infiltrations![iid];
  const { actor, target_faction: targetFaction } = i;
  const agent = req(req(state.persons, i.agent).stats, 'intellect');
  const defense = headStat(cfg, state, targetFaction, 'intellect');
  const traces: RngTrace[] = [];
  const scope = `${iid}:${ctx.month_index}`;
  const progressDelta = rngDelta(ctx.rng, ctx.amplitude, 'infiltration_progress', scope, 2500, traces);
  const exposeDelta = rngDelta(ctx.rng, ctx.amplitude, 'infiltration_expose', scope, 2500, traces);
  const delta = Math.max(0, safeInt(cfg.INFILTRATION_BASE_PROGRESS + floorDiv(agent - defense, 2) + progressDelta));
  const exposeScore = safeInt(defense - agent + exposeDelta);
  const result = exposeScore >= cfg.INFILTRATION_EXPOSE_THRESHOLD ? 'infiltration_exposed'
    : delta === 0 ? 'infiltration_stalled' : 'infiltration_progressed';

  const record = ctx.emit(result, {
    regionId: i.target_region,
    roles: { actor, agent: i.agent, target_faction: targetFaction },
    causalLinks: [i.last_incident_id],
    outcome: { infiltration_id: iid, delta, expose_score: exposeScore },
  });
  record.rng_traces.push(...traces);
  const diffs = record.state_diffs;
  ctx.set(diffs, 'infiltrations', iid, 'last_incident_id', record.incident_id);
  if (result === 'infiltration_exposed') {
    recordMeansFailure(ctx, {
      faction: actor, means: 'infiltration', target_kind: 'region', target: i.target_region,
      against: targetFaction, cause: 'other',
    });
    ctx.set(diffs, 'infiltrations', iid, 'phase', 'exposed');
    reconcileAbdication(ctx, i.actor, record.state_diffs);
    if (targetFaction !== null && relationKind(state, actor, targetFaction) !== 'war') {
      setPairRelation(ctx, diffs, actor, targetFaction, 'hostile');
    }
    // 浸透の露見で友好度が下がる（§11-70）
    if (targetFaction !== null) addAffinity(ctx, diffs, actor, targetFaction, -cfg.AFFINITY_EXPOSED_LOSS);
    return;
  }
  ctx.set(diffs, 'infiltrations', iid, 'months_active', safeInt(i.months_active + 1));
  if (result === 'infiltration_progressed') {
    ctx.set(diffs, 'infiltrations', iid, 'progress', Math.min(100, safeInt(i.progress + delta)));
  }
  record.outcome.progress = i.progress;
}

function completeInfiltrations(ctx: Context): void {
  const state = ctx.state;
  const rank = ([iid, i]: [string, Infiltration]) =>
    [-i.progress, -req(req(state.persons, i.agent).stats, 'intellect'), i.actor, iid];

  const done = activeInfiltrations(state).filter(([, i]) => i.progress >= 100);
  for (const rid of [...new Set(done.map(([, i]) => i.target_region))].sort(compareStr)) {
    // 前の完了で中断・巻き戻しされた分は外す
    const ready = done.filter(([, i]) => i.target_region === rid && i.phase === 'active' && i.progress >= 100);
    if (ready.length) completeInfiltration(ctx, [...ready].sort((x, y) => compareTuple(rank(x), rank(y)))[0][0]);
  }
}

/**
 * 本領は、まとまった家が野戦で負けていないうちは、内応だけでは移らない（§11-106）。
 * まとまりは当主の統率と政治の和が100以上（§11-31 の裁量が1になるのと同じ境）でみる。
 */
function seatHolds(ctx: Context, actor: string, rid: string): boolean {
  const { state, config: cfg } = ctx;
  const { controller, occupier } = req(state.regions, rid);
  if (cfg.SEAT_RESIST_ENABLED !== 1 || controller === null || occupier !== null) return false;
  const faction = req(state.factions, controller);
  if (seatOf(faction) !== rid || faction.head === null) return false;
  const head = req(state.persons, faction.head);
  return head.alive && !head.minor && req(head.stats, 'leadership') + req(head.stats, 'politics') >= 100
    && !(state.seat_wins ?? []).some((w) => w.actor === actor && w.other === controller && w.region === rid
      && ctx.month_index - w.month_index <= cfg.REASON_WINDOW_MONTHS);
}

/** 支配は移らず、内応した守備兵が散り、その地域に拠点を持つ家臣のうち忠誠が最も低い1人が揺らぐ。 */
function resistInfiltration(ctx: Context, iid: string): void {
  const { state, config: cfg } = ctx;
  const { actor, agent, target_region: rid, last_incident_id: last } = state.infiltrations![iid];
  const r = req(state.regions, rid);
  const controller = r.controller!;
  const record = ctx.emit('infiltration_resisted', {
    regionId: rid,
    roles: { actor, agent, target_faction: controller },
    causalLinks: [last],
    outcome: { infiltration_id: iid },
  });
  const diffs = record.state_diffs;
  recordSeatResistance(ctx, actor, controller, rid);
  ctx.set(diffs, 'infiltrations', iid, 'phase', 'aborted');
  ctx.set(diffs, 'infiltrations', iid, 'last_incident_id', record.incident_id);
  reconcileAbdication(ctx, actor, diffs);
  recordMeansFailure(ctx, {
    faction: actor, means: 'infiltration', target_kind: 'region', target: rid, against: controller, cause: 'other',
  });
  const lost = floorDiv(safeInt(r.garrison * cfg.INFILTRATION_DEFECT_GARRISON_PERCENT), 100);
  disperse(diffs, 'regions', rid, 'garrison', lost);
  ctx.set(diffs, 'regions', rid, 'garrison', safeInt(r.garrison - lost));
  const { head } = state.factions[controller];
  const [wavering] = (r.resource_bases ?? [])
    .filter((pid) => pid !== head && state.persons[pid].alive && state.persons[pid].faction === controller)
    .sort((x, y) => loyaltyOf(state.persons[x]) - loyaltyOf(state.persons[y]) || compareStr(x, y));
  if (wavering) {
    setLoyalty(ctx, diffs, wavering,
      Math.max(0, safeInt(loyaltyOf(state.persons[wavering]) - cfg.INTRIGUE_LOYALTY_DROP)));
  }
}

function completeInfiltration(ctx: Context, iid: string): void {
  const { state, config: cfg } = ctx;
  const i = state.infiltrations![iid];
  const { actor, target_region: rid } = i;
  if (seatHolds(ctx, actor, rid)) {
    resistInfiltration(ctx, iid);
    return;
  }
  const r = req(state.regions, rid);
  const completed = ctx.emit('infiltration_completed', {
    regionId: rid,
    roles: { actor, agent: i.agent, target_faction: r.controller },
    causalLinks: [i.last_incident_id],
    outcome: { infiltration_id: iid },
  });
  ctx.set(completed.state_diffs, 'infiltrations', iid, 'phase', 'completed');
  reconcileAbdication(ctx, i.actor, completed.state_diffs);
  ctx.set(completed.state_diffs, 'infiltrations', iid, 'last_incident_id', completed.incident_id);

  const record = ctx.emit('control_changed', {
    regionId: rid,
    roles: { attacker: actor, defender: r.controller },
    causalLinks: [completed.incident_id],
    preStateRef: { controller: r.controller, occupier: r.occupier },
    outcome: { controller: actor },
  });
  const diffs = record.state_diffs;
  // 浸透の完了（支配の移譲）で友好度が下がる（§11-70）
  if (r.controller !== null && r.controller !== actor) {
    addAffinity(ctx, diffs, actor, r.controller, -cfg.AFFINITY_INFILTRATION_LOSS);
  }
  const occupier = r.occupier;
  const occCid = r.occupying_campaign_id;
  if (occupier !== null && occupier !== actor) {
    abortCampaign(ctx, occCid!, record.incident_id, 'aborted_control_changed');
  }

  let defected = floorDiv(safeInt(r.garrison * cfg.INFILTRATION_DEFECT_GARRISON_PERCENT), 100);
  acceptPatron(ctx, diffs, actor, r.controller, rid);
  disperse(diffs, 'regions', rid, 'garrison', safeInt(r.garrison - defected));
  // 動員可能兵は住民と徴募基盤であり、支配者が替わっても地域に残る（§11-65）。既定では従来どおり散らす
  if (cfg.INFILTRATION_KEEP_MOBILIZABLE !== 1) {
    disperse(diffs, 'regions', rid, 'mobilizable', r.mobilizable_troops);
    ctx.set(diffs, 'regions', rid, 'mobilizable_troops', 0);
  }
  ctx.takeControl(diffs, rid, actor);
  if (occupier === actor) {
    // 自軍の占領は定着させ、占領軍と携行物資を合流させる
    const c = req(state.campaigns, occCid!);
    record.campaign_id = occCid;
    defected = safeInt(defected + c.troops_active);
    ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(r.supply_stock + c.supply_carried));
    clearOccupation(ctx, diffs, rid);
    closeCampaign(ctx, diffs, occCid!, 'completed');
  }
  ctx.set(diffs, 'regions', rid, 'garrison', defected);
  afterConquest(ctx,record);
  reconcileInfiltrations(ctx, record.incident_id);
}

function startInfiltration(ctx: Context, intent: InfiltrationIntent): void {
  const { state, config: cfg } = ctx;
  const { actor_id: actor, agent_id: agent, target_region: rid } = intent;
  const faction = req(state.factions, actor);
  const roles = { actor, agent };
  let reason: string | null;
  if (!(canAct(state, actor) && faction.head === intent.deciding_head_id)) reason = 'actor_unavailable';
  else if (!isFreeAgent(state, agent, actor, ctx.config.NON_COMBATANT_WIFE_ENABLED === 1)) reason = 'agent_unavailable';
  else if (faction.treasury_supply < cfg.INFILTRATION_LAUNCH_SUPPLY) reason = 'insufficient_supply';
  else reason = infiltrationTargetProblem(state, cfg, ctx.month_index, actor, rid);
  if (reason) {
    reject(ctx, 'infiltration', reason, roles, rid);
    return;
  }

  const iid = `inf-${ctx.month_index}-${actor}-${rid}`;
  const targetFaction = state.regions[rid].controller;
  const record = ctx.emit('infiltration_started', {
    causalLinks:[intent.nominal_cause?.against === targetFaction ? intent.nominal_cause?.incident_id : null],
    regionId: rid, roles: { ...roles, target_faction: targetFaction }, outcome: { infiltration_id: iid },
  });
  const diffs = record.state_diffs;
  ctx.set(diffs, 'factions', actor, 'treasury_supply',
    safeInt(faction.treasury_supply - cfg.INFILTRATION_LAUNCH_SUPPLY));
  const entry: Infiltration = {
    actor, target_region: rid, target_faction: targetFaction, agent,
    progress: 0, phase: 'active', start_month: ctx.month_index, months_active: 0,
    last_incident_id: record.incident_id,
  };
  (state.infiltrations ??= {})[iid] = entry;
  diffs.push({ path: `infiltrations.${iid}`, before: null, after: { ...entry } });
  reconcileAbdication(ctx, actor, diffs);
}

// §11-112 過去の月の履歴を読まず、再開に必要な情報を関係に残す。
function periodStartMonth(state: State): number {
  const start = state.period.start;
  return typeof start === 'number' ? start : lineage.monthIndex(start[0], start[1]);
}

function orderedRelations(state: State, ...kinds: string[]) {
  return req(state, 'relations').filter(r => kinds.includes(req(r, 'kind')))
    .map(rel => ({ rel, pair: [...req(rel, 'between')].sort(compareStr) as [string, string] }))
    .sort((x, y) => compareTuple(x.pair, y.pair));
}

function currentIncidents(ctx: Context) {
  let first = ctx.chronicle.length;
  while (first && ctx.chronicle[first - 1].month_index === ctx.month_index) first--;
  return ctx.chronicle.slice(first);
}

function infiltratingBetween(state: State, a: string, b: string) {
  return activeInfiltrations(state).some(([, i]) =>
    (i.actor === a && i.target_faction === b) || (i.actor === b && i.target_faction === a));
}

export function expireTruces(ctx: Context): void {
  if (!ctx.config.WAR_STALEMATE_MONTHS) return;
  for (const { rel, pair: [a, b] } of orderedRelations(ctx.state, 'truce')) {
    if (rel.expires_month === undefined || rel.expires_month > ctx.month_index) continue;
    const record = ctx.emit('relation_changed', {
      roles: { factions: [a, b] },
      outcome: { relation: 'hostile', previous: 'truce', reason: 'truce_expired' },
    });
    setPairRelation(ctx, record.state_diffs, a, b, 'hostile', { addGrievance: false });
  }
}

export function resolveWarTruces(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  const window = cfg.WAR_STALEMATE_MONTHS;
  if (!window) return;
  const events = currentIncidents(ctx).filter(i => i.kind === 'battle' || i.kind === 'control_changed');
  for (const { rel, pair: [a, b] } of orderedRelations(state, 'war', 'truce')) {
    if (rel.kind === 'war') {
      rel.since_month ??= periodStartMonth(state);
      const p = rel.war_progress ??= { last_month: rel.since_month, attacks_a: [], attacks_b: [] };
      for (const i of events) {
        const { attacker, defender } = i.roles;
        if (!(attacker === a && defender === b || attacker === b && defender === a)) continue;
        if (i.kind === 'control_changed' || i.outcome.battle_outcome === 'attacker_victory') {
          p.last_month = month;
          p.attacks_a = [];
          p.attacks_b = [];
        } else {
          (attacker === a ? p.attacks_a : p.attacks_b).push(month);
        }
      }
      p.attacks_a = p.attacks_a.filter(m => month - m <= window);
      p.attacks_b = p.attacks_b.filter(m => month - m <= window);
    }
    if (isStub(state, a) || isStub(state, b)) continue;
    if (dissolveIfCollapsed(ctx, [a, b], rel.kind)) continue;
    const p = rel.war_progress;
    if (rel.kind !== 'war' || !p || month - rel.since_month! < window || month - p.last_month < window
      || !canAct(state, a) || !canAct(state, b) || infiltratingBetween(state, a, b)) continue;
    const campaigns = campaignsBetween(state, a, b);
    if (campaigns.some(id => ['occupying', 'besieging'].includes(state.campaigns[id].phase))) continue;
    const min = cfg.WAR_STALEMATE_MIN_BATTLES_EACH;
    const stalled = p.attacks_a.length >= min && p.attacks_b.length >= min;
    const isolated = !campaigns.length && !p.attacks_a.length && !p.attacks_b.length
      && !Object.values(state.regions).some(r => r.controller === a && r.neighbors.some(n => state.regions[n].controller === b));
    if (!stalled && !isolated) continue;
    const expiresMonth = safeInt(month + cfg.TRUCE_DURATION_MONTHS);
    const record = ctx.emit('relation_changed', {
      roles: { factions: [a, b] },
      outcome: { relation: 'truce', previous: 'war', reason: stalled ? 'stalemate' : 'no_contact', expires_month: expiresMonth },
    });
    setPairRelation(ctx, record.state_diffs, a, b, 'truce', { expiresMonth });
    abortCampaignsBetween(ctx, a, b, record.incident_id, 'aborted_truce_formed');
    reconcileInfiltrations(ctx, record.incident_id);
  }
}

/** fid の支配地域に隣接する他勢力。控えた集合を返すので、書き換えない。 */
function adjacentFactionSet(state: State, fid: string): ReadonlySet<string> {
  return cached(state, 'adjacentSet', fid, () => {
    const found = new Set<string>();
    for (const r of Object.values(state.regions)) {
      if (r.controller !== fid) continue;
      for (const n of req(r, 'neighbors')) {
        const other = req(state.regions, n).controller;
        if (other !== null && other !== fid) found.add(other);
      }
    }
    return found;
  });
}

function isAllyOrSub(state: State, a: string, b: string): boolean {
  const k = relationKind(state, a, b);
  return k === 'alliance' || k === 'subordinate';
}

/** `exclude` との和睦で「別の敵」に数える家。出兵してきただけの接しない敵は、`exclude` と領地が接するときだけ数える。 */
function otherEnemiesForPeace(state: State, cfg: ConfigValues, fid: string, exclude: string): string[] {
  const adj = adjacentFactionSet(state, fid);
  return sortedKeys(state.factions).filter((e) => {
    if (e === fid || e === exclude || !state.factions[e].exists) return false;
    if (!ENEMY_KINDS.includes(relationKind(state, fid, e))) return false;
    if (adj.has(e)) return true;
    return cfg.WAR_MUTUAL_PEACE === 1 && adj.has(exclude) && hasMarchedOn(state, e, fid);
  });
}

function sharesBridgeRegion(state: State, a: string, b: string): boolean {
  for (const r of Object.values(state.regions)) {
    const c = r.controller;
    if (c === null || c === a || c === b || !state.factions[c]?.exists) continue;
    const neighbors = req(r, 'neighbors');
    let touchesA = false;
    let touchesB = false;
    for (const n of neighbors) {
      const nc = req(state.regions, n).controller;
      if (nc === a) touchesA = true;
      else if (nc === b) touchesB = true;
    }
    if (!touchesA || !touchesB) continue;
    if (ENEMY_KINDS.includes(relationKind(state, a, c)) || ENEMY_KINDS.includes(relationKind(state, b, c))) {
      return true;
    }
  }
  return false;
}

function mutualPeaceEligible(state: State, cfg: ConfigValues, month: number, a: string, b: string,
  allowExisting: boolean): { ok: boolean; ahead: boolean } {
  if (isStub(state, a) || isStub(state, b) || !canAct(state, a) || !canAct(state, b)
    || isCollapsed(state, a) || isCollapsed(state, b)
    || isSettling(state, cfg, a, month) || isSettling(state, cfg, b, month)
    || campaignsBetween(state, a, b).length > 0) {
    return { ok: false, ahead: false };
  }
  if (!allowExisting && cfg.PEACE_HOLDS === 1 && hasRecentReason(state, cfg, month, 'alliance', a, b)) {
    return { ok: false, ahead: false };
  }
  const adjA = adjacentFactionSet(state, a);
  const adjacent = adjA.has(b);
  const rel = relationKind(state, a, b);
  let ahead = false;
  if (allowExisting && isMutualPeace(state, a, b)) {
    if (!adjacent) {
      if (cfg.PEACE_AHEAD !== 1 || !sharesBridgeRegion(state, a, b)) return { ok: false, ahead: false };
      ahead = true;
    }
  } else if (adjacent) {
    const okRel = rel === null || rel === 'hostile' || (cfg.WAR_MUTUAL_PEACE === 1 && rel === 'war');
    if (!okRel) return { ok: false, ahead: false };
  } else if (cfg.PEACE_AHEAD === 1) {
    if (rel !== null || !sharesBridgeRegion(state, a, b)) return { ok: false, ahead: false };
    ahead = true;
  } else {
    return { ok: false, ahead: false };
  }
  const enemiesA = otherEnemiesForPeace(state, cfg, a, b);
  const enemiesB = otherEnemiesForPeace(state, cfg, b, a);
  if (!enemiesA.length || !enemiesB.length) return { ok: false, ahead };
  if (enemiesA.some((e) => isAllyOrSub(state, b, e)) || enemiesB.some((e) => isAllyOrSub(state, a, e))) {
    return { ok: false, ahead };
  }
  const troopsA = factionTotalTroops(state, a);
  const troopsB = factionTotalTroops(state, b);
  const sumA = enemiesA.reduce((acc, e) => safeInt(acc + factionTotalTroops(state, e)), 0);
  const sumB = enemiesB.reduce((acc, e) => safeInt(acc + factionTotalTroops(state, e)), 0);
  const overA = safeInt(sumA + troopsB) > troopsA;
  const overB = safeInt(sumB + troopsA) > troopsB;
  const ok = ahead ? (overA || overB) : (overA && overB);
  return { ok, ahead };
}

/**
 * 互いに別の敵へ向かうための和睦（Issue #226 試作）。
 * MUTUAL_PEACE / WAR_MUTUAL_PEACE / PEACE_HOLDS / PEACE_AHEAD を扱う。
 * 月末の同じ盤面で全部の組を判定してから、解く・結ぶをまとめて行う（結果が勢力 ID の順に依らない）。
 */
export function resolveMutualPeaces(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (cfg.MUTUAL_PEACE !== 1) return;

  const events = currentIncidents(ctx).filter((i) => i.kind === 'battle' || i.kind === 'control_changed');
  const attacked = new Set<string>();
  for (const e of events) {
    const ag = e.roles.attacker;
    const vi = e.roles.defender;
    if (typeof ag === 'string' && typeof vi === 'string' && ag !== vi) {
      attacked.add(`${ag}>${vi}`);
    }
  }
  const attackedAllyOf = (aggressor: string, observer: string): boolean =>
    sortedKeys(state.factions).some((v) =>
      v !== aggressor && v !== observer && isAllyOrSub(state, observer, v) && attacked.has(`${aggressor}>${v}`));

  const changes: { pair: [string, string]; previous: string | null; next: 'truce' | 'hostile' | null; reason: string;
    options: { addGrievance?: boolean; mutualPeace?: MutualPeaceMeta } }[] = [];

  // 1. 既存の相互和睦の解消判定
  for (const { rel, pair: [a, b] } of orderedRelations(state, 'truce')) {
    if (!rel.mutual_peace) continue;
    const mp = rel.mutual_peace;
    const end = (reason: string): void => {
      changes.push({ pair: [a, b], previous: 'truce', next: mp.from_war ? 'hostile' : null, reason, options: { addGrievance: false } });
    };
    if (isCollapsed(state, a) || isCollapsed(state, b) || !canAct(state, a) || !canAct(state, b)) {
      end('mutual_peace_ended');
      continue;
    }
    if (cfg.PEACE_HOLDS === 1) {
      if (attackedAllyOf(a, b) || attackedAllyOf(b, a)) {
        changes.push({ pair: [a, b], previous: 'truce', next: 'hostile', reason: 'mutual_peace_ally_attacked', options: {} });
        continue;
      }
      const curHeads: [string | null, string | null] = [state.factions[a].head ?? null, state.factions[b].head ?? null];
      if (mp.heads && (mp.heads[0] !== curHeads[0] || mp.heads[1] !== curHeads[1])) {
        const check = mutualPeaceEligible(state, cfg, month, a, b, true);
        if (check.ok) {
          mp.heads = curHeads;
          mp.ahead = check.ahead;
        } else {
          end('mutual_peace_head_changed');
        }
      }
    } else if (!mutualPeaceEligible(state, cfg, month, a, b, true).ok) {
      end('mutual_peace_ended');
    }
  }

  // 2. 新規の相互和睦の成立判定
  const fids = sortedKeys(state.factions);
  // 全組の判定は状態を書き換えないので、読み取り結果を控える（反映は次の 3.）
  withReadCache(state, () => {
    for (let i = 0; i < fids.length; i++) {
      for (let j = i + 1; j < fids.length; j++) {
        const a = fids[i], b = fids[j];
        const check = mutualPeaceEligible(state, cfg, month, a, b, false);
        if (!check.ok) continue;
        const previous = relationKind(state, a, b);
        changes.push({
          pair: [a, b], previous, next: 'truce', reason: check.ahead ? 'mutual_peace_ahead' : 'mutual_peace',
          options: {
            mutualPeace: {
              from_war: previous === 'war',
              heads: [state.factions[a].head ?? null, state.factions[b].head ?? null],
              ahead: check.ahead,
            },
          },
        });
      }
    }
  });

  // 3. まとめて反映する
  for (const { pair: [a, b], previous, next, reason, options } of changes) {
    const record = ctx.emit('relation_changed', {
      roles: { factions: [a, b] },
      outcome: { relation: next, previous, reason },
    });
    setPairRelation(ctx, record.state_diffs, a, b, next, options);
    if (next === 'truce') reconcileInfiltrations(ctx, record.incident_id);
  }
}

function publicConflict({ kind, roles, outcome }: Incident) {
  switch (kind) {
    case 'battle': case 'control_changed': return [roles.attacker, roles.defender];
    case 'intrigue_exposed': case 'infiltration_exposed': return [roles.actor, roles.target_faction];
    case 'vassal_independence': return [roles.faction, roles.overlord];
    case 'alliance_dissolved': case 'alliance_broken':
      if (kind === 'alliance_dissolved' && outcome.reason !== 'third_party_aggression') return;
      if (Array.isArray(roles.factions)) return roles.factions;
  }
}

export function resolveHostileSoftening(ctx: Context): void {
  const { state, month_index: month } = ctx;
  const duration = ctx.config.HOSTILE_SOFTEN_MONTHS;
  if (!duration) return;
  const conflicts = currentIncidents(ctx).map(publicConflict);
  for (const { rel, pair: [a, b] } of orderedRelations(state, 'hostile')) {
    rel.last_month ??= periodStartMonth(state);
    if (conflicts.some(pair => pair?.includes(a) && pair.includes(b))) rel.last_month = month;
    const elapsed = month - rel.last_month;
    if (elapsed < Math.max(1, floorDiv(duration, 2))
      || [a, b].some(fid => isStub(state, fid) || !canAct(state, fid) || isCollapsed(state, fid))
      || campaignsBetween(state, a, b).length || infiltratingBetween(state, a, b)
      || warGrievance(state, month, a, b) || warGrievance(state, month, b, a)) continue;
    if (elapsed < duration && !(strategicMotives(state, a, b)[0] && strategicMotives(state, b, a)[0])) continue;
    const record = ctx.emit('relation_changed', {
      roles: { factions: [a, b] },
      outcome: { relation: null, previous: 'hostile', reason: elapsed >= duration ? 'hostile_cooled' : 'hostile_reconciled' },
    });
    setPairRelation(ctx, record.state_diffs, a, b, null);
  }
}
