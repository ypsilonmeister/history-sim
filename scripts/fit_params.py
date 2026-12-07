#!/usr/bin/env python3
"""汎用パラメータの決定論的フィッティング（DESIGN.md §10・§11-12）。AI 不要。"""
import argparse

import _common as c

from engine.integration import fit_parameters, load_reference
from engine.integration.fitting import METRICS
from engine.naming import load_registry


def markdown(report):
    base, best = report["baseline"], report["best"]
    lines = ["# パラメーターフィッティング", "",
             f"mode={report['mode']} rounds={report['rounds']} weights={report['weights']}",
             f"train={report['train_seeds']} eval={report['eval_seeds']}"
             f" amplitudes={report['amplitudes']}", "", "## 解釈", ""]
    lines += [f"- {s}" for s in report["interpretation"]]
    lines += ["", "## ベースラインとベスト", ""]
    lines += c.table(["パラメータ", "ベースライン", "ベスト"],
                     [[n, v, best["params"][n]] for n, v in base["params"].items()])
    lines += [""] + c.table(
        ["指標", "base train", "best train", "base eval", "best eval"],
        [[m, base["train"][m], best["train"][m], base["eval"][m], best["eval"][m]] for m in METRICS])
    lines += ["", f"過適合ギャップ（train - eval）: {c.cell(report['overfit_gap'])}",
              "", "## 振幅カーブ（ベスト、eval シード）", ""]
    keys = ("exact_rate", "partial_rate", "naming_rate_score", "series_alignment_score",
            "final_state_alignment_score", "branch_diversity_score")
    lines += c.table(["振幅"] + list(keys),
                     [[a] + [row[k] for k in keys]
                      for a, row in best["eval"].get("by_amplitude", {}).items()])
    lines += ["", "## 1変数感度（ベストからの Δ、train）", ""]
    lines += c.table(["パラメータ", "値"] + list(METRICS),
                     [[n, row["value"]] + [row["delta"][m] for m in METRICS]
                      for n, rows in report["sensitivity"].items() for row in rows])
    if report["warnings"]:
        lines += ["", "## 警告", ""] + [f"- {s}" for s in report["warnings"]]
    lines += ["", "## 未検証の範囲", ""] + [f"- {s}" for s in report["unverified_scope"]]
    lines += ["", "## 入力 SHA-256", ""] + [f"- {k}: {v}" for k, v in report["inputs_sha256"].items()]
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--world", default=c.DEFAULT_WORLD)
    parser.add_argument("--reference", default=c.DEFAULT_REFERENCE)
    parser.add_argument("--patterns", default=c.DEFAULT_PATTERNS)
    parser.add_argument("--search-space", help="{パラメータ名: [候補値]} の JSON")
    parser.add_argument("--amplitudes", type=c.int_list, default=[0, 10, 20, 40, 80])
    parser.add_argument("--train-seeds", type=c.int_list, default=list(range(12)))
    parser.add_argument("--eval-seeds", type=c.int_list, default=list(range(100, 112)))
    parser.add_argument("--mode", choices=("coordinate", "grid"), default="coordinate")
    parser.add_argument("--w-series", type=float, default=0.4)
    parser.add_argument("--w-state", type=float, default=0.4)
    parser.add_argument("--w-diversity", type=float, default=0.2)
    parser.add_argument("--w-naming", type=float, default=0.0)
    parser.add_argument("--out-json")
    parser.add_argument("--out-md")
    args = parser.parse_args()
    report = fit_parameters(
        c.read_json(args.world), load_reference(args.reference), load_registry(args.patterns),
        search_space=c.read_json(args.search_space) if args.search_space else None,
        train_seeds=args.train_seeds, eval_seeds=args.eval_seeds, amplitudes=args.amplitudes,
        mode=args.mode,
        weights={"series": args.w_series, "state": args.w_state,
                 "diversity": args.w_diversity, "naming": args.w_naming})
    paths = {"world": args.world, "reference": args.reference, "patterns": args.patterns}
    if args.search_space:
        paths["search_space"] = args.search_space
    report["inputs_sha256"] = c.input_hashes(**paths)
    c.emit(report, markdown(report), args.out_json, args.out_md)


if __name__ == "__main__":
    main()
