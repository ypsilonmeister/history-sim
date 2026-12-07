"""3値述語評価器。欠測は violated にも satisfied にも倒さず indeterminate にする。

参照する入力はここで正規化した新しいオブジェクトだけを組み立て、書き換えない。
"""
import copy

from .composite import clearly_outside_chain, month_resolved, precision_of, trace_causes
from .schema import INDETERMINATE, SATISFIED, VIOLATED

# engine/incident/state.py の FRIENDLY_KINDS に events.json の "peace" を加えた集合
FRIENDLY_RELATION_KINDS = frozenset({"alliance", "subordinate", "truce", "peace"})


class EvaluationContext:
    """1回の evaluate で使う索引と合成済み辞書。"""

    def __init__(self, incidents, world_ref, dictionaries):
        self.incidents = incidents
        self.world = world_ref
        self.by_id = {}
        for incident in incidents:
            incident_id = incident["incident_id"]
            if incident_id in self.by_id:
                raise ValueError(f"duplicate incident_id: {incident_id}")
            self.by_id[incident_id] = incident
        overrides = world_ref.get("aliases") or {}
        self.aliases = {kind: {**table, **(overrides.get(kind) or {})}
                        for kind, table in dictionaries.aliases.items()}
        self.hierarchy = {**dictionaries.geography_hierarchy,
                          **(world_ref.get("geography_hierarchy") or {})}
        self.hierarchy = {self.canon("regions", c): self.canon("regions", p)
                          for c, p in self.hierarchy.items()}

    def canon(self, kind, value):
        return self.aliases[kind].get(value, value)

    def canon_keys(self, kind, mapping):
        """キーを canonical ID にした写し。衝突時は canonical 表記の項目を優先する。"""
        items = sorted((mapping or {}).items(), key=lambda kv: (self.canon(kind, kv[0]) == kv[0], kv[0]))
        return {self.canon(kind, k): v for k, v in items}

    def person_of(self, incident):
        value = (incident.get("roles") or {}).get("person")
        return None if value is None else self.canon("persons", value)

    def ancestors(self, region):
        found = [region]
        while self.hierarchy.get(found[-1]) not in (None, *found):
            found.append(self.hierarchy[found[-1]])
        return found


def _result(verdict, expected, observed, detail="", missing=()):
    return verdict, expected, observed, detail, tuple(sorted(set(missing)))


def _combine(verdicts, order):
    return next(v for v in order if v in verdicts)


def _incident_kind(ctx, params, primary, dependents, pattern):
    observed = primary.get("kind")
    if observed is None:
        return _result(INDETERMINATE, params["kind"], None, missing=["kind"])
    return _result(SATISFIED if observed == params["kind"] else VIOLATED, params["kind"], observed)


def _party_role(ctx, params, primary, dependents, pattern):
    role, entity = params["role"], params["entity"]
    expected = ctx.canon(entity, params["equals"])
    observed = (primary.get("roles") or {}).get(role)
    if observed is None:
        return _result(INDETERMINATE, expected, None, f"{role} is unknown", [f"roles.{role}"])
    observed = ctx.canon(entity, observed)
    return _result(SATISFIED if observed == expected else VIOLATED, expected, observed)


