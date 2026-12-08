"""E4: 浸透。多月の進捗、完了と支配移譲、発覚・停滞・中断。"""
import unittest

from engine.incident import InfiltrationIntent, InvasionIntent, repertoire
from engine.incident import processes
from tests.fixtures import e1_worlds as W
from tests.fixtures import e4_worlds as E

NO_INTRIGUE = {"INTRIGUE_THRESHOLD": 999}


def only(engine):
    (entry,) = engine.state["infiltrations"].values()
    return entry


def reason(engine):
    return E.records(engine, "infiltration_aborted")[0]["outcome"]["reason"]


class ProgressTest(unittest.TestCase):
    def test_monthly_progress_then_control_change(self):
        engine = E.engine_for(E.infiltration_world(), config=E.config(**NO_INTRIGUE))
        seen = []
        for month in range(E.START, E.START + 4):
            engine.step_month(month)
            seen.append((only(engine)["progress"], only(engine)["months_active"], only(engine)["phase"]))
        self.assertEqual(seen, [(0, 0, "active"), (35, 1, "active"), (70, 2, "active"),
                                (100, 3, "completed")])
        self.assertEqual(len(E.records(engine, "infiltration_progressed")), 3)
        region = engine.state["regions"]["reg_b1"]
        self.assertEqual((region["controller"], region["garrison"], region["mobilizable_troops"]),
                         ("fac_a", 30, 0))

        stock = region["supply_stock"]
        engine.step_month(E.START + 4)
        self.assertGreater(engine.state["regions"]["reg_b1"]["supply_stock"] +
                           engine.state["regions"]["reg_b1"]["mobilizable_troops"], stock)

    def test_exposure_stops_and_worsens_relation(self):
        world = E.infiltration_world()
        world["persons"]["per_b1"]["stats"]["intellect"] = 100
        world["persons"]["per_a2"]["stats"]["intellect"] = 70
        E.add_infiltration(world)
        engine = E.engine_for(world)
        repertoire.resolve_infiltrations(engine.ctx, [])
        self.assertEqual(only(engine)["phase"], "exposed")
        self.assertEqual(E.relation(engine.state, "fac_a", "fac_b"), "hostile")
        self.assertEqual(engine.state["regions"]["reg_b1"]["controller"], "fac_b")
        E.check(engine)

    def test_stall(self):
        world = E.infiltration_world()
        world["persons"]["per_b1"]["stats"]["intellect"] = 80
        E.add_infiltration(world, progress=20)
        engine = E.engine_for(world, config=E.config(INFILTRATION_BASE_PROGRESS=0))
        repertoire.resolve_infiltrations(engine.ctx, [])
        self.assertEqual(len(E.records(engine, "infiltration_stalled")), 1)
        self.assertEqual((only(engine)["progress"], only(engine)["months_active"]), (20, 1))

    def test_unpaid_upkeep_aborts(self):
        world = E.infiltration_world()
        world["factions"]["fac_a"]["treasury_supply"] = 0
        for region in world["regions"].values():
            region["kokudaka"] = 0
        E.add_infiltration(world)
        engine = E.engine_for(world)
        engine.step_month(E.START)
        self.assertEqual((only(engine)["phase"], reason(engine)), ("aborted", "insufficient_supply"))

    def test_regency_target(self):
        world = E.infiltration_world()
        world["factions"]["fac_b"].update(head=None, status="regency", heir_status="unknown")
        E.add_infiltration(world)
        engine = E.engine_for(world)
        repertoire.resolve_infiltrations(engine.ctx, [])
        self.assertEqual(only(engine)["progress"], 25 + (80 - 30) // 2)


class OccupiedCompletionTest(unittest.TestCase):
    def complete(self, attacker, commander, origin):
        world = E.infiltration_world()
        if attacker not in world["factions"]:
            world["factions"][attacker] = W.faction(commander)
            world["persons"][commander] = W.person(attacker, "head")
            world["regions"][origin] = E.quiet_region(attacker, ["reg_b1"])
        W.add_campaign(world, "cmp-x", attacker=attacker, commander=commander, origin=origin,
                       target="reg_b1", troops=200, supply=50, phase="occupying")
        E.add_infiltration(world, progress=100)
        engine = E.engine_for(world)
        repertoire.resolve_infiltrations(engine.ctx, [])
        E.check(engine)
        return engine.state["campaigns"]["cmp-x"], engine.state["regions"]["reg_b1"], engine

    def test_own_occupation_is_consolidated(self):
        c, region, _ = self.complete("fac_a", "per_a1", "reg_a1")
        self.assertEqual(c["phase"], "completed")
        self.assertEqual((region["controller"], region["occupier"], region["garrison"], region["supply_stock"]),
                         ("fac_a", None, 230, 250))

    def test_third_party_occupation_is_withdrawn(self):
        c, region, engine = self.complete("fac_c", "per_c1", "reg_c1")
        self.assertEqual((c["phase"], c["objective_outcome"]), ("aborted", "aborted_control_changed"))
        self.assertEqual((region["controller"], region["occupier"], region["garrison"]), ("fac_a", None, 30))
        self.assertEqual(engine.state["regions"]["reg_c1"]["mobilizable_troops"], 200)

    def test_finished_target_is_not_invaded(self):
        world = E.infiltration_world()
        E.add_infiltration(world, progress=100)
        engine = E.engine_for(world)
        invasion = InvasionIntent("fac_a", "per_a1", "per_a1", "reg_a1", "reg_b1", 300, 40, 150)
        processes.resolve_conflicts_and_launch(engine.ctx, [invasion])
        self.assertEqual(E.records(engine, "intent_rejected")[0]["outcome"]["reason"],
                         "target_already_friendly_or_owned")


class ReconcileTest(unittest.TestCase):
    def step(self, world, *interventions, **kwargs):
        ivs = [dict(iv, month_index=E.START) for iv in interventions]
        engine = E.engine_for(world, interventions=ivs, config=E.config(**NO_INTRIGUE), **kwargs)
        engine.step_month(E.START)
        return engine

    def world(self):
        world = E.infiltration_world()
        E.add_infiltration(world)
        return world

    def test_agent_death(self):
        engine = self.step(self.world(), {"kind": "kill_person", "person_id": "per_a2"})
        self.assertEqual(reason(engine), "agent_dead")

    def test_agent_defection(self):
        engine = self.step(self.world(), {"kind": "set_stat", "person_id": "per_a2",
                                          "stat": "loyalty", "value": 10})
        # 意図は介入前のスナップショットから出るので、離反は翌月
        engine.step_month(E.START + 1)
        self.assertEqual(reason(engine), "agent_defected")

    def test_agent_inherits(self):
        engine = self.step(self.world(), {"kind": "kill_person", "person_id": "per_a1"})
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertEqual(reason(engine), "agent_became_head")

    def test_set_relation(self):
        engine = self.step(self.world(), {"kind": "set_relation", "between": ["fac_a", "fac_b"],
                                          "relation": "alliance"})
        self.assertEqual(reason(engine), "allied_with_target")

    def test_independence_retargets_and_halves(self):
        world = E.infiltration_world()
        E.add_infiltration(world, progress=60)
        world["persons"]["per_b2"]["stats"].update(ambition=80, loyalty=10)
        engine = E.engine_for(world)
        intents, _ = processes.evaluate_decisions(engine.state, engine.config, None, 0)
        repertoire.resolve_defections(engine.ctx, [i for i in intents if hasattr(i, "mode")])
        self.assertEqual((only(engine)["target_faction"], only(engine)["progress"]), ("fac_ind_per_b2", 30))
        E.check(engine)

    def test_regency_extinction_without_death(self):
        world = self.world()
        world["factions"]["fac_b"].update(head=None, status="regency", heir_status="none", heirs=[])
        for pid in ("per_b1", "per_b2", "per_b3"):
            world["persons"][pid]["role"] = "retainer"
        world["persons"]["per_a2"]["subverted_by"] = "fac_b"
        engine = E.engine_for(world)
        processes.resolve_births_and_regencies(engine.ctx)
        self.assertFalse(engine.state["factions"]["fac_b"]["exists"])
        self.assertIsNone(engine.state["persons"]["per_a2"]["subverted_by"])
        self.assertIsNone(only(engine)["target_faction"])
        E.check(engine)

    def test_ally_occupation_during_step(self):
        world = self.world()
        world["factions"]["fac_c"] = W.faction("per_c1")
        world["persons"]["per_c1"] = W.person("fac_c", "head", leadership=90, valor=90, intellect=60)
        world["regions"]["reg_c1"] = E.quiet_region("fac_c", ["reg_b1"])
        world["relations"] = [{"between": ["fac_a", "fac_c"], "kind": "alliance"},
                              {"between": ["fac_b", "fac_c"], "kind": "war"}]
        W.add_campaign(world, "cmp-x", attacker="fac_c", commander="per_c1", origin="reg_c1",
                       target="reg_b1", troops=900, supply=200)
        engine = self.step(world)
        self.assertEqual(engine.state["regions"]["reg_b1"]["occupier"], "fac_c")
        self.assertEqual(reason(engine), "occupied_by_ally")


class CommanderConflictTest(unittest.TestCase):
    def run_month(self, spare):
        world = E.infiltration_world()
        if spare:
            world["persons"]["per_a3"] = W.person("fac_a", leadership=10)
        world["regions"]["reg_a2"]["neighbors"].append("reg_b2")
        W.add_campaign(world, "cmp-x", attacker="fac_a", commander="per_a1", origin="reg_a2",
                       target="reg_b2", troops=300, supply=40)
        world["regions"]["reg_a1"].update(mobilizable_troops=400)
        engine = E.engine_for(world)
        processes.resolve_conflicts_and_launch(engine.ctx, [
            InfiltrationIntent("fac_a", "per_a1", "per_a2", "reg_b1", 130),
            InvasionIntent("fac_a", "per_a1", "per_a1", "reg_a1", "reg_b1", 300, 40, 150),
        ])
        E.check(engine)
        return engine

    def test_agent_cannot_also_command(self):
        engine = self.run_month(spare=False)
        self.assertEqual(E.records(engine, "intent_rejected")[0]["outcome"]["reason"],
                         "no_available_commander")

    def test_replacement_commander(self):
        engine = self.run_month(spare=True)
        self.assertEqual(E.records(engine, "invasion_launched")[0]["roles"]["attacker_commander"], "per_a3")


if __name__ == "__main__":
    unittest.main()
