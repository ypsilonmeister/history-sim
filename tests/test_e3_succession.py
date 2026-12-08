"""E3 受入試験: W-125 §10 の T09・T10 および設計 §6 の V1〜V18（人工世界の合格は因果契約の確認であり、史実再現の合格ではない）。"""
import copy
import json
import random
import re
import unittest

from engine.core import month_index
from engine.incident import (
    RULE_VERSION,
    IncidentConfig,
    IncidentEngine,
    InvariantViolationError,
    InvasionIntent,
    apply_genealogy,
    canonical_state_hash,
    processes,
    validate_invariants,
)
from tests.fixtures import e1_worlds as W1
from tests.fixtures import e3_worlds as W3

M = W3.START


def kinds(engine, kind, **match):
    return [
        i for i in engine.chronicle
        if i["kind"] == kind and all(i.get(k) == v for k, v in match.items())
    ]


def stage_engine(world, **kwargs):
    engine = IncidentEngine(world, **kwargs)
    engine.ctx.month_index = M
    return engine


class FixedKillRNG:
    """戦闘の振れを0、指揮官の死亡判定を必ず成立させる。"""

    def __init__(self):
        self.counters = {}

    def roll(self, purpose, scope_id):
        value = 500 if purpose == "battle" else 0
        return value, {"purpose": purpose, "scope_id": scope_id, "seq": 0, "value": value}


def shuffled_e3(world, seed=5):
    """relations / between / neighbors / unions (a,b入替含む) / memberships / dict順序を混ぜる。"""
    rnd = random.Random(seed)

    def mix(value, key=None):
        if isinstance(value, dict):
            keys = list(value)
            rnd.shuffle(keys)
            return {k: mix(value[k], k) for k in keys}
        if isinstance(value, list):
            items = [mix(v) for v in value]
            if key in ("relations", "neighbors", "between", "memberships", "unions"):
                rnd.shuffle(items)
            if key == "unions":
                swapped = []
                for u in items:
                    u = dict(u)
                    if rnd.random() < 0.5:
                        u["a"], u["b"] = u["b"], u["a"]
                    swapped.append(u)
                return swapped
            return items
        return value

    return mix(world)


def total_troops_and_supply(state):
    troops = sum(r["garrison"] + r["mobilizable_troops"] for r in state["regions"].values())
    troops += sum(c["troops_active"] for c in state["campaigns"].values())
    supply = sum(r["supply_stock"] for r in state["regions"].values())
    supply += sum(f["treasury_supply"] for f in state["factions"].values())
    supply += sum(c["supply_carried"] for c in state["campaigns"].values())
    return troops, supply


def dispersed_totals(chronicle):
    troops = 0
    supply = 0
    for inc in chronicle:
        for d in inc["state_diffs"]:
            if d["path"].endswith((".dispersed_troops", ".dispersed_garrison", ".dispersed_mobilizable")):
                troops += d["after"]
            elif d["path"].endswith(".dispersed_supply"):
                supply += d["after"]
    return troops, supply


