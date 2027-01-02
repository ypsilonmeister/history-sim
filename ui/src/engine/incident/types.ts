/** engine/incident の状態と記録の型。キー名は Python 版のスネークケースのまま。 */

export interface RetainerPressurePair {
  head: string;
  successor: string;
}

export interface Person {
  /** Scoped collective commander, never a general free commander. */
  collective_command_only?: boolean;
  pardoned_month?: number | null;
  retainer_pressure_profile?: {
    faction: string;
    independent_authority: boolean;
    support: RetainerPressurePair | null;
  } | null;
  alive: boolean;
  faction: string | null;
  role: string;
  active_campaign_id: string | null;
  stats: Record<string, number>;
  name?: string;
  minor?: boolean;
  birth_month?: number | null;
  died_month?: number | null;
  death_incident_id?: string | null;
  subverted_by?: string | null;
  /** 無所属（浪人）の所在地域（#448 #503）。仕官後は null。 */
  location?: string | null;
  /** 健康区分（無ければ normal）、自然死の積算と、振幅 > 0 で人物ごとに決める限度。 */
  health?: 'robust' | 'normal' | 'frail';
  mortality_load?: number;
  mortality_limit?: number;
}

/** 仮勢力の予定1件。evidence_type と comment は出典の情報で、挙動に使わない。 */
export type ScheduleEntry = {
  id: string;
  month_index: number;
  evidence_type?: string;
  comment?: string;
} & (
  | { action: 'invade'; origin: string; target: string; commander?: string; commit_percent?: number }
  | { action: 'withdraw'; target: string }
  | { action: 'relation'; with: string; relation: string | null }
);

/** 本データが未投入の勢力の仮置き（§11-18）。 */
export interface FactionStub {
  replace_with: string;
  schedule: ScheduleEntry[];
}

export interface NominalCause {
  against: string;
  expires_month: number;
  incident_id: string;
}

/** Experiment #102: an externally attested ongoing collective, not a substitute head.
 * Generation and revision are non-reusable identities supplied by the collective ledger. */
export type DiplomaticPurpose = 'propose_alliance' | 'accept_alliance' | 'make_peace' | 'renew_peace';
export interface CollectiveIdentity { generation: string; revision: string }
export interface DiplomaticMandate extends CollectiveIdentity {
  id: string;
  counterpart: string;
  /** Required when the counterpart is also a collective; binds its generation. */
  counterpart_generation?: string;
  purpose: DiplomaticPurpose;
  from_month: number;
  expires_month: number;
  assent: true | false | null;
}
export interface CollectiveDiplomacy extends CollectiveIdentity {
  active: boolean;
  mandates: DiplomaticMandate[];
}
export interface Faction {
  /** No real world currently supplies this opt-in experimental record. */
  collective_diplomacy?: CollectiveDiplomacy;
  nominal_cause?: NominalCause | null;
  nominal_superior?: string | null;
  nominal_house?: {
    host: string | null;
    lean_to: string | null;
    lean: number;
    pending_refuge?: Omit<NominalCause, 'expires_month'> | null;
  };
  exists: boolean;
  status: string;
  head: string | null;
  /** 領地を失った勢力の記録（§11-79）。since_month は数え始めの月で、数えていない間は null。 */
  landless?: { region: string; incident_id: string; since_month: number | null } | null;
  de_facto_leader?: string | null;
  /** 未成年の当主の後見として実権を持つ人物、就く前の役、後見される当主。後見がいない間はキーを持たないか null。 */
  guardian?: { person: string; role: string; ward: string } | null;
  /** 継承危機中に分裂した親家と分離月（#503）。 */
  split_origin?: { faction: string; since_month: number };
  authority_transferred_month?: number | null;
  authority_transfer_incident_id?: string | null;
  leadership_head_changed_month?: number | null;
  leadership_head_change_incident_id?: string | null;
  retainer_pressure_progress?: (RetainerPressurePair & { months: number; last_month: number }) | null;
  abdication_progress?: { head: string; successor: string; load: number; limit: number } | null;
  /** 家臣団の負担の積算（§11-84）。無効時はキーを持たない。 */
  retainer_burden_progress?: { head: string; successor: string; load: number } | null;
  heir_status: string;
  treasury_supply: number;
  maintainable_troops: number;
  exhaustion: number;
  heirs?: string[];
  house?: string | null;
  absorbers?: string[];
  heir_membership_kinds?: string[];
  regency_incident_id?: string | null;
  extinct_month?: number | null;
  extinct_incident_id?: string | null;
  /** 従属先の勢力と、自立するときに持って出る地域。 */
  overlord?: string | null;
  home_region?: string | null;
  /** 本領（本拠の城館がある地域）。内応への抵抗だけが読む（§11-106）。無ければ home_region を本領とみる。 */
  seat_region?: string | null;
  head_changed_month?: number | null;
  head_change_incident_id?: string | null;
  independent_since_month?: number | null;
  /** 当主が寵愛する後継。当主が代わると消える。 */
  favored_heir?: string | null;
  /** 表示名。仮勢力だけが画面で使う。 */
  name?: string;
  stub?: FactionStub;
}

/** 隣接辺の障害（§11-21）。 */
export type Crossing = 'none' | 'river' | 'pass';
/** 隣接辺の経路の格（§11-50）。データには欠測（unknown）を書けない。 */
export type RouteGrade = 'highway' | 'mountain_road' | 'trail' | 'no_route';
/** 読み出し時の経路の格。未記載・文字列形式は unknown。 */
export type ResolvedRouteGrade = RouteGrade | 'unknown';
/** crossings の値。文字列は障害のみ（格は欠測）。 */
export type CrossingValue = Crossing | { obstacle: Crossing; route: RouteGrade };

