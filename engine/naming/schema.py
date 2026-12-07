"""パターン定義と照合結果の不変データ型。"""
from dataclasses import dataclass
from typing import Any, Mapping, Optional, Tuple

SATISFIED = "satisfied"
VIOLATED = "violated"
INDETERMINATE = "indeterminate"

EXACT = "exact"
PARTIAL = "partial"
NON_MATCH = "non_match"
STATUSES = (EXACT, PARTIAL, NON_MATCH, INDETERMINATE)


@dataclass(frozen=True)
class Predicate:
    predicate_id: str
    category: str
    exact_required: bool
    partial_core: bool
    params: Mapping[str, Any]


@dataclass(frozen=True)
class CompositeChain:
    chain_kinds: Tuple[str, ...]
    max_chain_months: int
    max_causal_depth: int


@dataclass(frozen=True)
class SourceConfidence:
    """史料の確度。照合の確度（match_confidence）とは混ぜない。"""

    evidence_type: str
    confidence: str
    claims_ref: Tuple[str, ...]
    source_note: str


@dataclass(frozen=True)
class HistoryPattern:
    pattern_id: str
    version: str
    display_name: str
    partial_display_template: str
    primary_kind: str
    unique_per_world: bool
    composite_chain: Optional[CompositeChain]
    source_confidence: SourceConfidence
    predicates: Tuple[Predicate, ...]


@dataclass(frozen=True)
class PatternDictionaries:
    aliases: Mapping[str, Mapping[str, str]]  # 種類 -> {別名: canonical ID}
    geography_hierarchy: Mapping[str, str]  # 子地域 -> 親地域


@dataclass(frozen=True)
class PatternRegistry:
    patterns: Tuple[HistoryPattern, ...]
    dictionaries: PatternDictionaries
    registry_version: str


@dataclass(frozen=True)
class PredicateResult:
    predicate_id: str
    category: str
    verdict: str
    exact_required: bool
    partial_core: bool
    expected: Any
    observed: Any
    detail: str
    missing_fields: Tuple[str, ...]


@dataclass(frozen=True)
class PredicateDiff:
    predicate_id: str
    category: str
    expected: Any
    observed: Any
    detail: str


@dataclass(frozen=True)
class MissingInfo:
    predicate_id: str
    field: str
    reason: str


@dataclass(frozen=True)
class PatternMatch:
    match_id: str
    pattern_id: str
    pattern_version: str
    display_name: Optional[str]
    primary_incident_id: str
    candidate_incident_ids: Tuple[str, ...]
    is_composite: bool
    campaign_id: Optional[str]
    status: str
    match_confidence: float
    source_confidence: SourceConfidence
    evidence: Tuple[PredicateResult, ...]
    diffs: Tuple[PredicateDiff, ...]
    missing_info: Tuple[MissingInfo, ...]
    resolution_state: str  # accepted / superseded / contested / deferred / not_applicable


@dataclass(frozen=True)
class ConflictRecord:
    conflict_id: str
    conflict_type: str
    pattern_ids: Tuple[str, ...]
    candidate_incident_ids: Tuple[Tuple[str, ...], ...]
    match_ids: Tuple[str, ...]
    resolution_policy: str
    winner_match_id: Optional[str]
    reason: str


@dataclass(frozen=True)
class NamingReport:
    pattern_registry_version: str
    matches: Tuple[PatternMatch, ...]
    conflicts: Tuple[ConflictRecord, ...]
    incident_annotations: Mapping[str, Tuple[str, ...]]  # accepted のみ
    unverified_scope: Tuple[str, ...]
