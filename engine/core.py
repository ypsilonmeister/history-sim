"""歴史シミュレーション コア（設計 DESIGN.md v0.8 / S0 + S1 準拠）。

- 状態はパイロット JSON 形式（persons/factions/regions/relations/flags/quantities/generic_state）
- 前提条件は hard のみ発火を妨げ、factor は寄与として記録する（v0.8）。
  factor の不成立は、判定ありイベントの反転確率を押し上げる（v0.8 の
  「発火のしやすさに効く」の実装）。振幅0では反転しない
- 代替発火（DESIGN 3-3）: hard 前提が崩れたとき、fallbacks を定義順に試し、
  最初に hard 前提が成立した代替形を発火させ outcome="fallback" と代替形 id を残す
- 汎用イベント生成（DESIGN 4-4）: 月次ループの生成フェーズでテンプレートから生成。
  史実イベントが消滅した月には消滅イベント id と当事者の関係を1要素スロットで接続する。
  効果は generic_state のみに限定し、史実イベントが読む状態への書き込みは IsolationError にする
- 状態量の引き戻し（DESIGN 3-1）: 進行フェーズで毎月、連続量 quantities を史実推移へ
  機構独立の引き戻し率で寄せる。介入・反転・消滅・代替発火に関与した対象は taint として
  記録し、引き戻しの対象から外す
- 乱数は (seed, target_id, 通し番号) のキー付きハッシュ＋整数演算のみ。
  史実判定は world_seed、汎用イベント生成は rng_seed を使い分離する
- 範囲外のイベントは黙って落とさず、年代記に out_of_range として残す
"""
import copy
import hashlib
import json

BAND = {"close": 300, "normal": 120, "wide": 40}  # 反転しやすさ（千分率の上限）
FACTOR_BONUS = 100  # factor 1件の不成立が反転確率に足す量（千分率）

FICTION_LEVELS = {"low", "medium", "high"}

# 機構独立の引き戻し率（DESIGN 3章規約: layer は初期値の出発点にだけ使う）
DEFAULT_PULLBACK_RATES = {
    "L0": 0.15,
    "L1": 0.10,
    "L2": 0.05,
    "L3": 0.02,
}

# 史実イベントがない空白月に汎用イベントを生成する確率（千分率）
GENERIC_BLANK_MONTH_CHANCE = 300

# 汎用イベントに許可された効果タイプ（隔離規則: 史実状態へ書き込む型は禁止）
ALLOWED_GENERIC_EFFECT_TYPES = {"generic_flag", "generic_counter", "generic_note"}


class IsolationError(ValueError):
    """汎用イベントが隔離規則に違反して史実状態を変更しようとした際の例外。"""


def keyed_roll(seed, target_id, n):
    h = hashlib.sha256(f"{seed}:{target_id}:{n}".encode()).digest()
    return int.from_bytes(h[:8], "big") % 1000


def check(state, cond):
    t = cond["type"]
    if t == "alive":
        return state["persons"][cond["person"]]["alive"] is True
    if t == "dead":
        return state["persons"][cond["person"]]["alive"] is False
    if t == "controls":
        return state["regions"][cond["region"]]["controller"] == cond["faction"]
    if t == "faction_exists":
        return state["factions"][cond["faction"]]["exists"] is True
    if t == "flag":
        return state["flags"].get(cond["flag"], False) == cond["value"]
    if t == "relation":
        return any(set(r["between"]) == set(cond["between"]) and r["kind"] == cond["kind"]
                   for r in state["relations"])
    if t == "stat":
        return state["persons"][cond["person"]].get("stats", {}).get(cond["stat"], 0) >= cond["gte"]
    raise ValueError(f"unknown precondition type: {t}")


