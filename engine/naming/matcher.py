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


def _linked(a, b, unique_ids):
    """直接の競合: 候補が重なる、または一意パターンが同じ。"""
    return (bool(set(a.candidate_incident_ids) & set(b.candidate_incident_ids))
            or (a.pattern_id == b.pattern_id and a.pattern_id in unique_ids))


def _components(matches, unique_ids):
    """直接の競合で結ばれた連結成分。"""
    remaining = list(matches)
    while remaining:
        group = [remaining.pop(0)]
        for member in group:  # group は走査中に伸びる
            near = [m for m in remaining if _linked(member, m, unique_ids)]
            group += near
            remaining = [m for m in remaining if m not in near]
        yield group


def _decide(eligible, unique_ids):
    """順位の高い層から確定し、(同順位の勝者群, それに直接阻まれた照合) の組を返す。

    上位の確定済み照合と直接競合するものは敗者になる。敗者は下位を阻まないため、
    弱い照合を介してつながるだけの照合どうしは互いに影響しない。
    """
    decided = []
    for rank in sorted({_rank(m) for m in eligible}, reverse=True):
        free = []
        for m in (m for m in eligible if _rank(m) == rank):
            blockers = [losers for heads, losers in decided
                        if any(_linked(m, head, unique_ids) for head in heads)]
            for losers in blockers:
                losers.append(m)
            if not blockers:
                free.append(m)
        decided += [(heads, []) for heads in _components(free, unique_ids)]
    return decided


def _resolve(matches, unique_ids):
    """resolution_state を確定し、勝者群ごとの競合記録を返す。"""
    eligible = [m for m in matches if m.status in (EXACT, PARTIAL)]
    states, conflicts = {}, []
    for winners, losers in _decide(eligible, unique_ids):
        group = sorted(winners + losers, key=lambda m: m.match_id)
        if len(group) == 1:
            continue
        for m in winners:
            states[m.match_id] = "accepted" if len(winners) == 1 else "contested"
        for m in losers:
            states[m.match_id] = "superseded"
        pattern_ids = tuple(sorted({m.pattern_id for m in group}))
        if {m.status for m in group} == {EXACT, PARTIAL}:
            conflict_type = "exact_vs_partial"
        elif len(pattern_ids) > 1:
            conflict_type = "multi_pattern_same_candidate"
        else:
            conflict_type = "multi_candidate_same_pattern"
        if len(winners) > 1:
            policy = "defer_on_tie"
            reason = f"{len(winners)} matches tie at rank {_rank(winners[0])}; left contested"
        else:
            policy = ("exact_beats_partial" if conflict_type == "exact_vs_partial"
                      else "higher_match_confidence")
            reason = f"{winners[0].match_id} outranks the matches in direct conflict with it"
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
