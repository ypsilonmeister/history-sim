"""系譜（血統・家所属・婚姻関係・幼少・継承資格・出生）と系譜データ合成（DESIGN.md §11-7）。"""
import copy

from ..core import month_index

DEFAULT_HEIR_MEMBERSHIP_KINDS = ("birth", "adoption", "founded")
VALID_MEMBERSHIP_KINDS = ("birth", "adoption", "marriage", "founded")
VALID_HEIR_STATUSES = ("known", "partial", "unknown", "none")


def compute_minor(birth_month, month_idx, adult_age):
    return birth_month is not None and (month_idx - birth_month) < adult_age * 12


def sync_person_minor(person, month_idx, adult_age):
    """birth_month がある人物だけ minor を同期する（未設定ならキーを付けない）。"""
    birth_month = person.get("birth_month")
    if birth_month is not None:
        person["minor"] = compute_minor(birth_month, month_idx, adult_age)


def sync_minors(state, month_idx, adult_age):
    for person in state["persons"].values():
        sync_person_minor(person, month_idx, adult_age)


def in_interval(month_idx, start, end):
    if start is not None and month_idx < start:
        return False
    if end is not None and month_idx > end:
        return False
    return True


def has_house_membership(state, pid, house, kinds, month_idx):
    lineage = state.get("lineage") or {}
    allowed = set(kinds)
    for m in lineage.get("memberships", ()):
        if (m["person"] == pid and m["house"] == house and m["kind"] in allowed
                and in_interval(month_idx, m.get("from"), m.get("to"))):
            return True
    return False


def has_union(state, a, b, month_idx):
    lineage = state.get("lineage") or {}
    pair = {a, b}
    for u in lineage.get("unions", ()):
        if {u["a"], u["b"]} == pair and in_interval(month_idx, u.get("from"), u.get("to")):
            return True
    return False


def person_alive_at(person, month_idx):
    """死亡した月はまだ生存とみなす。開始時点で死亡し died_month がない人物は常に不成立。"""
    if person["alive"]:
        return True
    died_month = person.get("died_month")
    return died_month is not None and died_month >= month_idx


def house_extinction(state, house):
    """house が断絶しているか、断絶月（最大値）、原因 incident_id 列を返す。

    勢力を持たない house は断絶しない。
    """
    members = [
        (fid, f)
        for fid, f in sorted(state["factions"].items())
        if f.get("house") == house
    ]
    if not members or any(f["exists"] for _, f in members):
        return False, None, []
    months = [f.get("extinct_month") for _, f in members if f.get("extinct_month") is not None]
    if not months:
        return True, None, []
    max_month = max(months)
    causal_ids = [
        f["extinct_incident_id"]
        for _, f in members
        if f.get("extinct_month") == max_month and f.get("extinct_incident_id")
    ]
    return True, max_month, causal_ids


def evaluate_heirs(state, fid, month_idx):
    """heirs を順位順に調べ、(最初の適格者 or None, 調べた候補一覧) を返す。"""
    factions = state["factions"]
    persons = state["persons"]
    faction = factions[fid]
    other_heads = {
        f["head"]
        for other_fid, f in factions.items()
        if other_fid != fid and f["exists"] and f["head"] is not None
    }
    house = faction.get("house")
    kinds = faction.get("heir_membership_kinds", DEFAULT_HEIR_MEMBERSHIP_KINDS)

    candidates = []
    for pid in faction.get("heirs", ()):
        person = persons[pid]
        reason = None
        if not person["alive"]:
            reason = "dead"
        elif pid in other_heads:
            reason = "head_elsewhere"
        elif person["faction"] != fid:
            reason = "other_faction"
        elif house is not None and not has_house_membership(state, pid, house, kinds, month_idx):
            reason = "not_in_house"

        if reason is not None:
            candidates.append({"person": pid, "eligible": False, "reason": reason})
        else:
            candidates.append({"person": pid, "eligible": True, "reason": None})
            return pid, candidates
    return None, candidates


