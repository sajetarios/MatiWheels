# Mati service area

The archive contains 215 OpenMapTiles vector tiles at zoom 10–14 from [OpenFreeMap](https://openfreemap.org/), snapshot `20261214_190122_pt`. Coverage is 126.09–126.39 E, 6.84–7.05 N. Roads, buildings, names and water come from the source data. This is display data only and cannot calculate routes.

OpenFreeMap · © [OpenMapTiles](https://openmaptiles.org/) · © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The map database is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) separately from the application code. The directory includes the reusable archive.

To refresh, select a single OpenFreeMap planet snapshot and export the tile coordinates in `package.py` as decoded PBF files named `z-x-y`. The original endpoint was `https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf`. With Python pmtiles 3.8.2 run `python maps/package.py INPUT_DIRECTORY maps/mati.pmtiles`, update this source note, then run `npm test` and `python tests/navigation.py`. Publish the same reviewed version to R2 if enabled.

## Booking locations

The matching copies in `web/locations.js` and `assets/locations.js` contain an ODbL database primarily derived from this archive (OpenFreeMap, OpenMapTiles, © OpenStreetMap contributors). Positions are permanent trip location IDs. Preserve the first six legacy stops and append new entries without sorting the database. The additional entries come from zoom 14 named POIs, places and road labels within the Worker’s service bounds. Repeated business names use a nearby area label for disambiguation. Street and neighborhood points indicate a representative location, not a verified entrance. Confirm the pin and road access before use.

### Search catalog review — 20 December 2026

The 418 existing entries retain their names, coordinates and IDs. Five omitted named features from the same archive are appended: Mati Airport, Guang-Guang Mangrove Park, Rizal Extension, Rizal Street and Limatoc Street. Their source layer, feature ID and coordinates are recorded in `location-search-sources.json`. Airport and park pins, like street pins, are representative map points and require confirmation of the accessible stop.

The earlier catalog omitted the named airport and park features. It listed President Diosdado P. Macapagal Highway (74), the shared national route name, but did not include the three local street labels attached to that route in the source map. Search now includes the source's local names as separate destinations; it does not infer or overwrite navigation-provider road names.

Search recognizes alternate names, common abbreviations, category synonyms and a single spelling error. Exact names rank first. Nearby ranking uses only the rider's already selected pickup pin. Every source record remains available for historical rides. New selections show Subangan / Davao Oriental Provincial Museum once under Subangan Museum; the [Philippine Information Agency](https://pia.gov.ph/news/museums-in-davao-region-reopen/) identifies Subangan as the provincial government's museum. The alternate ID is preserved. Same-name branches at different coordinates remain separate and show area or nearby-road context; a nearby label is not a verified street address.

Purok Fairview · Riverside, Barangay Central is appended separately as ID 423 from the public PUROK FAIRVIEW place listing, Place ID `ChIJ78dnAxrJ-zIRxRQsAvqUkyI`, at the center of its Plus Code `6QR8X57X+XMR` (6.9649875 N, 126.199140625 E). The listing and [locality reference](https://www.jecpp.org/regions/mindanao/southern-mindanao/efc-mati/) identify Fairview Riverside in Mati. This entry is not derived from OpenStreetMap; its provenance is recorded separately in `location-search-sources.json`. The existing archive places a minor road about 3 m from the supplied point. This establishes map proximity, not a verified entrance. The similarly named Riverside in the archive at 6.966748 N, 126.124699 E is a different, out-of-service-area point and is not substituted.

The searchable catalog contains 424 stable records and 423 selectable destinations after the museum alias is combined. Queries accept `Prk` for Purok and `Brgy` for Barangay. Coverage remains the existing pilot service bounds (6.90–6.99 N, 126.17–126.31 E). This is a local snapshot catalog, not a live citywide geocoder. Missing properties should be added only from a verifiable source, with a usable pickup/drop-off pin and an appended ID.

### 26-barangay catalog expansion — v0.53 (20 December 2026)

To cover all 26 barangays of Mati City—including Bobon, coastal barangays and upland communities—261 verified OpenStreetMap features (`node/*` and `way/*` via Overpass API, © OpenStreetMap contributors, ODbL 1.0) were appended starting at ID `424`, expanding the catalog from `424` to `685` stable records (`684` selectable destinations after combining the verified Subangan Museum alias).

- All existing records (`0..423`) retain their exact names, coordinates and IDs.
- Every appended coordinate is validated against the 26 PSGC/OCHA Mati City barangay boundaries in `web/coverage.js`. Water bodies, offshore islands, mountain peaks, private-access ways and neighboring-municipality border POIs (Governor Generoso, Tarragona, Lupon) are excluded.
- Multi-segment roads are consolidated to one representative street point per `(road, barangay)` pair. Duplicate entries against existing IDs `0..423` and within new OSM records are removed.
- Full OSM element IDs, verified barangays, coordinates and alternate names (`alt_name`, `old_name`, `short_name`, `official_name`) are recorded under `osm26Barangays` in `maps/location-search-sources.json`.
- Super Admin location additions, coordinate edits, verification updates and deactivations are stored in Cloudflare D1 (`location_overrides`) and synced to Passenger and Driver clients via `/api/locations` without application redeployment.


### Citywide place search, 23 December 2026

The search sheet covers all 26 barangays by default. Type a name, a barangay, or a latitude and longitude separated by a comma. Coordinates use the existing Mati boundaries and manual pin flow. A position inside a barangay does not guarantee vehicle access.

The catalog now has 700 stable IDs and 699 selectable places. IDs 685–699 come from the OpenFreeMap 20261220_080001_pt snapshot. See [the source records](mati-places-20261220.json) for tile paths, feature IDs and coordinates. The feature IDs belong to vector tiles. They are not OSM object identifiers. Street and settlement pins are representative. Confirm a safe entrance or meeting point. Coverage is not an exhaustive directory of properties.

OpenFreeMap · OpenMapTiles · © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

### Expanded directory, December 23, 2026

The 730 built-in records retain the first 700 IDs. One museum alias shares a pin, leaving 729 selectable entries. The 30 additional stops and alternate names use the [December 21 Geofabrik Philippines extract](https://download.geofabrik.de/asia/philippines/philippines-261221.osm.pbf). See [source references](mati-osm-20261221.json) for node and way IDs. Address terms on a business or school help find its street, purok or sitio. They do not define administrative boundaries. Ten bridge references are search hints for selecting a nearby meeting point. © OpenStreetMap contributors, ODbL 1.0.

The passenger directory also includes 261 approximate suggestions from [Overture Maps Places](https://stac.overturemaps.org/2026-12-16.0/places/place/collection.json). It retains public place names, category labels, map points, address hints and source IDs. The source text and category labels were filtered and normalized. The [data license](../web/places-license.txt) accompanies the directory. Entries with shared city-center coordinates, conflicting locations or low confidence were screened out. Remaining directory points may be outdated or inaccurate. They only center the map and require a separate tap to choose a pickup or destination. No directory entry receives a trip ID. Coverage varies by barangay.

### January 2027 passenger search refresh

80 additional approximate places bring the directory to 352 suggestions alongside 729 selectable ride locations. Existing ride IDs stay unchanged. The 76 new UUID entries use [Overture Places](https://overturemaps.org/) 2026-12-16.0 (CDLA-Permissive-2.0, see web/places-license.txt). Four osm: entries use the 2027-01-01 [Geofabrik Philippines extract](https://download.geofabrik.de/asia/philippines.html), © OpenStreetMap contributors (ODbL 1.0). n and w denote node and way IDs. Coordinates are search starting points, not confirmed entrances or guarantees of opening status.

For bulk refreshes, filter the source extracts to the Mati boundary in web/coverage.js. Compare source IDs, normalized names and nearby matches against both matiLocations and matiDirectory.search(''). Review overlapping coordinates, aliases, closed businesses, generic city centers and address conflicts before inclusion. Keep separate branches distinct. Add reviewed name, latitude, longitude, category, barangay, public address and source ID rows to web/place-directory.js. Recheck the directory and pagination totals with node --test tests/citywide-places.test.js and tests/passenger-layout.py.
