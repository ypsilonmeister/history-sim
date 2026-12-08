"""E4: 同盟打診。受諾・拒否・同月競合・進行中作戦の撤収。"""
import unittest

from engine.incident import AllianceProposalIntent, IntrigueIntent, InvasionIntent
from engine.incident import processes, repertoire
from tests.fixtures import e1_worlds as W
from tests.fixtures import e4_worlds as E


def proposal(a="fac_a", b="fac_b", score=100):
    return AllianceProposalIntent(a, f"per_{a[-1]}1", b, score)


def resolve(world, proposals, invasions=(), intrigues=()):
    engine = E.engine_for(world)
    repertoire.resolve_alliances(engine.ctx, list(proposals), list(invasions), list(intrigues))
    E.check(engine)
    return engine


def reasons(engine):
    return [r["outcome"]["reason"] for r in E.records(engine, "alliance_rejected")]


class AllianceTest(unittest.TestCase):
    def test_threatened_factions_ally_and_stop_attacking_each_other(self):
        world = E.threat_world()
        world["regions"]["reg_a1"].update(mobilizable_troops=900, population=20000)
        world["regions"]["reg_b1"].update(garrison=10, population=100)
        before, _ = processes.evaluate_decisions(world, E.config(), None, 0)
        self.assertIn("reg_b1", [i.target_region for i in before if isinstance(i, InvasionIntent)])

        engine = resolve(world, [i for i in before if isinstance(i, AllianceProposalIntent)])
        self.assertEqual(E.relation(engine.state, "fac_a", "fac_b"), "alliance")
        after, _ = processes.evaluate_decisions(engine.state, E.config(), None, 0)
        self.assertNotIn("reg_b1", [i.target_region for i in after if isinstance(i, InvasionIntent)])

    def test_no_threat_no_proposal(self):
        intents, _ = processes.evaluate_decisions(E.two_world(), E.config(), None, 0)
        self.assertEqual(intents, [])

    def test_refusal_changes_nothing(self):
        world = E.threat_world()
        world["persons"]["per_b1"]["stats"]["politics"] = 20
        engine = resolve(world, [proposal()])
        self.assertEqual(reasons(engine), ["target_refused"])
        self.assertIsNone(E.relation(engine.state, "fac_a", "fac_b"))

    def test_same_month_hostility_rejects(self):
        invasion = InvasionIntent("fac_b", "per_b1", "per_b1", "reg_b1", "reg_a1", 300, 40, 150)
        intrigue = IntrigueIntent("fac_a", "per_a1", "person", "per_b2", 80)
        for kwargs in ({"invasions": [invasion]}, {"intrigues": [intrigue]}):
            engine = resolve(E.threat_world(), [proposal()], **kwargs)
            self.assertEqual(reasons(engine), ["conflicting_hostile_action"])

    def test_war_rejects(self):
        world = E.threat_world()
        world["relations"].append({"between": ["fac_a", "fac_b"], "kind": "war"})
        self.assertEqual(reasons(resolve(world, [proposal()])), ["at_war"])

    def test_mutual_proposals_settle_once(self):
        engine = resolve(E.threat_world(), [proposal(), proposal("fac_b", "fac_a", 90)])
        self.assertEqual(len(E.records(engine, "alliance_formed")), 1)
        self.assertEqual(E.relation(engine.state, "fac_a", "fac_b"), "alliance")

    def test_pairs_resolve_by_score_then_ids(self):
        world = E.threat_world()
        world["factions"]["fac_d"] = W.faction("per_d1")
        world["persons"]["per_d1"] = W.person("fac_d", "head")
        proposals = [proposal("fac_a", "fac_b", 95), proposal("fac_d", "fac_b", 120),
                     proposal("fac_a", "fac_d", 95)]
        for order in (proposals, proposals[::-1]):
            engine = resolve(world, order)
            self.assertEqual([r["roles"]["factions"] for r in engine.chronicle],
                             [["fac_b", "fac_d"], ["fac_a", "fac_b"], ["fac_a", "fac_d"]])


class SucceededProposerTest(unittest.TestCase):
    """打診した当主が同月に死に、成人後継者が継いだ場合（§11-5）。"""

    def resolve_after_death(self, proposals):
        engine = E.engine_for(E.threat_world())
        processes.kill_person(engine.ctx, "per_a1", None, "test")
        processes.resolve_deaths_and_succession(engine.ctx)
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")
        repertoire.resolve_alliances(engine.ctx, proposals, [], [])
        E.check(engine)
        return engine

    def test_one_way_proposal_dies_with_the_head(self):
        engine = self.resolve_after_death([proposal()])
        self.assertEqual(reasons(engine), ["proposer_incapacitated"])
        self.assertEqual(E.records(engine, "alliance_formed"), [])
        self.assertIsNone(E.relation(engine.state, "fac_a", "fac_b"))

    def test_mutual_proposal_keeps_only_the_living_side(self):
        engine = self.resolve_after_death([proposal(), proposal("fac_b", "fac_a", 90)])
        records = [r for r in engine.chronicle if r["roles"].get("factions") == ["fac_a", "fac_b"]]
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["roles"]["proposers"], ["fac_b"])


def campaign_world(phase):
    world = E.two_world()
    W.add_campaign(world, "cmp-x", attacker="fac_a", commander="per_a2", origin="reg_a1",
                   target="reg_b1", troops=300, supply=60, phase=phase)
    return world


class OngoingCampaignTest(unittest.TestCase):
    def assert_withdrawn(self, engine):
        c = engine.state["campaigns"]["cmp-x"]
        self.assertEqual((c["phase"], c["objective_outcome"]), ("aborted", "aborted_alliance_formed"))
        region = engine.state["regions"]["reg_b1"]
        self.assertEqual((region["controller"], region["occupier"]), ("fac_b", None))

    def test_set_relation_withdraws_campaigns(self):
        for phase in ("marching", "occupying"):
            iv = {"month_index": E.START, "kind": "set_relation",
                  "between": ["fac_a", "fac_b"], "relation": "alliance"}
            engine = E.engine_for(campaign_world(phase), interventions=[iv])
            engine.step_month(E.START)
            self.assert_withdrawn(engine)

    def test_formed_alliance_withdraws_campaigns(self):
        world = campaign_world("occupying")
        world["factions"]["fac_c"] = W.faction("per_c1")
        world["persons"]["per_c1"] = W.person("fac_c", "head")
        world["regions"]["reg_c1"] = E.quiet_region("fac_c", ["reg_a1", "reg_b2"], garrison=3000)
        world["regions"]["reg_a1"]["neighbors"].append("reg_c1")
        world["regions"]["reg_b2"]["neighbors"].append("reg_c1")
        world["relations"] = [{"between": [f, "fac_c"], "kind": "war"} for f in ("fac_a", "fac_b")]
        engine = resolve(world, [proposal()])
        self.assert_withdrawn(engine)

    def test_consolidation_does_not_take_an_ally(self):
        world = campaign_world("occupying")
        world["relations"] = [{"between": ["fac_a", "fac_b"], "kind": "truce"}]
        engine = E.engine_for(world)
        processes.resolve_campaigns_and_battles(engine.ctx)
        self.assert_withdrawn(engine)
        E.check(engine)


if __name__ == "__main__":
    unittest.main()