export interface Region {
  /** 未記載と null は帰属不明。 */
  resource_holder?: { kind: 'head' } | { kind: 'person'; person: string } | null;
  /** この地域に自前の拠点を持つと確認できた家臣（§11-41）。resource_holder とは併用しない。 */
  resource_bases?: string[];
  /** 死んで地盤を離れた最後の持ち主。支配が替われば消える（HOUSE_SPLIT が 1 のときだけ記録、#280）。 */
  late_base?: string | null;
  /** 本統合まで仮置き（#127・§11-50）。史実で無主だったという主張ではない。 */
  provisional?: true;
  /** 侵攻評価の相対的な豊かさの参照値（慶長3年国別石高など、正の整数。生産・徴募には使わない。§11-50）。 */
  appraised_kokudaka?: number;
  controller: string | null;
  occupier: string | null;
  occupying_campaign_id: string | null;
  occupation_months: number;
  /** 最後に支配が替わった月（INFILTRATION_CONTROL_COOLDOWN_MONTHS > 0 のときだけ記録、Issue #280）。 */
  last_control_change_month?: number;
  /** 新領の取得月、または防戦後に援軍の準備を始めた月。支配交代で失効（#366）。 */
  relief_preparation?: { phase: 'acquired' | 'prepared'; since_month: number } | null;
  neighbors: string[];
  /** 豪雪で季節閉鎖する隣接先ID（対称、重複なし、Issue #223）。未記載＝豪雪辺なし。 */
  snow_edges?: string[];
  terrain: string;
  /** 隣接先ごとの経路の障害・格。省略・未記載は障害 none・格 unknown。A→B と B→A は正規化後に一致。 */
  crossings?: Record<string, CrossingValue>;
  population: number;
  kokudaka: number;
  devastation: number;
  garrison: number;
  mobilizable_troops: number;
  supply_stock: number;
}

export interface Campaign {
  /** One-month limited collective operation, not land acquisition authority. */
  collective_order?: string;
  defense_observed?: boolean;
  attacker: string;
  commander: string;
  origin: string;
  target: string;
  troops_active: number;
  supply_carried: number;
  supply_line_ok: boolean;
  phase: string;
  contested: boolean;
  objective_outcome: string | null;
  launch_month: number;
  last_incident_id?: string | null;
  /** 後方から合力した兵（§11-90）。total は出陣時の兵数、sources は [地域, 人数]。合力がなければ持たない。 */
  rear_levy?: { total: number; sources: [string, number][] };
  /** 攻囲で数えた月数（§11-90）。攻囲に入った作戦だけが持つ。 */
  siege_months?: number;
  /** 攻囲中に寄せ手へ付いた、その地域に拠点を持っていた家臣（#280）。支配が移れば拠点の記録を戻す。 */
  siege_turned?: string[];
}

export interface WarProgress {
  last_month: number;
  attacks_a: number[];
  attacks_b: number[];
}

export interface MutualPeaceMeta {
  collective_authorities?: [CollectiveIdentity | null, CollectiveIdentity | null];
  from_war?: boolean;
  heads?: [string | null, string | null];
  ahead?: boolean;
}

export interface Relation {
  since_month?: number;
  expires_month?: number;
  war_progress?: WarProgress;
  /** この戦（war）で双方が最後に相手を攻めた月（INFILTRATION_WAR_YEAR_BONUS > 0 のときだけ記録、#448）。 */
  attacks?: Record<string, number>;
  last_month?: number;
  mutual_peace?: MutualPeaceMeta;
  between: string[];
  kind: string;
  /** 同盟の形成時（または初回観測時）の弱い方÷強い方の総兵力比（%。§11-63 の低下条件の基準） */
  alliance_baseline_percent?: number;
}

export interface Membership {
  person: string;
  house: string;
  kind: string;
  from?: number | null;
  to?: number | null;
}

export interface Union {
  a: string;
  b: string;
  from?: number | null;
  to?: number | null;
}

export interface Parentage {
  father?: string | null;
  mother?: string | null;
}

export interface Lineage {
  houses?: Record<string, { prior_split_authority?: {
    basis: 'source' | 'inference' | 'model';
    evidence_type: string;
    confidence: string;
    source: string;
  } }>;
  parentage?: Record<string, Parentage>;
  memberships?: Membership[];
  unions?: Union[];
}

export interface Birth {
  status: string;
  father: string;
  mother: string;
  house: string;
  window: number[];
  stats: Record<string, number>;
  heir_to?: string | null;
  cancel_incident_id?: string | null;
  name?: string;
}

export interface Infiltration {
  actor: string;
  target_region: string;
  target_faction: string | null;
  agent: string;
  progress: number;
  phase: string;
  start_month: number;
  months_active: number;
  last_incident_id?: string | null;
}

/** 月番号か [year, month]。 */
export type When = number | number[];

export interface DefenseObservation {
  attacker: string;
  target: string;
  defender: string;
  month_index: number;
  commander: string | null;
  modifier: number;
  deployed: number;
  levyAvailable: number;
}

/** 入力側が根拠と有効期間を管理する開戦動機。 */
type MotiveBasis = {
  attacker: string;
  defender: string;
  start_month: number;
  /** 省略なら start_month + MOTIVE_MONTHS（§11-57） */
  expires_month?: number;
  /** 省略なら要請は MOTIVE_REQUEST_POINTS、名分は MOTIVE_JUSTIFICATION_POINTS（§11-57） */
  points?: number;
  source: string;
  target?: string;
};

export type InvasionMotive = MotiveBasis & (
  | { kind: 'request'; requester: string }
  | { kind: 'justification'; target: string }
);

/** ある地を取り戻したい者の要請記録（Issue #226 PASSAGE_REQUEST）。 */
export interface PassageRequest {
  requester: string;
  destination: string;
  start_month: number;
  fulfilled_month?: number;
  source: string;
}

/** 出兵・浸透の理由を導くための記録（§11-100）。attack は actor が other を攻めた月、ほかは関係が切れた月。 */
export interface ReasonRecord {
  kind: 'attack' | 'alliance' | 'subordinate';
  actor: string;
  other: string;
  month_index: number;
}