class TestV1ToV4BasicSuccession(unittest.TestCase):
    def test_v1_candidate_succeeds_and_records_diffs(self):
        """V1 (T09): 候補ありで継承・作戦中止・兵帰還・原因ID・died_month/role差分が記録される。"""
        world = W3.lineage_ab_world()
        W1.add_campaign(
            world, "cmp_x", attacker="fac_a", commander="per_a1",
            origin="reg_1", target="reg_2", troops=400, supply=100, phase="occupying",
        )
        engine = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        engine.step_month(M)

        death = kinds(engine, "person_died")[0]
        p1 = engine.state["persons"]["per_a1"]
        self.assertFalse(p1["alive"])
        self.assertEqual(p1["died_month"], M)
        self.assertEqual(p1["death_incident_id"], death["incident_id"])
        self.assertEqual(p1["role"], "former_head")
        diff_paths = {d["path"] for d in death["state_diffs"]}
        self.assertIn("persons.per_a1.role", diff_paths)
        self.assertIn("persons.per_a1.died_month", diff_paths)
        self.assertIn("persons.per_a1.death_incident_id", diff_paths)

        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertEqual(engine.state["campaigns"]["cmp_x"]["phase"], "aborted")
        retreat = kinds(engine, "retreat", campaign_id="cmp_x")[0]
        succ = kinds(engine, "succession")[0]
        self.assertEqual(retreat["causal_links"], [death["incident_id"]])
        self.assertEqual(succ["causal_links"], [death["incident_id"]])
        self.assertEqual(succ["outcome"]["candidates"], [
            {"person": "per_a2", "eligible": True, "reason": None},
        ])

    def test_v2_extinction_none_and_known_exhausted_blocks_future_conception(self):
        """V2: none / known 全滅で断絶。以後その家で受胎する子は生まれない。"""
        for heir_status, heirs, kills in (
            ("none", [], ["per_a1"]),
            ("known", ["per_a2"], ["per_a1", "per_a2"]),
        ):
            world = W3.lineage_ab_world()
            world["factions"]["fac_a"].update(heir_status=heir_status, heirs=heirs)
            # 断絶月 M より後に受胎する子（window=[M+12, M+12] -> 受胎月 M+3 > M）
            world["persons"]["per_a_kin"] = W1.person("fac_a")
            world["lineage"]["memberships"].append(
                {"person": "per_a_kin", "house": "house_a", "kind": "birth", "from": None, "to": None}
            )
            world["lineage"]["unions"].append(
                {"a": "per_a_kin", "b": "per_a_wife", "from": 1, "to": None}
            )
            world["births"]["future_a"] = W3.birth_spec(
                "per_a_kin", "per_a_wife", "house_a", [M + 12, M + 12],
            )
            engine = IncidentEngine(world, interventions=[
                {"month_index": M, "kind": "kill_person", "person_id": pid} for pid in kills
            ])
            engine.step_month(M)

            fa = engine.state["factions"]["fac_a"]
            self.assertFalse(fa["exists"])
            self.assertEqual(fa["status"], "extinct")
            self.assertEqual(fa["extinct_month"], M)
            ext = kinds(engine, "faction_extinct")[0]
            self.assertEqual(fa["extinct_incident_id"], ext["incident_id"])
            self.assertEqual(ext["outcome"]["disposition"], "fragmented")

            cancelled = kinds(engine, "birth_cancelled")[0]
            self.assertEqual(cancelled["roles"]["person"], "future_a")
            self.assertEqual(cancelled["outcome"]["reason"], "house_extinct")
            self.assertEqual(cancelled["causal_links"], [ext["incident_id"]])
            self.assertNotIn("future_a", engine.state["persons"])

    def test_v3_unknown_and_partial_exhausted_enter_regency_without_extinction(self):
        """V3: unknown / partial 全滅は摂政に入り断絶せず、翌月以降も記録を増やさない。"""
        for heir_status, heirs, kills in (
            ("unknown", [], ["per_a1"]),
            ("partial", ["per_a2"], ["per_a1", "per_a2"]),
        ):
            world = W3.lineage_ab_world()
            world["factions"]["fac_a"].update(heir_status=heir_status, heirs=heirs)
            engine = IncidentEngine(world, interventions=[
                {"month_index": M, "kind": "kill_person", "person_id": pid} for pid in kills
            ])
            engine.run(end=M + 3)

            fa = engine.state["factions"]["fac_a"]
            self.assertTrue(fa["exists"])
            self.assertEqual(fa["status"], "regency")
            self.assertIsNone(fa["head"])
            unknown_recs = kinds(engine, "succession_unknown")
            self.assertEqual(len(unknown_recs), 1)
            self.assertEqual(unknown_recs[0]["outcome"]["reason"], "heirs_unknown")
            self.assertEqual(fa["regency_incident_id"], unknown_recs[0]["incident_id"])
            self.assertEqual(kinds(engine, "faction_extinct"), [])
            self.assertEqual(engine.state["regions"]["reg_1"]["controller"], "fac_a")

    def test_v4_head_and_first_heir_die_same_month_intervention_and_battle(self):
        """V4: 当主と第1候補が同月に死亡（介入・戦闘の両方）→第2候補が継ぎ、死者は一度も当主にならない。"""
        # 1. 介入による同月死亡
        world = W3.lineage_ab_world()
        world["persons"]["per_a3"] = W1.person("fac_a")
        world["lineage"]["memberships"].append(
            {"person": "per_a3", "house": "house_a", "kind": "birth", "from": None, "to": None}
        )
        world["factions"]["fac_a"]["heirs"] = ["per_a2", "per_a3"]
        engine = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
            {"month_index": M, "kind": "kill_person", "person_id": "per_a2"},
        ])
        engine.step_month(M)
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a3")
        succs = kinds(engine, "succession")
        self.assertEqual(len(succs), 1)
        self.assertEqual(succs[0]["roles"]["successor"], "per_a3")
        self.assertEqual(succs[0]["outcome"]["candidates"][0],
                         {"person": "per_a2", "eligible": False, "reason": "dead"})

        # 2. 戦闘による同月死亡（per_b1 が守備、per_b2 が介入または別戦線で同月に死亡）
        world2 = W3.lineage_ab_world()
        world2["persons"]["per_b3"] = W1.person("fac_b")
        world2["lineage"]["memberships"].append(
            {"person": "per_b3", "house": "house_b", "kind": "birth", "from": None, "to": None}
        )
        world2["factions"]["fac_b"]["heirs"] = ["per_b2", "per_b3"]
        # 戦闘中に per_b1 (守備指揮官) と per_b2 (同月の攻撃側指揮官として同時死亡) ではなく、
        # 攻撃側 fac_a の per_a1 が守備側 fac_b (per_b1) と戦って両者 wipeout ではなく、
        # 同月介入で per_b2 が先に死亡、戦闘で per_b1 が死亡するケース、さらに
        # 1戦闘で攻撃側 per_a1 と守備側 per_b1 が両方戦死するケースを確認。
        world2["regions"]["reg_2"].update(garrison=100)
        W1.add_campaign(
            world2, "cmp_x", attacker="fac_a", commander="per_a1",
            origin="reg_1", target="reg_2", troops=900, supply=200,
        )
        eng2 = stage_engine(world2, amplitude=100, config=IncidentConfig(COMMANDER_DEATH_RISK=0))
        eng2.ctx.rng = FixedKillRNG()
        # 同月の戦闘で per_b2 も先に死亡していた場合、per_b1 戦死で per_b3 へ直接継承
        processes.kill_person(eng2.ctx, "per_b2", None, "intervention")
        processes.resolve_deaths_and_succession(eng2.ctx)
        processes.resolve_campaigns_and_battles(eng2.ctx)
        validate_invariants(eng2.state)
        self.assertFalse(eng2.state["persons"]["per_b1"]["alive"])
        self.assertFalse(eng2.state["persons"]["per_b2"]["alive"])
        self.assertEqual(eng2.state["factions"]["fac_b"]["head"], "per_b3")
        self.assertEqual(len(kinds(eng2, "succession")), 1)
        self.assertEqual(kinds(eng2, "succession")[0]["roles"]["successor"], "per_b3")


class TestV5MinorRules(unittest.TestCase):
    def test_v5_minor_head_and_commander_rules_and_coming_of_age(self):
        """V5: 幼少の後継は継承するが指揮・侵攻せず、成人月から行動開始。初期幼少者・新生児も指揮しない。"""
        cfg = IncidentConfig()
        adult_months = cfg.ADULT_AGE * 12  # 180
        world = W3.lineage_ab_world()
        # per_a2 は M + 2 に成人する（M では 14歳10か月、M+1 は 14歳11か月、M+2 で 15歳0か月）
        world["persons"]["per_a2"]["birth_month"] = M + 2 - adult_months
        world["persons"]["per_a2"]["stats"].update(ambition=90, leadership=90, valor=90, intellect=90)
        # 初期状態の幼少者 per_a_kid（能力最高でも指揮官に選ばれない）
        world["persons"]["per_a_kid"] = W1.person("fac_a", leadership=99, valor=99, intellect=99)
        world["persons"]["per_a_kid"]["birth_month"] = M - 60

        engine = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        # 初期化時点で minor が同期済み
        self.assertTrue(engine.state["persons"]["per_a2"]["minor"])
        self.assertTrue(engine.state["persons"]["per_a_kid"]["minor"])

        # 初期状態の幼少者による直接 launch は commander_minor で却下
        eng_launch = stage_engine(world)
        intent = InvasionIntent("fac_a", "per_a1", "per_a_kid", "reg_1", "reg_2", 500, 100, 200)
        processes.resolve_conflicts_and_launch(eng_launch.ctx, [intent])
        rej = kinds(eng_launch, "intent_rejected")[0]
        self.assertEqual(rej["outcome"]["reason"], "commander_minor")

        # M: per_a1 死亡 → 幼少の per_a2 が継承
        engine.step_month(M)
        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "per_a2")
        self.assertTrue(engine.state["persons"]["per_a2"]["minor"])

        # M+1: まだ幼少 → decision_log に minor_head、侵攻しない
        engine.step_month(M + 1)
        fa_dec_m1 = next(f for f in engine.decision_log[-1]["factions"] if f["faction"] == "fac_a")
        self.assertEqual(fa_dec_m1["reason"], "minor_head")
        self.assertEqual(kinds(engine, "invasion_launched", month_index=M + 1), [])

        # M+2: 成人 → 判断に入り侵攻する
        engine.step_month(M + 2)
        self.assertFalse(engine.state["persons"]["per_a2"]["minor"])
        fa_dec_m2 = next(f for f in engine.decision_log[-1]["factions"] if f["faction"] == "fac_a")
        self.assertEqual(fa_dec_m2["reason"], "invade")
        launched = kinds(engine, "invasion_launched", month_index=M + 2)
        self.assertEqual(len(launched), 1)
        self.assertEqual(launched[0]["roles"]["attacker_commander"], "per_a2")

    def test_v5_newborn_does_not_command_defense_in_birth_month(self):
        """V5: 出生した月の戦闘で新生児が守備指揮官にならない。"""
        world = W3.lineage_ab_world()
        # fac_b の当主 per_b1 は出陣中、per_b2 は死亡済み、per_b_wife は能力低め、新生児は能力99
        world["persons"]["per_b2"]["alive"] = False
        world["persons"]["per_b_wife"]["birth_month"] = M - 12  # 幼少にして他に成人なしにする
        world["births"]["baby_b"] = W3.birth_spec(
            "per_b1", "per_b_wife", "house_b", [M, M],
            leadership=99, valor=99, intellect=99,
        )
        # per_b1 を reg_3 から別作戦に出すわけにいかないので、per_b1 も幼少にするか active_campaign にする
        W1.add_campaign(
            world, "cmp_b", attacker="fac_b", commander="per_b1",
            origin="reg_3", target="reg_1", troops=200, supply=50, phase="retreating",
        )
        # fac_a が M に reg_2 を攻撃
        world["regions"]["reg_2"].update(garrison=100)
        engine = IncidentEngine(world)
        engine.step_month(M)

        self.assertIn("baby_b", engine.state["persons"])
        self.assertTrue(engine.state["persons"]["baby_b"]["minor"])
        battles = kinds(engine, "battle", month_index=M)
        self.assertTrue(battles)
        for b in battles:
            self.assertNotEqual(b["roles"].get("defender_commander"), "baby_b")


