"""E1 受入試験: W-125 §10 の T02・T03・T04・T05・T09（人工世界。史実再現の合格ではない）。"""
import json
import random
import unittest

from engine.incident import (IncidentConfig, IncidentEngine, InvariantViolationError,
                             InvasionIntent, canonical_state_hash, validate_invariants)
from engine.incident import processes
from tests.fixtures import e1_worlds as W

M = W.START


def kinds(engine, kind, **match):
    return [i for i in engine.chronicle
            if i["kind"] == kind and all(i.get(k) == v for k, v in match.items())]


def stage_engine(world, **kwargs):
    """過程を個別に呼ぶためのエンジン（経済と意思決定を通さない）。"""
    engine = IncidentEngine(world, **kwargs)
    engine.ctx.month_index = M
    return engine


def launch(engine, intents):
    processes.resolve_conflicts_and_launch(engine.ctx, intents)
    validate_invariants(engine.state)


def fight(engine):
    processes.resolve_campaigns_and_battles(engine.ctx)
    validate_invariants(engine.state)


def intent(troops, supply, attacker="fac_a", commander="per_a1", head=None,
           origin="reg_1", target="reg_2", score=200):
    return InvasionIntent(attacker, head or commander, commander, origin, target, troops, supply, score)


class FixedRNG:
    """戦闘の振れを0、指揮官の死亡判定を必ず成立させる。"""

    def __init__(self):
        self.counters = {}

    def roll(self, purpose, scope_id):
        value = 500 if purpose == "battle" else 0
        return value, {"purpose": purpose, "scope_id": scope_id, "seq": 0, "value": value}


class T02ClosedLoop(unittest.TestCase):
    def run_world(self, leadership, tweak=None):
        world = W.ab_world()
        world["persons"]["per_b1"]["stats"]["leadership"] = leadership
        if tweak:
            tweak(world)
        engine = IncidentEngine(world, world_seed=7)
        engine.run(end=M + 3)  # 4か月
        return engine

    def test_t02_closed_loop_stat_counterfactual(self):
        base, weak = self.run_world(90), self.run_world(10)
        first_base = kinds(base, "battle", month_index=M)[0]
        first_weak = kinds(weak, "battle", month_index=M)[0]
        # ① 直後の実状態の差（損耗）
        self.assertGreater(first_weak["outcome"]["defender_losses"],
                           first_base["outcome"]["defender_losses"])
        self.assertLess(first_weak["outcome"]["attacker_losses"],
                        first_base["outcome"]["attacker_losses"])
        # ② 数か月後の二次効果（支配・動員余力）
        self.assertEqual(base.state["regions"]["reg_2"]["controller"], "fac_b")
        self.assertEqual(weak.state["regions"]["reg_2"]["controller"], "fac_a")
        self.assertGreater(weak.state["factions"]["fac_a"]["maintainable_troops"],
                           base.state["factions"]["fac_a"]["maintainable_troops"])

    def test_t02_counterexample_overwhelming_defender(self):
        def fortress(world):
            world["regions"]["reg_2"].update(garrison=3000, supply_stock=2000, population=60000,
                                             terrain="fort")

        weak = self.run_world(10, fortress)
        self.assertEqual(weak.state["regions"]["reg_2"]["controller"], "fac_b")
        self.assertIsNone(weak.state["regions"]["reg_2"]["occupier"])
        for battle in kinds(weak, "battle"):
            self.assertNotEqual(battle["outcome"]["battle_outcome"], "attacker_victory")


