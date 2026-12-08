"""E4: 調略。成功・失敗・発覚と、翌月への閉ループ。"""
import unittest

from engine.incident import IntrigueIntent, AllianceProposalIntent
from engine.incident import processes, repertoire
from tests.fixtures import e4_worlds as E


def person_intent(target="per_b2"):
    return IntrigueIntent("fac_a", "per_a1", "person", target, 100)


def region_intent(region="reg_b1"):
    return IntrigueIntent("fac_a", "per_a1", "region", region, 100)


def intrigues(world):
    intents, _ = processes.evaluate_decisions(world, E.config(), None, 0)
    return [i for i in intents if isinstance(i, IntrigueIntent)]


class PersonIntrigueTest(unittest.TestCase):
    def test_success_lowers_loyalty_and_leads_to_defection(self):
        world = E.two_world()
        world["persons"]["per_a1"]["stats"]["intellect"] = 90
        world["persons"]["per_b2"]["stats"].update(intellect=50, loyalty=50)
        engine = E.engine_for(world)

        engine.step_month(E.START)
        target = engine.state["persons"]["per_b2"]
        self.assertEqual((target["stats"]["loyalty"], target["subverted_by"]), (25, "fac_a"))
        spent = E.records(engine, "intrigue_succeeded")[0]["state_diffs"][0]
        self.assertEqual(spent["before"] - spent["after"], 20)

        engine.step_month(E.START + 1)
        self.assertEqual(engine.state["persons"]["per_b2"]["faction"], "fac_a")
        self.assertEqual(len(E.records(engine, "defection_succeeded")), 1)

    def test_failure_only_spends_supply(self):
        world = E.two_world()
        world["persons"]["per_a1"]["stats"]["intellect"] = 80
        world["persons"]["per_b1"]["stats"]["intellect"] = 90
        world["persons"]["per_b2"]["stats"].update(intellect=80, loyalty=65)
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [person_intent()])

        self.assertEqual(len(E.records(engine, "intrigue_failed")), 1)
        self.assertEqual(engine.state["persons"]["per_b2"]["stats"]["loyalty"], 65)
        self.assertEqual(engine.state["relations"], [])
        self.assertEqual(engine.state["factions"]["fac_a"]["treasury_supply"], 180)

    def test_exposure_makes_hostile_and_sinks_alliance(self):
        world = E.threat_world()
        world["persons"]["per_a1"]["stats"]["intellect"] = 20
        world["persons"]["per_b2"]["stats"]["loyalty"] = 60
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [person_intent()])

        self.assertEqual(E.relation(engine.state, "fac_a", "fac_b"), "hostile")
        self.assertEqual(engine.state["persons"]["per_b2"]["stats"]["loyalty"], 70)
        self.assertEqual(engine.state["factions"]["fac_a"]["exhaustion"], 5)
        E.check(engine)

        engine.ctx.month_index += 1
        proposal = AllianceProposalIntent("fac_a", "per_a1", "fac_b", 100)
        repertoire.resolve_alliances(engine.ctx, [proposal], [], [])
        self.assertEqual(E.records(engine, "alliance_rejected")[0]["outcome"]["reason"], "target_refused")

    def test_regency_target_uses_default_stat(self):
        world = E.two_world()
        world["factions"]["fac_b"].update(head=None, status="regency", heir_status="unknown")
        world["persons"]["per_a1"]["stats"]["intellect"] = 90
        world["persons"]["per_b2"]["stats"]["loyalty"] = 40
        self.assertEqual([i.target_id for i in intrigues(world)], ["per_b2"])
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [person_intent()])
        # 防御 = (40 + 60 + 30) // 3
        self.assertEqual(E.records(engine, "intrigue_succeeded")[0]["outcome"]["margin"], 90 - 43)

    def test_poor_actor_is_rejected(self):
        world = E.two_world()
        world["factions"]["fac_a"]["treasury_supply"] = 10
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [person_intent()])
        self.assertEqual(E.records(engine, "intent_rejected")[0]["outcome"],
                         {"kind": "intrigue", "reason": "insufficient_supply"})


class RegionIntrigueTest(unittest.TestCase):
    def test_requires_active_infiltration(self):
        world = E.two_world()
        world["persons"]["per_a1"]["stats"]["intellect"] = 80
        world["regions"]["reg_b1"]["devastation"] = 90
        self.assertEqual(intrigues(world), [])
        E.add_infiltration(world)
        self.assertEqual([(i.target_kind, i.target_id) for i in intrigues(world)], [("region", "reg_b1")])

    def test_success_boosts_infiltration_and_thins_garrison(self):
        world = E.two_world()
        world["persons"]["per_a1"]["stats"]["intellect"] = 80
        iid = E.add_infiltration(world, progress=10)
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [region_intent()])
        self.assertEqual(engine.state["infiltrations"][iid]["progress"], 30)
        self.assertEqual(engine.state["regions"]["reg_b1"]["garrison"], 250)

    def test_exposure_on_unowned_land_creates_no_relation(self):
        world = E.two_world()
        world["regions"]["reg_b1"].update(controller=None, garrison=500)
        world["persons"]["per_a1"]["stats"]["intellect"] = 10
        E.add_infiltration(world)
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [region_intent()])
        self.assertEqual(len(E.records(engine, "intrigue_exposed")), 1)
        self.assertEqual(engine.state["relations"], [])
        self.assertEqual(engine.state["factions"]["fac_a"]["exhaustion"], 5)
        E.check(engine)

    def test_regency_region_target(self):
        world = E.two_world()
        world["factions"]["fac_b"].update(head=None, status="regency", heir_status="unknown")
        E.add_infiltration(world)
        engine = E.engine_for(world)
        repertoire.resolve_intrigues(engine.ctx, [region_intent()])
        # 防御 = (30 + 300 // 5) // 2
        self.assertEqual(E.records(engine, "intrigue_succeeded")[0]["outcome"]["margin"], 15)


if __name__ == "__main__":
    unittest.main()
