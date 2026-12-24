# Mati Maps API v1 — local development foundation

Started 24 December 2026 on PR #107 (`maps/foundation-20261222`). This is a first-party API interface, not a claim of ownership over third-party geographic data. It reuses the repository's existing licensed/provenance-tracked assets and makes no network calls to TomTom or any other mapping service.

## Implemented

The versioned namespace is `/api/maps/v1`. It is opt-in (`MW_MATI_MAPS_API_ENABLED=true`) and restricted to loopback hosts in a nonofficial, non-device-test build. Official builds, production bindings, remote previews and disabled local configurations return 404. Existing Passenger, Driver, Super Admin, booking, payment, GPS and provider endpoints remain unchanged. No SQL migration or key, plan or environment setting is changed. The API reads the static repository snapshot only; it does not read live D1 overrides, account data, or movement history.

| Method | Endpoint | Input / result |
| --- | --- | --- |
| GET | `/capabilities` | Dataset counts, coordinate convention, attribution, map tile templates, capability flags |
| GET | `/barangays` | The 26 named PSGC barangays |
| GET | `/places/{id}` | Exact stable source record, including its coordinates and approximate barangay |
| POST | `/search` | `{ "query": "Dahican Beach", "limit": 10 }`; up to 20 local results, prefix and alias matching |
| POST | `/reverse` | `{ "lat": 6.92443, "lon": 126.28302 }`; approximate barangay and nearest recorded place within 1,500 m, or null |
| POST | `/coverage` | Same point format; approximate service area membership, **not** confirmation of road access |
| POST | `/distance` | `{ "from": {"lat": 6.95012, "lon": 126.21707}, "to": {"lat": 6.92443, "lon": 126.28302} }`; great-circle distance only, not valid for road fares |
| POST | `/route` | 503 `ROAD_NETWORK_NOT_READY`; no invented connector, estimate or third-party fallback |

All coordinates use named numeric `lat` and `lon` in WGS84 degrees. Query strings are disallowed. Requests with coordinates/search use JSON bodies, bounded by 2,048 bytes even if chunked. Results are bounded, `private, no-store`, and never include credentials or account data. Cross-site origins are rejected. Search intentionally does not yet reproduce all the existing app's fuzzy ranking and dynamic overrides. The static catalog preserves all 685 stable IDs (including historical aliases); approximate pins are not verified entrances. The existing `v0.53-osm-2026-12-20` snapshot covers 26 barangays, but the display PMTiles archive covers a smaller region. The API advertises that distinction and uses existing `/mati/{z}/{x}/{y}.pbf` static or `/api/mati/{z}/{x}/{y}.pbf` R2 display tile templates, not a new tile download service.

## Test locally

From an exact checkout with the normal project dependencies installed:

```sh
node --test tests/mati-maps.test.js
npm run build
MW_MATI_MAPS_API_ENABLED=true npx --no-install wrangler pages dev out/pages --port 8765 --ip 127.0.0.1 --var MW_MATI_MAPS_API_ENABLED:true
```

In another terminal:

```sh
curl -fsS http://127.0.0.1:8765/api/maps/v1/capabilities
curl -fsS -H 'Content-Type: application/json' -d '{"query":"Dahican Beach","limit":5}' http://127.0.0.1:8765/api/maps/v1/search
curl -fsS -H 'Content-Type: application/json' -d '{"lat":6.92443,"lon":126.28302}' http://127.0.0.1:8765/api/maps/v1/reverse
```

The targeted Node tests use the exact existing catalog and coverage data and intercept outbound fetch. The tests establish handler behavior, not a remote Worker CPU receipt, complete packaging, physical navigation accuracy or a deployment. The full CI workflow must run again for this exact source revision. The local API is intentionally not available on production or an ordinary remote preview.

## Next milestones and release gates

1. **Local road network**: obtain a lawful, documented OpenStreetMap regional extract (not the generalized display tiles), retain source version and ODbL notices, and separately review records with other provenance. Preserve routable topology, vehicle access, direction, turn restrictions, road type, ferries and bridges. Validate across all 26 barangays, including coastal/upland access. Never derive a road graph from points, tiles or proprietary routing results. Evaluate a separately hosted open-source routing engine (e.g. Valhalla or OSRM) with its own permitted endpoint, capacity and operating cost; do not use public demo servers for production. No paid hosting is authorized by this PR.
2. **Routing contract**: connect an independently verified, owned/authorized network to the reserved route endpoint; require validated profiles and actual geometry, distance, maneuvers and ETA; reject disconnected/inaccessible points. No fallback to straight-line fare estimates. Add reproducible synthetic restrictions and real-road acceptance tests.
3. **Live catalog and consumer integration**: incorporate validated active admin overrides and verified entrances in a fail-closed read path. Integrate the passenger/driver clients only after compatibility, privacy, latency and end-to-end road tests pass. Preserve stable location IDs, existing security boundaries and real GPS source. This API does not change their current behavior.
4. **Optional provider controls**: TomTom support's December 2026 reply explains that navigation requires an applicable separate written agreement, shared result caching is prohibited and client reuse is limited by actual response cache headers. Confirm commercial quoting, traffic overlay rights and active-trip sharing separately. Add explicit per-use allow controls, full Copyright API/logo attribution, permitted client retention, aggregate budget/pacing and isolated keys before enabling any TomTom service in this new API. No provider benchmarking without explicit written permission. Existing legacy routes in PR107 are still subject to those existing unresolved provider release gates; this change neither endorses their current licensing nor alters live behavior.
5. **Preview and rollout**: protect an isolated target with real environment identity and rate limits, establish Worker CPU/wall time and cost budgets, run browser and Android/iPhone tests, review data rights/privacy, compare current production source, and require an expressly authorized release. Do not merge the existing stacked PR or trigger its pilot deployment as a workaround. No protected APK signing or deployment in this phase.

Provenance and terms: see [`maps/README.md`](../../maps/README.md), [`maps/location-search-sources.json`](../../maps/location-search-sources.json) and [`PROVIDER-AND-PRIVACY-REVIEW.md`](PROVIDER-AND-PRIVACY-REVIEW.md). Keep proper third-party attribution and license terms; the Mati Maps name refers to the application interface and our own code, not exclusive rights to the geography.
