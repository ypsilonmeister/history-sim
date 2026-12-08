"""E4 の行動レパートリー: 調略・離反・同盟打診・浸透。

evaluate_intents は月初スナップショットを読むだけで、書き込みは resolve_* が最新状態を
再検証してから行う（§11-5）。数値はすべて IncidentConfig の仮値。
"""
from dataclasses import dataclass

from .forces import _abort_campaign, _clear_occupation, _close_campaign, _disperse
from .state import (NON_AGENT_ROLES, active_campaigns, active_infiltrations, faction_total_troops,
                    is_active_infiltration_agent, is_faction_head, is_friendly, loyalty_of)

ENEMY_KINDS = ("war", "hostile")
# 同盟の評価式の加減点
COMMON_ENEMY_BONUS = 40
ADJACENT_THREAT_BONUS = 20
HOSTILE_PENALTY = 50


@dataclass(frozen=True)
class AllianceProposalIntent:
    proposer_id: str
    deciding_head_id: str
    target_id: str
    priority_score: int


@dataclass(frozen=True)
class DefectionIntent:
    person_id: str
    origin_faction_id: str
    mode: str  # "switch_faction" | "independence"
    target_faction_id: str  # 独立では None
    priority_score: int


@dataclass(frozen=True)
class IntrigueIntent:
    actor_id: str
    deciding_head_id: str
    target_kind: str  # "person" | "region"
    target_id: str
    priority_score: int


@dataclass(frozen=True)
class InfiltrationIntent:
    actor_id: str
    deciding_head_id: str
    agent_id: str
    target_region: str
    priority_score: int


# ---------------------------------------------------------------- 共通ヘルパ

def _rng_delta(rng, amplitude, purpose, scope_id, divisor, traces=None):
    if not amplitude:
        return 0
    roll, trace = rng.roll(purpose, scope_id)
    if traces is not None:
        traces.append(trace)
    return ((roll - 500) * amplitude) // divisor


def _head_stat(cfg, state, fid, stat):
    """無主地・摂政中・当主死亡では代替値を返す。"""
    if fid is not None and fid in state["factions"]:
        head = state["factions"][fid]["head"]
        if head is not None and state["persons"][head]["alive"]:
            return state["persons"][head]["stats"][stat]
    return cfg.REGENCY_DEFAULT_STAT


def _relation_kind(state, a, b):
    for rel in state["relations"]:
        if set(rel["between"]) == {a, b}:
            return rel["kind"]
    return None


def is_hostile(state, a, b):
    return _relation_kind(state, a, b) == "hostile"


def set_pair_relation(ctx, diffs, a, b, kind):
    """ペア {a, b} の関係を kind の 1 件に置き換える（None なら削除）。"""
    state = ctx.state
    pair = {a, b}
    old = [rel for rel in state["relations"] if set(rel["between"]) == pair]
    if [rel["kind"] for rel in old] == ([] if kind is None else [kind]):
        return
    new = None if kind is None else {"between": sorted(pair), "kind": kind}
    state["relations"] = [rel for rel in state["relations"] if set(rel["between"]) != pair]
    if new is not None:
        state["relations"].append(new)
    before = dict(old[0], between=sorted(pair)) if old else None
    diffs.append({"path": "relations", "before": before, "after": dict(new) if new else None})


def _campaigns_between(state, a, b):
    """相手の支配・占領地域へ向けて進軍中または占領中の作戦 ID。"""
    found = []
    for cid, c in active_campaigns(state):
        if c["phase"] == "retreating" or c["attacker"] not in (a, b):
            continue
        other = b if c["attacker"] == a else a
        r = state["regions"][c["target"]]
        if other in (r["controller"], r["occupier"]):
            found.append(cid)
    return found


def has_active_hostile_campaign(state, a, b):
    return bool(_campaigns_between(state, a, b))


def abort_campaigns_between(ctx, a, b, cause):
    for cid in _campaigns_between(ctx.state, a, b):
        _abort_campaign(ctx, cid, cause, "aborted_alliance_formed")


def _can_act(state, fid):
    """勢力が自分の意思で動ける: 存続・active・成人の当主が生存。"""
    f = state["factions"][fid]
    if not (f["exists"] and f["status"] == "active" and f["head"] is not None):
        return False
    head = state["persons"][f["head"]]
    return head["alive"] and not head.get("minor", False)


def _adjacent_to_own(state, fid, rid):
    return any(
        r["controller"] == fid and r["occupier"] is None and rid in r["neighbors"]
        for r in state["regions"].values()
    )


def _is_free_agent(state, pid, fid):
    p = state["persons"][pid]
    return (p["alive"] and p["faction"] == fid and not p.get("minor", False)
            and p["role"] not in NON_AGENT_ROLES and not is_faction_head(state, pid)
            and p["active_campaign_id"] is None and not is_active_infiltration_agent(state, pid))