def feasible(state, birth, birth_month, gestation_months):
    """出生月 birth_month が成立するか（受胎月 c = birth_month - gestation_months）。"""
    c = birth_month - gestation_months
    persons = state["persons"]
    mother = persons[birth["mother"]]
    father = persons[birth["father"]]
    if not (mother["alive"] and person_alive_at(mother, c)):
        return False
    if not person_alive_at(father, c):
        return False
    if not has_union(state, birth["father"], birth["mother"], c):
        return False
    is_extinct, ext_month, _ = house_extinction(state, birth["house"])
    if is_extinct and (ext_month is None or c > ext_month):
        return False
    return True


def pregnant_heirs(state, fid, month_idx, gestation_months):
    """受胎済みかつ成立可能な heir_to == fid の pending 出生 ID を ID 順で返す。"""
    births = state.get("births") or {}
    found = []
    for child_id in sorted(births):
        b = births[child_id]
        if b["status"] != "pending" or b.get("heir_to") != fid:
            continue
        w_start, w_end = b["window"]
        for cand_month in range(max(month_idx, w_start), w_end + 1):
            if cand_month - gestation_months <= month_idx and feasible(state, b, cand_month, gestation_months):
                found.append(child_id)
                break
    return found


def _cancel_reason_and_links(state, birth, month_idx, gestation_months):
    w_start, w_end = birth["window"]
    remaining = list(range(max(month_idx, w_start), w_end + 1))
    if not remaining:
        return "window_closed", []

    persons = state["persons"]
    mother = persons[birth["mother"]]
    father = persons[birth["father"]]
    is_extinct, ext_month, ext_ids = house_extinction(state, birth["house"])

    parent_fails = [
        not (mother["alive"]
             and person_alive_at(mother, b - gestation_months)
             and person_alive_at(father, b - gestation_months))
        for b in remaining
    ]
    union_fails = [
        not has_union(state, birth["father"], birth["mother"], b - gestation_months)
        for b in remaining
    ]
    house_fails = [
        is_extinct and (ext_month is None or (b - gestation_months) > ext_month)
        for b in remaining
    ]

    def parent_links():
        links = []
        if not mother["alive"] and mother.get("death_incident_id"):
            links.append(mother["death_incident_id"])
        if any(not person_alive_at(father, b - gestation_months) for b in remaining):
            fid_inc = father.get("death_incident_id")
            if fid_inc and fid_inc not in links:
                links.append(fid_inc)
        return links

    for check in (all, any):
        if check(parent_fails):
            return "parent_dead", parent_links()
        if check(union_fails):
            return "union_ended", []
        if check(house_fails):
            return "house_extinct", list(ext_ids)
    return "window_closed", []


def _resolve_birth_faction(state, birth):
    factions = state["factions"]
    persons = state["persons"]

    def existing(fid):
        return fid is not None and fid in factions and factions[fid]["exists"]

    heir_to = birth.get("heir_to")
    if existing(heir_to):
        return heir_to

    house = birth["house"]
    mother_fac = persons[birth["mother"]]["faction"]
    father_fac = persons[birth["father"]]["faction"]
    house_factions = [
        fid for fid in sorted(factions)
        if factions[fid]["exists"] and factions[fid].get("house") == house
    ]
    if house_factions:
        if mother_fac in house_factions:
            return mother_fac
        if father_fac in house_factions:
            return father_fac
        return house_factions[0]

    if existing(mother_fac):
        return mother_fac
    if existing(father_fac):
        return father_fac
    return None


