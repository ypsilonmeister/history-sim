"""Fuse the 1920 administrative boundaries (N03) into county units for the nationwide sheet.

Usage: python prepare_boundaries.py <directory with the 45 archives> [output directory]
The archives are pinned in boundaries_manifest.json and are not committed.
"""
import argparse
import collections
import gzip
import io
import json
from pathlib import Path
from zipfile import ZipFile

import shapefile
import shapely
from shapely import make_valid, union_all
from shapely.geometry import shape

from national_inputs import CONFIG, HERE, sha
from generate_regions import polygonal, project, read


def records(archive):
    with ZipFile(archive) as zipped:
        stem = next(n for n in zipped.namelist() if n.endswith(".shp"))[:-4]
        parts = {ext: io.BytesIO(zipped.read(f"{stem}.{ext}")) for ext in ("shp", "shx", "dbf")}
        with shapefile.Reader(encoding="cp932", **parts) as reader:
            for row in reader.iterShapeRecords():
                attrs = row.record.as_dict()
                county = (attrs["N03_003"] or "").strip()
                town = (attrs["N03_004"] or "").strip()
                yield county or town, town, row.shape.__geo_interface__


def units(archives, table, sources):
    exceptions = {(e["pref"], e["county"], e["town"]) for e in table["exceptions"]}
    groups, seen = collections.defaultdict(list), set()
    for source in sources:
        archive = archives / source["file"]
        if sha(archive) != source["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {archive}")
        pref = source["pref"]
        for county, town, geometry in records(archive):
            if county in table["water"]:
                continue
            key = (pref, county, town if (pref, county, town) in exceptions else "")
            seen.add(key)
            geometry = project(shape(geometry))
            groups[key].append(geometry if geometry.is_valid else make_valid(geometry))
    if missing := {(p, c, t) for p, c, t in exceptions} - seen:
        raise ValueError(f"Exception towns not found: {sorted(missing)}")
    for key in sorted(groups):
        fused = polygonal(union_all(groups[key], grid_size=0.01))
        fused = polygonal(shapely.set_precision(fused, 0.1))
        yield key, fused


def tenths(ring):
    return [[round(x * 10), round(y * 10)] for x, y in ring.coords]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path, nargs="?", default=HERE / "inputs")
    args = parser.parse_args()
    manifest = read(HERE / "boundaries_manifest.json")
    table = read(HERE / "province_counties.json")
    rows = [{"pref": p, "county": c, "town": t,
             "polygons": [[tenths(r) for r in (part.exterior, *part.interiors)]
                          for part in shapely.get_parts(geometry)]}
            for (p, c, t), geometry in units(args.archives, table, manifest["sources"])]
    payload = {"projection": CONFIG, "scale": 10, "units": rows}
    data = gzip.compress((json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode(), mtime=0)
    if len(data) > 3 * 1024 * 1024:
        raise ValueError(f"boundaries.json.gz exceeds 3 MiB: {len(data)}")
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "boundaries.json.gz").write_bytes(data)
    print(f"{len(rows)} units, {len(data)} bytes")


if __name__ == "__main__":
    main()
