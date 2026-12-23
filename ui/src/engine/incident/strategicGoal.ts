/**
 * 攻略目標の維持（Issue #238、DESIGN_11 §11-75）の純関数と、戦略判断の計測イベント。
 * 状態・乱数・年代記には触れない。候補の採点は evaluateDecisions が行う。
 */
import { compareStr, compareTuple } from './pycompat.ts';
import { isFriendly } from './state.ts';
import type { MeansValue } from './meansChoice.ts';
import type { InvasionEvaluation } from './processes.ts';
import type { State, StrategicGoal } from './types.ts';

export type GoalReleaseReason = 'achieved' | 'friendly' | 'adjacency_lost';

/** 目標になりうる（出発地, 地域）の採点。 */
export interface GoalCandidate {
  target: string;
  origin: string;
  /** 閾値を通るか。兵・兵糧が不足する組は必ず通らない。 */
  passes: boolean;
  short: boolean;
  /** 侵攻の順位に使う点。 */
  score: number;
  terms: InvasionEvaluation['terms'];
}

export type MeansKind = 'invasion' | 'alliance' | 'intrigue' | 'infiltration';

export interface MeansRecord {
  /** chosen: 意図が作られた / declined: 閾値未満 / no_candidates: 候補0件 / gated: 評価前に停止 */
  state: 'chosen' | 'declined' | 'no_candidates' | 'gated' | 'outbid' | 'not_worth';
  target?: string;
  score?: number;
  threshold?: number;
  gate?: string;
  /** 目標についての比較の結果（§11-76）。関係する候補が比較に入った手段だけが持つ。 */
  comparison?: MeansComparison;
}

/** その手段で評価点が最大の、目標に関係する候補。 */
export type MeansComparison = MeansValue & { target: string; result: 'won' | 'outbid' | 'not_worth' };

/** 勢力・月ごとの判断（読み取り専用）。 */
export interface StrategyProbeEvent {
  month: number;
  faction: string;
  maker: string | null;
  goal: Omit<StrategicGoal, 'faction'> | null;
  status: 'disabled' | 'none' | 'selected' | 'continued';
  ended: { target: string; reason: GoalReleaseReason | 'maker_changed' } | null;
  recalculated: boolean;
  priority: GoalCandidate | null;
  leader: { target: string; score: number } | null;
  /** 目標へ出兵できない理由。出兵できるか、目標がなければ空。 */
  blocked: string[];
  means: Record<MeansKind, MeansRecord>;
  chosen: MeansKind[];
  idle: 'waited' | 'no_candidates' | 'gated' | null;
  /** 以下は手段の比較（§11-76）が有効なときだけ持つ。 */
  comparisonGoal?: string | null;
  goalSource?: 'held' | 'monthly' | 'none';
  selected?: { means: MeansKind; target: string } | null;
  waitReason?: 'not_worth' | 'no_candidates';
  /** 目標に関係する候補が勝ったために出さなかった、関係しない首位。 */
  displaced?: { means: MeansKind; target: string; score: number }[];
  /** 失敗補正がなければ、選ばれる1件か待機の別が変わっていた。 */
  failureChanged?: boolean;
}

/** 目標を解除する理由。上から最初に当たったもの。 */
export function releaseReason(state: State, goal: StrategicGoal): GoalReleaseReason | null {
  const { faction: fid } = goal;
  const target = state.regions[goal.target];
  if (target.controller === fid && target.occupier === null) return 'achieved';
  const opponent = target.occupier === null || target.occupier === fid ? target.controller : target.occupier;
  if (opponent !== null && opponent !== fid && isFriendly(state, fid, opponent)) return 'friendly';
  const adjacent = Object.values(state.regions).some(
    (r) => r.controller === fid && r.occupier === null && r.neighbors.includes(goal.target));
  return adjacent ? null : 'adjacency_lost';
}

/** 優先度の並び: 閾値を通るか、不足の有無、点、地域ID、出発地ID。 */
export function rankGoalCandidates(candidates: GoalCandidate[]): GoalCandidate[] {
  const key = (c: GoalCandidate) => [c.passes ? 0 : 1, c.short ? 1 : 0, -c.score];
  return [...candidates].sort((a, b) => compareTuple(key(a), key(b))
    || compareStr(a.target, b.target) || compareStr(a.origin, b.origin));
}

export interface GoalStep {
  goal: StrategicGoal | null;
  status: 'none' | 'selected' | 'continued';
  replaced: string | null;
  recalculated: boolean;
}

/**
 * 解除の後の選択と、判断者の交替による選び直し。侵攻を評価できる月にだけ呼ぶ。
 * `ranked` は rankGoalCandidates の結果。
 */
export function advanceGoal(state: State, fid: string, goal: StrategicGoal | null, ranked: GoalCandidate[],
  maker: string, month: number): GoalStep {
  const top = ranked[0];
  if (goal === null) {
    return top
      ? { goal: { faction: fid, target: top.target, decided_by: maker, since_month: month },
        status: 'selected', replaced: null, recalculated: false }
      : { goal: null, status: 'none', replaced: null, recalculated: false };
  }
  // 計算し直せない月（自分で占領中・候補なし）は何も変えず、次の月へ延ばす
  if (goal.decided_by === maker || !top || state.regions[goal.target].occupier === fid) {
    return { goal, status: 'continued', replaced: null, recalculated: false };
  }
  const changed = top.target !== goal.target;
  return {
    goal: { faction: fid, target: top.target, decided_by: maker, since_month: month },
    status: changed ? 'selected' : 'continued', replaced: changed ? goal.target : null, recalculated: true,
  };
}

export function idleKind(means: Record<MeansKind, MeansRecord>): StrategyProbeEvent['idle'] {
  const states = Object.values(means).map((m) => m.state);
  if (states.includes('chosen')) return null;
  if (states.some((s) => s === 'declined' || s === 'outbid' || s === 'not_worth')) return 'waited';
  return states.includes('no_candidates') ? 'no_candidates' : 'gated';
}
