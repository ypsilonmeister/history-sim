import copy
import unittest
from pathlib import Path

from engine.core import (
    Engine,
    IsolationError,
    apply_generic_effect,
    historical_value_at,
    load_generic_templates,
    load_pack,
    month_index,
)

HERE = Path(__file__).parent.parent
STATE, EVENTS = load_pack(HERE / "data/pilot/initial_state.json",
                          HERE / "data/pilot/events.json")
TEMPLATES = load_generic_templates(HERE / "data/pilot/generic_templates.json")
MANDATORY = {"evt-1560-okehazama", "evt-1561-oda-matsudaira-peace"}
EXPECTED_ORDER = [e["id"] for e in sorted(EVENTS, key=lambda e: e["order"])]


def run(amplitude=0, seed=0):
    eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                 world_seed=seed, amplitude=amplitude)
    return eng, eng.run()


class TestS0(unittest.TestCase):
    def test_t1_all_fire_in_order_without_intervention(self):
        _, chronicle = run()
        fired = [e["event_id"] for e in chronicle if e.get("outcome") == "fired"]
        self.assertTrue(MANDATORY <= set(fired))
        self.assertEqual(fired, EXPECTED_ORDER)  # 件数でなく順序まで見る

    def test_t2_deterministic_and_seed_sensitive(self):
        _, c1 = run(amplitude=500, seed=42)
        _, c2 = run(amplitude=500, seed=42)
        self.assertEqual(c1, c2)
        # 乱数経路が実際に効いていること: 振幅1000ではどこかのシードで反転する
        any_reversed = False
        for seed in range(30):
            _, c = run(amplitude=1000, seed=seed)
            if any(e.get("outcome") == "reversed" for e in c):
                any_reversed = True
        self.assertTrue(any_reversed)

    def test_t3_factor_does_not_block_but_hard_does(self):
        target = [e for e in copy.deepcopy(EVENTS) if e["id"] == "evt-1560-marune-washizu"][0]
        # factor 版: 補給フラグなしでも発火する
        eng = Engine(copy.deepcopy(STATE), [target])
        eng._fire(target, 0)
        self.assertEqual(eng.chronicle[-1]["outcome"], "fired")
        self.assertEqual(eng.chronicle[-1]["factor_off"], 1)
        # 対照: 同じ前提を hard にすると消滅する
        target2 = copy.deepcopy(target)
        for c in target2["preconditions"]:
            if c["type"] == "flag":
                c["hard"] = True
        eng2 = Engine(copy.deepcopy(STATE), [target2])
        eng2._fire(target2, 0)
        self.assertEqual(eng2.chronicle[-1]["outcome"], "vanished")

    def test_t4_timed_intervention_vanishes_only_downstream(self):
        _, baseline = run()
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
        eng.intervene({"type": "death", "person": "imagawa-yoshimoto"}, at=(1560, 5))
        chronicle = eng.run()
        outcome = {e["event_id"]: e["outcome"] for e in chronicle if e["kind"] == "event"}
        base = {e["event_id"]: e["outcome"] for e in baseline if e["kind"] == "event"}
        self.assertEqual(outcome["evt-1560-okehazama"], "vanished")
        # 桶狭間より前に評価されるイベントはベースラインと変わらない
        self.assertEqual(outcome["evt-1560-otaka-supply"], base["evt-1560-otaka-supply"])
        self.assertEqual(outcome["evt-1560-marune-washizu"], base["evt-1560-marune-washizu"])

    def test_t5_stops_at_period_end_and_reports_out_of_range(self):
        evs = copy.deepcopy(EVENTS)
        evs.append({"id": "evt-1563-outside", "title": "期間外", "order": 999,
                    "date": {"year": 1563, "month": 3, "original": "永禄6年3月", "precision": "month"},
                    "layer": "L3", "claims_ref": [], "preconditions": [], "effects": []})
        eng = Engine(copy.deepcopy(STATE), evs)
        chronicle = eng.run()
        idxs = [e["month_index"] for e in chronicle if e["kind"] == "event"]
        self.assertTrue(all(i <= 1562 * 12 + 12 for i in idxs))
        kinds = {(e["kind"], e.get("event_id")) for e in chronicle}
        self.assertIn(("out_of_range", "evt-1563-outside"), kinds)


