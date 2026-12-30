"""Build the nationwide region faces and shared borders from pinned county units.

The order matters: borders come from faces that fill the target land but are not
widened into the sea, so that no border can appear across a strait.
"""
import argparse
import collections
import gzip
import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely import STRtree, make_valid, union_all
from shapely.geometry import Point, Polygon, shape
from shapely.ops import linemerge

from national_inputs import CONFIG, HERE, ROOT, sha

sys.path.insert(0, str(HERE.parent))
from geometry import GRID, project as project_geometry, reduced, svg
from svg_paths import relative

TOLERANCE = 1.5       # border simplification, the same as rivers and hills
SEA_REACH = 8         # how far fills extend into the sea (clipped by the land again when drawn)
SEA_CELL = 2
MIN_SHARED = 1.0      # SVG units of shared border that count as contact
KM_PER_UNIT = 0.675
MAX_UNFILLED = 0.0005
MAX_SPILL = 0.00001


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def project(geometry):
    return project_geometry(geometry, CONFIG)


def polygonal(geometry):
    return union_all([p for p in shapely.get_parts(make_valid(geometry))
                      if p.geom_type in ("Polygon", "MultiPolygon")])


def unsnapped(geometry):
    """Forget the precision grid a geometry remembers; later overlays would inherit it."""
    return shapely.set_precision(geometry, 0)


def lines(geometry):
    found = [p for p in shapely.get_parts(geometry) if p.geom_type == "LineString"]
    if not found:
        return None
    return linemerge(found) if len(found) > 1 else found[0]


def assign(table, keys):
    """Map each province, then each region and neutral area, to county units. No defaults."""
    owner = {}
    for province, prefs in table["provinces"].items():
        for pref, counties in prefs.items():
            for county in counties:
                if (pref, county) in owner:
                    raise ValueError(f"County assigned twice: {pref} {county}")
                owner[pref, county] = province
    excluded = {(e["pref"], e["county"]) for e in table["excluded"]}
    towns = {(e["pref"], e["county"], e["town"]): e["province"] for e in table["exceptions"]}
    province_of = {}
    for key in keys:
        pref, county, town = key
        if (pref, county) in excluded:
            continue
        if (pref, county) not in owner:
            raise ValueError(f"Unassigned county: {pref} {county}")
        province_of[key] = towns[key] if town else owner[pref, county]
    if unknown := set(owner) - {(p, c) for p, c, _ in keys}:
        raise ValueError(f"Unknown county in the table: {sorted(unknown)}")

    areas = {**table["regions"], **table["neutral"]}
    if len(areas) != len(table["regions"]) + len(table["neutral"]):
        raise ValueError("A region and a neutral area share an ID")
    members, used = {}, collections.Counter()
    for area, spec in areas.items():
        if "provinces" in spec:
            members[area] = [k for k, p in province_of.items() if p in spec["provinces"]]
        else:
            wanted = {(pref, c) for pref, counties in spec["counties"].items() for c in counties}
            members[area] = [k for k, p in province_of.items()
                             if k[:2] in wanted and p == spec["parent"]]
            if missing := wanted - {k[:2] for k in members[area]}:
                raise ValueError(f"{area}: counties outside {spec['parent']}: {sorted(missing)}")
        if not members[area]:
            raise ValueError(f"Empty area: {area}")
        used.update(members[area])
    if duplicated := [k for k, n in used.items() if n > 1]:
        raise ValueError(f"Unit used by two areas: {duplicated}")
    if missing := set(province_of) - set(used):
        raise ValueError(f"Unit used by no area: {sorted(missing)}")
    return members


def check_ids(table, world, neutral_ids):
    local = set(table["local_sites"])
    if set(table["regions"]) | local != set(world) or set(table["regions"]) & local:
        raise ValueError("Table regions and local sites do not partition the world's regions")
    if set(table["neutral"]) != set(neutral_ids) or set(table["neutral"]) & set(world):
        raise ValueError("Unexpected neutral areas")


