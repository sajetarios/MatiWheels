# Mati Maps OSM road routing — standalone development prototype

See [unified API v3](../standalone/README.md) for the separate hosted compact server-side route adapter, map/place APIs, traffic management and navigation interface. The below documentation describes the original standalone Node routing module.

This directory is independent of the existing Cloudflare Worker, booking, user accounts, approvals, live tracking, dispatch, PWA and APK. Nothing in the existing backend imports this code, and no production configuration or database is needed or changed. This is a separate development route API and device-local guidance engine, not a production navigation service. The previous `/api/maps/v1` endpoints are unchanged.

## Actual source data and data license

The bundled `mati-osm.json.gz` is a derived road database licensed under the [Open Data Commons Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). **© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)**. It was generated from the [OpenStreetMap France Davao Region extract](https://download.openstreetmap.fr/extracts/asia/philippines/davao_region-latest.osm.pbf), with data timestamp **2026-12-23T00:24:18Z** (from its PBF header), downloaded 24 December. The published source MD5 matched the downloaded bytes (`c78702607c3b78b390e6da4d1ba0a464`).

- Raw PBF SHA-256: `b2e3fcf90bf31588ac347562fd5cb076caae464c81071f45413b43d7186df103`.
- Derived gzip SHA-256: `68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35` (890,780 bytes).
- Bounds (south, west, north, east): `[6.24, 126.07, 7.14, 126.41]`, including a margin around the existing 26-barangay coverage geometry. This is not complete Davao Region coverage.
- 65,735 road nodes, 3,747 contiguous OSM highway-way runs (split at the extract boundary), 122 relevant turn-restriction relations. Only adjacent original OSM node references connect roads. Crossing lines do not become junctions. No TomTom/competitor route output, map-display tiles, POI straight lines, personal contributor metadata or movement traces are used in the graph.
- Preserve the database's source notice and ODbL license when distributing or updating it. Our own routing interface/code does not confer ownership of OSM data.

## Implementation

`extract_osm.py`: reads a local `.osm.pbf` using pyosmium 4.2.0; retains relevant road/access/speed tags, node barriers and restrictions; fails on missing constituent nodes for a selected road, clips at the boundary without joining missing runs, and emits deterministic gzip with source metadata. It makes no network calls. Use the public extract and drop contributor metadata, as this importer does.

`router.mjs`: directed graph from original node topology; shortest estimated travel-time path with partial-segment endpoint snaps (maximum 60 m), car and motorcycle profiles, OSM `oneway=-1` and ordinary one-way tags, conservative access rules/private roads/barriers, numeric speed limits, and node-via turn restrictions (including only-turn and no-turn rules). Conditional and complex/via-way restrictions are conservatively blocked rather than guessed. Track/unknown road access is denied unless explicitly permitted, and ferries are excluded. Outputs actual road geometry, road distance, static ETA, OSM way references, snap offsets, turn/traffic-circle/arrival instructions. No live traffic, no paid API; no straight-line fallback when roads are disconnected. Unsupported/uncertain road conditions and vehicle-specific legal restrictions may cause missed routes or require further verification. Dimensional limits, all OSM conditional/via-way relation semantics, transient closures, turn lanes, traffic-circle exit numbers, speed calibration and pedicab-specific rules are not certified; this is not a substitute for road signs. The API intentionally does not expose a pedicab profile yet.

`guidance.mjs`: caller supplies the route, previous ephemeral state and GNSS fix (`lat`, `lon`, `accuracy` in metres, `speed` in m/s, `heading` in degrees, `timestamp` Unix ms). Progress only moves along the expected path; weak/stale/duplicate fixes suppress instruction changes; two reliable off-route observations request recalculation; low-speed close approach can mark arrival. Outputs text instructions, distance to the next turn, remaining road metres and estimated seconds. There is no speech, native location permission/integration, retained trace or automatic upload.

`server.mjs`: independent Node HTTP development service on **127.0.0.1 only**, strict local Host, no cross-origin browser calls, bounded request JSON, no location logging or storage. `/v1/health` reports provenance and `/v1/route` calculates a road route for approved profile names and points within the existing Mati coverage polygons. The graph is loaded into memory; no Cloudflare or remote map service calls. Do not expose this loopback service publicly. It is not deployed and not connected to live MatiWheels clients.

## Run locally

From the repo root (Node 24):

```sh
node --test tests/mati-road-routing.test.js
node maps/road-routing/coverage-check.mjs car
node maps/road-routing/server.mjs
```

With the separate server running:

```sh
curl --fail http://127.0.0.1:8788/v1/health
curl --fail http://127.0.0.1:8788/v1/route \
  -H 'Content-Type: application/json' \
  -d '{"from":{"lat":6.95012,"lon":126.21707},"to":{"lat":6.93227,"lon":126.25522},"profile":"car"}'
```

Use `advanceGuidance(route, fix, previous)` on the **device** or test harness; do not send high-frequency GPS fixes to this local route endpoint. If it returns `rerouteRequired`, a consumer can request a fresh road route after consent and fix quality checks. Never draw a connector from an unsnapped off-road location or use this distance for billing until field validation.

To create a future snapshot, obtain the regional extract through a permitted public data source, verify the timestamp and checksum, then:

```sh
python -m pip install osmium==4.2.0
python maps/road-routing/extract_osm.py /path/to/davao.osm.pbf \
  maps/road-routing/mati-osm.json.gz \
  --source-url https://download.openstreetmap.fr/extracts/asia/philippines/davao_region-latest.osm.pbf
```

The upstream latest URL changes over time; the manifest records source file digest/timestamp. Review and update pinned fixture counts/SHA only after a deliberate snapshot review; retain ODbL attribution.

## Evidence and remaining safety checks

Focused checks use synthetic topology for prohibited turns, one-way direction, profile permissions, barriers, disconnection, stale GPS, progress and arrival; real data tests audit geometry against actual OSM segment references and exercise local HTTP. The source-catalog smoke sweep is reproducible using `coverage-check.mjs`: from Bus Terminal, attempt up to six catalog locations in each barangay, preferring public facilities. It found a connected car route to at least one tested location in **25 of 26 barangays**. Both existing Cabuaya catalog pins snapped to nearby mapped roads but no permitted connected route was found; do not claim complete routability or invent a connecting road. The historical Dahican Beach pin is farther than the allowed road snap distance; choose a verified accessible entrance in a later, authorized catalog review. A calculated route to a nearby road isn't confirmation of an actual driveway/entrance or current accessibility.

Examples (not road-tested): Baywalk → DOrSU about 7.0 km; Bus Terminal → Public Market about 0.41 km. ETAs are theoretical, not fare amounts or traffic-aware estimates. The sweep does not certify all roads or all 685 place records. No backend changes, protected APK update, provider activation, new paid infrastructure or production setup are authorized by this phase.

Before connecting this module to the existing applications, confirm the true access and route coverage in Cabuaya/remote barangays, validate representative trips on physical devices, test GPS drift and turns in actual traffic, handle remaining OSM restrictions, calibrate vehicle speed/fare rules and privacy, review data/attribution, profile resource consumption and choose a safe separately authorized integration and rollout. A browser-local or independently hosted production design is a future decision; this local Node process is not a Cloudflare Workers CPU test.