class T03Resources(unittest.TestCase):
    def marching(self, origin_supply, troops, garrison, supply_requested=None):
        world = W.ab_world()
        world["regions"]["reg_1"].update(mobilizable_troops=troops, supply_stock=origin_supply)
        world["regions"]["reg_2"].update(garrison=garrison)
        engine = stage_engine(world)
        launch(engine, [intent(troops, supply_requested or origin_supply)])
        cid = f"cmp-{M}-fac_a-reg_2"
        committed = engine.state["campaigns"][cid]["supply_carried"]
        fight(engine)
        return engine, committed, kinds(engine, "battle")[0]

    def test_t03_marching_army_without_supply(self):
        engine, committed, hungry = self.marching(20, 600, 100)
        self.assertEqual(committed, 20)
        self.assertEqual(hungry["outcome"]["battle_outcome"], "attacker_victory")
        self.assertEqual(hungry["outcome"]["objective_outcome"], "failed_insufficient_force_or_supply")
        self.assertIsNone(engine.state["regions"]["reg_2"]["occupier"])
        _, _, fed = self.marching(100, 600, 100)
        self.assertEqual(fed["outcome"]["objective_outcome"], "occupied")
        # 同条件（守備300）なら、無補給の側は損耗が増え、与える損害が減る
        _, _, hungry = self.marching(20, 600, 300)
        _, _, fed = self.marching(100, 600, 300)
        self.assertGreater(hungry["outcome"]["attacker_losses"], fed["outcome"]["attacker_losses"])
        self.assertLess(hungry["outcome"]["defender_losses"], fed["outcome"]["defender_losses"])

    def test_t03_occupying_army_starves(self):
        world = W.ab_world()
        world["regions"]["reg_1"].update(kokudaka=0, supply_stock=0)
        world["factions"]["fac_a"]["treasury_supply"] = 0
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=400, supply=0, phase="occupying")
        engine = IncidentEngine(world)
        engine.step_month(M)
        event = kinds(engine, "supply_exhausted")[0]
        self.assertEqual(event["outcome"]["attrition"], 100)
        self.assertIsNone(engine.state["regions"]["reg_2"]["occupier"])
        self.assertEqual(engine.state["regions"]["reg_2"]["controller"], "fac_b")
        self.assertEqual(engine.state["campaigns"]["cmp_x"]["phase"], "retreated")
        self.assertEqual(engine.state["regions"]["reg_1"]["population"], 20000 - 100)

    def test_t03_victory_without_occupation(self):
        _, _, held = self.marching(400, 900, 300)
        self.assertEqual(held["outcome"]["battle_outcome"], "attacker_victory")
        self.assertEqual(held["outcome"]["objective_outcome"], "failed_garrison_held")

        engine, committed, dry = self.marching(20, 300, 40)
        self.assertEqual(committed, 20)
        self.assertEqual(dry["outcome"]["battle_outcome"], "attacker_victory")
        self.assertEqual(dry["outcome"]["objective_outcome"], "failed_insufficient_force_or_supply")
        self.assertEqual(engine.state["regions"]["reg_2"]["controller"], "fac_b")

        world = W.ab_world()
        world["regions"]["reg_2"].update(garrison=20)
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=120, supply=50)
        engine = stage_engine(world)
        fight(engine)
        few = kinds(engine, "battle")[0]["outcome"]
        self.assertEqual(few["battle_outcome"], "attacker_victory")
        self.assertEqual(few["objective_outcome"], "failed_insufficient_force_or_supply")
        self.assertIsNone(engine.state["regions"]["reg_2"]["occupier"])

    def test_t03_consecutive_defeats_stop_reinvasion(self):
        world = W.ab_world()
        world["regions"]["reg_2"].update(garrison=900, supply_stock=2000, population=40000,
                                         terrain="fort")
        engine = IncidentEngine(world)
        engine.run()
        launched = [i["month_index"] for i in kinds(engine, "invasion_launched")]
        self.assertGreaterEqual(len(launched), 2)
        self.assertNotIn(launched[-1] + 1, launched)
        stopped = engine.decision_log[launched[-1] + 1 - M]["factions"][0]
        self.assertNotEqual(stopped["reason"], "invade")
        first_two = kinds(engine, "battle")[:2]
        self.assertTrue(all(b["outcome"]["battle_outcome"] == "defender_victory" for b in first_two))
        self.assertLess(first_two[1]["pre_state_ref"]["attacker_troops"],
                        first_two[0]["pre_state_ref"]["attacker_troops"])

    def test_t03_population_kokudaka_and_troops_are_independent(self):
        def economy(**change):
            world = W.ab_world()
            world["regions"]["reg_3"].update(garrison=0, mobilizable_troops=0, supply_stock=0, **change)
            engine = IncidentEngine(world)
            engine.run(end=M + 3)
            r = engine.state["regions"]["reg_3"]
            return r["garrison"] + r["mobilizable_troops"], r["supply_stock"]

        base = economy()
        self.assertLess(economy(population=1000)[0], base[0])
        self.assertLess(economy(kokudaka=100)[1], base[1])

        def battle(garrison):
            engine, _, record = self.marching(400, 900, garrison)
            return engine.state["regions"]["reg_2"], record["outcome"]

        small_region, small = battle(200)
        large_region, large = battle(600)
        self.assertNotEqual(small["attacker_losses"], large["attacker_losses"])
        for region, outcome in ((small_region, small), (large_region, large)):
            self.assertEqual(region["kokudaka"], 3000)
            self.assertEqual(region["population"], 5000 - outcome["defender_losses"])

    def test_t03_occupation_yields_no_tax_and_consolidation_disperses(self):
        world = W.ab_world()
        world["regions"]["reg_2"].update(mobilizable_troops=80, garrison=60)
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=400, supply=100, phase="occupying")
        engine = stage_engine(world)
        stock = engine.state["regions"]["reg_2"]["supply_stock"]
        processes.advance_economy_and_supply(engine.ctx)
        self.assertEqual(engine.state["regions"]["reg_2"]["supply_stock"], stock)
        carried = engine.state["campaigns"]["cmp_x"]["supply_carried"]
        fight(engine)
        r = engine.state["regions"]["reg_2"]
        self.assertEqual((r["controller"], r["occupier"], r["garrison"], r["mobilizable_troops"]),
                         ("fac_a", None, 400, 0))
        self.assertEqual(r["supply_stock"], stock + carried)
        diffs = {d["path"]: d["after"] for d in kinds(engine, "control_changed")[0]["state_diffs"]}
        self.assertEqual(diffs["regions.reg_2.dispersed_garrison"], 60)
        self.assertEqual(diffs["regions.reg_2.dispersed_mobilizable"], 80)

    def test_t03_liberation_adds_to_garrison(self):
        world = W.ab_world()
        world["persons"]["per_a2"]["stats"].update(leadership=95, intellect=95)
        world["regions"]["reg_2"].update(mobilizable_troops=80, garrison=60)
        W.add_campaign(world, "cmp_occ", attacker="fac_a", commander="per_a2", origin="reg_1",
                       target="reg_2", troops=160, supply=10, phase="occupying")
        W.add_campaign(world, "cmp_lib", attacker="fac_b", commander="per_b1", origin="reg_3",
                       target="reg_2", troops=800, supply=100)
        engine = stage_engine(world)
        fight(engine)
        record = kinds(engine, "battle")[0]
        self.assertEqual(record["outcome"]["objective_outcome"], "liberated")
        r = engine.state["regions"]["reg_2"]
        self.assertEqual((r["controller"], r["occupier"], r["mobilizable_troops"]), ("fac_b", None, 80))
        self.assertEqual(r["garrison"], 60 + 800 - record["outcome"]["attacker_losses"])
        self.assertEqual(engine.state["campaigns"]["cmp_occ"]["phase"], "retreated")

    def test_t03_invariants_reject_negative_and_bad_interventions(self):
        world = W.ab_world()
        world["regions"]["reg_1"]["garrison"] = -1
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(world)
        bad = [
            {"kind": "unknown"},
            {"kind": "set_resource", "target_type": "region", "target_id": "reg_1",
             "field": "garrison", "value": -5},
            {"kind": "set_resource", "target_type": "region", "target_id": "reg_1",
             "field": "controller", "value": 1},
        ]
        for iv in bad:
            engine = IncidentEngine(W.ab_world(), interventions=[dict(iv, month_index=M)])
            with self.assertRaises(ValueError):
                engine.step_month(M)


