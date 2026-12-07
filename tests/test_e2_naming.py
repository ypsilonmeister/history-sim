"""E2a 命名器の受入試験（W-125 §10 の T01・T07）。"""
import ast
import copy
import json
import unittest
from pathlib import Path

from engine.core import month_index
from engine.incident.engine import IncidentEngine
from engine.incident.state import FRIENDLY_KINDS, canonical_state_hash
from engine.naming import (Namer, PatternValidationError, build_registry, evaluate_classification,
                           load_registry)
from engine.naming.predicates import FRIENDLY_RELATION_KINDS
from tests.fixtures.e1_worlds import START, ab_world
from tests.fixtures.e2_naming_fixtures import (BY_ID, CASES, MAY, OKE, TWIN, battle, death,
                                               registry_data, world)

ROOT = Path(__file__).resolve().parents[1]


def run_case(c):
    return Namer(c["registry"]).evaluate(c["incidents"], c["world"])


def find(report, primary="b1", pattern=OKE):
    return next(m for m in report.matches
                if m.primary_incident_id == primary and m.pattern_id == pattern)


def judged(match, predicate_id):
    return next(r for r in match.evidence if r.predicate_id == predicate_id)


def missing(match):
    return {m.field for m in match.missing_info}


def diff_ids(match):
    return {d.predicate_id for d in match.diffs}


def check(incidents, world_ref=None, registry=None):
    return find(Namer(registry).evaluate(incidents, world() if world_ref is None else world_ref))


