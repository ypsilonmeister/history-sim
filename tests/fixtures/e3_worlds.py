"""E3 検証用の人工世界と、系譜データ合成用の最小パイロット世界（数値は仮値・史実値ではない）。"""
import json
from pathlib import Path

from engine.core import month_index
from engine.incident.lineage import apply_genealogy
from tests.fixtures import e1_worlds as W

ROOT = Path(__file__).resolve().parents[2]
PILOT_DIR = ROOT / "data" / "pilot"
START = W.START  # month_index(1, 1) = 13


def empty_lineage():
    return {"parentage": {}, "memberships": [], "unions": []}


def add_lineage(world, parentage=None, memberships=None, unions=None, births=None):
    world["lineage"] = {
        "parentage": dict(parentage or {}),
        "memberships": list(memberships or []),
        "unions": list(unions or []),
    }
    world["births"] = dict(births or {})
    return world


def birth_spec(father, mother, house, window, heir_to=None, name=None, **stats):
    base = {"ambition": 50, "leadership": 50, "valor": 50, "intellect": 50, "politics": 50, "loyalty": 80}
    base.update(stats)
    rec = {
        "status": "pending",
        "father": father,
        "mother": mother,
        "house": house,
        "window": list(window),
        "stats": base,
        "heir_to": heir_to,
        "cancel_incident_id": None,
    }
    if name is not None:
        rec["name"] = name
    return rec


def lineage_ab_world():
    """家・血統・夫婦・複数候補を備えた A/B 人工世界。"""
    world = W.ab_world()
    world["factions"]["fac_a"]["house"] = "house_a"
    world["factions"]["fac_b"]["house"] = "house_b"
    world["persons"]["per_a_wife"] = W.person("fac_a", "retainer", leadership=20, valor=10, intellect=40)
    world["persons"]["per_b_wife"] = W.person("fac_b", "retainer", leadership=20, valor=10, intellect=40)
    add_lineage(
        world,
        parentage={
            "per_a2": {"father": "per_a1", "mother": "per_a_wife"},
            "per_b2": {"father": "per_b1", "mother": "per_b_wife"},
        },
        memberships=[
            {"person": "per_a1", "house": "house_a", "kind": "birth", "from": None, "to": None},
            {"person": "per_a2", "house": "house_a", "kind": "birth", "from": None, "to": None},
            {"person": "per_a_wife", "house": "house_a", "kind": "marriage", "from": None, "to": None},
            {"person": "per_b1", "house": "house_b", "kind": "birth", "from": None, "to": None},
            {"person": "per_b2", "house": "house_b", "kind": "birth", "from": None, "to": None},
            {"person": "per_b_wife", "house": "house_b", "kind": "marriage", "from": None, "to": None},
        ],
        unions=[
            {"a": "per_a1", "b": "per_a_wife", "from": 1, "to": None},
            {"a": "per_b1", "b": "per_b_wife", "from": 1, "to": None},
        ],
    )
    return world


def pilot_e3_world(apply_doc=True):
    """data/pilot/initial_state.json の人物・勢力 ID に人工の地域・経済値を補い、genealogy.json を合成する。"""
    initial = json.loads((PILOT_DIR / "initial_state.json").read_text(encoding="utf-8"))
    factions = {}
    for fid, f in initial["factions"].items():
        factions[fid] = W.faction(f["head"], heirs=(), heir_status="partial")
    persons = {}
    for pid, p in initial["persons"].items():
        persons[pid] = {
            "alive": p["alive"],
            "faction": p["faction"],
            "role": p["role"],
            "active_campaign_id": None,
            "stats": dict(p["stats"]),
            "name": p["name"],
        }
    regions = {
        "suruga": W.region("imagawa", ["mikawa"], population=20000, garrison=400, mobilizable_troops=200),
        "mikawa": W.region("matsudaira", ["suruga", "owari"], population=10000, garrison=300, mobilizable_troops=100),
        "owari": W.region("oda", ["mikawa", "mino"], population=18000, garrison=400, mobilizable_troops=200),
        "mino": W.region("saito", ["owari"], population=15000, garrison=400, mobilizable_troops=200),
    }
    state = {
        "period": {"start": list(initial["period"]["start"]), "end": list(initial["period"]["end"])},
        "meta": {"artificial": True, "provisional_note": "E3 系譜合成検証用の人工世界（地域・兵力は仮値）"},
        "factions": factions,
        "persons": persons,
        "regions": regions,
        "relations": [dict(r) for r in initial["relations"]],
        "campaigns": {},
        "flags": {},
    }
    if apply_doc:
        doc = json.loads((PILOT_DIR / "genealogy.json").read_text(encoding="utf-8"))
        state = apply_genealogy(state, doc)
    return state


PILOT_START = month_index(1560, 5)
