"""作戦と占領の後始末。processes と repertoire の双方が使う。"""


def _disperse(diffs, section, key, label, amount):
    if amount:
        diffs.append({"path": f"{section}.{key}.dispersed_{label}", "before": 0, "after": amount})


def _clear_occupation(ctx, diffs, rid):
    ctx.set(diffs, "regions", rid, "occupier", None)
    ctx.set(diffs, "regions", rid, "occupying_campaign_id", None)
    ctx.set(diffs, "regions", rid, "occupation_months", 0)


def _close_campaign(ctx, diffs, cid, phase):
    c = ctx.state["campaigns"][cid]
    ctx.set(diffs, "campaigns", cid, "troops_active", 0)
    ctx.set(diffs, "campaigns", cid, "supply_carried", 0)
    ctx.set(diffs, "campaigns", cid, "phase", phase)
    if ctx.state["persons"][c["commander"]]["active_campaign_id"] == cid:
        ctx.set(diffs, "persons", c["commander"], "active_campaign_id", None)


def return_campaign_forces(ctx, diffs, cid, phase, exclude_region=None):
    """3段階の帰還先: 出撃元 → 自領（ID順で最初） → 離散。作戦を phase で閉じる。"""
    state = ctx.state
    c = state["campaigns"][cid]
    fid = c["attacker"]
    alive = state["factions"][fid]["exists"]
    home = None
    if alive:
        for rid in [c["origin"]] + sorted(state["regions"]):
            r = state["regions"][rid]
            if rid != exclude_region and r["controller"] == fid and r["occupier"] is None:
                home = rid
                break
    if home is not None:
        r = state["regions"][home]
        ctx.set(diffs, "regions", home, "mobilizable_troops", r["mobilizable_troops"] + c["troops_active"])
        ctx.set(diffs, "regions", home, "supply_stock", r["supply_stock"] + c["supply_carried"])
    else:
        _disperse(diffs, "campaigns", cid, "troops", c["troops_active"])
        _disperse(diffs, "campaigns", cid, "supply", c["supply_carried"])
        if alive:
            f = state["factions"][fid]
            ctx.set(diffs, "factions", fid, "treasury_supply", f["treasury_supply"] + c["supply_carried"])
    _close_campaign(ctx, diffs, cid, phase)


def _abort_campaign(ctx, cid, cause, objective="aborted_commander_died", exclude_region=None):
    c = ctx.state["campaigns"][cid]
    held = c["phase"] == "occupying" and ctx.state["regions"][c["target"]]["occupying_campaign_id"] == cid
    c["objective_outcome"] = objective
    record = ctx.emit(
        "retreat", campaign_id=cid, region_id=c["target"],
        roles={"attacker": c["attacker"], "attacker_commander": c["commander"]},
        causal_links=[cause],
        pre_state_ref={"attacker_troops": c["troops_active"]},
        outcome={"phase": "aborted", "objective_outcome": c["objective_outcome"]},
    )
    if held:
        _clear_occupation(ctx, record["state_diffs"], c["target"])
    return_campaign_forces(ctx, record["state_diffs"], cid, "aborted", exclude_region)
