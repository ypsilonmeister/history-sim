#!/usr/bin/env python3
"""4軸ゲートの実測レポート（DESIGN.md §11-3）。"""
import argparse

import _common as c

from engine.integration import evaluate_four_axes, load_naming_eval_cases, load_reference
from engine.naming import load_registry


def markdown(report):
    generation, world = report["generation"], report["world"]
    gate = generation["amplitude_zero_exact_gate"]
    lines = ["# 4軸ゲート実測", "", f"seeds={report['seeds']} amplitudes={report['amplitudes']}", "",
             "## (a) 生成の妥当性", "",
             f"- amplitude_zero_exact_gate.passed: **{gate['passed']}** — {gate['reason']}", ""]
    rows = []
    for amplitude, entry in generation["by_amplitude"].items():
        naming = entry.get("naming", {})
        rows.append([amplitude, entry["scored_runs"], entry.get("series_alignment_score"),
                     entry.get("final_state_alignment_score"), naming.get("exact_rate"),
                     naming.get("partial_rate"), naming.get("contested_rate")])
    lines += c.table(["振幅", "run", "系列一致", "期末一致", "exact", "partial", "contested"], rows)
    facts = sorted({k for e in generation["by_amplitude"].values()
                    for k in e.get("reference_fact_rates", {})})
    lines += [""] + c.table(
        ["参照事実"] + [f"振幅{a}" for a in generation["by_amplitude"]],
        [[k] + [e.get("reference_fact_rates", {}).get(k) for e in generation["by_amplitude"].values()]
         for k in facts])
    b = report["classification"]
    lines += ["", "## (b) 命名器の分類性能", "",
              f"- cases={b['case_count']} {b['categories']}",
              f"- exact: {b['exact']}", f"- misclassified={b['misclassified']}", ""]
    lines += c.table(["期待\\実際"] + list(b["confusion"]),
                     [[e] + list(row.values()) for e, row in b["confusion"].items()])
    cf = world["counterfactual"]
    lines += ["", "## (c) 世界の妥当性", "",
              f"- invariant_violation_count: {world['invariant_violation_count']}",
              f"- counterfactual.passed: {cf['passed']}（直後差 {cf['immediate_state_diff_ok']}"
              f" {len(cf['immediate_diffs'])}件、二次効果 {cf['secondary_effect_ok']}"
              f" {cf['secondary_effect_categories']}）",
              f"- anonymous_control_amp0_identical: {world['anonymous_control_amp0_identical']}",
              f"- time_shift_amp0_identical: {world['time_shift_amp0_identical']}", ""]
    lines += c.block(world["anonymous_control_amp_gt0_note"])
    lines += ["", "## (d) 決定性と非干渉", ""]
    lines += [f"- {k}: {v}" for k, v in report["determinism"].items()]
    lines += ["", "## 未検証の範囲", ""] + [f"- {s}" for s in report["unverified_scope"]]
    lines += ["", "## 入力 SHA-256", ""] + [f"- {k}: {v}" for k, v in report["inputs_sha256"].items()]
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--world", default=c.DEFAULT_WORLD)
    parser.add_argument("--reference", default=c.DEFAULT_REFERENCE)
    parser.add_argument("--patterns", default=c.DEFAULT_PATTERNS)
    parser.add_argument("--eval-cases", default=c.DEFAULT_EVAL_CASES)
    parser.add_argument("--seeds", type=c.int_list, default=list(range(20)))
    parser.add_argument("--amplitudes", type=c.int_list, default=[0, 10, 20, 40, 80])
    parser.add_argument("--out-json")
    parser.add_argument("--out-md")
    args = parser.parse_args()
    report = evaluate_four_axes(
        c.read_json(args.world), load_reference(args.reference), load_registry(args.patterns),
        load_naming_eval_cases(args.eval_cases), args.seeds, args.amplitudes)
    report["inputs_sha256"] = c.input_hashes(
        world=args.world, reference=args.reference, patterns=args.patterns, eval_cases=args.eval_cases)
    c.emit(report, markdown(report), args.out_json, args.out_md)


if __name__ == "__main__":
    main()
