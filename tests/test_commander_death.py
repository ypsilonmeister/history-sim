"""合戦における指揮官の戦死モデル（Issue #23）の単体試験・E3 継承連動試験。"""
import unittest

from engine.incident import (IncidentConfig, IncidentEngine, processes,
                             validate_invariants)
from tests.fixtures import e1_worlds as W1
from tests.fixtures import e3_worlds as W3
from tests.fixtures import e4_worlds as W4

M = W1.START


def kinds(engine, kind, **match):
    return [i for i in engine.chronicle
            if i["kind"] == kind and all(i.get(k) == v for k, v in match.items())]


def stage_engine(world, **kwargs):
    engine = IncidentEngine(world, **kwargs)
    engine.ctx.month_index = M
    return engine


class ConstantRNG:
    """指定した固定値を返す乱数スタブ（負の揺らぎの床除算確認用）。"""

    def __init__(self, values):
        self.values = dict(values)
        self.counters = {}

    def roll(self, purpose, scope_id):
        key = f"{purpose}:{scope_id}"
        seq = self.counters.get(key, 0)
        self.counters[key] = seq + 1
        value = self.values.get(purpose, 0)
        return value, {"purpose": purpose, "scope_id": scope_id, "seq": seq, "value": value}


class CommanderDeathModelTests(unittest.TestCase):
    def test_stat_monotonicity_for_same_loss(self):
        """同じ損耗でも、追撃側が強いほど・自軍指揮官が弱いほど危険度が上がる。"""
        world = W1.ab_world()
        cfg = IncidentConfig()
        base_own = {"leadership": 60, "valor": 60, "intellect": 60}
        base_enemy = {"leadership": 60, "valor": 60, "intellect": 60}

        base_risk = processes.commander_death_risk(
            world, cfg, "reg_2", "fac_a", base_own, base_enemy, 1000, 500)
        stronger_enemy = processes.commander_death_risk(
            world, cfg, "reg_2", "fac_a", base_own,
            {"leadership": 80, "valor": 80, "intellect": 60}, 1000, 500)
        weaker_own = processes.commander_death_risk(
            world, cfg, "reg_2", "fac_a",
            {"leadership": 40, "valor": 60, "intellect": 40}, base_enemy, 1000, 500)
        stronger_own = processes.commander_death_risk(
            world, cfg, "reg_2", "fac_a",
            {"leadership": 80, "valor": 60, "intellect": 80}, base_enemy, 1000, 500)

        self.assertGreater(stronger_enemy, base_risk)
        self.assertGreater(weaker_own, base_risk)
        self.assertLess(stronger_own, base_risk)

    def test_threshold_boundary_exact_vs_minus_one(self):
        """閾値ちょうどは戦死、閾値未満（R+1 を閾値にした場合）は生存。"""
        world = W1.ab_world()
        world["regions"]["reg_2"]["terrain"] = "hill"
        stats = {"leadership": 60, "valor": 60, "intellect": 60}
        risk = processes.commander_death_risk(
            world, IncidentConfig(), "reg_2", "fac_a", stats, stats, 1000, 500)
        # 500 * 160 // 160 = 500 -> hill: 500 * 115 // 100 = 575
        self.assertEqual(risk, 575)

        eng_die = stage_engine(world, config=IncidentConfig(COMMANDER_DEATH_RISK=risk))
        traces_die = []
        self.assertEqual(
            "battle",
            processes.evaluate_commander_casualty(
                eng_die.ctx, "cmp_1", "reg_2", "per_a1", "fac_a", stats, stats,
                1000, 500, True, traces_die),
        )

        eng_live = stage_engine(world, config=IncidentConfig(COMMANDER_DEATH_RISK=risk + 1))
        traces_live = []
        self.assertIsNone(
            processes.evaluate_commander_casualty(
                eng_live.ctx, "cmp_1", "reg_2", "per_a1", "fac_a", stats, stats,
                1000, 500, True, traces_live),
        )

    def test_winner_and_stalemate_commanders_do_not_die(self):
        """勝者と引き分けの指揮官は閾値 0 でも戦死せず、乱数も引かない。"""
        # 1. 勝者は戦死しない
        world_win = W1.ab_world()
        world_win["regions"]["reg_2"].update(garrison=100)
        W1.add_campaign(world_win, "cmp_atk", attacker="fac_a", commander="per_a1",
                        origin="reg_1", target="reg_2", troops=900, supply=200)
        eng_win = stage_engine(world_win, amplitude=80, config=IncidentConfig(COMMANDER_DEATH_RISK=0))
        processes.resolve_campaigns_and_battles(eng_win.ctx)
        validate_invariants(eng_win.state)
        battle_win = kinds(eng_win, "battle")[0]
        self.assertEqual(battle_win["outcome"]["battle_outcome"], "attacker_victory")
        self.assertTrue(eng_win.state["persons"]["per_a1"]["alive"])
        self.assertFalse(eng_win.state["persons"]["per_b1"]["alive"])
        self.assertNotIn("battle_casualty:cmp_atk:per_a1", eng_win.rng_counters)

        # 2. 引き分けは双方とも戦死せず、battle_casualty 乱数も引かない
        world_draw = W1.ab_world()
        equal = {"leadership": 60, "valor": 60, "intellect": 60}
        world_draw["persons"]["per_a1"]["stats"].update(equal)
        world_draw["persons"]["per_b1"]["stats"].update(equal)
        world_draw["regions"]["reg_2"].update(garrison=500, terrain="plain")
        W1.add_campaign(world_draw, "cmp_draw", attacker="fac_a", commander="per_a1",
                        origin="reg_1", target="reg_2", troops=500, supply=200)
        eng_draw = stage_engine(world_draw, amplitude=80, config=IncidentConfig(COMMANDER_DEATH_RISK=0))
        eng_draw.ctx.rng = ConstantRNG({"battle": 500, "battle_casualty": 0})
        processes.resolve_campaigns_and_battles(eng_draw.ctx)
        validate_invariants(eng_draw.state)
        battle_draw = kinds(eng_draw, "battle")[0]
        self.assertEqual(battle_draw["outcome"]["battle_outcome"], "stalemate")
        self.assertTrue(eng_draw.state["persons"]["per_a1"]["alive"])
        self.assertTrue(eng_draw.state["persons"]["per_b1"]["alive"])
        self.assertFalse(any(t["purpose"] == "battle_casualty" for t in battle_draw["rng_traces"]))

    def test_home_survives_and_enemy_hill_dies_at_equal_stats_and_loss(self):
        """同能力・同損耗（600‰）で、自領は生存し他領（丘陵）は戦死する。"""
        world = W1.ab_world()
        world["regions"]["reg_2"]["terrain"] = "hill"
        stats = {"leadership": 60, "valor": 60, "intellect": 60}
        cfg = IncidentConfig()

        # 自領（fac_b が reg_2 で敗北、reg_3 に退路あり）: 600 * 75 // 100 = 450 < 650
        home_risk = processes.commander_death_risk(
            world, cfg, "reg_2", "fac_b", stats, stats, 1000, 600)
        # 他領（fac_a が reg_2 で敗北、reg_1 に退路あり）: 600 * 115 // 100 = 690 >= 650
        away_risk = processes.commander_death_risk(
            world, cfg, "reg_2", "fac_a", stats, stats, 1000, 600)
        self.assertEqual(home_risk, 450)
        self.assertEqual(away_risk, 690)

        eng = stage_engine(world)
        self.assertIsNone(processes.evaluate_commander_casualty(
            eng.ctx, "c1", "reg_2", "per_b1", "fac_b", stats, stats, 1000, 600, True, []))
        self.assertEqual("battle", processes.evaluate_commander_casualty(
            eng.ctx, "c1", "reg_2", "per_a1", "fac_a", stats, stats, 1000, 600, True, []))

    def test_home_without_retreat_route_dies_including_occupied_neighbor(self):
        """自領でも退路がなければ戦死（隣接が他勢力、または隣接自領が占領中）。"""
        cfg = IncidentConfig()
        stats = {"leadership": 60, "valor": 60, "intellect": 60}

        # 1. 隣接がすべて他勢力（reg_3 を fac_a 支配にする）
        world_cut = W1.ab_world()
        world_cut["regions"]["reg_3"]["controller"] = "fac_a"
        # 650 * 75 // 100 = 487 -> 退路なし: 487 * 140 // 100 = 681 >= 650
        risk_cut = processes.commander_death_risk(
            world_cut, cfg, "reg_2", "fac_b", stats, stats, 1000, 650)
        self.assertEqual(risk_cut, 681)

        # 2. 隣接自領（reg_3）が敵に占領中
        world_occ = W1.ab_world()
        W1.add_campaign(world_occ, "cmp_block", attacker="fac_a", commander="per_a2",
                        origin="reg_1", target="reg_3", troops=300, supply=60, phase="occupying")
        risk_occ = processes.commander_death_risk(
            world_occ, cfg, "reg_2", "fac_b", stats, stats, 1000, 650)
        self.assertEqual(risk_occ, 681)

        # 比較: 退路がある通常状態では 487 < 650 で生存
        world_open = W1.ab_world()
        risk_open = processes.commander_death_risk(
            world_open, cfg, "reg_2", "fac_b", stats, stats, 1000, 650)
        self.assertEqual(risk_open, 487)

        for w in (world_cut, world_occ):
            eng = stage_engine(w)
            self.assertEqual("battle", processes.evaluate_commander_casualty(
                eng.ctx, "c1", "reg_2", "per_b1", "fac_b", stats, stats, 1000, 650, True, []))
        eng_open = stage_engine(world_open)
        self.assertIsNone(processes.evaluate_commander_casualty(
            eng_open.ctx, "c1", "reg_2", "per_b1", "fac_b", stats, stats, 1000, 650, True, []))

    def test_occupier_defender_treated_as_enemy_land_and_liberator_attacker_as_home(self):
        """占領軍が守備側の場合は他領、解放軍が攻撃側の場合は自領として扱う。"""
        # 1. 占領軍（fac_a の per_a2）が守備側で敗北: controller=fac_b != fac_a → 他領（丘陵で 650*115//100=747 >= 650 → 戦死）
        world_def = W1.ab_world()
        equal = {"leadership": 60, "valor": 60, "intellect": 60}
        world_def["persons"]["per_a2"]["stats"].update(equal)
        world_def["persons"]["per_b1"]["stats"].update(equal)
        world_def["regions"]["reg_2"]["terrain"] = "hill"
        W1.add_campaign(world_def, "cmp_occ", attacker="fac_a", commander="per_a2",
                        origin="reg_1", target="reg_2", troops=200, supply=50, phase="occupying")
        W1.add_campaign(world_def, "cmp_lib", attacker="fac_b", commander="per_b1",
                        origin="reg_3", target="reg_2", troops=900, supply=200)
        eng_def = stage_engine(world_def)
        processes.resolve_campaigns_and_battles(eng_def.ctx)
        validate_invariants(eng_def.state)
        self.assertFalse(eng_def.state["persons"]["per_a2"]["alive"])
        self.assertEqual(eng_def.state["campaigns"]["cmp_occ"]["phase"], "aborted")

        # 2. 解放軍（fac_b の per_b1）が攻撃側で敗北: controller=fac_b == fac_b → 自領（650*75//100=487 < 650 → 生存）
        world_atk = W1.ab_world()
        world_atk["persons"]["per_a2"]["stats"].update(equal)
        world_atk["persons"]["per_b1"]["stats"].update(equal)
        world_atk["regions"]["reg_2"]["terrain"] = "hill"
        W1.add_campaign(world_atk, "cmp_occ", attacker="fac_a", commander="per_a2",
                        origin="reg_1", target="reg_2", troops=900, supply=200, phase="occupying")
        W1.add_campaign(world_atk, "cmp_lib", attacker="fac_b", commander="per_b1",
                        origin="reg_3", target="reg_2", troops=200, supply=50)
        eng_atk = stage_engine(world_atk)
        processes.resolve_campaigns_and_battles(eng_atk.ctx)
        validate_invariants(eng_atk.state)
        self.assertEqual(kinds(eng_atk, "battle")[0]["outcome"]["battle_outcome"], "defender_victory")
        self.assertTrue(eng_atk.state["persons"]["per_b1"]["alive"])

    def test_amplitude_zero_does_not_roll_battle_casualty(self):
        """振幅 0 の敗戦では battle_casualty の乱数を引かない。"""
        world = W1.ab_world()
        world["regions"]["reg_2"].update(garrison=900, terrain="hill")
        W1.add_campaign(world, "cmp_atk", attacker="fac_a", commander="per_a1",
                        origin="reg_1", target="reg_2", troops=200, supply=50)
        eng = stage_engine(world, amplitude=0)
        processes.resolve_campaigns_and_battles(eng.ctx)
        validate_invariants(eng.state)
        battle = kinds(eng, "battle")[0]
        self.assertEqual(battle["outcome"]["battle_outcome"], "defender_victory")
        self.assertFalse(any(t["purpose"] == "battle_casualty" for t in battle["rng_traces"]))
        self.assertFalse(any(k.startswith("battle_casualty:") for k in eng.rng_counters))

    def test_negative_jitter_uses_floor_division(self):
        """負の揺らぎが床除算（負の無限大方向への丸め）になる。"""
        # roll=999, amplitude=80, divisor=500 → (500 - 999) * 80 // 500 = -39920 // 500 = -80
        # 0 方向への丸めなら -79 になる
        world = W1.ab_world()
        stats = {"leadership": 60, "valor": 60, "intellect": 60}
        base_risk = processes.commander_death_risk(
            world, IncidentConfig(), "reg_2", "fac_a", stats, stats, 1000, 600)
        self.assertEqual(base_risk, 600)

        # 閾値 = base_risk - 79 (= 521): 床除算 (-80 -> 520) なら生存、切り捨て (-79 -> 521) なら戦死
        eng_live = stage_engine(world, amplitude=80, config=IncidentConfig(COMMANDER_DEATH_RISK=base_risk - 79))
        eng_live.ctx.rng = ConstantRNG({"battle_casualty": 999})
        self.assertIsNone(processes.evaluate_commander_casualty(
            eng_live.ctx, "c1", "reg_2", "per_a1", "fac_a", stats, stats, 1000, 600, True, []))

        # 閾値 = base_risk - 80 (= 520): 床除算 (-80 -> 520) でちょうど戦死
        eng_die = stage_engine(world, amplitude=80, config=IncidentConfig(COMMANDER_DEATH_RISK=base_risk - 80))
        eng_die.ctx.rng = ConstantRNG({"battle_casualty": 999})
        self.assertEqual("battle", processes.evaluate_commander_casualty(
            eng_die.ctx, "c1", "reg_2", "per_a1", "fac_a", stats, stats, 1000, 600, True, []))


