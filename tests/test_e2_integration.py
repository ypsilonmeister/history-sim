"""E2 統合: 接続・対照変換・4軸ゲート・フィッティング。"""
import ast
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from engine.incident import IncidentConfig, IncidentEngine, canonical_state_hash, processes
from engine.integration import (anonymized_world, evaluate_four_axes, fit_parameters,
                                load_naming_eval_cases, run_with_naming, time_shifted_world)
from engine.integration.reference_facts import (checkpoint_scores, series_alignment,
                                                validate_reference)
from engine.integration.transforms import restore_ids, restore_months, strip_display
from engine.naming import Namer, build_registry, load_registry
from engine.naming.loader import DEFAULT_PATTERN_PATH
from tests.fixtures import e1_worlds
from tests.fixtures import e2_integration_worlds as F
from tests.fixtures import e3_worlds

ROOT = Path(__file__).resolve().parents[1]
EXACT_SEED = (23, 80)  # (seed, amplitude): 義元が最初の合戦で戦死する


class Okehazama(unittest.TestCase):
    def test_amplitude_zero_reproduces_exact_death_and_succession(self):
        result = run_with_naming(F.world())
        diagnostic = result.diagnostics[F.OKE]
        self.assertEqual("exact", diagnostic.best_status)
        self.assertEqual((), diagnostic.failed_predicates)
        self.assertEqual("imagawa-ujizane", result.state["factions"]["imagawa"]["head"])

    def test_exact_with_death_and_succession(self):
        seed, amplitude = EXACT_SEED
        result = run_with_naming(F.world(), world_seed=seed, amplitude=amplitude)
        self.assertEqual("exact", result.diagnostics[F.OKE].best_status)
        self.assertEqual((), result.diagnostics[F.OKE].failed_predicates)
        self.assertEqual("imagawa-ujizane", result.state["factions"]["imagawa"]["head"])

    def test_defeat_records_the_outcome_predicate(self):
        result = run_with_naming(F.world(), interventions=F.weaken("oda-nobunaga"))
        diagnostic = result.diagnostics[F.OKE]
        self.assertEqual("partial", diagnostic.best_status)
        failed = {d["predicate_id"]: d for d in diagnostic.failed_predicates}
        self.assertIn("p_battle_outcome", failed)
        self.assertEqual("violated", failed["p_battle_outcome"]["verdict"])
        self.assertIn("p_yoshimoto_battle_death", failed)
        self.assertEqual("violated", failed["p_yoshimoto_battle_death"]["verdict"])
        self.assertTrue(failed["p_yoshimoto_battle_death"]["detail"])

    def test_no_invasion_records_decision_log(self):
        result = run_with_naming(F.world(), interventions=F.no_imagawa_troops(), end=F.MAY + 1)
        diagnostic = result.diagnostics[F.OKE]
        self.assertIn(diagnostic.best_status, (None, "non_match"))
        self.assertIn("imagawa:", diagnostic.note)

    def test_all_non_match_candidates_still_get_a_note(self):
        data = json.loads(Path(DEFAULT_PATTERN_PATH).read_text(encoding="utf-8"))
        next(p for p in data["patterns"][0]["predicates"]
             if p["id"] == "p_attacker_faction")["params"]["equals"] = "saito"
        diagnostic = run_with_naming(F.world(), registry=build_registry(data)).diagnostics[F.OKE]
        self.assertEqual("non_match", diagnostic.best_status)
        self.assertGreater(diagnostic.candidate_count, 0)
        self.assertIn("month 18725", diagnostic.note)