class TestS1(unittest.TestCase):
    def test_t6_zero_pullback_still_follows_history_without_intervention(self):
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                     generic_templates=copy.deepcopy(TEMPLATES),
                     pullback_rates=0)
        chronicle = eng.run()
        fired = [e["event_id"] for e in chronicle
                 if e["kind"] == "event" and e.get("outcome") == "fired"]
        self.assertTrue(MANDATORY <= set(fired))
        self.assertEqual(fired, EXPECTED_ORDER)

    def test_t7_quantities_converge_to_historical_series_without_intervention(self):
        st_pull = copy.deepcopy(STATE)
        st_pull["quantities"]["owari.kokudaka"]["value"] = 200.0  # 史実500->510から大きくずらす
        st_pull["quantities"]["oda.strength"]["value"] = 20.0     # 史実100->150から大きくずらす
        st_zero = copy.deepcopy(st_pull)

        eng_pull = Engine(st_pull, copy.deepcopy(EVENTS))
        eng_pull.run()
        eng_zero = Engine(st_zero, copy.deepcopy(EVENTS), pullback_rates=0)
        eng_zero.run()

        end_idx = month_index(1562, 12)
        hist_kokudaka = historical_value_at(
            STATE["quantities"]["owari.kokudaka"]["historical_series"], end_idx
        )
        hist_strength = historical_value_at(
            STATE["quantities"]["oda.strength"]["historical_series"], end_idx
        )

        # 引き戻しありでは史実値へ収束する（L0 は強く、L2 も初期差から大幅に縮む）
        err_kokudaka = abs(eng_pull.state["quantities"]["owari.kokudaka"]["value"] - hist_kokudaka)
        err_strength = abs(eng_pull.state["quantities"]["oda.strength"]["value"] - hist_strength)
        zero_err_strength = abs(eng_zero.state["quantities"]["oda.strength"]["value"] - hist_strength)
        self.assertLess(err_kokudaka, 10.0)
        self.assertLess(err_strength, zero_err_strength * 0.4)
        # 対照: 引き戻し率 0 では初期のずれた値のまま動かない
        self.assertEqual(eng_zero.state["quantities"]["owari.kokudaka"]["value"], 200.0)
        self.assertEqual(eng_zero.state["quantities"]["oda.strength"]["value"], 20.0)

    def test_t8_tainted_quantities_are_not_pulled_back(self):
        # 1) 直接介入で触れた量は引き戻されないが、無関係な未汚染量は引き戻される
        st = copy.deepcopy(STATE)
        st["quantities"]["saito.strength"]["value"] = 20.0  # 未汚染の対照（史実140->110）
        eng = Engine(st, copy.deepcopy(EVENTS))
        eng.intervene({"type": "quantity_set", "key": "oda.strength", "value": 300.0},
                      at=(1560, 5))
        eng.run()
        self.assertIn("oda.strength", eng.tainted_quantities)
        self.assertEqual(eng.state["quantities"]["oda.strength"]["value"], 300.0)
        self.assertGreater(eng.state["quantities"]["saito.strength"]["value"], 70.0)

        # 2) 介入なしで消滅したイベントに関与した対象が taint され引き戻されない
        vanish_ev = {
            "id": "evt-custom-vanish-taint",
            "title": "無介入消滅テスト",
            "order": 1,
            "date": {"year": 1560, "month": 5, "original": "テスト", "precision": "month"},
            "layer": "L3",
            "preconditions": [
                {"type": "flag", "flag": "never_set_flag", "value": True, "hard": True},
                {"type": "faction_exists", "faction": "oda", "hard": False},
            ],
            "effects": [{"type": "morale", "faction": "oda", "delta": 5}],
        }
        st_v = copy.deepcopy(STATE)
        st_v["quantities"]["oda.strength"]["value"] = 20.0
        st_v["quantities"]["saito.strength"]["value"] = 20.0
        eng_v = Engine(st_v, [vanish_ev])
        c_v = eng_v.run()
        self.assertEqual(c_v[0]["outcome"], "vanished")
        self.assertIn("oda", eng_v.tainted_entities)
        self.assertEqual(eng_v.state["quantities"]["oda.strength"]["value"], 20.0)
        self.assertGreater(eng_v.state["quantities"]["saito.strength"]["value"], 70.0)

        # 3) 介入なしで反転（振幅あり）したイベントに関与した対象が taint され引き戻されない
        reverse_ev = {
            "id": "evt-custom-reverse-taint",
            "title": "無介入反転テスト",
            "order": 1,
            "date": {"year": 1560, "month": 5, "original": "テスト", "precision": "month"},
            "layer": "L3",
            "preconditions": [
                {"type": "faction_exists", "faction": "oda", "hard": True},
            ],
            "judgement": {"margin": "close"},
            "effects": [{"type": "morale", "faction": "oda", "delta": 5}],
        }
        reversed_checked = False
        for seed in range(50):
            st_r = copy.deepcopy(STATE)
            st_r["quantities"]["oda.strength"]["value"] = 20.0
            st_r["quantities"]["saito.strength"]["value"] = 20.0
            eng_r = Engine(st_r, [reverse_ev], world_seed=seed, amplitude=1000)
            c_r = eng_r.run()
            if c_r[0]["outcome"] == "reversed":
                self.assertIn("oda", eng_r.tainted_entities)
                self.assertEqual(eng_r.state["quantities"]["oda.strength"]["value"], 20.0)
                self.assertGreater(eng_r.state["quantities"]["saito.strength"]["value"], 70.0)
                reversed_checked = True
                break
        self.assertTrue(reversed_checked, "amplitude=1000 で反転するシードが見つからない")

        # 4) 介入なしで代替発火したイベントに関与した対象が taint され引き戻されない
        fb_ev = {
            "id": "evt-custom-fallback-taint",
            "title": "無介入代替発火テスト",
            "order": 1,
            "date": {"year": 1560, "month": 5, "original": "テスト", "precision": "month"},
            "layer": "L3",
            "preconditions": [
                {"type": "flag", "flag": "never_set_flag", "value": True, "hard": True},
            ],
            "effects": [],
            "fallbacks": [
                {
                    "id": "fb-taint-oda",
                    "title": "織田関与の代替形",
                    "preconditions": [{"type": "faction_exists", "faction": "oda", "hard": True}],
                    "effects": [{"type": "morale", "faction": "oda", "delta": 5}],
                    "fiction_note": "テスト用代替",
                    "fiction_level": "low",
                }
            ],
        }
        st_f = copy.deepcopy(STATE)
        st_f["quantities"]["oda.strength"]["value"] = 20.0
        st_f["quantities"]["saito.strength"]["value"] = 20.0
        eng_f = Engine(st_f, [fb_ev])
        c_f = eng_f.run()
        self.assertEqual(c_f[0]["outcome"], "fallback")
        self.assertIn("oda", eng_f.tainted_entities)
        self.assertEqual(eng_f.state["quantities"]["oda.strength"]["value"], 20.0)
        self.assertGreater(eng_f.state["quantities"]["saito.strength"]["value"], 70.0)

    def test_t9_fallback_fires_when_partial_precondition_breaks(self):
        # 1) 桶狭間の前提のうち「今川の駿河領有」だけを崩す（両者生存・war 関係は維持）→ 代替形が発火
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
        eng.intervene(
            {"type": "control", "region": "suruga", "faction": "saito"},
            at=(1560, 5),
        )
        chronicle = eng.run()
        okehazama = [e for e in chronicle
                     if e["kind"] == "event" and e["event_id"] == "evt-1560-okehazama"][0]
        self.assertEqual(okehazama["outcome"], "fallback")
        self.assertEqual(okehazama["fallback_id"], "fb-1560-okehazama-field-battle")
        self.assertEqual(okehazama["fiction_level"], "medium")
        self.assertTrue(okehazama["fiction_note"])
        self.assertTrue(eng.state["flags"].get("okehazama_alt_field_battle"))

        # 2) 外交介入で今川・織田の war を除去し alliance を結んだ場合は野戦代替形にならず vanished
        eng_peace = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
        eng_peace.intervene(
            {"type": "relation_remove", "between": ["imagawa", "oda"], "kind": "war"},
            at=(1560, 5),
        )
        eng_peace.intervene(
            {"type": "relation_add", "between": ["imagawa", "oda"], "kind": "alliance"},
            at=(1560, 5),
        )
        c_peace = eng_peace.run()
        okehazama_peace = [e for e in c_peace
                           if e["kind"] == "event" and e["event_id"] == "evt-1560-okehazama"][0]
        self.assertEqual(okehazama_peace["outcome"], "vanished")
        self.assertFalse(eng_peace.state["flags"].get("okehazama_alt_field_battle", False))

        # 3) 複数 fallbacks が両方成立する場合、定義順の1件目が選ばれる
        both_ok_ev = {
            "id": "evt-custom-fb-order",
            "title": "代替定義順テスト",
            "order": 1,
            "date": {"year": 1560, "month": 5, "original": "テスト", "precision": "month"},
            "layer": "L3",
            "preconditions": [{"type": "flag", "flag": "missing_main", "value": True, "hard": True}],
            "effects": [],
            "fallbacks": [
                {
                    "id": "fb-1-first",
                    "title": "成立する代替1",
                    "preconditions": [{"type": "alive", "person": "oda-nobunaga", "hard": True}],
                    "effects": [{"type": "flag", "flag": "fb1_ran", "value": True}],
                    "fiction_note": "テスト用代替1",
                    "fiction_level": "low",
                },
                {
                    "id": "fb-2-second",
                    "title": "成立する代替2",
                    "preconditions": [{"type": "alive", "person": "oda-nobunaga", "hard": True}],
                    "effects": [{"type": "flag", "flag": "fb2_ran", "value": True}],
                    "fiction_note": "テスト用代替2",
                    "fiction_level": "high",
                },
            ],
        }
        eng2 = Engine(copy.deepcopy(STATE), [both_ok_ev])
        c2 = eng2.run((1560, 5), (1560, 5))
        self.assertEqual(c2[0]["outcome"], "fallback")
        self.assertEqual(c2[0]["fallback_id"], "fb-1-first")
        self.assertTrue(eng2.state["flags"].get("fb1_ran"))
        self.assertFalse(eng2.state["flags"].get("fb2_ran", False))

        # 4) 全 fallbacks が不成立なら vanished になる
        all_fail_ev = {
            "id": "evt-custom-fb-all-fail",
            "title": "代替全不成立テスト",
            "order": 1,
            "date": {"year": 1560, "month": 5, "original": "テスト", "precision": "month"},
            "layer": "L3",
            "preconditions": [{"type": "flag", "flag": "missing_main", "value": True, "hard": True}],
            "effects": [],
            "fallbacks": [
                {
                    "id": "fb-fail-1",
                    "title": "不成立1",
                    "preconditions": [{"type": "flag", "flag": "missing_1", "value": True, "hard": True}],
                    "effects": [],
                    "fiction_note": "テスト用不成立1",
                    "fiction_level": "low",
                },
                {
                    "id": "fb-fail-2",
                    "title": "不成立2",
                    "preconditions": [{"type": "flag", "flag": "missing_2", "value": True, "hard": True}],
                    "effects": [],
                    "fiction_note": "テスト用不成立2",
                    "fiction_level": "medium",
                },
            ],
        }
        eng3 = Engine(copy.deepcopy(STATE), [all_fail_ev])
        c3 = eng3.run((1560, 5), (1560, 5))
        self.assertEqual(c3[0]["outcome"], "vanished")

    def test_t10_generic_events_never_block_history_and_enforce_isolation(self):
        # 1) 複数の rng_seed で無介入実行しても、史実発火順および史実状態がテンプレートなしと完全一致する
        eng_base = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                          world_seed=0, amplitude=0, generic_templates=None)
        eng_base.run()

        historical_state_keys = ("persons", "factions", "regions", "relations", "flags")
        total_generics = 0
        for rseed in range(5):
            eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                         world_seed=0, amplitude=0,
                         generic_templates=copy.deepcopy(TEMPLATES),
                         rng_seed=rseed)
            chronicle = eng.run()
            fired = [e["event_id"] for e in chronicle
                     if e["kind"] == "event" and e.get("outcome") == "fired"]
            self.assertEqual(fired, EXPECTED_ORDER)
            for key in historical_state_keys:
                self.assertEqual(eng.state[key], eng_base.state[key],
                                 f"generic events mutated historical state '{key}' (rng_seed={rseed})")
            generics = [e for e in chronicle if e["kind"] == "generic"]
            total_generics += len(generics)
        self.assertGreater(total_generics, 0)

        # 2) apply_effect が受け付ける全 type を apply_generic_effect / Engine に渡しても IsolationError
        all_historical_effects = [
            {"type": "death", "person": "oda-nobunaga"},
            {"type": "succession", "faction": "oda", "new_head": "oda-nobunaga"},
            {"type": "control", "region": "owari", "faction": "imagawa"},
            {"type": "flag", "flag": "illegal_flag", "value": True},
            {"type": "morale", "faction": "oda", "delta": 10},
            {"type": "relation_remove", "between": ["imagawa", "oda"], "kind": "war"},
            {"type": "relation_add", "between": ["imagawa", "oda"], "kind": "alliance"},
            {"type": "quantity_set", "key": "oda.strength", "value": 999.0},
            {"type": "quantity_delta", "key": "oda.strength", "delta": 50.0},
        ]
        for eff in all_historical_effects:
            st_check = copy.deepcopy(STATE)
            with self.assertRaises(IsolationError, msg=f"apply_generic_effect allowed {eff['type']}"):
                apply_generic_effect(st_check, eff)
            bad_tpl = [{
                "id": f"gen-illegal-{eff['type']}",
                "type": "illegal",
                "title_template": "不正イベント",
                "conditions": [{"type": "relation", "kind": "war"}],
                "effects": [
                    {"type": "generic_flag", "flag": "should_not_apply", "value": True},
                    eff,
                ],
                "fiction_note": "隔離違反テスト",
                "fiction_level": "high",
            }]
            with self.assertRaises(IsolationError, msg=f"Engine.__init__ allowed {eff['type']}"):
                Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS), generic_templates=bad_tpl)

        # 3) world_seed と rng_seed の分離: 振幅ありでも rng_seed を変えて史実側 outcome が不変、
        #    かつ汎用イベント列は rng_seed に応じて変化しうる
        eng_amp_base = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                              world_seed=7, amplitude=500, generic_templates=None)
        c_amp_base = eng_amp_base.run()
        base_outcomes = [(e["event_id"], e["outcome"]) for e in c_amp_base if e["kind"] == "event"]
        generic_traces = set()
        for rseed in range(10):
            eng_amp = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                             world_seed=7, amplitude=500,
                             generic_templates=copy.deepcopy(TEMPLATES),
                             rng_seed=rseed)
            c_amp = eng_amp.run()
            outcomes = [(e["event_id"], e["outcome"]) for e in c_amp if e["kind"] == "event"]
            self.assertEqual(outcomes, base_outcomes)
            trace = tuple((e["month_index"], e["template_id"], tuple(e["actors"]), e["region"])
                          for e in c_amp if e["kind"] == "generic")
            generic_traces.add(trace)
        self.assertGreater(len(generic_traces), 1, "generic generation did not vary with rng_seed")

    def test_t11_generic_event_generated_in_vanished_branch_with_context(self):
        # テンプレートは最低3種（小競り合い／一揆／調略）かつ創作注記を持つ
        tpl_types = {t["type"] for t in TEMPLATES}
        self.assertTrue({"border_skirmish", "ikki", "intrigue"} <= tpl_types)
        for t in TEMPLATES:
            self.assertTrue(t.get("fiction_note"))
            self.assertIn(t.get("fiction_level"), {"low", "medium", "high"})

        # 義元死亡の介入で桶狭間を消滅させ、消滅月に汎用イベントが文脈スロット付きで生成されることを確認
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                     generic_templates=copy.deepcopy(TEMPLATES),
                     rng_seed=7)
        eng.intervene({"type": "death", "person": "imagawa-yoshimoto"}, at=(1560, 5))
        chronicle = eng.run()

        okehazama = [e for e in chronicle
                     if e["kind"] == "event" and e["event_id"] == "evt-1560-okehazama"][0]
        self.assertEqual(okehazama["outcome"], "vanished")

        linked_generics = [
            e for e in chronicle
            if e["kind"] == "generic"
            and e["month_index"] == okehazama["month_index"]
            and e["context"]["vanished_event_id"] == "evt-1560-okehazama"
        ]
        self.assertEqual(len(linked_generics), 1)
        g = linked_generics[0]
        self.assertIsNotNone(g["context"]["relation"])
        self.assertEqual(g["context"]["relation"]["kind"], "war")
        self.assertEqual(set(g["context"]["relation"]["between"]), {"imagawa", "oda"})
        self.assertTrue(g.get("fiction_note"))
        self.assertIn(g.get("fiction_level"), {"low", "medium", "high"})


