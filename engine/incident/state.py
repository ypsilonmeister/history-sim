"""状態の参照ヘルパ、正規化ハッシュ、不変条件の検査（§11-2, §11-7）。"""
import hashlib
import json

from .lineage import VALID_MEMBERSHIP_KINDS

ACTIVE_PHASES = ("marching", "occupying", "retreating")
TERMINAL_PHASES = ("completed", "retreated", "aborted")
FRIENDLY_KINDS = ("alliance", "subordinate", "truce")
VALID_RELATION_KINDS = ("war", "alliance", "subordinate", "truce", "hostile")
INFILTRATION_PHASES = ("active", "completed", "aborted", "exposed")
NON_AGENT_ROLES = ("head", "de_facto_leader")
DEFAULT_LOYALTY = 80

_DISPLAY_KEYS = ("name", "tuning_note", "provisional_note", "comment")


class InvariantViolationError(Exception):
    pass


def active_campaigns(state):
    """(campaign_id, campaign) を ID 順で返す。"""
    return [(cid, c) for cid, c in sorted(state["campaigns"].items()) if c["phase"] in ACTIVE_PHASES]


def faction_total_troops(state, fid):
    stationed = sum(
        r["garrison"] + r["mobilizable_troops"]
        for r in state["regions"].values()
        if r["controller"] == fid
    )
    field = sum(c["troops_active"] for _, c in active_campaigns(state) if c["attacker"] == fid)
    return stationed + field


def is_friendly(state, a, b):
    return any(
        rel["kind"] in FRIENDLY_KINDS and set(rel["between"]) == {a, b}
        for rel in state["relations"]
    )


def loyalty_of(person):
    return person["stats"].get("loyalty", DEFAULT_LOYALTY)


def is_faction_head(state, pid):
    """role の表記がずれた入力でも当主を当主として扱う。"""
    return (state["persons"][pid]["role"] == "head"
            or any(f["head"] == pid for f in state["factions"].values()))


def active_infiltrations(state):
    """(infiltration_id, infiltration) を ID 順で返す。"""
    return [(iid, i) for iid, i in sorted(state.get("infiltrations", {}).items()) if i["phase"] == "active"]


def is_active_infiltration_agent(state, pid):
    return any(i["agent"] == pid for _, i in active_infiltrations(state))


def free_commanders(state, fid):
    """指揮を取れる成人の生存者を (leadership, valor, intellect) の高い順で返す。"""
    found = [
        pid
        for pid, p in state["persons"].items()
        if (p["alive"] and p["faction"] == fid and p["active_campaign_id"] is None
            and not p.get("minor", False) and not is_active_infiltration_agent(state, pid))
    ]

    def key(pid):
        s = state["persons"][pid]["stats"]
        return (-s["leadership"], -s["valor"], -s["intellect"], pid)

    return sorted(found, key=key)


def _strip(value):
    if isinstance(value, dict):
        return {k: _strip(v) for k, v in value.items() if k not in _DISPLAY_KEYS}
    if isinstance(value, list):
        return [_strip(v) for v in value]
    return value


