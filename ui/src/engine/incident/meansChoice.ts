/**
 * 手段の比較・排他化と失敗補正（Issue #248、DESIGN_11 §11-76）。乱数と年代記には触れない。
 * 既存の点は「実行してよいか」の門にだけ使い、門を通った候補はここで出す評価点で比べる。
 */
import { type Context, observationMonthsLeft } from './processes.ts';
import { compareStr, compareTuple, floorDiv, req, safeInt } from './pycompat.ts';
import * as repertoire from './repertoire.ts';
import type { MeansKind } from './strategicGoal.ts';
import { crossingSupplyPercent, marchSupplyNeed, occupationMonthlySupply } from './terrain.ts';
import type { ConfigValues, MeansFailure, State } from './types.ts';

export type TargetKind = 'region' | 'person' | 'faction';

export interface MeansOffer {
  means: MeansKind;
  kind: TargetKind;
  target: string;
  /** 既存の点（門と同点の順序に使う）。 */
  score: number;
  /** 出発地（侵攻）か工作員（浸透）のID。ほかは空。 */
  agent: string;
  /** 侵攻だけが持つ。 */
  force?: { troops: number; attack: number; effVisible: number };
}

/** 評価点の内訳。value = floor(contribution × prospect / 100) − cost − risk − failure。 */
export interface MeansValue {
  contribution: number;
  prospect: number;
  cost: number;
  risk: number;
  failure: number;
  /** 守備の観測が有効なため引かなかった、守備力が原因の失敗補正。 */
  excused: number;
  value: number;
}

const percent = (value: number) => Math.min(100, Math.max(0, value));
/** amount が使える兵糧に占める割合。 */
const share = (amount: number, available: number) =>
  percent(floorDiv(safeInt(amount * 100), Math.max(1, available)));

/** 目標の地域を今持っている、自分以外の勢力（支配者と占領者）。 */
function goalHolders(state: State, fid: string, goal: string): string[] {
  const r = req(state.regions, goal);
  return [r.controller, r.occupier].filter((h): h is string => h !== null && h !== fid);
}

export function isRelated(state: State, fid: string, goal: string,
  offer: Pick<MeansOffer, 'means' | 'kind' | 'target'>): boolean {
  if (offer.kind === 'region') return offer.target === goal;
  const holders = goalHolders(state, fid, goal);
  if (offer.kind === 'person') {
    const faction = req(state.persons, offer.target).faction;
    return faction !== null && holders.includes(faction);
  }
  if (holders.includes(offer.target)) return false;
  const opposes = (a: string, b: string) => ['war', 'hostile'].includes(repertoire.relationKind(state, a, b) ?? '');
  return holders.some((h) => opposes(fid, h) && opposes(offer.target, h));
}

/** 解決処理の成否の相手。失敗の記録はこれが一致する間だけ効く。 */
function counterpart(state: State, offer: MeansOffer): string | null {
  if (offer.kind === 'faction') return offer.target;
  if (offer.kind === 'person') return req(state.persons, offer.target).faction;
  const r = req(state.regions, offer.target);
  return offer.means === 'invasion' ? r.occupier ?? r.controller : r.controller;
}

export function remainingPoints(failure: MeansFailure, cfg: ConfigValues, month: number): number {
  const months = cfg.MEANS_FAILURE_MONTHS;
  const age = Math.min(months, Math.max(0, month - failure.month_index));
  return floorDiv(safeInt(failure.points * (months - age)), months);
}

function failurePenalty(state: State, cfg: ConfigValues, month: number, fid: string, offer: MeansOffer) {
  let failure = 0;
  let excused = 0;
  if (cfg.MEANS_FAILURE_POINTS === 0) return { failure, excused };
  const against = counterpart(state, offer);
  for (const f of state.means_failures ?? []) {
    if (f.faction !== fid || f.means !== offer.means || f.target_kind !== offer.kind
      || f.target !== offer.target || f.against !== against) continue;
    const left = remainingPoints(f, cfg, month);
    // 守備の観測がすでに門と見込みを下げている間は、同じ敗因を二重に引かない
    const observed = f.cause === 'defense' && (state.defense_observations ?? []).some((o) =>
      o.attacker === fid && o.target === f.target && o.defender === f.against
      && o.month_index >= f.month_index && observationMonthsLeft(o, cfg, month) > 0);
    if (observed) excused += left;
    else failure += left;
  }
  return { failure: percent(failure), excused: percent(excused) };
}

type Terms = Pick<MeansValue, 'contribution' | 'prospect' | 'cost' | 'risk'>;

function invasionTerms(state: State, cfg: ConfigValues, fid: string, offer: MeansOffer): Terms {
  const { troops, attack, effVisible } = offer.force!;
  const origin = offer.agent;
  const defense = floorDiv(safeInt(effVisible * cfg.BATTLE_DECISIVE_RATIO_PERCENT), 100);
  const prospect = defense <= 0 ? 100 : percent(floorDiv(safeInt(attack * 100), safeInt(attack + defense)));
  const march = marchSupplyNeed(cfg, troops, crossingSupplyPercent(cfg, state.regions, origin, offer.target));
  const upkeep = safeInt(occupationMonthlySupply(cfg, state.regions, origin, offer.target, troops)
    * Math.max(1, cfg.CONSOLIDATION_MONTHS - 1));
  const supply = share(safeInt(march + upkeep),
    safeInt(req(state.regions, origin).supply_stock + req(state.factions, fid).treasury_supply));
  return {
    contribution: 100, prospect,
    cost: percent(supply + cfg.CAMPAIGN_END_EXHAUSTION),
    risk: percent(floorDiv(safeInt((100 - prospect) * cfg.DEFEAT_EXHAUSTION_GAIN), 100)),
  };
}

