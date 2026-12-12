"""Issue #98 の生ログから構成別集計と同じ振幅・シードの差を出す。"""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path

CELLS = ("A", "B_low", "B_high", "C_low", "C_high", "D_low", "D_high")
SCENARIOS = ("national", "V1.12", "V1.13")
EXPECTED = {(a, s) for a in (0, 10, 20, 40) for s in range(20)}


def read_runs(folder, scenario, cell):
    path = folder / f"{scenario}-{cell}.jsonl"
    config_path = folder / f"{cell}.json"
    overrides = json.loads(config_path.read_text())
    digest = sha256(config_path.read_bytes()).hexdigest()
    seen = set()
    with path.open() as lines:
        for line in lines:
            row = json.loads(line)
            key = row["amplitude"], row["seed"]
            assert key not in seen and row["scenario"] == scenario, (path, key)
            assert row["inputs_sha256"]["config"] == digest, (path, key)
            assert all(row["config"][k] == v for k, v in overrides.items()), (path, key)
            seen.add(key)
            yield key, row
    assert seen == EXPECTED, (path, sorted(EXPECTED - seen), sorted(seen - EXPECTED))


def metrics(row, baseline_origins):
    result = Counter()
    observed = [frame["month"] for frame in row["months"]]
    assert observed and observed == list(range(observed[0], row["through"] + 1))
    assert observed == [entry["month_index"] for entry in row["decisionLog"]]
    production = {(frame["month"], rid) for frame in row["months"] for rid in frame["closing"]}
    for event in row["economy"]:
        if event["kind"] == "production":
            production.remove((event["month"], event["rid"]))
            assert event["amount"] == event["regionShare"] + event["treasuryShare"]
            for key in ("amount", "regionShare", "treasuryShare"):
                result[key] += event[key]
        if event["kind"] == "upkeep":
            assert event["foraged"] == event["net"] + event["lost"]
            assert event["need"] == sum(event[key] for key in
                                       ("net", "fromOrigin", "fromTreasury", "carriedUsed", "shortfall"))
            for key in ("need", "foraged", "net", "lost", "fromOrigin", "fromTreasury",
                        "carriedUsed", "shortfall", "exhausted"):
                result[key] += event[key]
    assert not production
    for frame in row["months"]:
        result["stock_months"] += sum(stock for stock, *_ in frame["closing"].values())
        for origin in baseline_origins.get(frame["month"], ()):
            result["baseline_origin_stock_months"] += frame["closing"][origin][0]
    for capacity in row["capacity"]:
        result["pre_disband_excess"] += capacity["total"] > capacity["maintainable"]
        result["maintainable"] += capacity["maintainable"]
        assert capacity["maintainable"] == sum(min(region["popCeiling"], region["upkeep"])
                                               for region in capacity["regions"])
        for region in capacity["regions"]:
            pop, upkeep = region["popCeiling"], region["upkeep"]
            result["pop_limit" if pop < upkeep else "upkeep_limit" if upkeep < pop else "equal_limit"] += 1
    launches = defaultdict(list)
    for campaign in row["campaigns"].values():
        result["campaign_months"] += campaign["observedMonths"]
        result[f'outcome:{campaign["objective_outcome"]}'] += 1
        result["occupations"] += campaign["occupied"]
        for event in campaign["events"]:
            kind = event["kind"]
            if kind in ("retreat", "supply_exhausted", "control_changed", "battle", "invasion_launched"):
                result[kind] += 1
            if kind == "invasion_launched":
                launches[campaign["attacker"]].append(event["month_index"])
    result["runs_with_occupation"] = int(result["occupations"] > 0)
    for months in launches.values():
        for month in months:
            result[f"launch_year:{(month - 1) // 12}"] += 1
        chronological = sorted(months)
        for previous, current in zip(chronological, chronological[1:]):
            result[f"launch_gap:{current - previous}"] += 1
    for region in row["devastation"].values():
        result[f'peak:{region["peak"]}'] += 1
        for band, ranges in region["bands"].items():
            for start, end in ranges:
                length = end - start + 1
                result[band] += length
                result[f"{band}_streak:{length}"] += 1
        for item in region["completed"]:
            source = item["source"]
            result[f'{source}_recovery:{item["months"]}'] += 1
            result[f'{source}_paused:{item["pausedMonths"]}'] += 1
        if region["ongoing"]:
            result[f'ongoing:{region["ongoing"]["source"]}'] += 1
    return result