class T07Classification(unittest.TestCase):
    def test_all_fixtures_match_labels(self):
        labels = []
        for c in CASES:
            with self.subTest(case=c["id"]):
                before = copy.deepcopy((c["incidents"], c["world"]))
                report = run_case(c)
                actual = {(m.pattern_id, m.primary_incident_id): (m.status, m.resolution_state)
                          for m in report.matches}
                self.assertEqual(actual, c["expected"])
                self.assertEqual((c["incidents"], c["world"]), before)
                self.assertEqual(report, run_case(c))
                self.assertTrue(report.unverified_scope)
                for m in report.matches:
                    labels.append((f"{c['id']}:{m.match_id}", c["expected"]
                                   [(m.pattern_id, m.primary_incident_id)][0], m.status))
                    self.assertTrue(m.evidence)
                    self.assertTrue(all(r.expected is not None for r in m.evidence))
                    self.assertEqual(bool(m.diffs), m.status == "partial")
                    if m.status == "indeterminate":
                        self.assertTrue(m.missing_info)
        result = evaluate_classification(labels)
        self.assertEqual(result["misclassified"], ())
        self.assertEqual((result["exact"]["fp"], result["exact"]["fn"]), (0, 0))
        self.assertEqual((result["exact"]["precision"], result["exact"]["recall"]), (1.0, 1.0))
        self.assertTrue(all(sum(row.values()) for row in result["confusion"].values()))

    def test_fixture_ids_cover_design_table(self):
        ids = {c["id"].split("-")[0] for c in CASES}
        expected = {f"F{n:02d}" for n in range(1, 17)} - {"F15"}
        expected |= {"F04b", "F09b", "F11b", "F11c", "F11d", "F12b", "F12c", "F14b", "F14c",
                     "F15a", "F15b", "F15c", "F15d", "F15e"}
        self.assertEqual(ids, expected)

    def test_exact_keeps_confidences_and_ids_separate(self):
        m = check([battle(), death()])
        self.assertEqual((m.pattern_id, m.pattern_version, m.display_name), (OKE, "0.1", "桶狭間の戦い"))
        self.assertEqual(m.match_confidence, 1.0)
        self.assertEqual((m.source_confidence.evidence_type, m.source_confidence.claims_ref),
                         ("official_secondary", ("E1",)))
        self.assertTrue(m.is_composite)
        self.assertEqual(m.candidate_incident_ids, ("b1", "d1"))

    def test_differences_are_explained(self):
        m = find(run_case(BY_ID["F04b"]))
        self.assertEqual(diff_ids(m), {"p_battle_outcome", "p_yoshimoto_battle_death"})
        self.assertEqual((m.match_confidence, m.display_name), (0.8, "桶狭間の戦いに相当する出来事"))
        self.assertEqual(judged(m, "p_yoshimoto_battle_death").detail,
                         "confirmed_alive_through_observation_window")
        self.assertIn("assassination", judged(find(run_case(BY_ID["F05"])),
                                              "p_yoshimoto_battle_death").detail)
        self.assertEqual(diff_ids(find(run_case(BY_ID["F09"]))), {"p_location"})
        self.assertEqual(diff_ids(find(run_case(BY_ID["F14b"]))), {"p_yoshimoto_battle_death"})

    def test_missing_fields_are_recorded(self):
        expected = {
            "F09b-unknown-region": "unknown_region:terra-incognita",
            "F09b-no-neighbors": "region_neighbors:mikawa",
            "F11": "person_death_status:imagawa-yoshimoto",
            "F11b": "observation_window_incomplete",
            "F11c-none": "causal_links:d1",
            "F11c-no-key": "causal_links:d1",
            "F11c-dangling": "dangling_causal_link:inc-not-in-log",
            "F11d": "roles.person:d1",
            "F12-none": "month_index:b1",
            "F12-unknown": "month_precision:b1",
            "F12b-none": "month_index:d1",
            "F12b-unknown": "month_precision:d1",
            "F12c": "month_precision:b1",
            "F13": "pre_state.relations",
        }
        for case_id, field in expected.items():
            with self.subTest(case=case_id):
                self.assertIn(field, missing(find(run_case(BY_ID[case_id]))))
        scope = run_case(BY_ID["F13"]).unverified_scope
        self.assertTrue(any("pre_state_snapshots" in line for line in scope))

    def test_window_months_follow_engine_calendar(self):
        self.assertEqual(month_index(1560, 5), MAY)
        window = next(p for p in load_registry().patterns[0].predicates
                      if p.predicate_id == "p_time_window").params
        self.assertEqual((window["start_month_index"], window["end_month_index"]),
                         (month_index(1560, 4), month_index(1560, 6)))
        date = judged(find(run_case(BY_ID["F07-before"])), "p_time_window").observed["date"]
        self.assertEqual((date["original"], date["precision"]), ("永禄3年", "month"))

    def test_conflict_records(self):
        expected = {
            "F14c": ("exact_vs_partial", "exact_beats_partial", "b2"),
            "F15a-same-pattern": ("exact_vs_partial", "exact_beats_partial", "b1"),
            "F15a-same-candidate": ("exact_vs_partial", "exact_beats_partial", "b1"),
            "F15b": ("multi_pattern_same_candidate", "defer_on_tie", None),
            "F15c-exact": ("multi_candidate_same_pattern", "defer_on_tie", None),
            "F15c-partial-gap": ("multi_candidate_same_pattern", "higher_match_confidence", "b1"),
            "F15c-partial-tie": ("multi_candidate_same_pattern", "defer_on_tie", None),
            "F15d-three": ("multi_candidate_same_pattern", "defer_on_tie", None),
            "F15d-overlap": ("multi_candidate_same_pattern", "defer_on_tie", None),
        }
        for case_id, (kind, policy, winner) in expected.items():
            with self.subTest(case=case_id):
                report = run_case(BY_ID[case_id])
                (conflict,) = report.conflicts
                self.assertEqual((conflict.conflict_type, conflict.resolution_policy), (kind, policy))
                if winner is None:
                    self.assertIsNone(conflict.winner_match_id)
                    self.assertEqual(report.incident_annotations, {})
                else:
                    self.assertEqual(conflict.winner_match_id, find(report, winner).match_id)
                    self.assertIn(conflict.winner_match_id, report.incident_annotations[winner])
        self.assertEqual([m.match_confidence for m in run_case(BY_ID["F15d-three"]).matches],
                         [0.9, 0.9, 0.8])
        self.assertEqual(run_case(BY_ID["F15d-disjoint"]).conflicts, ())

    def test_weaker_cross_match_does_not_bridge_independent_matches(self):
        b1, b2, b1_twin, b2_twin = ("b1", OKE), ("b2", OKE), ("b1", TWIN), ("b2", TWIN)
        exact = ("exact_vs_partial", "exact_beats_partial")
        gap = ("multi_candidate_same_pattern", "higher_match_confidence")
        expected = {
            # case: (注釈されるインシデント, {勝者: (種類と方針, 直接の敗者)})
            "F15e-bridged-exact": (
                {"b1", "d1", "b2", "d2"},
                {b1: (exact, [b2, b1_twin]), b2_twin: (exact, [b2, b1_twin])}),
            "F15e-bridged-partial": (
                {"b1", "d1", "b2"},
                {b1: (exact, [b1_twin]), b2_twin: (gap, [b1_twin])}),
        }
        for case_id, (annotated, records) in expected.items():
            with self.subTest(case=case_id):
                report = run_case(BY_ID[case_id])

                def match_id(key):
                    return find(report, *key).match_id

                self.assertEqual(set(report.incident_annotations), annotated)
                self.assertEqual(
                    {c.winner_match_id: ((c.conflict_type, c.resolution_policy), set(c.match_ids))
                     for c in report.conflicts},
                    {match_id(w): (kind, {match_id(k) for k in [w, *losers]})
                     for w, (kind, losers) in records.items()})

    def test_result_does_not_depend_on_input_order(self):
        for c in CASES:
            with self.subTest(case=c["id"]):
                reordered = dict(c, incidents=list(reversed(c["incidents"])))
                a, b = run_case(c), run_case(reordered)
                self.assertEqual((a.matches, a.conflicts), (b.matches, b.conflicts))

    def test_zero_denominator_is_undefined(self):
        result = evaluate_classification([("x", "non_match", "non_match")])
        self.assertEqual((result["exact"]["precision"], result["exact"]["recall"]),
                         ("undefined", "undefined"))


