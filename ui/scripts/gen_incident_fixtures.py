#!/usr/bin/env python3
"""tests/fixtures/{e1,e3,e4}_worlds.py と data/pilot/*.json から incident/fixtures.json を生成する。

  python3 ui/scripts/gen_incident_fixtures.py          # 書き出す
  python3 ui/scripts/gen_incident_fixtures.py --check  # コミット済みの内容とずれていれば失敗する

期待値は保存しない（テスト時に Python を実行して得る）。例外はブラウザ実行用の最終ハッシュ 1 件だけ。
"""
import copy
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

from engine.core import month_index  # noqa: E402
from engine.incident import (RNG_SALT, RULE_VERSION, IncidentConfig, IncidentEngine,  # noqa: E402
                             PurposeRNG, canonical_state_hash)
from tests.fixtures import e1_worlds as W  # noqa: E402
from tests.fixtures import e3_worlds as W3  # noqa: E402
from tests.fixtures import e4_worlds as E  # noqa: E402
from tests.test_e1_incident import shuffled, two_theatres  # noqa: E402

OUT = ROOT / "ui" / "src" / "engine" / "incident" / "fixtures.json"
M = W.START
PILOT_START = W3.PILOT_START
PILOT_END = month_index(1562, 12)
ADULT_MONTHS = IncidentConfig().ADULT_AGE * 12


def tweak(world, fn):
    fn(world)
    return world


def upd(section, key, **values):
    return lambda w: w[section][key].update(values)


def many(*fns):
    def apply(world):
        for fn in fns:
            fn(world)
    return apply


def camp(cid, attacker, commander, origin, target, troops, supply, phase="marching"):
    return lambda w: W.add_campaign(w, cid, attacker=attacker, commander=commander, origin=origin,
                                    target=target, troops=troops, supply=supply, phase=phase)


def kill(pid, month=M):
    return {"month_index": month, "kind": "kill_person", "person_id": pid}


def stat(pid, name, value, month=M):
    return {"month_index": month, "kind": "set_stat", "person_id": pid, "stat": name, "value": value}


def resource(target_type, target_id, field, value, month=M):
    return {"month_index": month, "kind": "set_resource", "target_type": target_type,
            "target_id": target_id, "field": field, "value": value}


def member(pid, house="house_a", kind="birth", start=None, end=None):
    return {"person": pid, "house": house, "kind": kind, "from": start, "to": end}


def case(name, group, state, end=M + 11, seed=0, amplitude=0, interventions=(), config=None, sweep=False):
    return {"name": name, "group": group, "sweep": sweep, "seed": seed, "amplitude": amplitude, "end": end,
            "config": config or {}, "interventions": list(interventions), "state": state}


# ---------------------------------------------------------------- E1

def e1_cases():
    ab, abc = W.ab_world, W.abc_world
    occupying = camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 400, 100, "occupying")
    cases = [
        case("ab", "e1", ab(), seed=7, sweep=True),
        case("ab 守将が弱い", "e1", tweak(ab(), lambda w: w["persons"]["per_b1"]["stats"].update(leadership=10)), seed=7),
        case("ab 要塞", "e1", tweak(ab(), upd("regions", "reg_2", garrison=3000, supply_stock=2000,
                                              population=60000, terrain="fort"))),
        case("ab 連敗で再侵攻停止", "e1", tweak(ab(), upd("regions", "reg_2", garrison=900, supply_stock=2000,
                                                     population=40000, terrain="fort")), sweep=True),
        case("ab 丘と山", "e1", tweak(ab(), many(upd("regions", "reg_2", terrain="hill"),
                                              upd("regions", "reg_3", terrain="mountain"))), amplitude=500, seed=3),
        case("abc", "e1", abc(), sweep=True),
        case("abc 同盟", "e1", tweak(abc(), lambda w: w["relations"].append(
            {"between": ["fac_a", "fac_c"], "kind": "alliance"}))),
        case("abc 入力順シャッフル", "e1", shuffled(abc()), seed=11, amplitude=100),
        case("二戦線", "e1", two_theatres(), seed=11, amplitude=100, sweep=True),
        case("二戦線 当主死亡", "e1", two_theatres(), seed=11, amplitude=100, interventions=[kill("per_d1", M + 2)]),
        case("占領軍の飢餓", "e1", tweak(ab(), many(
            upd("regions", "reg_1", kokudaka=0, supply_stock=0), upd("factions", "fac_a", treasury_supply=0),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 400, 0, "occupying")))),
        case("飢餓で全滅", "e1", tweak(ab(), many(
            upd("regions", "reg_1", kokudaka=0, supply_stock=0), upd("factions", "fac_a", treasury_supply=0),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 1, 0, "occupying")))),
        case("解放", "e1", tweak(ab(), many(
            upd("regions", "reg_2", mobilizable_troops=80, garrison=60),
            camp("cmp_occ", "fac_a", "per_a2", "reg_1", "reg_2", 160, 10, "occupying"),
            camp("cmp_lib", "fac_b", "per_b1", "reg_3", "reg_2", 800, 100)))),
        case("当主の同月死亡", "e1", ab(), interventions=[kill("per_a1")]),
        case("判断後に兵が尽きる", "e1", ab(), interventions=[resource("region", "reg_1", "mobilizable_troops", 50)]),
        case("能力と資源の介入", "e1", ab(), amplitude=100, interventions=[
            stat("per_a1", "leadership", 5), stat("per_a1", "leadership", 5, M + 1),
            resource("faction", "fac_a", "exhaustion", 80, M + 2), resource("region", "reg_2", "devastation", 100, M + 3),
            resource("faction", "fac_b", "treasury_supply", 0, M + 3)]),
        case("継承者不明", "e1", tweak(ab(), many(upd("factions", "fac_a", heir_status="unknown", heirs=[]), occupying)),
             interventions=[kill("per_a1")]),
        case("継承者なしで断絶", "e1", tweak(ab(), many(upd("factions", "fac_a", heir_status="none", heirs=[]), occupying)),
             interventions=[kill("per_a1")]),
        case("候補も同月死亡", "e1", tweak(ab(), occupying), interventions=[kill("per_a1"), kill("per_a2")]),
        case("断絶地は占領者へ", "e1", tweak(ab(), many(upd("factions", "fac_b", heir_status="none", heirs=[]), occupying)),
             interventions=[kill("per_b1")]),
        case("当主不在の active", "e1", tweak(ab(), upd("factions", "fac_a", head=None))),
        case("守る兵がいない", "e1", tweak(ab(), upd("regions", "reg_2", garrison=0, mobilizable_troops=0)), amplitude=100),
        case("config 上書き", "e1", ab(), seed=5, amplitude=300, config={
            "INVASION_THRESHOLD": 60, "CONSOLIDATION_MONTHS": 4, "MIN_NAMED_DEFENDER_TROOPS": 1,
            "TERRAIN_DEFENSE": {"plain": 50}}),
        case("閾値未満", "e1", ab(), config={"INVASION_THRESHOLD": 100000}),
        # UTF-16 順とコードポイント順が食い違う ID で同点処理を通す
        case("非BMPのID同点", "e1", json.loads(json.dumps(abc(), ensure_ascii=False)
             .replace("fac_a", "\U0001F600").replace("fac_c", "Ａ")
             .replace("per_a1", "per_\U00020000").replace("per_a2", "per_～")
             .replace("per_c1", "per_Ａ").replace("per_c2", "per_\U0001F600")
             .replace("reg_3", "reg_３").replace("reg_1", "reg_\U0001D7CF")), amplitude=100),
        case("同能力の指揮官同点", "e1", tweak(abc(), lambda w: [p["stats"].update(
            ambition=80, leadership=70, valor=70, intellect=70) for p in w["persons"].values()])),
    ]
    errors = [
        ("未知の介入", {"month_index": M, "kind": "unknown"}),
        ("kind なし", {"month_index": M}),
        ("負の資源", resource("region", "reg_1", "garrison", -5)),
        ("非整数の資源", resource("region", "reg_1", "garrison", 1.5)),
        ("変更不可の項目", resource("region", "reg_1", "controller", 1)),
        ("未知の対象型", resource("army", "reg_1", "garrison", 1)),
        ("未知の対象", resource("region", "reg_x", "garrison", 1)),
        ("荒廃度超過", resource("region", "reg_1", "devastation", 101)),
        ("未知の人物", kill("per_x")),
        ("未知の能力", stat("per_a1", "luck", 1)),
        ("month_index 欠落", {"kind": "kill_person", "person_id": "per_a1"}),
        ("person_id 欠落", {"month_index": M, "kind": "kill_person"}),
    ]
    cases += [case(f"例外: {name}", "error", ab(), interventions=[iv]) for name, iv in errors]
    done = camp("cmp_done", "fac_a", "per_a2", "reg_1", "reg_2", 0, 0, "completed")

    def terminal(w):
        done(w)
        w["persons"]["per_a2"]["active_campaign_id"] = None

    cases += [
        case("例外: 終了作戦に兵", "error", tweak(ab(), terminal),
             interventions=[resource("campaign", "cmp_done", "troops_active", 5)]),
        case("例外: 進行中作戦を0兵", "error", tweak(ab(), occupying),
             interventions=[resource("campaign", "cmp_x", "troops_active", 0)]),
        case("例外: 負の守備隊", "error", tweak(ab(), upd("regions", "reg_1", garrison=-1))),
        case("例外: 未知の地形", "error", tweak(ab(), upd("regions", "reg_2", terrain="swamp"))),
        case("例外: neighbors 欠落", "error", tweak(ab(), lambda w: w["regions"]["reg_1"].pop("neighbors"))),
        case("例外: heir_status 欠落", "error",
             tweak(ab(), many(upd("factions", "fac_a", heirs=[]), lambda w: w["factions"]["fac_a"].pop("heir_status"))),
             interventions=[kill("per_a1")]),
        case("例外: stats 欠落", "error", tweak(ab(), lambda w: w["persons"]["per_a1"]["stats"].pop("ambition"))),
        case("例外: kokudaka 欠落", "error", tweak(ab(), lambda w: w["regions"]["reg_1"].pop("kokudaka"))),
    ]
    return cases