/** actor が、本領を守る other にその地域の野戦で勝った月（§11-106）。同じ組と地域は新しい1件だけを残す。 */
export interface SeatWin {
  actor: string;
  other: string;
  region: string;
  month_index: number;
}

/** 本領で内応を阻まれた側から見た相手とその当主（#226）。 */
export interface SeatResistance {
  actor: string;
  other: string;
  region: string;
  head: string;
}

export interface WarGrievance {
  actor: string;
  opponent: string;
  month_index: number;
  points: number;
}

/** 勢力の攻略目標（§11-75）。 */
export interface StrategicGoal {
  faction: string;
  target: string;
  /** 優先度を最後に計算した判断者。 */
  decided_by: string;
  /** 継続を数え始めた月。判断者の交替で数え直す。 */
  since_month: number;
}

/** 手段の失敗の記録（§11-76）。キーは points と month_index 以外の6欄。 */
export interface MeansFailure {
  faction: string;
  means: 'invasion' | 'alliance' | 'intrigue' | 'infiltration';
  target_kind: 'region' | 'person' | 'faction';
  target: string;
  /** 失敗した時点の相手勢力。無主の地域は null。 */
  against: string | null;
  /** defense は守備力が原因（侵攻だけ）。 */
  cause: 'defense' | 'other';
  month_index: number;
  points: number;
}

/** 同盟を断られた時点の、相手から見た事情（§11-86）。(proposer, target) ごとに高々1件。 */
export interface AllianceRefusal {
  proposer: string;
  target: string;
  target_head: string;
  common_enemy: boolean;
  adjacent_threat: boolean;
  hostile: boolean;
}

export interface TheaterCorps {
  id: string;
  faction: string;
  commander: string;
  hq: string;
  regions: string[];
  formed_month: number;
  commander_since: number;
}

export interface State {
  /** Opt-in institutional case; no default world contains this record. */
  institutional_case?: import("./institutionalTypes.ts").InstitutionalCaseState;
  local_autonomy?: import("./localAutonomyTypes.ts").LocalAutonomyState;
  collective_military?: import("./collectiveMilitaryTypes.ts").CollectiveMilitaryState;
  period: { start: When; end: When };
  factions: Record<string, Faction>;
  persons: Record<string, Person>;
  regions: Record<string, Region>;
  relations: Relation[];
  /** 勢力ペアの友好度（§11-70）。キーはソート済みペアを '|' で結んだ文字列。 */
  affinities?: Record<string, number>;
  campaigns: Record<string, Campaign>;
  lineage?: Lineage;
  births?: Record<string, Birth>;
  infiltrations?: Record<string, Infiltration>;
  defense_observations?: DefenseObservation[];
  invasion_motives?: InvasionMotive[];
  passage_requests?: PassageRequest[];
  war_grievances?: WarGrievance[];
  /** 記録した順。理由のない攻めへの減点がどちらも0ならキーを持たない（§11-100）。 */
  reason_records?: ReasonRecord[];
  /** 記録した順。本領で攻め手が勝つまでキーを持たない（§11-106）。 */
  seat_wins?: SeatWin[];
  /** 仕掛けた家・地域の組に高々1件。交戦加点の見直しが無効なら持たない。 */
  seat_resistances?: SeatResistance[];
  /** 勢力ID順、1勢力に高々1件。目標維持が無効ならキーを持たない。 */
  strategic_goals?: StrategicGoal[];
  /** 記録した順。手段の比較が無効か失敗点が0ならキーを持たない（§11-76）。 */
  means_failures?: MeansFailure[];
  /** 記録した順。拒否の記憶が無効ならキーを持たない（§11-86）。 */
  alliance_refusals?: AllianceRefusal[];
  /** 攻め手->地域:守り手ごとの撃退（repulsed のみ、stalemate_withdrawal は含まない）累計。STALEMATE_CONTAIN_MIN_REPULSES が 0 ならキーを持たない。 */
  repulse_counts?: Record<string, number>;
  /** 継続的な方面軍（Issue #32）。THEATER_CORPS_ENABLED が 0 ならキーを持たない。 */
  theater_corps?: Record<string, TheaterCorps>;
  /** 月末解散後の一判断のみ参照する地理的記録（人物ID→旧本部）。指揮権ではない。 */
  released_corps_hqs?: Record<string, { faction: string; hq: string; released_month: number }>;
  /** 選択型の仲介外交が管理する関係。既定世界には存在しない。 */
  mediated_pairs?: [string, string][];
  meta?: unknown;
  flags?: unknown;
}

export interface StateDiff {
  path: string;
  before: unknown;
  after: unknown;
}

export interface RngTrace {
  purpose: string;
  scope_id: string;
  seq: number;
  value: number;
}

export interface Incident {
  incident_id: string;
  kind: string;
  month_index: number;
  campaign_id: string | null;
  region_id: string | null;
  /** 同盟の factions / proposers だけ配列。 */
  roles: Record<string, string | string[] | null>;
  causal_links: string[];
  pre_state_ref: Record<string, unknown>;
  outcome: Record<string, unknown>;
  state_diffs: StateDiff[];
  rng_traces: RngTrace[];
}

export interface Intervention {
  month_index: number;
  kind?: string;
  person_id?: string;
  stat?: string;
  value?: unknown;
  target_type?: string;
  target_id?: string;
  field?: string;
  between?: string[];
  relation?: string | null;
}

export interface InvasionIntent {
  nominal_cause?: NominalCause | null;
  /** 種別の判別用（内部のみ。省略は侵攻）。 */
  readonly kind?: 'invasion';
  attacker_id: string;
  deciding_head_id: string | null;
  collective_order?: string;
  commander_id: string;
  origin_region: string;
  target_region: string;
  troops_requested: number;
  supply_requested: number;
  priority_score: number;
  /** 仮勢力の予定から組んだ場合の予定 ID。 */
  scheduled?: string;
  /** 同盟相手への侵攻。破る相手と、判断に使った抑止の量（§11-79）。 */
  breaks_alliance?: { with: string; reluctance: number };
  /** 互いの別の敵へ向かう和睦を自ら破る侵攻（Issue #226 PEACE_BREAK / PASSAGE_REQUEST）。 */
  breaks_peace?: { with: string; reluctance: number; via?: 'peace_break' | 'passage_request' };
  /** 方面軍による半自律出兵の場合の軍団 ID（Issue #32）。 */
  corps_id?: string;
  /** 後見下の方面軍命令を判断した時点の幼主。同じ後見人の別の当主に承認を持ち越さない。 */
  corps_ward_id?: string;
}

