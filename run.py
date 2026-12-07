#!/usr/bin/env python3
"""縦切りコアの CLI: パイロットデータを無介入で流し、年代記を出す。"""
import argparse
import json
from pathlib import Path

from engine.core import Engine, load_pack

HERE = Path(__file__).parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--amplitude", type=int, default=0)
    args = ap.parse_args()
    state, events = load_pack(HERE / "data/pilot/initial_state.json",
                              HERE / "data/pilot/events.json")
    eng = Engine(state, events, world_seed=args.seed, amplitude=args.amplitude)
    chronicle = eng.run((1560, 5), (1562, 12))
    print(json.dumps(chronicle, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
