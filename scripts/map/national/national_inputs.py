"""Extract the nationwide sheet's offline physical inputs from pinned archives."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import rasterio
import shapefile
from rasterio.windows import from_bounds
from shapely.geometry import box, mapping, shape

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CONFIG = json.loads((ROOT / "data/national/map_projection.json").read_text())["national"]
BOUNDS = box(CONFIG["west"], CONFIG["south"], CONFIG["east"], CONFIG["north"])
ARC_MINUTE = 1 / 60


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def vectors(archive, stem, version, rivers=False):
    with ZipFile(archive) as zipped:
        if zipped.read(stem + ".VERSION.txt").strip().decode() != version:
            raise ValueError(f"{stem}: expected version {version}")
        with shapefile.Reader(shp=zipped.open(stem + ".shp"), shx=zipped.open(stem + ".shx"),
                              dbf=zipped.open(stem + ".dbf")) as reader:
            for row in reader.iterShapeRecords(bbox=BOUNDS.bounds):
                geometry = shape(row.shape.__geo_interface__)
                if not geometry.is_valid:
                    geometry = geometry.buffer(0)
                clipped = geometry.intersection(BOUNDS)
                if clipped.is_empty:
                    continue
                if rivers:
                    attrs = row.record.as_dict()
                    yield {"id": str(attrs["ne_id"]), "name": attrs["name_ja"] or attrs["name"],
                           "geometry": mapping(clipped)}
                else:
                    yield mapping(clipped)


def elevation(archive):
    with rasterio.open(archive) as source:
        transform = source.transform
        if (source.crs.to_epsg() != 9518 or not np.isclose(transform.a, ARC_MINUTE)
                or not np.isclose(transform.e, -ARC_MINUTE) or transform.b or transform.d):
            raise ValueError("Expected an unrotated WGS84 + EGM2008 60 arc-second grid")
        window = from_bounds(*BOUNDS.bounds, transform=transform).round_offsets().round_lengths()
        if not np.allclose(rasterio.windows.bounds(window, transform), BOUNDS.bounds):
            raise ValueError("The elevation grid does not align with the sheet")
        cut = source.read(1, window=window, masked=True)
        if np.ma.is_masked(cut) or cut.shape != (720, 900):
            raise ValueError("The elevation window is incomplete")
        return np.rint(cut).astype("<i2").data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    manifest = json.loads((HERE / "manifest.json").read_text())
    sources = manifest["sources"]
    archives = {kind: args.archives / row["file"] for kind, row in sources.items()}
    for kind, archive in archives.items():
        if sha(archive) != sources[kind]["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {archive}")
    args.output.mkdir(parents=True, exist_ok=True)
    write_json(args.output / "land.json", list(vectors(archives["land"], "ne_10m_land", sources["land"]["version"])))
    rivers = vectors(archives["rivers"], "ne_10m_rivers_lake_centerlines", sources["rivers"]["version"], rivers=True)
    write_json(args.output / "rivers.json", sorted(rivers, key=lambda row: row["id"]))
    np.savez_compressed(args.output / "elevation.npz", elevation=elevation(archives["elevation"]))


if __name__ == "__main__":
    main()