# ---------------------------------------------------------------- E3

def disqualification_world():
    w = W3.lineage_ab_world()
    for pid, fac in (("p_dead", "fac_a"), ("p_other_fac", "fac_b"), ("p_no_house", "fac_a"), ("p_valid", "fac_a")):
        w["persons"][pid] = W.person(fac)
    w["persons"]["p_dead"]["alive"] = False
    w["lineage"]["memberships"] += [member(p) for p in ("p_dead", "per_b1", "p_other_fac", "p_valid")]
    w["factions"]["fac_a"]["heirs"] = ["p_dead", "per_b1", "p_other_fac", "p_no_house", "p_valid"]
    return w


def birth_world(window, heir_to=None, heirs=None, heir_status="known", unions=None, **extra):
    w = W3.lineage_ab_world()
    if heirs is not None:
        w["factions"]["fac_a"].update(heir_status=heir_status, heirs=list(heirs))
    if unions is not None:
        w["lineage"]["unions"] = unions
    w["births"]["baby"] = W3.birth_spec("per_a1", "per_a_wife", "house_a", window, heir_to=heir_to, **extra)
    return w


def complex_world():
    w = W3.lineage_ab_world()
    w["persons"]["per_a2"]["birth_month"] = M + 3 - ADULT_MONTHS
    w["factions"]["fac_b"].update(heir_status="known", heirs=[])
    w["births"]["baby_b"] = W3.birth_spec("per_b1", "per_b_wife", "house_b", [M + 4, M + 4],
                                          heir_to="fac_b", name="赤子")
    w["lineage"]["unions"].append({"a": "per_a2", "b": "per_b2", "from": 1, "to": None})
    return w


def shared_house_world():
    w = W3.lineage_ab_world()
    for fid in ("fac_a", "fac_b"):
        w["factions"][fid].update(house="house_a", heir_status="none", heirs=[])
    for pid, fac in (("kin_m", "fac_b"), ("kin_f", "fac_b"), ("free_m", None), ("free_f", None)):
        w["persons"][pid] = W.person(fac)
    w["lineage"]["unions"] += [{"a": "kin_m", "b": "kin_f", "from": 1, "to": None},
                               {"a": "free_m", "b": "free_f", "from": 1, "to": None}]
    w["births"]["shared_child"] = W3.birth_spec("kin_m", "kin_f", "house_a", [M + 12, M + 12])
    w["births"]["free_child"] = W3.birth_spec("free_m", "free_f", "house_free", [M + 12, M + 12])
    return w


def minor_world():
    w = W3.lineage_ab_world()
    w["persons"]["per_a2"]["birth_month"] = M + 2 - ADULT_MONTHS
    w["persons"]["per_a2"]["stats"].update(ambition=90, leadership=90, valor=90, intellect=90)
    w["persons"]["per_a_kid"] = W.person("fac_a", leadership=99, valor=99, intellect=99)
    w["persons"]["per_a_kid"]["birth_month"] = M - 60
    return w


def mutual_extinction_world():
    w = W.ab_world()
    w["factions"]["fac_a"].update(heir_status="none", heirs=[], absorbers=["fac_b"])
    w["factions"]["fac_b"].update(heir_status="none", heirs=[], absorbers=["fac_a"])
    W.add_campaign(w, "cmp_occ", attacker="fac_a", commander="per_a2", origin="reg_1", target="reg_2",
                   troops=300, supply=60, phase="occupying")
    return w


