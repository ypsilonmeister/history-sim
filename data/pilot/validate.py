#!/usr/bin/env python3
"""パイロットの静的検証（設計 4-2 手順3 の先行実施）。

初期状態にイベントを order 順に適用し、各イベントの前提条件が
その時点の状態で満たされるかを確認する。
「史実初期状態から全イベントが史実順に発火できる」ことの最小検証。
設計 v0.8: 硬い前提（hard）のみ発火を妨げ、factor は不成立でも発火する（寄与として記録）。
"""
import copy
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent


def check(state, cond):
    t = cond["type"]
    if t == "alive":
        return state["persons"][cond["person"]]["alive"] is True
    if t == "dead":
        return state["persons"][cond["person"]]["alive"] is False
    if t == "controls":
        return state["regions"][cond["region"]]["controller"] == cond["faction"]
    if t == "faction_exists":
        return state["factions"][cond["faction"]]["exists"] is True
    if t == "flag":
        return state["flags"].get(cond["flag"], False) == cond["value"]
    if t == "stat":
        return state["persons"][cond["person"]].get("stats", {}).get(cond["stat"], 0) >= cond["gte"]
    if t == "relation":
        return any(
            set(r["between"]) == set(cond["between"]) and r["kind"] == cond["kind"]
            for r in state["relations"]
        )
    raise ValueError(f"unknown precondition type: {t}")


def apply(state, eff):
    t = eff["type"]
    if t == "death":
        state["persons"][eff["person"]]["alive"] = False
    elif t == "succession":
        state["factions"][eff["faction"]]["head"] = eff["new_head"]
        state["persons"][eff["new_head"]]["role"] = "head"
    elif t == "control":
        state["regions"][eff["region"]]["controller"] = eff["faction"]
    elif t == "flag":
        state["flags"][eff["flag"]] = eff["value"]
    elif t == "morale":
        pass  # 士気は本検証の対象外（状態に持たない）
    elif t == "relation_remove":
        state["relations"] = [
            r for r in state["relations"]
            if not (set(r["between"]) == set(eff["between"]) and r["kind"] == eff["kind"])
        ]
    elif t == "relation_add":
        state["relations"].append({"between": eff["between"], "kind": eff["kind"]})
    else:
        raise ValueError(f"unknown effect type: {t}")


def main():
    state = json.loads((HERE / "initial_state.json").read_text(encoding="utf-8"))
    events = json.loads((HERE / "events.json").read_text(encoding="utf-8"))["events"]
    events.sort(key=lambda e: e["order"])
    failed = 0
    for ev in events:
        state = copy.deepcopy(state)
        hard = [c for c in ev["preconditions"] if c.get("hard", True)]
        factors = [c for c in ev["preconditions"] if not c.get("hard", True)]
        bad = [c for c in hard if not check(state, c)]
        soft_off = [c for c in factors if not check(state, c)]
        if bad:
            failed += 1
            print(f"NG {ev['id']} ({ev['title']}): 硬い前提が不成立 {bad}")
        else:
            for eff in ev["effects"]:
                apply(state, eff)
            note = f" / factor不成立 {len(soft_off)}件（発火は妨げない）" if soft_off else ""
            print(f"OK {ev['id']} ({ev['title']}){note}")
    print(f"\n{len(events) - failed}/{len(events)} 件が史実順に発火可能")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