class PredicateBoundaries(unittest.TestCase):
    def test_empty_causal_links_means_no_cause(self):
        m = check([battle(), death(cause=[])])
        self.assertEqual((m.status, diff_ids(m)), ("partial", {"p_yoshimoto_battle_death"}))

    def test_death_after_chain_window_is_violated(self):
        m = check([battle(), death(month=MAY + 3)])
        self.assertEqual((m.status, m.is_composite), ("partial", False))

    def test_unnamed_death_with_broken_link_is_not_survival(self):
        m = check([battle(), death(person=None, cause=None)])
        self.assertEqual(m.status, "indeterminate")
        self.assertTrue({"roles.person:d1", "causal_links:d1"} <= missing(m))

    def test_incomplete_death_records_are_not_survival(self):
        w = world()
        w["observation"]["death_records_complete"] = False
        m = check([battle()], w)
        self.assertEqual(m.status, "indeterminate")
        self.assertIn("observation_window_incomplete", missing(m))

    def test_post_state_snapshot_confirms_survival(self):
        w = world(through=MAY)
        w["post_state_snapshots"] = {"by_month": {MAY + 2: {"persons": {"yoshimoto": {"alive": True}}}}}
        self.assertEqual(judged(check([battle()], w), "p_yoshimoto_battle_death").detail,
                         "confirmed_alive_in_post_state_snapshot")

    def test_whole_year_inside_or_outside_window(self):
        year = {"precision": "year", "year": 1559}
        self.assertEqual(check([battle(date=year)]).status, "non_match")
        data = registry_data()
        next(p for p in data["patterns"][0]["predicates"] if p["id"] == "p_time_window")["params"] = {
            "start_month_index": 18721, "end_month_index": 18732}
        m = check([battle(date={"precision": "year", "year": 1560})], registry=build_registry(data))
        self.assertEqual(judged(m, "p_time_window").verdict, "satisfied")

    def test_year_precision_does_not_use_month_snapshot(self):
        w = world()
        w["pre_state_snapshots"] = {"by_month": {MAY: w["pre_state_snapshots"]["by_incident"]["b1"]}}
        self.assertEqual(judged(check([battle()], w), "p_pre_state").verdict, "satisfied")
        m = check([battle(date={"precision": "year", "year": 1560})], w)
        self.assertEqual(judged(m, "p_pre_state").verdict, "indeterminate")

    def test_friendly_relation_violates_pre_state(self):
        self.assertEqual(FRIENDLY_RELATION_KINDS, set(FRIENDLY_KINDS) | {"peace"})
        w = world()
        w["pre_state_snapshots"]["by_incident"]["b1"]["relations"][0]["kind"] = "truce"
        self.assertEqual(judged(check([battle(), death()], w), "p_pre_state").verdict, "violated")

    def test_missing_defender_is_indeterminate(self):
        self.assertEqual(check([battle(defender=None)]).status, "indeterminate")

    def test_duplicate_incident_id_is_rejected(self):
        with self.assertRaises(ValueError):
            Namer().evaluate([battle(), battle()], world())

    def test_loader_rejects_unsafe_core(self):
        for mutate in (
            lambda preds: [p.update(partial_core=False) for p in preds],
            lambda preds: preds[0].update(exact_required=False),
            lambda preds: preds[0].update(category="unknown"),
        ):
            data = registry_data()
            mutate(data["patterns"][0]["predicates"])
            with self.assertRaises(PatternValidationError):
                build_registry(data)


