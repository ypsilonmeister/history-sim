import runpy
import sys
import unittest
from pathlib import Path

from shapely.geometry import box

scripts = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(scripts))
generator = runpy.run_path(str(scripts / "generate-chubu-map.py"))
check_adjacency = generator["check_adjacency"]


class SharedEdgesTest(unittest.TestCase):
    def test_shared_edge(self):
        check_adjacency({"a": box(0, 0, 1, 1), "b": box(1, 0, 2, 1)}, {("a", "b")})

    def test_unexpected_edge(self):
        with self.assertRaisesRegex(ValueError, "extra=.*'a', 'b'"):
            check_adjacency({"a": box(0, 0, 1, 1), "b": box(1, 0, 2, 1)}, set())

    def test_missing_edge(self):
        with self.assertRaisesRegex(ValueError, "missing=.*'a', 'b'"):
            check_adjacency({"a": box(0, 0, 1, 1), "b": box(1.1, 0, 2, 1)}, {("a", "b")})

    def test_point_contact_is_not_an_edge(self):
        check_adjacency({"a": box(0, 0, 1, 1), "b": box(1, 1, 2, 2)}, set())


if __name__ == "__main__":
    unittest.main()