def canonical_state_hash(state):
    data = _strip(state)
    relations = [dict(rel, between=sorted(rel["between"])) for rel in data.get("relations", [])]
    data["relations"] = sorted(relations, key=lambda r: json.dumps(r, sort_keys=True))
    for region in data.get("regions", {}).values():
        region["neighbors"] = sorted(region["neighbors"])
    if "lineage" in data and isinstance(data["lineage"], dict):
        lin = data["lineage"]
        if "unions" in lin:
            unions = [
                dict(u, a=min(u["a"], u["b"]), b=max(u["a"], u["b"]))
                for u in lin["unions"]
            ]
            lin["unions"] = sorted(unions, key=lambda u: json.dumps(u, sort_keys=True, ensure_ascii=False))
        if "memberships" in lin:
            lin["memberships"] = sorted(
                lin["memberships"],
                key=lambda m: json.dumps(m, sort_keys=True, ensure_ascii=False),
            )
    text = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def validate_invariants(state):
    factions = state["factions"]
    persons = state["persons"]
    regions = state["regions"]
    campaigns = state["campaigns"]

    def require(ok, message):
        if not ok:
            raise InvariantViolationError(message)

    def exists(fid):
        return fid in factions and factions[fid]["exists"]

    for rid, r in regions.items():
        for field in ("population", "kokudaka", "devastation", "garrison",
                      "mobilizable_troops", "supply_stock", "occupation_months"):
            require(r[field] >= 0, f"negative regions.{rid}.{field}")
        require(r["devastation"] <= 100, f"regions.{rid}.devastation > 100")
        for field in ("controller", "occupier"):
            require(r[field] is None or exists(r[field]), f"regions.{rid}.{field} is not an existing faction")
        cid = r["occupying_campaign_id"]
        require((r["occupier"] is None) == (cid is None), f"regions.{rid} occupier/campaign mismatch")
        if r["occupier"] is None:
            require(r["occupation_months"] == 0, f"regions.{rid} occupation_months without occupier")
        else:
            c = campaigns.get(cid)
            require(
                c is not None and c["phase"] == "occupying" and c["attacker"] == r["occupier"]
                and c["target"] == rid and r["occupation_months"] >= 1,
                f"regions.{rid} occupation is inconsistent",
            )

    for fid, f in factions.items():
        for field in ("treasury_supply", "maintainable_troops", "exhaustion"):
            require(f[field] >= 0, f"negative factions.{fid}.{field}")
        require(f["exhaustion"] <= 100, f"factions.{fid}.exhaustion > 100")
        head = f["head"]
        if head is not None:
            require(head in persons, f"factions.{fid} head {head} not in persons")
            require(persons[head]["alive"], f"factions.{fid} has a dead head")
            require(persons[head]["faction"] == fid, f"factions.{fid} head {head} of another faction")
        for hid in f.get("heirs", ()):
            require(hid in persons, f"factions.{fid} heir {hid} not in persons")
        if not f["exists"]:
            require(f["status"] == "extinct" and head is None, f"factions.{fid} extinct but has status/head")

    for cid, c in campaigns.items():
        require(c["troops_active"] >= 0 and c["supply_carried"] >= 0, f"negative campaign {cid}")
        if c["phase"] in ACTIVE_PHASES:
            commander = persons[c["commander"]]
            require(c["troops_active"] > 0, f"active campaign {cid} has no troops")
            require(exists(c["attacker"]), f"active campaign {cid} of a non-existing faction")
            require(commander["alive"], f"active campaign {cid} has a dead commander")
            require(not commander.get("minor", False), f"active campaign {cid} has a minor commander")
            require(commander["faction"] == c["attacker"], f"campaign {cid} commander of another faction")
            require(commander["active_campaign_id"] == cid, f"campaign {cid} commander link broken")
            if c["phase"] == "occupying":
                require(regions[c["target"]]["occupying_campaign_id"] == cid, f"campaign {cid} holds no region")
        else:
            require(c["phase"] in TERMINAL_PHASES, f"campaign {cid} unknown phase")
            require(c["troops_active"] == 0 and c["supply_carried"] == 0, f"terminal campaign {cid} holds forces")

    for pid, p in persons.items():
        if p["alive"] and p["faction"] is not None:
            require(exists(p["faction"]), f"living person {pid} belongs to non-existing faction {p['faction']}")
        cid = p["active_campaign_id"]
        if cid is not None:
            require(p["alive"], f"dead person {pid} is on a campaign")
            c = campaigns.get(cid)
            require(
                c is not None and c["phase"] in ACTIVE_PHASES and c["commander"] == pid,
                f"persons.{pid}.active_campaign_id is stale",
            )

    pairs = set()
    for rel in state.get("relations", ()):
        for fid in rel["between"]:
            require(exists(fid), f"relation includes non-existing faction {fid}")
        pair = frozenset(rel["between"])
        require(len(pair) == 2, f"relation is not between two factions: {rel['between']}")
        require(pair not in pairs, f"duplicate relation for {sorted(pair)}")
        pairs.add(pair)

    for pid, p in persons.items():
        require(0 <= loyalty_of(p) <= 100, f"persons.{pid} loyalty out of range")
        by = p.get("subverted_by")
        require(by is None or exists(by), f"persons.{pid}.subverted_by is not an existing faction")

    agents = set()
    for iid, i in state.get("infiltrations", {}).items():
        require(i["phase"] in INFILTRATION_PHASES, f"infiltration {iid} unknown phase")
        require(0 <= i["progress"] <= 100 and i["months_active"] >= 0, f"infiltration {iid} out of range")
        if i["phase"] != "active":
            continue
        actor, agent = i["actor"], i["agent"]
        require(exists(actor), f"infiltration {iid} of a non-existing faction")
        require(i["target_region"] in regions, f"infiltration {iid} unknown region")
        region = regions[i["target_region"]]
        holder = region["controller"]
        require(holder != actor, f"infiltration {iid} targets its own region")
        require(i["target_faction"] == holder, f"infiltration {iid} target_faction is stale")
        for other in (holder, region["occupier"]):
            require(other is None or not is_friendly(state, actor, other),
                    f"infiltration {iid} targets a friendly faction")
        require(agent in persons, f"infiltration {iid} unknown agent")
        p = persons[agent]
        require(p["alive"] and not p.get("minor", False) and p["faction"] == actor
                and p["role"] not in NON_AGENT_ROLES and not is_faction_head(state, agent)
                and p["active_campaign_id"] is None,
                f"infiltration {iid} has an unavailable agent")
        require(agent not in agents, f"agent {agent} holds two infiltrations")
        agents.add(agent)

    for m in (state.get("lineage") or {}).get("memberships", ()):
        require(m["kind"] in VALID_MEMBERSHIP_KINDS, f"invalid membership kind: {m['kind']}")
        start, end = m.get("from"), m.get("to")
        require(start is None or end is None or start <= end, f"membership of {m['person']} ends before start")

    for bid, b in state.get("births", {}).items():
        if b["status"] == "pending":
            require(bid not in persons, f"pending birth {bid} already exists in persons")

    parentage = (state.get("lineage") or {}).get("parentage") or {}
    color = {}

    def check_cycle(node):
        color[node] = 1
        entry = parentage.get(node)
        if entry:
            for field in ("father", "mother"):
                parent = entry.get(field)
                if parent is not None:
                    require(color.get(parent) != 1, f"lineage cycle involving {parent}")
                    if color.get(parent, 0) == 0 and parent in parentage:
                        check_cycle(parent)
        color[node] = 2

    for child in sorted(parentage):
        if color.get(child, 0) == 0:
            check_cycle(child)