def difference(after, before):
    return {k: after[k] - before[k] for k in sorted(after.keys() | before.keys())
            if after[k] != before[k]}


def compare(folder, scenario):
    summaries, details, flips, statuses = {}, {}, [], {}
    signatures = set()
    baseline_origins = {}
    checkpoint_changes = []
    for cell in CELLS:
        by_key = {}
        for key, row in read_runs(folder, scenario, cell):
            signatures.add((row["commit"], row["rule_version"], row["inputs_sha256"]["scenario"]))
            if row["aborted"]:
                statuses.setdefault(cell, []).append({"key": key, "violations": row["violations"]})
                continue
            if cell == "A":
                origins = defaultdict(set)
                for campaign in row["campaigns"].values():
                    last = campaign["launch_month"] + campaign["observedMonths"] - 1
                    for month in range(campaign["launch_month"], last + 1):
                        origins[month].add(campaign["origin"])
                baseline_origins[key] = origins
            by_key[key] = metrics(row, baseline_origins.get(key, {}))
            if key[0] != 0 or not row["scoring"]:
                continue
            if cell == "A":
                details[key] = row["scoring"]
                continue
            if key not in details:
                continue
            after_checkpoints = row["scoring"]["checkpoints"]
            before_checkpoints = details[key]["checkpoints"]
            for target in sorted(after_checkpoints.keys() | before_checkpoints.keys()):
                if after_checkpoints.get(target) != before_checkpoints.get(target):
                    checkpoint_changes.append(dict(cell=cell, seed=key[1], id=target,
                                                   before=before_checkpoints.get(target),
                                                   after=after_checkpoints.get(target)))
            for section in ("trace", "facts"):
                after = row["scoring"][section]
                before = details[key][section]
                assert after.keys() == before.keys()
                for target in after:
                    if after[target]["passed"] != before[target]["passed"]:
                        flips.append(dict(cell=cell, seed=key[1], section=section, id=target,
                                          before=before[target], after=after[target]))
        summaries[cell] = by_key
    assert len(signatures) == 1, signatures

    def total(items):
        accumulator = Counter()
        for values in items:
            accumulator.update(values)
        return accumulator

    contrasts = [(cell, "A") for cell in CELLS[1:]]
    contrasts += [(f"D_{end}", f"{cell}_{end}") for end in ("low", "high") for cell in ("B", "C")]
    result = {
        "input": list(signatures)[0],
        "counts": {cell: len(by_key) for cell, by_key in summaries.items()},
        "aborted": statuses,
        "totals": {cell: total(by_key.values()) for cell, by_key in summaries.items()},
        "by_amplitude": {cell: {a: total(m for (amp, _), m in by_key.items() if amp == a)
                                for a in (0, 10, 20, 40)} for cell, by_key in summaries.items()},
        "paired": {},
        "amp0_flips": flips,
        "amp0_checkpoint_changes": checkpoint_changes,
    }
    for after, before in contrasts:
        keys = summaries[after].keys() & summaries[before].keys()
        result["paired"][f"{after}-{before}"] = {
            "n": len(keys),
            "delta": difference(total(summaries[after][key] for key in keys),
                                total(summaries[before][key] for key in keys)),
            "runs": {f"{a}:{s}": difference(summaries[after][a, s], summaries[before][a, s])
                     for a, s in sorted(keys)},
        }
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--scenario", choices=SCENARIOS, action="append")
    args = parser.parse_args()
    for name in args.scenario or SCENARIOS:
        report = compare(args.folder, name)
        (args.folder / f"{name}-summary.json").write_text(json.dumps(report, indent=2) + "\n")
        print(name, report["counts"], "amp0 flips:", len(report["amp0_flips"]))
