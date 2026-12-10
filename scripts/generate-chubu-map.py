#!/usr/bin/env python3
"""Build the Chubu SVG paths from the pinned local inputs."""
import argparse
from collections import defaultdict
import gzip
import itertools
import json
from pathlib import Path
import sys

import numpy as np
from rasterio.features import shapes
from rasterio.transform import Affine
from scipy.ndimage import gaussian_filter, maximum_filter, minimum_filter
from shapely import set_precision, union_all
from shapely.geometry import LineString, Point, box, shape
from shapely.ops import linemerge, nearest_points, polygonize, substring, transform

sys.path.insert(0, str(Path(__file__).resolve().parent / "map/chubu"))
from prepare import BOUNDS, CONFIG, DX, DY, NORTH, RIVERS, ROOT, HERE, WEST, sha, write_json

COAST_TOLERANCE = 0.75
TERRAIN_TOLERANCE = 1.5
GRID = 0.1
MOUNTAINS = {
    "akaishi-range": ("赤石山脈", (137.98, 35.25, 138.42, 35.91)),
    "echigo-range": ("越後山脈", (138.75, 36.75, 139.55, 37.50)),
    "hida-range": ("飛騨山脈", (137.37, 35.88, 137.96, 37.23)),
    "kanto-range": ("関東山地", (138.55, 35.50, 139.42, 36.08)),
    "kiso-range": ("木曽山脈", (137.45, 35.48, 138.02, 36.13)),
    "shinano-east-range": ("上信越の分水界", (138.44, 36.42, 138.79, 36.91)),
    "usui-range": ("信濃・上野の峠", (138.40, 36.08, 138.83, 36.54)),
}
MOUTHS = {
    "kiso": (136.72, 35.02),
    "tenryu": (137.79, 34.65),
    "fuji": (138.64, 35.12),
    "chikuma": (139.06, 37.95),
    "tone": (140.85, 35.74),
}


def read(path):
    return json.loads(path.read_text())


def xy(lon, lat):
    """GeoJSON supplies longitude first. UI makeProjector takes latitude first."""
    return ((lon - CONFIG["west"]) * CONFIG["lonUnit"], (CONFIG["north"] - lat) * CONFIG["latUnit"])


def project(geometry):
    return transform(xy, geometry)


def parts(geometry, kind):
    if geometry.is_empty:
        return
    if geometry.geom_type == kind:
        yield geometry
    elif hasattr(geometry, "geoms"):
        for component in geometry.geoms:
            yield from parts(component, kind)


def quantize(geometry):
    result = set_precision(geometry, GRID)
    if not result.is_valid or not all(np.isfinite(result.bounds)):
        raise ValueError(f"Invalid or non-finite {geometry.geom_type}")
    return result


def reduced(geometry, tolerance):
    for attempt in (tolerance, tolerance / 2, 0):
        result = quantize(geometry.simplify(attempt, preserve_topology=True))
        if not result.is_empty and geometry.hausdorff_distance(result) <= tolerance + 0.25:
            return result
    raise ValueError(f"Simplified {geometry.geom_type} departed from original geometry")


def svg(geometry):
    def chain(coords, close=False):
        return "M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in coords) + ("Z" if close else "")

    paths = []
    for poly in parts(geometry.normalize(), "Polygon"):
        paths.append(chain(list(poly.exterior.coords)[:-1], True))
        paths.extend(chain(list(ring.coords)[:-1], True) for ring in poly.interiors)
    paths.extend(chain(line.coords) for line in parts(geometry.normalize(), "LineString"))
    return "".join(paths)


