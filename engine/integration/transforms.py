"""固有名・年に依存した特別扱いがないことを調べる対照変換（DESIGN.md §11-6、T12）。

匿名化は元 ID の辞書順を保つ全単射にする（同点処理が ID 順のため）。
"""
import copy
import re

DISPLAY_KEYS = ("name", "tuning_note", "provisional_note", "comment")
_PREFIXES = {"factions": "fac", "persons": "per", "regions": "reg", "houses": "hou"}


def strip_display(value):
    if isinstance(value, dict):
        return {k: strip_display(v) for k, v in value.items() if k not in DISPLAY_KEYS}
    if isinstance(value, list):
        return [strip_display(v) for v in value]
    return value


def _houses(world):
    lineage = world.get("lineage") or {}
    found = [f.get("house") for f in world["factions"].values()]
    found += [m["house"] for m in lineage.get("memberships", ())]
    found += [b.get("house") for b in (world.get("births") or {}).values()]
    return {h for h in found if h is not None}


def _campaign_ids(world, maps):
    """事前配置の作戦 ID。実行時の形式なら写像後の ID で組み直し、それ以外も順序を保つ。"""
    renamed = {}
    for number, cid in enumerate(sorted(world.get("campaigns") or {}), 1):
        c = world["campaigns"][cid]
        if cid == f"cmp-{c.get('launch_month')}-{c['attacker']}-{c['target']}":
            renamed[cid] = (f"cmp-{c['launch_month']}-{maps['factions'][c['attacker']]}"
                            f"-{maps['regions'][c['target']]}")
        else:
            # 実行時に生成される "cmp-" 形式との前後関係を保つ接頭辞を選ぶ
            sep = "+" if cid < "cmp-" else "-0000-" if cid.startswith("cmp-") else "~"
            renamed[cid] = f"cmp{sep}{number:04d}"
    return renamed


def anonymized_world(world, interventions=None):
    """(匿名化した世界, {種類: {元ID: 新ID}}, 変換した介入) を返す。入力は変更しない。"""
    out = strip_display(copy.deepcopy(world))
    ids = {
        "factions": set(world["factions"]),
        "persons": set(world["persons"]) | set(world.get("births") or {}),
        "regions": set(world["regions"]),
        "houses": _houses(world),
    }
    maps = {kind: {old: f"{_PREFIXES[kind]}_{i:04d}" for i, old in enumerate(sorted(found), 1)}
            for kind, found in ids.items()}
    maps["campaigns"] = _campaign_ids(world, maps)

    def sub(kind, value):
        return None if value is None else maps[kind][value]

    def fields(record, kind, *keys):
        for key in keys:
            if key in record:
                record[key] = sub(kind, record[key])

    def rekey(kind, table):
        return {maps[kind][k]: v for k, v in table.items()}

    out["meta"] = {"anonymized": True}
    for f in out["factions"].values():
        fields(f, "persons", "head")
        fields(f, "houses", "house")
        for key, kind in (("heirs", "persons"), ("absorbers", "factions")):
            if key in f:
                f[key] = [sub(kind, v) for v in f[key]]
    for p in out["persons"].values():
        fields(p, "factions", "faction")
        fields(p, "campaigns", "active_campaign_id")
    for r in out["regions"].values():
        r["neighbors"] = [sub("regions", n) for n in r["neighbors"]]
        fields(r, "factions", "controller", "occupier")
        fields(r, "campaigns", "occupying_campaign_id")
    for rel in out["relations"]:
        rel["between"] = [sub("factions", f) for f in rel["between"]]
    for c in out["campaigns"].values():
        fields(c, "factions", "attacker")
        fields(c, "persons", "commander")
        fields(c, "regions", "origin", "target")
    lineage = out.get("lineage") or {}
    for m in lineage.get("memberships", ()):
        fields(m, "persons", "person")
        fields(m, "houses", "house")
    for u in lineage.get("unions", ()):
        fields(u, "persons", "a", "b")
    if "parentage" in lineage:
        for entry in lineage["parentage"].values():
            fields(entry, "persons", "father", "mother")
        lineage["parentage"] = rekey("persons", lineage["parentage"])
    if "births" in out:
        for b in out["births"].values():
            fields(b, "persons", "father", "mother")
            fields(b, "factions", "heir_to")
            fields(b, "houses", "house")
        out["births"] = rekey("persons", out["births"])
    for kind in ("factions", "persons", "regions", "campaigns"):
        out[kind] = rekey(kind, out[kind])

    converted = copy.deepcopy(interventions or [])
    for iv in converted:
        fields(iv, "persons", "person_id")
        if "target_id" in iv:
            fields(iv, iv["target_type"] + "s", "target_id")
    return out, maps, converted


