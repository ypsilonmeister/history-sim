"""手作成の正解付きインシデント（W-125 §4 の反例表と境界・競合ケース）。

月番号は year * 12 + month。18725 = 1560年5月。数値・事象は照合器の検証用で、史実の主張ではない。
正解 expected は {(pattern_id, 主インシデント ID): (status, resolution_state)} で、
ここに無い照合結果が出ても、ここにある照合結果が欠けても失敗とする。
"""
import copy
import json

from engine.naming import build_registry
from engine.naming.loader import DEFAULT_PATTERN_PATH

OKE = "pat-1560-okehazama"
TWIN = "pat-test-twin"
MAY = 18725

EXACT_OK = ("exact", "accepted")
PARTIAL_OK = ("partial", "accepted")
SUPERSEDED = ("partial", "superseded")
EXACT_TIE = ("exact", "contested")
PARTIAL_TIE = ("partial", "contested")
NO = ("non_match", "not_applicable")
UNKNOWN = ("indeterminate", "deferred")


def battle(iid="b1", month=MAY, region="owari", causal=(), campaign="cmp-1", outcome="defender_victory",
           attacker="imagawa", defender="oda", attacker_commander="imagawa-yoshimoto",
           defender_commander="oda-nobunaga", **extra):
    record = {
        "incident_id": iid, "kind": "battle", "month_index": month, "campaign_id": campaign,
        "region_id": region,
        "roles": {"attacker": attacker, "defender": defender,
                  "attacker_commander": attacker_commander, "defender_commander": defender_commander},
        "causal_links": list(causal), "pre_state_ref": {}, "outcome": {"battle_outcome": outcome},
    }
    record.update(extra)
    return record


def death(iid="d1", cause="b1", month=MAY, person="imagawa-yoshimoto", reason="battle", **extra):
    record = {
        "incident_id": iid, "kind": "person_died", "month_index": month, "campaign_id": None,
        "region_id": None, "roles": {"person": person, "faction": "imagawa"},
        "causal_links": [cause] if isinstance(cause, str) else cause,
        "pre_state_ref": {}, "outcome": {"reason": reason},
    }
    record.update(extra)
    return record


def pre_state(**names):
    ids = {"yoshimoto": "imagawa-yoshimoto", "nobunaga": "oda-nobunaga",
           "imagawa": "imagawa", "oda": "oda", **names}
    return {"persons": {ids["yoshimoto"]: {"alive": True}, ids["nobunaga"]: {"alive": True}},
            "relations": [{"between": [ids["imagawa"], ids["oda"]], "kind": "war"}]}


def world(*battle_ids, through=MAY + 2):
    return {
        "regions": {
            "owari": {"neighbors": ["mikawa", "mino"]},
            "mikawa": {"neighbors": ["owari", "suruga"]},
            "suruga": {"neighbors": ["mikawa"]},
            "mino": {"neighbors": ["owari", "mino_north"]},
            "mino_north": {"neighbors": ["mino"]},
        },
        "pre_state_snapshots": {"by_incident": {b: pre_state() for b in (battle_ids or ("b1",))}},
        "observation": {"observed_through_month": through, "death_records_complete": True},
    }


def registry_data():
    with open(DEFAULT_PATTERN_PATH, encoding="utf-8") as f:
        return json.load(f)


def with_twin(unique=True, drop=(), only_twin=False):
    """桶狭間の写しを別 ID で加えたレジストリ（競合の検証用）。"""
    data = registry_data()
    twin = copy.deepcopy(data["patterns"][0])
    twin.update(pattern_id=TWIN, unique_per_world=unique, display_name="検証用の写し")
    twin["predicates"] = [p for p in twin["predicates"] if p["id"] not in drop]
    data["patterns"] = [twin] if only_twin else data["patterns"] + [twin]
    return build_registry(data)


def with_twin_params(**params):
    """写し側の述語 params だけを差し替えたレジストリ（交差一致の検証用）。"""
    data = registry_data()
    twin = copy.deepcopy(data["patterns"][0])
    twin.update(pattern_id=TWIN, display_name="検証用の写し")
    for predicate in twin["predicates"]:
        predicate["params"] = {**predicate["params"], **params.get(predicate["id"], {})}
    data["patterns"].append(twin)
    return build_registry(data)