export interface AllianceProposalIntent {
  readonly kind: 'alliance';
  proposer_id: string;
  deciding_head_id: string | null;
  collective_proof?: string;
  target_id: string;
  priority_score: number;
  scheduled?: string;
}

export interface DefectionIntent {
  readonly kind: 'defection';
  person_id: string;
  origin_faction_id: string;
  mode: 'switch_faction' | 'independence';
  /** 独立では null。 */
  target_faction_id: string | null;
  priority_score: number;
}

export interface IntrigueIntent {
  readonly kind: 'intrigue';
  actor_id: string;
  deciding_head_id: string;
  target_kind: 'person' | 'region';
  target_id: string;
  priority_score: number;
}

export interface InfiltrationIntent {
  nominal_cause?: NominalCause | null;
  readonly kind: 'infiltration';
  actor_id: string;
  deciding_head_id: string;
  agent_id: string;
  target_region: string;
  priority_score: number;
}

export interface VassalIndependenceIntent {
  readonly kind: 'vassal_independence';
  faction_id: string;
  overlord_id: string;
  deciding_head_id: string;
  priority_score: number;
}

export interface RebellionIntent {
  base_lower?: number;
  readonly kind: 'rebellion';
  person_id: string;
  faction_id: string;
  deciding_head_id: string;
  priority_score: number;
}

export type RepertoireIntent = AllianceProposalIntent | DefectionIntent | IntrigueIntent | InfiltrationIntent
  | VassalIndependenceIntent | RebellionIntent;
/** 仮勢力の当月の予定。実行可否は Stage 5 で調べる。 */
export interface ScheduledIntent {
  readonly kind: 'scheduled';
  faction_id: string;
  entry: ScheduleEntry;
}

export type AnyIntent = InvasionIntent | RepertoireIntent | ScheduledIntent;

export interface DecisionEntry {
  faction: string;
  reason?: string;
  score?: number;
  origin?: string;
  target?: string;
  authority?: { lower: number; upper: number };
  authority_undetermined?: boolean;
  /** HOUSE_CONSENT_ENABLED=1 かつ AGING_ENABLED=1 のとき、年齢欠測の人物が掌握の算定に入っていれば true。 */
  authority_age_unknown?: true;
  /** HOUSE_CONSENT_ENABLED=1 かつ TENURE_AUTHORITY_ENABLED=1 のとき、在位月数（null は履歴の欠測）。 */
  tenure_months?: number | null;
  tenure_consent_percent?: number;
  /** VASSAL_LEVY_WITHHELD_PERCENT>0 のとき、侵攻の候補を評価した記録に付く直轄比率（%。§11-85）。 */
  cohesion?: { lower: number; upper: number };
  /** 層A 有効時、選ばれた出兵の辺の格が欠測（unknown）なら true（§11-50）。 */
  route_unknown?: true;
  /** 層B の資源重みが正のとき、選ばれた目標に appraised_kokudaka が無ければ true（§11-50）。 */
  resource_unknown?: true;
  rng_traces?: RngTrace[];
}

export interface DecisionLogEntry {
  month_index: number;
  factions: DecisionEntry[];
}

