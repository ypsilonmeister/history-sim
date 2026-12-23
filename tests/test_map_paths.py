"""地図パスの相対座標化（scripts/map/svg_paths.py）。標準ライブラリだけで動く。"""
import re
import sys
import unittest
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/map"))
from svg_paths import relative  # noqa: E402


def decode(path):
    """相対パスを (座標列, 閉じるか) の列に戻す。"""
    result = []
    for head, tail, close in re.findall(r"M([^l]+)l([^Mz]+)(z?)", path):
        numbers = [Decimal(n) for n in re.findall(r"-?(?:\d+(?:\.\d+)?|\.\d+)", f"{head} {tail}")]
        x, y = numbers[:2]
        points = [(x, y)]
        for dx, dy in zip(numbers[2::2], numbers[3::2]):
            x, y = x + dx, y + dy
            points.append((x, y))
        result.append((points, bool(close)))
    return result


def points(*rows):
    return [(Decimal(x), Decimal(y)) for x, y in rows]


class RelativePathTest(unittest.TestCase):
    def test_round_trip_of_multiple_subpaths_and_open_lines(self):
        source = "M-49.5 478.7L-49.5 487.5L-44.8 489.6ZM10.0 0.5L9.5 0.0L9.5 -0.5M1.0 2.0L3.0 4.0"
        self.assertEqual(decode(relative(source)), [
            (points(("-49.5", "478.7"), ("-49.5", "487.5"), ("-44.8", "489.6")), True),
            (points(("10", "0.5"), ("9.5", "0"), ("9.5", "-0.5")), False),
            (points(("1", "2"), ("3", "4")), False),
        ])

    def test_numbers_are_shortened(self):
        self.assertEqual(relative("M10.0 0.5L9.5 0.0L9.5 -0.5Z"), "M10 .5l-.5-.5 0-.5z")
        self.assertEqual(relative("M-0.0 -0.5L0.0 1.0"), "M0-.5l0 1.5")
        self.assertEqual(relative(""), "")

    def test_rejects_unexpected_input(self):
        for source in ("M0.0 0.0C1.0 1.0 2.0 2.0 3.0 3.0", "M0.0 0.0l1.0 1.0", "M0.05 0.0L1.0 1.0",
                       "M0.0 0.0", "M0.0 0.0L1.0 1.0ZM2.0 2.0Z", "L1.0 1.0"):
            with self.subTest(source=source), self.assertRaises(ValueError):
                relative(source)


if __name__ == "__main__":
    unittest.main()
