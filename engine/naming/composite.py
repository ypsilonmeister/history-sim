"""有向の causal_links（後続 -> 原因）による単発／複合候補の組み立て。

campaign_id だけでは連結しない（同じ作戦の別の戦いの死を誤帰属させないため）。
"""


def precision_of(incident):
    return (incident.get("date") or {}).get("precision")


def month_resolved(incident):
    """月が確定しているか。年精度は代表月が入っていても未確定。"""
    return (isinstance(incident.get("month_index"), int)
            and precision_of(incident) not in ("year", "unknown"))


def clearly_outside_chain(primary, dependent, max_chain_months):
    if not (month_resolved(primary) and month_resolved(dependent)):
        return False
    return not 0 <= dependent["month_index"] - primary["month_index"] <= max_chain_months


def trace_causes(incident, by_id, primary_kind, max_depth):
    """原因方向へ辿る。主イベントに達した経路はそこで打ち切る（通り抜け禁止）。

    戻り値は (到達した主イベント ID の集合, 欠測・断絶を示すフィールド名の列)。
    """
    reached, broken = set(), []
    seen = {incident["incident_id"]}
    frontier = [incident]
    for _ in range(max_depth):
        following = []
        for node in frontier:
            links = node.get("causal_links")
            if links is None:
                broken.append(f"causal_links:{node['incident_id']}")
                continue
            for link in links:
                if link in seen:
                    continue
                seen.add(link)
                cause = by_id.get(link)
                if cause is None:
                    broken.append(f"dangling_causal_link:{link}")
                elif cause.get("kind") == primary_kind:
                    reached.add(link)
                else:
                    following.append(cause)
        frontier = following
    return reached, sorted(broken)


def build_candidates(pattern, incidents, by_id):
    """(主インシデント, 従属インシデントの列) を主インシデント ID 順で返す。"""
    primaries = sorted((i for i in incidents if i.get("kind") == pattern.primary_kind),
                       key=lambda i: i["incident_id"])
    attached = {p["incident_id"]: [] for p in primaries}
    chain = pattern.composite_chain
    if chain is not None:
        for event in sorted(incidents, key=lambda i: i["incident_id"]):
            if event.get("kind") not in chain.chain_kinds:
                continue
            reached, _ = trace_causes(event, by_id, pattern.primary_kind, chain.max_causal_depth)
            for primary_id in reached:
                if not clearly_outside_chain(by_id[primary_id], event, chain.max_chain_months):
                    attached[primary_id].append(event)
    return [(p, tuple(attached[p["incident_id"]])) for p in primaries]