class Connection(unittest.TestCase):
    def test_t01_non_interference(self):
        base = run_with_naming(F.world(), world_seed=3, amplitude=40, enable_naming=False)
        data = json.loads(Path(DEFAULT_PATTERN_PATH).read_text(encoding="utf-8"))
        data["patterns"][0]["display_name"] = "別名"
        for registry in (load_registry(), build_registry({"patterns": []}), build_registry(data)):
            other = run_with_naming(F.world(), world_seed=3, amplitude=40, registry=registry)
            self.assertEqual((base.state_hashes, base.chronicle, base.rng_counters),
                             (other.state_hashes, other.chronicle, other.rng_counters))
        engine = IncidentEngine(F.world(), world_seed=3, amplitude=40)
        engine.run()
        self.assertEqual(engine.chronicle, base.chronicle)

    def test_namer_does_not_mutate_inputs(self):
        original = Namer.evaluate

        def checked(namer, incidents, world_ref, registry=None):
            before = repr((incidents, world_ref))
            report = original(namer, incidents, world_ref, registry)
            self.assertEqual(before, repr((incidents, world_ref)))
            return report

        with mock.patch.object(Namer, "evaluate", checked):
            run_with_naming(F.world(), world_seed=EXACT_SEED[0], amplitude=EXACT_SEED[1])

    def test_invariant_violation_is_recorded_and_not_named(self):
        def broken(ctx):
            next(iter(ctx.state["regions"].values()))["garrison"] = -1

        with mock.patch.object(processes, "resolve_campaigns_and_battles", broken):
            result = run_with_naming(F.world(), catch_invariant_errors=True)
            self.assertTrue(result.aborted_on_invariant_violation)
            self.assertIsNone(result.naming_report)
            self.assertEqual({}, dict(result.diagnostics))
            self.assertEqual(F.MAY, result.invariant_violations[0]["month"])
            report = evaluate_four_axes(F.world(), F.reference(), classification_cases=F.cases(),
                                        seeds=[0], amplitudes=[0])
            self.assertEqual(1, report["world"]["invariant_violation_count"])
            self.assertEqual(0, report["generation"]["by_amplitude"]["0"]["scored_runs"])
            fit = fit_parameters(F.world(), F.reference(), train_seeds=[0], eval_seeds=[1],
                                 amplitudes=[0], search_space={"INVASION_THRESHOLD": [120]})
            self.assertTrue(fit["best"]["train"]["disqualified"])
            self.assertIsNone(fit["best"]["train"]["score"])
            json.dumps(fit, allow_nan=False)

    def test_new_config_defaults_match_previous_constants(self):
        cfg = IncidentConfig()
        self.assertEqual((40, 30, 30, 110, 650, 75, 140, 500), (
            cfg.LEADER_WEIGHT_AMBITION, cfg.LEADER_WEIGHT_LEADERSHIP, cfg.LEADER_WEIGHT_INTELLECT,
            cfg.BATTLE_DECISIVE_RATIO_PERCENT, cfg.COMMANDER_DEATH_RISK,
            cfg.HOME_REFUGE_PERCENT, cfg.NO_ROUTE_RISK_PERCENT, cfg.CASUALTY_JITTER_DIVISOR))


def rich_world():
    """系譜・出生・吸収先・事前配置の作戦を持つ世界（対照変換の網羅用）。"""
    world = e3_worlds.lineage_ab_world()
    world["factions"]["fac_a"]["absorbers"] = ["fac_b"]
    world["factions"]["fac_b"]["extinct_month"] = None
    world["births"] = {"per_a_child": e3_worlds.birth_spec(
        "per_a1", "per_a_wife", "house_a", (e3_worlds.START + 3, e3_worlds.START + 5), "fac_a")}
    world["persons"]["per_a1"]["birth_month"] = e3_worlds.START - 360
    e1_worlds.add_campaign(world, "pre-placed", attacker="fac_a", commander="per_a2",
                           origin="reg_1", target="reg_2", troops=400, supply=100, phase="occupying")
    return world


class Controls(unittest.TestCase):
    def _strings(self, value):
        if isinstance(value, dict):
            for k, v in value.items():
                yield k
                yield from self._strings(v)
        elif isinstance(value, list):
            for v in value:
                yield from self._strings(v)
        elif isinstance(value, str):
            yield value

    def _check(self, world, interventions):
        anonymous, maps, converted = anonymized_world(world, interventions)
        originals = {old for table in maps.values() for old in table}
        for text in self._strings([anonymous, converted]):
            self.assertNotIn(text, originals)
        for table in maps.values():
            ordered = [table[k] for k in sorted(table)]
            self.assertEqual(sorted(ordered), ordered)

        shifted, moved_iv = time_shifted_world(world, 100, interventions)
        base = run_with_naming(world, interventions=interventions, enable_naming=False)
        anon = run_with_naming(anonymous, interventions=converted, enable_naming=False)
        moved = run_with_naming(shifted, interventions=moved_iv, enable_naming=False)
        self.assertEqual(base.chronicle, restore_ids(anon.chronicle, maps))
        self.assertEqual(base.chronicle, restore_months(moved.chronicle))
        expected = strip_display(base.state)
        expected.pop("meta")
        for state in (restore_ids(strip_display(anon.state), maps),
                      restore_months(strip_display(moved.state))):
            state.pop("meta")
            self.assertEqual(expected, state)

    def test_okehazama_with_succession(self):
        self._check(F.world(), [{"month_index": F.MAY + 1, "kind": "kill_person",
                                 "person_id": "imagawa-yoshimoto"}])

    def test_lineage_births_and_campaigns(self):
        world = rich_world()
        self._check(world, [{"month_index": e3_worlds.START + 6, "kind": "kill_person",
                             "person_id": "per_a1"}])
        shifted, _ = time_shifted_world(world, 100)
        self.assertEqual(1, shifted["regions"]["reg_2"]["occupation_months"])
        self.assertEqual(world["births"]["per_a_child"]["window"][0] + 1200,
                         shifted["births"]["per_a_child"]["window"][0])
        self.assertEqual(world["lineage"]["unions"][0]["from"] + 1200,
                         shifted["lineage"]["unions"][0]["from"])


