/** engine/naming/schema.py の移植。キー名は Python のまま（出力を直接照合できるようにする）。 */
export const SATISFIED = 'satisfied';
export const VIOLATED = 'violated';
export const INDETERMINATE = 'indeterminate';
export const EXACT = 'exact';
export const PARTIAL = 'partial';
export const NON_MATCH = 'non_match';

export type Verdict = typeof SATISFIED | typeof VIOLATED | typeof INDETERMINATE;
export type MatchStatus = typeof EXACT | typeof PARTIAL | typeof NON_MATCH | typeof INDETERMINATE;
export type ResolutionState = 'accepted' | 'superseded' | 'contested' | 'deferred' | 'not_applicable';

/** 述語の params は JSON そのまま。形は loader が検証する。 */
export type Params = Readonly<Record<string, any>>;

export interface Predicate {
  predicate_id: string;
  category: string;
  exact_required: boolean;
  partial_core: boolean;
  params: Params;
}

export interface CompositeChain {
  chain_kinds: string[];
  max_chain_months: number;
  max_causal_depth: number;
}

/** 史料の確度。照合の確度（match_confidence）とは混ぜない。 */
export interface SourceConfidence {
  evidence_type: string;
  confidence: string;
  claims_ref: string[];
  source_note: string;
}

export interface HistoryPattern {
  pattern_id: string;
  version: string;
  display_name: string;
  partial_display_template: string;
  primary_kind: string;
  unique_per_world: boolean;
  composite_chain: CompositeChain | null;
  source_confidence: SourceConfidence;
  predicates: Predicate[];
}

export type EntityKind = 'regions' | 'factions' | 'persons';

export interface PatternDictionaries {
  aliases: Record<EntityKind, Record<string, string>>;
  geography_hierarchy: Record<string, string>;
}

export interface PatternRegistry {
  patterns: HistoryPattern[];
  dictionaries: PatternDictionaries;
  registry_version: string;
}

export interface PredicateResult {
  predicate_id: string;
  category: string;
  verdict: Verdict;
  exact_required: boolean;
  partial_core: boolean;
  expected: unknown;
  observed: unknown;
  detail: string;
  missing_fields: string[];
}

export interface PredicateDiff {
  predicate_id: string;
  category: string;
  expected: unknown;
  observed: unknown;
  detail: string;
}

export interface MissingInfo {
  predicate_id: string;
  field: string;
  reason: string;
}

export interface PatternMatch {
  match_id: string;
  pattern_id: string;
  pattern_version: string;
  display_name: string | null;
  primary_incident_id: string;
  candidate_incident_ids: string[];
  is_composite: boolean;
  campaign_id: string | null;
  status: MatchStatus;
  match_confidence: number;
  source_confidence: SourceConfidence;
  evidence: PredicateResult[];
  diffs: PredicateDiff[];
  missing_info: MissingInfo[];
  resolution_state: ResolutionState;
}

export interface ConflictRecord {
  conflict_id: string;
  conflict_type: string;
  pattern_ids: string[];
  candidate_incident_ids: string[][];
  match_ids: string[];
  resolution_policy: string;
  winner_match_id: string | null;
  reason: string;
}

export interface NamingReport {
  pattern_registry_version: string;
  matches: PatternMatch[];
  conflicts: ConflictRecord[];
  incident_annotations: Record<string, string[]>; // accepted のみ
  unverified_scope: string[];
}

/** 照合の入力。欠測を許すので、incident_id 以外は無くてもよい。 */
export interface NamingIncident {
  incident_id: string;
  kind?: string | null;
  month_index?: number | null;
  campaign_id?: string | null;
  region_id?: string | null;
  route_regions?: string[] | null;
  roles?: Record<string, string | string[] | null> | null;
  causal_links?: string[] | null;
  pre_state_ref?: Record<string, any> | null;
  outcome?: Record<string, unknown> | null;
  date?: { precision?: string; year?: number; [key: string]: unknown } | null;
}

/** 命名器が参照する世界（読み取り専用）。 */
export type WorldRef = Record<string, any>;