def resolve_births(ctx):
    """pending 出生を ID 順に評価し、生成または中止を行う。

    戻り値は当月生まれた {child_id: incident_id}。
    """
    state = ctx.state
    births = state.get("births")
    if not births:
        return {}

    now = ctx.month_index
    gestation = ctx.config.GESTATION_MONTHS
    born_this_month = {}

    for child_id in sorted(births):
        b = births[child_id]
        if b["status"] != "pending":
            continue
        w_start, w_end = b["window"]
        if w_start <= now <= w_end and feasible(state, b, now, gestation):
            assigned_faction = _resolve_birth_faction(state, b)
            heir_to = b.get("heir_to")
            add_heir = (
                heir_to is not None
                and heir_to in state["factions"]
                and state["factions"][heir_to]["exists"]
            )
            record = ctx.emit(
                "person_born",
                roles={
                    "person": child_id,
                    "father": b["father"],
                    "mother": b["mother"],
                    "faction": assigned_faction,
                },
                outcome={
                    "house": b["house"],
                    "faction": assigned_faction,
                    "heir_to": heir_to if add_heir else None,
                },
            )
            diffs = record["state_diffs"]
            ctx.set(diffs, "births", child_id, "status", "born")

            person = {
                "alive": True,
                "faction": assigned_faction,
                "role": "retainer",
                "active_campaign_id": None,
                "birth_month": now,
                "stats": copy.deepcopy(b["stats"]),
            }
            if b.get("name") is not None:
                person["name"] = b["name"]
            sync_person_minor(person, now, ctx.config.ADULT_AGE)
            state["persons"][child_id] = person
            diffs.append({"path": f"persons.{child_id}", "before": None, "after": copy.deepcopy(person)})

            lin = state.setdefault("lineage", {})
            parentage = lin.setdefault("parentage", {})
            parent_rec = {"father": b["father"], "mother": b["mother"]}
            parentage[child_id] = parent_rec
            diffs.append({
                "path": f"lineage.parentage.{child_id}",
                "before": None,
                "after": dict(parent_rec),
            })

            membership = {
                "person": child_id,
                "house": b["house"],
                "kind": "birth",
                "from": now,
                "to": None,
            }
            lin.setdefault("memberships", []).append(membership)
            diffs.append({"path": "lineage.memberships", "before": None, "after": dict(membership)})

            if add_heir:
                before_heirs = list(state["factions"][heir_to]["heirs"])
                after_heirs = before_heirs + [child_id]
                ctx.set(diffs, "factions", heir_to, "heirs", after_heirs)

            born_this_month[child_id] = record["incident_id"]
            continue

        still_possible = any(
            feasible(state, b, cand_month, gestation)
            for cand_month in range(max(now, w_start), w_end + 1)
        )
        if not still_possible:
            reason, links = _cancel_reason_and_links(state, b, now, gestation)
            record = ctx.emit(
                "birth_cancelled",
                roles={
                    "person": child_id,
                    "father": b["father"],
                    "mother": b["mother"],
                },
                causal_links=links,
                outcome={"reason": reason, "house": b["house"]},
            )
            diffs = record["state_diffs"]
            ctx.set(diffs, "births", child_id, "status", "cancelled")
            ctx.set(diffs, "births", child_id, "cancel_incident_id", record["incident_id"])

    return born_this_month


def _ym_to_index(val):
    if val is None:
        return None
    if isinstance(val, (list, tuple)) and len(val) == 2 and all(isinstance(x, int) for x in val):
        return month_index(val[0], val[1])
    raise ValueError(f"expected [year, month] or null, got: {val!r}")