class TestV6ToV8EligibilityAndLineage(unittest.TestCase):
    def test_v6_multiple_candidates_order_and_all_disqualification_reasons(self):
        """V6: dead / head_elsewhere / other_faction / not_in_house が順位どおり記録され、persons順非依存。"""
        world = W3.lineage_ab_world()
        world["persons"]["p_dead"] = W1.person("fac_a")
        world["persons"]["p_dead"]["alive"] = False
        world["persons"]["p_other_fac"] = W1.person("fac_b")
        world["persons"]["p_no_house"] = W1.person("fac_a")
        world["persons"]["p_valid"] = W1.person("fac_a")
        world["lineage"]["memberships"].extend([
            {"person": "p_dead", "house": "house_a", "kind": "birth", "from": None, "to": None},
            {"person": "per_b1", "house": "house_a", "kind": "birth", "from": None, "to": None},
            {"person": "p_other_fac", "house": "house_a", "kind": "birth", "from": None, "to": None},
            {"person": "p_valid", "house": "house_a", "kind": "birth", "from": None, "to": None},
        ])
        world["factions"]["fac_a"]["heirs"] = [
            "p_dead", "per_b1", "p_other_fac", "p_no_house", "p_valid",
        ]

        iv = [{"month_index": M, "kind": "kill_person", "person_id": "per_a1"}]
        e1 = IncidentEngine(world, interventions=iv)
        e1.step_month(M)
        succ = kinds(e1, "succession")[0]
        self.assertEqual(succ["roles"]["successor"], "p_valid")
        self.assertEqual(succ["outcome"]["candidates"], [
            {"person": "p_dead", "eligible": False, "reason": "dead"},
            {"person": "per_b1", "eligible": False, "reason": "head_elsewhere"},
            {"person": "p_other_fac", "eligible": False, "reason": "other_faction"},
            {"person": "p_no_house", "eligible": False, "reason": "not_in_house"},
            {"person": "p_valid", "eligible": True, "reason": None},
        ])

        # persons の入力順を逆にしても同一結果
        world_rev = copy.deepcopy(world)
        world_rev["persons"] = dict(reversed(list(world_rev["persons"].items())))
        e2 = IncidentEngine(world_rev, interventions=iv)
        e2.step_month(M)
        self.assertEqual(canonical_state_hash(e1.state), canonical_state_hash(e2.state))
        self.assertEqual(e1.chronicle, e2.chronicle)

        # house のない勢力は家所属を問わない
        world_no_house = copy.deepcopy(world)
        del world_no_house["factions"]["fac_a"]["house"]
        e3 = IncidentEngine(world_no_house, interventions=iv)
        e3.step_month(M)
        self.assertEqual(e3.state["factions"]["fac_a"]["head"], "p_no_house")

    def test_v7_t10_adoption_marriage_other_faction_and_immutable_parentage(self):
        """V7 (T10): 養子は有資格、婚入・他勢力所属は不適格。血統は不変。"""
        world = W3.lineage_ab_world()
        world["persons"]["p_adopted"] = W1.person("fac_a")
        world["persons"]["p_outside"] = W1.person("fac_b")
        world["persons"]["p_expired"] = W1.person("fac_a")
        orig_parentage = {
            "per_a2": {"father": "per_a1", "mother": "per_a_wife"},
            "per_b2": {"father": "per_b1", "mother": "per_b_wife"},
            "p_adopted": {"father": "per_b1", "mother": "per_b_wife"},
        }
        world["lineage"]["parentage"] = copy.deepcopy(orig_parentage)
        world["lineage"]["memberships"].extend([
            {"person": "p_outside", "house": "house_a", "kind": "birth", "from": None, "to": None},
            {"person": "p_expired", "house": "house_a", "kind": "adoption", "from": 1, "to": M - 1},
            {"person": "p_adopted", "house": "house_a", "kind": "adoption", "from": M, "to": None},
        ])
        world["factions"]["fac_a"]["heirs"] = [
            "per_a_wife", "p_outside", "p_expired", "p_adopted",
        ]
        engine = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        engine.step_month(M)

        self.assertEqual(engine.state["factions"]["fac_a"]["head"], "p_adopted")
        succ = kinds(engine, "succession")[0]
        self.assertEqual(succ["outcome"]["candidates"], [
            {"person": "per_a_wife", "eligible": False, "reason": "not_in_house"},
            {"person": "p_outside", "eligible": False, "reason": "other_faction"},
            {"person": "p_expired", "eligible": False, "reason": "not_in_house"},
            {"person": "p_adopted", "eligible": True, "reason": None},
        ])
        # 養子による継承でも生物学的血統は書き換わらない
        self.assertEqual(engine.state["lineage"]["parentage"], orig_parentage)

    def test_v8_existing_children_survive_extinction_and_dead_faction_history_passes_invariants(self):
        """V8: 既存在子は断絶後も生存し、無所属または吸収先に残る。死者の所属履歴は不変条件を通る。"""
        for absorbers, expected_faction in (([], None), (["fac_b"], "fac_b")):
            world = W3.lineage_ab_world()
            world["factions"]["fac_a"].update(heir_status="none", heirs=[], absorbers=absorbers)
            orig_parentage = copy.deepcopy(world["lineage"]["parentage"])
            orig_memberships = copy.deepcopy(world["lineage"]["memberships"])

            engine = IncidentEngine(world, interventions=[
                {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
            ])
            engine.step_month(M)

            self.assertFalse(engine.state["factions"]["fac_a"]["exists"])
            self.assertTrue(engine.state["persons"]["per_a2"]["alive"])
            self.assertEqual(engine.state["persons"]["per_a2"]["faction"], expected_faction)
            # 死者の所属は履歴として残る
            self.assertEqual(engine.state["persons"]["per_a1"]["faction"], "fac_a")
            # 血統・家所属は変わらない
            self.assertEqual(engine.state["lineage"]["parentage"], orig_parentage)
            self.assertEqual(engine.state["lineage"]["memberships"], orig_memberships)
            validate_invariants(engine.state)


class TestV9ToV10AbsorptionAndBattleExtinction(unittest.TestCase):
    def test_v9_absorption_conserves_troops_and_supply_and_skips_extinct_absorber(self):
        """V9: 吸収で兵・物資の収支が離散分を除き一致、二重計上なし、断絶済み吸収先はスキップ。"""
        world = W1.abc_world()
        # fac_d を既に断絶済みとして absorbers 先頭に置く
        world["factions"]["fac_d"] = W1.faction(None, heirs=(), heir_status="none", exists=False, status="extinct")
        world["factions"]["fac_b"].update(
            heir_status="none", heirs=[], absorbers=["fac_d", "fac_c"], treasury_supply=150,
        )
        # fac_b が作戦中（野戦兵は離散する）
        W1.add_campaign(
            world, "cmp_b", attacker="fac_b", commander="per_b2",
            origin="reg_4", target="reg_1", troops=120, supply=30, phase="marching",
        )

        engine = stage_engine(world)
        before_troops, before_supply = total_troops_and_supply(engine.state)
        processes.kill_person(engine.ctx, "per_b1", None, "intervention")
        processes.resolve_deaths_and_succession(engine.ctx)
        validate_invariants(engine.state)

        after_troops, after_supply = total_troops_and_supply(engine.state)
        disp_troops, disp_supply = dispersed_totals(engine.chronicle)
        self.assertEqual(before_troops - disp_troops, after_troops)
        self.assertEqual(before_supply - disp_supply, after_supply)
        self.assertEqual(disp_troops, 120)  # 野戦兵のみ離散、守備・動員は吸収先へそのまま移る
        self.assertEqual(disp_supply, 30)

        # reg_2 と reg_4 は fac_c へ吸収（守備・動員・物資は維持）
        self.assertEqual(engine.state["regions"]["reg_2"]["controller"], "fac_c")
        self.assertEqual(engine.state["regions"]["reg_2"]["garrison"], 150)
        self.assertEqual(engine.state["regions"]["reg_4"]["controller"], "fac_c")
        self.assertEqual(engine.state["regions"]["reg_4"]["garrison"], 200)
        # treasury_supply 移転
        self.assertEqual(engine.state["factions"]["fac_b"]["treasury_supply"], 0)
        self.assertEqual(engine.state["factions"]["fac_c"]["treasury_supply"], 200 + 150)
        # 生存家臣は fac_c へ
        self.assertEqual(engine.state["persons"]["per_b2"]["faction"], "fac_c")
        # relations から fac_b が消えている
        self.assertTrue(all("fac_b" not in r["between"] for r in engine.state["relations"]))
        ext = kinds(engine, "faction_extinct")[0]
        self.assertEqual(ext["outcome"]["disposition"], "absorbed")
        self.assertEqual(ext["outcome"]["absorbed_by"], "fac_c")

    def test_v10_occupier_priority_over_absorber_and_battle_time_extinction(self):
        """V10: 占領者優先、戦闘中断絶で吸収先が攻撃側・友好勢力、占領軍指揮官戦死で友好領復帰。"""
        # 1. 占領と吸収が重なる: reg_2 は fac_a が占領中、reg_4 は無占領 → reg_2 は fac_a、reg_4 は fac_c
        world = W1.abc_world()
        world["factions"]["fac_b"].update(heir_status="none", heirs=[], absorbers=["fac_c"])
        W1.add_campaign(
            world, "cmp_occ", attacker="fac_a", commander="per_a1",
            origin="reg_1", target="reg_2", troops=300, supply=60, phase="occupying",
        )
        eng1 = stage_engine(world)
        processes.kill_person(eng1.ctx, "per_b1", None, "intervention")
        processes.resolve_deaths_and_succession(eng1.ctx)
        validate_invariants(eng1.state)
        self.assertEqual(eng1.state["regions"]["reg_2"]["controller"], "fac_a")
        self.assertIsNone(eng1.state["regions"]["reg_2"]["occupier"])
        self.assertEqual(eng1.state["regions"]["reg_4"]["controller"], "fac_c")

        # 2. 戦闘中断絶で吸収先が攻撃側 (fac_a): 自領を占領せず liberated で完了
        world2 = W1.ab_world()
        world2["factions"]["fac_b"].update(heir_status="none", heirs=[], absorbers=["fac_a"])
        world2["regions"]["reg_2"].update(garrison=80)
        W1.add_campaign(
            world2, "cmp_atk", attacker="fac_a", commander="per_a1",
            origin="reg_1", target="reg_2", troops=900, supply=200,
        )
        eng2 = stage_engine(world2, amplitude=100, config=IncidentConfig(COMMANDER_DEATH_RISK=0))
        eng2.ctx.rng = FixedKillRNG()
        processes.resolve_campaigns_and_battles(eng2.ctx)
        validate_invariants(eng2.state)
        self.assertEqual(eng2.state["regions"]["reg_2"]["controller"], "fac_a")
        self.assertIsNone(eng2.state["regions"]["reg_2"]["occupier"])
        self.assertEqual(kinds(eng2, "battle")[0]["outcome"]["objective_outcome"], "liberated")

        # 3. 戦闘中断絶で吸収先が攻撃側の友好勢力 (fac_c): 占領せず撤退 aborted_ally_occupied
        world3 = W1.abc_world()
        world3["relations"].append({"between": ["fac_a", "fac_c"], "kind": "alliance"})
        world3["factions"]["fac_b"].update(heir_status="none", heirs=[], absorbers=["fac_c"])
        world3["regions"]["reg_2"].update(garrison=80)
        W1.add_campaign(
            world3, "cmp_atk", attacker="fac_a", commander="per_a1",
            origin="reg_1", target="reg_2", troops=900, supply=200,
        )
        eng3 = stage_engine(world3, amplitude=100, config=IncidentConfig(COMMANDER_DEATH_RISK=0))
        eng3.ctx.rng = FixedKillRNG()
        processes.resolve_campaigns_and_battles(eng3.ctx)
        validate_invariants(eng3.state)
        self.assertEqual(eng3.state["regions"]["reg_2"]["controller"], "fac_c")
        self.assertIsNone(eng3.state["regions"]["reg_2"]["occupier"])
        self.assertEqual(kinds(eng3, "battle")[0]["outcome"]["objective_outcome"], "aborted_ally_occupied")
        self.assertEqual(eng3.state["campaigns"]["cmp_atk"]["phase"], "retreated")

        # 4. 占領軍 (fac_c) の指揮官戦死で reg_2 の持ち主が友好勢力 (fac_b) に戻る → aborted_ally_occupied
        world4 = W1.abc_world()
        world4["relations"] = [
            {"between": ["fac_a", "fac_b"], "kind": "alliance"},
            {"between": ["fac_c", "fac_b"], "kind": "war"},
        ]
        W1.add_campaign(
            world4, "cmp_occ", attacker="fac_c", commander="per_c1",
            origin="reg_3", target="reg_2", troops=1, supply=10, phase="occupying",
        )
        W1.add_campaign(
            world4, "cmp_atk", attacker="fac_a", commander="per_a1",
            origin="reg_1", target="reg_2", troops=600, supply=150,
        )
        eng4 = stage_engine(world4)
        processes.resolve_campaigns_and_battles(eng4.ctx)
        validate_invariants(eng4.state)
        self.assertEqual(eng4.state["regions"]["reg_2"]["controller"], "fac_b")
        self.assertIsNone(eng4.state["regions"]["reg_2"]["occupier"])
        self.assertEqual(kinds(eng4, "battle")[0]["outcome"]["objective_outcome"], "aborted_ally_occupied")
        self.assertEqual(eng4.state["campaigns"]["cmp_atk"]["phase"], "retreated")


class TestV11ToV13BirthsRegencyCounterfactual(unittest.TestCase):
    def test_v11_birth_conditions_and_no_premature_cancellation(self):
        """V11: 母死亡・受胎前/後/同月の父死亡・union終了・後月成立union・家断絶・窓外。"""
        # (a) 母死亡 → parent_dead (1回だけ)
        w = W3.lineage_ab_world()
        w["births"]["b_mom"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 2, M + 2])
        eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a_wife"},
        ])
        eng.run(end=M + 3)
        self.assertNotIn("b_mom", eng.state["persons"])
        canc = kinds(eng, "birth_cancelled")
        self.assertEqual(len(canc), 1)
        self.assertEqual(canc[0]["outcome"]["reason"], "parent_dead")
        self.assertEqual(canc[0]["causal_links"], [kinds(eng, "person_died")[0]["incident_id"]])

        # (b) 受胎前の父死亡 → parent_dead (window=M+11 -> c=M+2, 父はMで死亡)
        w = W3.lineage_ab_world()
        w["births"]["b_pre"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 11, M + 11])
        eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        eng.run(end=M + 2)
        canc = kinds(eng, "birth_cancelled")
        self.assertEqual(len(canc), 1)
        self.assertEqual(canc[0]["outcome"]["reason"], "parent_dead")

        # (c) 受胎後の父死亡 → 生まれる (window=M+2 -> c=M-7, 父はMで死亡)
        w = W3.lineage_ab_world()
        w["births"]["b_post"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 2, M + 2])
        eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        eng.run(end=M + 1)
        self.assertNotIn("b_post", eng.state["persons"])  # 出生前は persons に不在
        eng.step_month(M + 2)
        self.assertIn("b_post", eng.state["persons"])
        self.assertEqual(len(kinds(eng, "person_born")), 1)
        self.assertEqual(kinds(eng, "birth_cancelled"), [])

        # (d) 受胎月と同じ月の父死亡 → 死亡月は生存とみなすため生まれる (window=M+9 -> c=M, 父はMで死亡)
        w = W3.lineage_ab_world()
        w["births"]["b_same"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 9, M + 9])
        eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        eng.run(end=M + 9)
        self.assertIn("b_same", eng.state["persons"])
        self.assertEqual(len(kinds(eng, "person_born")), 1)

        # (e) union の終了 → union_ended
        w = W3.lineage_ab_world()
        w["lineage"]["unions"] = [{"a": "per_a1", "b": "per_a_wife", "from": 1, "to": M - 1}]
        w["births"]["b_uend"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 9, M + 9])
        eng = IncidentEngine(w)
        eng.run(end=M + 1)
        canc = kinds(eng, "birth_cancelled")
        self.assertEqual(len(canc), 1)
        self.assertEqual(canc[0]["outcome"]["reason"], "union_ended")

        # (f) 後の月で成立する union → 早すぎる取消なく、成立月に生まれる
        w = W3.lineage_ab_world()
        w["lineage"]["unions"] = [{"a": "per_a1", "b": "per_a_wife", "from": M + 1, "to": None}]
        # window=[M+9, M+11] -> c=M(不可), M+1(可), M+2(可) → M+10 で生まれる
        w["births"]["b_later"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 9, M + 11])
        eng = IncidentEngine(w)
        eng.run(end=M + 9)
        self.assertEqual(kinds(eng, "birth_cancelled"), [])
        self.assertNotIn("b_later", eng.state["persons"])
        eng.step_month(M + 10)
        self.assertIn("b_later", eng.state["persons"])
        self.assertEqual(len(kinds(eng, "person_born")), 1)

        # (g) window_closed（開始時点で既に window が終わっている）
        w = W3.lineage_ab_world()
        w["births"]["b_old"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M - 2, M - 1])
        eng = IncidentEngine(w)
        eng.step_month(M)
        canc = kinds(eng, "birth_cancelled")
        self.assertEqual(len(canc), 1)
        self.assertEqual(canc[0]["outcome"]["reason"], "window_closed")

    def test_v12_pregnant_heir_regency_to_succession_or_extinction(self):
        """V12: 懐妊中に当主死亡（known / none）→ 出生で継承、母死亡で断絶、未受胎のみなら即断絶。"""
        # 1. known / none の両方で懐妊中 → succession_pending_birth → person_born → succession
        for heir_status in ("known", "none"):
            w = W3.lineage_ab_world()
            w["factions"]["fac_a"].update(heir_status=heir_status, heirs=[])
            w["births"]["baby_heir"] = W3.birth_spec(
                "per_a1", "per_a_wife", "house_a", [M + 2, M + 2], heir_to="fac_a",
            )
            eng = IncidentEngine(w, interventions=[
                {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
            ])
            eng.step_month(M)
            pend = kinds(eng, "succession_pending_birth")[0]
            self.assertEqual(pend["outcome"]["pending"], ["baby_heir"])
            self.assertEqual(eng.state["factions"]["fac_a"]["status"], "regency")
            self.assertEqual(eng.state["factions"]["fac_a"]["regency_incident_id"], pend["incident_id"])
            # M+1 も摂政のまま記録を増やさない
            eng.step_month(M + 1)
            self.assertEqual(len(kinds(eng, "succession_pending_birth")), 1)
            self.assertEqual(eng.state["factions"]["fac_a"]["status"], "regency")
            # M+2 で出生 → 即継承、heir_status は書き換わらない、regency_incident_id はクリア
            eng.step_month(M + 2)
            born = kinds(eng, "person_born")[0]
            succ = kinds(eng, "succession")[0]
            self.assertEqual(eng.state["factions"]["fac_a"]["head"], "baby_heir")
            self.assertEqual(eng.state["factions"]["fac_a"]["status"], "active")
            self.assertIsNone(eng.state["factions"]["fac_a"]["regency_incident_id"])
            self.assertEqual(eng.state["factions"]["fac_a"]["heir_status"], heir_status)
            self.assertEqual(succ["causal_links"], [born["incident_id"], pend["incident_id"]])

        # 2. 懐妊中当主死亡 → 翌月に母死亡 → birth_cancelled → 断絶（causal_links が辿れる）
        w = W3.lineage_ab_world()
        w["factions"]["fac_a"].update(heir_status="known", heirs=[])
        w["births"]["baby_heir"] = W3.birth_spec(
            "per_a1", "per_a_wife", "house_a", [M + 2, M + 2], heir_to="fac_a",
        )
        eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
            {"month_index": M + 1, "kind": "kill_person", "person_id": "per_a_wife"},
        ])
        eng.run(end=M + 1)
        pend = kinds(eng, "succession_pending_birth")[0]
        canc = kinds(eng, "birth_cancelled")[0]
        ext = kinds(eng, "faction_extinct")[0]
        self.assertFalse(eng.state["factions"]["fac_a"]["exists"])
        self.assertEqual(ext["causal_links"], [pend["incident_id"], canc["incident_id"]])

        # 3. 未受胎の予定だけ（window=[M+11, M+11] -> c=M+2 > M）なら即断絶
        w = W3.lineage_ab_world()
        w["factions"]["fac_a"].update(heir_status="known", heirs=[])
        w["births"]["unconceived"] = W3.birth_spec(
            "per_a1", "per_a_wife", "house_a", [M + 11, M + 11], heir_to="fac_a",
        )
        eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        eng.step_month(M)
        self.assertFalse(eng.state["factions"]["fac_a"]["exists"])
        self.assertEqual(kinds(eng, "succession_pending_birth"), [])

    def test_v13_counterfactual_survival_vs_death_traceable_in_chronicle(self):
        """V13: kill_person の有無で、生存側は行為者として動き続け、死亡側は子が生まれず理由が辿れる。"""
        w = W3.lineage_ab_world()
        # M+10 の出生（c = M+1）→ M で per_a1 が生きていれば生まれ、死ねば生まれない
        w["births"]["child_a"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M + 10, M + 10])
        alive_eng = IncidentEngine(w)
        alive_eng.run(end=M + 10)
        dead_eng = IncidentEngine(w, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
        ])
        dead_eng.run(end=M + 10)

        # 生存側: per_a1 が指揮官・当主として後の月にも現れ、child_a が生まれる
        later_cmds = [
            inc["roles"].get("attacker_commander")
            for inc in alive_eng.chronicle
            if inc["month_index"] > M and inc["kind"] in ("invasion_launched", "battle")
        ]
        self.assertIn("per_a1", later_cmds)
        self.assertEqual(alive_eng.state["factions"]["fac_a"]["head"], "per_a1")
        self.assertIn("child_a", alive_eng.state["persons"])

        # 死亡側: per_a1 は以降現れず、child_a は parent_dead で中止され死亡 ID を辿れる
        dead_cmds = [
            inc["roles"].get("attacker_commander")
            for inc in dead_eng.chronicle
            if inc["month_index"] > M and inc["kind"] in ("invasion_launched", "battle")
        ]
        self.assertNotIn("per_a1", dead_cmds)
        self.assertNotIn("child_a", dead_eng.state["persons"])
        canc = kinds(dead_eng, "birth_cancelled")[0]
        self.assertEqual(canc["outcome"]["reason"], "parent_dead")
        self.assertEqual(canc["causal_links"], [kinds(dead_eng, "person_died")[0]["incident_id"]])