def e3_cases():
    la = W3.lineage_ab_world
    cases = [
        case("継承", "e3", tweak(la(), camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 400, 100, "occupying")),
             interventions=[kill("per_a1")]),
        case("当主と第1候補の同月死亡", "e3", tweak(la(), many(
            lambda w: w["persons"].update(per_a3=W.person("fac_a")),
            lambda w: w["lineage"]["memberships"].append(member("per_a3")),
            upd("factions", "fac_a", heirs=["per_a2", "per_a3"]))),
            interventions=[kill("per_a1"), kill("per_a2")]),
        case("継承の失格理由", "e3", disqualification_world(), interventions=[kill("per_a1")]),
        case("家のない勢力", "e3", tweak(disqualification_world(), lambda w: w["factions"]["fac_a"].pop("house")),
             interventions=[kill("per_a1")]),
        case("養子と婚入", "e3", tweak(la(), many(
            lambda w: w["persons"].update(p_adopted=W.person("fac_a"), p_expired=W.person("fac_a")),
            lambda w: w["lineage"]["memberships"].extend([
                member("p_expired", kind="adoption", start=1, end=M - 1),
                member("p_adopted", kind="adoption", start=M)]),
            upd("factions", "fac_a", heirs=["per_a_wife", "p_expired", "p_adopted"]))),
            interventions=[kill("per_a1")]),
        case("養子を認めない家", "e3", tweak(la(), upd("factions", "fac_a", heir_membership_kinds=["adoption"])),
             interventions=[kill("per_a1")]),
        case("断絶で離散", "e3", tweak(la(), upd("factions", "fac_a", heir_status="none", heirs=[])),
             interventions=[kill("per_a1")], sweep=True),
        case("断絶で吸収", "e3", tweak(la(), upd("factions", "fac_a", heir_status="none", heirs=[],
                                              absorbers=["fac_x", "fac_a", "fac_b"])),
             interventions=[kill("per_a1")], sweep=True),
        case("成人と幼少当主", "e3", minor_world(), interventions=[kill("per_a1")]),
        case("出生月の守備", "e3", tweak(la(), many(
            upd("persons", "per_b2", alive=False), upd("persons", "per_b_wife", birth_month=M - 12),
            lambda w: w["births"].update(baby_b=W3.birth_spec("per_b1", "per_b_wife", "house_b", [M, M],
                                                              leadership=99, valor=99, intellect=99)),
            camp("cmp_b", "fac_b", "per_b1", "reg_3", "reg_1", 200, 50, "retreating"),
            upd("regions", "reg_2", garrison=100)))),
        case("出生: 母死亡", "e3", birth_world([M + 2, M + 2]), interventions=[kill("per_a_wife")]),
        case("出生: 受胎前の父死亡", "e3", birth_world([M + 11, M + 11]), interventions=[kill("per_a1")]),
        case("出生: 受胎後の父死亡", "e3", birth_world([M + 2, M + 2]), interventions=[kill("per_a1")]),
        case("出生: 受胎月の父死亡", "e3", birth_world([M + 9, M + 9]), interventions=[kill("per_a1")]),
        case("出生: 一部の月だけ父死亡", "e3", birth_world(
            [M + 8, M + 11], unions=[{"a": "per_a_wife", "b": "per_a1", "from": M + 1, "to": None}]),
            interventions=[kill("per_a1")]),
        case("出生: 婚姻終了", "e3", birth_world(
            [M + 9, M + 9], unions=[{"a": "per_a1", "b": "per_a_wife", "from": 1, "to": M - 1}])),
        case("出生: 後の月に婚姻成立", "e3", birth_world(
            [M + 9, M + 11], unions=[{"a": "per_a1", "b": "per_a_wife", "from": M + 1, "to": None}])),
        case("出生: 期間切れ", "e3", birth_world([M - 2, M - 1])),
        case("懐妊中の当主死亡 known", "e3", birth_world([M + 2, M + 2], heir_to="fac_a", heirs=[]),
             interventions=[kill("per_a1")], sweep=True),
        case("懐妊中の当主死亡 none", "e3", birth_world([M + 2, M + 2], heir_to="fac_a", heirs=[], heir_status="none"),
             interventions=[kill("per_a1")]),
        case("懐妊中に母死亡して断絶", "e3", birth_world([M + 2, M + 2], heir_to="fac_a", heirs=[]),
             interventions=[kill("per_a1"), kill("per_a_wife", M + 1)]),
        case("未受胎のみで即断絶", "e3", birth_world([M + 11, M + 11], heir_to="fac_a", heirs=[]),
             interventions=[kill("per_a1")]),
        case("反実仮想: 生存", "e3", birth_world([M + 10, M + 10]), end=M + 10),
        case("反実仮想: 死亡", "e3", birth_world([M + 10, M + 10]), end=M + 10, interventions=[kill("per_a1")]),
        case("摂政・出生・成人", "e3", complex_world(), seed=19, amplitude=100,
             interventions=[kill("per_b1", M + 1), kill("per_a1", M + 1)], sweep=True),
        case("同時断絶", "e3", mutual_extinction_world(), interventions=[kill("per_a1"), kill("per_b1")]),
        case("同時断絶 逆順", "e3", mutual_extinction_world(), interventions=[kill("per_b1"), kill("per_a1")]),
        case("家の共有と勢力なしの家", "e3", shared_house_world(), end=M + 4,
             interventions=[kill("per_a1"), kill("per_b1", M + 1)]),
    ]
    for status, heirs, kills in (("unknown", [], ["per_a1"]), ("partial", ["per_a2"], ["per_a1", "per_a2"]),
                                 ("known", ["per_a2"], ["per_a1", "per_a2"])):
        world = tweak(la(), many(
            upd("factions", "fac_a", heir_status=status, heirs=heirs),
            lambda w: w["persons"].update(per_a_kin=W.person("fac_a")),
            lambda w: w["lineage"]["memberships"].append(member("per_a_kin")),
            lambda w: w["lineage"]["unions"].append({"a": "per_a_kin", "b": "per_a_wife", "from": 1, "to": None}),
            lambda w: w["births"].update(future_a=W3.birth_spec("per_a_kin", "per_a_wife", "house_a",
                                                                [M + 12, M + 12]))))
        cases.append(case(f"後継尽きる: {status}", "e3", world, interventions=[kill(p) for p in kills]))
    return cases


# ---------------------------------------------------------------- pilot

def pilot_cases():
    variants = {
        "介入なし": [],
        "当主死亡": [kill("oda-nobunaga", PILOT_START + 1), kill("saito-yoshitatsu", PILOT_START + 12),
                 kill("imagawa-yoshimoto", PILOT_START)],
        "能力と資源の変更": [stat("oda-nobunaga", "intellect", 20, PILOT_START),
                     resource("region", "owari", "mobilizable_troops", 2000, PILOT_START + 2),
                     resource("region", "suruga", "supply_stock", 0, PILOT_START + 5),
                     resource("faction", "saito", "treasury_supply", 5000, PILOT_START + 8)],
    }
    cases = []
    for name, ivs in variants.items():
        for seed, amplitude in ((0, 0), (7, 500), (12, 1000)):
            cases.append(case(f"pilot {name} seed{seed} amp{amplitude}", "pilot", W3.pilot_e3_world(),
                              end=PILOT_END, seed=seed, amplitude=amplitude, interventions=ivs, sweep=seed == 0))

    world = W3.pilot_e3_world()
    world["factions"]["matsudaira"]["heir_status"] = "known"
    world["persons"]["matsudaira-kin-m"] = W.person("matsudaira")
    world["persons"]["matsudaira-kin-f"] = W.person("matsudaira")
    world["lineage"]["unions"].append(
        {"a": "matsudaira-kin-m", "b": "matsudaira-kin-f", "from": None, "to": None})
    world["births"]["matsudaira-future"] = W3.birth_spec(
        "matsudaira-kin-m", "matsudaira-kin-f", "house-matsudaira", [month_index(1561, 6)] * 2)
    cases.append(case("pilot 松平断絶", "pilot", world, end=PILOT_END, interventions=[
        kill("matsudaira-motoyasu", PILOT_START), kill("matsudaira-nobuyasu", PILOT_START)]))
    return cases


# ---------------------------------------------------------------- 段階単位

def intent(troops, supply, attacker="fac_a", commander="per_a1", head=None, origin="reg_1",
           target="reg_2", score=200):
    return {"attacker_id": attacker, "deciding_head_id": head or commander, "commander_id": commander,
            "origin_region": origin, "target_region": target, "troops_requested": troops,
            "supply_requested": supply, "priority_score": score}


def stage_case(name, state, ops, amplitude=0, seed=0, rng=None, interventions=(), config=None):
    ops = [{"op": op} if isinstance(op, str) else op for op in ops]
    return {"name": name, "seed": seed, "amplitude": amplitude, "config": config or {}, "month": M, "rng": rng,
            "interventions": list(interventions), "state": state, "ops": ops + [{"op": "validate"}]}


def launch(*intents):
    return {"op": "launch", "intents": list(intents)}


