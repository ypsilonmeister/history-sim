# Chubu map inputs

- `land.json` is a cropped extract of Natural Earth 1:10m Land 5.1.1, in the [public domain](https://www.naturalearthdata.com/about/terms-of-use/).
- `rivers.json` is an extract of [OpenStreetMap](https://www.openstreetmap.org/copyright) river geometries from Geofabrik. © OpenStreetMap contributors. The extract is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Its contents are under the [Database Contents License 1.0](https://opendatacommons.org/licenses/dbcl/1-0/). Where the game's shared boundaries follow this extract, the corresponding geometry is reproducible from this database and the boundary definitions in `../territory.geojson`.
- `elevation.npz` is the Chubu subset of NASA JPL's SRTM 1 arc-second elevations, aggregated onto a roughly 500 m grid from the [ESA SNAP mirror](https://step.esa.int/auxdata/dem/SRTMGL1/). See the [NASA citation](https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003).

The upstream archives, versions, license links, and checksums are in [the manifest](../manifest.json). See [the regeneration instructions](../../../../docs/map/chubu.md).