def restore_ids(value, maps):
    """匿名世界の出力（複合 ID や差分パスを含む）を元の ID へ戻す。"""
    inverse = {new: old for table in maps.values() for old, new in table.items()}
    ordered = sorted(inverse, key=len, reverse=True)
    pattern = re.compile("|".join(re.escape(k) for k in ordered))

    def walk(v):
        if isinstance(v, dict):
            return {walk(k): walk(x) for k, x in v.items()}
        if isinstance(v, (list, tuple)):
            return [walk(x) for x in v]
        if isinstance(v, str):
            # 事前配置の作戦 ID は丸ごと一致で先に戻す
            return inverse[v] if v in inverse else pattern.sub(lambda m: inverse[m.group()], v)
        return v

    return walk(value)


def _shift(value, offset):
    return None if value is None else value + offset


def time_shifted_world(world, year_offset=100, interventions=None):
    """絶対月の欄をすべて平行移動する。(世界, 介入) を返す。occupation_months は期間なので動かさない。"""
    out = copy.deepcopy(world)
    offset = year_offset * 12
    for key in ("start", "end"):
        out["period"][key] = [out["period"][key][0] + year_offset, out["period"][key][1]]
    lineage = out.get("lineage") or {}
    for records, keys in (
        (out["persons"].values(), ("birth_month", "died_month")),
        (lineage.get("memberships", ()), ("from", "to")),
        (lineage.get("unions", ()), ("from", "to")),
        (out["factions"].values(), ("extinct_month",)),
        (out["campaigns"].values(), ("launch_month",)),
    ):
        for record in records:
            for key in keys:
                if key in record:
                    record[key] = _shift(record[key], offset)
    for birth in (out.get("births") or {}).values():
        birth["window"] = [_shift(m, offset) for m in birth["window"]]
    converted = copy.deepcopy(interventions or [])
    for iv in converted:
        iv["month_index"] += offset
    return out, converted


_MONTH_KEYS = ("month_index", "birth_month", "died_month", "extinct_month", "launch_month",
               "from", "to")


def restore_months(value, year_offset=100):
    """年号シフト世界の出力（年代記・状態）の絶対月を元へ戻す。"""
    offset = -year_offset * 12

    def walk(v):
        if isinstance(v, dict):
            out = {walk(k): walk(x) for k, x in v.items()}
            for key in _MONTH_KEYS:
                if isinstance(out.get(key), int):
                    out[key] += offset
            if "period" in out:
                out["period"] = {k: [y - year_offset, m] for k, (y, m) in out["period"].items()}
            if "window" in out:
                out["window"] = [m + offset for m in out["window"]]
            path = out.get("path")
            if isinstance(path, str) and path.rsplit(".", 1)[-1] in _MONTH_KEYS:
                for key in ("before", "after"):
                    out[key] = _shift(out[key], offset)
            return out
        if isinstance(v, (list, tuple)):
            return [walk(x) for x in v]
        if isinstance(v, str):
            return re.sub(r"\b(inc|cmp)-(\d+)-",
                          lambda m: f"{m[1]}-{int(m[2]) + offset}-", v)
        return v

    return walk(value)