def target_land(land, units):
    """Only the islands that at least one area touches."""
    islands = list(shapely.get_parts(land))
    hit = sorted(set(STRtree(units).query(islands, predicate="intersects")[0]))
    return unsnapped(polygonal(shapely.set_precision(union_all([islands[i] for i in hit]), GRID)))


def boundary_points(geometries):
    """Points every unit along each boundary, for a fast nearest-owner query."""
    points = [shapely.get_coordinates(shapely.segmentize(g, 1)) for g in geometries]
    owners = np.concatenate([[i] * len(p) for i, p in enumerate(points)]).astype(int)
    return STRtree(shapely.points(np.vstack(points))), owners


def fill_land(units, land):
    """Partition the land into faces that share one line network."""
    units = [polygonal(shapely.set_precision(u, GRID)) for u in units]
    network = [u.boundary for u in units] + [land.boundary]
    tree = STRtree(units)
    shapely.prepare(land)

    def cells(extra):
        found = shapely.get_parts(shapely.polygonize([union_all(network + extra, grid_size=GRID)]))
        inside = shapely.point_on_surface(found)
        keep = shapely.contains(land, inside)
        found, inside = found[keep], inside[keep]
        owner = np.full(len(found), -1)
        cell, unit = tree.query(inside, predicate="within")
        owner[cell[::-1]] = unit[::-1]
        return found, inside, owner

    found, _, owner = cells([])
    loose = found[owner < 0]
    touching = collections.Counter(tree.query(loose, predicate="dwithin", distance=0.15)[0]) if len(loose) else {}
    cuts = []
    for i, cell in enumerate(loose):
        if touching.get(i, 0) < 2 or cell.area < 0.3:
            continue
        x0, y0, x1, y1 = cell.bounds
        cuts += [shapely.LineString([(x, y0 - 1), (x, y1 + 1)]).intersection(cell)
                 for x in np.arange(np.ceil(x0), x1, 1)]
        cuts += [shapely.LineString([(x0 - 1, y), (x1 + 1, y)]).intersection(cell)
                 for y in np.arange(np.ceil(y0), y1, 1)]
    found, inside, owner = cells(cuts)
    nearest, owners = boundary_points([u.boundary for u in units])
    free = np.where(owner < 0)[0]
    if len(free):
        owner[free] = owners[nearest.nearest(inside[free])]
    faces = [unsnapped(union_all(found[owner == i])) for i in range(len(units))]
    if empty := [i for i, f in enumerate(faces) if f.is_empty]:
        raise ValueError(f"Areas without any land: {empty}")
    return faces


def check_coverage(faces, land):
    """V2: a valid coverage without overlap that fills the target land."""
    if not shapely.coverage_is_valid(faces):
        raise ValueError("Faces are not a valid coverage")
    tree = STRtree(faces)
    overlap = sum(faces[i].intersection(faces[j]).area
                  for i, j in zip(*tree.query(faces, predicate="intersects")) if i < j)
    if overlap > 1e-6:
        raise ValueError(f"Faces overlap: {overlap}")
    unfilled = land.difference(union_all(faces)).area / land.area
    if unfilled > MAX_UNFILLED:
        raise ValueError(f"Unfilled target land: {unfilled:.4%}")
    return unfilled


def shared_borders(ids, faces):
    """Each pair's common line, once."""
    borders = {}
    for i, j in zip(*STRtree(faces).query(faces, predicate="intersects")):
        if ids[i] < ids[j]:
            line = lines(faces[i].boundary.intersection(faces[j].boundary))
            if line is not None and line.length > 0:
                if line.length < MIN_SHARED:
                    raise ValueError(f"Contact shorter than {MIN_SHARED}: {ids[i]} {ids[j]} {line.length}")
                borders[ids[i], ids[j]] = line
    return dict(sorted(borders.items()))