def apply_effect(state, eff):
    t = eff["type"]
    if t == "death":
        state["persons"][eff["person"]]["alive"] = False
    elif t == "succession":
        old = state["factions"][eff["faction"]]["head"]
        if old in state["persons"]:
            state["persons"][old]["role"] = "former_head"
        state["factions"][eff["faction"]]["head"] = eff["new_head"]
        state["persons"][eff["new_head"]]["role"] = "head"
    elif t == "control":
        state["regions"][eff["region"]]["controller"] = eff["faction"]
    elif t == "flag":
        state["flags"][eff["flag"]] = eff["value"]
    elif t == "morale":
        pass  # 士気は縦切りでは状態に持たない（モデルパラメータ）
    elif t == "relation_remove":
        state["relations"] = [r for r in state["relations"]
                               if not (set(r["between"]) == set(eff["between"]) and r["kind"] == eff["kind"])]
    elif t == "relation_add":
        state["relations"].append({"between": eff["between"], "kind": eff["kind"]})
    elif t == "quantity_set":
        state["quantities"][eff["key"]]["value"] = float(eff["value"])
    elif t == "quantity_delta":
        q = state["quantities"][eff["key"]]
        q["value"] = float(q["value"]) + float(eff["delta"])
    else:
        raise ValueError(f"unknown effect type: {t}")


def apply_generic_effect(state, eff):
    """汎用イベント専用の効果適用。史実状態に触れる効果は隔離規則により例外にする。"""
    t = eff.get("type")
    if t not in ALLOWED_GENERIC_EFFECT_TYPES:
        raise IsolationError(
            f"generic event effect type '{t}' violates isolation rule "
            f"(allowed: {sorted(ALLOWED_GENERIC_EFFECT_TYPES)})"
        )
    gs = state.setdefault("generic_state", {"flags": {}, "counters": {}, "notes": []})
    if t == "generic_flag":
        gs["flags"][eff["flag"]] = eff["value"]
    elif t == "generic_counter":
        key = eff["key"]
        gs["counters"][key] = gs["counters"].get(key, 0) + eff.get("delta", 1)
    elif t == "generic_note":
        gs["notes"].append(eff["text"])


def month_index(year, month):
    return year * 12 + (month or 1)