def stage_cases():
    ab, abc, la = W.ab_world, W.abc_world, W3.lineage_ab_world
    cases = []
    for origin_supply, troops, garrison in ((20, 600, 100), (100, 600, 100), (20, 600, 300), (100, 600, 300),
                                            (400, 900, 300), (20, 300, 40), (400, 900, 200), (400, 900, 600)):
        world = tweak(ab(), many(upd("regions", "reg_1", mobilizable_troops=troops, supply_stock=origin_supply),
                                 upd("regions", "reg_2", garrison=garrison)))
        cases.append(stage_case(f"出兵と戦闘 {origin_supply}/{troops}/{garrison}", world,
                                [launch(intent(troops, origin_supply)), "fight", "fight"]))

    wide = upd("regions", "reg_1", neighbors=["reg_2", "reg_4"])
    cases += [
        stage_case("同じ兵の二重投入", tweak(abc(), wide),
                   [launch(intent(800, 100, score=210), intent(800, 100, target="reg_4"))]),
        stage_case("切り詰めと別指揮官", abc(),
                   [launch(intent(600, 100, target="reg_4"), intent(600, 100, score=210)), "fight"]),
        stage_case("指揮官が足りない", tweak(abc(), upd("persons", "per_a2", alive=False)),
                   [launch(intent(300, 50, score=210), intent(300, 50, target="reg_4"))]),
        stage_case("重複作戦", abc(), [launch(intent(300, 50), intent(300, 50))]),
        stage_case("出撃元を使えない", abc(), [launch(intent(300, 50, origin="reg_2", target="reg_3"))]),
        stage_case("当主が違う", ab(), [launch(intent(300, 50, head="per_a2"))]),
        stage_case("幼少の指揮官", minor_world(), [launch(intent(500, 100, commander="per_a_kid", head="per_a1"))]),
        stage_case("先制順の同点", tweak(abc(), lambda w: w["persons"]["per_c1"]["stats"].update(
            w["persons"]["per_a1"]["stats"])),
            [launch(intent(600, 100, attacker="fac_c", commander="per_c1", origin="reg_3"), intent(600, 100)),
             "fight"], amplitude=100),
        stage_case("占領は税収なし・定着で離散", tweak(ab(), many(
            upd("regions", "reg_2", mobilizable_troops=80, garrison=60),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 400, 100, "occupying"))), ["economy", "fight"]),
        stage_case("少数の勝利", tweak(ab(), many(
            upd("regions", "reg_2", garrison=20),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 120, 50))), ["fight"]),
        stage_case("当主が戦死", tweak(ab(), many(
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 1, 10, "occupying"),
            camp("cmp_y", "fac_b", "per_b1", "reg_3", "reg_2", 500, 100))), ["fight"]),
        stage_case("戦闘中に守備側断絶", tweak(ab(), many(
            upd("factions", "fac_b", heir_status="none", heirs=[]), upd("regions", "reg_2", garrison=400),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200))),
            ["fight"], amplitude=100, rng="fixed", config={"COMMANDER_DEATH_RISK": 0}),
        stage_case("戦闘中に攻撃側指揮官も戦死", tweak(ab(), many(
            upd("regions", "reg_2", garrison=900),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 300, 100))), ["fight"], amplitude=100, rng="fixed"),
        stage_case("戦闘死の連鎖継承", tweak(la(), many(
            lambda w: w["persons"].update(per_b3=W.person("fac_b")),
            lambda w: w["lineage"]["memberships"].append(member("per_b3", "house_b")),
            upd("factions", "fac_b", heirs=["per_b2", "per_b3"]), upd("regions", "reg_2", garrison=100),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200))),
            [{"op": "kill", "person": "per_b2"}, "deaths", "fight"],
            amplitude=100, rng="fixed", config={"COMMANDER_DEATH_RISK": 0}),
        stage_case("吸収の収支", tweak(abc(), many(
            lambda w: w["factions"].update(fac_d=W.faction(None, heir_status="none", exists=False, status="extinct")),
            upd("factions", "fac_b", heir_status="none", heirs=[], absorbers=["fac_d", "fac_c"], treasury_supply=150),
            camp("cmp_b", "fac_b", "per_b2", "reg_4", "reg_1", 120, 30))),
            [{"op": "kill", "person": "per_b1"}, "deaths"]),
        stage_case("占領者が吸収先に優先", tweak(abc(), many(
            upd("factions", "fac_b", heir_status="none", heirs=[], absorbers=["fac_c"]),
            camp("cmp_occ", "fac_a", "per_a1", "reg_1", "reg_2", 300, 60, "occupying"))),
            [{"op": "kill", "person": "per_b1"}, "deaths"]),
        stage_case("戦闘中断絶で攻撃側が吸収", tweak(ab(), many(
            upd("factions", "fac_b", heir_status="none", heirs=[], absorbers=["fac_a"]),
            upd("regions", "reg_2", garrison=80),
            camp("cmp_atk", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200))),
            ["fight"], amplitude=100, rng="fixed", config={"COMMANDER_DEATH_RISK": 0}),
        stage_case("戦闘中断絶で友好勢力が吸収", tweak(abc(), many(
            lambda w: w["relations"].append({"between": ["fac_a", "fac_c"], "kind": "alliance"}),
            upd("factions", "fac_b", heir_status="none", heirs=[], absorbers=["fac_c"]),
            upd("regions", "reg_2", garrison=80),
            camp("cmp_atk", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200))),
            ["fight"], amplitude=100, rng="fixed", config={"COMMANDER_DEATH_RISK": 0}),
        stage_case("占領軍の指揮官戦死で友好領へ戻る", tweak(abc(), many(
            lambda w: w.update(relations=[{"between": ["fac_a", "fac_b"], "kind": "alliance"},
                                          {"between": ["fac_c", "fac_b"], "kind": "war"}]),
            camp("cmp_occ", "fac_c", "per_c1", "reg_3", "reg_2", 1, 10, "occupying"),
            camp("cmp_atk", "fac_a", "per_a1", "reg_1", "reg_2", 600, 150))), ["fight"]),
        stage_case("帰還先がない", tweak(abc(), many(
            upd("regions", "reg_1", controller="fac_c"),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 300, 40, "retreating"))), ["fight"]),
    ]

    # 新戦死モデルの分岐パリティケース（§4）
    equal_stats = lambda w: [p["stats"].update(leadership=60, valor=60, intellect=60) for p in w["persons"].values()]
    away_defeat = lambda terrain: tweak(ab(), many(
        equal_stats,
        upd("regions", "reg_2", terrain=terrain, garrison=900),
        camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 200, 100),
    ))
    cases += [
        # 自領は生存（risk=487 < 650）／他領（丘陵）は戦死（risk=747 >= 650）
        stage_case("戦死: 自領の敗戦は生存", tweak(ab(), many(
            equal_stats,
            upd("regions", "reg_2", terrain="plain", garrison=200),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200),
        )), ["fight"]),
        stage_case("戦死: 他領の丘陵で戦死", away_defeat("hill"), ["fight"]),
        # 他領の丘陵・山・城（各地形の正確な危険度 R を閾値にする）
        stage_case("戦死: 他領・丘陵（閾値ちょうど）", away_defeat("hill"),
                   ["fight"], config={"COMMANDER_DEATH_RISK": 747}),
        stage_case("戦死: 他領・山（閾値ちょうど）", away_defeat("mountain"),
                   ["fight"], config={"COMMANDER_DEATH_RISK": 845}),
        stage_case("戦死: 他領・城（閾値ちょうど）", away_defeat("fort"),
                   ["fight"], config={"COMMANDER_DEATH_RISK": 910}),
        # 退路なし2種（隣が他勢力／自領だが占領中）: 487 * 140 // 100 = 681 >= 650
        stage_case("戦死: 退路なし（隣が他勢力）", tweak(ab(), many(
            equal_stats,
            upd("regions", "reg_2", terrain="plain", garrison=200),
            upd("regions", "reg_3", controller="fac_a"),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200),
        )), ["fight"]),
        stage_case("戦死: 退路なし（隣接自領が占領中）", tweak(ab(), many(
            equal_stats,
            upd("regions", "reg_2", terrain="plain", garrison=200),
            camp("cmp_blk", "fac_a", "per_a2", "reg_1", "reg_3", 300, 60, "occupying"),
            camp("cmp_x", "fac_a", "per_a1", "reg_1", "reg_2", 900, 200),
        )), ["fight"]),
        # 閾値境界 R（747）と R+1（748）
        stage_case("戦死: 閾値境界 R で戦死", away_defeat("hill"),
                   ["fight"], config={"COMMANDER_DEATH_RISK": 747}),
        stage_case("戦死: 閾値境界 R+1 で生存", away_defeat("hill"),
                   ["fight"], config={"COMMANDER_DEATH_RISK": 748}),
        # 占領軍が守備側（自勢力に occupier を使うため他領扱い: risk=747 >= 650）
        stage_case("戦死: 占領軍が守備側で戦死", tweak(ab(), many(
            equal_stats,
            upd("regions", "reg_2", terrain="hill"),
            camp("cmp_occ", "fac_a", "per_a2", "reg_1", "reg_2", 200, 100, "occupying"),
            camp("cmp_lib", "fac_b", "per_b1", "reg_3", "reg_2", 900, 200),
        )), ["fight"]),
        # roll > 500 で割り切れない負の揺らぎ（seed=1, amp=80 -> roll=820, floor=-52 -> risk=695; trunc=-51 なら 696 で戦死）
        stage_case("戦死: 負の揺らぎは床除算で生存", away_defeat("hill"),
                   ["fight"], seed=1, amplitude=80, config={"COMMANDER_DEATH_RISK": 696}),
        # 振幅0の敗戦は battle_casualty 乱数を引かない
        stage_case("戦死: 振幅0の敗戦は乱数を引かない", away_defeat("hill"), ["fight"], amplitude=0),
    ]
    return cases


