# Mati Maps Navigation Lab

Version 3 also hosts this lab under the same private traffic API service at `/navigation`. See [unified API release](../standalone/README.md) for connected advisories and server routes. The original standalone static preview remains available as a separate legacy test.

A standalone **development-only** navigation testing interface for the Mati City OSM routing prototype. It is not imported by or integrated with the existing MatiWheels booking backend, Worker, PWA, APK, passenger, driver, accounts, dispatch, production map endpoints, or deployment pipeline. This work is isolated to `maps/navigation-lab/` and focused tests in `tests/`. See [field-test protocol and access-point evidence](FIELD-TEST.md) for the explicit Dahican and Cabuaya waypoint options and the separate secure-preview export.

## Launch the lab

From the repository root (Node 24), on the PR branch:

```sh
node maps/navigation-lab/serve.mjs
```

Open **http://127.0.0.1:8789/maps/navigation-lab/** in a modern Chromium-based browser or another browser supporting module workers, `DecompressionStream`, secure-context Web Crypto and Canvas. The preview binds only to `127.0.0.1`. `MATI_LAB_PORT` can select a different local port. No build command, changes to account configuration, API key, PWA service worker, TomTom, or production service required. Do not publicly expose this preview process.

A phone cannot reach the desktop's loopback via its own `127.0.0.1`; the desktop preview is not a public URL. Mobile **layout** and **emulated browser GPS** have been tested. For an actual phone, use a locally running secure preview on that device or a separately approved protected HTTPS static preview of only the allowlisted assets. Do not change binding, CSP, production build/deployment, or MatiWheels backend to expose the lab. Actual Android/iOS compatibility, physical GNSS and road tests are still pending.

## Test workflows

1. **Plan a route.** The initial Baywalk → DOrSU route automatically calculates after the checked snapshot loads. Choose car or motorcycle, a known test journey, any location in the existing read-only catalog, map-selected endpoints, or latitude/longitude. Click Calculate route. Road distance, static ETA, turn instructions and the separate endpoint snap offsets appear. Blue geometry follows the router's actual road segments; requested pins and snapped points are not connected by artificial lines. Map labels and road geometry are schematic, not imagery; shaded polygons indicate Mati service coverage, not a complete land/water basemap.
2. **Simulate a drive.** Start simulation, pause, resume, stop or adjust playback (1×, 4×, 16×, 32×). Simulated fixes move at a synthetic 10 m/s along actual road geometry, use virtual timestamps and stop at the snapped destination. This is not a measured trip time or real GPS test. The small-screen guidance strip keeps next-turn text and pause/resume beside the map.
3. **Test failure and recovery.** In GPS fault tests, inject a weak 120 m accuracy fix or two intentionally displaced fixes. The real guidance engine suppresses unreliable instructions and recognizes off-route; resume recovers the synthetic position on the route. The original Dahican Beach and Cabuaya pins intentionally return unavailable from the city origin. Dahican has a paved Amihan-side turn-off and the existing north road approach; the closer Amihan-side lane is simulation-only until access restrictions are verified (including custom route coordinates). Cabuaya remains simulation-only before the mapped ford; a fresh OSM audit found the northern Magum-Cabuaya corridor has no continuous permitted route. The original pins are never replaced. See FIELD-TEST.md.
4. **Test device GPS.** Explicitly enable GPS and grant the browser location permission. A good fix can set the start; after two reliable off-route observations, the enabled Recalculate from GPS button explicitly replans from the latest good device fix. No automatic external requests or fabricated connectors. The raw fix, accuracy circle and matched position use the same map projection as roads and turn geometry. Follow position, zoom, pinch and drag are independent of route progress. Stop GPS ends the watcher and clears its displayed position. Leaving or hiding the tab stops GPS and pauses simulation. Permission denial, weak or stale fixes disable reroute and reliable guidance. Do not interact with the lab while driving; have a passenger operate it or stop safely.

## Isolation and data flow

