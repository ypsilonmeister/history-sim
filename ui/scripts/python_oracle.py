#!/usr/bin/env python3
"""テスト用: engine/core.py（無変更）を実行し、年代記と全月末の状態を JSON で返す。

stdin: [{"worldSeed","rngSeed","amplitude","pullbackRate","statOverrides","interventions":[{"at":[y,m],"effect":{}}]}]
"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

from engine.core import Engine, load_generic_templates, load_pack  # noqa: E402


class Recorder(Engine):
    def run(self, start=None, end=None):
        self.months = []
        return super().run(start, end)

    def _pullback_quantities(self, idx):
        super()._pullback_quantities(idx)
        self.months.append({
            "state": copy.deepcopy(self.state),
            "taintedEntities": sorted(self.tainted_entities),
            "taintedQuantities": sorted(self.tainted_quantities),
        })


def main():
    state, events = load_pack(ROOT / "data/pilot/initial_state.json", ROOT / "data/pilot/events.json")
    templates = load_generic_templates(ROOT / "data/pilot/generic_templates.json")
    results = []
    for cfg in json.load(sys.stdin):
        initial = copy.deepcopy(state)
        for pid, stats in cfg["statOverrides"].items():
            initial["persons"][pid]["stats"].update(stats)
        eng = Recorder(initial, copy.deepcopy(events), world_seed=cfg["worldSeed"], rng_seed=cfg["rngSeed"],
                       amplitude=cfg["amplitude"], generic_templates=templates,
                       pullback_rates=cfg["pullbackRate"])
        for iv in cfg["interventions"]:
            eng.intervene(iv["effect"], at=tuple(iv["at"]))
        chronicle = eng.run((1560, 5), (1562, 12))
        results.append({"chronicle": chronicle, "months": eng.months})
    json.dump(results, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