# ---------------------------------------------------------------- E4

NO_INTRIGUE = {"INTRIGUE_THRESHOLD": 999}


def relate(a, b, kind):
    return lambda w: w["relations"].append({"between": [a, b], "kind": kind})


def relation_iv(a, b, kind, month=M):
    return {"month_index": month, "kind": "set_relation", "between": [a, b], "relation": kind}


def stats(pid, **values):
    return lambda w: w["persons"][pid]["stats"].update(values)


def third(commander="per_c1", neighbors=("reg_b1",), garrison=300):
    """第三勢力 C（reg_c1）を足す。"""
    def apply(w):
        w["factions"]["fac_c"] = W.faction(commander)
        w["persons"][commander] = W.person("fac_c", "head")
        w["regions"]["reg_c1"] = E.quiet_region("fac_c", list(neighbors), garrison=garrison)
        for rid in neighbors:
            w["regions"][rid]["neighbors"].append("reg_c1")
    return apply


def infiltrate(**kwargs):
    return lambda w: E.add_infiltration(w, **kwargs)


def defect_world(ambition=60, loyalty=10, children=()):
    """B の per_b2 が不満を持つ。reg_b1 が独立対象（reg_b2 が本拠）。"""
    w = E.two_world()
    w["factions"]["fac_b"]["house"] = "house_b"
    w["persons"]["per_b2"]["stats"].update(ambition=ambition, loyalty=loyalty)
    for child in children:
        w["persons"][child] = W.person("fac_b")
    w["lineage"] = {
        "parentage": {child: {"father": "per_b2", "mother": None} for child in children},
        "memberships": [member(p, "house_b") for p in ("per_b1", "per_b2", "per_b3", *children)],
        "unions": [],
    }
    return w


def chain_world():
    """調略 → 独立 → 守りの分割 → 侵攻・占領 が続けて起きる名なし世界。"""
    w = E.two_world()
    w["persons"]["per_a1"]["stats"].update(ambition=40, leadership=40, intellect=90)
    w["persons"]["per_b2"]["stats"].update(ambition=80, leadership=20, valor=20, intellect=50, loyalty=50)
    w["regions"]["reg_a1"].update(population=14000, garrison=800, mobilizable_troops=600, supply_stock=400)
    for rid in ("reg_b1", "reg_b2"):
        w["regions"][rid].update(population=8000, garrison=800)
    return w


CHAIN_CONFIG = {"MAX_RESIDUAL_GARRISON_FOR_OCCUPATION": 1000}


def non_bmp(world):
    """UTF-16 順とコードポイント順が食い違う ID にする。"""
    return json.loads(json.dumps(world, ensure_ascii=False)
                      .replace("fac_a", "\U0001F600").replace("fac_b", "\uff21").replace("fac_c", "\uff5e")
                      .replace("per_a2", "per_\U00020000").replace("per_b2", "per_\uff5e")
                      .replace("reg_b1", "reg_\U0001D7CF").replace("reg_a1", "reg_\uff13"))