def _set_loyalty(ctx, diffs, pid, value):
    stats = ctx.state["persons"][pid]["stats"]
    before = stats.get("loyalty")
    if before != value:
        stats["loyalty"] = value
        diffs.append({"path": f"persons.{pid}.stats.loyalty", "before": before, "after": value})


def _reject(ctx, kind, reason, roles, region_id=None):
    ctx.emit("intent_rejected", region_id=region_id, roles=roles,
             outcome={"kind": kind, "reason": reason})


# ---------------------------------------------------------------- 浸透の整合

def _infiltration_abort_reason(state, i):
    actor, agent, rid = i["actor"], i["agent"], i["target_region"]
    p = state["persons"][agent]
    if not state["factions"][actor]["exists"]:
        return "actor_extinct"
    if not p["alive"]:
        return "agent_dead"
    if p["faction"] != actor:
        return "agent_defected"
    if p["role"] in NON_AGENT_ROLES or is_faction_head(state, agent):
        return "agent_became_head"
    if p["active_campaign_id"] is not None or p.get("minor", False):
        return "agent_unavailable"
    r = state["regions"][rid]
    if r["controller"] == actor:
        return "target_owned"
    if r["controller"] is not None and is_friendly(state, actor, r["controller"]):
        return "allied_with_target"
    if r["occupier"] is not None and is_friendly(state, actor, r["occupier"]):
        return "occupied_by_ally"
    if not _adjacent_to_own(state, actor, rid):
        return "not_adjacent"
    return None


def _abort_infiltration(ctx, iid, reason, cause=None):
    i = ctx.state["infiltrations"][iid]
    record = ctx.emit(
        "infiltration_aborted", region_id=i["target_region"],
        roles={"actor": i["actor"], "agent": i["agent"], "target_faction": i["target_faction"]},
        causal_links=[cause, i.get("last_incident_id")],
        outcome={"infiltration_id": iid, "reason": reason, "progress": i["progress"]},
    )
    ctx.set(record["state_diffs"], "infiltrations", iid, "phase", "aborted")
    ctx.set(record["state_diffs"], "infiltrations", iid, "last_incident_id", record["incident_id"])


