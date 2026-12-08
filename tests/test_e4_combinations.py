"""E4: 組合せ副作用、決定性、匿名対照、不変条件の負例。"""
import copy
import json
import unittest

from engine.incident import (AllianceProposalIntent, IncidentEngine, IntrigueIntent,
                             InvariantViolationError, PurposeRNG, canonical_state_hash, processes,
                             repertoire, validate_invariants)
from tests.fixtures import e1_worlds as W
from tests.fixtures import e4_worlds as E


def chain_world():
    """調略 → 独立 → 守りの分割 → 侵攻・占領 が続けて起きる名なし世界。"""
    world = E.two_world()
    world["persons"]["per_a1"]["stats"].update(ambition=40, leadership=40, intellect=90)
    world["persons"]["per_b2"]["stats"].update(ambition=80, leadership=20, valor=20, intellect=50, loyalty=50)
    world["regions"]["reg_a1"].update(population=14000, garrison=800, mobilizable_troops=600, supply_stock=400)
    for rid in ("reg_b1", "reg_b2"):
        world["regions"][rid].update(population=8000, garrison=800)
    return world


def chain_config():
    return E.config(MAX_RESIDUAL_GARRISON_FOR_OCCUPATION=1000)


def shuffled(world):
    """順序に意味のない入力（辞書・関係・隣接）を逆順にする。"""
    def reverse(value):
        if isinstance(value, dict):
            return {k: reverse(value[k]) for k in reversed(list(value))}
        return value

    out = reverse(copy.deepcopy(world))
    out["relations"].reverse()
    for region in out["regions"].values():
        region["neighbors"].reverse()
    return out


class CombinationTest(unittest.TestCase):
    def test_causal_chain(self):
        engine = IncidentEngine(chain_world(), config=chain_config())
        for month in range(E.START, E.START + 3):
            engine.step_month(month)
        order = [r["kind"] for r in engine.chronicle]
        expected = ["intrigue_succeeded", "defection_succeeded", "invasion_launched", "battle"]
        self.assertEqual([k for k in order if k in expected], expected)
        self.assertEqual(engine.state["regions"]["reg_b1"]["occupier"], "fac_a")

    def test_alliance_and_exposure_on_one_pair(self):
        world = E.threat_world()
        world["persons"]["per_b1"]["stats"]["intellect"] = 100
        world["persons"]["per_a1"]["stats"]["intellect"] = 10
        world["persons"]["per_b2"]["stats"]["loyalty"] = 60
        engine = E.engine_for(world)
        processes.resolve_conflicts_and_launch(engine.ctx, [
            AllianceProposalIntent("fac_a", "per_a1", "fac_b", 100),
            IntrigueIntent("fac_a", "per_a1", "person", "per_b2", 80),
        ])
        self.assertEqual(E.relation(engine.state, "fac_a", "fac_b"), "hostile")
        E.check(engine)

    def test_upkeep_starves_the_occupation(self):
        def run(infiltrate):
            world = E.infiltration_world()
            for region in world["regions"].values():
                region.update(kokudaka=0, supply_stock=0)
            world["factions"]["fac_a"]["treasury_supply"] = 30
            world["persons"]["per_a3"] = W.person("fac_a")
            W.add_campaign(world, "cmp-x", attacker="fac_a", commander="per_a3", origin="reg_a1",
                           target="reg_b2", troops=300, supply=0, phase="occupying")
            if infiltrate:
                E.add_infiltration(world)
            engine = IncidentEngine(world, config=E.config(CONSOLIDATION_MONTHS=10))
            engine.step_month(E.START)
            engine.step_month(E.START + 1)
            return E.records(engine, "supply_exhausted")

        self.assertEqual(run(False), [])
        self.assertEqual(len(run(True)), 1)


