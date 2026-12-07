"""未命名の年代記・状態と参照データの比較（§11-3 の軸 1）。命名器には依存しない。"""
import json

# 目的関数に使ってよいのは状態の照合だけ（§11-12: 個別の出来事を直接の報酬にしない）
STATE_CHECKS = ("region_controller", "faction_head")
EVENT_CHECKS = ("battle_in_region", "person_alive")


def validate_reference(reference):
    for item in reference["historical_series"]:
        kind = item["check_type"]
        if kind not in STATE_CHECKS + EVENT_CHECKS:
            raise ValueError(f"{item['id']}: unknown check_type {kind}")
        if item["scored_in_fitting"] and kind not in STATE_CHECKS:
            raise ValueError(f"{item['id']}: {kind} must not be scored in fitting")
        if "weight" in item:
            raise ValueError(f"{item['id']}: per-item weight is not allowed")
    return reference


def load_reference(path):
    with open(path, encoding="utf-8") as f:
        return validate_reference(json.load(f))


def _battles(chronicle, params):
    start, end = params["window"]
    return [i for i in chronicle
            if i["kind"] == "battle" and start <= i["month_index"] <= end
            and i["region_id"] == params["region"]
            and all(i["roles"].get(k) == params[k] for k in ("attacker", "defender") if k in params)]


def check_reference_facts(chronicle, reference):
    """{事実ID: 成否}。後の事実は ref で指した事実を満たすインシデントから因果で辿る。"""
    found, result = {}, {}
    for fact in reference["reference_facts"]:
        kind, params = fact["check_type"], fact["params"]
        base = found.get(fact.get("ref"), [])
        if kind == "battle":
            hits = _battles(chronicle, params)
        elif kind == "battle_outcome":
            hits = [i for i in base if i["outcome"].get("battle_outcome") == params["equals"]]
        elif kind == "death_from_battle":
            ids = {i["incident_id"] for i in base}
            hits = [i for i in chronicle
                    if i["kind"] == "person_died" and i["roles"]["person"] == params["person"]
                    and i["outcome"].get("reason") in params["reasons"] and ids & set(i["causal_links"])]
        elif kind == "succession_after_death":
            ids = {i["incident_id"] for i in base}
            hits = [i for i in chronicle
                    if i["kind"] == "succession" and i["roles"]["faction"] == params["faction"]
                    and i["roles"]["successor"] == params["successor"] and ids & set(i["causal_links"])]
        else:
            raise ValueError(f"unknown reference fact check_type: {kind}")
        found[fact["id"]] = hits
        result[fact["id"]] = bool(hits)
    return result


def _holds(state, kind, params):
    if kind == "region_controller":
        return state["regions"][params["region"]]["controller"] == params["controller"]
    if kind == "faction_head":
        return state["factions"][params["faction"]]["head"] == params["head"]
    person = state["persons"].get(params["person"])
    return person is not None and person["alive"] == params["alive"]


def checkpoint_scores(result, reference):
    """検証済みチェックポイントの達成度。

    状態の照合は窓内で成立した月の割合、battle_in_region は窓内に発生すれば 1。
    実行期間が窓に重ならない項目は含めない。
    """
    scores = {}
    for item in reference["historical_series"]:
        if not item["verified"]:
            continue
        start, end = item["window"]
        months = [m for m in sorted(result.month_states) if start <= m <= end]
        if not months:
            continue
        kind, params = item["check_type"], item["params"]
        if kind == "battle_in_region":
            hit = _battles(result.chronicle, dict(params, window=item["window"]))
            scores[item["id"]] = 1.0 if hit else 0.0
        else:
            held = sum(_holds(result.month_states[m], kind, params) for m in months)
            scores[item["id"]] = held / len(months)
    return scores


def series_alignment(result, reference):
    """状態チェックだけの均等平均。"""
    scores = checkpoint_scores(result, reference)
    used = [scores[i["id"]] for i in reference["historical_series"]
            if i["scored_in_fitting"] and i["check_type"] in STATE_CHECKS and i["id"] in scores]
    return sum(used) / len(used) if used else 0.0


def final_state_alignment(state, reference):
    """期末状態の一致率（全項目の均等平均）と 3 内訳。"""
    final = reference["final_state"]
    groups = {
        "region_controllers": [state["regions"][r]["controller"] == v
                               for r, v in final.get("region_controllers", {}).items()],
        "faction_heads": [state["factions"][f]["head"] == v
                          for f, v in final.get("faction_heads", {}).items()],
        "persons_alive": [p in state["persons"] and state["persons"][p]["alive"] == v
                          for p, v in final.get("persons_alive", {}).items()],
    }
    every = [x for items in groups.values() for x in items]
    out = {"score": sum(every) / len(every) if every else 0.0}
    for name, items in groups.items():
        out[f"{name}_rate"] = sum(items) / len(items) if items else None
    return out