def _location(ctx, params, primary, dependents, pattern):
    exact = {ctx.canon("regions", r) for r in params["exact_regions"]}
    hops = params["allow_neighbor_hops"]
    expected = {"exact_regions": tuple(sorted(exact)), "allow_neighbor_hops": hops}
    raw = [primary.get("region_id"), *(primary.get("route_regions") or ())]
    observed = tuple(ctx.canon("regions", r) for r in raw if r is not None)
    if not observed:
        return _result(INDETERMINATE, expected, observed, "no region", ["region_id"])
    if any(exact & set(ctx.ancestors(r)) for r in observed):
        return _result(SATISFIED, expected, observed, "inside exact region")
    if hops <= 0:
        return _result(VIOLATED, expected, observed, "outside exact region")

    regions = ctx.canon_keys("regions", ctx.world.get("regions"))
    graph = {}
    for rid, region in regions.items():
        for other in region.get("neighbors") or ():
            other = ctx.canon("regions", other)
            graph.setdefault(rid, set()).add(other)
            graph.setdefault(other, set()).add(rid)
    known = set(regions) | set(ctx.hierarchy)
    targets = exact | {r for r in known if exact & set(ctx.ancestors(r))}

    verdicts, missing = [], []
    for region in observed:
        frontier = {r for r in ctx.ancestors(region) if r in regions}
        if not frontier:
            verdicts.append(INDETERMINATE)
            missing.append(f"unknown_region:{region}")
            continue
        seen = set(frontier)
        undefined = []
        found = bool(frontier & targets)
        for _ in range(hops):
            if found:
                break
            undefined += [n for n in frontier if (regions.get(n) or {}).get("neighbors") is None]
            frontier = {n for node in frontier for n in graph.get(node, ())} - seen
            seen |= frontier
            found = bool(frontier & targets)
        if found:
            verdicts.append(SATISFIED)
        elif undefined:
            verdicts.append(INDETERMINATE)
            missing += [f"region_neighbors:{n}" for n in undefined]
        else:
            verdicts.append(VIOLATED)
    verdict = _combine(verdicts, (SATISFIED, INDETERMINATE, VIOLATED))
    return _result(verdict, expected, observed, "neighbor search",
                   missing if verdict == INDETERMINATE else ())


def _time_window(ctx, params, primary, dependents, pattern):
    start, end = params["start_month_index"], params["end_month_index"]
    expected = {"start_month_index": start, "end_month_index": end}
    idx, date, incident_id = primary.get("month_index"), primary.get("date"), primary["incident_id"]
    observed = {"month_index": idx, "date": copy.deepcopy(date)}
    precision = precision_of(primary)
    if precision == "year":
        year = date.get("year")
        if not isinstance(year, int):
            if not isinstance(idx, int):
                return _result(INDETERMINATE, expected, observed, "year unknown",
                               [f"date_year:{incident_id}"])
            year = (idx - 1) // 12
        first, last = year * 12 + 1, year * 12 + 12
        if start <= first and last <= end:
            return _result(SATISFIED, expected, observed, "whole year inside window")
        if last < start or first > end:
            return _result(VIOLATED, expected, observed, "whole year outside window")
        return _result(INDETERMINATE, expected, observed, "year overlaps window only partly",
                       [f"month_precision:{incident_id}"])
    if not month_resolved(primary):
        return _result(INDETERMINATE, expected, observed, "month unknown",
                       [_unresolved_field(primary)])
    return _result(SATISFIED if start <= idx <= end else VIOLATED, expected, observed)


def _unresolved_field(incident):
    name = "month_precision" if precision_of(incident) in ("year", "unknown") else "month_index"
    return f"{name}:{incident['incident_id']}"


def _battle_outcome(ctx, params, primary, dependents, pattern):
    expected = params["equals"]
    observed = (primary.get("outcome") or {}).get("battle_outcome")
    if observed is None:
        return _result(INDETERMINATE, expected, None, "outcome unknown", ["outcome.battle_outcome"])
    return _result(SATISFIED if observed == expected else VIOLATED, expected, observed)


def _observed_death(death):
    return {"incident_id": death["incident_id"], "month_index": death.get("month_index"),
            "reason": (death.get("outcome") or {}).get("reason"),
            "causal_links": copy.deepcopy(death.get("causal_links"))}


