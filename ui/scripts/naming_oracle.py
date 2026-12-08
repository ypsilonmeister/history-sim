#!/usr/bin/env python3
"""テスト用: engine/naming と engine/integration（無変更）を実行して JSON を返す。

stdin: [request, ...] / stdout: [result, ...]（request["type"] は "naming" か "integration"）
"""
import copy
import dataclasses
import json
import sys
from collections.abc import Mapping
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

import engine.naming  # noqa: E402

# fixtures が作るレジストリの元データを控える（TS 側で同じ定義から作り直すため）
_SOURCES = {}
_build = engine.naming.build_registry


def _recording_build(data):
    registry = _build(data)
    _SOURCES[id(registry)] = copy.deepcopy(data)
    return registry


engine.naming.build_registry = _recording_build

from engine.integration.gates import load_naming_eval_cases  # noqa: E402
from engine.integration.reference_facts import (check_reference_facts, checkpoint_scores,  # noqa: E402
                                                load_reference)
from engine.integration.runner import run_with_naming  # noqa: E402
from engine.naming import Namer, load_registry  # noqa: E402
from tests.fixtures import e2_naming_fixtures as fx  # noqa: E402

DATA = ROOT / "data" / "integration"


def plain(value):
    if dataclasses.is_dataclass(value):
        return {f.name: plain(getattr(value, f.name)) for f in dataclasses.fields(value)}
    if isinstance(value, Mapping):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [plain(v) for v in value]
    return value


def extra_cases():
    """tests/test_e2_naming.py の個別の欠測・境界条件。"""
    may = fx.MAY
    yield "empty-links", [fx.battle(), fx.death(cause=[])], fx.world()
    yield "late-death", [fx.battle(), fx.death(month=may + 3)], fx.world()
    yield "unnamed-broken", [fx.battle(), fx.death(person=None, cause=None)], fx.world()
    incomplete = fx.world()
    incomplete["observation"]["death_records_complete"] = False
    yield "incomplete-records", [fx.battle()], incomplete
    post = fx.world(through=may)
    post["post_state_snapshots"] = {"by_month": {may + 2: {"persons": {"yoshimoto": {"alive": True}}}}}
    yield "post-state", [fx.battle()], post
    by_month = fx.world()
    by_month["pre_state_snapshots"] = {"by_month": {may: by_month["pre_state_snapshots"]["by_incident"]["b1"]}}
    yield "by-month", [fx.battle()], by_month
    yield "year-precision", [fx.battle(date={"precision": "year", "year": 1560})], by_month
    yield "year-outside", [fx.battle(date={"precision": "year", "year": 1559})], fx.world()
    truce = fx.world()
    truce["pre_state_snapshots"]["by_incident"]["b1"]["relations"][0]["kind"] = "truce"
    yield "friendly", [fx.battle(), fx.death()], truce
    yield "no-defender", [fx.battle(defender=None)], fx.world()


def naming_cases():
    default = load_registry()
    cases = [(c["id"], c["incidents"], c["world"], c["registry"],
              None if c["registry"] is None else _SOURCES[id(c["registry"])]) for c in fx.CASES]
    cases += [(name, incidents, world, None, None) for name, incidents, world in extra_cases()]
    for c in load_naming_eval_cases(DATA / "naming_eval_cases.json"):
        registry = source = None
        if c.get("registry_override"):
            override = _build({"patterns": c["registry_override"]})
            registry = dataclasses.replace(default, patterns=override.patterns)
            with open(ROOT / "data" / "patterns" / "s0_patterns.json", encoding="utf-8") as f:
                source = dict(json.load(f), patterns=c["registry_override"])
        cases.append((f"eval:{c['id']}", c["incidents"], c["world_ref"], registry, source))
    out = []
    for name, incidents, world, registry, source in cases:
        report = Namer(registry).evaluate(copy.deepcopy(incidents), copy.deepcopy(world))
        out.append({"id": name, "incidents": incidents, "world": world, "registry": source,
                    "replaced_patterns": name.startswith("eval:") and source is not None,
                    "report": plain(report)})
    return out


def integration(request):
    with open(DATA / "okehazama_world.json", encoding="utf-8") as f:
        world = json.load(f)
    reference = load_reference(DATA / "okehazama_reference.json")
    result = run_with_naming(world, world_seed=request["seed"], amplitude=request["amplitude"],
                             interventions=request["interventions"])
    return {"state": result.state, "chronicle": result.chronicle, "decision_log": result.decision_log,
            "state_hashes": list(result.state_hashes), "rng_counters": result.rng_counters,
            "report": plain(result.naming_report), "diagnostics": plain(result.diagnostics),
            "reference_facts": check_reference_facts(result.chronicle, reference),
            "checkpoint_scores": checkpoint_scores(result, reference)}


HANDLERS = {"naming": lambda request: naming_cases(), "integration": integration}

if __name__ == "__main__":
    json.dump([HANDLERS[r["type"]](r) for r in json.load(sys.stdin)], sys.stdout, ensure_ascii=False)