def apply_genealogy(state, doc):
    """E1 形式の state に系譜データ doc を合成した新しい state を返す。

    source・calendar は合成時に落とす。参照先のない ID は ValueError。
    """
    out = copy.deepcopy(state)
    persons = out["persons"]
    factions = out["factions"]

    for entry in doc.get("persons", ()):
        pid = entry["id"]
        add = entry.get("add")
        if add is not None:
            if pid in persons:
                raise ValueError(f"person already exists: {pid}")
            fac = add.get("faction")
            if fac is not None and fac not in factions:
                raise ValueError(f"unknown faction for added person {pid}: {fac}")
            p = {
                "alive": True,
                "faction": fac,
                "role": add.get("role", "retainer"),
                "active_campaign_id": None,
                "stats": copy.deepcopy(add["stats"]),
            }
            if entry.get("name") is not None:
                p["name"] = entry["name"]
            persons[pid] = p
        else:
            if pid not in persons:
                raise ValueError(f"unknown person: {pid}")
        if entry.get("birth") is not None:
            persons[pid]["birth_month"] = _ym_to_index(entry["birth"])

    for entry in doc.get("factions", ()):
        fid = entry["id"]
        if fid not in factions:
            raise ValueError(f"unknown faction: {fid}")
        f = factions[fid]
        for hid in entry.get("heirs", ()):
            if hid not in persons:
                raise ValueError(f"unknown heir {hid} in faction {fid}")
        for afid in entry.get("absorbers", ()):
            if afid not in factions:
                raise ValueError(f"unknown absorber {afid} in faction {fid}")
        if "heir_status" in entry and entry["heir_status"] not in VALID_HEIR_STATUSES:
            raise ValueError(f"invalid heir_status for {fid}: {entry['heir_status']}")
        if "house" in entry:
            f["house"] = entry["house"]
        if "heirs" in entry:
            f["heirs"] = list(entry["heirs"])
        if "heir_status" in entry:
            f["heir_status"] = entry["heir_status"]
        if "absorbers" in entry:
            f["absorbers"] = list(entry["absorbers"])
        if "heir_membership_kinds" in entry:
            f["heir_membership_kinds"] = list(entry["heir_membership_kinds"])

    lin = out.setdefault("lineage", {"parentage": {}, "memberships": [], "unions": []})
    parentage = lin.setdefault("parentage", {})
    memberships = lin.setdefault("memberships", [])
    unions = lin.setdefault("unions", [])

    for entry in doc.get("parentage", ()):
        child = entry["child"]
        father = entry.get("father")
        mother = entry.get("mother")
        if child not in persons:
            raise ValueError(f"unknown child in parentage: {child}")
        if father is not None and father not in persons:
            raise ValueError(f"unknown father in parentage: {father}")
        if mother is not None and mother not in persons:
            raise ValueError(f"unknown mother in parentage: {mother}")
        parentage[child] = {"father": father, "mother": mother}

    for entry in doc.get("memberships", ()):
        pid = entry["person"]
        if pid not in persons:
            raise ValueError(f"unknown person in membership: {pid}")
        kind = entry["kind"]
        if kind not in VALID_MEMBERSHIP_KINDS:
            raise ValueError(f"invalid membership kind: {kind}")
        memberships.append({
            "person": pid,
            "house": entry["house"],
            "kind": kind,
            "from": _ym_to_index(entry.get("from")),
            "to": _ym_to_index(entry.get("to")),
        })

    for entry in doc.get("unions", ()):
        a, b = entry["a"], entry["b"]
        if a not in persons:
            raise ValueError(f"unknown person in union: {a}")
        if b not in persons:
            raise ValueError(f"unknown person in union: {b}")
        unions.append({
            "a": a,
            "b": b,
            "from": _ym_to_index(entry.get("from")),
            "to": _ym_to_index(entry.get("to")),
        })

    births = out.setdefault("births", {})
    for entry in doc.get("births", ()):
        child = entry["child"]
        if child in persons:
            raise ValueError(f"birth child already in persons: {child}")
        father = entry["father"]
        mother = entry["mother"]
        if father not in persons:
            raise ValueError(f"unknown father in birth {child}: {father}")
        if mother not in persons:
            raise ValueError(f"unknown mother in birth {child}: {mother}")
        heir_to = entry.get("heir_to")
        if heir_to is not None:
            if heir_to not in factions:
                raise ValueError(f"unknown heir_to in birth {child}: {heir_to}")
            f_house = factions[heir_to].get("house")
            if f_house is not None and f_house != entry["house"]:
                raise ValueError(f"birth {child} house {entry['house']} != faction {heir_to} house {f_house}")
        w_start, w_end = entry["window"]
        rec = {
            "status": "pending",
            "father": father,
            "mother": mother,
            "house": entry["house"],
            "window": [_ym_to_index(w_start), _ym_to_index(w_end)],
            "stats": copy.deepcopy(entry["stats"]),
            "heir_to": heir_to,
            "cancel_incident_id": None,
        }
        if entry.get("name") is not None:
            rec["name"] = entry["name"]
        births[child] = rec

    return out