class TestV14DeterminismAndSnapshots(unittest.TestCase):
    def _complex_world(self):
        cfg = IncidentConfig()
        adult_months = cfg.ADULT_AGE * 12
        w = W3.lineage_ab_world()
        # per_a2 は M+3 に成人
        w["persons"]["per_a2"]["birth_month"] = M + 3 - adult_months
        # fac_b は懐妊中の後継を持ち、M+1 に当主死亡 → 摂政 → M+4 で出生・継承
        w["factions"]["fac_b"].update(heir_status="known", heirs=[])
        w["births"]["baby_b"] = W3.birth_spec(
            "per_b1", "per_b_wife", "house_b", [M + 4, M + 4], heir_to="fac_b",
        )
        # 追加の union / membership / relation
        w["lineage"]["unions"].append({"a": "per_a2", "b": "per_b2", "from": 1, "to": None})
        return w

    def test_v14_determinism_shuffle_and_resume_across_regency_birth_and_adulthood(self):
        """V14: 再実行・入力順入替・途中保存再開（摂政・出生・成人跨ぎ）が完全一致。旧版スナップショット拒否。"""
        ivs = [
            {"month_index": M + 1, "kind": "kill_person", "person_id": "per_b1"},
            {"month_index": M + 1, "kind": "kill_person", "person_id": "per_a1"},
        ]
        base = IncidentEngine(self._complex_world(), world_seed=19, amplitude=100, interventions=ivs)
        base.run(end=M + 6)

        # 再実行
        rerun = IncidentEngine(self._complex_world(), world_seed=19, amplitude=100, interventions=ivs)
        rerun.run(end=M + 6)
        self.assertEqual(canonical_state_hash(base.state), canonical_state_hash(rerun.state))
        self.assertEqual(base.chronicle, rerun.chronicle)

        # 入力順シャッフル（relations / between / unions の a,b / memberships）
        shuf = IncidentEngine(
            shuffled_e3(self._complex_world(), seed=42),
            world_seed=19, amplitude=100, interventions=ivs,
        )
        shuf.run(end=M + 6)
        self.assertEqual(canonical_state_hash(base.state), canonical_state_hash(shuf.state))
        self.assertEqual(base.chronicle, shuf.chronicle)

        # 摂政・pending 出生の途中 (M+2) と、成人直後 (M+3) で保存・再開
        for cut in (M + 2, M + 3):
            partial = IncidentEngine(self._complex_world(), world_seed=19, amplitude=100, interventions=ivs)
            partial.run(end=cut)
            snap = json.loads(json.dumps(partial.to_snapshot()))
            self.assertEqual(snap["rule_version"], RULE_VERSION)
            resumed = IncidentEngine.from_snapshot(snap)
            resumed.run(end=M + 6)
            self.assertEqual(canonical_state_hash(base.state), canonical_state_hash(resumed.state))
            self.assertEqual(base.chronicle, resumed.chronicle)
            self.assertEqual(base.rng_counters, resumed.rng_counters)

        # 旧 e1-0.1 スナップショットは拒否
        bad_snap = base.to_snapshot()
        bad_snap["rule_version"] = "e1-0.1"
        with self.assertRaises(ValueError):
            IncidentEngine.from_snapshot(bad_snap)