def e4_cases():
    two, threat, infil = E.two_world, E.threat_world, E.infiltration_world
    occupy_b1 = camp("cmp-x", "fac_a", "per_a2", "reg_a1", "reg_b1", 300, 60, "occupying")
    march_b1 = camp("cmp-x", "fac_a", "per_a2", "reg_a1", "reg_b1", 300, 60)
    subvert = many(stats("per_a1", intellect=90), stats("per_b2", intellect=50, loyalty=50))
    no_loyalty = lambda w: w["persons"]["per_b2"]["stats"].pop("loyalty")
    cases = [
        case("E4 共通の脅威と同盟", "e4", threat(), sweep=True),
        case("E4 手入れで同盟（進軍中を撤収）", "e4", tweak(two(), march_b1),
             interventions=[relation_iv("fac_a", "fac_b", "alliance")]),
        case("E4 手入れで同盟（占領中を撤収）", "e4", tweak(two(), occupy_b1),
             interventions=[relation_iv("fac_b", "fac_a", "alliance"), relation_iv("fac_a", "fac_b", "alliance", M + 1),
                            relation_iv("fac_a", "fac_b", None, M + 2), relation_iv("fac_a", "fac_b", "war", M + 3)]),
        case("E4 調略から離反", "e4", tweak(two(), subvert), sweep=True),
        case("E4 忠誠未設定への手入れ", "e4", tweak(two(), no_loyalty),
             interventions=[stat("per_b2", "loyalty", 80), stat("per_b2", "loyalty", 0, M + 1)]),
        case("E4 寝返り", "e4", defect_world(), sweep=True),
        case("E4 独立と子の随伴", "e4", defect_world(ambition=80, children=("per_b4",)), sweep=True),
        case("E4 独立と子の生年順", "e4", tweak(defect_world(ambition=80, children=("per_b4", "per_b5", "per_b6")), many(
            upd("persons", "per_b5", birth_month=M - 300), upd("persons", "per_b6", birth_month=M - 400)))),
        case("E4 独立勢力の当主死亡で断絶", "e4", defect_world(ambition=80), interventions=[kill("per_b2", M + 2)]),
        case("E4 系譜なしの独立", "e4", tweak(defect_world(ambition=80), lambda w: w.update(lineage=None))),
        case("E4 作戦指揮中の離反", "e4", tweak(defect_world(ambition=80), camp(
            "cmp-x", "fac_b", "per_b2", "reg_b1", "reg_a1", 300, 40))),
        case("E4 摂政勢力からの離反", "e4", tweak(defect_world(), many(
            upd("factions", "fac_b", head=None, status="regency", heir_status="unknown"),
            upd("persons", "per_b1", role="retainer"))), amplitude=500),
        case("E4 浸透の開始から完了", "e4", infil(), config=NO_INTRIGUE, sweep=True),
        case("E4 浸透と地域調略", "e4", tweak(infil(), many(
            upd("regions", "reg_b1", devastation=90), infiltrate())), sweep=True),
        case("E4 工作員の死亡", "e4", tweak(infil(), infiltrate()), config=NO_INTRIGUE,
             interventions=[kill("per_a2")]),
        case("E4 工作員の当主就任", "e4", tweak(infil(), infiltrate()), config=NO_INTRIGUE,
             interventions=[kill("per_a1")]),
        case("E4 工作員の離反", "e4", tweak(infil(), infiltrate()), config=NO_INTRIGUE,
             interventions=[stat("per_a2", "loyalty", 10)]),
        case("E4 工作先と同盟", "e4", tweak(infil(), infiltrate()), config=NO_INTRIGUE,
             interventions=[relation_iv("fac_a", "fac_b", "alliance")]),
        case("E4 調略と独立と侵攻", "e4", chain_world(), config=CHAIN_CONFIG, sweep=True),
        case("E4 非BMPのID 連鎖", "e4", non_bmp(chain_world()), config=CHAIN_CONFIG, seed=5, amplitude=300),
        case("E4 非BMPのID 同盟", "e4", non_bmp(threat()), seed=5, amplitude=300),
        case("E4 非BMPのID 浸透", "e4", non_bmp(infil()), config=NO_INTRIGUE, seed=5, amplitude=300),
        case("E4 pilot 氏真の独立", "e4", W3.pilot_e3_world(), end=PILOT_END, sweep=True, interventions=[
            stat("imagawa-ujizane", "loyalty", 0, PILOT_START),
            stat("imagawa-ujizane", "ambition", 100, PILOT_START)]),
    ]
    bad = [
        ("忠誠の超過", stat("per_a2", "loyalty", 101)),
        ("同じ勢力の関係", relation_iv("fac_a", "fac_a", "war")),
        ("未知の勢力の関係", relation_iv("fac_a", "fac_x", "war")),
        ("未知の関係種別", relation_iv("fac_a", "fac_b", "friend")),
        ("relation 欠落", {"month_index": M, "kind": "set_relation", "between": ["fac_a", "fac_b"]}),
        ("between が1件", {"month_index": M, "kind": "set_relation", "between": ["fac_a"], "relation": "war"}),
    ]
    cases += [case(f"例外: E4 {name}", "error", two(), interventions=[iv]) for name, iv in bad]

    def rel(*kinds):
        return lambda w: w.update(relations=[{"between": ["fac_a", "fac_b"], "kind": k} for k in kinds])

    def entry(**fields):
        return lambda w: next(iter(w["infiltrations"].values())).update(fields)

    def membership(**fields):
        return lambda w: w.update(lineage={"memberships": [dict(member("per_a2"), **fields)]})

    invalid = [
        ("重複した関係", rel("alliance", "war")),
        ("友好先への浸透", rel("alliance")),
        ("1勢力の関係", lambda w: w.update(relations=[{"between": ["fac_a", "fac_a"], "kind": "war"}])),
        ("死んだ工作員", upd("persons", "per_a2", alive=False)),
        ("実権者の工作員", upd("persons", "per_a2", role="de_facto_leader")),
        ("未知の浸透フェーズ", entry(phase="paused")),
        ("進捗の超過", entry(progress=101)),
        ("浸透先の勢力が古い", entry(target_faction=None)),
        ("自領への浸透", entry(target_region="reg_a2")),
        ("工作員の掛け持ち", lambda w: w["infiltrations"].update(
            dup=dict(next(iter(w["infiltrations"].values())), target_region="reg_b2"))),
        ("忠誠の範囲外", stats("per_b2", loyalty=101)),
        ("消えた調略元", upd("persons", "per_b2", subverted_by="fac_x")),
        ("不正な所属種別", membership(kind="unknown")),
        ("逆転した所属期間", membership(**{"from": 5, "to": 4})),
    ]
    cases += [case(f"例外: E4 {name}", "error", tweak(infil(), many(infiltrate(), fn))) for name, fn in invalid]
    return cases


def alliance(a="fac_a", b="fac_b", score=100, head=None):
    return {"kind": "alliance", "proposer_id": a, "deciding_head_id": head or f"per_{a[-1]}1",
            "target_id": b, "priority_score": score}


def defection(person="per_b2", origin="fac_b", mode="switch_faction", target="fac_a", score=100):
    return {"kind": "defection", "person_id": person, "origin_faction_id": origin, "mode": mode,
            "target_faction_id": target, "priority_score": score}


def intrigue(target="per_b2", target_kind="person", actor="fac_a", head="per_a1", score=100):
    return {"kind": "intrigue", "actor_id": actor, "deciding_head_id": head, "target_kind": target_kind,
            "target_id": target, "priority_score": score}


def infiltration(region="reg_b1", agent="per_a2", actor="fac_a", head="per_a1", score=130):
    return {"kind": "infiltration", "actor_id": actor, "deciding_head_id": head, "agent_id": agent,
            "target_region": region, "priority_score": score}


