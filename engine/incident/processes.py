"""月次の閉ループを構成する過程（§11-1）。各関数の docstring が read/write の契約。"""
from dataclasses import dataclass
import json

from . import lineage, repertoire
from .forces import (_abort_campaign, _clear_occupation, _close_campaign, _disperse,
                     return_campaign_forces)
from .state import (FRIENDLY_KINDS, VALID_RELATION_KINDS, active_campaigns, faction_total_troops,
                    free_commanders, is_active_infiltration_agent, is_friendly)


@dataclass(frozen=True)
class InvasionIntent:
    attacker_id: str
    deciding_head_id: str
    commander_id: str
    origin_region: str
    target_region: str
    troops_requested: int
    supply_requested: int
    priority_score: int


class Context:
    """過程が共有する実行文脈。状態の書込みは set() を通して差分を記録する。"""

    def __init__(self, state, config, rng, amplitude, chronicle, next_incident_seq=1):
        self.state = state
        self.config = config
        self.rng = rng
        self.amplitude = amplitude
        self.chronicle = chronicle
        self.next_incident_seq = next_incident_seq
        self.month_index = None
        self.pending_deaths = []  # (person_id, death_incident_id)

    def emit(self, kind, campaign_id=None, region_id=None, roles=None, causal_links=(),
             pre_state_ref=None, outcome=None):
        record = {
            "incident_id": f"inc-{self.month_index}-{self.next_incident_seq:04d}",
            "kind": kind,
            "month_index": self.month_index,
            "campaign_id": campaign_id,
            "region_id": region_id,
            "roles": roles or {},
            "causal_links": [link for link in causal_links if link],
            "pre_state_ref": pre_state_ref or {},
            "outcome": outcome or {},
            "state_diffs": [],
            "rng_traces": [],
        }
        self.next_incident_seq += 1
        self.chronicle.append(record)
        return record

    def set(self, diffs, section, key, field, value):
        """diffs が None の場合は記録しない（経済など、インシデントを伴わない更新）。"""
        target = self.state[section][key]
        before = target.get(field)
        if before == value:
            return
        target[field] = value
        if diffs is not None:
            diffs.append({"path": f"{section}.{key}.{field}", "before": before, "after": value})


def _retreat(ctx, cid, phase, cause, objective=None):
    c = ctx.state["campaigns"][cid]
    if objective:
        c["objective_outcome"] = objective
    record = ctx.emit(
        "retreat", campaign_id=cid, region_id=c["target"],
        roles={"attacker": c["attacker"], "attacker_commander": c["commander"]},
        causal_links=[cause],
        pre_state_ref={"attacker_troops": c["troops_active"]},
        outcome={"phase": phase, "objective_outcome": c["objective_outcome"]},
    )
    return_campaign_forces(ctx, record["state_diffs"], cid, phase)


# ---------------------------------------------------------------- Stage 1