class TestDataAuditFixes(unittest.TestCase):
    def _count_reversed(self, event_id, stat_patch=None, amplitude=500, seeds=200):
        reversed_count = 0
        for seed in range(seeds):
            st = copy.deepcopy(STATE)
            if stat_patch:
                person_id, stat_name, val = stat_patch
                st["persons"][person_id]["stats"][stat_name] = val
            eng = Engine(st, copy.deepcopy(EVENTS), world_seed=seed, amplitude=amplitude)
            chronicle = eng.run()
            ev_entries = [e for e in chronicle if e["kind"] == "event" and e["event_id"] == event_id]
            self.assertEqual(len(ev_entries), 1, f"{event_id} missing at seed={seed}")
            if ev_entries[0]["outcome"] == "reversed":
                reversed_count += 1
        return reversed_count

    def test_stat_factor_intervention_direction(self):
        # 1) evt-1560-marune-washizu: 攻め手（元康）の統率を下げると反転が増え、守備側（佐久間）を下げても変わらない
        marune_base = self._count_reversed("evt-1560-marune-washizu")
        marune_attacker_weak = self._count_reversed(
            "evt-1560-marune-washizu", ("matsudaira-motoyasu", "leadership", 50)
        )
        marune_defender_weak = self._count_reversed(
            "evt-1560-marune-washizu", ("sakuma-morishige", "leadership", 30)
        )
        self.assertGreater(marune_attacker_weak, marune_base)
        self.assertEqual(marune_defender_weak, marune_base)

        # 2) evt-1560-okehazama: 勝利側（信長）の知略を下げると反転が増える
        okehazama_base = self._count_reversed("evt-1560-okehazama")
        okehazama_weak = self._count_reversed(
            "evt-1560-okehazama", ("oda-nobunaga", "intellect", 60)
        )
        self.assertGreater(okehazama_weak, okehazama_base)

        # 3) evt-1561-moribe: 勝利側（信長）の統率を下げると反転が増える
        moribe_base = self._count_reversed("evt-1561-moribe")
        moribe_weak = self._count_reversed(
            "evt-1561-moribe", ("oda-nobunaga", "leadership", 55)
        )
        self.assertGreater(moribe_weak, moribe_base)

        # 4) amplitude=0 では能力値を下げても反転せず fired（factor_off == 1）
        cases = [
            ("evt-1560-marune-washizu", "matsudaira-motoyasu", "leadership", 50),
            ("evt-1560-okehazama", "oda-nobunaga", "intellect", 60),
            ("evt-1561-moribe", "oda-nobunaga", "leadership", 55),
        ]
        for event_id, person_id, stat_name, val in cases:
            st = copy.deepcopy(STATE)
            st["persons"][person_id]["stats"][stat_name] = val
            eng = Engine(st, copy.deepcopy(EVENTS), world_seed=0, amplitude=0)
            chronicle = eng.run()
            entry = [e for e in chronicle if e["kind"] == "event" and e["event_id"] == event_id][0]
            self.assertEqual(entry["outcome"], "fired", f"{event_id} reversed at amplitude=0")
            self.assertEqual(entry["factor_off"], 1, f"{event_id} factor_off mismatch")

    def test_marune_washizu_return_to_oda_control(self):
        eng, _ = run(amplitude=0, seed=0)
        self.assertEqual(eng.state["regions"]["marune"]["controller"], "oda")
        self.assertEqual(eng.state["regions"]["washizu"]["controller"], "oda")

    def test_kaminogo_requires_motoyasu_alive(self):
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
        eng.intervene({"type": "death", "person": "matsudaira-motoyasu"}, at=(1562, 1))
        chronicle = eng.run()
        outcomes = {e["event_id"]: e["outcome"] for e in chronicle if e["kind"] == "event"}
        self.assertEqual(outcomes["evt-1562-kaminogo"], "vanished")
        self.assertFalse(eng.state["flags"].get("udono_sons_captured", False))

    def test_hostage_exchange_requires_motoyasu_alive_isolated(self):
        exchange = [e for e in copy.deepcopy(EVENTS) if e["id"] == "evt-1562-hostage-exchange"][0]

        # 元康死亡ケース: 捕縛フラグ成立・氏真と鵜殿兄弟生存でも vanished
        st_dead = copy.deepcopy(STATE)
        st_dead["flags"]["udono_sons_captured"] = True
        st_dead["persons"]["matsudaira-motoyasu"]["alive"] = False
        eng_dead = Engine(st_dead, [copy.deepcopy(exchange)])
        eng_dead._fire(exchange, month_index(1562, 2))
        self.assertEqual(eng_dead.chronicle[-1]["outcome"], "vanished")
        self.assertFalse(eng_dead.state["flags"].get("family_returned", False))

        # 元康生存対照ケース: 同一条件で fired かつ family_returned=True
        st_alive = copy.deepcopy(STATE)
        st_alive["flags"]["udono_sons_captured"] = True
        st_alive["persons"]["matsudaira-motoyasu"]["alive"] = True
        eng_alive = Engine(st_alive, [copy.deepcopy(exchange)])
        eng_alive._fire(exchange, month_index(1562, 2))
        self.assertEqual(eng_alive.chronicle[-1]["outcome"], "fired")
        self.assertTrue(eng_alive.state["flags"].get("family_returned"))

    def test_hostage_exchange_requires_udono_brothers_alive(self):
        for brother in ("udono-ujinaga", "udono-ujitsugu"):
            eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
            eng.intervene({"type": "death", "person": brother}, at=(1562, 1))
            chronicle = eng.run()
            outcomes = {e["event_id"]: e["outcome"] for e in chronicle if e["kind"] == "event"}
            self.assertEqual(outcomes["evt-1562-kaminogo"], "fired", f"kaminogo failed for {brother}")
            self.assertTrue(eng.state["flags"].get("udono_sons_captured"))
            self.assertEqual(outcomes["evt-1562-hostage-exchange"], "vanished", f"exchange fired without {brother}")
            self.assertFalse(eng.state["flags"].get("family_returned", False))

    def test_initial_state_data_integrity(self):
        self.assertNotIn("kamehime", STATE["persons"])
        for pid, pdata in STATE["persons"].items():
            note = pdata.get("tuning_note", "")
            self.assertIn("能力値は調整値（史実ではない）", note, f"{pid} missing tuning_note disclaimer")
        self.assertNotIn("義元の孫", STATE["persons"]["udono-ujinaga"]["tuning_note"])


if __name__ == "__main__":
    unittest.main()
