"""決定論的パラメーターフィッティング（DESIGN.md §10・§11-5・§11-12）。AI も外部ライブラリも使わない。"""
import itertools
import math

from ..incident import IncidentConfig, canonical_state_hash
from ..naming import load_registry
from . import reference_facts as facts
from .gates import unverified_reference
from .runner import UNVERIFIED_SCOPE, naming_rates, run_with_naming

DEFAULT_SEARCH_SPACE = {
    "INVASION_THRESHOLD": [100, 120, 140],
    "BASE_LOSS_PERMILLE": [200, 250, 300],
    "DECISIVE_LOSS_PERCENT": [30, 40],
    "CASUALTY_AMP_MULTIPLIER": [2, 5, 10],
    "BATTLE_DECISIVE_RATIO_PERCENT": [105, 110, 120],
}
# 誰にでも同じ形で効く汎用パラメータだけを許す（§11-12）
ALLOWED_PARAMETERS = tuple(DEFAULT_SEARCH_SPACE) + (
    "LEADER_WEIGHT_AMBITION", "LEADER_WEIGHT_LEADERSHIP", "LEADER_WEIGHT_INTELLECT")
DEFAULT_WEIGHTS = {"series": 0.4, "state": 0.4, "diversity": 0.2, "naming": 0.0}
MIN_PATTERNS_FOR_NAMING_OBJECTIVE = 3
METRICS = ("score", "series_alignment_score", "final_state_alignment_score",
           "branch_diversity_score", "naming_rate_score")
_EPSILON = 1e-12


def _validate_space(space):
    for name, values in space.items():
        if name not in ALLOWED_PARAMETERS:
            raise ValueError(f"not a general parameter: {name}")
        if not values or any(type(v) is not int or v < 0 for v in values):
            raise ValueError(f"{name}: candidates must be non-negative integers")


def _signature(result):
    battles = tuple((i["month_index"], i["region_id"], i["roles"]["attacker"], i["roles"]["defender"],
                     i["outcome"].get("battle_outcome"))
                    for i in result.chronicle if i["kind"] == "battle")
    successions = tuple((i["month_index"], i["roles"]["faction"], i["roles"].get("successor"))
                        for i in result.chronicle if i["kind"] in ("succession", "faction_extinct"))
    return battles, successions


def _diversity(results):
    n = len(results)
    unique = len({canonical_state_hash(r.state) for r in results}) / n
    entropy = 0.0
    if n > 1:
        counts = {}
        for result in results:
            key = _signature(result)
            counts[key] = counts.get(key, 0) + 1
        entropy = -sum(c / n * math.log(c / n) for c in counts.values()) / math.log(n)
    return 0.5 * unique + 0.5 * max(0.0, entropy)