def e4_stage_cases():
    two, threat, infil = E.two_world, E.threat_world, E.infiltration_world
    dies = [{"op": "kill", "person": "per_a1"}, "deaths"]
    four = tweak(threat(), lambda w: (w["factions"].update(fac_d=W.faction("per_d1")),
                                      w["persons"].update(per_d1=W.person("fac_d", "head"))))
    invade_b1 = intent(300, 40, origin="reg_a1", target="reg_b1", score=150)

    def occupied_b1(attacker, commander, origin):
        w = infil()
        if attacker == "fac_c":
            third()(w)
        W.add_campaign(w, "cmp-x", attacker=attacker, commander=commander, origin=origin,
                       target="reg_b1", troops=200, supply=50, phase="occupying")
        E.add_infiltration(w, progress=100)
        return w

    def two_actors():
        w = tweak(infil(), third())
        w["persons"]["per_c2"] = W.person("fac_c", intellect=90)
        E.add_infiltration(w, progress=100)
        E.add_infiltration(w, actor="fac_c", agent="per_c2", progress=100)
        return w

    def commander_conflict(spare):
        w = infil()
        if spare:
            w["persons"]["per_a3"] = W.person("fac_a", leadership=10)
        w["regions"]["reg_a2"]["neighbors"].append("reg_b2")
        W.add_campaign(w, "cmp-x", attacker="fac_a", commander="per_a1", origin="reg_a2",
                       target="reg_b2", troops=300, supply=40)
        w["regions"]["reg_a1"].update(mobilizable_troops=400)
        return w

    def extinct_target():
        return tweak(two(), many(stats("per_b2", loyalty=10), lambda w: w["factions"].update(
            fac_x=W.faction(None, exists=False, status="extinct"))))

    def ally_occupation():
        w = tweak(infil(), many(infiltrate(), third()))
        w["persons"]["per_c1"]["stats"].update(leadership=90, valor=90)
        w["relations"] = [{"between": ["fac_a", "fac_c"], "kind": "alliance"},
                          {"between": ["fac_b", "fac_c"], "kind": "war"}]
        W.add_campaign(w, "cmp-x", attacker="fac_c", commander="per_c1", origin="reg_c1",
                       target="reg_b1", troops=900, supply=200)
        return w

    cases = [
        stage_case("同盟: 成立", threat(), [launch(alliance())]),
        stage_case("同盟: 拒否", tweak(threat(), stats("per_b1", politics=20)), [launch(alliance())]),
        stage_case("同盟: 戦時", tweak(threat(), relate("fac_a", "fac_b", "war")), [launch(alliance())]),
        stage_case("同盟: 同月の侵攻", threat(), [launch(alliance(), intent(
            300, 40, attacker="fac_b", commander="per_b1", origin="reg_b1", target="reg_a1", score=150))]),
        stage_case("同盟: 同月の調略", threat(), [launch(alliance(), intrigue())]),
        stage_case("同盟: 相互打診は1回", threat(), [launch(alliance(), alliance("fac_b", "fac_a", 90))]),
        stage_case("同盟: 点数とIDの順", four, [launch(
            alliance("fac_a", "fac_b", 95), alliance("fac_d", "fac_b", 120), alliance("fac_a", "fac_d", 95))]),
        stage_case("同盟: 打診元の当主交代", threat(), dies + [launch(alliance())]),
        stage_case("同盟: 片側だけ失効", threat(), dies + [launch(alliance(), alliance("fac_b", "fac_a", 90))]),
        stage_case("同盟: 相手が摂政", tweak(threat(), many(
            upd("factions", "fac_b", head=None, status="regency", heir_status="unknown"),
            upd("persons", "per_b1", role="retainer"))), [launch(alliance())]),
        stage_case("同盟: 揺らぎ", threat(), [launch(alliance())], amplitude=500, seed=3),
        stage_case("同盟: 定着前に同盟", tweak(two(), many(
            relate("fac_a", "fac_b", "truce"),
            camp("cmp-x", "fac_a", "per_a2", "reg_a1", "reg_b1", 300, 60, "occupying"))), ["fight"]),
        stage_case("侵攻: 指揮官が離反", extinct_target(), [launch(defection(), intent(
            300, 40, attacker="fac_b", commander="per_b2", head="per_b1", origin="reg_b1", target="reg_a1"))]),
        stage_case("侵攻: 自領が対象", two(), [launch(intent(300, 40, origin="reg_a1", target="reg_a2"))]),
        stage_case("侵攻: 浸透完了先は見送り", tweak(infil(), infiltrate(progress=100)), [launch(invade_b1)]),
        stage_case("離反: 本人が対象外", two(), [launch(defection())]),
        stage_case("離反: 独立できない", tweak(defect_world(ambition=80), upd("regions", "reg_b2", controller="fac_a")),
                   [launch(defection(mode="independence", target=None))]),
        stage_case("離反: 移籍先が消滅", extinct_target(), [launch(defection(target="fac_x"))]),
        stage_case("離反: 失敗", defect_world(ambition=10, loyalty=35), [launch(defection())]),
        stage_case("離反: 調略元へ寝返る", tweak(defect_world(), upd("persons", "per_b2", subverted_by="fac_a")),
                   [launch(defection())]),
        stage_case("離反: 当月以降の所属は取り消す", tweak(defect_world(), lambda w: w["lineage"]["memberships"].append(
            member("per_b2", "house_b", "adoption", M))), [launch(defection())]),
        stage_case("離反: 独立の退避先なし", tweak(defect_world(ambition=80), upd("regions", "reg_b1", neighbors=["reg_a1"])),
                   [launch(defection(mode="independence", target=None))]),
        stage_case("調略: 当主が違う", two(), [launch(intrigue(head="per_a2"))]),
        stage_case("調略: 兵糧不足", tweak(two(), upd("factions", "fac_a", treasury_supply=10)), [launch(intrigue())]),
        stage_case("調略: 当主は対象外", two(), [launch(intrigue("per_b1"))]),
        stage_case("調略: 人物の成功", tweak(two(), many(stats("per_a1", intellect=90), stats("per_b2", loyalty=40))),
                   [launch(intrigue())]),
        stage_case("調略: 人物の失敗", tweak(two(), many(
            stats("per_a1", intellect=80), stats("per_b1", intellect=90), stats("per_b2", intellect=80, loyalty=65))),
            [launch(intrigue())]),
        stage_case("調略: 発覚", tweak(threat(), many(stats("per_a1", intellect=20), stats("per_b2", loyalty=60))),
                   [launch(intrigue())]),
        stage_case("調略: 地域の成功", tweak(two(), many(stats("per_a1", intellect=80), infiltrate(progress=10))),
                   [launch(intrigue("reg_b1", "region"))]),
        stage_case("調略: 無主地で発覚", tweak(two(), many(
            upd("regions", "reg_b1", controller=None, garrison=500), stats("per_a1", intellect=10), infiltrate())),
            [launch(intrigue("reg_b1", "region"))]),
        stage_case("調略: 摂政の地域", tweak(two(), many(
            upd("factions", "fac_b", head=None, status="regency", heir_status="unknown"), infiltrate())),
            [launch(intrigue("reg_b1", "region"))]),
        stage_case("調略: 揺らぎ", tweak(two(), stats("per_b2", loyalty=40)), [launch(intrigue())],
                   amplitude=1000, seed=2),
        stage_case("浸透: 当主が違う", infil(), [launch(infiltration(head="per_a2"))]),
        stage_case("浸透: 工作員が当主", infil(), [launch(infiltration(agent="per_a1"))]),
        stage_case("浸透: 兵糧不足で開始できない", tweak(infil(), upd("factions", "fac_a", treasury_supply=10)),
                   [launch(infiltration())]),
        stage_case("浸透: 自領", infil(), [launch(infiltration("reg_a2"))]),
        stage_case("浸透: 友好先", tweak(infil(), relate("fac_a", "fac_b", "truce")), [launch(infiltration())]),
        stage_case("浸透: 占領中", tweak(infil(), camp("cmp-x", "fac_a", "per_a1", "reg_a1", "reg_b1", 300, 60,
                                                 "occupying")), [launch(infiltration())]),
        stage_case("浸透: 隣接しない", infil(), [launch(infiltration("reg_b2"))]),
        stage_case("浸透: 重複", tweak(infil(), many(
            lambda w: w["persons"].update(per_a3=W.person("fac_a", intellect=80)), infiltrate())),
            [launch(infiltration(agent="per_a3"))]),
        stage_case("浸透: 停滞", tweak(infil(), many(stats("per_b1", intellect=80), infiltrate(progress=20))),
                   [launch()], config={"INFILTRATION_BASE_PROGRESS": 0}),
        stage_case("浸透: 発覚", tweak(infil(), many(
            stats("per_b1", intellect=100), stats("per_a2", intellect=70), infiltrate())), [launch()]),
        stage_case("浸透: 摂政の対象", tweak(infil(), many(
            upd("factions", "fac_b", head=None, status="regency", heir_status="unknown"), infiltrate())), [launch()]),
        stage_case("浸透: 揺らぎ", tweak(infil(), infiltrate()), [launch(), launch()], amplitude=1000, seed=4),
        stage_case("浸透: 自軍占領の合流", occupied_b1("fac_a", "per_a1", "reg_a1"), [launch()]),
        stage_case("浸透: 第三者占領の中止", occupied_b1("fac_c", "per_c1", "reg_c1"), [launch()]),
        stage_case("浸透: 二勢力の同時完了", two_actors(), [launch()]),
        stage_case("浸透: 維持費不足", tweak(infil(), many(upd("factions", "fac_a", treasury_supply=0), infiltrate())),
                   ["infiltration_upkeep"]),
        stage_case("浸透: 攻め落として中断", tweak(infil(), many(
            infiltrate(), camp("cmp-x", "fac_a", "per_a1", "reg_a1", "reg_b1", 300, 60, "occupying"))), ["fight"]),
        stage_case("浸透: 味方が占領して中断", ally_occupation(), ["fight"]),
        stage_case("浸透: 足場を失う", tweak(infil(), many(
            infiltrate(), third(neighbors=("reg_a1",)),
            camp("cmp-x", "fac_c", "per_c1", "reg_c1", "reg_a1", 300, 60, "occupying"))), ["reconcile_infiltrations"]),
        stage_case("浸透: 勢力が断絶", tweak(infil(), many(
            infiltrate(), upd("factions", "fac_a", heir_status="none", heirs=[]))), dies),
        stage_case("浸透: 工作員が使えない", tweak(infil(), infiltrate()), [
            # 通常の解決経路では工作員は出陣しないため、状態を直接書き換えて分岐を通す
            {"op": "patch", "path": ["persons", "per_a2", "minor"], "value": True}, "reconcile_infiltrations"]),
        stage_case("浸透: 独立で対象変更", tweak(infil(), many(infiltrate(progress=61), stats("per_b2", ambition=80, loyalty=10))),
                   [launch(defection(mode="independence", target=None))]),
        stage_case("浸透: 対象の断絶（死亡なし）", tweak(infil(), many(
            infiltrate(), upd("factions", "fac_b", head=None, status="regency", heir_status="none", heirs=[]),
            upd("persons", "per_b1", role="retainer"), upd("persons", "per_a2", subverted_by="fac_b"))), ["births"]),
        stage_case("浸透: 工作員は指揮できない", commander_conflict(False), [launch(infiltration(), invade_b1)]),
        stage_case("浸透: 代わりの指揮官", commander_conflict(True), [launch(infiltration(), invade_b1)]),
        stage_case("同盟と発覚の組合せ", tweak(threat(), many(
            stats("per_b1", intellect=100), stats("per_a1", intellect=10), stats("per_b2", loyalty=60))),
            [launch(alliance(), intrigue(score=80))]),
        # E4 で生まれた勢力の合戦にも同じ戦死規則が効く
        stage_case("戦死: 独立勢力の指揮官が敗死", tweak(defect_world(ambition=80), many(
            lambda w: [p["stats"].update(leadership=60, valor=60, intellect=60) for p in w["persons"].values()],
            upd("regions", "reg_b1", population=20000, mobilizable_troops=300, supply_stock=400),
            upd("regions", "reg_a1", terrain="hill", garrison=900))),
            [launch(defection(mode="independence", target=None)),
             {"op": "patch", "path": ["regions", "reg_b1", "mobilizable_troops"], "value": 300},
             launch(intent(300, 40, attacker="fac_ind_per_b2", commander="per_b2", origin="reg_b1",
                           target="reg_a1")), "fight"]),
    ]
    return cases


