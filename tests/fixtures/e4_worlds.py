"""E4 検証用の名なし小世界（数値は仮値・史実値ではない）。

地域は人口を守備兵に合わせてあり、放っておくと徴募も侵攻も起きない。
"""
from engine.incident import IncidentConfig, IncidentEngine, validate_invariants
from tests.fixtures import e1_worlds as W

START = W.START


def quiet_region(controller, neighbors, garrison=300, **extra):
    base = dict(population=garrison * 10, garrison=garrison, mobilizable_troops=0)
    base.update(extra)
    return W.region(controller, neighbors, **base)


def two_world():
    """A(reg_a2 - reg_a1) と B(reg_b1 - reg_b2)。reg_a1 と reg_b1 が接する。関係なし。"""
    return W._world(
        {
            "fac_a": W.faction("per_a1", ["per_a2"]),
            "fac_b": W.faction("per_b1", ["per_b3"]),
        },
        {
            "per_a1": W.person("fac_a", "head"),
            "per_a2": W.person("fac_a"),
            "per_b1": W.person("fac_b", "head"),
            "per_b2": W.person("fac_b"),
            "per_b3": W.person("fac_b"),
        },
        {
            "reg_a1": quiet_region("fac_a", ["reg_a2", "reg_b1"]),
            "reg_a2": quiet_region("fac_a", ["reg_a1"]),
            "reg_b1": quiet_region("fac_b", ["reg_a1", "reg_b2"]),
            "reg_b2": quiet_region("fac_b", ["reg_b1"], kokudaka=4000),
        },
        [],
    )


def threat_world():
    """two_world に、A・B 双方と交戦中の強い C を加える。"""
    world = two_world()
    world["factions"]["fac_c"] = W.faction("per_c1")
    world["persons"]["per_c1"] = W.person("fac_c", "head")
    world["regions"]["reg_c1"] = quiet_region("fac_c", ["reg_a1", "reg_b1"], garrison=3000)
    for rid in ("reg_a1", "reg_b1"):
        world["regions"][rid]["neighbors"].append("reg_c1")
    world["relations"] = [
        {"between": ["fac_a", "fac_c"], "kind": "war"},
        {"between": ["fac_b", "fac_c"], "kind": "war"},
    ]
    return world


def infiltration_world():
    """A の工作員 per_a2 が、守りの薄い reg_b1 へ浸透できる。"""
    world = two_world()
    world["persons"]["per_a1"]["stats"].update(intellect=80, politics=80)
    world["persons"]["per_a2"]["stats"].update(intellect=80)
    world["regions"]["reg_b1"].update(population=1000, garrison=100)
    return world


def add_infiltration(world, actor="fac_a", agent="per_a2", region="reg_b1", progress=0, iid=None):
    iid = iid or f"inf-{START - 1}-{actor}-{region}"
    world.setdefault("infiltrations", {})[iid] = {
        "actor": actor, "target_region": region, "target_faction": world["regions"][region]["controller"],
        "agent": agent, "progress": progress, "phase": "active", "start_month": START - 1,
        "months_active": 0, "last_incident_id": None,
    }
    return iid


def engine_for(world, month=START, **kwargs):
    """個別の解決関数を直接呼ぶためのエンジン。"""
    engine = IncidentEngine(world, **kwargs)
    engine.ctx.month_index = month
    return engine


def config(**overrides):
    return IncidentConfig(**overrides)


def records(engine, kind):
    return [r for r in engine.chronicle if r["kind"] == kind]


def relation(state, a, b):
    kinds = [r["kind"] for r in state["relations"] if set(r["between"]) == {a, b}]
    assert len(kinds) <= 1, kinds
    return kinds[0] if kinds else None


def check(engine):
    validate_invariants(engine.state)