def advance_economy_and_supply(ctx):
    """read: regions, factions, campaigns
    write: regions.{supply_stock,mobilizable_troops,garrison,population,occupier,
    occupying_campaign_id,occupation_months}, factions.{treasury_supply,maintainable_troops,
    exhaustion}, campaigns.{supply_carried,supply_line_ok,troops_active,phase},
    persons.active_campaign_id（全滅による中止のみ）
    """
    state, cfg = ctx.state, ctx.config
    lineage.sync_minors(state, ctx.month_index, cfg.ADULT_AGE)
    regions, factions = state["regions"], state["factions"]

    produced = {}
    for rid in sorted(regions):
        r = regions[rid]
        amount = 0
        if r["controller"] is not None and r["occupier"] is None:
            amount = (r["kokudaka"] * (100 - r["devastation"])) // 1000
            share = (amount * cfg.REGION_SUPPLY_SHARE_PERCENT) // 100
            r["supply_stock"] += share
            factions[r["controller"]]["treasury_supply"] += amount - share
        produced[rid] = amount

    def pop_ceiling(r):
        return (r["population"] * cfg.MOBILIZATION_RATE_PERMILLE * (100 - r["devastation"])) // 100000

    over_capacity = set()
    for fid in sorted(factions):
        f = factions[fid]
        if not f["exists"]:
            continue
        f["maintainable_troops"] = sum(
            min(pop_ceiling(r), (r["supply_stock"] + produced[rid]) * cfg.TROOPS_PER_SUPPLY_UPKEEP)
            for rid, r in regions.items()
            if r["controller"] == fid and r["occupier"] is None
        )
        if faction_total_troops(state, fid) > f["maintainable_troops"]:
            over_capacity.add(fid)
            f["exhaustion"] = min(100, f["exhaustion"] + cfg.OVER_CAPACITY_EXHAUSTION)

    for rid in sorted(regions):
        r = regions[rid]
        fid = r["controller"]
        if fid is None or r["occupier"] is not None:
            continue
        ceiling = pop_ceiling(r)
        field = sum(c["troops_active"] for _, c in active_campaigns(state) if c["origin"] == rid)
        headroom = ceiling - (r["mobilizable_troops"] + r["garrison"] + field)
        if fid not in over_capacity and headroom > 0 and r["supply_stock"] > 0:
            recruited = min(headroom, r["supply_stock"] * cfg.TROOPS_PER_SUPPLY, cfg.MAX_MONTHLY_RECRUIT)
            r["supply_stock"] -= (recruited + cfg.TROOPS_PER_SUPPLY - 1) // cfg.TROOPS_PER_SUPPLY
            r["mobilizable_troops"] += recruited
        shortfall = ceiling // 2 - r["garrison"]
        if shortfall > 0 and r["mobilizable_troops"] > 0:
            transfer = min(cfg.MAX_MONTHLY_GARRISON_REINFORCE, shortfall, r["mobilizable_troops"])
            r["mobilizable_troops"] -= transfer
            r["garrison"] += transfer

    for cid, c in active_campaigns(state):
        if c["phase"] != "occupying":
            continue
        origin = regions[c["origin"]]
        faction = factions[c["attacker"]]
        need = max(1, (c["troops_active"] * cfg.SUPPLY_PER_100_TROOPS) // 100)
        c["supply_line_ok"] = origin["controller"] == c["attacker"] and origin["occupier"] is None
        if c["supply_line_ok"]:
            for store, field in ((origin, "supply_stock"), (faction, "treasury_supply")):
                draw = max(0, min(need - c["supply_carried"], store[field]))
                store[field] -= draw
                c["supply_carried"] += draw
        if c["supply_carried"] >= need:
            c["supply_carried"] -= need
            continue

        record = ctx.emit(
            "supply_exhausted", campaign_id=cid, region_id=c["target"],
            roles={"attacker": c["attacker"], "attacker_commander": c["commander"]},
            causal_links=[c.get("last_incident_id")],
            pre_state_ref={"attacker_troops": c["troops_active"], "supply_carried": c["supply_carried"],
                           "need": need},
        )
        diffs = record["state_diffs"]
        attrition = min(c["troops_active"],
                        max(1, (c["troops_active"] * cfg.STARVATION_ATTRITION_PERCENT) // 100))
        ctx.set(diffs, "campaigns", cid, "supply_carried", 0)
        ctx.set(diffs, "campaigns", cid, "troops_active", c["troops_active"] - attrition)
        ctx.set(diffs, "regions", c["origin"], "population", max(0, origin["population"] - attrition))
        _clear_occupation(ctx, diffs, c["target"])
        record["outcome"] = {"attrition": attrition}
        c["last_incident_id"] = record["incident_id"]
        if c["troops_active"] == 0:
            _close_campaign(ctx, diffs, cid, "aborted")
        else:
            ctx.set(diffs, "campaigns", cid, "phase", "retreating")

    busy = {c["attacker"] for _, c in active_campaigns(state)}
    for fid in sorted(factions):
        f = factions[fid]
        if f["exists"] and fid not in busy and fid not in over_capacity:
            f["exhaustion"] = max(0, f["exhaustion"] - cfg.EXHAUSTION_DECAY)


# ---------------------------------------------------------------- Stage 2

def evaluate_decisions(snapshot, config, rng, amplitude):
    """read: 月次の判断用スナップショット / write: なし。
    rng は呼び出し側が渡す複製で、通し番号の更新は呼び出し側が反映する。
    戻り値は (intents, trace)。
    """
    cfg = config
    factions, persons, regions = snapshot["factions"], snapshot["persons"], snapshot["regions"]
    intents, trace = [], []

    for fid in sorted(factions):
        f = factions[fid]
        head = f["head"]
        reason = None
        if not f["exists"]:
            reason = "extinct"
        elif f["status"] != "active":
            reason = f["status"]
        elif head is None or not persons[head]["alive"]:
            reason = "no_living_head"
        elif persons[head].get("minor", False):
            reason = "minor_head"
        elif f["exhaustion"] >= cfg.MAX_EXHAUSTION_FOR_INVASION:
            reason = "exhausted"
        elif f["maintainable_troops"] < cfg.MIN_INVASION_TROOPS:
            reason = "cannot_maintain_army"
        if reason:
            trace.append({"faction": fid, "reason": reason})
            continue

        if persons[head]["active_campaign_id"] is None:
            commander = head
        else:
            free = free_commanders(snapshot, fid)
            if not free:
                trace.append({"faction": fid, "reason": "no_available_commander"})
                continue
            commander = free[0]

        stats = persons[head]["stats"]
        leader_score = (stats["ambition"] * cfg.LEADER_WEIGHT_AMBITION
                        + stats["leadership"] * cfg.LEADER_WEIGHT_LEADERSHIP
                        + stats["intellect"] * cfg.LEADER_WEIGHT_INTELLECT) // 100
        over = faction_total_troops(snapshot, fid) > f["maintainable_troops"]
        penalty = f["exhaustion"] + (cfg.OVER_CAPACITY_SCORE_PENALTY if over else 0)

        candidates, noise_by_target, rng_traces = [], {}, []
        for origin_id in sorted(regions):
            origin = regions[origin_id]
            if origin["controller"] != fid or origin["occupier"] is not None:
                continue
            troops = (origin["mobilizable_troops"] * cfg.COMMIT_RATIO_PERCENT) // 100
            if troops < cfg.MIN_INVASION_TROOPS or origin["supply_stock"] < cfg.MIN_LAUNCH_SUPPLY:
                continue
            supply = min(origin["supply_stock"], max(
                cfg.MIN_LAUNCH_SUPPLY,
                (troops * cfg.SUPPLY_PER_100_TROOPS * cfg.LAUNCH_SUPPLY_MONTHS) // 100,
            ))
            for target_id in sorted(origin["neighbors"]):
                target = regions[target_id]
                holder = target["occupier"] if target["occupier"] is not None else target["controller"]
                if holder == fid or (holder is not None and is_friendly(snapshot, fid, holder)):
                    continue
                if target["occupier"] is not None:
                    visible = snapshot["campaigns"][target["occupying_campaign_id"]]["troops_active"]
                else:
                    visible = target["garrison"]
                if target_id not in noise_by_target:
                    noise = 0
                    if amplitude:
                        roll, rng_trace = rng.roll("decision", f"{fid}:{target_id}")
                        rng_traces.append(rng_trace)
                        noise = ((roll - 500) * amplitude) // 5000
                    noise_by_target[target_id] = noise
                score = ((troops * 100) // max(1, visible + 100) + leader_score - penalty
                         + noise_by_target[target_id])
                candidates.append((-score, target_id, origin_id, troops, supply))

        entry = {"faction": fid, "rng_traces": rng_traces}
        best = min(candidates) if candidates else None
        if best is None:
            entry["reason"] = "no_candidate"
        elif -best[0] < cfg.INVASION_THRESHOLD:
            entry.update(reason="below_threshold", score=-best[0])
        else:
            neg_score, target_id, origin_id, troops, supply = best
            intents.append(InvasionIntent(fid, head, commander, origin_id, target_id,
                                          troops, supply, -neg_score))
            entry.update(reason="invade", score=-neg_score, origin=origin_id, target=target_id)
        trace.append(entry)
    intents.extend(repertoire.evaluate_intents(snapshot, config, rng, amplitude))
    return intents, trace


# ---------------------------------------------------------------- Stage 3

_RESOURCE_FIELDS = {
    "region": ("regions", ("population", "kokudaka", "devastation", "garrison",
                           "mobilizable_troops", "supply_stock")),
    "faction": ("factions", ("treasury_supply", "maintainable_troops", "exhaustion")),
    "campaign": ("campaigns", ("troops_active", "supply_carried")),
}


def apply_interventions(ctx, interventions):
    """read: interventions, state / write: 対象エンティティの指定フィールド。"""
    state = ctx.state
    for iv in interventions:
        if iv["month_index"] != ctx.month_index:
            continue
        kind = iv.get("kind")
        if kind in ("kill_person", "set_stat"):
            pid = iv["person_id"]
            if pid not in state["persons"]:
                raise ValueError(f"unknown person: {pid}")
        if kind == "kill_person":
            if state["persons"][pid]["alive"]:
                kill_person(ctx, pid, None, "intervention")
        elif kind == "set_stat":
            stats = state["persons"][pid]["stats"]
            stat, value = iv["stat"], iv["value"]
            if ((stat not in stats and stat != "loyalty") or not isinstance(value, int) or value < 0
                    or (stat == "loyalty" and value > 100)):
                raise ValueError(f"invalid stat intervention: {iv}")
            record = ctx.emit("intervention", roles={"person": pid})
            record["state_diffs"].append(
                {"path": f"persons.{pid}.stats.{stat}", "before": stats.get(stat), "after": value})
            stats[stat] = value
        elif kind == "set_resource":
            if iv.get("target_type") not in _RESOURCE_FIELDS:
                raise ValueError(f"unknown target_type: {iv.get('target_type')}")
            section, fields = _RESOURCE_FIELDS[iv["target_type"]]
            key, field, value = iv["target_id"], iv["field"], iv["value"]
            if key not in state[section] or field not in fields:
                raise ValueError(f"unknown target or field: {iv}")
            if not isinstance(value, int) or value < 0:
                raise ValueError(f"resource value must be a non-negative integer: {iv}")
            if field in ("devastation", "exhaustion") and value > 100:
                raise ValueError(f"{field} must be <= 100: {iv}")
            if section == "campaigns":
                active = state[section][key]["phase"] in ("marching", "occupying", "retreating")
                if active and field == "troops_active" and value == 0:
                    raise ValueError("an active campaign needs troops_active > 0")
                if not active and value != 0:
                    raise ValueError("a terminal campaign cannot hold forces")
            record = ctx.emit("intervention")
            ctx.set(record["state_diffs"], section, key, field, value)
        elif kind == "set_relation":
            _apply_set_relation(ctx, iv)
        else:
            raise ValueError(f"unknown intervention kind: {kind}")


def _apply_set_relation(ctx, iv):
    factions = ctx.state["factions"]
    between, relation = iv.get("between"), iv.get("relation")
    if not (isinstance(between, (list, tuple)) and len(between) == 2 and between[0] != between[1]
            and all(fid in factions and factions[fid]["exists"] for fid in between)
            and "relation" in iv and (relation is None or relation in VALID_RELATION_KINDS)):
        raise ValueError(f"invalid relation intervention: {iv}")
    a, b = between
    record = ctx.emit("intervention", roles={"factions": sorted(between)})
    repertoire.set_pair_relation(ctx, record["state_diffs"], a, b, relation)
    if relation in FRIENDLY_KINDS:
        repertoire.abort_campaigns_between(ctx, a, b, record["incident_id"])
        repertoire.reconcile_infiltrations(ctx, cause=record["incident_id"])


def kill_person(ctx, pid, cause, reason):
    """死亡を記録する。後始末は resolve_deaths_and_succession が行う。"""
    record = ctx.emit("person_died", roles={"person": pid, "faction": ctx.state["persons"][pid]["faction"]},
                      causal_links=[cause], outcome={"reason": reason})
    ctx.set(record["state_diffs"], "persons", pid, "alive", False)
    ctx.set(record["state_diffs"], "persons", pid, "died_month", ctx.month_index)
    ctx.set(record["state_diffs"], "persons", pid, "death_incident_id", record["incident_id"])
    ctx.pending_deaths.append((pid, record["incident_id"], record))


# ---------------------------------------------------------------- Stage 4

def resolve_deaths_and_succession(ctx):
    """read: persons, factions, regions, campaigns, lineage, births, relations
    write: factions.{head,status,exists,treasury_supply,regency_incident_id,
    extinct_month,extinct_incident_id}, persons.{role,faction,active_campaign_id},
    regions.{controller,occupier,occupying_campaign_id,occupation_months,garrison,
    mobilizable_troops,supply_stock}, campaigns.{phase,troops_active,supply_carried},
    relations
    """
    state = ctx.state
    deaths, ctx.pending_deaths = ctx.pending_deaths, []
    if not deaths:
        return

    for pid, death_id, death_record in deaths:
        is_head = any(f["head"] == pid for f in state["factions"].values())
        ctx.set(death_record["state_diffs"], "persons", pid, "role",
                "former_head" if is_head else "deceased")

    # 継承より先に、死者が指揮する作戦をすべて止める（作戦ID順で入力順に依らない）
    dead_map = {pid: death_id for pid, death_id, _ in deaths}
    for cid, c in active_campaigns(state):
        if c["commander"] in dead_map:
            _abort_campaign(ctx, cid, dead_map[c["commander"]])
    for pid, _, death_record in deaths:
        ctx.set(death_record["state_diffs"], "persons", pid, "active_campaign_id", None)

    targets = {}
    for fid in sorted(state["factions"]):
        f = state["factions"][fid]
        if f["exists"] and f["head"] in dead_map:
            targets[fid] = {"mode": "head_died", "cause_id": dead_map[f["head"]]}
    if targets:
        _resolve_factions(ctx, targets)
    repertoire.reconcile_infiltrations(ctx)


def resolve_births_and_regencies(ctx):
    """read: births, lineage, persons, factions, regions, campaigns, relations
    write: births.*, persons.*, lineage.*, factions.*, regions.*, campaigns.*, relations
    """
    born_this_month = lineage.resolve_births(ctx)
    targets = {
        fid: {"mode": "regency_reeval", "cause_id": None}
        for fid, f in ctx.state["factions"].items()
        if f["exists"] and f["status"] == "regency"
    }
    if targets:
        _resolve_factions(ctx, targets, born_this_month=born_this_month)


def _inc_order(inc_id):
    try:
        parts = inc_id.split("-")
        return (int(parts[1]), int(parts[2]))
    except (AttributeError, IndexError, ValueError):
        return None


def _resolve_factions(ctx, targets, born_this_month=None):
    """対象勢力を 4 段階（判定 → 継承・摂政 → 断絶1段 → 断絶2段）で一括処理する。"""
    state = ctx.state
    fids = sorted(targets)

    # 1. 判定（状態を変えない）
    plans = {}
    for fid in fids:
        f = state["factions"][fid]
        mode = targets[fid]["mode"]
        successor, candidates = lineage.evaluate_heirs(state, fid, ctx.month_index)
        if successor is not None:
            plans[fid] = ("succeed", successor, candidates, None)
            continue
        hs = f["heir_status"]
        if hs in ("partial", "unknown"):
            action = "regency_unknown" if mode == "head_died" else "stay_regency"
            plans[fid] = (action, None, candidates, None)
        else:
            pending = lineage.pregnant_heirs(state, fid, ctx.month_index, ctx.config.GESTATION_MONTHS)
            if pending:
                action = "regency_pending_birth" if mode == "head_died" else "stay_regency"
                plans[fid] = (action, None, candidates, pending)
            else:
                plans[fid] = ("extinct", None, candidates, None)

    # 2. 継承と摂政を sorted(fid) 順に反映
    extinct_fids = []
    for fid in fids:
        action, successor, candidates, pending = plans[fid]
        f = state["factions"][fid]
        mode = targets[fid]["mode"]
        cause_id = targets[fid]["cause_id"]

        if action == "succeed":
            if mode == "head_died":
                roles = {"faction": fid, "predecessor": f["head"], "successor": successor}
                links = [cause_id]
            else:
                roles = {"faction": fid, "predecessor": None, "successor": successor}
                links = []
                if born_this_month and successor in born_this_month:
                    links.append(born_this_month[successor])
                if f.get("regency_incident_id"):
                    links.append(f["regency_incident_id"])
            record = ctx.emit(
                "succession",
                roles=roles,
                causal_links=links,
                outcome={"candidates": candidates},
            )
            diffs = record["state_diffs"]
            ctx.set(diffs, "factions", fid, "head", successor)
            ctx.set(diffs, "factions", fid, "status", "active")
            ctx.set(diffs, "factions", fid, "regency_incident_id", None)
            ctx.set(diffs, "persons", successor, "role", "head")
        elif action == "regency_unknown":
            roles = {"faction": fid, "predecessor": f["head"]}
            record = ctx.emit(
                "succession_unknown",
                roles=roles,
                causal_links=[cause_id],
                outcome={"reason": "heirs_unknown", "candidates": candidates},
            )
            diffs = record["state_diffs"]
            ctx.set(diffs, "factions", fid, "head", None)
            ctx.set(diffs, "factions", fid, "status", "regency")
            ctx.set(diffs, "factions", fid, "regency_incident_id", record["incident_id"])
        elif action == "regency_pending_birth":
            roles = {"faction": fid, "predecessor": f["head"]}
            record = ctx.emit(
                "succession_pending_birth",
                roles=roles,
                causal_links=[cause_id],
                outcome={"pending": pending, "candidates": candidates},
            )
            diffs = record["state_diffs"]
            ctx.set(diffs, "factions", fid, "head", None)
            ctx.set(diffs, "factions", fid, "status", "regency")
            ctx.set(diffs, "factions", fid, "regency_incident_id", record["incident_id"])
        elif action == "extinct":
            extinct_fids.append(fid)

    if not extinct_fids:
        repertoire.reconcile_infiltrations(ctx)
        return

    # 3. 断絶の第 1 段: exists=False、作戦中止、占領解除
    extinct_records = {}
    for fid in extinct_fids:
        f = state["factions"][fid]
        mode = targets[fid]["mode"]
        cause_id = targets[fid]["cause_id"]
        if mode == "head_died":
            roles = {"faction": fid, "predecessor": f["head"]}
            links = [cause_id]
        else:
            roles = {"faction": fid, "predecessor": None}
            regency_id = f.get("regency_incident_id")
            regency_ord = _inc_order(regency_id) if regency_id else None
            links = [regency_id] if regency_id else []
            births = state.get("births") or {}
            for bid in sorted(births):
                b = births[bid]
                cid = b.get("cancel_incident_id")
                if b["status"] == "cancelled" and b.get("heir_to") == fid and cid:
                    cid_ord = _inc_order(cid)
                    if regency_ord is None or cid_ord is None or cid_ord >= regency_ord:
                        if cid not in links:
                            links.append(cid)

        record = ctx.emit("faction_extinct", roles=roles, causal_links=links)
        extinct_records[fid] = record
        diffs = record["state_diffs"]
        ctx.set(diffs, "factions", fid, "exists", False)
        ctx.set(diffs, "factions", fid, "status", "extinct")
        ctx.set(diffs, "factions", fid, "head", None)
        ctx.set(diffs, "factions", fid, "extinct_month", ctx.month_index)
        ctx.set(diffs, "factions", fid, "extinct_incident_id", record["incident_id"])
        ctx.set(diffs, "factions", fid, "regency_incident_id", None)

        abort_cause = cause_id or record["incident_id"]
        for cid, c in active_campaigns(state):
            if c["attacker"] == fid:
                _abort_campaign(ctx, cid, abort_cause)
        for rid in sorted(state["regions"]):
            if state["regions"][rid]["occupier"] == fid:
                _clear_occupation(ctx, diffs, rid)

    # 4. 断絶の第 2 段: 吸収先決定、地域・物資・人物・relations の処分
    for fid in extinct_fids:
        f = state["factions"][fid]
        record = extinct_records[fid]
        diffs = record["state_diffs"]
        candidates = plans[fid][2]
        transfer_cause = targets[fid]["cause_id"] or record["incident_id"]

        absorbed_by = None
        for cand in f.get("absorbers", ()):
            if cand != fid and cand in state["factions"] and state["factions"][cand]["exists"]:
                absorbed_by = cand
                break

        regions_outcome = {}
        for rid in sorted(state["regions"]):
            r = state["regions"][rid]
            if r["controller"] != fid:
                continue
            if r["occupier"] is not None:
                new_owner = r["occupier"]
                # 断絶処理の途中なので、浸透の整合は末尾でまとめて取る
                _transfer_control(ctx, r["occupying_campaign_id"], transfer_cause, reconcile=False)
                regions_outcome[rid] = {"disposition": "occupied", "controller": new_owner}
            elif absorbed_by is not None:
                ctx.set(diffs, "regions", rid, "controller", absorbed_by)
                regions_outcome[rid] = {"disposition": "absorbed", "controller": absorbed_by}
            else:
                _disperse(diffs, "regions", rid, "garrison", r["garrison"])
                _disperse(diffs, "regions", rid, "mobilizable", r["mobilizable_troops"])
                ctx.set(diffs, "regions", rid, "controller", None)
                ctx.set(diffs, "regions", rid, "garrison", 0)
                ctx.set(diffs, "regions", rid, "mobilizable_troops", 0)
                regions_outcome[rid] = {"disposition": "fragmented", "controller": None}

        if absorbed_by is not None:
            treasury = f["treasury_supply"]
            if treasury > 0:
                ctx.set(diffs, "factions", absorbed_by, "treasury_supply",
                        state["factions"][absorbed_by]["treasury_supply"] + treasury)
                ctx.set(diffs, "factions", fid, "treasury_supply", 0)

        for pid in sorted(state["persons"]):
            p = state["persons"][pid]
            if p["alive"] and p["faction"] == fid:
                ctx.set(diffs, "persons", pid, "faction", absorbed_by)
                ctx.set(diffs, "persons", pid, "role", "retainer")
                ctx.set(diffs, "persons", pid, "active_campaign_id", None)

        removed_rels = []
        kept_rels = []
        for rel in state["relations"]:
            if fid in rel["between"]:
                removed_rels.append(dict(rel, between=sorted(rel["between"])))
            else:
                kept_rels.append(rel)
        if removed_rels:
            removed_rels.sort(
                key=lambda rel: json.dumps(rel, sort_keys=True, separators=(",", ":"), ensure_ascii=False))
            state["relations"] = kept_rels
            for rel in removed_rels:
                diffs.append({"path": "relations", "before": rel, "after": None})

        record["outcome"] = {
            "disposition": "absorbed" if absorbed_by is not None else "fragmented",
            "absorbed_by": absorbed_by,
            "regions": regions_outcome,
            "candidates": candidates,
        }

        for pid in sorted(state["persons"]):
            if state["persons"][pid].get("subverted_by") == fid:
                ctx.set(diffs, "persons", pid, "subverted_by", None)

    repertoire.reconcile_infiltrations(ctx)


def _transfer_control(ctx, cid, cause, reconcile=True):
    """占領軍を守備隊にして支配を確定する。旧支配者の兵は離散し、現地の物資は残る。"""
    state = ctx.state
    c = state["campaigns"][cid]
    rid = c["target"]
    r = state["regions"][rid]
    record = ctx.emit(
        "control_changed", campaign_id=cid, region_id=rid,
        roles={"attacker": c["attacker"], "defender": r["controller"], "attacker_commander": c["commander"]},
        causal_links=[cause],
        pre_state_ref={"controller": r["controller"], "occupier": r["occupier"]},
        outcome={"controller": c["attacker"]},
    )
    diffs = record["state_diffs"]
    _disperse(diffs, "regions", rid, "garrison", r["garrison"])
    _disperse(diffs, "regions", rid, "mobilizable", r["mobilizable_troops"])
    ctx.set(diffs, "regions", rid, "mobilizable_troops", 0)
    ctx.set(diffs, "regions", rid, "controller", c["attacker"])
    _clear_occupation(ctx, diffs, rid)
    ctx.set(diffs, "regions", rid, "garrison", c["troops_active"])
    ctx.set(diffs, "regions", rid, "supply_stock", r["supply_stock"] + c["supply_carried"])
    _close_campaign(ctx, diffs, cid, "completed")
    if reconcile:
        repertoire.reconcile_infiltrations(ctx, cause=record["incident_id"])


# ---------------------------------------------------------------- Stage 5

def resolve_conflicts_and_launch(ctx, intents):
    """5a 同盟 → 5b 離反 → 5c 調略 → 5d 浸透 → 5e 侵攻の順に解決する。
    read: intents（全種別の混在リスト）, 現在の状態
    write: relations, persons.*, factions.*, lineage.memberships, infiltrations, regions.*,
    campaigns.*
    """
    def only(cls):
        return [i for i in intents if isinstance(i, cls)]

    invasions = only(InvasionIntent)
    repertoire.resolve_alliances(
        ctx, only(repertoire.AllianceProposalIntent), invasions, only(repertoire.IntrigueIntent))
    repertoire.resolve_defections(ctx, only(repertoire.DefectionIntent))
    repertoire.resolve_intrigues(ctx, only(repertoire.IntrigueIntent))
    repertoire.resolve_infiltrations(ctx, only(repertoire.InfiltrationIntent))
    _launch_invasions(ctx, invasions)


def _launch_invasions(ctx, intents):
    state, cfg = ctx.state, ctx.config
    persons = state["persons"]

    def reject(intent, reason):
        ctx.emit(
            "intent_rejected", region_id=intent.target_region,
            roles={"attacker": intent.attacker_id, "attacker_commander": intent.commander_id},
            outcome={"reason": reason, "origin": intent.origin_region},
        )

    approved = {}  # target -> [campaign_id]
    ordered = sorted(intents, key=lambda i: (-i.priority_score, i.attacker_id,
                                             i.target_region, i.origin_region))
    for intent in ordered:
        fid = intent.attacker_id
        faction = state["factions"][fid]
        head = persons[intent.deciding_head_id]
        commander = persons[intent.commander_id]
        if not (faction["exists"] and faction["status"] == "active" and head["alive"]
                and faction["head"] == intent.deciding_head_id and commander["alive"]):
            reject(intent, "head_or_commander_dead")
            continue
        if commander["faction"] != fid:
            reject(intent, "commander_defected")
            continue

        target = state["regions"][intent.target_region]
        holder = target["occupier"] if target["occupier"] is not None else target["controller"]
        if holder == fid or (holder is not None and is_friendly(state, fid, holder)):
            reject(intent, "target_already_friendly_or_owned")
            continue

        commander_id = intent.commander_id
        if commander.get("minor", False):
            reject(intent, "commander_minor")
            continue
        if (commander["active_campaign_id"] is not None
                or is_active_infiltration_agent(state, commander_id)):
            free = free_commanders(state, fid)
            if not free:
                reject(intent, "no_available_commander")
                continue
            commander_id = free[0]

        cid = f"cmp-{ctx.month_index}-{fid}-{intent.target_region}"
        if cid in state["campaigns"]:
            reject(intent, "duplicate_campaign")
            continue
        origin = state["regions"][intent.origin_region]
        if origin["controller"] != fid or origin["occupier"] is not None:
            reject(intent, "origin_unavailable")
            continue
        troops = min(intent.troops_requested, origin["mobilizable_troops"])
        supply = min(intent.supply_requested, origin["supply_stock"])
        if troops < cfg.MIN_INVASION_TROOPS or supply < cfg.MIN_LAUNCH_SUPPLY:
            reject(intent, "insufficient_resources")
            continue

        record = ctx.emit(
            "invasion_launched", campaign_id=cid, region_id=intent.target_region,
            roles={"attacker": fid, "attacker_commander": commander_id},
            pre_state_ref={"origin": intent.origin_region,
                           "mobilizable_troops": origin["mobilizable_troops"],
                           "supply_stock": origin["supply_stock"]},
            outcome={"troops": troops, "supply": supply},
        )
        diffs = record["state_diffs"]
        ctx.set(diffs, "regions", intent.origin_region, "mobilizable_troops",
                origin["mobilizable_troops"] - troops)
        ctx.set(diffs, "regions", intent.origin_region, "supply_stock", origin["supply_stock"] - supply)
        state["campaigns"][cid] = {
            "attacker": fid,
            "commander": commander_id,
            "origin": intent.origin_region,
            "target": intent.target_region,
            "troops_active": troops,
            "supply_carried": supply,
            "supply_line_ok": True,
            "phase": "marching",
            "contested": False,
            "objective_outcome": None,
            "launch_month": ctx.month_index,
            "last_incident_id": record["incident_id"],
        }
        ctx.set(diffs, "persons", commander_id, "active_campaign_id", cid)
        approved.setdefault(intent.target_region, []).append(cid)

    for target in sorted(approved):
        cids = approved[target]
        if len(cids) < 2:
            continue
        order = _initiative_order(state, cids)
        for cid in order:
            state["campaigns"][cid]["contested"] = True
        ctx.emit(
            "conflict_resolved", region_id=target,
            causal_links=[state["campaigns"][cid]["last_incident_id"] for cid in order],
            outcome={"order": order},
        )


def _initiative_order(state, cids):
    def key(cid):
        c = state["campaigns"][cid]
        stats = state["persons"][c["commander"]]["stats"]
        score = stats["leadership"] + stats["intellect"] + c["troops_active"] // 10
        return (-score, c["attacker"], cid)

    return sorted(cids, key=key)


# ---------------------------------------------------------------- Stage 6

def resolve_campaigns_and_battles(ctx):
    """read: campaigns, regions, factions, persons, relations
    write: campaigns.*, regions.{garrison,mobilizable_troops,supply_stock,occupier,
    occupying_campaign_id,occupation_months,controller,population,devastation},
    persons.{alive,role,faction,active_campaign_id},
    factions.{exhaustion,treasury_supply,head,status,exists}
    """
    state, cfg = ctx.state, ctx.config
    occupying = [cid for cid, c in active_campaigns(state) if c["phase"] == "occupying"]

    # 6a: 撤退の確定
    for cid, c in active_campaigns(state):
        if c["phase"] == "retreating":
            _retreat(ctx, cid, "retreated", c.get("last_incident_id"))

    # 6b: 進軍中の作戦
    by_target = {}
    for cid, c in active_campaigns(state):
        if c["phase"] == "marching":
            by_target.setdefault(c["target"], []).append(cid)
    for cids in sorted(by_target.values(), key=min):
        for cid in _initiative_order(state, cids):
            if state["campaigns"][cid]["phase"] == "marching":
                _resolve_marching(ctx, cid)

    # 6c: 占領の定着
    for cid in occupying:
        c = state["campaigns"][cid]
        if c["phase"] != "occupying":
            continue
        r = state["regions"][c["target"]]
        if r["occupation_months"] + 1 >= cfg.CONSOLIDATION_MONTHS:
            if r["controller"] is not None and is_friendly(state, c["attacker"], r["controller"]):
                _abort_campaign(ctx, cid, c.get("last_incident_id"), "aborted_alliance_formed")
            else:
                _transfer_control(ctx, cid, c.get("last_incident_id"))
        else:
            r["occupation_months"] += 1


def commander_death_risk(state, cfg, region_id, own_faction, own_stats, enemy_stats, initial, lost):
    """敗北した指揮官の戦死危険度（揺らぎ加算前）を整数演算で求める。

    参照する値:
    - 戦場地域の controller・terrain・neighbors
    - 隣接地域の controller・occupier
    - 自軍指揮官の能力（leadership・intellect）と追撃側指揮官の能力（leadership・valor）
    """
    regions = state["regions"]
    target = regions[region_id]
    risk = (lost * 1000) // initial
    pursuit = 100 + (enemy_stats["leadership"] + enemy_stats["valor"]) // 2
    retreat = 100 + (own_stats["leadership"] + own_stats["intellect"]) // 2
    risk = (risk * pursuit) // retreat
    if own_faction is not None and target["controller"] == own_faction:
        risk = (risk * cfg.HOME_REFUGE_PERCENT) // 100
    else:
        risk = (risk * (100 + cfg.TERRAIN_DEFENSE[target["terrain"]])) // 100
    has_route = own_faction is not None and any(
        regions[n]["controller"] == own_faction and regions[n]["occupier"] is None
        for n in target["neighbors"]
    )
    if not has_route:
        risk = (risk * cfg.NO_ROUTE_RISK_PERCENT) // 100
    return risk


def evaluate_commander_casualty(ctx, cid, region_id, pid, own_faction, own_stats, enemy_stats,
                                initial, lost, is_loser, rng_traces):
    """戦闘後の指揮官1名の戦死理由（"wipeout" / "battle" / None）を返す。

    参照する値:
    - 戦場地域の controller・terrain・neighbors
    - 隣接地域の controller・occupier
    - 自軍指揮官の能力（leadership・intellect）と追撃側指揮官の能力（leadership・valor）
    """
    if pid is None:
        return None
    if initial - lost == 0:
        return "wipeout"
    if not is_loser:
        return None
    cfg = ctx.config
    risk = commander_death_risk(
        ctx.state, cfg, region_id, own_faction, own_stats, enemy_stats, initial, lost)
    if ctx.amplitude:
        roll, trace = ctx.rng.roll("battle_casualty", f"{cid}:{pid}")
        rng_traces.append(trace)
        risk += ((500 - roll) * ctx.amplitude) // cfg.CASUALTY_JITTER_DIVISOR
    if risk >= cfg.COMMANDER_DEATH_RISK:
        return "battle"
    return None


def _resolve_marching(ctx, cid):
    state, cfg = ctx.state, ctx.config
    persons = state["persons"]
    c = state["campaigns"][cid]
    attacker = c["attacker"]
    rid = c["target"]
    target = state["regions"][rid]

    holder = target["occupier"] if target["occupier"] is not None else target["controller"]
    if holder == attacker or (holder is not None and is_friendly(state, attacker, holder)):
        _retreat(ctx, cid, "retreated", c.get("last_incident_id"), "aborted_ally_occupied")
        return

    record = ctx.emit("battle", campaign_id=cid, region_id=rid, causal_links=[c.get("last_incident_id")])
    battle_id = record["incident_id"]
    c["last_incident_id"] = battle_id
    diffs = record["state_diffs"]

    # 1. 守備側の特定
    occ_cid = target["occupying_campaign_id"]
    def_commander = None
    if occ_cid is not None:
        occ = state["campaigns"][occ_cid]
        def_faction = target["occupier"]
        def_troops = occ["troops_active"]
        def_commander = occ["commander"]
        def_has_supply = occ["supply_carried"] > 0
    else:
        def_faction = target["controller"]
        if def_faction is not None and target["supply_stock"] > 0 and target["mobilizable_troops"] > 0:
            levy = min(target["mobilizable_troops"] // 2, target["supply_stock"] * cfg.TROOPS_PER_SUPPLY)
            ctx.set(diffs, "regions", rid, "mobilizable_troops", target["mobilizable_troops"] - levy)
            ctx.set(diffs, "regions", rid, "garrison", target["garrison"] + levy)
        def_troops = target["garrison"]
        def_has_supply = target["supply_stock"] > 0
        if def_troops > 0 and def_faction is not None:
            if target["supply_stock"] > 0:
                used = min(target["supply_stock"], max(1, (def_troops * cfg.SUPPLY_PER_100_TROOPS) // 100))
                ctx.set(diffs, "regions", rid, "supply_stock", target["supply_stock"] - used)
            if def_troops >= cfg.MIN_NAMED_DEFENDER_TROOPS:
                free = free_commanders(state, def_faction)
                def_commander = free[0] if free else None

    record["roles"] = {
        "attacker": attacker, "defender": def_faction,
        "attacker_commander": c["commander"], "defender_commander": def_commander,
    }
    record["pre_state_ref"] = {
        "attacker_troops": c["troops_active"], "defender_troops": def_troops,
        "controller": target["controller"], "occupier": target["occupier"],
    }

    # 2. 攻撃側の行軍・戦闘の補給
    need = max(1, (c["troops_active"] * cfg.SUPPLY_PER_100_TROOPS) // 100)
    atk_has_supply = c["supply_carried"] >= need
    ctx.set(diffs, "campaigns", cid, "supply_carried", c["supply_carried"] - need if atk_has_supply else 0)

    # 3-5. 戦闘・損耗・指揮官の生死
    atk_losses = def_losses = 0
    battle_outcome = "attacker_victory"
    defender_remaining = 0
    if def_troops > 0:
        atk_initial = c["troops_active"]
        a = persons[c["commander"]]["stats"]
        d = persons[def_commander]["stats"] if def_commander else cfg.DEFAULT_GARRISON_COMMANDER
        atk_mod = 100 + a["leadership"] + a["valor"] // 2 + a["intellect"] // 2
        if not atk_has_supply:
            atk_mod = (atk_mod * cfg.NO_SUPPLY_POWER_PERCENT) // 100
        def_mod = (100 + d["leadership"] + d["valor"] // 2 + d["intellect"] // 2
                   + cfg.TERRAIN_DEFENSE[target["terrain"]])
        if not def_has_supply:
            def_mod = (def_mod * cfg.NO_SUPPLY_POWER_PERCENT) // 100
        atk_power = max(1, (atk_initial * atk_mod) // 100)
        def_eff = max(1, (def_troops * def_mod) // 100)
        swing = 0
        if ctx.amplitude:
            roll, trace = ctx.rng.roll("battle", cid)
            record["rng_traces"].append(trace)
            swing = ((roll - 500) * ctx.amplitude) // 2500
        atk_eff = max(1, (atk_power * (100 + swing)) // 100)

        if atk_eff > (def_eff * cfg.BATTLE_DECISIVE_RATIO_PERCENT) // 100:
            battle_outcome = "attacker_victory"
        elif def_eff > (atk_eff * cfg.BATTLE_DECISIVE_RATIO_PERCENT) // 100:
            battle_outcome = "defender_victory"
        else:
            battle_outcome = "stalemate"

        def losses(troops, own, enemy):
            permille = (cfg.BASE_LOSS_PERMILLE * enemy) // own
            permille = min(cfg.MAX_LOSS_PERMILLE, max(cfg.MIN_LOSS_PERMILLE, permille))
            return min(troops, max(1, (troops * permille) // 1000))

        atk_losses = losses(atk_initial, atk_eff, def_eff)
        def_losses = losses(def_troops, def_eff, atk_eff)

        origin = state["regions"][c["origin"]]
        ctx.set(diffs, "campaigns", cid, "troops_active", atk_initial - atk_losses)
        ctx.set(diffs, "regions", c["origin"], "population", max(0, origin["population"] - atk_losses))
        if occ_cid is not None:
            home = state["campaigns"][occ_cid]["origin"]
            ctx.set(diffs, "campaigns", occ_cid, "troops_active", def_troops - def_losses)
            ctx.set(diffs, "regions", home, "population",
                    max(0, state["regions"][home]["population"] - def_losses))
        else:
            ctx.set(diffs, "regions", rid, "garrison", def_troops - def_losses)
            ctx.set(diffs, "regions", rid, "population", max(0, target["population"] - def_losses))
        # 敗死の後始末で兵が戻る前の値を、占領判定に使う
        defender_remaining = def_troops - def_losses
        ctx.set(diffs, "regions", rid, "devastation",
                min(100, target["devastation"] + cfg.BATTLE_DEVASTATION))

        gains = {
            "attacker_victory": ((def_faction, cfg.DEFEAT_EXHAUSTION_GAIN),),
            "defender_victory": ((attacker, cfg.DEFEAT_EXHAUSTION_GAIN),),
            "stalemate": ((attacker, cfg.DEFEAT_EXHAUSTION_GAIN // 2),
                          (def_faction, cfg.DEFEAT_EXHAUSTION_GAIN // 2)),
        }[battle_outcome]
        for fid, gain in gains:
            if fid is not None:
                ctx.set(diffs, "factions", fid, "exhaustion",
                        min(100, state["factions"][fid]["exhaustion"] + gain))

        fallen = []
        sides = (
            (c["commander"], attacker, a, d, atk_initial, atk_losses, battle_outcome == "defender_victory"),
            (def_commander, def_faction, d, a, def_troops, def_losses, battle_outcome == "attacker_victory"),
        )
        for pid, own_faction, own_stats, enemy_stats, initial, lost, is_loser in sides:
            reason = evaluate_commander_casualty(
                ctx, cid, rid, pid, own_faction, own_stats, enemy_stats,
                initial, lost, is_loser, record["rng_traces"],
            )
            if reason is not None:
                fallen.append((pid, reason))
        for pid, reason in fallen:
            kill_person(ctx, pid, battle_id, reason)
        if fallen:
            resolve_deaths_and_succession(ctx)

    # 6. 戦略目的の判定（戦闘中の断絶による持ち主変化を反映するため holder を取り直す）
    holder = target["occupier"] if target["occupier"] is not None else target["controller"]
    liberation = target["controller"] == attacker
    if c["phase"] == "aborted":
        objective = "aborted_commander_died"
    elif battle_outcome == "stalemate":
        objective = "stalemate_withdrawal"
    elif battle_outcome == "defender_victory":
        objective = "repulsed"
    elif defender_remaining > cfg.MAX_RESIDUAL_GARRISON_FOR_OCCUPATION:
        objective = "failed_garrison_held"
    elif (c["troops_active"] < cfg.MIN_OCCUPATION_GARRISON
          or c["supply_carried"] < cfg.MIN_OCCUPATION_SUPPLY):
        objective = "failed_insufficient_force_or_supply"
    elif liberation:
        objective = "liberated"
    elif holder is not None and is_friendly(state, attacker, holder):
        objective = "aborted_ally_occupied"
    else:
        objective = "occupied"
    succeeded = objective in ("occupied", "liberated")
    c["objective_outcome"] = objective
    record["outcome"] = {
        "battle_outcome": battle_outcome, "objective_outcome": objective,
        "attacker_losses": atk_losses, "defender_losses": def_losses,
    }

    # 先客の占領軍: 追い落とされたか、守りきれない兵数なら撤退
    if occ_cid is not None and state["campaigns"][occ_cid]["phase"] == "occupying":
        if succeeded or state["campaigns"][occ_cid]["troops_active"] < cfg.MIN_OCCUPATION_GARRISON:
            _clear_occupation(ctx, diffs, rid)
            _retreat(ctx, occ_cid, "retreated", battle_id)

    if objective == "occupied":
        ctx.set(diffs, "regions", rid, "occupier", attacker)
        ctx.set(diffs, "regions", rid, "occupying_campaign_id", cid)
        ctx.set(diffs, "regions", rid, "occupation_months", 1)
        ctx.set(diffs, "campaigns", cid, "phase", "occupying")
        repertoire.reconcile_infiltrations(ctx, cause=battle_id)
    elif objective == "liberated":
        ctx.set(diffs, "regions", rid, "garrison", target["garrison"] + c["troops_active"])
        ctx.set(diffs, "regions", rid, "supply_stock", target["supply_stock"] + c["supply_carried"])
        _close_campaign(ctx, diffs, cid, "completed")
    elif c["phase"] == "marching":
        _retreat(ctx, cid, "retreated", battle_id)