class TestV15ToV16PilotGenealogy(unittest.TestCase):
    def test_v15_genealogy_schema_ledger_alignment_and_kamehime_birth(self):
        """V15: genealogy.json の参照・台帳整合・循環なし・確度規定値・亀姫の出生と母死亡中止。"""
        doc = json.loads((W3.PILOT_DIR / "genealogy.json").read_text(encoding="utf-8"))
        ledger_text = (W3.PILOT_DIR / "ledger.md").read_text(encoding="utf-8")
        self.assertEqual(doc["calendar"], "wareki_month")

        # 台帳から主張 ID を抽出
        ledger_ids = set(re.findall(r"^\|\s*(G-\d+)\s*\|", ledger_text, flags=re.MULTILINE))
        self.assertTrue(ledger_ids)

        valid_ev = {"primary", "official_secondary", "compiled", "unverified", "model"}
        valid_conf = {"confirmed", "probable", "tradition"}
        for section in ("persons", "parentage", "memberships", "unions", "factions", "births"):
            for item in doc[section]:
                src = item["source"]
                self.assertIn(src["claim_id"], ledger_ids, f"{src['claim_id']} missing in ledger.md")
                self.assertIn(src["evidence_type"], valid_ev)
                if src["evidence_type"] == "model":
                    self.assertIsNone(src["confidence"])
                    self.assertTrue(src["fiction_note"])
                else:
                    self.assertIn(src["confidence"], valid_conf)

        # 合成して不変条件（参照解決・循環なし等）を通過
        world = W3.pilot_e3_world()
        validate_invariants(world)
        # 合成時に source / calendar は落ちている
        self.assertNotIn("calendar", world)
        self.assertNotIn("source", world["births"]["matsudaira-kamehime"])
        # 織田家の候補は空 + partial
        self.assertEqual(world["factions"]["oda"]["heirs"], [])
        self.assertEqual(world["factions"]["oda"]["heir_status"], "partial")

        # 参照先不明 ID はエラー
        bad_doc = copy.deepcopy(doc)
        bad_doc["parentage"].append({
            "child": "nonexistent-person", "father": None, "mother": None,
            "source": {"claim_id": "G-1", "evidence_type": "model", "confidence": None, "fiction_note": "test"},
        })
        with self.assertRaises(ValueError):
            apply_genealogy(W3.pilot_e3_world(apply_doc=False), bad_doc)

        # 亀姫: 母が生存なら 1560-06 に生まれる
        eng_alive = IncidentEngine(world)
        eng_alive.run(end=[1560, 6])
        self.assertIn("matsudaira-kamehime", eng_alive.state["persons"])
        self.assertTrue(eng_alive.state["persons"]["matsudaira-kamehime"]["minor"])
        self.assertEqual(len(kinds(eng_alive, "person_born")), 1)

        # 亀姫: 1560-05 に母（築山殿）を死なせると生まれない
        eng_dead = IncidentEngine(world, interventions=[
            {"month_index": W3.PILOT_START, "kind": "kill_person", "person_id": "tsukiyama-dono"},
        ])
        eng_dead.run(end=[1560, 6])
        self.assertNotIn("matsudaira-kamehime", eng_dead.state["persons"])
        canc = kinds(eng_dead, "birth_cancelled")[0]
        self.assertEqual(canc["roles"]["person"], "matsudaira-kamehime")
        self.assertEqual(canc["outcome"]["reason"], "parent_dead")

    def test_v16_matsudaira_extinction_still_births_conceived_kamehime_but_blocks_post_extinction(self):
        """V16: 1560-05 に元康・信康死亡で松平断絶しても懐妊済み亀姫は生まれ、断絶後受胎の子は house_extinct。"""
        world = W3.pilot_e3_world()
        # 設計レビュー留意点 #5: 実データは partial のため、断絶経路を通すよう known を設定
        world["factions"]["matsudaira"]["heir_status"] = "known"
        # 断絶後（1560-05 より後）に受胎する松平家の予定出生を追加（父母は生存の別人物）
        world["persons"]["matsudaira-kin-m"] = W1.person("matsudaira")
        world["persons"]["matsudaira-kin-f"] = W1.person("matsudaira")
        world["lineage"]["unions"].append(
            {"a": "matsudaira-kin-m", "b": "matsudaira-kin-f", "from": None, "to": None}
        )
        world["births"]["matsudaira-future"] = W3.birth_spec(
            "matsudaira-kin-m", "matsudaira-kin-f", "house-matsudaira",
            [month_index(1561, 6), month_index(1561, 6)],
        )

        eng = IncidentEngine(world, interventions=[
            {"month_index": W3.PILOT_START, "kind": "kill_person", "person_id": "matsudaira-motoyasu"},
            {"month_index": W3.PILOT_START, "kind": "kill_person", "person_id": "matsudaira-nobuyasu"},
        ])
        eng.run(end=[1560, 6])

        self.assertFalse(eng.state["factions"]["matsudaira"]["exists"])
        # 懐妊済み亀姫は生まれるが、断絶した松平の heirs には足されない
        self.assertIn("matsudaira-kamehime", eng.state["persons"])
        self.assertNotIn("matsudaira-kamehime", eng.state["factions"]["matsudaira"]["heirs"])
        # 断絶後に受胎する子は house_extinct で中止
        canc = [c for c in kinds(eng, "birth_cancelled") if c["roles"]["person"] == "matsudaira-future"]
        self.assertEqual(len(canc), 1)
        self.assertEqual(canc[0]["outcome"]["reason"], "house_extinct")
        self.assertEqual(canc[0]["causal_links"], [eng.state["factions"]["matsudaira"]["extinct_incident_id"]])