def reconcile_infiltrations(ctx, cause=None):
    """支配・関係・人物の変化を進行中の浸透へ反映する。何度呼んでもよい。"""
    state = ctx.state
    for iid, i in active_infiltrations(state):
        reason = _infiltration_abort_reason(state, i)
        if reason:
            death = state["persons"][i["agent"]].get("death_incident_id") if reason == "agent_dead" else None
            _abort_infiltration(ctx, iid, reason, cause or death)
            continue
        holder = state["regions"][i["target_region"]]["controller"]
        if holder != i["target_faction"]:
            record = ctx.emit(
                "infiltration_retargeted", region_id=i["target_region"],
                roles={"actor": i["actor"], "agent": i["agent"], "target_faction": holder},
                causal_links=[cause, i.get("last_incident_id")],
                outcome={"infiltration_id": iid},
            )
            diffs = record["state_diffs"]
            ctx.set(diffs, "infiltrations", iid, "target_faction", holder)
            ctx.set(diffs, "infiltrations", iid, "progress", i["progress"] // 2)
            ctx.set(diffs, "infiltrations", iid, "last_incident_id", record["incident_id"])


def advance_infiltration_upkeep(ctx):
    """read: infiltrations, factions / write: factions.treasury_supply, infiltrations.phase"""
    cost = ctx.config.INFILTRATION_MONTHLY_SUPPLY
    for iid, i in active_infiltrations(ctx.state):
        faction = ctx.state["factions"][i["actor"]]
        if faction["treasury_supply"] >= cost:
            faction["treasury_supply"] -= cost
        else:
            _abort_infiltration(ctx, iid, "insufficient_supply")


# ---------------------------------------------------------------- Stage 2

def evaluate_intents(snapshot, cfg, rng, amplitude):
    """read: 月次の判断用スナップショット / write: なし。"""
    intents = []
    for fid in sorted(snapshot["factions"]):
        if _can_act(snapshot, fid):
            intents.extend(filter(None, (
                _propose_alliance(snapshot, cfg, rng, amplitude, fid),
                _plan_intrigue(snapshot, cfg, rng, amplitude, fid),
                _plan_infiltration(snapshot, cfg, rng, amplitude, fid),
            )))
    for pid in sorted(snapshot["persons"]):
        intent = _plan_defection(snapshot, cfg, pid)
        if intent:
            intents.append(intent)
    return intents


def _enemies(state, fid):
    return {
        other for other, f in state["factions"].items()
        if other != fid and f["exists"] and _relation_kind(state, fid, other) in ENEMY_KINDS
    }


def _strategic_motives(state, a, b):
    """a から見た (b との共通の強敵がいる, 隣接する敵の合計が自軍を上回る)。"""
    own = faction_total_troops(state, a)
    enemies = _enemies(state, a)
    common = any(faction_total_troops(state, e) > own for e in enemies & _enemies(state, b) - {a, b})
    regions = state["regions"]
    adjacent = {
        regions[n]["controller"]
        for r in regions.values() if r["controller"] == a
        for n in r["neighbors"]
    } & enemies
    return common, sum(faction_total_troops(state, e) for e in adjacent) > own


def _alliance_score(state, cfg, a, b):
    common, adjacent = _strategic_motives(state, a, b)
    return (_head_stat(cfg, state, a, "politics")
            + (COMMON_ENEMY_BONUS if common else 0)
            + (ADJACENT_THREAT_BONUS if adjacent else 0)
            - _head_stat(cfg, state, a, "ambition") // 4
            - (HOSTILE_PENALTY if is_hostile(state, a, b) else 0))


def _propose_alliance(state, cfg, rng, amplitude, a):
    candidates = []
    for b in sorted(state["factions"]):
        if (b == a or not _can_act(state, b) or is_friendly(state, a, b)
                or _relation_kind(state, a, b) == "war" or has_active_hostile_campaign(state, a, b)
                or not any(_strategic_motives(state, a, b))):
            continue
        score = (_alliance_score(state, cfg, a, b)
                 + _rng_delta(rng, amplitude, "alliance_decision", f"{a}:{b}", 5000))
        candidates.append((-score, b))
    if not candidates or -min(candidates)[0] < cfg.ALLIANCE_PROPOSE_THRESHOLD:
        return None
    score, b = min(candidates)
    return AllianceProposalIntent(a, state["factions"][a]["head"], b, -score)


def _plan_intrigue(state, cfg, rng, amplitude, actor):
    faction = state["factions"][actor]
    if (faction["treasury_supply"] < cfg.INTRIGUE_MIN_TREASURY
            or faction["exhaustion"] >= cfg.MAX_EXHAUSTION_FOR_COVERT):
        return None
    intellect = _head_stat(cfg, state, actor, "intellect")
    candidates = []

    def consider(kind, target_id, base):
        score = base + _rng_delta(rng, amplitude, "intrigue_decision", f"{actor}:{kind}:{target_id}", 5000)
        candidates.append((-score, kind, target_id))

    for pid in sorted(state["persons"]):
        p = state["persons"][pid]
        if (_intrigue_person_ok(state, actor, pid)
                and loyalty_of(p) <= cfg.INTRIGUE_MAX_TARGET_LOYALTY):
            consider("person", pid,
                     intellect + (cfg.INTRIGUE_MAX_TARGET_LOYALTY - loyalty_of(p)) * 2
                     - p["stats"]["intellect"] // 2
                     - _head_stat(cfg, state, p["faction"], "intellect") // 2)
    for rid in sorted({i["target_region"] for _, i in active_infiltrations(state) if i["actor"] == actor}):
        if _intrigue_region_ok(state, actor, rid):
            r = state["regions"][rid]
            consider("region", rid,
                     intellect + r["devastation"] + 30
                     - _head_stat(cfg, state, r["controller"], "intellect") // 2)

    if not candidates or -min(candidates)[0] < cfg.INTRIGUE_THRESHOLD:
        return None
    score, kind, target_id = min(candidates)
    return IntrigueIntent(actor, faction["head"], kind, target_id, -score)


def _intrigue_person_ok(state, actor, pid):
    p = state["persons"][pid]
    fid = p["faction"]
    return (p["alive"] and not p.get("minor", False) and not is_faction_head(state, pid)
            and fid is not None and fid != actor and state["factions"][fid]["exists"]
            and not is_friendly(state, actor, fid))


def _intrigue_region_ok(state, actor, rid):
    r = state["regions"][rid]
    holder = r["controller"]
    return (holder != actor and r["occupier"] is None
            and (holder is None or not is_friendly(state, actor, holder))
            and any(i["actor"] == actor and i["target_region"] == rid
                    for _, i in active_infiltrations(state)))


def _plan_infiltration(state, cfg, rng, amplitude, actor):
    faction = state["factions"][actor]
    if (faction["exhaustion"] >= cfg.MAX_EXHAUSTION_FOR_COVERT
            or faction["treasury_supply"] < cfg.INFILTRATION_MIN_TREASURY):
        return None
    persons = state["persons"]
    agents = [
        (-p["stats"]["intellect"], -p["stats"]["politics"], pid)
        for pid, p in persons.items()
        if _is_free_agent(state, pid, actor)
        and p["stats"]["intellect"] >= cfg.INFILTRATION_MIN_AGENT_INTELLECT
    ]
    if not agents:
        return None
    agent = min(agents)[2]
    base = (persons[agent]["stats"]["intellect"]
            + _head_stat(cfg, state, actor, "intellect") // 2
            + _head_stat(cfg, state, actor, "politics") // 2)

    candidates = []
    for rid in sorted(state["regions"]):
        if _infiltration_target_problem(state, actor, rid):
            continue
        r = state["regions"][rid]
        score = (base - _head_stat(cfg, state, r["controller"], "intellect") // 2
                 - r["garrison"] // 10 + r["devastation"] // 2
                 + _rng_delta(rng, amplitude, "infiltration_decision", f"{actor}:{rid}", 5000))
        candidates.append((-score, rid))
    if not candidates or -min(candidates)[0] < cfg.INFILTRATION_THRESHOLD:
        return None
    score, rid = min(candidates)
    return InfiltrationIntent(actor, faction["head"], agent, rid, -score)


def _infiltration_target_problem(state, actor, rid):
    r = state["regions"][rid]
    holder = r["controller"]
    if holder == actor:
        return "target_owned"
    if holder is not None and is_friendly(state, actor, holder):
        return "target_friendly"
    if r["occupier"] is not None:
        return "target_occupied"
    if not _adjacent_to_own(state, actor, rid):
        return "not_adjacent"
    if any(i["actor"] == actor and i["target_region"] == rid for _, i in active_infiltrations(state)):
        return "duplicate_infiltration"
    return None


def _free_regions(state, fid):
    return [rid for rid, r in sorted(state["regions"].items())
            if r["controller"] == fid and r["occupier"] is None]


def _independence_region(state, fid):
    """本拠（石高最大）を除き、守備隊・石高の多い順で 1 地域。2 地域未満なら None。"""
    regions = state["regions"]
    owned = _free_regions(state, fid)
    if len(owned) < 2:
        return None
    capital = min(owned, key=lambda rid: (-regions[rid]["kokudaka"], rid))
    return min((rid for rid in owned if rid != capital),
               key=lambda rid: (-regions[rid]["garrison"], -regions[rid]["kokudaka"], rid))


def _switch_target(state, pid, origin):
    factions, regions = state["factions"], state["regions"]
    candidates = [fid for fid, f in factions.items()
                  if fid != origin and f["exists"] and f["status"] == "active"]
    if not candidates:
        return None
    subverter = state["persons"][pid].get("subverted_by")
    if subverter in candidates:
        return subverter
    neighbors = {
        regions[n]["controller"]
        for r in regions.values() if r["controller"] == origin
        for n in r["neighbors"]
    }
    pool = [fid for fid in candidates if fid in neighbors] or candidates
    return min(pool, key=lambda fid: (-faction_total_troops(state, fid), fid))


def _defector_ok(state, cfg, pid):
    p = state["persons"][pid]
    return (p["alive"] and not p.get("minor", False) and not is_faction_head(state, pid)
            and p["faction"] is not None and state["factions"][p["faction"]]["exists"]
            and loyalty_of(p) <= cfg.DEFECTION_LOYALTY_THRESHOLD)


def _plan_defection(state, cfg, pid):
    if not _defector_ok(state, cfg, pid):
        return None
    p = state["persons"][pid]
    origin, ambition = p["faction"], p["stats"]["ambition"]
    urgency = (cfg.DEFECTION_LOYALTY_THRESHOLD - loyalty_of(p)) * 2 + ambition
    if ambition >= cfg.INDEPENDENCE_MIN_AMBITION and _independence_region(state, origin):
        return DefectionIntent(pid, origin, "independence", None, urgency)
    target = _switch_target(state, pid, origin)
    if target is None:
        return None
    return DefectionIntent(pid, origin, "switch_faction", target, urgency)


# ---------------------------------------------------------------- Stage 5a: 同盟

def resolve_alliances(ctx, proposals, invasions, intrigues):
    """read: intents, factions, persons, regions, campaigns, relations
    write: relations, campaigns（撤収）, infiltrations（中断）
    """
    state, cfg = ctx.state, ctx.config
    pairs, stale = {}, {}
    for p in proposals:
        # 打診した当主が死亡・交代していれば、その提案は無効
        valid = (_can_act(state, p.proposer_id)
                 and state["factions"][p.proposer_id]["head"] == p.deciding_head_id)
        (pairs if valid else stale).setdefault(tuple(sorted((p.proposer_id, p.target_id))), []).append(p)
    # 有効な提案が一つも無い組は、拒否の記録だけ残す
    lapsed = {pair for pair in stale if pair not in pairs}
    pairs.update((pair, stale[pair]) for pair in lapsed)

    # 同月の敵対行動。この段階では支配・所属はまだ変わっていない
    aggression = set()
    for i in invasions:
        r = state["regions"][i.target_region]
        aggression.update(frozenset((i.attacker_id, f)) for f in (r["controller"], r["occupier"]))
    for i in intrigues:
        section, field = ("persons", "faction") if i.target_kind == "person" else ("regions", "controller")
        aggression.add(frozenset((i.actor_id, state[section][i.target_id][field])))

    for pair in sorted(pairs, key=lambda k: (-max(p.priority_score for p in pairs[k]), k)):
        a, b = pair
        if is_friendly(state, a, b):
            continue
        proposers = sorted({p.proposer_id for p in pairs[pair]})
        acceptors = sorted({p.target_id for p in pairs[pair]})
        traces = []
        score = reason = None
        if _relation_kind(state, a, b) == "war":
            reason = "at_war"
        elif frozenset(pair) in aggression:
            reason = "conflicting_hostile_action"
        elif not all(_can_act(state, fid) for fid in acceptors):
            reason = "target_incapacitated"
        elif pair in lapsed:
            reason = "proposer_incapacitated"
        else:
            score = min(_alliance_score(state, cfg, fid, b if fid == a else a) for fid in acceptors)
            score += _rng_delta(ctx.rng, ctx.amplitude, "alliance_response",
                                f"{a}:{b}:{ctx.month_index}", 2500, traces)
            if score < cfg.ALLIANCE_ACCEPT_THRESHOLD:
                reason = "target_refused"

        record = ctx.emit(
            "alliance_rejected" if reason else "alliance_formed",
            roles={"factions": list(pair), "proposers": proposers},
            outcome={"reason": reason, "accept_score": score},
        )
        record["rng_traces"].extend(traces)
        if reason is None:
            set_pair_relation(ctx, record["state_diffs"], a, b, "alliance")
            abort_campaigns_between(ctx, a, b, record["incident_id"])
            reconcile_infiltrations(ctx, cause=record["incident_id"])


# ---------------------------------------------------------------- Stage 5b: 離反

def resolve_defections(ctx, intents):
    """read: intents, persons, factions, regions, campaigns, lineage
    write: persons, factions, regions, campaigns, relations, lineage.memberships, infiltrations
    """
    state, cfg = ctx.state, ctx.config
    for intent in sorted(intents, key=lambda i: (-i.priority_score, i.person_id)):
        pid, origin = intent.person_id, intent.origin_faction_id
        independence = intent.mode == "independence"
        roles = {"person": pid, "faction": origin, "target_faction": intent.target_faction_id}
        region_id = _independence_region(state, origin) if independence else None
        if not (_defector_ok(state, cfg, pid) and state["persons"][pid]["faction"] == origin):
            _reject(ctx, "defection", "person_unavailable", roles)
            continue
        if independence:
            if region_id is None or f"fac_ind_{pid}" in state["factions"]:
                _reject(ctx, "defection", "independence_unavailable", roles)
                continue
        else:
            target = state["factions"][intent.target_faction_id]
            if not (target["exists"] and target["status"] == "active"):
                _reject(ctx, "defection", "target_unavailable", roles)
                continue

        p = state["persons"][pid]
        traces = []
        margin = ((cfg.DEFECTION_LOYALTY_THRESHOLD - loyalty_of(p)) * 2 + p["stats"]["ambition"]
                  - _head_stat(cfg, state, origin, "politics")
                  + _rng_delta(ctx.rng, ctx.amplitude, "defection", f"{pid}:{ctx.month_index}", 2500, traces))
        success = margin >= cfg.DEFECTION_SUCCESS_MARGIN
        record = ctx.emit(
            "defection_succeeded" if success else "defection_failed",
            region_id=region_id, roles=roles,
            outcome={"mode": intent.mode, "margin": margin},
        )
        record["rng_traces"].extend(traces)
        diffs = record["state_diffs"]
        if not success:
            ctx.set(diffs, "factions", origin, "exhaustion",
                    min(100, state["factions"][origin]["exhaustion"] + cfg.DEFECTION_FAILED_EXHAUSTION_GAIN))
            continue

        if p["active_campaign_id"] is not None:
            # 独立する地域へは帰還させない（兵力・物資は元勢力に残る）
            _abort_campaign(ctx, p["active_campaign_id"], record["incident_id"],
                            "aborted_commander_defected", exclude_region=region_id)
        if independence:
            _found_faction(ctx, diffs, pid, origin, region_id)
            record["roles"]["target_faction"] = f"fac_ind_{pid}"
        else:
            _move_person(ctx, diffs, pid, origin, intent.target_faction_id, "retainer")
            _set_loyalty(ctx, diffs, pid, cfg.DEFECTION_NEW_LOYALTY)
        reconcile_infiltrations(ctx, cause=record["incident_id"])


def _move_person(ctx, diffs, pid, origin, new_faction, role):
    """所属を移し、元の家の家所属を前月で閉じる。血統（parentage）は変えない。"""
    state = ctx.state
    house = state["factions"][origin].get("house")
    lin = state.get("lineage") or {}
    if house is not None and lin.get("memberships"):
        kept = []
        for m in lin["memberships"]:
            if (m["person"] == pid and m["house"] == house
                    and (m.get("to") is None or m["to"] >= ctx.month_index)):
                before = dict(m)
                # 当月以降に始まる所属は取り消す
                if m.get("from") is not None and m["from"] >= ctx.month_index:
                    diffs.append({"path": "lineage.memberships", "before": before, "after": None})
                    continue
                m["to"] = ctx.month_index - 1
                diffs.append({"path": "lineage.memberships", "before": before, "after": dict(m)})
            kept.append(m)
        lin["memberships"] = kept
    ctx.set(diffs, "persons", pid, "faction", new_faction)
    ctx.set(diffs, "persons", pid, "role", role)
    ctx.set(diffs, "persons", pid, "subverted_by", None)


def _found_faction(ctx, diffs, pid, origin, rid):
    """独立。兵力と物資は元勢力から移すだけで、新しくは作らない（§11-2）。"""
    state, cfg = ctx.state, ctx.config
    new_fid, new_house = f"fac_ind_{pid}", f"house_ind_{pid}"
    persons, regions = state["persons"], state["regions"]
    r = regions[rid]

    def birth_order(child):
        month = persons[child].get("birth_month")
        return (month is None, month or 0, child)

    children = sorted(
        (child for child, parents in (state.get("lineage") or {}).get("parentage", {}).items()
         if pid in (parents.get("father"), parents.get("mother"))
         and persons[child]["alive"] and persons[child]["faction"] == origin
         and not is_faction_head(state, child) and persons[child]["active_campaign_id"] is None
         and not is_active_infiltration_agent(state, child)),
        key=birth_order,
    )

    transfer = (state["factions"][origin]["treasury_supply"] * cfg.INDEPENDENCE_TREASURY_SHARE_PERCENT) // 100
    ctx.set(diffs, "factions", origin, "treasury_supply",
            state["factions"][origin]["treasury_supply"] - transfer)

    kept = (r["garrison"] * cfg.INDEPENDENCE_GARRISON_KEEP_PERCENT) // 100
    retreating = r["garrison"] - kept + r["mobilizable_troops"]
    refuge = next((n for n in sorted(r["neighbors"])
                   if regions[n]["controller"] == origin and regions[n]["occupier"] is None), None)
    if refuge is not None:
        ctx.set(diffs, "regions", refuge, "garrison", regions[refuge]["garrison"] + r["garrison"] - kept)
        ctx.set(diffs, "regions", refuge, "mobilizable_troops",
                regions[refuge]["mobilizable_troops"] + r["mobilizable_troops"])
    else:
        _disperse(diffs, "regions", rid, "troops", retreating)

    pop_ceiling = (r["population"] * cfg.MOBILIZATION_RATE_PERMILLE * (100 - r["devastation"])) // 100000
    faction = {
        "exists": True, "status": "active", "head": pid, "house": new_house,
        "heir_status": "partial" if children else "none", "heirs": children,
        "treasury_supply": transfer,
        "maintainable_troops": min(pop_ceiling, r["supply_stock"] * cfg.TROOPS_PER_SUPPLY_UPKEEP),
        "exhaustion": 0,
    }
    state["factions"][new_fid] = faction
    diffs.append({"path": f"factions.{new_fid}", "before": None, "after": dict(faction, heirs=list(children))})
    ctx.set(diffs, "regions", rid, "controller", new_fid)
    ctx.set(diffs, "regions", rid, "garrison", kept)
    ctx.set(diffs, "regions", rid, "mobilizable_troops", 0)

    if state.get("lineage") is None:
        state["lineage"] = {"parentage": {}, "memberships": [], "unions": []}
    lin = state["lineage"]
    for member, role in [(pid, "head")] + [(child, "retainer") for child in children]:
        _move_person(ctx, diffs, member, origin, new_fid, role)
        membership = {"person": member, "house": new_house, "kind": "founded",
                      "from": ctx.month_index, "to": None}
        lin.setdefault("memberships", []).append(membership)
        diffs.append({"path": "lineage.memberships", "before": None, "after": dict(membership)})
    _set_loyalty(ctx, diffs, pid, 100)
    set_pair_relation(ctx, diffs, new_fid, origin, "hostile")


# ---------------------------------------------------------------- Stage 5c: 調略

def resolve_intrigues(ctx, intents):
    """read: intents, factions, persons, regions, relations, infiltrations
    write: factions.{treasury_supply,exhaustion}, persons.{stats.loyalty,subverted_by},
    regions.garrison, relations, infiltrations.progress
    """
    state, cfg = ctx.state, ctx.config
    order = sorted(intents, key=lambda i: (-i.priority_score, i.actor_id, i.target_kind, i.target_id))
    for intent in order:
        actor, kind, target_id = intent.actor_id, intent.target_kind, intent.target_id
        on_person = kind == "person"
        region_id = None if on_person else target_id
        roles = {"actor": actor, "target_kind": kind, "target": target_id}
        faction = state["factions"][actor]
        reason = None
        if not (_can_act(state, actor) and faction["head"] == intent.deciding_head_id):
            reason = "actor_unavailable"
        elif faction["treasury_supply"] < cfg.INTRIGUE_SUPPLY_COST:
            reason = "insufficient_supply"
        elif not (_intrigue_person_ok if on_person else _intrigue_region_ok)(state, actor, target_id):
            reason = "target_unavailable"
        if reason:
            _reject(ctx, "intrigue", reason, roles, region_id)
            continue

        target = state["persons" if on_person else "regions"][target_id]
        target_faction = target["faction" if on_person else "controller"]
        head_intellect = _head_stat(cfg, state, target_faction, "intellect")
        if on_person:
            defense = (loyalty_of(target) + target["stats"]["intellect"] + head_intellect) // 3
        else:
            defense = (head_intellect + min(100, target["garrison"] // 5)) // 2
        traces = []
        margin = (_head_stat(cfg, state, actor, "intellect") - defense
                  + _rng_delta(ctx.rng, ctx.amplitude, "intrigue",
                               f"{actor}:{kind}:{target_id}:{ctx.month_index}", 2500, traces))
        if margin >= cfg.INTRIGUE_SUCCESS_MARGIN:
            result = "intrigue_succeeded"
        elif margin >= cfg.INTRIGUE_EXPOSE_MARGIN:
            result = "intrigue_failed"
        else:
            result = "intrigue_exposed"
        record = ctx.emit(result, region_id=region_id, roles=dict(roles, target_faction=target_faction),
                          outcome={"margin": margin})
        record["rng_traces"].extend(traces)
        diffs = record["state_diffs"]
        ctx.set(diffs, "factions", actor, "treasury_supply",
                faction["treasury_supply"] - cfg.INTRIGUE_SUPPLY_COST)

        if result == "intrigue_succeeded":
            if on_person:
                _set_loyalty(ctx, diffs, target_id, max(0, loyalty_of(target) - cfg.INTRIGUE_LOYALTY_DROP))
                ctx.set(diffs, "persons", target_id, "subverted_by", actor)
            else:
                for iid, i in active_infiltrations(state):
                    if i["actor"] == actor and i["target_region"] == target_id:
                        ctx.set(diffs, "infiltrations", iid, "progress",
                                min(100, i["progress"] + cfg.INTRIGUE_INFILTRATION_BOOST))
                dropped = min(target["garrison"], cfg.INTRIGUE_GARRISON_DROP)
                _disperse(diffs, "regions", target_id, "garrison", dropped)
                ctx.set(diffs, "regions", target_id, "garrison", target["garrison"] - dropped)
        elif result == "intrigue_exposed":
            if target_faction is not None and _relation_kind(state, actor, target_faction) != "war":
                set_pair_relation(ctx, diffs, actor, target_faction, "hostile")
            if on_person:
                _set_loyalty(ctx, diffs, target_id,
                             min(100, loyalty_of(target) + cfg.INTRIGUE_EXPOSED_LOYALTY_GAIN))
            ctx.set(diffs, "factions", actor, "exhaustion",
                    min(100, faction["exhaustion"] + cfg.INTRIGUE_EXPOSED_EXHAUSTION_GAIN))


# ---------------------------------------------------------------- Stage 5d: 浸透

def resolve_infiltrations(ctx, intents):
    """既存の浸透の進捗 → 完了による支配移譲 → 新規開始。
    write: infiltrations, factions.treasury_supply, regions, campaigns, relations
    """
    reconcile_infiltrations(ctx)
    for iid, _ in active_infiltrations(ctx.state):
        _advance_infiltration(ctx, iid)
    _complete_infiltrations(ctx)
    order = sorted(intents, key=lambda i: (-i.priority_score, i.actor_id, i.target_region))
    for intent in order:
        _start_infiltration(ctx, intent)


def _advance_infiltration(ctx, iid):
    state, cfg = ctx.state, ctx.config
    i = state["infiltrations"][iid]
    actor, target_faction = i["actor"], i["target_faction"]
    agent = state["persons"][i["agent"]]["stats"]["intellect"]
    defense = _head_stat(cfg, state, target_faction, "intellect")
    traces = []
    scope = f"{iid}:{ctx.month_index}"
    rng_delta = _rng_delta(ctx.rng, ctx.amplitude, "infiltration_progress", scope, 2500, traces)
    expose_delta = _rng_delta(ctx.rng, ctx.amplitude, "infiltration_expose", scope, 2500, traces)
    delta = max(0, cfg.INFILTRATION_BASE_PROGRESS + (agent - defense) // 2 + rng_delta)
    expose_score = defense - agent + expose_delta
    if expose_score >= cfg.INFILTRATION_EXPOSE_THRESHOLD:
        result = "infiltration_exposed"
    elif delta == 0:
        result = "infiltration_stalled"
    else:
        result = "infiltration_progressed"

    record = ctx.emit(
        result, region_id=i["target_region"],
        roles={"actor": actor, "agent": i["agent"], "target_faction": target_faction},
        causal_links=[i.get("last_incident_id")],
        outcome={"infiltration_id": iid, "delta": delta, "expose_score": expose_score},
    )
    record["rng_traces"].extend(traces)
    diffs = record["state_diffs"]
    ctx.set(diffs, "infiltrations", iid, "last_incident_id", record["incident_id"])
    if result == "infiltration_exposed":
        ctx.set(diffs, "infiltrations", iid, "phase", "exposed")
        if target_faction is not None and _relation_kind(state, actor, target_faction) != "war":
            set_pair_relation(ctx, diffs, actor, target_faction, "hostile")
        return
    ctx.set(diffs, "infiltrations", iid, "months_active", i["months_active"] + 1)
    if result == "infiltration_progressed":
        ctx.set(diffs, "infiltrations", iid, "progress", min(100, i["progress"] + delta))
    record["outcome"]["progress"] = i["progress"]


def _complete_infiltrations(ctx):
    state = ctx.state

    def rank(item):
        iid, i = item
        return (-i["progress"], -state["persons"][i["agent"]]["stats"]["intellect"], i["actor"], iid)

    done = [item for item in active_infiltrations(state) if item[1]["progress"] >= 100]
    for rid in sorted({i["target_region"] for _, i in done}):
        # 前の完了で中断・巻き戻しされた分は外す
        ready = [(iid, i) for iid, i in done
                 if i["target_region"] == rid and i["phase"] == "active" and i["progress"] >= 100]
        if ready:
            _complete_infiltration(ctx, min(ready, key=rank)[0])


def _complete_infiltration(ctx, iid):
    state, cfg = ctx.state, ctx.config
    i = state["infiltrations"][iid]
    actor, rid = i["actor"], i["target_region"]
    r = state["regions"][rid]
    roles = {"actor": actor, "agent": i["agent"], "target_faction": r["controller"]}
    completed = ctx.emit(
        "infiltration_completed", region_id=rid, roles=roles,
        causal_links=[i.get("last_incident_id")], outcome={"infiltration_id": iid},
    )
    ctx.set(completed["state_diffs"], "infiltrations", iid, "phase", "completed")
    ctx.set(completed["state_diffs"], "infiltrations", iid, "last_incident_id", completed["incident_id"])

    record = ctx.emit(
        "control_changed", region_id=rid,
        roles={"attacker": actor, "defender": r["controller"]},
        causal_links=[completed["incident_id"]],
        pre_state_ref={"controller": r["controller"], "occupier": r["occupier"]},
        outcome={"controller": actor},
    )
    diffs = record["state_diffs"]
    occupier, occ_cid = r["occupier"], r["occupying_campaign_id"]
    if occupier is not None and occupier != actor:
        _abort_campaign(ctx, occ_cid, record["incident_id"], "aborted_control_changed")

    defected = (r["garrison"] * cfg.INFILTRATION_DEFECT_GARRISON_PERCENT) // 100
    _disperse(diffs, "regions", rid, "garrison", r["garrison"] - defected)
    _disperse(diffs, "regions", rid, "mobilizable", r["mobilizable_troops"])
    ctx.set(diffs, "regions", rid, "mobilizable_troops", 0)
    ctx.set(diffs, "regions", rid, "controller", actor)
    if occupier == actor:
        # 自軍の占領は定着させ、占領軍と携行物資を合流させる
        c = state["campaigns"][occ_cid]
        record["campaign_id"] = occ_cid
        defected += c["troops_active"]
        ctx.set(diffs, "regions", rid, "supply_stock", r["supply_stock"] + c["supply_carried"])
        _clear_occupation(ctx, diffs, rid)
        _close_campaign(ctx, diffs, occ_cid, "completed")
    ctx.set(diffs, "regions", rid, "garrison", defected)
    reconcile_infiltrations(ctx, cause=record["incident_id"])


def _start_infiltration(ctx, intent):
    state, cfg = ctx.state, ctx.config
    actor, agent, rid = intent.actor_id, intent.agent_id, intent.target_region
    faction = state["factions"][actor]
    roles = {"actor": actor, "agent": agent}
    if not (_can_act(state, actor) and faction["head"] == intent.deciding_head_id):
        reason = "actor_unavailable"
    elif not _is_free_agent(state, agent, actor):
        reason = "agent_unavailable"
    elif faction["treasury_supply"] < cfg.INFILTRATION_LAUNCH_SUPPLY:
        reason = "insufficient_supply"
    else:
        reason = _infiltration_target_problem(state, actor, rid)
    if reason:
        _reject(ctx, "infiltration", reason, roles, rid)
        return

    iid = f"inf-{ctx.month_index}-{actor}-{rid}"
    target_faction = state["regions"][rid]["controller"]
    record = ctx.emit(
        "infiltration_started", region_id=rid,
        roles=dict(roles, target_faction=target_faction), outcome={"infiltration_id": iid},
    )
    diffs = record["state_diffs"]
    ctx.set(diffs, "factions", actor, "treasury_supply",
            faction["treasury_supply"] - cfg.INFILTRATION_LAUNCH_SUPPLY)
    entry = {
        "actor": actor, "target_region": rid, "target_faction": target_faction, "agent": agent,
        "progress": 0, "phase": "active", "start_month": ctx.month_index, "months_active": 0,
        "last_incident_id": record["incident_id"],
    }
    state.setdefault("infiltrations", {})[iid] = entry
    diffs.append({"path": f"infiltrations.{iid}", "before": None, "after": dict(entry)})