def _causal_person_death(ctx, params, primary, dependents, pattern):
    target = ctx.canon("persons", params["target_person"])
    allowed = tuple(params["allowed_reasons"])
    chain = pattern.composite_chain
    window = chain.max_chain_months
    expected = {"target_person": target, "allowed_reasons": allowed, "max_chain_months": window}
    deaths = sorted((i for i in ctx.incidents
                     if i.get("kind") == "person_died" and ctx.person_of(i) == target),
                    key=lambda i: i["incident_id"])
    linked_ids = {d["incident_id"] for d in dependents}
    linked = [d for d in deaths if d["incident_id"] in linked_ids]

    if linked:
        judged = [_judge_linked(d, primary, allowed, window) for d in linked]
        order = (SATISFIED, INDETERMINATE, VIOLATED)
    elif deaths:
        judged = [_judge_unlinked(ctx, d, primary, allowed, pattern) for d in deaths]
        order = (INDETERMINATE, VIOLATED)
    else:
        return _judge_no_record(ctx, target, primary, dependents, expected, allowed, pattern)

    verdict = _combine([j[0] for j in judged], order)
    observed = tuple(_observed_death(d) for d in (linked or deaths))
    detail = "; ".join(j[1] for j in judged if j[0] == verdict)
    missing = [f for j in judged if j[0] == verdict for f in j[2]]
    return _result(verdict, expected, observed, detail, missing)


def _judge_linked(death, primary, allowed, window):
    reason = (death.get("outcome") or {}).get("reason")
    if reason is None:
        return INDETERMINATE, "death reason unknown", [f"death_reason:{death['incident_id']}"]
    if reason not in allowed:
        return VIOLATED, f"different death reason: {reason}", []
    unresolved = [_unresolved_field(i) for i in (primary, death) if not month_resolved(i)]
    if unresolved:
        return INDETERMINATE, "chain window cannot be confirmed", unresolved
    if clearly_outside_chain(primary, death, window):
        return VIOLATED, "outside chain window", []
    return SATISFIED, "died through the causal chain of this battle", []


def _judge_unlinked(ctx, death, primary, allowed, pattern):
    chain = pattern.composite_chain
    reason = (death.get("outcome") or {}).get("reason")
    if reason is not None and reason not in allowed:
        return VIOLATED, f"different death reason: {reason}", []
    if clearly_outside_chain(primary, death, chain.max_chain_months):
        return VIOLATED, "outside chain window", []
    reached, broken = trace_causes(death, ctx.by_id, pattern.primary_kind, chain.max_causal_depth)
    if reached - {primary["incident_id"]}:
        return VIOLATED, "caused by another battle", []
    if not broken:
        return VIOLATED, "no causal path to this battle", []
    if reason is None:
        broken = [*broken, f"death_reason:{death['incident_id']}"]
    return INDETERMINATE, "causal path is missing", broken


def _unnamed_death_gaps(ctx, primary, dependents, allowed, pattern):
    """死亡者不明で、この戦いの対象人物の死かもしれない記録の欠測フィールド。"""
    chain = pattern.composite_chain
    linked_ids = {d["incident_id"] for d in dependents}
    missing = []
    for death in ctx.incidents:
        if death.get("kind") != "person_died" or ctx.person_of(death) is not None:
            continue
        reason = (death.get("outcome") or {}).get("reason")
        if reason is not None and reason not in allowed:
            continue
        if clearly_outside_chain(primary, death, chain.max_chain_months):
            continue
        if death["incident_id"] not in linked_ids:
            # 因果と人物の二重欠測も、対象人物である可能性を排除できない
            reached, broken = trace_causes(death, ctx.by_id, pattern.primary_kind,
                                           chain.max_causal_depth)
            if reached or not broken:
                continue
            missing += broken
        missing.append(f"roles.person:{death['incident_id']}")
    return missing