def historical_value_at(series, idx):
    """史実推移データ（year, month, value の列）から指定月 idx の史実値を線形補間で求める。"""
    pts = sorted(
        ((month_index(p["year"], p.get("month")), float(p["value"])) for p in series),
        key=lambda x: x[0],
    )
    if idx <= pts[0][0]:
        return pts[0][1]
    if idx >= pts[-1][0]:
        return pts[-1][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= idx <= x1:
            if x1 == x0:
                return y1
            return y0 + (y1 - y0) * (idx - x0) / (x1 - x0)
    return pts[-1][1]


def _entities_from_item(state, item):
    """条件や効果1件から関与するエンティティID（勢力・地域・人物）と quantity キーを抽出する。"""
    entities = set()
    qkeys = set()
    if "key" in item and item.get("type") in ("quantity_set", "quantity_delta"):
        qkey = item["key"]
        qkeys.add(qkey)
        qdata = state.get("quantities", {}).get(qkey)
        if qdata:
            entities.add(qdata.get("entity") or qkey.split(".")[0])
    if "faction" in item:
        entities.add(item["faction"])
    if "region" in item:
        reg = item["region"]
        entities.add(reg)
        rdata = state.get("regions", {}).get(reg)
        if rdata and "controller" in rdata:
            entities.add(rdata["controller"])
    if "person" in item:
        pid = item["person"]
        entities.add(pid)
        pdata = state.get("persons", {}).get(pid)
        if pdata and "faction" in pdata:
            entities.add(pdata["faction"])
    if "new_head" in item:
        pid = item["new_head"]
        entities.add(pid)
        pdata = state.get("persons", {}).get(pid)
        if pdata and "faction" in pdata:
            entities.add(pdata["faction"])
    if "between" in item:
        entities.update(item["between"])
    return entities, qkeys


def _entities_from_event(state, ev):
    entities = set()
    qkeys = set()
    for item in ev.get("preconditions", []) + ev.get("effects", []):
        e, q = _entities_from_item(state, item)
        entities.update(e)
        qkeys.update(q)
    return entities, qkeys


def _match_template(state, tpl):
    """テンプレートの生成条件を評価し、決定的順序で候補スロット辞書のリストを返す。"""
    conds = tpl.get("conditions", [])
    if not conds:
        return [{"actors": [], "relation": None, "region": None}]

    candidates = None
    for cond in conds:
        t = cond["type"]
        if t == "relation":
            kind = cond["kind"]
            rel_matches = []
            for r in sorted(state.get("relations", []),
                            key=lambda x: (tuple(sorted(x["between"])), x["kind"])):
                if r["kind"] == kind:
                    pair = sorted(r["between"])
                    rel_matches.append({
                        "actor_a": pair[0],
                        "actor_b": pair[1],
                        "actors": pair,
                        "relation": {"between": pair, "kind": kind},
                        "region": None,
                    })
            if candidates is None:
                candidates = rel_matches
            else:
                # 既存候補と関係条件の積集合
                rel_pairs = {tuple(m["actors"]) for m in rel_matches}
                candidates = [c for c in candidates if tuple(c.get("actors", [])) in rel_pairs]
        elif t == "region_controlled":
            reg_matches = []
            for rid in sorted(state.get("regions", {}).keys()):
                ctrl = state["regions"][rid].get("controller")
                if ctrl and state.get("factions", {}).get(ctrl, {}).get("exists", False):
                    reg_matches.append({
                        "actor_a": ctrl,
                        "actor_b": "",
                        "actors": [ctrl],
                        "relation": None,
                        "region": rid,
                    })
            if candidates is None:
                candidates = reg_matches
            else:
                valid_ctrls = {m["actor_a"] for m in reg_matches}
                candidates = [c for c in candidates if any(a in valid_ctrls for a in c.get("actors", []))]
        elif t == "faction_exists":
            fid = cond["faction"]
            if not state.get("factions", {}).get(fid, {}).get("exists", False):
                return []
            if candidates is None:
                candidates = [{"actor_a": fid, "actor_b": "", "actors": [fid], "relation": None, "region": None}]
        else:
            raise ValueError(f"unknown generic template condition type: {t}")

    return candidates or []


def _find_context_relation(state, ev):
    """消滅した史実イベントの関与勢力間の現在関係を1件探す（関係性文脈スロット用）。"""
    entities, _ = _entities_from_event(state, ev)
    factions = entities & set(state.get("factions", {}).keys())
    for r in sorted(state.get("relations", []),
                    key=lambda x: (tuple(sorted(x["between"])), x["kind"])):
        pair = sorted(r["between"])
        if set(pair) <= factions:
            return {"between": pair, "kind": r["kind"]}
    for r in sorted(state.get("relations", []),
                    key=lambda x: (tuple(sorted(x["between"])), x["kind"])):
        pair = sorted(r["between"])
        if set(pair) & factions:
            return {"between": pair, "kind": r["kind"]}
    return None


class Engine:
    def __init__(self, initial_state, events, world_seed=0, amplitude=0,
                 generic_templates=None, rng_seed=0, pullback_rates=None):
        self.state = copy.deepcopy(initial_state)
        self.state.setdefault("generic_state", {"flags": {}, "counters": {}, "notes": []})
        self.events = sorted(events, key=lambda e: e["order"])
        self.world_seed = world_seed
        self.rng_seed = rng_seed
        self.amplitude = amplitude  # 0..1000
        self.generic_templates = sorted(
            copy.deepcopy(generic_templates) if generic_templates else [],
            key=lambda t: t["id"],
        )
        for tpl in self.generic_templates:
            for eff in tpl.get("effects", []):
                t = eff.get("type")
                if t not in ALLOWED_GENERIC_EFFECT_TYPES:
                    raise IsolationError(
                        f"generic template '{tpl.get('id')}' effect type '{t}' violates isolation rule "
                        f"(allowed: {sorted(ALLOWED_GENERIC_EFFECT_TYPES)})"
                    )
        if pullback_rates is None:
            self.pullback_rates = dict(DEFAULT_PULLBACK_RATES)
        elif isinstance(pullback_rates, (int, float)):
            self.pullback_rates = {layer: float(pullback_rates) for layer in DEFAULT_PULLBACK_RATES}
        else:
            self.pullback_rates = {**DEFAULT_PULLBACK_RATES, **pullback_rates}
        self.chronicle = []
        self.roll_counter = {}
        self.generic_roll_counter = {}
        self.interventions = []  # (month_index, effect)
        self.tainted_quantities = set()
        self.tainted_entities = set()

    def _roll(self, event_id):
        n = self.roll_counter.get(event_id, 0)
        self.roll_counter[event_id] = n + 1
        return keyed_roll(self.world_seed, event_id, n)

    def _generic_roll(self, key):
        n = self.generic_roll_counter.get(key, 0)
        self.generic_roll_counter[key] = n + 1
        return keyed_roll(self.rng_seed, key, n)

    def _taint_from_effect(self, eff):
        entities, qkeys = _entities_from_item(self.state, eff)
        self.tainted_entities.update(entities)
        self.tainted_quantities.update(qkeys)

    def _taint_from_event(self, ev):
        entities, qkeys = _entities_from_event(self.state, ev)
        self.tainted_entities.update(entities)
        self.tainted_quantities.update(qkeys)

    def intervene(self, effect, at=None):
        """介入を登録する。at=(年,月) の月初に適用。省略時は run 開始前。"""
        idx = month_index(*at) if at else None
        self.interventions.append((idx, effect))

    def run(self, start=None, end=None):
        period = self.state.get("period", {})
        start = start or tuple(period.get("start", (1560, 5)))
        end = end or tuple(period.get("end", (1562, 12)))
        self.roll_counter = {}
        self.generic_roll_counter = {}
        by_month = {}
        lo, hi = month_index(*start), month_index(*end)
        prev = lo
        for ev in self.events:
            d = ev["date"]
            earliest = month_index(d["year"], d.get("month") if d.get("precision") == "month" or d.get("month") else 1)
            latest = month_index(d["year"], d.get("month") if d.get("precision") in ("day", "month") and d.get("month") else 12)
            # 精度が粗い日付は区間で持ち、order の先後関係を壊さない位置に置く（暦の契約 v0.8）
            idx = max(earliest, prev)
            if idx > latest or idx > hi:
                self.chronicle.append({"kind": "out_of_range", "event_id": ev["id"],
                                       "title": ev["title"]})
                continue
            prev = idx
            by_month.setdefault(idx, []).append(ev)
        idx = lo
        while idx <= hi:
            # 1. 介入フェーズ
            for iv_idx, eff in self.interventions:
                if (iv_idx is None and idx == lo) or iv_idx == idx:
                    self._taint_from_effect(eff)
                    apply_effect(self.state, eff)
                    self._taint_from_effect(eff)
                    self.chronicle.append({"kind": "intervention", "month_index": idx, "effect": eff})
            # 2. 史実フェーズ
            month_events = by_month.get(idx, [])
            vanished_events = []
            for ev in month_events:
                outcome = self._fire(ev, idx)
                if outcome == "vanished":
                    vanished_events.append(ev)
            # 3. 生成フェーズ（汎用イベント）
            self._generate_generic(idx, vanished_events, had_historical=bool(month_events))
            # 4. 進行フェーズ（状態量の引き戻し）
            self._pullback_quantities(idx)
            idx += 1
        return self.chronicle

    def _try_fallbacks(self, ev, entry):
        """hard 前提が崩れた史実イベントに対し、fallbacks を定義順に試す（DESIGN 3-3）。"""
        for fb in ev.get("fallbacks", []):
            level = fb.get("fiction_level")
            if level not in FICTION_LEVELS:
                raise ValueError(f"invalid or missing fiction_level '{level}' in fallback '{fb.get('id')}'")
            if not fb.get("fiction_note"):
                raise ValueError(f"missing fiction_note in fallback '{fb.get('id')}'")
            fb_hard = [c for c in fb.get("preconditions", []) if c.get("hard", True)]
            if all(check(self.state, c) for c in fb_hard):
                self._taint_from_event(ev)
                self._taint_from_event(fb)
                for eff in fb.get("effects", []):
                    apply_effect(self.state, eff)
                entry["outcome"] = "fallback"
                entry["fallback_id"] = fb["id"]
                entry["fallback_title"] = fb["title"]
                entry["fiction_level"] = level
                entry["fiction_note"] = fb.get("fiction_note")
                self.chronicle.append(entry)
                return True
        return False

    def _fire(self, ev, idx):
        hard = [c for c in ev["preconditions"] if c.get("hard", True)]
        factors = [c for c in ev["preconditions"] if not c.get("hard", True)]
        factor_off = [c for c in factors if not check(self.state, c)]
        entry = {"kind": "event", "month_index": idx, "event_id": ev["id"],
                 "title": ev["title"], "factor_off": len(factor_off)}
        if any(not check(self.state, c) for c in hard):
            if self._try_fallbacks(ev, entry):
                return "fallback"
            self._taint_from_event(ev)
            entry["outcome"] = "vanished"  # 前提が崩れて消滅
            self.chronicle.append(entry)
            return "vanished"
        judgement = ev.get("judgement")
        if judgement and self.amplitude > 0:
            band = BAND[judgement.get("margin", "normal")]
            threshold = self.amplitude * band // 1000 + FACTOR_BONUS * len(factor_off)
            if self._roll(ev["id"]) < min(threshold, 900):
                self._taint_from_event(ev)
                entry["outcome"] = "reversed"  # 判定が反転した
                self.chronicle.append(entry)
                return "reversed"
        for eff in ev["effects"]:
            apply_effect(self.state, eff)
        entry["outcome"] = "fired"
        self.chronicle.append(entry)
        return "fired"

    def _generate_generic(self, idx, vanished_events, had_historical):
        """生成フェーズ: 消滅した史実イベントの穴、および空白月に汎用イベントを生成する。"""
        if not self.generic_templates:
            return

        if vanished_events:
            for vanished_ev in vanished_events:
                self._emit_one_generic(idx, vanished_ev=vanished_ev)
            return

        if not had_historical:
            if self._generic_roll(f"blank:{idx}") < GENERIC_BLANK_MONTH_CHANCE:
                self._emit_one_generic(idx, vanished_ev=None)

    def _emit_one_generic(self, idx, vanished_ev=None):
        eligible = []
        for tpl in self.generic_templates:
            matches = _match_template(self.state, tpl)
            if matches:
                eligible.append((tpl, matches))
        if not eligible:
            return

        t_pick = self._generic_roll(f"tpl:{idx}") % len(eligible)
        tpl, matches = eligible[t_pick]
        level = tpl.get("fiction_level")
        if level is not None and level not in FICTION_LEVELS:
            raise ValueError(f"invalid fiction_level '{level}' in template '{tpl.get('id')}'")
        m_pick = self._generic_roll(f"slot:{idx}:{tpl['id']}") % len(matches)
        slot = matches[m_pick]

        for eff in tpl.get("effects", []):
            apply_generic_effect(self.state, eff)

        ctx_relation = _find_context_relation(self.state, vanished_ev) if vanished_ev else slot.get("relation")
        if ctx_relation is None:
            ctx_relation = slot.get("relation")

        context = {
            "vanished_event_id": vanished_ev["id"] if vanished_ev else None,
            "relation": ctx_relation,
        }
        title = tpl["title_template"].format(
            actor_a=slot.get("actor_a", ""),
            actor_b=slot.get("actor_b", ""),
            region=slot.get("region") or "",
        )
        self.chronicle.append({
            "kind": "generic",
            "month_index": idx,
            "template_id": tpl["id"],
            "type": tpl["type"],
            "title": title,
            "actors": slot.get("actors", []),
            "region": slot.get("region"),
            "context": context,
            "fiction_level": tpl.get("fiction_level"),
            "fiction_note": tpl.get("fiction_note"),
        })

    def _pullback_quantities(self, idx):
        """進行フェーズ: 未汚染（未分岐）の連続量を史実推移へ引き戻し率ぶん寄せる。"""
        quantities = self.state.get("quantities")
        if not quantities:
            return
        for qkey in sorted(quantities.keys()):
            qdata = quantities[qkey]
            entity = qdata.get("entity") or qkey.split(".")[0]
            if qkey in self.tainted_quantities or entity in self.tainted_entities:
                continue
            series = qdata.get("historical_series")
            if not series:
                continue
            layer = qdata.get("layer", "L2")
            rate = self.pullback_rates.get(layer, 0.0)
            if rate == 0.0:
                continue
            hist = historical_value_at(series, idx)
            cur = float(qdata["value"])
            qdata["value"] = cur + (hist - cur) * rate


def load_pack(state_path, events_path):
    state = json.loads(open(state_path, encoding="utf-8").read())
    events = json.loads(open(events_path, encoding="utf-8").read())["events"]
    return state, events


def load_generic_templates(templates_path):
    return json.loads(open(templates_path, encoding="utf-8").read())["templates"]