def check_continuity(borders, land):
    """V3: a border may only end at another border or on the coast."""
    ends = collections.Counter()
    for line in borders.values():
        for part in shapely.get_parts(line):
            if not part.is_ring:
                ends[part.coords[0]] += 1
                ends[part.coords[-1]] += 1
    coast = land.boundary
    if broken := [p for p, n in ends.items() if n == 1 and coast.distance(Point(p)) > 0.15]:
        raise ValueError(f"Borders end inland at {sorted(broken)[:8]} ({len(broken)} ends)")


def widen(faces, land):
    """Extend the fills into the sea; every area competes, another area's land is never taken."""
    coast = land.boundary.buffer(0.01)
    nearest, owners = boundary_points([f.boundary.intersection(coast) for f in faces])
    x0, y0, x1, y1 = land.bounds
    gx, gy = np.meshgrid(np.arange(np.floor(x0) - SEA_REACH, x1 + SEA_REACH, SEA_CELL),
                         np.arange(np.floor(y0) - SEA_REACH, y1 + SEA_REACH, SEA_CELL))
    gx, gy = gx.ravel(), gy.ravel()
    centres = shapely.points(gx + SEA_CELL / 2, gy + SEA_CELL / 2)
    cell, point = nearest.query_nearest(centres, max_distance=SEA_REACH, all_matches=False)
    boxes = shapely.box(gx[cell], gy[cell], gx[cell] + SEA_CELL, gy[cell] + SEA_CELL)
    owner = owners[point]
    wide = []
    for i, face in enumerate(faces):
        sea = boxes[owner == i]
        sea = polygonal(union_all(sea, grid_size=GRID).difference(land, grid_size=GRID)) if len(sea) else Polygon()
        merged = polygonal(union_all([face, sea], grid_size=GRID))
        wide.append(union_all([Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area > 1])
                               for p in shapely.get_parts(merged)]))
    return wide


def check_spill(wide, faces, land):
    """V9: widening must not paint another area's land.

    "Land" is what the faces cover: their coast differs from the drawn coast by the
    grid rounding, and those slivers belong to nobody else.
    """
    filled = polygonal(union_all(faces))
    spill = sum(polygonal(w).intersection(filled).difference(f).area for w, f in zip(wide, faces))
    if spill > MAX_SPILL * land.area:
        raise ValueError(f"Fills spill onto land: {spill}")
    return spill


def check_sites(faces, table, sites):
    """V4: region sites in their own face, local sites in their province."""
    point = {i: project(Point(sites[i][1], sites[i][0])) for i in [*table["regions"], *table["local_sites"]]}
    by_province = collections.defaultdict(list)
    for area, spec in {**table["regions"], **table["neutral"]}.items():
        for province in spec.get("provinces", [spec.get("parent")]):
            by_province[province].append(faces[area])
    outside = [i for i in table["regions"] if not faces[i].covers(point[i])]
    # A point can name a specific division (e.g. Kanbe belongs to northern, not southern, Ise).
    # The original entries that name an undivided historical province remain valid.
    for i, parent in table["local_sites"].items():
        footprint = faces[parent] if parent in faces else union_all(by_province[parent])
        if not footprint.covers(point[i]):
            outside.append(i)
    if outside:
        raise ValueError(f"Sites outside their area: {outside}")


def adjacency_diff(borders, regions, world):
    contact = {pair for pair, line in borders.items()
               if line.length >= MIN_SHARED and set(pair) <= set(regions)}
    edges = {tuple(sorted((a, b))) for a, region in world.items() for b in region["neighbors"]}
    return sorted(edges - contact), sorted(contact - edges)


def check_adjacency(borders, regions, world, expected):
    """V5: differences from the movement graph are exactly the recorded ones."""
    if expected["min_shared_units"] != MIN_SHARED:
        raise ValueError("min_shared_units differs from the generator")
    actual = dict(zip(("edge_without_contact", "contact_without_edge"), adjacency_diff(borders, regions, world)))
    problems = []
    for name, pairs in actual.items():
        listed = {(row["a"], row["b"]) for row in expected[name]}
        problems += [f"{name}: unlisted {p}" for p in pairs if p not in listed]
        problems += [f"{name}: vanished {p}" for p in sorted(listed - set(pairs))]
    if problems:
        raise ValueError("\n".join(problems))


