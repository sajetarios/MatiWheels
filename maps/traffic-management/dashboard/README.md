# Mati Maps Traffic Management Dashboard

**Version 3 supersedes the version 1–2 hosting limitations below.** See [unified API release](../../standalone/README.md) for the current server-side route API, integrated live-GPS test navigation and role checks. Prior version details are retained for history.

Owner-private HTTPS **test environment**. All records entered here are simulated
testing records, not confirmed actual road conditions. Public or production
deployment is out of scope. No changes to MatiWheels backend, database, booking,
passenger or driver app, PWA, APK or the earlier static navigation preview.

Architecture:
- A hosted adapter of the local traffic-management API exposes /v1/health,
  /v1/advisories, /v1/segments, /v1/reports, /v1/admin/reports and the same
  confirmation, dismissal, renewal, reopening, directional traffic and route
  check endpoints. Dedicated Sites D1 SQLite storage; schema migrations only.
- Sites dispatch's confirmed owner-only audience is the hosted authorization
  boundary; the adapter rejects cross-origin mutations and non-JSON bodies.
  The local Node API keeps its distinct bearer roles. The hosted test
  dashboard intentionally has one owner/operator, not real driver accounts.
  No browser or server source contains shared API tokens.
- The build-time exact permitted segment catalog is derived from both vehicle
  graphs of the verified pinned OSM archive. The administration API validates
  every submitted segment/direction against the catalog. Same rules for
  closures pending review, explicit reopening, 15-minute traffic expiry,
  and at least five operator-entered observations. No live traffic feed or raw GPS.
- Cloudflare's server memory limit cannot accommodate the measured full routing
  graphs. Route calculation therefore runs in the dashboard's browser worker
  using the unchanged OSM router and traffic overlay, verified data SHA and
  current HTTPS advisories. No route coordinates are collected. Version 1–2 returned 501 for hosted /v1/route; version 3 replaces this with a compact, verified server route calculation. The local development Node API also supports server-side /v1/route.
  The dashboard refreshes current advisories on writes and every 30 seconds,
  recalculates on changes, and removes the route on an API failure.
- Real OSM road geometry, route selection, segment lookup, closure review and
  direction-specific traffic indicators. Data is initially empty, never
  fabricated as live. Existing Cabuaya ford restrictions and Dahican access
  cautions preserved. The dashboard is not a driving navigation tool.

## Build and local tests

From repository root, prepare a separate Sites Worker manifest with the new
project id and a D1 binding named DB, no static field. Then:
```sh
node maps/traffic-management/dashboard/build.mjs --manifest /absolute/path/hosting.json --out dist
node maps/traffic-management/dashboard/test-hosted.mjs
```

The build embeds only the required verified static assets and compressed
permitted-edge catalog in a single Worker module, copies the separate ordered
SQL migration to the deployable drizzle directory, and validates the pinned
road dataset checksum. Test script uses a disposable local Miniflare D1
database, not any hosted or production database; it requires the repository's
existing Miniflare dev dependency. The Site's owner-only access policy must be
confirmed before deploying. Do not expose the API publicly without independent
authentication, rate limits, audit access, retention/backups, further field
testing and authorization design. Physical phone testing remains pending.

## Driver road-incident interface (Version 2)

Open `/driver-report` on the same owner-private HTTPS test Site. This is a
standalone mobile-first page, **not** the existing MatiWheels driver application.
It uses the same isolated D1 review queue, and the operator dashboard links to
it. Private access is unchanged; the page has no admin controls, but the Site
still has a single owner account (not independent real-driver permissions).
Do not invite actual drivers or widen this Site's audience without a separate
reporter authorization design that prevents access to privileged endpoints.

- Search permitted OSM roads by name, barangay, or way ID; view and select an
  exact segment on the local road map. Quick areas are explicitly simulated.
  Catalog is generated from the same pinned OSM graph and existing Mati
  coverage boundary, with canonical keys and a verified gzip SHA-256. A
  segment is reportable when its midpoint belongs to the existing boundary.
- Optional one-time precise GPS is processed on the device; stale, invalid or
  weak (>35 m) readings and points more than 60 m from eligible segments
  cannot suggest a GPS match. A candidate is not automatically selected or
  verified as closed. No raw GPS, identity, photos, notes or continuous
  tracking are sent or saved. Use the page only when stationary.
- `POST /v1/driver/reports` takes `requestId` (random UUID v4),
  `segmentKey`, `kind`, `reason`; rejects extra fields, noncanonical IDs,
  unsupported segments and out-of-area sections. Writes are pending, with
  source driver-test. Retrying the same UUID and payload returns the same
  report; changing the payload for an existing receipt fails. Same-origin
  and the existing owner-private platform access protections still apply.
- `GET /v1/driver/reports/:id` checks a driver-test receipt status only.
  The browser stores the latest receipt and any unconfirmed request in the
  tab's sessionStorage, not raw GPS. No automatic report retry on lost
  connectivity; the tester can check and retry the same ID. All reports are
  simulated, not emergency notifications.
- The additive migration `0001_driver_reporting.sql` adds the report source
  with default operator, preserving earlier isolated records. The dashboard
  labels driver-test entries and refreshes every 30 seconds. Only explicit
  operator confirmation creates a closure; congestion reports never invent
  traffic speed. The original D1 migration remains unchanged.
- Test the pure location rules with
  `node --test maps/traffic-management/dashboard/test-report-location.mjs`,
  and run the updated hosted integration test. Android and iPhone physical
  GPS permissions and signed-in mobile field tests remain to be performed.

The standalone hosted home portal is at `/`, and the operator-only dashboard is at `/traffic`. Shared navigation links the route planner, incident reporting and API guide.

## Operational release 3.1.0

The managed standalone dashboard now uses migration 0003 (`ops_*` tables), a production-style incident review interface requiring actual evidence, and the authoritative route API. Older descriptions above refer to the archived pilot. Old simulated records are preserved but never used in operational routing. Do not perform synthetic writes on the live service. Exercise write workflows in a disposable local database.