def case(case_id, incidents, expected, world_ref=None, registry=None):
    return {"id": case_id, "incidents": incidents, "world": world() if world_ref is None else world_ref,
            "registry": registry, "expected": expected}


def _key(primary="b1", pattern=OKE):
    return (pattern, primary)


def _cases():
    one = lambda result: {_key(): result}
    yield case("F01", [battle(), death()], one(EXACT_OK))
    yield case("F02", [battle(attacker="saito", attacker_commander="saito-yoshitatsu")], one(NO))
    yield case("F03", [battle(), death(person="matsui-munenobu")], one(PARTIAL_OK))
    yield case("F04", [battle()], one(PARTIAL_OK))
    yield case("F04b", [battle(outcome="attacker_victory")], one(PARTIAL_OK))
    yield case("F05", [battle(), death(cause=[], reason="assassination")], one(PARTIAL_OK))

    for suffix, month in (("-start", 18724), ("-end", 18726)):
        yield case("F06" + suffix, [battle(month=month), death(month=month)], one(EXACT_OK))
    date = {"original": "永禄3年", "precision": "month", "julian": None, "day_number": None, "year": 1560}
    for suffix, month in (("-before", 18723), ("-after", 18727)):
        yield case("F07" + suffix, [battle(month=month, date=date), death(month=month)], one(NO),
                   world(through=month + 2))

    yield case("F08", [battle(region="mikawa"), death()], one(EXACT_OK))
    yield case("F09", [battle(region="mino_north"), death()], one(PARTIAL_OK))
    yield case("F09b-unknown-region", [battle(region="terra-incognita"), death()], one(UNKNOWN))
    no_neighbors = world()
    no_neighbors["regions"] = {"mikawa": {}, "owari": {}}
    yield case("F09b-no-neighbors", [battle(region="mikawa"), death()], one(UNKNOWN), no_neighbors)

    aliased = world()
    aliased["pre_state_snapshots"]["by_incident"]["b1"] = pre_state(
        yoshimoto="yoshimoto", nobunaga="nobunaga", imagawa="imagawa-ke", oda="oda-ke")
    yield case("F10", [
        battle(region="mino_north", route_regions=["dengaku-hazama"], attacker="imagawa-ke",
               defender="oda-ke", attacker_commander="yoshimoto", defender_commander="nobunaga"),
        death(person="yoshimoto"),
    ], one(EXACT_OK), aliased)

    unknown_death = world()
    unknown_death["observation"]["person_death_status"] = {"yoshimoto": "unknown"}
    yield case("F11", [battle()], one(UNKNOWN), unknown_death)
    yield case("F11b", [battle()], one(UNKNOWN), world(through=MAY + 1))
    yield case("F11c-none", [battle(), death(cause=None)], one(UNKNOWN))
    no_key = death()
    del no_key["causal_links"]
    yield case("F11c-no-key", [battle(), no_key], one(UNKNOWN))
    yield case("F11c-dangling", [battle(), death(cause="inc-not-in-log")], one(UNKNOWN))
    yield case("F11d", [battle(), death(person=None)], one(UNKNOWN))

    yield case("F12-none", [battle(month=None), death()], one(UNKNOWN))
    yield case("F12-unknown", [battle(date={"precision": "unknown"}), death()], one(UNKNOWN))
    yield case("F12b-none", [battle(), death(month=None)], one(UNKNOWN))
    yield case("F12b-unknown", [battle(), death(date={"precision": "unknown"})], one(UNKNOWN))
    yield case("F12c", [battle(month=18721, date={"precision": "year", "year": 1560}), death()],
               one(UNKNOWN))

    current_only = world()
    del current_only["pre_state_snapshots"]
    current_only.update(persons={"imagawa-yoshimoto": {"alive": False}, "oda-nobunaga": {"alive": True}},
                        relations=[{"between": ["imagawa", "oda"], "kind": "war"}])
    yield case("F13", [battle(), death()], one(UNKNOWN), current_only)

    pursuit = {"incident_id": "r1", "kind": "retreat", "month_index": MAY, "campaign_id": "cmp-1",
               "region_id": "owari", "roles": {}, "causal_links": ["b1"], "outcome": {}}
    yield case("F14", [battle(), pursuit, death(cause="r1", month=MAY + 1)], one(EXACT_OK))

    other = battle("b2", attacker="imagawa", defender="saito", defender_commander="saito-yoshitatsu")
    yield case("F14b", [battle(), other, death(cause="b2")], {_key(): PARTIAL_OK, _key("b2"): NO},
               world("b1", "b2"))

    yield case("F14c", [battle(), pursuit, battle("b2", causal=["r1"]), death(cause="b2")],
               {_key(): SUPERSEDED, _key("b2"): EXACT_OK}, world("b1", "b2"))

    yield case("F15a-same-pattern", [battle(), death(), battle("b2")],
               {_key(): EXACT_OK, _key("b2"): SUPERSEDED}, world("b1", "b2"))
    # 写し側だけ勝敗の条件を変え、同じ候補を partial にする
    data = registry_data()
    twin = copy.deepcopy(data["patterns"][0])
    twin["pattern_id"] = TWIN
    next(p for p in twin["predicates"] if p["id"] == "p_battle_outcome")["params"]["equals"] = "stalemate"
    data["patterns"].append(twin)
    yield case("F15a-same-candidate", [battle(), death()],
               {_key(): EXACT_OK, _key(pattern=TWIN): SUPERSEDED}, registry=build_registry(data))

    yield case("F15b", [battle(), death()],
               {_key(): EXACT_TIE, _key(pattern=TWIN): EXACT_TIE}, registry=with_twin())

    yield case("F15c-exact", [battle(), death(), battle("b2"), death("d2", "b2")],
               {_key(): EXACT_TIE, _key("b2"): EXACT_TIE}, world("b1", "b2"))
    yield case("F15c-partial-gap", [battle(), battle("b2", region="mino_north")],
               {_key(): PARTIAL_OK, _key("b2"): SUPERSEDED}, world("b1", "b2"))
    yield case("F15c-partial-tie", [battle(), battle("b2")],
               {_key(): PARTIAL_TIE, _key("b2"): PARTIAL_TIE}, world("b1", "b2"))

    yield case("F15d-three", [battle(), battle("b2"), battle("b3", region="mino_north")],
               {_key(): PARTIAL_TIE, _key("b2"): PARTIAL_TIE, _key("b3"): SUPERSEDED},
               world("b1", "b2", "b3"))
    shared = death(cause=["b1", "b2"])
    yield case("F15d-overlap", [battle(), battle("b2"), shared],
               {_key(pattern=TWIN): EXACT_TIE, _key("b2", TWIN): EXACT_TIE},
               world("b1", "b2"), with_twin(unique=False, only_twin=True))
    yield case("F15d-disjoint", [battle(), death(), battle("b2"), death("d2", "b2")],
               {_key(pattern=TWIN): EXACT_OK, _key("b2", TWIN): EXACT_OK},
               world("b1", "b2"), with_twin(unique=False, only_twin=True))

    # 2パターン×2候補: 弱い交差一致が、直接は競合しない照合どうしを橋渡しする
    yield case("F15e-bridged-exact",
               [battle(), death(), battle("b2", outcome="stalemate"), death("d2", "b2")],
               {_key(): EXACT_OK, _key("b2"): SUPERSEDED,
                _key(pattern=TWIN): SUPERSEDED, _key("b2", TWIN): EXACT_OK},
               world("b1", "b2"),
               with_twin_params(p_battle_outcome={"equals": "stalemate"}))
    yield case("F15e-bridged-partial",
               [battle(), death(), battle("b2", month=18710, region="mino_north", outcome="stalemate")],
               {_key(): EXACT_OK, _key("b2"): NO,
                _key(pattern=TWIN): SUPERSEDED, _key("b2", TWIN): PARTIAL_OK},
               world("b1", "b2"),
               with_twin_params(
                   p_battle_outcome={"equals": "stalemate"},
                   p_time_window={"start_month_index": 18700, "end_month_index": 18726},
                   p_location={"exact_regions": ["mino_north"], "allow_neighbor_hops": 0}))

    yield case("F16", [battle(attacker="saito", generated_name="桶狭間の戦い")], one(NO))


CASES = tuple(_cases())
BY_ID = {c["id"]: c for c in CASES}