class Gates(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = evaluate_four_axes(F.world(), F.reference(), classification_cases=F.cases(),
                                        seeds=range(4), amplitudes=[0, 40])

    def test_four_axes_are_reported(self):
        r = self.report
        gate = r["generation"]["amplitude_zero_exact_gate"]
        self.assertTrue(gate["passed"])
        self.assertEqual("振幅0で全パターンが exact", gate["reason"])
        self.assertEqual({"0", "40"}, set(r["generation"]["by_amplitude"]))
        self.assertEqual(1.0, r["generation"]["by_amplitude"]["0"]["naming"]["exact_rate"])
        self.assertEqual(0.0, r["generation"]["by_amplitude"]["0"]["naming"]["partial_rate"])
        self.assertEqual(0, r["classification"]["misclassified"])
        self.assertEqual([], r["classification"]["resolution_mismatches"])
        self.assertTrue(all(r["classification"]["categories"].values()))
        self.assertEqual(0, r["world"]["invariant_violation_count"])
        cf = r["world"]["counterfactual"]
        self.assertTrue(cf["immediate_state_diff_ok"])
        self.assertTrue(cf["secondary_effect_ok"])
        self.assertTrue(cf["passed"])
        self.assertTrue(r["world"]["anonymous_control_amp0_identical"])
        self.assertTrue(r["world"]["time_shift_amp0_identical"])
        self.assertEqual({True}, set(r["determinism"].values()))
        json.dumps(r, allow_nan=False)

    def test_eval_cases_survive_json_round_trip(self):
        raw = json.loads(F.CASES_PATH.read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cases.json"
            path.write_text(json.dumps(json.loads(json.dumps(raw))), encoding="utf-8")
            cases = load_naming_eval_cases(path)
            for case in cases:
                for name in ("pre_state_snapshots", "post_state_snapshots"):
                    for key in case["world_ref"].get(name, {}).get("by_month", {}):
                        self.assertIsInstance(key, int)
            raw["cases"][0]["world_ref"]["pre_state_snapshots"]["by_month"] = {"may": {}}
            path.write_text(json.dumps(raw), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_naming_eval_cases(path)

    def test_dependency_boundaries(self):
        def imports(path):
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if isinstance(node, ast.Import):
                    yield from (a.name for a in node.names)
                elif isinstance(node, ast.ImportFrom):
                    yield node.module or ""
                    yield from (a.name for a in node.names)

        package = ROOT / "engine" / "integration"
        for path in package.glob("*.py"):
            self.assertFalse([m for m in imports(path) if m.split(".")[0] == "tests"], path)
        self.assertFalse([m for m in imports(package / "reference_facts.py")
                          if re.search("naming|incident|runner", m)])


class Fitting(unittest.TestCase):
    SPACE = {"INVASION_THRESHOLD": [120, 140], "COMMANDER_DEATH_RISK": [600, 700]}

    def fit(self, **kwargs):
        options = dict(train_seeds=[0, 1], eval_seeds=[100, 101], amplitudes=[0, 40],
                       search_space=self.SPACE)
        options.update(kwargs)
        return fit_parameters(F.world(), F.reference(), **options)

    def test_deterministic_report_with_full_sensitivity(self):
        report = self.fit()
        self.assertEqual(report, self.fit())
        self.assertEqual(0.0, report["weights"]["naming"])
        self.assertEqual([], report["warnings"])
        self.assertEqual({k: [r["value"] for r in v] for k, v in report["sensitivity"].items()},
                         self.SPACE)
        self.assertTrue(report["interpretation"])
        self.assertIsNotNone(report["overfit_gap"])
        json.dumps(report, allow_nan=False)

    def test_baseline_best_still_has_an_explanation(self):
        report = self.fit(search_space={"LEADER_WEIGHT_AMBITION": [40]})
        text = "".join(report["interpretation"])
        self.assertIn("LEADER_WEIGHT_AMBITION", text)
        self.assertIn("ベースラインが最高", text)

    def test_grid_and_naming_weight_warning(self):
        report = self.fit(mode="grid", weights={"naming": 0.1})
        self.assertEqual(4, len(report["history"]))
        self.assertIn("§11-12", report["warnings"][0])
        self.assertIn(report["warnings"][0], report["unverified_scope"])

    def test_rejects_bad_input(self):
        for kwargs in ({"eval_seeds": [1, 100]}, {"search_space": {"ADULT_AGE": [15]}}):
            with self.assertRaises(ValueError):
                self.fit(**kwargs)

    def test_event_checks_are_never_scored(self):
        reference = F.reference()
        result = run_with_naming(F.world(), enable_naming=False)
        scores = checkpoint_scores(result, reference)
        state_ids = [i["id"] for i in reference["historical_series"]
                     if i["scored_in_fitting"] and i["id"] in scores]
        self.assertAlmostEqual(sum(scores[i] for i in state_ids) / len(state_ids),
                               series_alignment(result, reference))
        self.assertNotIn("mino_held_by_saito", scores)
        for kind in ("battle_in_region", "person_alive"):
            broken = F.reference()
            next(i for i in broken["historical_series"]
                 if i["check_type"] == kind)["scored_in_fitting"] = True
            with self.assertRaises(ValueError):
                validate_reference(broken)


if __name__ == "__main__":
    unittest.main()