def _judge_no_record(ctx, target, primary, dependents, expected, allowed, pattern):
    window = pattern.composite_chain.max_chain_months
    observation = ctx.world.get("observation") or {}
    status = ctx.canon_keys("persons", observation.get("person_death_status"))
    if status.get(target) == "unknown":
        return _result(INDETERMINATE, expected, "unknown", "death status explicitly unknown",
                       [f"person_death_status:{target}"])
    gaps = _unnamed_death_gaps(ctx, primary, dependents, allowed, pattern)
    if gaps:
        return _result(INDETERMINATE, expected, "unnamed_death", "an unnamed death may be the target",
                       gaps)

    resolved = month_resolved(primary)
    deadline = primary["month_index"] + window if resolved else None
    through = observation.get("observed_through_month")
    complete = observation.get("death_records_complete", True)
    if resolved and complete is True and isinstance(through, int) and through >= deadline:
        return _result(VIOLATED, expected, "no_death_record",
                       "confirmed_alive_through_observation_window")

    post = ctx.world.get("post_state_snapshots") or {}
    snapshots = []
    if resolved:
        snapshots += [s for m, s in (post.get("by_month") or {}).items() if m >= deadline]
    if window == 0:
        snapshots.append((post.get("by_incident") or {}).get(primary["incident_id"]) or {})
    for snapshot in snapshots:
        person = ctx.canon_keys("persons", snapshot.get("persons")).get(target) or {}
        if person.get("alive") is True:
            return _result(VIOLATED, expected, "alive", "confirmed_alive_in_post_state_snapshot")

    field = _unresolved_field(primary) if not resolved else "observation_window_incomplete"
    return _result(INDETERMINATE, expected, "no_death_record", "survival is not confirmed", [field])


def _pre_state_sources(ctx, primary):
    """解決前状態の参照元を優先順で返す。実行後の現在状態は参照しない。"""
    snapshots = ctx.world.get("pre_state_snapshots") or {}
    sources = [primary.get("pre_state_ref"),
               (snapshots.get("by_incident") or {}).get(primary["incident_id"])]
    if month_resolved(primary):
        sources.append((snapshots.get("by_month") or {}).get(primary["month_index"]))
    return [s for s in sources if s]


def _pre_state(ctx, params, primary, dependents, pattern):
    sources = _pre_state_sources(ctx, primary)
    verdicts, missing, observed = [], [], {}

    for pid in params.get("persons_alive", ()):
        pid = ctx.canon("persons", pid)
        alive = None
        for source in sources:
            alive = (ctx.canon_keys("persons", source.get("persons")).get(pid) or {}).get("alive")
            if alive is not None:
                break
        observed[f"persons.{pid}.alive"] = alive
        if alive is None:
            verdicts.append(INDETERMINATE)
            missing.append(f"pre_state.persons.{pid}.alive")
        else:
            verdicts.append(SATISFIED if alive else VIOLATED)

    relations = next((s["relations"] for s in sources if s.get("relations") is not None), None)
    for pair in params.get("relation_not_friendly", ()):
        pair = {ctx.canon("factions", f) for f in pair}
        key = "relations." + "+".join(sorted(pair))
        if relations is None:
            observed[key] = None
            verdicts.append(INDETERMINATE)
            missing.append("pre_state.relations")
            continue
        kinds = [r.get("kind") for r in relations
                 if {ctx.canon("factions", f) for f in r.get("between", ())} == pair]
        observed[key] = tuple(kinds)
        if FRIENDLY_RELATION_KINDS.intersection(k for k in kinds if k):
            verdicts.append(VIOLATED)
        elif None in kinds:
            verdicts.append(INDETERMINATE)
            missing.append(f"pre_state.{key}.kind")
        else:
            verdicts.append(SATISFIED)

    verdict = _combine(verdicts, (VIOLATED, INDETERMINATE, SATISFIED))
    expected = {"persons_alive": tuple(params.get("persons_alive", ())),
                "relation_not_friendly": tuple(tuple(p) for p in params.get("relation_not_friendly", ()))}
    return _result(verdict, expected, observed, "state before resolution",
                   missing if verdict == INDETERMINATE else ())


_EVALUATORS = {
    "incident_kind": _incident_kind,
    "party_role": _party_role,
    "location": _location,
    "time_window": _time_window,
    "pre_state": _pre_state,
    "battle_outcome": _battle_outcome,
    "causal_person_death": _causal_person_death,
}


def evaluate_predicate(ctx, predicate, primary, dependents, pattern):
    """(verdict, expected, observed, detail, missing_fields) を返す。"""
    key = predicate.params["type"] if predicate.category == "outcome" else predicate.category
    return _EVALUATORS[key](ctx, predicate.params, primary, dependents, pattern)