- `serve.mjs` is a new, read-only loopback static-file preview server, not a routing API or change to the existing backend. Its exact allowlist includes this interface, the existing read-only OSM road snapshot and routing/guidance modules, and the existing public place and coverage geometry scripts. It serves no application bundles, account data or configuration and accepts only GET/HEAD; local Host/origin checks, CSP and no-store are enforced.
- `route-worker.mjs` downloads the bundled gzip from the same static origin once, verifies its pinned SHA-256 using Web Crypto, decompresses and builds the existing directed graph inside a browser worker. Calculates routes in the worker with the same service-area and profile rules. Route coordinates are only browser-worker messages; there are no route POST requests. A corrupt/missing snapshot fails closed.
- `road-map.mjs` draws actual OSM way geometries and the decoded coverage polygons with Canvas, north-up local-metre projection and zoom anchoring. No external tiles, geocoders, route providers, imagery or comparison services are requested. All coordinate markers use the same projection and fixed screen-size symbols. Not a complete map-display engine or exact geodetic projection for global use.
- `lab.mjs` runs the existing `advanceGuidance` on the device; `simulation.mjs` creates independent synthetic fixes. The interface does not record GPS traces, send locations over HTTP, use cookies, local/session storage, or IndexedDB. OS/browser geolocation permission and positioning services remain controlled by the device, not the lab. The OSM and ODbL attribution links are external only if a user deliberately follows them.
- The router snapshot is dated 2026-12-23T00:24:18Z, **65,735 road nodes, 3,747 way sections**. © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Boundary geometry: NAMRIA and PSA via OCHA COD-AB, CC BY-IGO 3.0 (see existing coverage documentation). Keep source notices and license when redistributing. See [road-routing README](../road-routing/README.md) for derivation, provenance, limitations and snapshot update procedure. Update the lab worker's pinned checksum and tests together only after verifying a deliberately refreshed dataset.

## Verification

```sh
node --test tests/mati-navigation-lab.test.js
node --test tests/mati-maps.test.js tests/mati-road-routing.test.js tests/mati-navigation-lab.test.js
```

The eight focused lab tests cover map coordinate round-trip, cursor-anchored zoom, fit on desktop/mobile, actual OSM route simulation and arrival, weak/off-route recovery, read-only static-server restrictions, actual worker protocol with both profiles/unresolved routes, corrupt snapshot rejection, and no production API/storage/provider integrations. The browser-worker tests adapt the messaging surface to Node's worker runtime; they do not substitute a different routing algorithm or data source.

An optional real-browser smoke test uses an independently installed Playwright (no repository dependency change):

```sh
# With Playwright and its Chromium installed in a separate development environment:
MATI_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
  node maps/navigation-lab/browser-smoke.mjs
# Optional: set MATI_CHROMIUM_EXECUTABLE to a separately installed browser binary.
# Optional: set MATI_LAB_SCREENSHOTS to a local output folder for QA screenshots.
```

The Chromium smoke checks desktop and 390 px mobile layout; default 7.00 km Baywalk–DOrSU route; 409 m market route (car/motorcycle); simulated maneuvers, faults, recovery and arrival; both unavailable presets; emulated GPS permission/fix, off-route and manual reroute, GPS stop; mobile guidance action and zoom; no page errors and no network requests outside the loopback static origin. It uses synthetic/emulated GPS, not a real device. Example distances and times are computed test outputs, not field validation. Static ETA has no traffic data and does not establish fares.

## Next gates (not implemented by this phase)

Validate on physical Android and iOS devices, including actual GNSS errors and turns at intersections with a passenger operating the lab. Confirm mapped access points and road connectivity in the unresolved Cabuaya and Dahican cases; see [FIELD-TEST.md](FIELD-TEST.md). Validate more restrictions, real vehicle travel times, turn/roundabout accuracy, traffic closures, and map data freshness. No pedicab or tricycle profile, live traffic, speech or production rollout. Do not merge the draft PR into production or integrate with passenger/driver apps without a separate review: earlier PR work already includes backend changes, while this addition is isolated.