class TestV17ToV18BatchAndMultiHouse(unittest.TestCase):
    def test_v17_simultaneous_extinct_factions_do_not_absorb_or_transfer_and_order_independent(self):
        """V17: 同月に複数当主が死亡し一方が他方の吸収先・占領者でも吸収・移転せず、死亡順に依存しない。"""
        def run_with_order(kill_order):
            world = W1.ab_world()
            world["factions"]["fac_a"].update(heir_status="none", heirs=[], absorbers=["fac_b"])
            world["factions"]["fac_b"].update(heir_status="none", heirs=[], absorbers=["fac_a"])
            W1.add_campaign(
                world, "cmp_occ", attacker="fac_a", commander="per_a2",
                origin="reg_1", target="reg_2", troops=300, supply=60, phase="occupying",
            )
            eng = IncidentEngine(world, interventions=[
                {"month_index": M, "kind": "kill_person", "person_id": pid} for pid in kill_order
            ])
            eng.step_month(M)
            return eng

        e1 = run_with_order(["per_a1", "per_b1"])
        e2 = run_with_order(["per_b1", "per_a1"])

        for eng in (e1, e2):
            self.assertFalse(eng.state["factions"]["fac_a"]["exists"])
            self.assertFalse(eng.state["factions"]["fac_b"]["exists"])
            for rid in ("reg_1", "reg_2", "reg_3"):
                self.assertIsNone(eng.state["regions"][rid]["controller"])
                self.assertIsNone(eng.state["regions"][rid]["occupier"])
            self.assertEqual(eng.state["relations"], [])
            exts = kinds(eng, "faction_extinct")
            self.assertEqual([x["roles"]["faction"] for x in exts], ["fac_a", "fac_b"])
            for x in exts:
                self.assertEqual(x["outcome"]["disposition"], "fragmented")
                self.assertIsNone(x["outcome"]["absorbed_by"])

        # 状態（incident_id の順序差を除いた構造）と継承・断絶の outcome が一致
        def strip_inc_ids(state):
            s = copy.deepcopy(state)
            for p in s["persons"].values():
                p.pop("death_incident_id", None)
            for f in s["factions"].values():
                f.pop("extinct_incident_id", None)
            return s

        self.assertEqual(canonical_state_hash(strip_inc_ids(e1.state)),
                         canonical_state_hash(strip_inc_ids(e2.state)))
        self.assertEqual([x["outcome"] for x in kinds(e1, "faction_extinct")],
                         [x["outcome"] for x in kinds(e2, "faction_extinct")])

    def test_v18_shared_house_and_factionless_house(self):
        """V18: 1つの house を2勢力が持つ場合、全勢力断絶までは house は断絶せず、勢力なし house は断絶しない。"""
        world = W3.lineage_ab_world()
        # fac_a と fac_b の両方が house_a を持つ
        world["factions"]["fac_a"].update(house="house_a", heir_status="none", heirs=[])
        world["factions"]["fac_b"].update(house="house_a", heir_status="none", heirs=[])
        # house_a の未来出生（c = M + 3）
        world["persons"]["kin_m"] = W1.person("fac_b")
        world["persons"]["kin_f"] = W1.person("fac_b")
        world["lineage"]["unions"].append({"a": "kin_m", "b": "kin_f", "from": 1, "to": None})
        world["births"]["shared_child"] = W3.birth_spec(
            "kin_m", "kin_f", "house_a", [M + 12, M + 12],
        )
        # 勢力を持たない house_free の出生（c = M + 3）
        world["persons"]["free_m"] = W1.person(None)
        world["persons"]["free_f"] = W1.person(None)
        world["lineage"]["unions"].append({"a": "free_m", "b": "free_f", "from": 1, "to": None})
        world["births"]["free_child"] = W3.birth_spec(
            "free_m", "free_f", "house_free", [M + 12, M + 12],
        )

        # M に fac_a のみ断絶 → fac_b が残るので house_a は断絶しない
        eng = IncidentEngine(world, interventions=[
            {"month_index": M, "kind": "kill_person", "person_id": "per_a1"},
            {"month_index": M + 1, "kind": "kill_person", "person_id": "per_b1"},
        ])
        eng.step_month(M)
        self.assertFalse(eng.state["factions"]["fac_a"]["exists"])
        self.assertTrue(eng.state["factions"]["fac_b"]["exists"])
        self.assertEqual(kinds(eng, "birth_cancelled"), [])

        # M+1 に fac_b も断絶 → house_a 断絶で shared_child は house_extinct 中止、free_child は残る
        eng.step_month(M + 1)
        canc = kinds(eng, "birth_cancelled")
        self.assertEqual(len(canc), 1)
        self.assertEqual(canc[0]["roles"]["person"], "shared_child")
        self.assertEqual(canc[0]["outcome"]["reason"], "house_extinct")
        self.assertEqual(canc[0]["causal_links"], [eng.state["factions"]["fac_b"]["extinct_incident_id"]])
        self.assertEqual(eng.state["births"]["free_child"]["status"], "pending")