class BattleDeathSuccessionTests(unittest.TestCase):
    """§5-2: 介入を使わず戦闘死から継承・摂政・断絶・作戦中止へ連動することを確認する。"""

    def _losing_attacker_world(self):
        """fac_a 当主 per_a1 が他領（丘陵）で大敗し、振幅 0 で戦死する人工世界。"""
        world = W3.lineage_ab_world()
        world["persons"]["per_a1"]["stats"].update(leadership=50, valor=50, intellect=50)
        world["persons"]["per_b1"]["stats"].update(leadership=90, valor=90, intellect=70)
        world["regions"]["reg_2"].update(garrison=900, terrain="hill")
        W1.add_campaign(world, "cmp_atk", attacker="fac_a", commander="per_a1",
                        origin="reg_1", target="reg_2", troops=250, supply=80)
        return world

    def test_known_heir_succeeds_on_battle_death(self):
        """後継候補あり: succession が起き、causal_links が死亡→戦闘を指す。"""
        world = self._losing_attacker_world()
        orig_mob = world["regions"]["reg_1"]["mobilizable_troops"]
        eng = stage_engine(world)
        processes.resolve_campaigns_and_battles(eng.ctx)
        validate_invariants(eng.state)

        battle = kinds(eng, "battle")[0]
        death = next(i for i in kinds(eng, "person_died") if i["roles"]["person"] == "per_a1")
        succ = kinds(eng, "succession")[0]
        retreat = kinds(eng, "retreat", campaign_id="cmp_atk")[0]

        self.assertEqual(death["outcome"]["reason"], "battle")
        self.assertEqual(death["causal_links"], [battle["incident_id"]])
        self.assertEqual(succ["causal_links"], [death["incident_id"]])
        self.assertEqual(eng.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertEqual(eng.state["campaigns"]["cmp_atk"]["phase"], "aborted")
        self.assertEqual(battle["outcome"]["objective_outcome"], "aborted_commander_died")
        returned_troops = 250 - battle["outcome"]["attacker_losses"]
        self.assertEqual(eng.state["regions"]["reg_1"]["mobilizable_troops"], orig_mob + returned_troops)
        self.assertEqual(retreat["causal_links"], [death["incident_id"]])

    def test_unknown_and_partial_heir_status_enter_regency_on_battle_death(self):
        """heir_status が unknown / partial なら succession_unknown で摂政に入る。"""
        for status in ("unknown", "partial"):
            with self.subTest(heir_status=status):
                world = self._losing_attacker_world()
                world["factions"]["fac_a"].update(heir_status=status, heirs=[])
                eng = stage_engine(world)
                processes.resolve_campaigns_and_battles(eng.ctx)
                validate_invariants(eng.state)

                death = next(i for i in kinds(eng, "person_died") if i["roles"]["person"] == "per_a1")
                unk = kinds(eng, "succession_unknown")[0]
                fa = eng.state["factions"]["fac_a"]
                self.assertEqual((fa["exists"], fa["status"], fa["head"]), (True, "regency", None))
                self.assertEqual(unk["causal_links"], [death["incident_id"]])
                self.assertEqual(kinds(eng, "faction_extinct"), [])

    def test_no_heir_triggers_extinction_absorbed_and_fragmented(self):
        """候補なし: absorbers ありなら吸収、なしなら分裂で faction_extinct。"""
        # 1. 吸収
        world_abs = self._losing_attacker_world()
        world_abs["factions"]["fac_a"].update(heir_status="none", heirs=[], absorbers=["fac_b"])
        eng_abs = stage_engine(world_abs)
        processes.resolve_campaigns_and_battles(eng_abs.ctx)
        validate_invariants(eng_abs.state)
        ext_abs = kinds(eng_abs, "faction_extinct")[0]
        self.assertFalse(eng_abs.state["factions"]["fac_a"]["exists"])
        self.assertEqual(ext_abs["outcome"]["disposition"], "absorbed")
        self.assertEqual(ext_abs["outcome"]["absorbed_by"], "fac_b")
        self.assertEqual(eng_abs.state["regions"]["reg_1"]["controller"], "fac_b")

        # 2. 分裂（無主化）
        world_frag = self._losing_attacker_world()
        world_frag["factions"]["fac_a"].update(heir_status="none", heirs=[], absorbers=[])
        eng_frag = stage_engine(world_frag)
        processes.resolve_campaigns_and_battles(eng_frag.ctx)
        validate_invariants(eng_frag.state)
        ext_frag = kinds(eng_frag, "faction_extinct")[0]
        self.assertFalse(eng_frag.state["factions"]["fac_a"]["exists"])
        self.assertEqual(ext_frag["outcome"]["disposition"], "fragmented")
        self.assertIsNone(eng_frag.state["regions"]["reg_1"]["controller"])

    def test_occupying_head_dies_in_battle_clears_occupation_and_returns_troops(self):
        """占領中の当主が戦死すると、作戦が aborted・占領解除・残兵が帰還・後継が継承。"""
        world = W3.lineage_ab_world()
        world["persons"]["per_a1"]["stats"].update(leadership=50, valor=50, intellect=50)
        world["persons"]["per_b1"]["stats"].update(leadership=90, valor=90, intellect=70)
        world["regions"]["reg_2"]["terrain"] = "hill"
        orig_mob = world["regions"]["reg_1"]["mobilizable_troops"]
        W1.add_campaign(world, "cmp_occ", attacker="fac_a", commander="per_a1",
                        origin="reg_1", target="reg_2", troops=250, supply=80, phase="occupying")
        W1.add_campaign(world, "cmp_lib", attacker="fac_b", commander="per_b1",
                        origin="reg_3", target="reg_2", troops=900, supply=200)
        eng = stage_engine(world)
        processes.resolve_campaigns_and_battles(eng.ctx)
        validate_invariants(eng.state)

        battle = kinds(eng, "battle")[0]
        self.assertFalse(eng.state["persons"]["per_a1"]["alive"])
        self.assertEqual(eng.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertEqual(eng.state["campaigns"]["cmp_occ"]["phase"], "aborted")
        self.assertIsNone(eng.state["regions"]["reg_2"]["occupier"])
        self.assertIsNone(eng.state["regions"]["reg_2"]["occupying_campaign_id"])
        returned = 250 - battle["outcome"]["defender_losses"]
        self.assertEqual(eng.state["regions"]["reg_1"]["mobilizable_troops"], orig_mob + returned)


class E4CommanderDeathCoexistenceTests(unittest.TestCase):
    """Issue #29: E4 行動レパートリーと状態ベース戦死モデルの共存を検証する。"""

    def test_same_month_intrigue_and_battle_death_with_succession_and_infiltration_reconcile(self):
        """同一月に E4 の調略と合戦での状態ベース戦死・継承・浸透中止が破綻なく共存する。"""
        world = W4.two_world()
        # fac_a の per_a1 は高い知略で調略を実行でき、統率・武勇は低く他領丘陵の大敗で戦死する
        world["persons"]["per_a1"]["stats"].update(intellect=90, leadership=40, valor=40)
        world["persons"]["per_b1"]["stats"].update(leadership=90, valor=90, intellect=40)
        world["persons"]["per_b2"]["stats"].update(intellect=50, loyalty=50)
        world["regions"]["reg_b1"].update(garrison=900, population=9000, terrain="hill")
        # 後継者 per_a2 が浸透中の状態で、当主 per_a1 が reg_b1 へ進軍している
        iid = W4.add_infiltration(world, actor="fac_a", agent="per_a2", region="reg_b1", progress=10)
        W1.add_campaign(world, "cmp_atk", attacker="fac_a", commander="per_a1",
                        origin="reg_a1", target="reg_b1", troops=250, supply=80)

        eng = IncidentEngine(world, world_seed=0, amplitude=0)
        eng.step_month(W4.START)
        validate_invariants(eng.state)

        # 同一月に E4 調略成功・合戦・状態ベース戦死・後継継承・浸透中止（当主就任）がすべて記録される
        intrigues = kinds(eng, "intrigue_succeeded")
        self.assertGreaterEqual(len(intrigues), 1)
        self.assertEqual(intrigues[0]["month_index"], W4.START)

        battles = kinds(eng, "battle")
        self.assertEqual(len(battles), 1)
        battle = battles[0]
        self.assertEqual(battle["month_index"], W4.START)
        self.assertEqual(battle["outcome"]["battle_outcome"], "defender_victory")

        deaths = [i for i in kinds(eng, "person_died") if i["roles"]["person"] == "per_a1"]
        self.assertEqual(len(deaths), 1)
        death = deaths[0]
        self.assertEqual(death["outcome"]["reason"], "battle")
        self.assertEqual(death["causal_links"], [battle["incident_id"]])
        self.assertFalse(eng.state["persons"]["per_a1"]["alive"])

        succs = kinds(eng, "succession")
        self.assertEqual(len(succs), 1)
        self.assertEqual(succs[0]["causal_links"], [death["incident_id"]])
        self.assertEqual(eng.state["factions"]["fac_a"]["head"], "per_a2")

        aborted = [i for i in kinds(eng, "infiltration_aborted") if i["outcome"]["infiltration_id"] == iid]
        self.assertEqual(len(aborted), 1)
        self.assertEqual(aborted[0]["outcome"]["reason"], "agent_became_head")
        self.assertEqual(eng.state["infiltrations"][iid]["phase"], "aborted")

        # 翌月以降も不変条件を保ったまま進行できる
        eng.step_month(W4.START + 1)
        validate_invariants(eng.state)


if __name__ == "__main__":
    unittest.main()