class T04SameMonthConflicts(unittest.TestCase):
    def test_t04_two_factions_contend_for_one_region(self):
        engine = IncidentEngine(W.abc_world())
        engine.step_month(M)
        conflict = kinds(engine, "conflict_resolved")[0]
        order = conflict["outcome"]["order"]
        self.assertEqual(order, [f"cmp-{M}-fac_a-reg_2", f"cmp-{M}-fac_c-reg_2"])
        first, second = kinds(engine, "battle")
        self.assertEqual(first["outcome"]["objective_outcome"], "occupied")
        self.assertEqual(second["roles"]["defender"], "fac_a")
        self.assertEqual(second["pre_state_ref"]["occupier"], "fac_a")
        validate_invariants(engine.state)
        again = IncidentEngine(W.abc_world())
        again.step_month(M)
        self.assertEqual(engine.chronicle, again.chronicle)

    def test_t04_allies_do_not_fight_each_other(self):
        world = W.abc_world()
        world["relations"].append({"between": ["fac_a", "fac_c"], "kind": "alliance"})
        engine = IncidentEngine(world)
        engine.step_month(M)
        self.assertEqual(len(kinds(engine, "battle")), 1)
        self.assertEqual(engine.state["campaigns"][f"cmp-{M}-fac_c-reg_2"]["objective_outcome"],
                         "aborted_ally_occupied")

    def test_t04_same_troops_cannot_be_committed_twice(self):
        engine = stage_engine(W.abc_world())
        engine.state["regions"]["reg_1"]["neighbors"] = ["reg_2", "reg_4"]
        launch(engine, [intent(800, 100, score=210),
                        intent(800, 100, target="reg_4", score=200)])
        self.assertEqual(len(engine.state["campaigns"]), 1)
        rejected = kinds(engine, "intent_rejected")[0]
        self.assertEqual(rejected["outcome"]["reason"], "insufficient_resources")
        # 残り300で足りる場合は切り詰めて成立し、指揮官は別人になる（総数は900を超えない）
        engine = stage_engine(W.abc_world())
        launch(engine, [intent(600, 100, score=210), intent(600, 100, target="reg_4", score=200)])
        campaigns = engine.state["campaigns"]
        self.assertEqual(sum(c["troops_active"] for c in campaigns.values()), 900)
        self.assertEqual(engine.state["regions"]["reg_1"]["mobilizable_troops"], 0)
        self.assertEqual(sorted(c["commander"] for c in campaigns.values()), ["per_a1", "per_a2"])

    def test_t04_resources_depleted_after_decision(self):
        iv = {"month_index": M, "kind": "set_resource", "target_type": "region", "target_id": "reg_1",
              "field": "mobilizable_troops", "value": 50}
        engine = IncidentEngine(W.ab_world(), interventions=[iv])
        engine.step_month(M)
        self.assertEqual(kinds(engine, "intent_rejected")[0]["outcome"]["reason"], "insufficient_resources")
        self.assertEqual(engine.state["campaigns"], {})
        self.assertEqual(engine.state["regions"]["reg_1"]["mobilizable_troops"], 50)

    def test_t04_head_dies_in_the_month_of_decision(self):
        engine = IncidentEngine(W.ab_world(), interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"}])
        engine.step_month(M)
        self.assertEqual(engine.decision_log[0]["factions"][0]["reason"], "invade")
        self.assertEqual(kinds(engine, "intent_rejected")[0]["outcome"]["reason"], "head_or_commander_dead")
        self.assertEqual(kinds(engine, "invasion_launched"), [])
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")


def shuffled(world, seed=3):
    rnd = random.Random(seed)

    def mix(value, key=None):
        if isinstance(value, dict):
            keys = list(value)
            rnd.shuffle(keys)
            return {k: mix(value[k], k) for k in keys}
        if isinstance(value, list):
            items = [mix(v) for v in value]
            if key in ("relations", "neighbors", "between"):
                rnd.shuffle(items)
            return items
        return value

    return mix(world)


def two_theatres():
    """abc_world と、どこにも隣接しない D/E の戦線。"""
    world = W.abc_world()
    other = W.ab_world()
    rename = {"fac_a": "fac_d", "fac_b": "fac_e", "per_a1": "per_d1", "per_a2": "per_d2",
              "per_b1": "per_e1", "per_b2": "per_e2", "reg_1": "reg_7", "reg_2": "reg_8",
              "reg_3": "reg_9"}
    text = json.dumps(other)
    for old, new in rename.items():
        text = text.replace(f'"{old}"', f'"{new}"')
    other = json.loads(text)
    for section in ("factions", "persons", "regions"):
        world[section].update(other[section])
    world["relations"] += other["relations"]
    return world


class T05Determinism(unittest.TestCase):
    def run_world(self, world=None, **kwargs):
        engine = IncidentEngine(world or W.abc_world(), world_seed=11, amplitude=100, **kwargs)
        engine.run()
        return engine

    def assertSameRun(self, a, b):
        self.assertEqual(canonical_state_hash(a.state), canonical_state_hash(b.state))
        self.assertEqual(a.chronicle, b.chronicle)
        self.assertEqual(a.rng_counters, b.rng_counters)

    def test_t05_rerun_and_input_order(self):
        base = self.run_world()
        self.assertTrue(base.rng_counters)
        self.assertSameRun(base, self.run_world())
        self.assertSameRun(base, self.run_world(shuffled(W.abc_world())))

    def test_t05_save_and_resume(self):
        base = self.run_world()
        partial = IncidentEngine(W.abc_world(), world_seed=11, amplitude=100)
        partial.run(end=M + 4)
        resumed = IncidentEngine.from_snapshot(json.loads(json.dumps(partial.to_snapshot())))
        resumed.run()
        self.assertSameRun(base, resumed)
        with self.assertRaises(ValueError):
            resumed.step_month(M)

    def test_t05_intervention_does_not_leak_into_unrelated_actors(self):
        base = self.run_world(two_theatres())
        changed = self.run_world(two_theatres(), interventions=[
            {"month_index": M + 2, "kind": "kill_person", "person_id": "per_d1"}])
        self.assertNotEqual(base.chronicle, changed.chronicle)

        def before(engine):
            return [i for i in engine.chronicle if i["month_index"] < M + 2]

        self.assertEqual(before(base), before(changed))

        def unrelated(engine):
            regions = {"reg_1", "reg_2", "reg_3", "reg_4"}
            return [(i["month_index"], i["kind"], i["campaign_id"], i["outcome"], i["rng_traces"])
                    for i in engine.chronicle if i["region_id"] in regions]

        self.assertEqual(unrelated(base), unrelated(changed))

        def counters(engine):
            return {k: v for k, v in engine.rng_counters.items()
                    if not any(x in k for x in ("fac_d", "fac_e", "per_d", "per_e"))}

        self.assertEqual(counters(base), counters(changed))


class T09HeadDeath(unittest.TestCase):
    def kill(self, heir_status="known", heirs=("per_a2",), also=()):
        world = W.ab_world()
        world["factions"]["fac_a"].update(heir_status=heir_status, heirs=list(heirs))
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=400, supply=100, phase="occupying")
        engine = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": pid} for pid in ("per_a1",) + also])
        engine.run(end=M + 2)
        return engine

    def assertDeadStopped(self, engine, pid="per_a1"):
        p = engine.state["persons"][pid]
        self.assertFalse(p["alive"])
        self.assertIsNone(p["active_campaign_id"])
        death = next(i for i in kinds(engine, "person_died") if i["roles"]["person"] == pid)
        after = engine.chronicle[engine.chronicle.index(death) + 1:]
        for record in after:
            for role in ("attacker_commander", "defender_commander"):
                if record["kind"] in ("invasion_launched", "battle"):
                    self.assertNotEqual(record["roles"].get(role), pid)
        return death

    def test_t09_known_heir_succeeds(self):
        engine = self.kill()
        death = self.assertDeadStopped(engine)
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertEqual(engine.state["persons"]["per_a2"]["role"], "head")
        self.assertEqual(engine.state["campaigns"]["cmp_x"]["phase"], "aborted")
        self.assertIsNone(engine.state["regions"]["reg_2"]["occupier"])
        retreat = kinds(engine, "retreat", campaign_id="cmp_x")[0]
        returned = {d["path"]: d["after"] - d["before"] for d in retreat["state_diffs"]
                    if d["path"] == "regions.reg_1.mobilizable_troops"}
        self.assertEqual(returned["regions.reg_1.mobilizable_troops"], 400)
        for record in (retreat, kinds(engine, "succession")[0]):
            self.assertEqual(record["causal_links"], [death["incident_id"]])

    def test_t09_unknown_heir_is_regency_not_extinction(self):
        engine = self.kill("unknown", ())
        self.assertDeadStopped(engine)
        f = engine.state["factions"]["fac_a"]
        self.assertEqual((f["exists"], f["status"], f["head"]), (True, "regency", None))
        self.assertEqual(engine.state["regions"]["reg_1"]["controller"], "fac_a")
        self.assertEqual(kinds(engine, "invasion_launched"), [])
        self.assertEqual(kinds(engine, "faction_extinct"), [])

    def test_t09_no_heir_or_all_heirs_dead_is_extinction(self):
        for engine in (self.kill("none", ()), self.kill(also=("per_a2",))):
            f = engine.state["factions"]["fac_a"]
            self.assertEqual((f["exists"], f["status"], f["head"]), (False, "extinct", None))
            r = engine.state["regions"]["reg_1"]
            self.assertEqual((r["controller"], r["garrison"], r["mobilizable_troops"]), (None, 0, 0))
            self.assertIsNone(engine.state["regions"]["reg_2"]["occupier"])
            self.assertEqual(engine.state["campaigns"]["cmp_x"]["troops_active"], 0)
            validate_invariants(engine.state)
        retainer = self.kill("none", ()).state["persons"]["per_a2"]
        self.assertEqual((retainer["alive"], retainer["faction"]), (True, None))

    def test_t09_extinct_faction_land_passes_to_occupier(self):
        world = W.ab_world()
        world["factions"]["fac_b"].update(heir_status="none", heirs=[])
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=400, supply=100, phase="occupying")
        engine = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_b1"}])
        engine.step_month(M)
        self.assertEqual(engine.state["regions"]["reg_2"]["controller"], "fac_a")
        self.assertEqual(engine.state["regions"]["reg_2"]["garrison"], 400)
        self.assertIsNone(engine.state["regions"]["reg_3"]["controller"])
        self.assertEqual(engine.state["campaigns"]["cmp_x"]["phase"], "completed")

    def test_t09_head_killed_in_battle(self):
        world = W.ab_world()
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=1, supply=10, phase="occupying")
        W.add_campaign(world, "cmp_y", attacker="fac_b", commander="per_b1", origin="reg_3",
                       target="reg_2", troops=500, supply=100)
        engine = stage_engine(world)
        fight(engine)
        death = self.assertDeadStopped(engine)
        self.assertEqual(death["causal_links"], [kinds(engine, "battle")[0]["incident_id"]])
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertEqual(engine.state["campaigns"]["cmp_x"]["phase"], "aborted")
        self.assertEqual(kinds(engine, "battle")[0]["outcome"]["objective_outcome"], "liberated")

    def test_t09_defender_extinct_during_battle(self):
        """戦闘中に守備側が断絶しても、その戦闘の占領判定は後始末前の残兵で行う。"""
        world = W.ab_world()
        world["factions"]["fac_b"].update(heir_status="none", heirs=[])
        world["regions"]["reg_2"].update(garrison=400)
        W.add_campaign(world, "cmp_x", attacker="fac_a", commander="per_a1", origin="reg_1",
                       target="reg_2", troops=900, supply=200)
        engine = stage_engine(world, amplitude=100, config=IncidentConfig(COMMANDER_DEATH_RISK=0))
        engine.ctx.rng = FixedRNG()
        fight(engine)
        self.assertFalse(engine.state["factions"]["fac_b"]["exists"])
        self.assertEqual(kinds(engine, "battle")[0]["outcome"]["objective_outcome"], "failed_garrison_held")
        r = engine.state["regions"]["reg_2"]
        self.assertEqual((r["controller"], r["garrison"], r["occupier"]), (None, 0, None))
        # 攻撃側の指揮官（当主）は大敗していないので生存
        self.assertTrue(engine.state["persons"]["per_a1"]["alive"])

    def test_t09_undefended_region_kills_nobody(self):
        world = W.ab_world()
        world["regions"]["reg_2"].update(garrison=0, mobilizable_troops=0)
        engine = stage_engine(world, amplitude=100)
        launch(engine, [intent(600, 100)])
        fight(engine)
        self.assertEqual(kinds(engine, "battle")[0]["outcome"]["objective_outcome"], "occupied")
        self.assertEqual(kinds(engine, "person_died"), [])
        self.assertTrue(all(p["alive"] for p in engine.state["persons"].values()))


if __name__ == "__main__":
    unittest.main()