class TestE3Invariants(unittest.TestCase):
    def test_invariants_reject_all_e3_violations(self):
        """E3 で追加した 7 つの不変条件違反がすべて InvariantViolationError で弾かれる。"""
        # 1. 当主が他勢力所属
        w = W3.lineage_ab_world()
        w["factions"]["fac_a"]["head"] = "per_b1"
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)

        # 2. heirs に persons 外の ID
        w = W3.lineage_ab_world()
        w["factions"]["fac_a"]["heirs"].append("ghost_heir")
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)

        # 3. pending 出生が persons に存在
        w = W3.lineage_ab_world()
        w["births"]["per_a2"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", [M, M])
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)

        # 4. 血統循環
        w = W3.lineage_ab_world()
        w["lineage"]["parentage"]["per_a1"] = {"father": "per_a2", "mother": None}
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)

        # 5. 幼少者が進行中作戦を指揮
        w = W3.lineage_ab_world()
        w["persons"]["per_a1"]["birth_month"] = M - 12
        W1.add_campaign(w, "cmp_x", attacker="fac_a", commander="per_a1",
                        origin="reg_1", target="reg_2", troops=200, supply=50)
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)

        # 6. 断絶勢力が relations に残留
        w = W3.lineage_ab_world()
        w["factions"]["fac_b"].update(exists=False, status="extinct", head=None)
        w["regions"]["reg_2"]["controller"] = None
        w["regions"]["reg_3"]["controller"] = None
        for p in w["persons"].values():
            if p["faction"] == "fac_b":
                p["faction"] = None
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)

        # 7. 生存者が断絶勢力に所属
        w = W3.lineage_ab_world()
        w["factions"]["fac_b"].update(exists=False, status="extinct", head=None)
        w["regions"]["reg_2"]["controller"] = None
        w["regions"]["reg_3"]["controller"] = None
        w["relations"] = []
        with self.assertRaises(InvariantViolationError):
            IncidentEngine(w)


if __name__ == "__main__":
    unittest.main()
