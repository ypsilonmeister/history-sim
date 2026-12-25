/** 判断と過程が通知する計測イベントと、攻略目標の採点の型。型だけを置き、どの層からも読める。 */
import type { DefenseObservation, Incident, StrategicGoal } from './types.ts';

/** estimateInvasion の戻り値。 */
export interface InvasionEstimate {
  attack: number;
  visible: number;
  effVisible: number;
  strength: number;
  observation: DefenseObservation | undefined;
  levyPercent: number;
  /** 見込んだ守将の補正と、既定の守将の補正の差。 */
  commanderDelta: number;
  /** 両側の見積もり（§11-81）が有効なときだけ持つ、出兵する指揮官の補正。 */
  attackerModifier?: number;
  terrain: number;
}

export type ProbeEvent =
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
  | { kind: 'garrison_relief'; rid: string; from: string; amount: number }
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
  estimate: InvasionEstimate;
  net?: number;
  terms: Record<'strength' | 'leader' | 'consent' | 'request' | 'justification' | 'rear' | 'pretext' | 'value' | 'cost' | 'noise' | 'burden' | 'adjustment' | 'nominal', number> & { continuity?: number; alliance?: number; level?: number };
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
  /** 同盟の提案側の規則（§11-86）で外した候補の数。両方に当たる相手は no_motive に数える。 */
  excluded?: { no_motive: number; refused: number };
}

/** 一方の当主から見た同盟の点の内訳。 */
export interface AllianceTerms {
  politics: number;
  ambition: number;
  common_enemy: boolean;
  adjacent_threat: boolean;
  hostile: boolean;
  /** 政治 + 加点 − floor(野望/4) − 敵対。揺らぎを含まない。 */
  score: number;
}

/** 点で承諾を判定した同盟の提案（予定の打診を含む。§11-86）。状態・年代記・乱数には触れない。 */
export interface AllianceProbeEvent {
  month: number;
  proposer: string;
  target: string;
  scheduled?: string;
  proposerTerms: AllianceTerms;
  targetTerms: AllianceTerms;
  /** 組で共有する承諾の揺らぎ。振幅0では0。 */
  noise: number;
  /** targetTerms.score + noise。閾値未満なら相手自身が断っている。 */
  answer: number;
  /** 年代記の accept_score。組の answer の最小値。 */
  acceptScore: number;
  formed: boolean;
}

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

/** 手段の評価点の内訳。value = floor(contribution × prospect / 100) − cost − risk − failure。 */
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

/** その手段で評価点が最大の、目標に関係する候補。 */
export type MeansComparison = MeansValue & { target: string; result: 'won' | 'outbid' | 'not_worth' };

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
