/** engine/incident の状態と記録の型。キー名は Python のまま（スナップショットを相互に読めるようにする）。 */

export interface Person {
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
}

export interface Faction {
  exists: boolean;
  status: string;
  head: string | null;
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
}

export interface Region {
  controller: string | null;
  occupier: string | null;
  occupying_campaign_id: string | null;
  occupation_months: number;
  neighbors: string[];
  terrain: string;
  population: number;
  kokudaka: number;
  devastation: number;
  garrison: number;
  mobilizable_troops: number;
  supply_stock: number;
}

export interface Campaign {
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
}

export interface Relation {
  between: string[];
  kind: string;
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

/** 月番号か [year, month]。 */
export type When = number | number[];

export interface State {
  period: { start: When; end: When };
  factions: Record<string, Faction>;
  persons: Record<string, Person>;
  regions: Record<string, Region>;
  relations: Relation[];
  campaigns: Record<string, Campaign>;
  lineage?: Lineage;
  births?: Record<string, Birth>;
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
  roles: Record<string, string | null>;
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
}

export interface InvasionIntent {
  attacker_id: string;
  deciding_head_id: string;
  commander_id: string;
  origin_region: string;
  target_region: string;
  troops_requested: number;
  supply_requested: number;
  priority_score: number;
}

export interface DecisionEntry {
  faction: string;
  reason?: string;
  score?: number;
  origin?: string;
  target?: string;
  rng_traces?: RngTrace[];
}

export interface DecisionLogEntry {
  month_index: number;
  factions: DecisionEntry[];
}

export interface ConfigValues {
  REGION_SUPPLY_SHARE_PERCENT: number;
  MOBILIZATION_RATE_PERMILLE: number;
  TROOPS_PER_SUPPLY: number;
  TROOPS_PER_SUPPLY_UPKEEP: number;
  SUPPLY_PER_100_TROOPS: number;
  MAX_MONTHLY_RECRUIT: number;
  MAX_MONTHLY_GARRISON_REINFORCE: number;
  EXHAUSTION_DECAY: number;
  OVER_CAPACITY_EXHAUSTION: number;
  STARVATION_ATTRITION_PERCENT: number;
  MAX_EXHAUSTION_FOR_INVASION: number;
  MIN_INVASION_TROOPS: number;
  COMMIT_RATIO_PERCENT: number;
  MIN_LAUNCH_SUPPLY: number;
  LAUNCH_SUPPLY_MONTHS: number;
  OVER_CAPACITY_SCORE_PENALTY: number;
  INVASION_THRESHOLD: number;
  NO_SUPPLY_POWER_PERCENT: number;
  BASE_LOSS_PERMILLE: number;
  MIN_LOSS_PERMILLE: number;
  MAX_LOSS_PERMILLE: number;
  DEFEAT_EXHAUSTION_GAIN: number;
  BATTLE_DEVASTATION: number;
  LEADER_WEIGHT_AMBITION: number;
  LEADER_WEIGHT_LEADERSHIP: number;
  LEADER_WEIGHT_INTELLECT: number;
  BATTLE_DECISIVE_RATIO_PERCENT: number;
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
  DEFAULT_GARRISON_COMMANDER: Record<string, number>;
  TERRAIN_DEFENSE: Record<string, number>;
}

export interface Snapshot {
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