def river_lines(rows, land, corrections):
    by_river = defaultdict(list)
    for row in rows:
        by_river[row["river"]].append(project(LineString(row["coordinates"]).intersection(BOUNDS)))
    features = {}
    mouths = {}
    for id, source in sorted(by_river.items()):
        lines = list(parts(linemerge(union_all(source)), "LineString"))
        if id in MOUTHS and BOUNDS.covers(Point(MOUTHS[id])):
            mouth = Point(xy(*MOUTHS[id]))
            endpoints = [(i, reverse, Point(line.coords[0 if reverse else -1]))
                         for i, line in enumerate(lines) for reverse in (False, True)]
            i, reverse, end = min(endpoints, key=lambda row: row[2].distance(mouth))
            if land.contains(end):
                coast = nearest_points(end, land.boundary)[1]
                if id in corrections:
                    correction = corrections[id]
                    if end.distance(Point(xy(*correction["from"]))) > GRID:
                        raise ValueError(f"{id}: mouth correction source changed")
                    coast = nearest_points(Point(xy(*correction["to"])), land.boundary)[1]
                coords = list(lines[i].coords)
                if reverse:
                    coords.reverse()
                upstream = Point(coords[-2])
                forward = (end.x - upstream.x) * (coast.x - end.x) + (end.y - upstream.y) * (coast.y - end.y)
                if id not in corrections and (end.distance(coast) > 3 or forward <= 0):
                    raise ValueError(f"{id}: review river mouth at {end.wkt} toward {coast.wkt}")
                lines[i] = LineString([*coords, coast.coords[0]])
                mouths[id] = coast
            else:
                exits = list(parts(lines[i].intersection(land.boundary), "Point"))
                if not exits:
                    raise ValueError(f"{id}: no mapped river approach to the coast")
                mouths[id] = min(exits, key=end.distance)
        # Node the network as a whole before simplifying so shared endpoint junctions survive.
        features[id] = lines

    junctions = list(mouths.values())
    for left, right in itertools.combinations(features, 2):
        a, b = union_all(features[left]), union_all(features[right])
        junctions.extend(parts(a.intersection(b), "Point"))
    result = {}
    for id, lines in features.items():
        segments = []
        for line in lines:
            stops = [0, line.length]
            stops.extend(line.project(p) for p in junctions if line.distance(p) < 1e-7)
            stops = sorted(set(stops))
            for start, end in itertools.pairwise(stops):
                segment = substring(line, start, end)
                if segment.geom_type == "LineString" and segment.length >= GRID:
                    segments.extend(parts(reduced(segment, COAST_TOLERANCE), "LineString"))
        result[id] = union_all(segments).intersection(land, grid_size=GRID)
    if set(result) != set(RIVERS) or any(line.is_empty for line in result.values()):
        raise ValueError("Missing river in land mask")
    for id, mouth in mouths.items():
        if result[id].distance(mouth) > GRID * 2:
            raise ValueError(f"{id}: river misses the reviewed coastline at its mouth")
    confluence = Point(xy(138.2508464, 36.6280549))
    if any(result[id].distance(confluence) > GRID for id in ("chikuma", "sai")):
        raise ValueError("Chikuma–Sai confluence is disconnected")
    return result


def drainage_divides(heights, relief, wet):
    """D8 steepest downhill routing. Adjacent cells draining to different sinks form divides."""
    h, w = heights.shape
    index = np.arange(h * w).reshape(h, w)
    downstream = index.copy()
    slope = np.zeros_like(heights)
    for dr, dc in itertools.product((-1, 0, 1), repeat=2):
        if not (dr or dc):
            continue
        target = np.roll(heights, (-dr, -dc), axis=(0, 1))
        gradient = (heights - target) / np.hypot(dr, dc)
        if dr:
            gradient[-1 if dr > 0 else 0, :] = 0
        if dc:
            gradient[:, -1 if dc > 0 else 0] = 0
        better = gradient > slope
        slope[better] = gradient[better]
        downstream[better] = (index + dr * w + dc)[better]

    basin = downstream.ravel()
    while True:
        parent = basin[basin]
        if np.array_equal(basin, parent):
            break
        basin = parent
    sizes = np.bincount(basin, minlength=h * w)[basin].reshape(h, w)
    basin = basin.reshape(h, w)
    upland = (relief >= 300) & (heights >= 550) & (sizes >= 90) & ~wet
    horizontal = (basin[1:] != basin[:-1]) & upland[1:] & upland[:-1]
    vertical = (basin[:, 1:] != basin[:, :-1]) & upland[:, 1:] & upland[:, :-1]

    def point(row, col):
        return xy(WEST + col * DX, NORTH - row * DY)

    edges = [LineString([point(r + 1, c), point(r + 1, c + 1)]) for r, c in zip(*np.where(horizontal))]
    edges += [LineString([point(r, c + 1), point(r + 1, c + 1)]) for r, c in zip(*np.where(vertical))]
    return [line for line in parts(linemerge(edges), "LineString") if line.length >= 6]


