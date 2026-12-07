"""4軸合格ゲート（DESIGN.md §11-3）。軸ごとに独立に数値を出し、単一の命名率で合否を決めない。"""
import copy
import json
from dataclasses import replace

from ..incident import canonical_state_hash
from ..naming import Namer, build_registry, evaluate_classification, load_registry
from ..naming.schema import PatternRegistry
from . import reference_facts as facts
from .runner import UNVERIFIED_SCOPE, naming_rates, run_with_naming
from .transforms import (anonymized_world, restore_ids, restore_months, strip_display,
                         time_shifted_world)

CATEGORIES = ("positive", "near_negative", "partial", "missing_data")


def _int_keys(table, where):
    out = {}
    for key, value in table.items():
        try:
            out[int(key)] = value
        except (TypeError, ValueError):
            raise ValueError(f"{where}: by_month key must be an integer, got {key!r}") from None
    return out


def load_naming_eval_cases(path):
    """JSON で文字列になった by_month のキーを整数へ戻して読み込む。"""
    with open(path, encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    for case in cases:
        if case["category"] not in CATEGORIES:
            raise ValueError(f"{case['id']}: unknown category {case['category']}")
        for name in ("pre_state_snapshots", "post_state_snapshots"):
            snapshots = case["world_ref"].get(name) or {}
            if "by_month" in snapshots:
                snapshots["by_month"] = _int_keys(snapshots["by_month"], f"{case['id']}.{name}")
    return cases


def _classification(cases, registry):
    labels, resolution_mismatches = [], []
    for case in cases:
        used = registry
        if case.get("registry_override"):
            override = build_registry({"patterns": case["registry_override"]})
            used = replace(registry, patterns=override.patterns)
        report = Namer(used).evaluate(copy.deepcopy(case["incidents"]), copy.deepcopy(case["world_ref"]))
        actual = {(m.pattern_id, m.primary_incident_id): m for m in report.matches}
        for expected in case["expected"]:
            key = (expected["pattern_id"], expected["primary_incident_id"])
            match = actual.pop(key, None)
            label = f"{case['id']}:{key[0]}:{key[1]}"
            labels.append((label, expected["status"], match.status if match else "non_match"))
            if match is None or match.resolution_state != expected["resolution_state"]:
                resolution_mismatches.append(label)
        # 期待にない照合は non_match であるべきもの
        labels += [(f"{case['id']}:{k[0]}:{k[1]}", "non_match", m.status)
                   for k, m in sorted(actual.items())]
    metrics = evaluate_classification(labels)
    return {
        "case_count": len(cases),
        "categories": {c: sum(x["category"] == c for x in cases) for c in CATEGORIES},
        "total": metrics["total"],
        "exact": metrics["exact"],
        "confusion": metrics["confusion"],
        "misclassified": len(metrics["misclassified"]),
        "misclassified_cases": [list(row) for row in metrics["misclassified"]],
        "resolution_mismatches": resolution_mismatches,
    }


def _mean(values):
    values = list(values)
    return sum(values) / len(values) if values else None


def _generation(runs, reference, pattern_ids, zero):
    by_amplitude = {}
    for amplitude, results in runs.items():
        ok = [r for r in results if not r.aborted_on_invariant_violation]
        entry = {"runs": len(results), "scored_runs": len(ok)}
        if ok:
            checked = [facts.check_reference_facts(r.chronicle, reference) for r in ok]
            finals = [facts.final_state_alignment(r.state, reference) for r in ok]
            points = [facts.checkpoint_scores(r, reference) for r in ok]
            entry.update(
                reference_fact_rates={f["id"]: _mean(c[f["id"]] for c in checked)
                                      for f in reference["reference_facts"]},
                series_alignment_score=_mean(facts.series_alignment(r, reference) for r in ok),
                checkpoint_rates={k: _mean(p[k] for p in points if k in p)
                                  for k in sorted({k for p in points for k in p})},
                final_state_alignment_score=_mean(f["score"] for f in finals),
                final_state_breakdown={
                    k: _mean(f[k] for f in finals if f[k] is not None)
                    for k in ("region_controllers_rate", "faction_heads_rate", "persons_alive_rate")},
                naming=naming_rates(ok, pattern_ids),
            )
        by_amplitude[str(amplitude)] = entry

    patterns = {}
    for pid in pattern_ids:
        diagnostic = zero.diagnostics.get(pid)
        patterns[pid] = {
            "passed": bool(diagnostic) and diagnostic.best_status == "exact"
                      and diagnostic.best_resolution_state == "accepted",
            "best_status": diagnostic.best_status if diagnostic else None,
            "failed_predicates": list(diagnostic.failed_predicates) if diagnostic else [],
            "note": diagnostic.note if diagnostic else "不変条件違反のため命名評価なし",
        }
    passed = bool(patterns) and all(p["passed"] for p in patterns.values())
    reasons = [f"{pid}: {p['best_status']}（"
               + (", ".join(f"{d['predicate_id']}={d['verdict']}" for d in p["failed_predicates"])
                  or p["note"]) + "）"
               for pid, p in patterns.items() if not p["passed"]]
    return {
        "by_amplitude": by_amplitude,
        "amplitude_zero_exact_gate": {
            "passed": passed,
            "reason": "振幅0で全パターンが exact" if passed else "振幅0で exact に未達: " + "; ".join(reasons),
            "patterns": patterns,
        },
    }


def _diff(base, other, section, fields):
    out = []
    for key in sorted(set(base[section]) | set(other[section])):
        for field in fields:
            a = (base[section].get(key) or {}).get(field)
            b = (other[section].get(key) or {}).get(field)
            if a != b:
                out.append({"path": f"{section}.{key}.{field}", "baseline": a, "intervened": b})
    return out


def _relations(state):
    return sorted(json.dumps(dict(r, between=sorted(r["between"])), sort_keys=True)
                  for r in state["relations"])


def _counterfactual(world, spec, config):
    """T02: 直後の実状態差と、数か月後の二次効果を別々に判定する。"""
    if spec["secondary_month"] <= spec["immediate_month"]:
        raise ValueError("secondary_month must be after immediate_month")
    kwargs = dict(world_seed=spec["seed"], amplitude=spec["amplitude"], config=config,
                  enable_naming=False, end=spec["secondary_month"], catch_invariant_errors=True)
    base = run_with_naming(world, **kwargs)
    other = run_with_naming(world, interventions=spec["interventions"], **kwargs)
    if base.aborted_on_invariant_violation or other.aborted_on_invariant_violation:
        return {"immediate_state_diff_ok": False, "immediate_diffs": [], "secondary_effect_ok": False,
                "secondary_effect_categories": [], "secondary_diffs": [], "passed": False}

    a, b = base.month_states[spec["immediate_month"]], other.month_states[spec["immediate_month"]]
    immediate = (_diff(a, b, "regions", ("garrison", "mobilizable_troops", "devastation",
                                         "occupier", "occupation_months"))
                 + _diff(a, b, "factions", ("treasury_supply", "exhaustion"))
                 + _diff(a, b, "campaigns", ("troops_active",)))
    a, b = base.month_states[spec["secondary_month"]], other.month_states[spec["secondary_month"]]
    categories = {
        "control": _diff(a, b, "regions", ("controller", "occupier")),
        "mobilization": (_diff(a, b, "regions", ("mobilizable_troops",))
                         + _diff(a, b, "factions", ("maintainable_troops", "treasury_supply",
                                                    "exhaustion"))),
        "succession": _diff(a, b, "factions", ("head", "status", "exists")),
        "diplomacy": ([{"path": "relations", "baseline": _relations(a), "intervened": _relations(b)}]
                      if _relations(a) != _relations(b) else []),
    }
    secondary = [d for items in categories.values() for d in items]
    return {
        "immediate_state_diff_ok": bool(immediate),
        "immediate_diffs": immediate,
        "secondary_effect_ok": bool(secondary),
        "secondary_effect_categories": [k for k, v in categories.items() if v],
        "secondary_diffs": secondary,
        "passed": bool(immediate) and bool(secondary),
    }


def _same_run(a, b):
    return (a.state_hashes, a.chronicle, a.rng_counters) == (b.state_hashes, b.chronicle, b.rng_counters)


def _event_rates(results):
    battles = [i for r in results for i in r.chronicle if i["kind"] == "battle"]
    return {
        "invasion_rate": _mean(any(i["kind"] == "invasion_launched" for i in r.chronicle)
                               for r in results),
        "attacker_win_rate": (_mean(i["outcome"].get("battle_outcome") == "attacker_victory"
                                    for i in battles) or 0.0),
        "battle_death_rate": _mean(any(i["kind"] == "person_died" for i in r.chronicle)
                                   for r in results),
    }


def _controls(world, seeds, amplitudes, runs, config):
    """T12: 振幅0は厳密一致、振幅>0 は乱数キーが ID と月を含むため分布差のみ。"""
    anonymous, maps, _ = anonymized_world(world)
    shifted, _ = time_shifted_world(world)
    kwargs = dict(world_seed=seeds[0], amplitude=0, config=config, enable_naming=False,
                  catch_invariant_errors=True)
    base = run_with_naming(world, **kwargs)
    anon = run_with_naming(anonymous, **kwargs)
    moved = run_with_naming(shifted, **kwargs)
    expected = strip_display(base.state)
    expected.pop("meta", None)

    def restored(state, restore):
        out = restore(strip_display(state))
        out.pop("meta", None)
        return out

    anon_ok = (not (base.aborted_on_invariant_violation or anon.aborted_on_invariant_violation)
               and restore_ids(anon.chronicle, maps) == base.chronicle
               and restored(anon.state, lambda s: restore_ids(s, maps)) == expected)
    shift_ok = (not (base.aborted_on_invariant_violation or moved.aborted_on_invariant_violation)
                and restore_months(moved.chronicle) == base.chronicle
                and restored(moved.state, restore_months) == expected)

    differences = {}
    for amplitude in (a for a in amplitudes if a > 0):
        original = [r for r in runs[amplitude] if not r.aborted_on_invariant_violation]
        for name, variant in (("anonymous", anonymous), ("time_shift", shifted)):
            others = [run_with_naming(variant, world_seed=s, amplitude=amplitude, config=config,
                                      enable_naming=False, catch_invariant_errors=True)
                      for s in seeds]
            others = [r for r in others if not r.aborted_on_invariant_violation]
            if not (original and others):
                continue  # 比較できる run がない項目は出さない
            left, right = _event_rates(original), _event_rates(others)
            for key in left:
                label = f"{name}.{key}"
                differences[label] = max(differences.get(label, 0.0), abs(left[key] - right[key]))
    return {
        "anonymous_control_amp0_identical": anon_ok,
        "time_shift_amp0_identical": shift_ok,
        "anonymous_control_amp_gt0_note": {
            "note": "乱数キーが ID と月を含むため、振幅>0 の個別シード一致は対象外（参考: 発生率の最大絶対差）",
            "max_abs_rate_differences": differences,
        },
    }


def _shuffled(value):
    """意味を持たない順序（dict のキー、relations、neighbors、系譜の列）を逆にする。"""
    if isinstance(value, dict):
        out = {}
        for key in reversed(list(value)):
            item = _shuffled(value[key])
            if key in ("relations", "neighbors", "memberships", "unions"):
                item = list(reversed(item))
            out[key] = item
        return out
    if isinstance(value, list):
        return [_shuffled(v) for v in value]
    return value


def _determinism(world, registry, seeds, amplitudes, runs, config):
    determinism = reproducible = non_interference = True
    renamed = replace(registry, patterns=tuple(
        replace(p, display_name="別名", partial_display_template="別名相当")
        for p in registry.patterns))
    empty = PatternRegistry((), registry.dictionaries, "empty")
    for amplitude in amplitudes:
        seed, base = seeds[0], runs[amplitude][0]
        kwargs = dict(world_seed=seed, amplitude=amplitude, config=config, catch_invariant_errors=True)
        for variant in (world, _shuffled(world)):
            determinism &= _same_run(base, run_with_naming(variant, registry=registry, **kwargs))
        for options in ({"enable_naming": False}, {"registry": empty}, {"registry": renamed}):
            non_interference &= _same_run(base, run_with_naming(world, **options, **kwargs))
    # 振幅0はシードにも依らない
    zero = [run_with_naming(world, world_seed=s, amplitude=0, config=config, enable_naming=False,
                            catch_invariant_errors=True) for s in (seeds[0], seeds[0], seeds[-1] + 1)]
    for other in zero[1:]:
        reproducible &= (_same_run(zero[0], other)
                         and canonical_state_hash(zero[0].state) == canonical_state_hash(other.state))
    return {"determinism_ok": determinism, "amplitude_zero_reproducible": reproducible,
            "t01_non_interference_ok": non_interference}


def evaluate_four_axes(world, reference, registry=None, classification_cases=(), seeds=range(20),
                       amplitudes=(0, 10, 20, 40, 80), config=None):
    facts.validate_reference(reference)
    registry = load_registry() if registry is None else registry
    seeds, amplitudes = list(seeds), list(amplitudes)
    if not seeds or not amplitudes:
        raise ValueError("seeds and amplitudes must not be empty")
    pattern_ids = [p.pattern_id for p in registry.patterns]
    runs = {a: [run_with_naming(world, world_seed=s, amplitude=a, config=config, registry=registry,
                                catch_invariant_errors=True) for s in seeds]
            for a in amplitudes}
    zero = (runs[0][0] if 0 in runs else
            run_with_naming(world, world_seed=seeds[0], amplitude=0, config=config,
                            registry=registry, catch_invariant_errors=True))
    violations = [v for results in runs.values() for r in results for v in r.invariant_violations]
    world_axis = {"invariant_violation_count": len(violations), "invariant_violations": violations,
                  "counterfactual": _counterfactual(world, reference["counterfactual_check"], config)}
    world_axis.update(_controls(world, seeds, amplitudes, runs, config))
    return {
        "seeds": seeds,
        "amplitudes": amplitudes,
        "generation": _generation(runs, reference, pattern_ids, zero),
        "classification": _classification(classification_cases, registry),
        "world": world_axis,
        "determinism": _determinism(world, registry, seeds, amplitudes, runs, config),
        "unverified_scope": list(UNVERIFIED_SCOPE) + unverified_reference(reference),
    }


def unverified_reference(reference):
    items = [f"参照データ未検証（採点除外）: {i['id']}（{i['source_note']}）"
             for i in reference["historical_series"] if not i["verified"]]
    return items + list(reference["meta"].get("unverified_items", ()))
