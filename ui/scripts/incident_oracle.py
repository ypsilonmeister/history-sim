#!/usr/bin/env python3
"""テスト用: engine/incident（無変更）を実行して JSON を返す。

stdin: [request, ...] / stdout: [result, ...]（request["type"] ごとの処理は HANDLERS を参照）
"""
import copy
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

from engine.incident import (RNG_SALT, RULE_VERSION, AllianceProposalIntent, DefectionIntent,  # noqa: E402
                             IncidentConfig, IncidentEngine, InfiltrationIntent, IntrigueIntent,
                             InvariantViolationError, InvasionIntent, PurposeRNG, apply_genealogy,
                             canonical_state_hash, processes, repertoire, validate_invariants)

ERRORS = (ValueError, InvariantViolationError, KeyError)


def error_of(exc, month=None):
    return {"kind": type(exc).__name__, "month": month}


def build(case):
    return IncidentEngine(case["state"], world_seed=case["seed"], amplitude=case["amplitude"],
                          interventions=case["interventions"], config=IncidentConfig(**case["config"]))


def finish(engine, months, error):
    out = {"months": months, "error": error}
    if engine is not None:
        out.update(chronicle=engine.chronicle, decision_log=engine.decision_log,
                   rng_counters=engine.rng_counters, next_incident_seq=engine.ctx.next_incident_seq,
                   snapshot=engine.to_snapshot())
    return out


def step_through(engine, end):
    months, error = [], None
    period = engine.state["period"]["start"]
    first = period if isinstance(period, int) else period[0] * 12 + period[1]
    start = first if engine.current_month is None else engine.current_month + 1
    for idx in range(start, end + 1):
        try:
            engine.step_month(idx)
        except ERRORS as exc:
            error = error_of(exc, idx)
            break
        months.append({"month": idx, "state": copy.deepcopy(engine.state),
                       "hash": canonical_state_hash(engine.state)})
    return months, error


def run(case):
    try:
        engine = build(case)
    except ERRORS as exc:
        return finish(None, [], error_of(exc))
    return finish(engine, *step_through(engine, case["end"]))


def digest(case):
    text = json.dumps(run(case), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def resume(case):
    """case["snapshot"]（TS が作った途中状態）を読み込んで end まで進める。"""
    engine = IncidentEngine.from_snapshot(case["snapshot"])
    return finish(engine, *step_through(engine, case["end"]))


class FixedRNG:
    """戦闘の振れを0、指揮官の死亡判定を必ず成立させる。"""

    def __init__(self):
        self.counters = {}

    def roll(self, purpose, scope_id):
        value = 500 if purpose == "battle" else 0
        return value, {"purpose": purpose, "scope_id": scope_id, "seq": 0, "value": value}


INTENTS = {"invasion": InvasionIntent, "alliance": AllianceProposalIntent, "defection": DefectionIntent,
           "intrigue": IntrigueIntent, "infiltration": InfiltrationIntent}


def build_intent(spec):
    fields = dict(spec)
    return INTENTS[fields.pop("kind", "invasion")](**fields)


def apply_op(engine, op):
    ctx, kind = engine.ctx, op["op"]
    if kind == "economy":
        processes.advance_economy_and_supply(ctx)
    elif kind == "interventions":
        processes.apply_interventions(ctx, engine.interventions)
    elif kind == "kill":
        processes.kill_person(ctx, op["person"], None, "intervention")
    elif kind == "deaths":
        processes.resolve_deaths_and_succession(ctx)
    elif kind == "births":
        processes.resolve_births_and_regencies(ctx)
    elif kind == "launch":
        processes.resolve_conflicts_and_launch(ctx, [build_intent(i) for i in op["intents"]])
    elif kind == "fight":
        processes.resolve_campaigns_and_battles(ctx)
    elif kind == "infiltration_upkeep":
        repertoire.advance_infiltration_upkeep(ctx)
    elif kind == "reconcile_infiltrations":
        repertoire.reconcile_infiltrations(ctx)
    elif kind == "patch":
        section, key, field = op["path"]
        engine.state[section][key][field] = op["value"]
    elif kind == "validate":
        validate_invariants(engine.state)
    else:
        raise AssertionError(f"unknown op: {kind}")


def stage(case):
    engine = build(case)
    engine.ctx.month_index = case["month"]
    if case.get("rng") == "fixed":
        engine.ctx.rng = FixedRNG()
    steps, error = [], None
    for op in case["ops"]:
        try:
            apply_op(engine, op)
        except ERRORS as exc:
            error = error_of(exc, case["month"])
            break
        steps.append({"state": copy.deepcopy(engine.state), "hash": canonical_state_hash(engine.state),
                      "incidents": len(engine.chronicle)})
    return {"steps": steps, "error": error, "chronicle": engine.chronicle,
            "rng_counters": engine.rng_counters, "next_incident_seq": engine.ctx.next_incident_seq}


def genealogy(case):
    try:
        return {"state": apply_genealogy(case["state"], case["doc"]), "error": None}
    except ERRORS as exc:
        return {"state": None, "error": error_of(exc)}


def state_hash(case):
    return canonical_state_hash(case["state"])


def dumps(case):
    value = case["value"]
    return [json.dumps(value, sort_keys=True, ensure_ascii=ascii_, separators=seps)
            for ascii_ in (True, False) for seps in (None, (",", ":"))]


def rng(case):
    source = PurposeRNG(case["seed"])
    return [source.roll(purpose, scope)[1] for purpose, scope in case["calls"]]


def meta(_case):
    return {"rule_version": RULE_VERSION, "rng_salt": RNG_SALT}


HANDLERS = {"run": run, "digest": digest, "resume": resume, "stage": stage, "genealogy": genealogy,
            "hash": state_hash, "json": dumps, "rng": rng, "meta": meta}


def main():
    requests = json.load(sys.stdin)
    json.dump([HANDLERS[r["type"]](r) for r in requests], sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
