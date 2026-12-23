"""Build the nationwide physical SVG layers from pinned local inputs."""
import argparse
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from rasterio.transform import Affine
from shapely import union_all
from shapely.geometry import Point, shape

from national_inputs import ARC_MINUTE, CONFIG, HERE, ROOT, sha

sys.path.insert(0, str(HERE.parent))
from geometry import GRID, project as project_geometry, reduced, relief_faces, svg
from svg_paths import relative


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def project(geometry):
    return project_geometry(geometry, CONFIG)


def generate(inputs, output):
    manifest = read(HERE / "manifest.json")
    for filename, digest in manifest["inputs"].items():
        if sha(inputs / filename) != digest:
            raise ValueError(f"SHA-256 mismatch: {filename}")
    land = reduced(union_all([project(shape(row)) for row in read(inputs / "land.json")]), 0.75)
    for id, (lat, lon) in read(ROOT / "data/national/map_sites.json").items():
        if not land.covers(project(Point(lon, lat))):
            raise ValueError(f"Site outside nationwide land: {id}")
    rivers = []
    for row in read(inputs / "rivers.json"):
        clipped = project(shape(row["geometry"])).intersection(land, grid_size=GRID)
        if clipped.length >= 1:
            rivers.append({"id": row["id"], "name": row["name"],
                           "d": relative(svg(reduced(clipped, 1.5).intersection(land, grid_size=GRID)))})
    matrix = Affine.scale(CONFIG["lonUnit"] * ARC_MINUTE, CONFIG["latUnit"] * ARC_MINUTE)
    with np.load(inputs / "elevation.npz") as grid:
        hills, _, _ = relief_faces(grid["elevation"], land, matrix, 2)
    payload = {"land": relative(svg(land)), "rivers": rivers, "hills": relative(svg(hills))}
    data = (json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    compressed = len(gzip.compress(data, mtime=0))
    if len(data) > 400 * 1024 or compressed > 120 * 1024:
        raise ValueError(f"Map exceeds size budget: {len(data)} bytes / {compressed} gzip")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(data)
    print(f"{output}: {len(data)} bytes / {compressed} gzip")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, default=HERE / "inputs")
    parser.add_argument("--output", type=Path, default=ROOT / "ui/src/data/generated/national-basemap.json")
    args = parser.parse_args()
    generate(args.input_dir, args.output)


if __name__ == "__main__":
    main()