function infiltrationTerms(state: State, cfg: ConfigValues, fid: string, offer: MeansOffer): Terms {
  const holder = req(state.regions, offer.target).controller;
  const difference = req(req(state.persons, offer.agent).stats, 'intellect')
    - repertoire.headStat(cfg, state, holder, 'intellect');
  const monthly = percent(50 + cfg.INFILTRATION_EXPOSE_THRESHOLD + difference);
  const progress = Math.max(0, cfg.INFILTRATION_BASE_PROGRESS + floorDiv(difference, 2));
  const treasury = req(state.factions, fid).treasury_supply;
  if (progress === 0) return { contribution: 100, prospect: 0, cost: 100, risk: 0 };
  const months = floorDiv(100 + progress - 1, progress);
  let prospect = 100;
  for (let i = 0; i < months; i++) prospect = floorDiv(prospect * monthly, 100);
  const supply = safeInt(cfg.INFILTRATION_LAUNCH_SUPPLY + cfg.INFILTRATION_MONTHLY_SUPPLY * months);
  return { contribution: 100, prospect, cost: share(supply, treasury), risk: 0 };
}

function intrigueTerms(state: State, cfg: ConfigValues, fid: string, offer: MeansOffer): Terms {
  const kind = offer.kind as 'person' | 'region';
  const margin = repertoire.headStat(cfg, state, fid, 'intellect')
    - repertoire.intrigueDefense(state, cfg, kind, offer.target);
  const prospect = percent(50 + margin - cfg.INTRIGUE_SUCCESS_MARGIN);
  return {
    contribution: percent(kind === 'person' ? cfg.INTRIGUE_LOYALTY_DROP : cfg.INTRIGUE_INFILTRATION_BOOST),
    prospect,
    cost: share(cfg.INTRIGUE_SUPPLY_COST, req(state.factions, fid).treasury_supply),
    risk: percent(floorDiv(safeInt((100 - prospect) * cfg.INTRIGUE_EXPOSED_EXHAUSTION_GAIN), 100)),
  };
}

function allianceTerms(state: State, cfg: ConfigValues, fid: string, offer: MeansOffer): Terms {
  // 相手の承諾点は読まない。公に見える項だけを相手の立場で計算し、人柄は代替値にする
  const proxy = repertoire.publicAllianceScore(state, cfg, offer.target, fid);
  return {
    contribution: cfg.MEANS_ALLIANCE_CONTRIBUTION,
    prospect: percent(50 + proxy - cfg.ALLIANCE_ACCEPT_THRESHOLD),
    cost: 0, risk: 0,
  };
}

const TERMS = {
  invasion: invasionTerms, infiltration: infiltrationTerms, intrigue: intrigueTerms, alliance: allianceTerms,
};

export function offerValue(state: State, cfg: ConfigValues, month: number, fid: string, offer: MeansOffer): MeansValue {
  const terms = TERMS[offer.means](state, cfg, fid, offer);
  const { failure, excused } = failurePenalty(state, cfg, month, fid, offer);
  const value = safeInt(floorDiv(terms.contribution * terms.prospect, 100) - terms.cost - terms.risk - failure);
  return { ...terms, failure, excused, value };
}

const MEANS_ORDER: MeansKind[] = ['invasion', 'infiltration', 'intrigue', 'alliance'];
const KIND_ORDER: TargetKind[] = ['person', 'region', 'faction'];

export type Valued = MeansOffer & { detail: MeansValue };

/** 評価点の順。同点は 手段 → 既存の点が高い順 → 対象の種類 → 対象ID → 出発地か工作員のID。 */
export function rankOffers(offers: Valued[]): Valued[] {
  const key = (o: Valued) => [-o.detail.value, MEANS_ORDER.indexOf(o.means), -o.score, KIND_ORDER.indexOf(o.kind)];
  return [...offers].sort((a, b) => compareTuple(key(a), key(b))
    || compareStr(a.target, b.target) || compareStr(a.agent, b.agent));
}

// ---------------------------------------------------------------- 失敗補正の状態

export const recordsFailures = (cfg: ConfigValues): boolean =>
  cfg.MEANS_COMPARISON_ENABLED === 1 && cfg.MEANS_FAILURE_POINTS > 0;

/** 解決処理が失敗を確定した時点で呼ぶ。同じキーは残りに積み、上限は100。 */
export function recordMeansFailure(ctx: Context,
  failed: Omit<MeansFailure, 'month_index' | 'points'>): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (!recordsFailures(cfg) || !state.factions[failed.faction]?.exists || state.factions[failed.faction].stub) return;
  const same = (f: MeansFailure) => f.faction === failed.faction && f.means === failed.means
    && f.target_kind === failed.target_kind && f.target === failed.target
    && f.against === failed.against && f.cause === failed.cause;
  const all = state.means_failures ?? [];
  const old = all.find(same);
  const points = Math.min(100, (old ? remainingPoints(old, cfg, month) : 0) + cfg.MEANS_FAILURE_POINTS);
  state.means_failures = [...all.filter((f) => !same(f)), { ...failed, month_index: month, points }];
}

/** 月初の掃除。相手が替わった記録と、残りが0の記録を消す。 */
export function expireMeansFailures(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (!state.means_failures) return;
  state.means_failures = state.means_failures.filter((f) => {
    if (remainingPoints(f, cfg, month) <= 0 || !state.factions[f.faction]?.exists) return false;
    if (f.against !== null && !state.factions[f.against]?.exists) return false;
    if (f.target_kind === 'person') {
      const p = state.persons[f.target];
      return !!p?.alive && p.faction === f.against;
    }
    if (f.target_kind === 'region') {
      const r = state.regions[f.target];
      return (r.occupier ?? r.controller) === f.against;
    }
    return true;
  });
}
