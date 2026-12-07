"""data/integration/ の薄いローダと、テスト用の介入。"""
import json
from pathlib import Path

from engine.integration import load_naming_eval_cases, load_reference

DATA = Path(__file__).resolve().parents[2] / "data" / "integration"
CASES_PATH = DATA / "naming_eval_cases.json"
OKE = "pat-1560-okehazama"
MAY = 18725


def world():
    return json.loads((DATA / "okehazama_world.json").read_text(encoding="utf-8"))


def reference():
    return load_reference(DATA / "okehazama_reference.json")


def cases():
    return load_naming_eval_cases(CASES_PATH)


def weaken(person_id, month=MAY):
    return [{"month_index": month, "kind": "set_stat", "person_id": person_id, "stat": s, "value": 1}
            for s in ("leadership", "valor", "intellect")]


def no_imagawa_troops():
    return [{"month_index": m, "kind": "set_resource", "target_type": "region", "target_id": rid,
             "field": "mobilizable_troops", "value": 0}
            for m in range(MAY - 1, MAY + 1) for rid in ("mikawa", "suruga")]
