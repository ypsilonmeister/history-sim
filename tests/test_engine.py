import copy
import unittest
from pathlib import Path

from engine.core import Engine, load_pack

HERE = Path(__file__).parent.parent
STATE, EVENTS = load_pack(HERE / "data/pilot/initial_state.json",
                          HERE / "data/pilot/events.json")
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


if __name__ == "__main__":
    unittest.main()
