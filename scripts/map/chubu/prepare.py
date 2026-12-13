"""Prepare compact, offline inputs from the archived upstream downloads."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import osmium
import shapefile
from rasterio import Affine, band, open as open_raster
from rasterio.warp import Resampling, reproject
from shapely.geometry import LineString, box, mapping, shape

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CONFIG = json.loads((ROOT / "data/national/map_projection.json").read_text())["chubu"]
WEST = CONFIG["west"] - CONFIG["paddingDegrees"]
NORTH = CONFIG["north"] + CONFIG["paddingDegrees"]
EAST = CONFIG["west"] + CONFIG["width"] / CONFIG["lonUnit"] + CONFIG["paddingDegrees"]
SOUTH = CONFIG["north"] - CONFIG["height"] / CONFIG["latUnit"] - CONFIG["paddingDegrees"]
BOUNDS = box(WEST, SOUTH, EAST, NORTH)
TILE_CRS = "EPSG:4326"
DX = 0.0055
DY = 0.0045
RIVERS = {
    "kiso": ("木曽川", "木曾川"),
    "tenryu": ("天竜川", "天龍川"),
    "fuji": ("富士川", "釜無川"),
    "chikuma": ("千曲川", "信濃川"),
    "sai": ("犀川",),
    "tone": ("利根川",),
}
# Limit homonyms to the selected main-stem corridors. Named OSM ways outside
# these catchments include the Sai in Kanazawa and the Tenryu in Gunma.
RIVER_WINDOWS = {
    "chikuma": box(138.18, 35.90, 139.16, 37.80),
    "fuji": box(138.15, 35.08, 138.68, 35.99),
    "kiso": box(136.67, 34.99, 137.94, 36.25),
    "sai": box(137.60, 36.07, 138.28, 36.66),
    "tenryu": box(137.65, 34.61, 138.20, 36.11),
    "tone": box(138.90, 35.60, 140.90, 37.12),
}
GEOFABRIK = "https://download.geofabrik.de/asia/japan/japan-140101.osm.pbf"
LAND_URL = "https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_land.zip"
DEM_URL = "https://step.esa.int/auxdata/dem/SRTMGL1/"
DEM_OFFICIAL = "https://data.lpdaac.earthdatacloud.nasa.gov/lp-prod-protected/SRTMGL1.003/"
# These tiles are open water or outside the visible sheet, with no upstream granule.
NO_GRANULE = {"N34E140", "N37E135"}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")


def land(archive, output):
    with ZipFile(archive) as zipped:
        stem = "ne_10m_land"
        assert zipped.read(stem + ".VERSION.txt").strip() == b"5.1.1"
        with shapefile.Reader(shp=zipped.open(stem + ".shp"), shx=zipped.open(stem + ".shx")) as reader:
            parts = []
            for record in reader.iterShapes(bbox=BOUNDS.bounds):
                clipped = shape(record.__geo_interface__).buffer(0).intersection(BOUNDS)
                if not clipped.is_empty:
                    parts.append(mapping(clipped))
    write_json(output, parts)


def rivers(archive, output):
    names = {name: key for key, aliases in RIVERS.items() for name in aliases}
    members = {}
    ways = {}
    nodes = {}

    def river_id(tags):
        return names.get(tags.get("name:ja")) or names.get(tags.get("name"))

    for relation in osmium.FileProcessor(archive, osmium.osm.RELATION):
        river = river_id(relation.tags)
        if river and relation.tags.get("waterway") == "river":
            for member in relation.members:
                if member.type == "w" and member.role in {"", "main_stream"}:
                    members[member.ref] = (river, relation.id)

    for way in osmium.FileProcessor(archive, osmium.osm.WAY).with_filter(osmium.filter.TagFilter(("waterway", "river"))):
        river, relation = members.get(way.id, (river_id(way.tags), None))
        if river:
            refs = [n.ref for n in way.nodes]
            ways[way.id] = (river, relation, refs)
            nodes.update(dict.fromkeys(refs))

    for node in osmium.FileProcessor(archive, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(nodes)):
        nodes[node.id] = [node.lon, node.lat]

    rows = []
    for id, (river, relation, refs) in sorted(ways.items()):
        coords = [nodes[ref] for ref in refs]
        if any(point is None for point in coords):
            raise ValueError(f"Missing OSM nodes in way {id}")
        if len(coords) >= 2 and BOUNDS.intersection(RIVER_WINDOWS[river]).intersects(LineString(coords)):
            rows.append({"way": id, "relation": relation, "river": river, "coordinates": coords})
    if {row["river"] for row in rows} != set(RIVERS):
        raise ValueError(f"Missing river groups: {sorted(set(RIVERS) - {row['river'] for row in rows})}")
    write_json(output, rows)


def dem(directory, output):
    from math import ceil, floor

    width = ceil((EAST - WEST) / DX)
    height = ceil((NORTH - SOUTH) / DY)
    grid = np.zeros((height, width), dtype=np.float32)
    transform = Affine(DX, 0, WEST, 0, -DY, NORTH)
    for lat in range(floor(SOUTH), ceil(NORTH)):
        for lon in range(floor(WEST), ceil(EAST)):
            id = f"N{lat:02}E{lon:03}"
            if id in NO_GRANULE:
                continue
            archive = directory / f"{id}.zip"
            if not archive.exists():
                raise FileNotFoundError(f"{archive}: obtain SRTMGL1 granules as described in docs/map/chubu.md")
            with open_raster(f"/vsizip/{archive.resolve()}/{id}.hgt") as tile:
                if tile.shape != (3601, 3601):
                    raise ValueError(f"{id}: expected 1 arc-second SRTM")
                patch = np.full_like(grid, np.nan)
                reproject(band(tile, 1), patch, dst_transform=transform, dst_crs=TILE_CRS,
                          dst_nodata=np.nan, resampling=Resampling.average)
                valid = np.isfinite(patch)
                grid[valid] = patch[valid]
    np.savez_compressed(output, elevation=np.rint(grid).astype(np.int16))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("layer", choices=["land", "rivers", "dem"])
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    {"land": land, "rivers": rivers, "dem": dem}[args.layer](args.source, args.output)


if __name__ == "__main__":
    main()
