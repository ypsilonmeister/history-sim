"""Namer 本体: 分類、照合確度、競合の検出と解決。世界状態は書き換えない。"""
from dataclasses import replace

from .composite import build_candidates
from .loader import load_registry
from .predicates import EvaluationContext, evaluate_predicate
from .schema import (EXACT, INDETERMINATE, NON_MATCH, PARTIAL, SATISFIED, VIOLATED, ConflictRecord,
                     MissingInfo, NamingReport, PatternMatch, PredicateDiff, PredicateResult)


def classify(results):
    required = [r for r in results if r.exact_required]
    if all(r.verdict == SATISFIED for r in required):
        return EXACT
    core = [r for r in results if r.partial_core]
    if any(r.verdict == VIOLATED for r in core):
        return NON_MATCH
    if (not any(r.verdict == VIOLATED for r in required)
            or any(r.verdict == INDETERMINATE for r in core)):
        return INDETERMINATE
    return PARTIAL


def _match(ctx, pattern, primary, dependents):
    results = []
    for predicate in pattern.predicates:
        verdict, expected, observed, detail, missing = evaluate_predicate(
            ctx, predicate, primary, dependents, pattern)
        results.append(PredicateResult(
            predicate.predicate_id, predicate.category, verdict, predicate.exact_required,
            predicate.partial_core, expected, observed, detail, missing))
    status = classify(results)
    required = [r for r in results if r.exact_required]
    primary_id = primary["incident_id"]
    candidate_ids = tuple(sorted([primary_id, *(d["incident_id"] for d in dependents)]))
    diffs = tuple(
        PredicateDiff(r.predicate_id, r.category, r.expected, r.observed, r.detail)
        for r in required if status == PARTIAL and r.verdict == VIOLATED)
    missing_info = tuple(
        MissingInfo(r.predicate_id, field, r.detail)
        for r in results if r.verdict == INDETERMINATE for field in r.missing_fields)
    display_name = {EXACT: pattern.display_name, PARTIAL: pattern.partial_display_template}.get(status)
    return PatternMatch(
        match_id=f"{pattern.pattern_id}::{'+'.join(candidate_ids)}",
        pattern_id=pattern.pattern_id,
        pattern_version=pattern.version,
        display_name=display_name,
        primary_incident_id=primary_id,
        candidate_incident_ids=candidate_ids,
        is_composite=len(candidate_ids) > 1,
        campaign_id=primary.get("campaign_id"),
        status=status,
        match_confidence=round(sum(r.verdict == SATISFIED for r in required) / len(required), 4),
        source_confidence=pattern.source_confidence,
        evidence=tuple(results),
        diffs=diffs,
        missing_info=missing_info,
        resolution_state={NON_MATCH: "not_applicable", INDETERMINATE: "deferred"}.get(status, "accepted"),
    )


def _rank(match):
    return (1 if match.status == EXACT else 0, match.match_confidence)


def _components(eligible, unique_ids):
    """候補の重複、または一意パターンの同一性で結ばれた連結成分。"""
    def linked(a, b):
        return (bool(set(a.candidate_incident_ids) & set(b.candidate_incident_ids))
                or (a.pattern_id == b.pattern_id and a.pattern_id in unique_ids))

    remaining = list(eligible)
    while remaining:
        group = [remaining.pop(0)]
        for member in group:  # group は走査中に伸びる
            near = [m for m in remaining if linked(member, m)]
            group += near
            remaining = [m for m in remaining if m not in near]
        yield sorted(group, key=lambda m: m.match_id)


def _resolve(matches, unique_ids):
    """競合グループごとに resolution_state を確定し、競合記録を返す。"""
    eligible = [m for m in matches if m.status in (EXACT, PARTIAL)]
    states, conflicts = {}, []
    for group in _components(eligible, unique_ids):
        if len(group) == 1:
            continue
        best = max(_rank(m) for m in group)
        winners = [m for m in group if _rank(m) == best]
        for m in group:
            if _rank(m) != best:
                states[m.match_id] = "superseded"
            else:
                states[m.match_id] = "accepted" if len(winners) == 1 else "contested"
        pattern_ids = tuple(sorted({m.pattern_id for m in group}))
        if {m.status for m in group} == {EXACT, PARTIAL}:
            conflict_type = "exact_vs_partial"
        elif len(pattern_ids) > 1:
            conflict_type = "multi_pattern_same_candidate"
        else:
            conflict_type = "multi_candidate_same_pattern"
        if len(winners) > 1:
            policy = "defer_on_tie"
            reason = f"{len(winners)} matches tie at rank {best}; left contested"
        else:
            policy = ("exact_beats_partial" if conflict_type == "exact_vs_partial"
                      else "higher_match_confidence")
            reason = f"{winners[0].match_id} is the only match at rank {best}"
        match_ids = tuple(m.match_id for m in group)
        conflicts.append(ConflictRecord(
            conflict_id="conflict::" + "|".join(match_ids),
            conflict_type=conflict_type,
            pattern_ids=pattern_ids,
            candidate_incident_ids=tuple(m.candidate_incident_ids for m in group),
            match_ids=match_ids,
            resolution_policy=policy,
            winner_match_id=winners[0].match_id if len(winners) == 1 else None,
            reason=reason,
        ))
    resolved = [replace(m, resolution_state=states.get(m.match_id, m.resolution_state))
                for m in matches]
    return tuple(resolved), tuple(sorted(conflicts, key=lambda c: c.conflict_id))


def _unverified_scope(registry, matches):
    scope = ["生成器との統合と命名率は未検証（E2a は命名器単体の照合のみ）"]
    scope += [f"{p.pattern_id}: 原史料の直接照合は未実施（evidence_type={p.source_confidence.evidence_type}）"
              for p in registry.patterns if p.source_confidence.evidence_type != "primary"]
    lacking = sum(any(r.category == "pre_state" and r.verdict == INDETERMINATE for r in m.evidence)
                  for m in matches)
    if lacking:
        scope.append(f"解決前状態（pre_state_snapshots 等）の欠測で前提を判定できない照合: {lacking}件")
    return tuple(scope)


class Namer:
    def __init__(self, registry=None):
        self.registry = load_registry() if registry is None else registry

    def evaluate(self, incidents, world_ref, registry=None):
        registry = self.registry if registry is None else registry
        ctx = EvaluationContext(incidents, world_ref, registry.dictionaries)
        matches = [
            _match(ctx, pattern, primary, dependents)
            for pattern in registry.patterns
            for primary, dependents in build_candidates(pattern, incidents, ctx.by_id)
        ]
        matches.sort(key=lambda m: (m.pattern_id, m.primary_incident_id,
                                    m.candidate_incident_ids, m.match_id))
        matches, conflicts = _resolve(
            matches, {p.pattern_id for p in registry.patterns if p.unique_per_world})
        annotations = {}
        for m in matches:
            if m.resolution_state == "accepted":
                for incident_id in m.candidate_incident_ids:
                    annotations.setdefault(incident_id, []).append(m.match_id)
        return NamingReport(
            pattern_registry_version=registry.registry_version,
            matches=matches,
            conflicts=conflicts,
            incident_annotations={k: tuple(sorted(v)) for k, v in sorted(annotations.items())},
            unverified_scope=_unverified_scope(registry, matches),
        )