def load_units(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        payload = json.load(stream)
    if payload["projection"] != CONFIG:
        raise ValueError("boundaries.json.gz was built for another projection")
    scale = payload["scale"]
    ring = lambda points: np.array(points) / scale
    return {(u["pref"], u["county"], u["town"]): polygonal(shapely.multipolygons(
        [Polygon(ring(p[0]), [ring(h) for h in p[1:]]) for p in u["polygons"]]))
        for u in payload["units"]}


NEUTRAL_IDS = ["settsu", "yamato"]


def generate(inputs, output):
    manifest = read(HERE / "boundaries_manifest.json")
    for filename, digest in manifest["inputs"].items():
        if sha(inputs / filename) != digest:
            raise ValueError(f"SHA-256 mismatch: {filename}")
    basemap = read(HERE / "manifest.json")
    if sha(inputs / "land.json") != basemap["inputs"]["land.json"]:
        raise ValueError("SHA-256 mismatch: land.json")
    table = read(HERE / "province_counties.json")
    world = read(ROOT / "data/national/world_1560.json")["regions"]
    check_ids(table, world, NEUTRAL_IDS)

    units = load_units(inputs / "boundaries.json.gz")
    members = assign(table, list(units))
    ids = sorted(members)
    areas = [polygonal(union_all([units[k] for k in members[i]], grid_size=GRID)) for i in ids]
    land = reduced(union_all([project(shape(row)) for row in read(inputs / "land.json")]), 0.75)
    land = target_land(land, areas)

    faces = list(shapely.coverage_simplify(fill_land(areas, land), TOLERANCE, simplify_boundary=False))
    unfilled = check_coverage(faces, land)
    borders = shared_borders(ids, faces)
    check_continuity(borders, land)
    by_id = dict(zip(ids, faces))
    check_sites(by_id, table, read(ROOT / "data/national/map_sites.json"))
    check_adjacency(borders, table["regions"], world, read(HERE / "expected_adjacency_diff.json"))
    wide = widen(faces, land)
    spill = check_spill(wide, faces, land)

    parent = {i: spec.get("parent", i) for i, spec in {**table["regions"], **table["neutral"]}.items()}
    payload = {
        "shapes": {i: relative(svg(wide[ids.index(i)])) for i in table["regions"]},
        "neutral": {i: spec["name"] for i, spec in table["neutral"].items()},
        "borders": [{"a": a, "b": b, "kind": "division" if parent[a] == parent[b] else "province", "d": relative(svg(line))}
                    for (a, b), line in borders.items() if a in table["regions"] or b in table["regions"]],
    }
    data = (json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    compressed = len(gzip.compress(data, mtime=0))
    if len(data) > 256 * 1024 or compressed > 80 * 1024:
        raise ValueError(f"Regions exceed the size budget: {len(data)} bytes / {compressed} gzip")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(data)
    kinds = collections.Counter(b["kind"] for b in payload["borders"])
    print(f"{output}: {len(data)} bytes / {compressed} gzip")
    print(f"unfilled {unfilled:.4%}, spill {spill:.2f} of {land.area:.0f}, borders {dict(kinds)}, "
          f"{sum(borders[b['a'], b['b']].length for b in payload['borders']) * KM_PER_UNIT:.0f} km")
    for a, b in adjacency_diff(borders, table["regions"], world)[1]:
        print(f"  contact without edge: {a} ~ {b} {borders[a, b].length * KM_PER_UNIT:.1f} km")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, default=HERE / "inputs")
    parser.add_argument("--output", type=Path, default=ROOT / "ui/src/data/generated/national-regions.json")
    args = parser.parse_args()
    generate(args.input_dir, args.output)


if __name__ == "__main__":
    main()