def t01_registry(display_name="試験会戦", empty=False):
    """人工世界 ab_world で実際に一致する試験用パターン。"""
    if empty:
        return build_registry({"patterns": []})
    data = registry_data()
    pattern = data["patterns"][0]
    pattern.update(pattern_id=TWIN, display_name=display_name,
                   partial_display_template=display_name + "に相当する出来事")
    params = {
        "p_attacker_faction": {"role": "attacker", "entity": "factions", "equals": "fac_a"},
        "p_defender_faction": {"role": "defender", "entity": "factions", "equals": "fac_b"},
        "p_time_window": {"start_month_index": START, "end_month_index": START + 3},
        "p_location": {"exact_regions": ["reg_2"], "allow_neighbor_hops": 1},
        "p_attacker_leader": {"role": "attacker_commander", "entity": "persons", "equals": "per_a1"},
        "p_defender_leader": {"role": "defender_commander", "entity": "persons", "equals": "per_b1"},
        "p_yoshimoto_battle_death": {"type": "causal_person_death", "target_person": "per_b1",
                                     "allowed_reasons": ["battle", "wipeout"]},
        "p_pre_state": {"persons_alive": ["per_a1", "per_b1"],
                        "relation_not_friendly": [["fac_a", "fac_b"]]},
    }
    for predicate in pattern["predicates"]:
        predicate["params"] = params.get(predicate["id"], predicate["params"])
    return build_registry(data)


class T01NonInterference(unittest.TestCase):
    MONTHS = 4

    def run_world(self, registry):
        engine = IncidentEngine(ab_world(), world_seed=7, amplitude=100)
        namer = None if registry is None else Namer(registry)
        pre, hashes, reports = {}, [], []
        for idx in range(START, START + self.MONTHS):
            pre[idx] = copy.deepcopy({k: engine.state[k] for k in ("persons", "relations", "regions")})
            engine.step_month(idx)
            if namer is not None:
                world_ref = {
                    "regions": engine.state["regions"], "persons": engine.state["persons"],
                    "relations": engine.state["relations"], "pre_state_snapshots": {"by_month": pre},
                    "observation": {"observed_through_month": idx},
                }
                before = copy.deepcopy((engine.chronicle, engine.state, world_ref))
                reports.append(namer.evaluate(engine.chronicle, world_ref))
                self.assertEqual((engine.chronicle, engine.state, world_ref), before)
            hashes.append(canonical_state_hash(engine.state))
        chronicle = json.dumps(engine.chronicle, sort_keys=True, ensure_ascii=False)
        return (hashes, chronicle, copy.deepcopy(engine.rng_counters)), reports

    def test_naming_layer_does_not_change_the_world(self):
        off, _ = self.run_world(None)
        on, named = self.run_world(t01_registry())
        removed, empty = self.run_world(t01_registry(empty=True))
        renamed, other = self.run_world(t01_registry("別の呼び名"))
        self.assertEqual(off, on)
        self.assertEqual(off, removed)
        self.assertEqual(off, renamed)

        def hits(report):
            return [m for m in report.matches if m.status in ("exact", "partial")]

        self.assertTrue(hits(named[-1]) and hits(other[-1]))
        self.assertTrue(all(not r.matches for r in empty))

        def summary(report):
            return [(m.pattern_id, m.match_id, m.status, m.match_confidence) for m in report.matches]

        for a, b in zip(named, other):
            self.assertEqual(summary(a), summary(b))
        self.assertNotEqual([m.display_name for m in hits(named[-1])],
                            [m.display_name for m in hits(other[-1])])


class Decoupling(unittest.TestCase):
    def imports(self, package):
        for path in sorted((ROOT / "engine" / package).glob("*.py")):
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if isinstance(node, ast.Import):
                    yield from (a.name for a in node.names)
                elif isinstance(node, ast.ImportFrom):
                    yield node.module or ""
                    yield from (a.name for a in node.names)

    def test_no_dependency_between_generator_and_namer(self):
        self.assertFalse([m for m in self.imports("incident") if "naming" in m])
        self.assertFalse([m for m in self.imports("naming") if "incident" in m or "core" == m])


if __name__ == "__main__":
    unittest.main()
