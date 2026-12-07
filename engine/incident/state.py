"""状態の参照ヘルパ、正規化ハッシュ、不変条件の検査（§11-2, §11-7）。"""
import hashlib
import json

ACTIVE_PHASES = ("marching", "occupying", "retreating")
TERMINAL_PHASES = ("completed", "retreated", "aborted")
FRIENDLY_KINDS = ("alliance", "subordinate", "truce")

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


def free_commanders(state, fid):
    """指揮を取れる成人の生存者を (leadership, valor, intellect) の高い順で返す。"""
    found = [
        pid
        for pid, p in state["persons"].items()
        if (p["alive"] and p["faction"] == fid and p["active_campaign_id"] is None
            and not p.get("minor", False))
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

    for rel in state.get("relations", ()):
        for fid in rel["between"]:
            require(exists(fid), f"relation includes non-existing faction {fid}")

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
