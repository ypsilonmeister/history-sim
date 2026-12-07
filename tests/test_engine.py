import copy
import unittest
from pathlib import Path

from engine.core import Engine, load_pack

HERE = Path(__file__).parent.parent
STATE, EVENTS = load_pack(HERE / "data/pilot/initial_state.json",
                          HERE / "data/pilot/events.json")
MANDATORY = {"evt-1560-okehazama", "evt-1561-oda-matsudaira-peace"}


def run(amplitude=0, seed=0):
    eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS),
                 world_seed=seed, amplitude=amplitude)
    return eng, eng.run((1560, 5), (1562, 12))


class TestS0(unittest.TestCase):
    def test_t1_all_fire_without_intervention(self):
        _, chronicle = run()
        fired = {e["event_id"] for e in chronicle if e.get("outcome") == "fired"}
        self.assertTrue(MANDATORY <= fired)
        self.assertEqual(len(fired), len(EVENTS))

    def test_t2_deterministic(self):
        _, c1 = run(amplitude=500, seed=42)
        _, c2 = run(amplitude=500, seed=42)
        self.assertEqual(c1, c2)

    def test_t3_factor_does_not_block(self):
        state = copy.deepcopy(STATE)
        state["flags"]["otaka_supplied"] = False  # factor の前提を崩す
        evs = copy.deepcopy(EVENTS)
        eng = Engine(state, evs)
        # 大高城兵糧入れ自体を飛ばし、丸根・鷲津（factor で参照）だけ評価する
        target = [e for e in evs if e["id"] == "evt-1560-marune-washizu"][0]
        eng._fire(target, 0)
        self.assertEqual(eng.chronicle[-1]["outcome"], "fired")
        self.assertEqual(eng.chronicle[-1]["factor_off"], 1)

    def test_t4_intervention_vanishes_okehazama(self):
        eng = Engine(copy.deepcopy(STATE), copy.deepcopy(EVENTS))
        eng.intervene({"type": "death", "person": "imagawa-yoshimoto"})
        chronicle = eng.run((1560, 5), (1562, 12))
        outcome = {e["event_id"]: e["outcome"] for e in chronicle if e["kind"] == "event"}
        self.assertEqual(outcome["evt-1560-okehazama"], "vanished")

    def test_t5_stops_at_period_end(self):
        _, chronicle = run()
        idxs = [e["month_index"] for e in chronicle if e["kind"] == "event"]
        self.assertTrue(all(i <= 1562 * 12 + 12 for i in idxs))


if __name__ == "__main__":
    unittest.main()
