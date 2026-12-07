"""名前を持たない人工世界。数値はすべて検証用の仮値で、史実値ではない。"""

START = 13  # month_index(1, 1)


def person(faction, role="retainer", **stats):
    base = {"ambition": 60, "leadership": 60, "valor": 60, "intellect": 60, "politics": 60, "loyalty": 80}
    base.update(stats)
    return {"alive": True, "faction": faction, "role": role, "active_campaign_id": None, "stats": base}


def faction(head, heirs=(), heir_status="known", **extra):
    f = {"exists": True, "status": "active", "head": head, "heir_status": heir_status,
         "heirs": list(heirs), "treasury_supply": 200, "maintainable_troops": 1000, "exhaustion": 0}
    f.update(extra)
    return f


def region(controller, neighbors, **extra):
    r = {"controller": controller, "occupier": None, "occupying_campaign_id": None,
         "occupation_months": 0, "neighbors": list(neighbors), "terrain": "plain",
         "population": 10000, "kokudaka": 3000, "devastation": 0, "garrison": 300,
         "mobilizable_troops": 200, "supply_stock": 200}
    r.update(extra)
    return r


def campaign(attacker, commander, origin, target, troops, supply, phase="marching"):
    return {"attacker": attacker, "commander": commander, "origin": origin, "target": target,
            "troops_active": troops, "supply_carried": supply, "supply_line_ok": True,
            "phase": phase, "contested": False, "objective_outcome": None,
            "launch_month": START - 1, "last_incident_id": None}


def add_campaign(world, cid, **kwargs):
    """作戦を事前配置し、指揮官と（占領中なら）地域を結び付ける。"""
    c = campaign(**kwargs)
    world["campaigns"][cid] = c
    world["persons"][c["commander"]]["active_campaign_id"] = cid
    if c["phase"] == "occupying":
        world["regions"][c["target"]].update(
            occupier=c["attacker"], occupying_campaign_id=cid, occupation_months=1)
    return c


def _world(factions, persons, regions, relations):
    return {
        "period": {"start": [1, 1], "end": [1, 12]},
        "meta": {"artificial": True, "provisional_note": "人工検証データ（史実値ではない）"},
        "factions": factions, "persons": persons, "regions": regions,
        "relations": relations, "campaigns": {}, "flags": {},
    }


def ab_world():
    """A(reg_1) - B(reg_2) - B(reg_3)。A が侵攻でき、B は守り手。"""
    return _world(
        {"fac_a": faction("per_a1", ["per_a2"]), "fac_b": faction("per_b1", ["per_b2"])},
        {
            "per_a1": person("fac_a", "head", ambition=80, leadership=80, valor=75, intellect=80),
            "per_a2": person("fac_a", leadership=50),
            "per_b1": person("fac_b", "head", ambition=40, leadership=90, valor=70, intellect=70),
            "per_b2": person("fac_b", leadership=20, valor=20, intellect=20),
        },
        {
            "reg_1": region("fac_a", ["reg_2"], population=20000, mobilizable_troops=900,
                            garrison=300, supply_stock=400),
            "reg_2": region("fac_b", ["reg_1", "reg_3"], population=5000, garrison=250,
                            mobilizable_troops=0, supply_stock=100),
            "reg_3": region("fac_b", ["reg_2"], population=5000, garrison=250,
                            mobilizable_troops=0, supply_stock=100),
        },
        [{"between": ["fac_a", "fac_b"], "kind": "war"}],
    )


def abc_world():
    """A(reg_1) と C(reg_3) が B の reg_2 を挟む。reg_4 は B の後背地。"""
    return _world(
        {
            "fac_a": faction("per_a1", ["per_a2"]),
            "fac_b": faction("per_b1", ["per_b2"]),
            "fac_c": faction("per_c1", ["per_c2"]),
        },
        {
            "per_a1": person("fac_a", "head", ambition=80, leadership=85, intellect=80),
            "per_a2": person("fac_a", leadership=55),
            "per_b1": person("fac_b", "head", ambition=30),
            "per_b2": person("fac_b", leadership=40),
            "per_c1": person("fac_c", "head", ambition=80, leadership=75, intellect=70),
            "per_c2": person("fac_c", leadership=50),
        },
        {
            "reg_1": region("fac_a", ["reg_2"], population=20000, mobilizable_troops=900, supply_stock=400),
            "reg_2": region("fac_b", ["reg_1", "reg_3", "reg_4"], population=4000, garrison=150,
                            mobilizable_troops=0, supply_stock=50),
            "reg_3": region("fac_c", ["reg_2"], population=20000, mobilizable_troops=900, supply_stock=400),
            "reg_4": region("fac_b", ["reg_2"], population=4000, garrison=200, mobilizable_troops=0),
        },
        [
            {"between": ["fac_a", "fac_b"], "kind": "war"},
            {"between": ["fac_c", "fac_b"], "kind": "war"},
        ],
    )
