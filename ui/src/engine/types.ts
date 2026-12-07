export type StatKey = 'leadership' | 'valor' | 'intellect' | 'politics' | 'loyalty' | 'ambition';
export type Stats = Record<StatKey, number>;
export type Layer = 'L0' | 'L1' | 'L2' | 'L3';
export type RelationKind = 'peace' | 'war' | 'subordinate';

export interface Person {
  alive: boolean;
  faction: string;
  name: string;
  role: string;
  stats: Stats;
  tuning_note?: string;
}
export interface Faction { exists: boolean; head: string }
export interface Region { controller: string; name?: string; note?: string }
export interface Relation { between: string[]; kind: string }
export interface Quantity {
  entity?: string;
  value: number;
  layer?: Layer;
  historical_series?: { year: number; month?: number | null; value: number }[];
}
export interface GenericState {
  flags: Record<string, unknown>;
  counters: Record<string, number>;
  notes: string[];
}
export interface SimState {
  persons: Record<string, Person>;
  factions: Record<string, Faction>;
  regions: Record<string, Region>;
  relations: Relation[];
  flags: Record<string, boolean>;
  quantities: Record<string, Quantity>;
  generic_state: GenericState;
  [extra: string]: unknown;
}

export type Condition = { hard?: boolean; basis?: string } & (
  | { type: 'alive' | 'dead'; person: string }
  | { type: 'controls'; region: string; faction: string }
  | { type: 'faction_exists'; faction: string }
  | { type: 'flag'; flag: string; value: boolean }
  | { type: 'relation'; between: string[]; kind: string }
  | { type: 'stat'; person: string; stat: StatKey; gte: number }
);

export type Effect =
  | { type: 'death'; person: string }
  | { type: 'succession'; faction: string; new_head: string }
  | { type: 'control'; region: string; faction: string }
  | { type: 'flag'; flag: string; value: boolean }
  | { type: 'morale'; faction: string; delta: number }
  | { type: 'relation_remove'; between: string[]; kind: string }
  | { type: 'relation_add'; between: string[]; kind: string }
  | { type: 'quantity_set'; key: string; value: number }
  | { type: 'quantity_delta'; key: string; delta: number };

export interface Fallback {
  id: string;
  title: string;
  preconditions?: Condition[];
  effects?: Effect[];
  fiction_level?: string;
  fiction_note?: string;
}

export interface HistoricalEvent {
  id: string;
  title: string;
  order: number;
  layer: Layer;
  date: { year: number; month?: number | null; precision?: string; original?: string; julian?: string };
  preconditions: Condition[];
  effects: Effect[];
  fallbacks?: Fallback[];
  judgement?: { margin?: 'close' | 'normal' | 'wide'; tuning_note?: string };
  claims_ref?: string[];
  fiction_note?: string;
}

export interface GenericTemplate {
  id: string;
  type: string;
  title_template: string;
  conditions?: { type: string; kind?: string; faction?: string }[];
  effects?: { type: string; flag?: string; value?: unknown; key?: string; delta?: number; text?: string }[];
  fiction_level?: string;
  fiction_note?: string;
}

export type Outcome = 'fired' | 'vanished' | 'reversed' | 'fallback';

export interface ChronicleEntry {
  kind: 'event' | 'generic' | 'intervention' | 'out_of_range';
  month_index?: number;
  event_id?: string;
  title?: string;
  factor_off?: number;
  outcome?: Outcome;
  fallback_id?: string;
  fallback_title?: string;
  fiction_level?: string | null;
  fiction_note?: string | null;
  effect?: Effect;
  template_id?: string;
  type?: string;
  actors?: string[];
  region?: string | null;
  context?: { vanished_event_id: string | null; relation: Relation | null };
}

/** chronicle 本体とは別に持つ UI 用の診断情報（Python とのフィールド一致を壊さないため） */
export interface EventDiagnostic { failedHard: Condition[]; failedFactors: Condition[] }

export type ToolKind = 'water' | 'prune' | 'seed' | 'support';

export interface Intervention {
  id: string;
  monthPos: number; // 0..31（適用する月の月初）
  tool: ToolKind;
  effect: Effect;
  label: string;
  /** 支柱で守る人物など、画面上の対象 */
  target?: string;
}

export type StatOverrides = Record<string, Partial<Stats>>;

export interface WorldConfig {
  worldSeed: number;
  rngSeed: number;
  amplitude: number;
  /** null は機構独立の既定値。数値は全層一律（0 で引き戻しなし） */
  pullbackRate: number | null;
  statOverrides: StatOverrides;
  interventions: Intervention[];
}

export interface RegionChange { region: string; from: string; to: string }
export interface SuccessionChange { faction: string; from: string; to: string }
export interface RelationChange { type: 'add' | 'remove'; between: string[]; kind: string }

export interface TimelineStep {
  stepIndex: number;
  stepKind: 'initial' | 'intervention' | 'event' | 'generic' | 'month_tick';
  monthPos: number; // -1 は開始前
  monthIndex: number;
  year: number;
  month: number;
  entry?: ChronicleEntry;
  entryIndex?: number;
  stateBefore: SimState;
  state: SimState;
  regionChanges: RegionChange[];
  personDeaths: string[];
  successions: SuccessionChange[];
  relationChanges: RelationChange[];
}

export interface MonthSnapshot {
  monthPos: number;
  monthIndex: number;
  year: number;
  month: number;
  state: SimState;
  taintedEntities: string[];
  taintedQuantities: string[];
  monthEntries: ChronicleEntry[];
}

export interface SimulationRun {
  config: WorldConfig;
  initialState: SimState;
  steps: TimelineStep[];
  months: MonthSnapshot[];
  monthEndStepIndex: number[];
  chronicle: ChronicleEntry[];
  diagnosticsByEntry: Record<number, EventDiagnostic>;
}
