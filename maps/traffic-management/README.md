# Mati Maps road closures & traffic management (development API)

**Separate service, separate SQLite database, no MatiWheels backend integration.**
This local prototype layers temporary restrictions and operator-supplied speed
aggregates onto the existing pinned OpenStreetMap road graph. It is not a
real-time traffic feed and is not a certified navigation system. The private
static HTTPS testing preview does not yet use this service. No new public
endpoint, admin login integration, production deployment, PWA or APK change.

## Run locally (Node 24+)

Use a dedicated private absolute data directory, distinct from every existing
MatiWheels project or data store. Provision two different random secrets
(at least 32 characters) in the local environment using your secret manager.
Never put these in JS, the PR, client apps, or screenshots.

```sh
mkdir -m 700 "$HOME/mati-maps-traffic-dev"
export MATI_TRAFFIC_DATA_DIR="$HOME/mati-maps-traffic-dev"
# Set MATI_TRAFFIC_ADMIN_TOKEN and MATI_TRAFFIC_REPORTER_TOKEN securely.
node maps/traffic-management/server.mjs
```

Listens only on `127.0.0.1:8790` (optional MATI_TRAFFIC_PORT), rejecting
browser origins and non-loopback connections. The database
`mati-maps-traffic.sqlite` is created with private permissions, retains reports,
confirmed closures, latest directional aggregate and an action audit trail.
It is tied to the exact road snapshot checksum; a changed snapshot requires
explicit migration and revalidation rather than silently losing restrictions.
Never copy the database into a frontend bundle. An unreadable or incompatible
store fails closed (service unavailable), not a fallback to unfiltered routing.

Each endpoint uses an Authorization: Bearer token. Reporter token can submit
pending reports and read routes/advisories; admin token also enables review,
renewal, reopening and aggregate submission. The development shared tokens
are **not** per-driver identity or production authentication.

## API

All POST bodies are JSON. All times are Unix milliseconds. Obtain the exact
canonical segment key `wayId:smallerNodeId:largerNodeId` from the route output
or segment lookup. Closures affect both directions and both supported vehicle
profiles on that exact edge. Do not infer a closure from proximity, names or
GPS deviation, and report each affected edge if a closure spans several.

| Method and endpoint | Role | Body or response |
|---|---|---|
| GET /v1/health | either | dataset, revision, counts, explicit no-live-feed status |
| GET /v1/segments?wayId=... | either | known permitted OSM segment keys, coordinates |
| POST /v1/route | either | from/to {lat,lon}, profile (car/motorcycle); route, exact segment keys, traffic coverage, caution |
| POST /v1/route/check | either | snapshotSha256, segmentKeys (remaining route); rerouteRequired and blockedSegments |
| GET /v1/advisories | either | current closures including review-required, fresh direction-specific traffic indicators and geometry |
| POST /v1/reports | either | segmentKey, kind (closure/congestion), reason |
| GET /v1/admin/reports | admin | review queue and recent reports |
| POST /v1/admin/reports/:id/review | admin | decision confirm/dismiss; confirm requires evidence, closure confirm also reviewAt |
| POST /v1/admin/closures/:segmentKey/renew | admin | evidence, reviewAt |
| POST /v1/admin/closures/:segmentKey/reopen | admin | evidence |
| POST /v1/admin/traffic | admin | profile, wayId, fromNodeId, toNodeId, speedKph, sampleCount, observedAt, evidence |

Closure reasons: flooding, landslide, construction, accident, event, other.
Congestion reports use reason congestion. Evidence is an operator declaration
of official-notice or field-verified (not independent verification by the API).
Review a closure only after confirming it using a current reliable source.
Review time must be in the future, at most seven days ahead. A dismissed or
pending report never modifies the graph. Confirmed congestion reports are
review records only; no speed is fabricated.

An overdue closure remains blocked and clearly marked review-required.
Renew it if the road remains closed, or explicitly reopen after independent
confirmation. Closed interior snap points fail rather than shifting to an
unrelated road. If a legal alternate does not exist, return an unavailable
route. The OSM one-way, access, turn, ford and deteriorated-way restrictions
still apply even after reopening. Routes leaving Mati or using the reviewed
Amihan lane retain simulation-only cautions.

Traffic is a separate directional aggregate by vehicle profile. The trusted
operator must obtain at least five independent representative observations
without uploading individual GPS records, verify the source, and supply the
aggregate directly; the API validates count and freshness but cannot prove
independence or accuracy. Fresh observations expire after 15 minutes, never
raise base speed, and never alone imply a closure. Heavy (at most 50% of base
speed), moderate (at most 75%) and no-significant-slowdown indicators are
relative to the static OSM model, not real-time congestion certifications.
Unknown/unobserved roads have no indicator, never a fabricated green status.
Route ETAs explicitly distinguish static estimates from partially or wholly
observed segments. No live third-party traffic feed, raw GPS ingestion, or
automatic vehicle telemetry is implemented.

To integrate a future isolated navigation client, fetch the route, poll
advisories/check the remaining route periodically and before restarting a
journey, and safely request a new route when a closure intersects it.
Traffic expiry changes freshness without incrementing revision; refresh
even when revision is unchanged. If API unavailable, display data unavailable,
do not assert roads are open or automatically substitute stale unfiltered routes.
Do not handle route changes while driving. Until a separate HTTPS service
and authenticated admin/driver UI are designed and reviewed, do not expose
this development port to the internet or put either shared token in a browser.
Production hardening (per-user authorization, rate limiting, durable backups,
retention policy, monitoring, accessibility, safe mobile guidance and field
validation) is still required.

## Tests

```sh
node --test tests/mati-traffic-management.test.js
```

The tests use temporary databases and synthetic traffic/closures. Real
OSM regression tests simulate a closure on the Dahican paved-road route and
verify exclusion or safe failure and preservation of Cabuaya restrictions.
No actual road closures or traffic observations are asserted; no production
stores are created or modified by these tests.