export interface ConfigValues {
  NOMINAL_DEFIANCE_PENALTY: number;
  NOMINAL_CAUSE_BONUS: number;
  NOMINAL_CAUSE_MONTHS: number;
  NOMINAL_LEAN_LIMIT: number;
  NOMINAL_LEAN_DECAY: number;
  LORD_KILL_MARGIN: number;
  LOYALTY_BASE_DECAY: number;
  REBELLION_BASE_PERCENT: number;
  LORD_KILL_ENABLED: number;
  /** 0/1。1 なら当主の実権の上端から侵攻評価の同意の項を引く（§11-41）。 */
  HOUSE_CONSENT_ENABLED: number;
  /** 0/1。1 なら家臣団の負担による生前の家督継承を有効にする（§11-84）。 */
  RETAINER_BURDEN_ENABLED: number;
  /** 帰属の記録がない兵のうち、家臣団が握るとみなす割合（0〜100の整数。§11-84）。 */
  RETAINER_BURDEN_UNATTESTED_PERCENT: number;
  /** 確認できた1拠点が握る、その地域の兵の割合（0〜100の整数。§11-41）。 */
  ATTESTED_BASE_PERCENT: number;
  /** 家臣の兵と分かっている分のうち、遠征の編成から外す割合（0〜100の整数。§11-85）。 */
  VASSAL_LEVY_WITHHELD_PERCENT: number;
  /** 0/1。1 なら houseAuthority の掌握（grip）に加齢の山型補正を掛ける（Issue #63 試行、既定OFF）。 */
  AGING_ENABLED: number;
  /** 成人年齢時点の係数（%）。 */
  AGING_YOUTH_PERCENT: number;
  /** 壮年プラトーの開始・終了年齢（歳）。 */
  AGING_PRIME_START_AGE: number;
  AGING_PRIME_END_AGE: number;
  /** 衰退開始から下限へ達するまでの年数。 */
  AGING_DECLINE_SPAN_YEARS: number;
  /** 晩年の下限係数（%）。 */
  AGING_FLOOR_PERCENT: number;
  /** 0/1。1 なら HOUSE_CONSENT_ENABLED=1 の同意項に在位減衰係数を掛ける（Issue #63 試行、既定OFF）。 */
  TENURE_AUTHORITY_ENABLED: number;
  /** 同意抵抗が定着値へ減衰しきるまでの在位月数。 */
  TENURE_MATURE_MONTHS: number;
  /** 定着後の同意項係数（%）。0 なら定着後は同意減点なし。 */
  TENURE_SETTLED_PERCENT: number;
  REGION_SUPPLY_SHARE_PERCENT: number;
  /** 地域兵糧蓄えの上限（石高に対する百分率。0=上限なし。Issue #420） */
  SUPPLY_STOCK_CAP_PERCENT: number;
  MOBILIZATION_RATE_PERMILLE: number;
  TROOPS_PER_SUPPLY: number;
  TROOPS_PER_SUPPLY_UPKEEP: number;
  SUPPLY_PER_100_TROOPS: number;
  MAX_MONTHLY_RECRUIT: number;
  MAX_MONTHLY_GARRISON_REINFORCE: number;
  DEVASTATION_RECOVERY: number;
  EXHAUSTION_DECAY: number;
  CAMPAIGN_END_EXHAUSTION: number;
  OVER_CAPACITY_EXHAUSTION: number;
  OVER_CAPACITY_DISBAND: number;
  STARVATION_ATTRITION_PERCENT: number;
  MAX_EXHAUSTION_FOR_INVASION: number;
  /** 地域の規模（収入 kokudaka ÷ 基準収入）で出兵最少・徴兵・守備補充・占領下限を比例伸縮する基準収入（0=無効。標準区画は3000） */
  REGION_SCALE_INCOME: number;
  MIN_INVASION_TROOPS: number;
  COMMIT_RATIO_PERCENT: number;
  MIN_LAUNCH_SUPPLY: number;
  LAUNCH_SUPPLY_MONTHS: number;
  OVER_CAPACITY_SCORE_PENALTY: number;
  INVASION_THRESHOLD: number;
  INVASION_FIRST_CONTACT_PERCENT: number;
  INVASION_MEMORY_MONTHS: number;
  INVASION_STRENGTH_PERCENT: number;
  INVASION_ATTACK_SUPPLY_EVAL: boolean;
  INVASION_OCCUPATION_SUPPLY_EVAL: boolean;
  INVASION_LEADER_INTELLECT: boolean;
  INVASION_INTELLECT_NOISE: boolean;
  /** 0/1。1 なら侵攻の勝算に、守備側の動員・守将と、攻撃側の指揮官を入れる（§11-81、Issue #71）。 */
  INVASION_ODDS_ENABLED: number;
  /** 両側の見積もりを使うときだけ侵攻の点に足す、水準の補正（0以上。§11-81）。 */
  INVASION_ODDS_LEVEL: number;
  DEFENDER_IMMEDIATE_LEVY_PERCENT: number;
  /** 防衛臨時招集の生存分を戦闘後に出撃可能兵へ戻す百分率（0〜100、0 = 返還なし。§11-34） */
  DEFENDER_LEVY_RETURN_PERCENT: number;
  /** mobilizeReserves の脅威床の係数（0〜100、100 = 従来。§11-34） */
  RESERVE_THREAT_FLOOR_PERCENT: number;
  /** 0/1。1 なら帰農で、下限を超える守備隊を出撃可能兵より先に減らす（§11-34） */
  DISBAND_GARRISON_SURPLUS_FIRST: number;
  /** 背後の脅威の項の係数（0〜200、0 = 項は常に0。§11-35） */
  REAR_THREAT_PERCENT: number;
  /** hostile 相手への出兵に引く名分差の基準点（0以上、0 = 項は常に0。§11-35） */
  HOSTILE_PRETEXT_PENALTY: number;
  /** 関係も理由もない相手への出兵・浸透の点から引く量（0以上、0 = 無効。§11-100） */
  UNMOTIVATED_INVASION_PENALTY: number;
  WAR_STALEMATE_MONTHS: number;
  WAR_STALEMATE_MIN_BATTLES_EACH: number;
  TRUCE_DURATION_MONTHS: number;
  FRONT_SUPPRESSION_RECENT_MONTHS: number;
  HOSTILE_SOFTEN_MONTHS: number;
  UNMOTIVATED_INFILTRATION_PENALTY: number;
  /** 攻められた・関係が切れたことを理由に数える月数（1以上。§11-100） */
  REASON_WINDOW_MONTHS: number;
  /** 戦線継続（#225、basis=model）。減点0で無効。 */
  FRONT_CONTINUITY_PENALTY: number;
  FRONT_CONTINUITY_MONTHS: number;
  FRONT_CONTINUITY_MIN_LAUNCHES: number;
  /** 0/1。1 なら勢力ごとの攻略目標を保持し、領土拡張の侵攻を目標に限る（§11-75、Issue #238）。 */
  STRATEGIC_GOAL_ENABLED: number;
  /** 0/1。1 なら同盟相手も侵攻候補に入れ、出陣するときに同盟を破る（§11-79、Issue #160）。 */
  ALLIANCE_BREAK_ENABLED: number;
  /** 同盟相手への侵攻点から引く、同盟の点の百分率（0〜100）。 */
  ALLIANCE_BREAK_RELUCTANCE_PERCENT: number;
  /** 0/1。互いに別の敵へ向かうための和睦（Issue #226 試作）。 */
  MUTUAL_PEACE: number;
  /** 0/1。交戦中の家どうし・前線へ来た敵にも和睦を広げる（Issue #226 試作）。 */
  WAR_MUTUAL_PEACE: number;
  /** 0/1。和睦が解ける条件を味方攻撃・代替わり等に絞る（Issue #226、e4-0.49 で既定1）。 */
  PEACE_HOLDS: number;
  /** 0/1。領地が接する前に中間の敵を挟んで和睦する（Issue #226 試作）。 */
  PEACE_AHEAD: number;
  /** 0/1。別の接する敵がいなくなり支えられる相手に自分から和睦を破って出兵する（Issue #226 試作）。 */
  PEACE_BREAK: number;
  /** 0/1。ある地を取り戻したい者の要請と、道を断る相手への出兵・和睦破棄（Issue #226 試作）。 */
  /** 0/1。占領→支配移行時に max(popCeiling, reserveFloor) を超える余り兵を出撃元・合力元へ帰還させる（#384/#448、e4-0.55 で既定 1）。 */
  CONQUEST_RETURN_EXCESS: number;
  /** 0/1。自軍攻囲中の浸透完了時に守備目標（popCeiling/2）の不足分を攻囲軍から城へ残し、残りを帰還させる（#280/#448、e4-0.55 で既定 1）。 */
  SIEGE_INFILTRATION_GARRISON: number;
  /** 0/1。上洛の要請を目的地の持ち主本人まで続け、開始後に目的地の支配が替わったら要請を完了とする（#280/#448、e4-0.55 で既定 1）。 */
  PASSAGE_REQUEST_DESTINATION: number;
  /** 0/1。上洛の要請の動機（MOTIVE_REQUEST_POINTS）を浸透の評価にも加える（#280/#448、e4-0.55 で既定 1）。 */
  PASSAGE_REQUEST_INFILTRATION: number;
  PASSAGE_REQUEST: number;
  /** 0/1。1 なら要請の引き受け手を、目的地を直接攻められる家と途中の家に断られる家から別々に1家ずつ選ぶ（#280、既定 1）。 */
  PASSAGE_REQUEST_EACH_ROUTE: number;
  /** 無領で漂流中の勢力の家臣の忠誠が毎月下がる量（0 = 無効）。 */
  LANDLESS_LOYALTY_DECAY: number;
  /** 無領のまま勢力が離散するまでの月数（0 = 無効）。 */
  LANDLESS_DISPERSAL_MONTHS: number;
  /** 0/1。1 なら目標に関係する手段を評価点で比べ、1件だけ出す（§11-76、Issue #248）。 */
  MEANS_COMPARISON_ENABLED: number;
  /** 手段の失敗1回で評価点から引く点（0〜100、0 = 失敗補正なし）。 */
  MEANS_FAILURE_POINTS: number;
  /** 失敗補正が直線的に消えるまでの月数（1以上）。 */
  MEANS_FAILURE_MONTHS: number;
  /** 同盟の目的への貢献（0〜100）。 */
  MEANS_ALLIANCE_CONTRIBUTION: number;
  /** 敗軍の指揮官の戦死危険度を掌握の度合いで和らげる係数（1〜100、100 = 補正なし。§11-35） */
  ORDERLY_RETREAT_PERCENT: number;
  /** 0/1。1 なら脅威床で敵地域の投入兵を、接する自領の数で割る（§11-35） */
  RESERVE_THREAT_SHARED: number;
  /** 0/1。1 なら §11-20 の前線抑制を実勢力どうしにも適用する（§11-52） */
  FRONT_SUPPRESSION_GENERAL: number;
  /** 0/1。1 なら内応（浸透）の評価に、侵攻と同じ動機の点（要請・名分）を足す（§11-54） */
  INFILTRATION_MOTIVE: number;
  /** 動機の記録が点を省いたときの要請の点（§11-57） */
  MOTIVE_REQUEST_POINTS: number;
  /** 動機の記録が点を省いたときの名分の点（§11-57） */
  MOTIVE_JUSTIFICATION_POINTS: number;
  /** 動機の記録が終了月を省いたときの続く月数（§11-57） */
  MOTIVE_MONTHS: number;
  /** 0以上。0 なら導出しない。本拠を他勢力に保たれた勢力は、その地域を取り返す者へ要請する（点、§11-57） */
  DERIVED_REQUEST_POINTS: number;
  WAR_GRIEVANCE_EVENT_POINTS: number;
  WAR_GRIEVANCE_CAP: number;
  NO_SUPPLY_POWER_PERCENT: number;
  BASE_LOSS_PERMILLE: number;
  MIN_LOSS_PERMILLE: number;
  MAX_LOSS_PERMILLE: number;
  DEFEAT_EXHAUSTION_GAIN: number;
  BATTLE_DEVASTATION: number;
  REPULSED_DEVASTATION_RELIEF_PERCENT: number;
  /** 0/1。出兵の実行時に内地の自領から後方の兵を寄せる（§11-90・§11-98、Issue #32、既定1）。 */
  REAR_LEVY_ENABLED: number;
  /** 後方の兵の動かしやすさ（%、0〜100）。寄せ元と起点の地形・障害・経路の格のうち最小を使う（§11-98）。 */
  REAR_LEVY_EASE_PERCENT: Record<string, number>;
  /** 0/1。本領を攻められた合戦に、隣接する内地の自領から援軍が駆けつける（§11-99、Issue #32、既定1）。 */
  DEFENSE_RELIEF_ENABLED: number;
  /** 新領に守備が残った防戦の翌月以降、隣接自領からの援軍を準備する（既定1）。 */
  PREPARED_RELIEF_ENABLED: number;
  /** 攻囲で開城するまでの最小月数（§11-90、Issue #32・#313、e4-0.46 で既定1）。0 は無効。 */
  SIEGE_MONTHS: number;
  /** 攻囲の必要月数に対する守備兵/攻囲兵の比率係数（floor(garrison * ratio / troops_active)、e4-0.46 で既定75）。0 で固定 SIEGE_MONTHS。 */
  SIEGE_GARRISON_RATIO: number;
  SIEGE_SUPPLY_ENABLED: number;
  /** 0/1。囲まれた地域に拠点を持つ家臣が、毎月1人ずつ持ち分の兵ごと寄せ手に付く（Issue #280、e4-0.51 で既定1）。 */
  SIEGE_BASE_TURN_ENABLED: number;
  /** 0/1。同月内に別地域の守将を務めた人物は他地域の守将に選ばない（Issue #313、e4-0.45 で既定1）。 */
  DEFENDER_SINGLE_REGION_ENABLED: number;
  /** 0/1。防衛戦の守将選任で、勢力の決断者（実権者または当主）が空いていれば優先する（Issue #313、既定0）。 */
  DEFENDER_RULER_FIRST_ENABLED: number;
  /** 0 で無効。>0 のとき合戦の指揮掌握上限を勢力決断者（当主・実権者）の統率 × この百分率で頭打ちにする（Issue #313、e4-0.47 で既定200）。 */
  LORD_COMMAND_CAP_PERCENT: number;
  /** 0/1。role === 'wife' を指揮官（代将・守将）および浸透工作員の候補から除外する（Issue #384、e4-0.46 で既定1）。 */
  NON_COMBATANT_WIFE_ENABLED: number;
  LEADER_WEIGHT_AMBITION: number;
  LEADER_WEIGHT_LEADERSHIP: number;
  LEADER_WEIGHT_INTELLECT: number;
  BATTLE_DECISIVE_RATIO_PERCENT: number;
  COMMAND_TROOPS_PER_LEADERSHIP: number;
  COMMAND_EXCESS_PERCENT: number;
  COMMAND_DEFENDER_PERCENT: number;
  COMMANDER_DEATH_RISK: number;
  HOME_REFUGE_PERCENT: number;
  NO_ROUTE_RISK_PERCENT: number;
  CASUALTY_JITTER_DIVISOR: number;
  MIN_NAMED_DEFENDER_TROOPS: number;
  MAX_RESIDUAL_GARRISON_FOR_OCCUPATION: number;
  MIN_OCCUPATION_GARRISON: number;
  MIN_OCCUPATION_SUPPLY: number;
  CONSOLIDATION_MONTHS: number;
  ADULT_AGE: number;
  GESTATION_MONTHS: number;
  REGENCY_DEFAULT_STAT: number;
  MAX_EXHAUSTION_FOR_COVERT: number;
  INTRIGUE_MIN_TREASURY: number;
  INTRIGUE_SUPPLY_COST: number;
  INTRIGUE_MAX_TARGET_LOYALTY: number;
  INTRIGUE_THRESHOLD: number;
  BATTLE_HOSTILE_DERIVATION: number;
  BATTLE_HOSTILE_MIN_BATTLES: number;
  BATTLE_HOSTILE_WINDOW_MONTHS: number;
  INTRIGUE_SUCCESS_MARGIN: number;
  INTRIGUE_EXPOSE_MARGIN: number;
  INTRIGUE_LOYALTY_DROP: number;
  INTRIGUE_EXPOSED_LOYALTY_GAIN: number;
  INTRIGUE_EXPOSED_EXHAUSTION_GAIN: number;
  INTRIGUE_GARRISON_DROP: number;
  INTRIGUE_INFILTRATION_BOOST: number;
  INTRIGUE_SUBVERTED_EXCLUSION: number;
  INTRIGUE_PERSON_GATE: number;
  MORTALITY_AGE_INIT: number;
  MORTALITY_INIT_KNEE_MONTHS: number;
  ALLIANCE_DISSOLUTION: number;
  ALLIANCE_DISSOLUTION_PERCENT: number;
  ALLIANCE_DISSOLUTION_DECLINE_PERCENT: number;
  /** 0/1。1 なら同盟相手が縁の深い第三国を攻めたときに同盟を破綻・敵対化する（§11-91、Issue #264）。 */
  ALLIANCE_THIRD_PARTY_DISSOLUTION: number;
  FRONT_NEGLIGIBLE_PERCENT: number;
  CONCENTRATION: number;
  DEFECTION_LOYALTY_THRESHOLD: number;
  INDEPENDENCE_MIN_AMBITION: number;
  DEFECTION_SUCCESS_MARGIN: number;
  DEFECTION_NEW_LOYALTY: number;
  DEFECTION_FAILED_EXHAUSTION_GAIN: number;
  DEFECTION_FAILURE_SETTLES: number;
  AFFINITY_ENABLED: number;
  AFFINITY_BATTLE_LOSS: number;
  AFFINITY_COMMON_ENEMY_GAIN: number;
  AFFINITY_COMMON_ENEMY_WINDOW_MONTHS: number;
  AFFINITY_EXPOSED_LOSS: number;
  AFFINITY_INFILTRATION_LOSS: number;
  AFFINITY_ALLIANCE_FLOOR: number;
  AFFINITY_DISSOLUTION_LOSS: number;
  AFFINITY_DECAY: number;
  AFFINITY_BACK_TO_BACK_GAIN: number;
  AFFINITY_BACK_TO_BACK_WINDOW_MONTHS: number;
  RELATION_GATE: number;
  INDEPENDENCE_TREASURY_SHARE_PERCENT: number;
  INDEPENDENCE_GARRISON_KEEP_PERCENT: number;
  SUCCESSION_UNSETTLED_MONTHS: number;
  DIPLOMACY_SETTLE_MONTHS: number;
  ALLIANCE_PROPOSE_THRESHOLD: number;
  ALLIANCE_ACCEPT_THRESHOLD: number;
  /** 0/1。1 なら相手にも戦略的動機がある場合だけ同盟を提案する（§11-86、Issue #249）。 */
  ALLIANCE_MUTUAL_MOTIVE: number;
  /** 0/1。1 なら断った相手には、事情が良くなるまで同盟を提案しない（§11-86）。 */
  ALLIANCE_REFUSAL_MEMORY: number;
  INFILTRATION_MIN_TREASURY: number;
  INFILTRATION_LAUNCH_SUPPLY: number;
  INFILTRATION_MONTHLY_SUPPLY: number;
  INFILTRATION_MIN_AGENT_INTELLECT: number;
  INFILTRATION_THRESHOLD: number;
  /** 対象地域の支配勢力と交戦状態（war）にあるとき浸透の評価点へ足す加点。0 で無効（既定 10）。 */
  INFILTRATION_WAR_BONUS: number;
  /** 交戦相手が攻め返してこなくなってからの満1年ごとに、交戦加点へ足す点（既定 1、0 で無効）。
   *  足すのは、支配する石高が相手以上で、直近に相手を攻めている家だけ。足す分は交戦加点と同じ大きさまで。 */
  INFILTRATION_WAR_YEAR_BONUS: number;
  /** 同じ本領で抵抗を受けた経験が続く間、交戦加点を外す。 */
  INFILTRATION_RESIST_MEMORY: number;
  /** 支配交代から新規の浸透開始を抑える冷却期間（か月）。0 で無効（既定 12、Issue #280）。 */
  INFILTRATION_CONTROL_COOLDOWN_MONTHS: number;
  /** 同一正面の撃退累計がこれ以上で膠着牽制（CONTAINMENT）へ切り替える閾値。0 で無効（既定 0）。 */
  STALEMATE_CONTAIN_MIN_REPULSES: number;
  /** 膠着牽制の発動に必要な相手対象地域の最低守備兵数。 */
  STALEMATE_CONTAIN_MIN_GARRISON: number;
  /** 膠着牽制の発動に必要な相手当主の最低知略。 */
  STALEMATE_CONTAIN_MIN_INTELLECT: number;
  /** 膠着牽制の発動中に侵攻評価点から引く減点。 */
  STALEMATE_CONTAIN_PENALTY: number;
  INFILTRATION_BASE_PROGRESS: number;
  INFILTRATION_EXPOSE_THRESHOLD: number;
  INFILTRATION_DEFECT_GARRISON_PERCENT: number;
  INFILTRATION_KEEP_MOBILIZABLE: number;
  /** 1 なら、まとまった家の本領は内応だけでは移らない（§11-106）。 */
  SEAT_RESIST_ENABLED: number;
  FAILED_OBJECTIVE_EXHAUSTION: number;
  LOYALTY_SLIGHTED_DECAY: number;
  LOYALTY_KINSHIP_GAIN: number;
  LOYALTY_SUCCESSION_DECAY: number;
  LOYALTY_VICTORY_GAIN: number;
  LOYALTY_DEFEAT_LOSS: number;
  LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: number;
  LOYALTY_GRUDGE_LOSS: number;
  REBELLION_MAX_LOYALTY: number;
  REBELLION_MIN_AMBITION: number;
  REBELLION_SUCCESS_MARGIN: number;
  REBELLION_FAILURE_MARGIN: number;
  REBELLION_KILL_MAX_LOYALTY: number;
  REBELLION_ELDERLY_HEAD_BONUS: number;
  REBELLION_RECONCILED_LOYALTY_GAIN: number;
  REBELLION_RECONCILED_EXHAUSTION_GAIN: number;
  DEFAULT_GARRISON_COMMANDER: Record<string, number>;
  TERRAIN_DEFENSE: Record<string, number>;
  CROSSING_DEFENSE: Record<string, number>;
  CROSSING_SUPPLY_PERCENT: Record<string, number>;
  TERRAIN_EVAL_PERCENT: number;
  // 戦と村（Issue #98）: 切った状態（0）が既定。
  LEVY_LABOR_WEIGHT_PERCENT: number;
  FORAGE_ENABLED: number;
  FORAGE_LOSS_PERCENT: number;
  FORAGE_DEVASTATION: number;
  /** 0/1。1 なら provisional: true の無支配・非占領地域を軍の侵攻・浸透の目標にしない（§11-50）。 */
  PROVISIONAL_VACANCY_CLOSED: number;
  /** 0/1。1 なら経路の格（route）による兵の上限・兵糧・維持・閉鎖を適用する（§11-50）。 */
  ROUTE_PASSAGE_ENABLED: number;
  /** 0/1。1 なら snow_edges に記載された辺を SNOW_CLOSURE_MONTHS の間だけ閉じる（Issue #223）。 */
  SNOW_CLOSURE_ENABLED: number;
  /** 豪雪閉鎖を行う旧暦月番号（1..12、重複なし）。既定 [11, 12, 1, 2, 3]。basis=model。 */
  SNOW_CLOSURE_MONTHS: number[];
  ROUTE_TROOP_CAP: Record<ResolvedRouteGrade, number | null>;
  ROUTE_SUPPLY_PERCENT: Record<Exclude<ResolvedRouteGrade, 'no_route'>, number>;
  ROUTE_HOLD_PERCENT: Record<Exclude<ResolvedRouteGrade, 'no_route'>, number>;
  /** 層B: 目標価値（資源・位置）と追加費用の重み（既定 0）。 */
  TARGET_RESOURCE_WEIGHT: number;
  TARGET_POSITION_WEIGHT: number;
  TARGET_COST_WEIGHT: number;
  TARGET_ATTRITION_WEIGHT: number;
  /** 0/1。1 は value・cost を順位と閾値の両方に効かせ、0 は順位だけに効かせる（既定 1）。 */
  TARGET_VALUE_IN_THRESHOLD: number;
  /** 0/1。1 なら継続的な方面軍（軍団長・半自律出兵・E4接続）を有効にする（Issue #32、既定 1）。 */
  THEATER_CORPS_ENABLED: number;
  /** 0/1。1 なら先代の実子でない者が継いだ広い家が割れる（#280、既定 1）。 */
  HOUSE_SPLIT: number;
  /** 方面軍を編成する勢力の最低実効地域数（2以上、既定 3）。 */
  THEATER_CORPS_MIN_REGIONS: number;
  /** 後方飛び地を方面軍にする・または自律勾配が働く最低兵力比（1〜100%、既定 20）。 */
  THEATER_CORPS_MIN_SHARE_PERCENT: number;
}

export interface RecentBattle {
  month_index: number;
  attacker: string;
  defender: string;
}

export interface Snapshot {
  recent_battles?: RecentBattle[];
  rule_version: string;
  world_seed: number;
  amplitude: number;
  config: ConfigValues;
  current_month: number | null;
  state: State;
  rng_counters: Record<string, number>;
  chronicle: Incident[];
  decision_log: DecisionLogEntry[];
  interventions: Intervention[];
  next_incident_seq: number;
}