class _Evaluator:
    def __init__(self, world, reference, registry, amplitudes, weights):
        self.world, self.reference, self.registry = world, reference, registry
        self.amplitudes, self.weights = amplitudes, weights
        self.pattern_ids = [p.pattern_id for p in registry.patterns]
        self.cache = {}

    def __call__(self, params, seeds):
        config = IncidentConfig(**params)
        key = (tuple(getattr(config, n) for n in ALLOWED_PARAMETERS), tuple(seeds))
        if key not in self.cache:
            self.cache[key] = self._evaluate(config, seeds)
        return self.cache[key]

    def _evaluate(self, config, seeds):
        by_amplitude, violations = {}, []
        for amplitude in self.amplitudes:
            results = []
            for seed in seeds:
                result = run_with_naming(self.world, world_seed=seed, amplitude=amplitude,
                                         config=config, registry=self.registry,
                                         catch_invariant_errors=True)
                violations += result.invariant_violations
                if not result.aborted_on_invariant_violation:
                    results.append(result)
            by_amplitude[amplitude] = results

        if violations:
            return {"disqualified": True, "disqualification_reason": "invariant_violation",
                    "invariant_violation_count": len(violations),
                    **{m: None for m in METRICS}}

        runs = [r for results in by_amplitude.values() for r in results]
        finals = [facts.final_state_alignment(r.state, self.reference) for r in runs]
        diversity = [_diversity(rs) for a, rs in by_amplitude.items() if a > 0]
        naming = naming_rates(runs, self.pattern_ids)
        values = {
            "series": sum(facts.series_alignment(r, self.reference) for r in runs) / len(runs),
            "state": sum(f["score"] for f in finals) / len(finals),
            "diversity": sum(diversity) / len(diversity) if diversity else 0.0,
            "naming": naming["naming_rate_score"],
        }
        contributions = {k: self.weights[k] * v for k, v in values.items()}
        breakdown = {}
        for name in ("region_controllers_rate", "faction_heads_rate", "persons_alive_rate"):
            items = [f[name] for f in finals if f[name] is not None]
            breakdown[name] = sum(items) / len(items) if items else None
        curve = {}
        for amplitude, results in by_amplitude.items():
            curve[str(amplitude)] = {
                **naming_rates(results, self.pattern_ids),
                "series_alignment_score":
                    sum(facts.series_alignment(r, self.reference) for r in results) / len(results),
                "final_state_alignment_score": sum(
                    facts.final_state_alignment(r.state, self.reference)["score"]
                    for r in results) / len(results),
                "branch_diversity_score": _diversity(results) if amplitude > 0 else None,
            }
        return {
            "disqualified": False,
            "disqualification_reason": None,
            "invariant_violation_count": 0,
            "score": sum(contributions.values()),
            "series_alignment_score": values["series"],
            "final_state_alignment_score": values["state"],
            "final_state_breakdown": breakdown,
            "branch_diversity_score": values["diversity"],
            "naming_rate_score": values["naming"],
            "naming": naming,
            "contributions": contributions,
            "by_amplitude": curve,
        }


def _better(candidate, current):
    if candidate["disqualified"]:
        return False
    return current["disqualified"] or candidate["score"] > current["score"] + _EPSILON


def _delta(a, b):
    return None if a is None or b is None else a - b


def _search(evaluate, space, baseline, train, mode, max_rounds):
    history = []

    def score(params):
        result = evaluate(params, train)
        history.append({"params": dict(params), "score": result["score"],
                        "disqualified": result["disqualified"],
                        "disqualification_reason": result["disqualification_reason"]})
        return result

    if mode == "grid":
        best = best_result = None
        for combo in itertools.product(*space.values()):
            params = dict(zip(space, combo))
            result = score(params)
            if best is None or _better(result, best_result):
                best, best_result = params, result
        return best, best_result, history, 1

    best = {n: baseline[n] if baseline[n] in values else values[0] for n, values in space.items()}
    best_result = score(best)
    rounds = 0
    for rounds in range(1, max_rounds + 1):
        updated = False
        for name, values in space.items():
            for value in values:
                if value == best[name]:
                    continue
                params = {**best, name: value}
                result = score(params)
                if _better(result, best_result):
                    best, best_result, updated = params, result, True
        if not updated:
            break
    return best, best_result, history, rounds


def _interpret(sensitivity, best, baseline, best_result, base_result):
    largest, inert, unknown = None, [], []
    for name, rows in sensitivity.items():
        known = [(abs(d), d, row["value"], metric) for row in rows
                 for metric, d in row["delta"].items() if d is not None]
        if any(row["disqualified"] for row in rows):
            unknown.append(name)
        elif all(item[0] <= _EPSILON for item in known):
            inert.append(name)
        for size, d, value, metric in known:
            if size > _EPSILON and (largest is None or size > largest[0]):
                largest = (size, name, value, metric, d)
    lines = []
    if largest:
        _, name, value, metric, d = largest
        lines.append(f"影響が最も大きかったのは {name}: {best[name]} を {value} にすると"
                     f" {metric} が {d:+.4f} 動いた。")
        for name, rows in sensitivity.items():
            moved = {}
            for row in rows:
                for metric, d in row["delta"].items():
                    if d is not None and abs(d) > abs(moved.get(metric, (0, None))[0]) + _EPSILON:
                        moved[metric] = (d, row["value"])
            if moved:
                lines.append(f"{name} が動かした指標: " + ", ".join(
                    f"{m} {d:+.4f}（値 {v}）" for m, (d, v) in moved.items()) + "。")
    else:
        lines.append("1変数の変更で動いた指標はなかった。")
    lines.append("どの指標にも効かなかったパラメータ（全候補で Δ=0）: "
                 + (", ".join(inert) if inert else "なし") + "。")
    if unknown:
        lines.append("失格（不変条件違反）の候補を含むパラメータ: " + ", ".join(unknown) + "。")
    if best_result["disqualified"]:
        lines.append("適格な候補がなく、推奨できるパラメータはない。")
    elif not base_result["disqualified"] and best_result["score"] <= base_result["score"] + _EPSILON:
        tie = "" if all(best[n] == baseline[n] for n in best) else "（選ばれた候補は同点）"
        lines.append(f"探索した全候補の中でベースラインが最高（または同点）であった{tie}。")
    else:
        changed = ", ".join(f"{n}: {baseline[n]}→{v}" for n, v in best.items() if v != baseline[n])
        lines.append(f"ベースラインから {changed} に変えた候補が train で最高だった。")
    return lines


