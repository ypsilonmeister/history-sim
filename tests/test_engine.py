import copy
import unittest
from pathlib import Path

from engine.core import (
    Engine,
    IsolationError,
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

        # 2) 介入でイベントが消滅したとき、そのイベントに関与した勢力の量も taint され引き戻されない
        st2 = copy.deepcopy(STATE)
        st2["quantities"]["imagawa.strength"]["value"] = 350.0  # 史実200->110からずらす
        eng2 = Engine(st2, copy.deepcopy(EVENTS))
        eng2.intervene({"type": "death", "person": "imagawa-yoshimoto"}, at=(1560, 5))
        eng2.run()
        self.assertIn("imagawa", eng2.tainted_entities)
        self.assertEqual(eng2.state["quantities"]["imagawa.strength"]["value"], 350.0)

    def test_t9_fallback_fires_when_partial_precondition_breaks(self):
        # 桶狭間の前提のうち「今川と織田の war 関係」だけを除去（義元・信長は生存）
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
        eng.intervene(
            {"type": "relation_remove", "between": ["imagawa", "oda"], "kind": "war"},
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

        # 複数 fallbacks の定義順評価と、全不成立時の vanished 確認
        custom_ev = {
            "id": "evt-custom-fb",
            "title": "代替順テスト",
            "order": 1,
            "date": {"year": 1560, "month": 5, "original": "テスト", "precision": "month"},
            "layer": "L3",
            "preconditions": [{"type": "flag", "flag": "missing_main", "value": True, "hard": True}],
            "effects": [],
            "fallbacks": [
                {
                    "id": "fb-1-impossible",
                    "title": "不成立の代替1",
                    "preconditions": [{"type": "flag", "flag": "also_missing", "value": True, "hard": True}],
                    "effects": [],
                    "fiction_note": "テスト用代替1",
                    "fiction_level": "low",
                },
                {
                    "id": "fb-2-ok",
                    "title": "成立する代替2",
                    "preconditions": [{"type": "alive", "person": "oda-nobunaga", "hard": True}],
                    "effects": [{"type": "flag", "flag": "fb2_ran", "value": True}],
                    "fiction_note": "テスト用代替2",
                    "fiction_level": "high",
                },
            ],
        }
        eng2 = Engine(copy.deepcopy(STATE), [custom_ev])
        c2 = eng2.run((1560, 5), (1560, 5))
        self.assertEqual(c2[0]["outcome"], "fallback")
        self.assertEqual(c2[0]["fallback_id"], "fb-2-ok")
        self.assertTrue(eng2.state["flags"].get("fb2_ran"))

    def test_t10_generic_events_never_block_history_and_enforce_isolation(self):
        # 1) 複数の rng_seed で無介入実行しても、全史実イベントが史実どおり発火する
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
            generics = [e for e in chronicle if e["kind"] == "generic"]
            total_generics += len(generics)
        self.assertGreater(total_generics, 0)

        # 2) 隔離規則の強制: 史実状態（persons/factions/regions/relations/flags）を書き換える
        #    effect を持つ汎用テンプレートは IsolationError を送出する
        bad_templates = [
            {
                "id": "gen-illegal",
                "type": "illegal",
                "title_template": "不正イベント",
                "conditions": [{"type": "relation", "kind": "war"}],
                "effects": [{"type": "death", "person": "oda-nobunaga"}],
                "fiction_note": "隔離違反テスト",
                "fiction_level": "high",
            }
        ]
        eng_bad = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                         generic_templates=bad_templates, rng_seed=0)
        eng_bad.intervene({"type": "death", "person": "imagawa-yoshimoto"}, at=(1560, 5))
        with self.assertRaises(IsolationError):
            eng_bad.run()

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


if __name__ == "__main__":
    unittest.main()
