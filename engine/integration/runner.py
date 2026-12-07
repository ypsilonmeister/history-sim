"""発生器を回し、結果の写しを命名器へ渡す読み取り専用の接続。"""
import copy
from collections.abc import Mapping as MappingABC
from dataclasses import dataclass
from typing import Mapping, Optional, Tuple

from ..incident import IncidentEngine, InvariantViolationError, canonical_state_hash
from ..incident.engine import _to_index
from ..naming import Namer, NamingReport

UNVERIFIED_SCOPE = (
    "初期資源・能力値は人工の仮値（史実の推定値ではない）",
    "原史料の直接照合は未実施",
)

_RESOLUTION_RANK = {"accepted": 0, "contested": 1, "deferred": 2, "superseded": 3, "not_applicable": 4}
_STATUS_RANK = {"exact": 0, "partial": 1, "indeterminate": 2, "non_match": 3}
_SNAPSHOT_KEYS = ("factions", "persons", "regions", "relations", "campaigns")


@dataclass(frozen=True)
class PatternDiagnostic:
    pattern_id: str
    best_status: Optional[str]
    best_resolution_state: Optional[str]
    best_match_id: Optional[str]
    primary_incident_id: Optional[str]
    candidate_count: int
    failed_predicates: Tuple[dict, ...]
    note: str


@dataclass(frozen=True)
class IntegrationResult:
    state: dict
    chronicle: list
    decision_log: list
    state_hashes: Tuple[str, ...]
    rng_counters: dict
    naming_report: Optional[NamingReport]
    diagnostics: Mapping[str, PatternDiagnostic]
    invariant_violations: Tuple[dict, ...]
    aborted_on_invariant_violation: bool
    unverified_scope: Tuple[str, ...]
    month_states: Mapping[int, dict]  # 月番号 -> 月末状態の写し（系列照合と介入対照に使う）


def plain(value):
    """命名器の不変データを JSON にできる dict / list へ写す。"""
    if isinstance(value, MappingABC):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [plain(v) for v in value]
    return value


def _best_key(match):
    satisfied = [r for r in match.evidence if r.verdict == "satisfied"]
    return (_RESOLUTION_RANK[match.resolution_state], _STATUS_RANK[match.status],
            -sum(r.partial_core for r in satisfied), -match.match_confidence, -len(satisfied),
            match.primary_incident_id, match.match_id)


def _decision_summary(decision_log, pattern):
    """パターンの時期窓にある意思決定の要約。窓が無ければ全期間。"""
    window = None
    for predicate in pattern.predicates if pattern else ():
        if predicate.category == "time_window":
            window = (predicate.params["start_month_index"], predicate.params["end_month_index"])
    parts = []
    for entry in decision_log:
        month = entry["month_index"]
        if window and not window[0] <= month <= window[1]:
            continue
        factions = []
        for item in entry["factions"]:
            extra = [f"{k}={item[k]}" for k in ("target", "score") if k in item]
            factions.append(f"{item['faction']}:{item['reason']}" + (f"({', '.join(extra)})" if extra else ""))
        parts.append(f"month {month}: " + "; ".join(factions))
    return " / ".join(parts) if parts else "対象の月窓に意思決定の記録なし"


def explain_pattern_matches(report, pattern_id, decision_log, pattern=None):
    """最も近い候補を決定論的に選び、満たされなかった述語を返す。"""
    matches = [m for m in report.matches if m.pattern_id == pattern_id]
    if not matches:
        return PatternDiagnostic(pattern_id, None, None, None, None, 0, (),
                                 "候補なし。" + _decision_summary(decision_log, pattern))
    best = min(matches, key=_best_key)
    failed = tuple(
        {"predicate_id": r.predicate_id, "category": r.category, "verdict": r.verdict,
         "expected": plain(r.expected), "observed": plain(r.observed), "detail": r.detail,
         "missing_fields": list(r.missing_fields)}
        for r in best.evidence if r.verdict != "satisfied")
    note = ""
    if all(m.status == "non_match" for m in matches):
        note = "全候補が non_match。" + _decision_summary(decision_log, pattern)
    return PatternDiagnostic(pattern_id, best.status, best.resolution_state, best.match_id,
                             best.primary_incident_id, len(matches), failed, note)


def run_with_naming(initial_state, *, world_seed=0, amplitude=0, interventions=None, config=None,
                    registry=None, enable_naming=True, start=None, end=None,
                    catch_invariant_errors=False):
    engine = IncidentEngine(initial_state, world_seed=world_seed, amplitude=amplitude,
                            interventions=interventions, config=config)
    period = engine.state["period"]
    first = _to_index(period["start"] if start is None else start)
    last = _to_index(period["end"] if end is None else end)

    pre_by_month, post_by_month, month_states = {}, {}, {}
    hashes, violations = [], []
    for idx in range(first, last + 1):
        pre_by_month[idx] = copy.deepcopy(
            {k: engine.state[k] for k in ("persons", "relations", "regions")})
        try:
            engine.step_month(idx)
        except InvariantViolationError as exc:
            if not catch_invariant_errors:
                raise
            violations.append({"seed": world_seed, "amplitude": amplitude, "month": idx,
                               "error": str(exc)})
            break
        post_by_month[idx] = {"persons": copy.deepcopy(engine.state["persons"])}
        month_states[idx] = copy.deepcopy({k: engine.state[k] for k in _SNAPSHOT_KEYS})
        hashes.append(canonical_state_hash(engine.state))

    report, diagnostics = None, {}
    # 途中終了した年代記には解決途中の月が残るので、命名評価をしない
    if enable_naming and not violations:
        world_ref = {
            "regions": copy.deepcopy(engine.state["regions"]),
            "persons": copy.deepcopy(engine.state["persons"]),
            "relations": copy.deepcopy(engine.state["relations"]),
            "pre_state_snapshots": {"by_month": pre_by_month},
            "post_state_snapshots": {"by_month": post_by_month},
            "observation": {"observed_through_month": engine.current_month,
                            "death_records_complete": True},
        }
        namer = Namer(registry)
        report = namer.evaluate(copy.deepcopy(engine.chronicle), world_ref)
        diagnostics = {
            p.pattern_id: explain_pattern_matches(report, p.pattern_id, engine.decision_log, p)
            for p in namer.registry.patterns
        }

    return IntegrationResult(
        state=engine.state,
        chronicle=engine.chronicle,
        decision_log=engine.decision_log,
        state_hashes=tuple(hashes),
        rng_counters=dict(engine.rng_counters),
        naming_report=report,
        diagnostics=diagnostics,
        invariant_violations=tuple(violations),
        aborted_on_invariant_violation=bool(violations),
        unverified_scope=UNVERIFIED_SCOPE,
        month_states=month_states,
    )


def naming_rates(results, pattern_ids):
    """run × pattern 単位の命名率。accepted のみを数え、contested は別に数える。"""
    exact = partial = contested = 0
    for result in results:
        for pid in pattern_ids:
            matches = [m for m in result.naming_report.matches if m.pattern_id == pid]
            accepted = {m.status for m in matches if m.resolution_state == "accepted"}
            if "exact" in accepted:
                exact += 1
            elif "partial" in accepted:
                partial += 1
            contested += any(m.resolution_state == "contested" for m in matches)
    total = len(results) * len(pattern_ids)
    rate = (lambda n: n / total) if total else (lambda n: 0.0)
    return {"exact_rate": rate(exact), "partial_rate": rate(partial),
            "contested_rate": rate(contested), "naming_rate_score": rate(exact + 0.5 * partial)}
