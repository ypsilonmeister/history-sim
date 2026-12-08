"""E4: 離反（移籍・独立・失敗）と系譜・資源の整合。"""
import unittest

from engine.incident import DefectionIntent, lineage, processes, repertoire
from tests.fixtures import e1_worlds as W
from tests.fixtures import e4_worlds as E


def defect_world(ambition=60, loyalty=10, children=()):
    """B の per_b2 が不満を持つ。reg_b1 が独立対象（reg_b2 が本拠）。"""
    world = E.two_world()
    world["factions"]["fac_b"]["house"] = "house_b"
    world["persons"]["per_b2"]["stats"].update(ambition=ambition, loyalty=loyalty)
    for child in children:
        world["persons"][child] = W.person("fac_b")
    members = ["per_b1", "per_b2", "per_b3", *children]
    world["lineage"] = {
        "parentage": {child: {"father": "per_b2", "mother": None} for child in children},
        "memberships": [{"person": p, "house": "house_b", "kind": "birth", "from": None, "to": None}
                        for p in members],
        "unions": [],
    }
    return world


def plan(world):
    intents, _ = processes.evaluate_decisions(world, E.config(), None, 0)
    return [i for i in intents if isinstance(i, DefectionIntent)]


def resolve(world):
    engine = E.engine_for(world)
    repertoire.resolve_defections(engine.ctx, plan(engine.state))
    E.check(engine)
    return engine


def totals(state):
    return (
        sum(r["garrison"] + r["mobilizable_troops"] for r in state["regions"].values()),
        sum(f["treasury_supply"] for f in state["factions"].values()),
    )


def kill(engine, pid):
    processes.kill_person(engine.ctx, pid, None, "test")
    processes.resolve_deaths_and_succession(engine.ctx)
    E.check(engine)


class SwitchTest(unittest.TestCase):
    def test_switch_closes_house_membership_and_keeps_parentage(self):
        world = defect_world()
        world["lineage"]["parentage"] = {"per_b2": {"father": "per_b1", "mother": None}}
        world["factions"]["fac_b"]["heirs"] = ["per_b2", "per_b3"]
        engine = resolve(world)
        p = engine.state["persons"]["per_b2"]

        self.assertEqual((p["faction"], p["role"], p["stats"]["loyalty"]), ("fac_a", "retainer", 70))
        membership = [m for m in engine.state["lineage"]["memberships"] if m["person"] == "per_b2"]
        self.assertEqual(membership[0]["to"], E.START - 1)
        self.assertEqual(engine.state["lineage"]["parentage"], world["lineage"]["parentage"])

        successor, candidates = lineage.evaluate_heirs(engine.state, "fac_b", E.START)
        self.assertEqual(successor, "per_b3")
        self.assertEqual(candidates[0]["reason"], "other_faction")

    def test_subverter_takes_priority_over_strongest_neighbor(self):
        world = E.threat_world()
        world["persons"]["per_b2"]["stats"]["loyalty"] = 10
        self.assertEqual(plan(world)[0].target_faction_id, "fac_c")
        world["persons"]["per_b2"]["subverted_by"] = "fac_a"
        self.assertEqual(plan(world)[0].target_faction_id, "fac_a")

    def test_extinct_subverter_is_ignored(self):
        world = E.threat_world()
        world["persons"]["per_b2"].update(subverted_by="fac_dead")
        world["persons"]["per_b2"]["stats"]["loyalty"] = 10
        world["factions"]["fac_dead"] = W.faction(None, exists=False, status="extinct")
        self.assertEqual(repertoire._switch_target(world, "per_b2", "fac_b"), "fac_c")

    def test_failure_exhausts_origin(self):
        world = defect_world(ambition=10, loyalty=35)
        engine = resolve(world)
        self.assertEqual(len(E.records(engine, "defection_failed")), 1)
        self.assertEqual(engine.state["persons"]["per_b2"]["faction"], "fac_b")
        self.assertEqual(engine.state["persons"]["per_b2"]["stats"]["loyalty"], 35)
        self.assertEqual(engine.state["factions"]["fac_b"]["exhaustion"], 5)

    def test_regency_origin(self):
        world = defect_world()
        world["factions"]["fac_b"].update(head=None, status="regency", heir_status="unknown")
        world["persons"]["per_b1"]["role"] = "retainer"
        engine = resolve(world)
        margin = [r for r in engine.chronicle if r["roles"].get("person") == "per_b2"][0]["outcome"]["margin"]
        self.assertEqual(margin, 25 * 2 + 60 - 30)

    def test_commanding_defector_aborts_campaign(self):
        world = defect_world()
        W.add_campaign(world, "cmp-x", attacker="fac_b", commander="per_b2", origin="reg_b1",
                       target="reg_a1", troops=300, supply=40)
        engine = resolve(world)
        c = engine.state["campaigns"]["cmp-x"]
        self.assertEqual((c["phase"], c["objective_outcome"]), ("aborted", "aborted_commander_defected"))
        self.assertEqual(engine.state["regions"]["reg_b1"]["mobilizable_troops"], 300)
        self.assertIsNone(engine.state["persons"]["per_b2"]["active_campaign_id"])


