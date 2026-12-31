"""The region generator's checks must actually fail. Run: python test_regions.py"""
import unittest

from shapely.geometry import Point, box

import generate_regions as G

LAND = box(0, 0, 100, 40)


def table(regions=None, neutral=None, provinces=None):
    return {"provinces": provinces or {"a": {"01": ["x"]}, "b": {"01": ["y"]}}, "excluded": [], "exceptions": [],
            "regions": regions or {"a": {"provinces": ["a"]}}, "neutral": neutral or {"b": {"provinces": ["b"]}},
            "local_sites": {}}


KEYS = [("01", "x", ""), ("01", "y", "")]


class Assignment(unittest.TestCase):
    def test_complete_table_passes(self):
        self.assertEqual(G.assign(table(), KEYS), {"a": [KEYS[0]], "b": [KEYS[1]]})

    def test_duplicate_county(self):
        with self.assertRaisesRegex(ValueError, "assigned twice"):
            G.assign(table(provinces={"a": {"01": ["x"]}, "b": {"01": ["x", "y"]}}), KEYS)

    def test_missing_county(self):
        with self.assertRaisesRegex(ValueError, "Unassigned county"):
            G.assign(table(), [*KEYS, ("01", "z", "")])

    def test_unknown_county(self):
        with self.assertRaisesRegex(ValueError, "Unknown county"):
            G.assign(table(), KEYS[:1])

    def test_unit_in_two_areas(self):
        with self.assertRaisesRegex(ValueError, "two areas"):
            G.assign(table(neutral={"b": {"provinces": ["a", "b"]}}), KEYS)

    def test_unit_in_no_area(self):
        without_b = table()
        without_b["neutral"] = {}
        with self.assertRaisesRegex(ValueError, "no area"):
            G.assign(without_b, KEYS)


class Faces(unittest.TestCase):
    def test_gap_between_units_is_filled_and_borders_reach_the_coast(self):
        faces = G.fill_land([box(0, 0, 49.8, 40), box(50.2, 0, 100, 40)], LAND)
        G.check_coverage(faces, LAND)
        borders = G.shared_borders(["a", "b"], faces)
        G.check_continuity(borders, LAND)
        self.assertEqual(list(borders), [("a", "b")])

    def test_overlap(self):
        with self.assertRaisesRegex(ValueError, "coverage"):
            G.check_coverage([box(0, 0, 60, 40), box(40, 0, 100, 40)], LAND)

    def test_unfilled_land(self):
        with self.assertRaisesRegex(ValueError, "Unfilled"):
            G.check_coverage([box(0, 0, 50, 40), box(60, 0, 100, 40)], LAND)

    def test_narrow_gap_breaks_a_border(self):
        # A slit between a and b leaves the borders they share with c ending inland.
        faces = [box(0, 20, 49.8, 40), box(50, 20, 100, 40), box(0, 0, 100, 20)]
        with self.assertRaisesRegex(ValueError, "end inland"):
            G.check_continuity(G.shared_borders(["a", "b", "c"], faces), LAND)

    def test_short_contact(self):
        with self.assertRaisesRegex(ValueError, "Contact shorter"):
            G.shared_borders(["a", "b"], [box(0, 0, 10, 10), box(10, 9.5, 20, 20)])


class Sea(unittest.TestCase):
    def test_no_border_across_a_strait_narrower_than_the_widening(self):
        land = box(0, 0, 40, 40).union(box(44, 0, 84, 40))
        faces = [box(0, 0, 40, 40), box(44, 0, 84, 40)]
        self.assertEqual(G.shared_borders(["a", "b"], faces), {})
        wide = G.widen(faces, land)
        G.check_spill(wide, faces, land)
        self.assertLess(wide[0].intersection(wide[1]).area, 1e-6)
        self.assertGreater(wide[0].area, faces[0].area)

    def test_neighbour_without_a_region_keeps_its_coast(self):
        # The drawn coast reaches past both units; the neutral area b competes for the sea strip.
        land = box(0, 0, 100, 40)
        faces = G.fill_land([box(0, 0, 50, 39), box(50, 0, 100, 37)], land)
        wide = G.widen(faces, land)
        G.check_spill(wide, faces, land)
        self.assertFalse(wide[0].covers(Point(75, 42)))

    def test_spill_is_detected(self):
        faces = [box(0, 0, 50, 40), box(50, 0, 100, 40)]
        with self.assertRaisesRegex(ValueError, "spill"):
            G.check_spill([box(0, 0, 60, 40), faces[1]], faces, LAND)


class LocalSites(unittest.TestCase):
    def test_point_must_belong_to_its_assigned_division_not_just_the_province(self):
        grid = {"regions": {"a": {"parent": "ab"}, "b": {"parent": "ab"}},
                "neutral": {}, "local_sites": {"site": "a"}}
        sites = {"a": [35, 135], "b": [35, 136], "site": [35, 136]}
        project = lambda rid: G.project(Point(sites[rid][1], sites[rid][0]))
        faces = {rid: project(rid).buffer(2) for rid in ["a", "b"]}
        with self.assertRaisesRegex(ValueError, "Sites outside.*site"):
            G.check_sites(faces, grid, sites)
        grid["local_sites"]["site"] = "ab"
        G.check_sites(faces, grid, sites)


class Adjacency(unittest.TestCase):
    world = {"a": {"neighbors": ["c"]}, "b": {"neighbors": []}, "c": {"neighbors": ["a"]}}
    borders = {("a", "b"): G.shapely.LineString([(0, 0), (0, 5)])}
    recorded = {"min_shared_units": 1.0, "edge_without_contact": [{"a": "a", "b": "c"}],
                "contact_without_edge": [{"a": "a", "b": "b"}]}

    def test_recorded_differences_pass(self):
        G.check_adjacency(self.borders, ["a", "b", "c"], self.world, self.recorded)

    def test_unlisted_contact(self):
        with self.assertRaisesRegex(ValueError, "unlisted"):
            G.check_adjacency(self.borders, ["a", "b", "c"], self.world, {**self.recorded, "contact_without_edge": []})

    def test_vanished_contact(self):
        with self.assertRaisesRegex(ValueError, "vanished"):
            G.check_adjacency({}, ["a", "b", "c"], self.world, self.recorded)


if __name__ == "__main__":
    unittest.main()
