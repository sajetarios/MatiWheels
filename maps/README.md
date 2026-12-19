# Mati service area

The archive contains 215 OpenMapTiles vector tiles at zoom 10–14 from [OpenFreeMap](https://openfreemap.org/), snapshot `20261214_190122_pt`. Coverage is 126.09–126.39 E, 6.84–7.05 N. Roads, buildings, names and water come from the source data. This is display data only and cannot calculate routes.

OpenFreeMap · © [OpenMapTiles](https://openmaptiles.org/) · © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The map database is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) separately from the application code. The directory includes the reusable archive.

To refresh, select a single OpenFreeMap planet snapshot and export the tile coordinates in `package.py` as decoded PBF files named `z-x-y`. The original endpoint was `https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf`. With Python pmtiles 3.8.2 run `python maps/package.py INPUT_DIRECTORY maps/mati.pmtiles`, update this source note, then run `npm test` and `python tests/navigation.py`. Publish the same reviewed version to R2 if enabled.

## Booking locations

The matching copies in `web/locations.js` and `assets/locations.js` are an ODbL database derived from this archive (OpenFreeMap, OpenMapTiles, © OpenStreetMap contributors). Positions are permanent trip location IDs. Preserve the first six legacy stops and append new entries without sorting the database. The additional entries come from zoom 14 named POIs, places and road labels within the Worker’s service bounds. Repeated business names use a nearby area label for disambiguation. Street and neighborhood points indicate a representative location, not a verified entrance. Confirm the pin and road access before use.