def terrain(elevation, land):
    smooth = gaussian_filter(elevation.astype(np.float32), sigma=2)
    relief = maximum_filter(smooth, 17) - minimum_filter(smooth, 17)
    mask = ((smooth > 550) & (relief > 250) | (smooth > 1100))
    matrix = Affine(DX * CONFIG["lonUnit"], 0, xy(WEST, NORTH)[0],
                    0, DY * CONFIG["latUnit"], xy(WEST, NORTH)[1])
    faces = [poly for geometry, value in shapes(mask.astype(np.uint8), mask=mask, transform=matrix)
             for poly in parts(shape(geometry).buffer(0), "Polygon") if poly.area >= 22]
    hills = reduced(union_all(faces), TERRAIN_TOLERANCE).intersection(land, grid_size=GRID)
    raw = drainage_divides(smooth, relief, elevation <= 0)

    # Select long divides in each named range. Unnamed divides also supply ridge marks.
    ranges = {}
    for id, (_, (west, south, east, north)) in sorted(MOUNTAINS.items()):
        window = project(box(west, south, east, north))
        traces = [part for line in raw for part in parts(line.intersection(window), "LineString")
                  if part.length >= 7]
        ranges[id] = [reduced(line, TERRAIN_TOLERANCE) for line in traces]
    marks = defaultdict(list)
    occupied = set()
    for line in sorted(raw, key=lambda r: (-r.length, r.bounds)):
        for center in np.arange(4, line.length - 3, 13):
            a, b, p = (line.interpolate(center + delta) for delta in (-2.5, 2.5, 0))
            key = (int(p.x // 13), int(p.y // 13))
            if key in occupied or not land.contains(p):
                continue
            occupied.add(key)
            # A short crest and one downslope stroke.
            tail = (p.x - (b.y - a.y) * 0.62, p.y + (b.x - a.x) * 0.62)
            mark = LineString([a, p, b]).union(LineString([p, tail]))
            name = next((name for name, (w, s, e, n) in MOUNTAINS.values()
                         if xy(w, n)[0] <= p.x <= xy(e, s)[0] and xy(w, n)[1] <= p.y <= xy(e, s)[1]), "分水界")
            marks[name].append(mark)
    return hills, ranges, {name: quantize(union_all(lines)).intersection(land, grid_size=GRID)
                           for name, lines in marks.items()}


def crossing_segment(line, anchor, references, id):
    candidates = sorted((part for part in references if part.length >= 5),
                        key=lambda item: item.distance(anchor))
    for reference in candidates:
        if reference.distance(anchor) > 18:
            break
        center = reference.project(anchor)
        section = substring(reference, max(0, center - 6), min(reference.length, center + 6))
        a, b = (line.project(Point(coord)) for coord in (section.coords[0], section.coords[-1]))
        if a > b:
            a, b = b, a
            section = section.reverse()
        # Leave room for the connecting legs before and after the feature.
        if a < 2 or b > line.length - 2:
            continue
        before = substring(line, 0, max(0, a - 4))
        after = substring(line, min(line.length, b + 4), line.length)
        result = LineString(list(before.coords) + list(section.coords) + list(after.coords))
        if result.is_simple:
            return result, section
    raise ValueError(f"{id}: could not connect the selected feature within 18 SVG units")


def model_adjacency(regions):
    edges = set()
    for id, region in regions.items():
        for other in region["neighbors"]:
            if other not in regions or id not in regions[other]["neighbors"]:
                raise ValueError(f"Asymmetric or missing neighbor: {id}~{other}")
            edges.add(tuple(sorted((id, other))))
    return edges


def check_adjacency(faces, expected):
    actual = set()
    for a, b in itertools.combinations(sorted(faces), 2):
        overlap = faces[a].intersection(faces[b])
        if overlap.area > 1e-6:
            raise ValueError(f"Overlapping territories: {a}~{b}")
        if overlap.length > GRID / 2:
            actual.add((a, b))
    if actual != expected:
        raise ValueError(f"Shared edges: extra={sorted(actual - expected)} missing={sorted(expected - actual)}")


def territory(land, rivers, ridges, features):
    national = ROOT / "data/national"
    regions = read(national / "world_1560.json")["regions"]
    sites = read(national / "map_sites.json")
    sidecar = {r["id"]: r for r in read(national / "sources/terrain.json")["records"] if r["kind"] == "crossing"}
    expected = model_adjacency(regions)
    bases = {}
    points = {}
    network = [land.boundary]
    for feature in features:
        metadata = feature["properties"]
        id = metadata["id"]
        geom = project(shape(feature["geometry"]))
        if geom.geom_type == "Point":
            points[id] = geom
            continue
        if metadata["basis"] in {"river", "pass", "ridge"}:
            ref = metadata["feature"]
            references = list(parts(rivers[ref], "LineString")) if metadata["basis"] == "river" else ridges[ref]
            name = RIVERS[ref][0] if metadata["basis"] == "river" else MOUNTAINS[ref][0]
            geom, section = crossing_segment(geom, Point(xy(*metadata["snap"])), references, id)
            bases[id] = (metadata["basis"], name, quantize(section))
        network.append(quantize(geom))

    cells = list(polygonize(union_all(network, grid_size=GRID)))
    faces = {}
    for id, point in points.items():
        hits = [cell for cell in cells if cell.contains(point) and land.covers(cell.representative_point())]
        if len(hits) != 1:
            raise ValueError(f"{id}: expected one land face at interior point, got {len(hits)}")
        if any(hits[0].equals(face) for face in faces.values()):
            others = [k for k, face in faces.items() if hits[0].equals(face)]
            raise ValueError(f"{id}: territory shares an interior face with {others}")
        faces[id] = hits[0]
    neutral = [cell for cell in cells if land.covers(cell.representative_point())
               and not any(cell.equals(face) for id, face in faces.items() if id in regions)]
    displayed = {id: faces[id] for id in sorted(regions)}
    check_adjacency(displayed, expected)

    for a, b in sorted(expected):
        crossing = (regions[a].get("crossings") or {}).get(b)
        if crossing != (regions[b].get("crossings") or {}).get(a):
            raise ValueError(f"Asymmetric crossing: {a}~{b}")
        if crossing is None:
            continue
        id = f"{a}~{b}"
        basis, feature, section = bases[id]
        record = sidecar[id]
        shared = displayed[a].intersection(displayed[b])
        if basis != crossing or record["value"] != crossing or record["map_feature"] not in (None, feature):
            raise ValueError(f"{id}: crossing does not match terrain sidecar")
        if shared.intersection(section).length < 2:
            raise ValueError(f"{id}: crossing does not follow {feature}")

    area = union_all([*displayed.values(), *neutral], grid_size=GRID)
    difference = area.symmetric_difference(land)
    if difference.difference(land.boundary.buffer(GRID)).area > 1e-6:
        raise ValueError("Territory faces do not partition the land mask")
    for id, pt in sites.items():
        region = {"okehazama": "owari", "kawanakajima": "shinano_north"}.get(id, id)
        if not displayed[region].covers(Point(xy(pt[1], pt[0]))):
            raise ValueError(f"{id}: site outside {region}")
    return displayed, area


def generate(input_dir, output):
    manifest = read(HERE / "manifest.json")
    for name, digest in manifest["inputs"].items():
        if sha(input_dir / name) != digest:
            raise ValueError(f"SHA-256 mismatch: {name}")
    land = reduced(union_all([project(shape(item)) for item in read(input_dir / "land.json")]), COAST_TOLERANCE)
    rivers = river_lines(read(input_dir / "rivers.json"), land, manifest["mouthCorrections"])
    with np.load(input_dir / "elevation.npz") as grid:
        hills, ridges, marks = terrain(grid["elevation"], land)
    faces, land = territory(land, rivers, ridges, read(HERE / "territory.geojson")["features"])
    payload = {
        "land": svg(land),
        "rivers": [{"name": RIVERS[id][0], "d": svg(line)} for id, line in sorted(rivers.items())],
        "mountains": [{"name": name} for name, _ in MOUNTAINS.values()],
        "hills": svg(hills),
        "ridges": [{"name": name, "d": svg(line)} for name, line in sorted(marks.items())],
        "shapes": {id: svg(face) for id, face in faces.items()},
    }
    data = (json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    compressed_size = len(gzip.compress(data, mtime=0))
    if len(data) > 200 * 1024 or compressed_size > 60 * 1024:
        raise ValueError(f"Map exceeds size budget: {len(data)} bytes / {compressed_size} gzip")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(data)
    print(f"{output}: {len(data)} bytes / {compressed_size} gzip")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, default=HERE / "inputs")
    parser.add_argument("--output", type=Path, default=ROOT / "ui/src/data/generated/chubu-basemap.json")
    args = parser.parse_args()
    try:
        generate(args.input_dir, args.output)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
