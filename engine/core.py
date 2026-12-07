"""歴史シミュレーション 縦切りコア（設計 DESIGN.md v0.8 準拠）。

- 状態はパイロット JSON 形式（persons/factions/regions/relations/flags）
- 前提条件は hard のみ発火を妨げ、factor は寄与として記録する（v0.8）。
  factor の不成立は、判定ありイベントの反転確率を押し上げる（v0.8 の
  「発火のしやすさに効く」の実装）。振幅0では反転しない
- 月内のイベントは order の順に逐次評価し、効果は即時に後続へ反映する。
  パイロットでは同月内の因果（桶狭間→岡崎入城）がこれを必要とする
- 判定は margin 帯域による近似（f(現在状態) は未実装、仕様書の除外事項）
- 乱数は (world_seed, event_id, 通し番号) のキー付きハッシュ＋整数演算のみ。
  通し番号は run ごとに 0 から数え直す
- 範囲外のイベントは黙って落とさず、年代記に out_of_range として残す
- 暦: 実行順序はシナリオ内の (年, 月) インデックスで扱い、和暦 month を
  西暦月として解釈しない。連続日番号への換算は変換層の責務（未実装）
"""
import copy
import hashlib
import json

BAND = {"close": 300, "normal": 120, "wide": 40}  # 反転しやすさ（千分率の上限）
FACTOR_BONUS = 100  # factor 1件の不成立が反転確率に足す量（千分率）


def keyed_roll(world_seed, event_id, n):
    h = hashlib.sha256(f"{world_seed}:{event_id}:{n}".encode()).digest()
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
    else:
        raise ValueError(f"unknown effect type: {t}")


def month_index(year, month):
    return year * 12 + (month or 1)


class Engine:
    def __init__(self, initial_state, events, world_seed=0, amplitude=0):
        self.state = copy.deepcopy(initial_state)
        self.events = sorted(events, key=lambda e: e["order"])
        self.world_seed = world_seed
        self.amplitude = amplitude  # 0..1000
        self.chronicle = []
        self.roll_counter = {}
        self.interventions = []  # (month_index, effect)

    def _roll(self, event_id):
        n = self.roll_counter.get(event_id, 0)
        self.roll_counter[event_id] = n + 1
        return keyed_roll(self.world_seed, event_id, n)

    def intervene(self, effect, at=None):
        """介入を登録する。at=(年,月) の月初に適用。省略時は run 開始前。"""
        idx = month_index(*at) if at else None
        self.interventions.append((idx, effect))

    def run(self, start=None, end=None):
        period = self.state.get("period", {})
        start = start or tuple(period.get("start", (1560, 5)))
        end = end or tuple(period.get("end", (1562, 12)))
        self.roll_counter = {}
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
            for iv_idx, eff in self.interventions:
                if iv_idx is None or iv_idx == idx:
                    apply_effect(self.state, eff)
                    self.chronicle.append({"kind": "intervention", "month_index": idx, "effect": eff})
            for ev in by_month.get(idx, []):
                self._fire(ev, idx)
            idx += 1
        return self.chronicle

    def _fire(self, ev, idx):
        hard = [c for c in ev["preconditions"] if c.get("hard", True)]
        factors = [c for c in ev["preconditions"] if not c.get("hard", True)]
        factor_off = [c for c in factors if not check(self.state, c)]
        entry = {"kind": "event", "month_index": idx, "event_id": ev["id"],
                 "title": ev["title"], "factor_off": len(factor_off)}
        if any(not check(self.state, c) for c in hard):
            entry["outcome"] = "vanished"  # 前提が崩れて消滅
            self.chronicle.append(entry)
            return
        judgement = ev.get("judgement")
        if judgement and self.amplitude > 0:
            band = BAND[judgement.get("margin", "normal")]
            threshold = self.amplitude * band // 1000 + FACTOR_BONUS * len(factor_off)
            if self._roll(ev["id"]) < min(threshold, 900):
                entry["outcome"] = "reversed"  # 判定が反転した
                self.chronicle.append(entry)
                return
        for eff in ev["effects"]:
            apply_effect(self.state, eff)
        entry["outcome"] = "fired"
        self.chronicle.append(entry)


def load_pack(state_path, events_path):
    state = json.loads(open(state_path, encoding="utf-8").read())
    events = json.loads(open(events_path, encoding="utf-8").read())["events"]
    return state, events