# ---------------------------------------------------------------- 系譜合成・直列化

def genealogy_cases():
    base = W3.pilot_e3_world(apply_doc=False)
    doc = json.loads((W3.PILOT_DIR / "genealogy.json").read_text(encoding="utf-8"))
    cases = [{"name": "pilot", "state": base, "doc": doc}, {"name": "空の doc", "state": W.ab_world(), "doc": {}}]
    person = next(iter(base["persons"]))
    birth = doc["births"][0]
    bad = {
        "未知の子": {"parentage": [{"child": "nobody"}]},
        "未知の父": {"parentage": [{"child": person, "father": "nobody"}]},
        "既存人物の追加": {"persons": [{"id": person, "add": {"faction": None, "stats": {}}}]},
        "追加先の勢力が不明": {"persons": [{"id": "new", "add": {"faction": "nobody", "stats": {}}}]},
        "未知の人物": {"persons": [{"id": "nobody"}]},
        "不正な生年月": {"persons": [{"id": person, "birth": [1550]}]},
        "未知の勢力": {"factions": [{"id": "nobody"}]},
        "未知の後継": {"factions": [{"id": "oda", "heirs": ["nobody"]}]},
        "未知の吸収先": {"factions": [{"id": "oda", "absorbers": ["nobody"]}]},
        "不正な heir_status": {"factions": [{"id": "oda", "heir_status": "maybe"}]},
        "不正な所属種別": {"memberships": [{"person": person, "house": "h", "kind": "other"}]},
        "未知の所属人物": {"memberships": [{"person": "nobody", "house": "h", "kind": "birth"}]},
        "未知の婚姻相手": {"unions": [{"a": person, "b": "nobody"}]},
        "出生予定の子が既存": {"births": [dict(birth, child=person)]},
        "出生の父が不明": {"births": [dict(birth, father="nobody")]},
        "家の不一致": {"factions": [{"id": "oda", "house": "house-oda"}], "births": [dict(birth, heir_to="oda")]},
        "window の要素数": {"births": [dict(birth, window=[[1560, 6]])]},
    }
    cases += [{"name": f"例外: {name}", "state": base, "doc": d} for name, d in bad.items()]
    return cases


# 日本語・制御文字（DEL を含む）・非 BMP・BMP 後半
NASTY = ["織田", "tab\t改行\n引用\"逆\\", "\x00\x01\b\f\r\x1f\x7f", "\U0001F600", "\U00020000", "～",
         "￿", " ", "", "10", "9"]


def hash_cases():
    world = W.ab_world()
    world["flags"] = {s: s for s in NASTY}
    world["relations"] = [{"between": [a, b], "kind": a} for a, b in zip(NASTY, reversed(NASTY))]
    world["regions"]["reg_1"]["neighbors"] = list(NASTY)
    world["lineage"] = {
        "parentage": {},
        "unions": [{"a": a, "b": b, "from": None, "to": 1} for a, b in zip(NASTY, reversed(NASTY))],
        "memberships": [member(s, house=s) for s in NASTY],
    }
    world["meta"] = {"name": "落とす", "comment": "落とす", "nested": [{"tuning_note": "落とす", "keep": True}]}
    no_relations = W.ab_world()
    del no_relations["relations"]
    return [{"name": "直列化", "state": world}, {"name": "relations なし", "state": no_relations},
            {"name": "pilot", "state": W3.pilot_e3_world()}]


def rng_samples():
    calls = [["decision", "fac_a:reg_2"], ["decision", "fac_a:reg_2"], ["battle", "cmp-13-織田-\U0001F600"],
             ["battle_casualty", "cmp_x:per_a1"]]
    samples = []
    for seed in (0, 7, -3, 2 ** 53 - 1):
        source = PurposeRNG(seed)
        for purpose, scope in calls:
            value, trace = source.roll(purpose, scope)
            key = f"{RNG_SALT}:{seed}:{purpose}:{scope}:{trace['seq']}"
            samples.append({"seed": seed, "purpose": purpose, "scope_id": scope, "seq": trace["seq"],
                            "key": key, "value": value})
    return samples


def browser_reference(cases):
    spec = next(c for c in cases if c["name"] == "pilot 介入なし seed7 amp500")
    engine = IncidentEngine(copy.deepcopy(spec["state"]), world_seed=spec["seed"], amplitude=spec["amplitude"],
                            interventions=spec["interventions"], config=IncidentConfig(**spec["config"]))
    engine.run(end=spec["end"])
    return {"case": spec["name"], "final_hash": canonical_state_hash(engine.state)}


def render():
    cases = e1_cases() + e3_cases() + pilot_cases() + e4_cases()
    line = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    rows = lambda items: "[\n" + ",\n".join(line(i) for i in items) + "\n]"
    fields = {
        "rule_version": line(RULE_VERSION),
        "rng_salt": line(RNG_SALT),
        "rng_key_format": line("{rng_salt}:{world_seed}:{purpose}:{scope_id}:{seq}"),
        "rng_samples": rows(rng_samples()),
        "browser": line(browser_reference(cases)),
        "runs": rows(cases),
        "stages": rows(stage_cases() + e4_stage_cases()),
        "genealogy": rows(genealogy_cases()),
        "hashes": rows(hash_cases()),
    }
    return "{\n" + ",\n".join(f"{line(k)}:{v}" for k, v in fields.items()) + "\n}\n"


def main():
    text = render()
    if "--check" in sys.argv[1:]:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            sys.exit(f"{OUT.relative_to(ROOT)} is stale: run python3 ui/scripts/gen_incident_fixtures.py")
        return
    OUT.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
