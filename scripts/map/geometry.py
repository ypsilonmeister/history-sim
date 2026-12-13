"""Projection, quantization and terrain primitives shared by both SVG sheets."""
import numpy as np
from rasterio.features import shapes
from scipy.ndimage import gaussian_filter, maximum_filter, minimum_filter
from shapely import set_precision, union_all
from shapely.geometry import shape
from shapely.ops import transform

GRID = 0.1


def xy(lon, lat, config):
    """GeoJSON supplies longitude first. UI makeProjector takes latitude first."""
    return ((lon - config["west"]) * config["lonUnit"], (config["north"] - lat) * config["latUnit"])


def project(geometry, config):
    return transform(lambda lon, lat: xy(lon, lat, config), geometry)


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


def relief_faces(elevation, land, matrix, tolerance):
    smooth = gaussian_filter(elevation.astype(np.float32), sigma=2)
    relief = maximum_filter(smooth, 17) - minimum_filter(smooth, 17)
    mask = ((smooth > 550) & (relief > 250) | (smooth > 1100))
    faces = [poly for geometry, value in shapes(mask.astype(np.uint8), mask=mask, transform=matrix)
             for poly in parts(shape(geometry).buffer(0), "Polygon") if poly.area >= 22]
    hills = reduced(union_all(faces), tolerance).intersection(land, grid_size=GRID)
    return hills, smooth, relief