def fit_parameters(world, reference, registry=None, *, search_space=None, train_seeds=range(12),
                   eval_seeds=range(100, 112), amplitudes=(0, 10, 20, 40, 80), mode="coordinate",
                   weights=None, max_rounds=5):
    facts.validate_reference(reference)
    registry = load_registry() if registry is None else registry
    space = {n: list(v) for n, v in (search_space or DEFAULT_SEARCH_SPACE).items()}
    _validate_space(space)
    train, held_out, amplitudes = list(train_seeds), list(eval_seeds), list(amplitudes)
    if not train or not held_out or not amplitudes:
        raise ValueError("train_seeds, eval_seeds and amplitudes must not be empty")
    if set(train) & set(held_out):
        raise ValueError("train_seeds and eval_seeds must not overlap")
    if mode not in ("coordinate", "grid"):
        raise ValueError(f"unknown mode: {mode}")
    unknown = set(weights or {}) - set(DEFAULT_WEIGHTS)
    if unknown:
        raise ValueError(f"unknown weights: {sorted(unknown)}")
    weights = {**DEFAULT_WEIGHTS, **(weights or {})}
    if any(not math.isfinite(w) or w < 0 for w in weights.values()):
        raise ValueError("weights must be finite and non-negative")

    warnings = []
    if weights["naming"] > 0 and len(registry.patterns) < MIN_PATTERNS_FOR_NAMING_OBJECTIVE:
        warnings.append(
            f"w_naming={weights['naming']} だが登録パターンは {len(registry.patterns)} 件。命名率の最適化は"
            "単一の出来事への直接報酬に近く、§11-12（保守側）と緊張する。採否は ゆうや の判断事項。")

    evaluate = _Evaluator(world, reference, registry, amplitudes, weights)
    default = IncidentConfig()
    baseline = {n: getattr(default, n) for n in space}
    best, best_train, history, rounds = _search(evaluate, space, baseline, train, mode, max_rounds)
    base_train = evaluate(baseline, train)

    sensitivity = {}
    for name, values in space.items():
        rows = []
        for value in values:
            result = evaluate({**best, name: value}, train)
            rows.append({"value": value, "disqualified": result["disqualified"],
                         "delta": {m: _delta(result[m], best_train[m]) for m in METRICS}})
        sensitivity[name] = rows

    best_eval = evaluate(best, held_out)
    return {
        "mode": mode,
        "rounds": rounds,
        "weights": weights,
        "search_space": space,
        "amplitudes": amplitudes,
        "train_seeds": train,
        "eval_seeds": held_out,
        "baseline": {"params": baseline, "train": base_train, "eval": evaluate(baseline, held_out)},
        "best": {"params": best, "train": best_train, "eval": best_eval},
        "overfit_gap": _delta(best_train["score"], best_eval["score"]),
        "history": history,
        "sensitivity": sensitivity,
        "interpretation": _interpret(sensitivity, best, baseline, best_train, base_train),
        "warnings": warnings,
        "unverified_scope": (list(UNVERIFIED_SCOPE) + unverified_reference(reference) + [
            "train/eval は同一初期世界内のシード分割のみで、単一 fixture 世界への過適合は検出できない",
        ] + warnings),
    }
