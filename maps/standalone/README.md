# Mati Maps unified API · release candidate v3

**Standalone private pilot, not an existing-backend integration.** This release consolidates the navigation lab, OpenStreetMap road API, place search, reverse lookup, dashboard, incident reporting and role authorization in one HTTPS service and one isolated D1 database. The code and test infrastructure under `maps/` do not modify the production app, backend, database, deployment configuration or admin. Do not merge PR #107 blindly: its earlier commits contain other changes.

## One-command verification

From the repository root with Node 24 and the existing dev dependencies (esbuild, Miniflare):
```sh
node maps/standalone/verify.mjs
```
This builds a temporary Worker, verifies the OSM snapshot checksum, runs the original map, road, field, guidance, traffic and report location tests plus compiled/normal routing parity; then tests the real Worker with disposable D1, migration preservation, server routes, blocked/reopened segments, search and reverse lookup, and driver/operator authorization. It never deploys or uses a real database.

## Single HTTPS service

- `/`: shared home portal; `/traffic`: operator dashboard; `/navigation`: GPS navigation, simulation, route planning, current test closure/traffic feed; `/driver-report`: mobile incident reports and receipts; `/docs`: interactive API guide with safe read-only request examples. The route planner supports searchable place names and advanced coordinate entry.
- `GET /v1/health`, `GET /v1/map/manifest` (snapshot and data download), `GET /v1/places/search?q=Dahican&limit=10`, `POST /v1/places/reverse` with lat/lon, `POST /v1/route` with from/to lat/lon + profile car/motorcycle. Routes have valid geometry, steps, estimated time, snap offsets, OSM segment keys, advisory revision and access cautions.
- The server uses build-time compact directed graph arrays from the unchanged OSM permission logic, validated SHA-256 and the same shortest-time algorithm with an admissible maximum-speed heuristic. Closures and only fresh directional aggregate observations affect the route. No straight-line fallback. Browser navigation remains device-local, periodically checks the shared advisory status, stops guidance on network loss/change, and requires a new route; coordinates never leave the browser for navigation.
- Approximate places/addresses do not prove access or a verified entrance. Original Dahican Beach and Cabuaya school remain unavailable; Dahican paved turn-off is a mapped road waypoint only. Cabuaya's pre-ford waypoint remains simulation-only, no claimed safe crossing.
- Platform private Site authorization remains the outer boundary. Trusted Sites signed-in identity maps the configured operator email (`MATI_OPERATOR_EMAIL` secret) to operator; all other admitted signed-in users are drivers. Drivers can open the home portal but cannot open the operator dashboard, query the admin queue or confirm/reopen closures. Receipt access is bound to a pseudonymous hash of the stable Site identity; operators can review all. Service-authenticated requests without visitor identity rely on **owner-private dispatch** and have operator access. Never make this Site public, and do not distribute the owner service credential. For real-driver testing, separately authorize named signed-in Site viewers (no editors), preserve private access and verify their actual identity and denials before onboarding. No users invited by this release.
- Additive SQL migration 0002 reporter access preserves prior isolated reports. No stored raw GPS, names or phone numbers; selected public road segment, status, and pseudonymous receipt scope only. Navigation sessions are not tracked. Server route coordinates are request inputs, never stored by the app.
- Standalone Worker is packed with `maps/traffic-management/dashboard/build.mjs --manifest /path/to/standalone/hosting.json --out dist`; manifest needs standalone project ID and D1 DB binding, no static key. Configure operator email securely through hosting runtime, not in source. Copy ordered migrations from dist/drizzle. Existing OSM gzip and attribution remain unchanged.

## Release gate

This is ready for private integration/pilot testing, **not certified for production transport**. Physical Android/iPhone GPS tests, verified road access/closures for Cabuaya and Dahican, real traffic data and operations procedures, actual admitted driver account tests, load/security review, monitoring/backup/retention, and separately approved production rollout remain gates. No paid TomTom dependency, no live traffic claim, no pedicab/tricycle profile, no guaranteed routes/ETAs. Do not route actual drivers through unverified closures or hazards based solely on this data.