class DeterminismTest(unittest.TestCase):
    def worlds(self):
        return (E.infiltration_world(), chain_world(), E.threat_world())

    def run_months(self, world, months=8, **kwargs):
        engine = IncidentEngine(world, **kwargs)
        for month in range(E.START, E.START + months):
            engine.step_month(month)
        return engine

    def test_replay_order_and_resume(self):
        for world in self.worlds():
            for amplitude in (0, 100):
                kwargs = {"world_seed": 7, "amplitude": amplitude}
                base = self.run_months(world, **kwargs)
                for other in (self.run_months(world, **kwargs), self.run_months(shuffled(world), **kwargs)):
                    self.assertEqual(canonical_state_hash(other.state), canonical_state_hash(base.state))

                half = self.run_months(world, months=2, **kwargs)
                resumed = IncidentEngine.from_snapshot(json.loads(json.dumps(half.to_snapshot())))
                for month in range(E.START + 2, E.START + 8):
                    resumed.step_month(month)
                self.assertEqual(canonical_state_hash(resumed.state), canonical_state_hash(base.state))
                self.assertEqual(resumed.chronicle, base.chronicle)

    def test_rng_delta(self):
        self.assertEqual(repertoire._rng_delta(PurposeRNG(1), 0, "p", "s", 2500), 0)
        for divisor in (5000, 2500):
            traces = []
            delta = repertoire._rng_delta(PurposeRNG(1), 100, "p", "s", divisor, traces)
            self.assertEqual(delta, ((traces[0]["value"] - 500) * 100) // divisor)

    def test_renaming_ids_gives_the_same_story(self):
        # 勢力 ID は独立で生まれる "fac_ind_..." との並び順が変わらない名前にする
        names = {"fac_a": "fac_e", "fac_b": "fac_f", "per_a": "who_p", "per_b": "who_q",
                 "reg_a": "area_p", "reg_b": "area_q"}

        def replace(value, table):
            text = json.dumps(value, sort_keys=True)
            for old, new in table.items():
                text = text.replace(old, new)
            return json.loads(text)

        base = self.run_months(chain_world(), config=chain_config())
        anon = self.run_months(replace(chain_world(), names), config=chain_config())
        restore = {new: old for old, new in names.items()}
        self.assertEqual(replace(anon.chronicle, restore), replace(base.chronicle, {}))


class InvalidStateTest(unittest.TestCase):
    def base(self):
        world = E.infiltration_world()
        iid = E.add_infiltration(world)
        validate_invariants(world)
        return world, iid

    def assert_invalid(self, mutate):
        world, iid = self.base()
        mutate(world, world["infiltrations"][iid])
        with self.assertRaises(InvariantViolationError):
            validate_invariants(world)

    def test_invariants(self):
        def rel(*kinds):
            return lambda w, i: w.update(
                relations=[{"between": ["fac_a", "fac_b"], "kind": k} for k in kinds])

        def agent(**fields):
            return lambda w, i: w["persons"]["per_a2"].update(fields)

        def extra_agent_use(w, i):
            w["infiltrations"]["dup"] = dict(i, target_region="reg_b2")

        def ally_occupies(w, i):
            w["factions"]["fac_c"] = W.faction("per_c1")
            w["persons"]["per_c1"] = W.person("fac_c", "head")
            w["relations"] = [{"between": ["fac_a", "fac_c"], "kind": "truce"}]
            W.add_campaign(w, "cmp-x", attacker="fac_c", commander="per_c1", origin="reg_b1",
                           target="reg_b1", troops=100, supply=10, phase="occupying")

        def dead_subverter(w, i):
            w["factions"]["fac_x"] = W.faction(None, exists=False, status="extinct")
            w["persons"]["per_b2"]["subverted_by"] = "fac_x"

        def membership(**fields):
            entry = {"person": "per_a2", "house": "house_a", "kind": "birth", "from": None, "to": None}
            return lambda w, i: w.update(lineage={"memberships": [dict(entry, **fields)]})

        cases = (
            rel("alliance", "war"), rel("alliance"),
            lambda w, i: w.update(relations=[{"between": ["fac_a", "fac_a"], "kind": "war"}]),
            agent(alive=False), agent(role="de_facto_leader"), agent(active_campaign_id="cmp-x"),
            extra_agent_use, ally_occupies, dead_subverter,
            lambda w, i: w["persons"]["per_b2"]["stats"].update(loyalty=101),
            membership(kind="unknown"), membership(**{"from": 5, "to": 4}),
        )
        for index, mutate in enumerate(cases):
            with self.subTest(case=index):
                self.assert_invalid(mutate)

    def test_bad_interventions(self):
        bad = [{"kind": "set_stat", "person_id": "per_a2", "stat": "loyalty", "value": 101}]
        bad += [{"kind": "set_relation", "between": between, "relation": relation}
                for between, relation in ((["fac_a", "fac_a"], "war"), (["fac_a", "fac_x"], "war"),
                                          (["fac_a", "fac_b"], "friend"))]
        for iv in bad:
            with self.subTest(iv=iv):
                engine = IncidentEngine(E.two_world(), interventions=[dict(iv, month_index=E.START)])
                with self.assertRaises(ValueError):
                    engine.step_month(E.START)

    def test_rng_independent_of_input_copy(self):
        world, _ = self.base()
        before = copy.deepcopy(world)
        processes.evaluate_decisions(world, E.config(), PurposeRNG(1), 100)
        self.assertEqual(world, before)


if __name__ == "__main__":
    unittest.main()