class IndependenceTest(unittest.TestCase):
    def test_conserves_resources_and_founds_house(self):
        world = defect_world(ambition=80, children=("per_b4",))
        world["regions"]["reg_b1"]["mobilizable_troops"] = 40
        before = totals(world)
        engine = resolve(world)
        state = engine.state
        new = state["factions"]["fac_ind_per_b2"]

        self.assertEqual(totals(state), before)
        self.assertEqual(new["treasury_supply"], 50)
        self.assertEqual(state["factions"]["fac_b"]["treasury_supply"], 150)
        region = state["regions"]["reg_b1"]
        self.assertEqual((region["controller"], region["garrison"], region["mobilizable_troops"]),
                         ("fac_ind_per_b2", 150, 0))
        self.assertEqual(state["regions"]["reg_b2"]["garrison"], 450)
        self.assertEqual(state["regions"]["reg_b2"]["mobilizable_troops"], 40)
        self.assertEqual(new["maintainable_troops"], 300)
        self.assertEqual((new["head"], new["heirs"], new["heir_status"]), ("per_b2", ["per_b4"], "partial"))
        founded = sorted(m["person"] for m in state["lineage"]["memberships"] if m["kind"] == "founded")
        self.assertEqual(founded, ["per_b2", "per_b4"])
        self.assertEqual(state["persons"]["per_b4"]["faction"], "fac_ind_per_b2")
        self.assertEqual(E.relation(state, "fac_b", "fac_ind_per_b2"), "hostile")

        kill(engine, "per_b2")
        self.assertEqual(state["factions"]["fac_ind_per_b2"]["head"], "per_b4")

    def test_childless_founder_death_ends_the_house(self):
        engine = resolve(defect_world(ambition=80))
        self.assertEqual(engine.state["factions"]["fac_ind_per_b2"]["heir_status"], "none")
        kill(engine, "per_b2")
        self.assertFalse(engine.state["factions"]["fac_ind_per_b2"]["exists"])

    def test_null_lineage_is_initialized(self):
        world = defect_world(ambition=80)
        world["lineage"] = None
        engine = resolve(world)
        self.assertEqual(len(E.records(engine, "defection_succeeded")), 1)
        self.assertEqual(engine.state["lineage"]["memberships"],
                         [{"person": "per_b2", "house": "house_ind_per_b2", "kind": "founded",
                           "from": E.START, "to": None}])

    def test_single_region_means_switching(self):
        world = defect_world(ambition=80)
        world["regions"]["reg_b2"]["controller"] = "fac_a"
        self.assertEqual(plan(world)[0].mode, "switch_faction")


if __name__ == "__main__":
    unittest.main()
