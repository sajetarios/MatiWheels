# Separate Mati Maps Traffic Management Dashboard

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
  current HTTPS advisories. No route coordinates are collected. The hosted
  /v1/route endpoint explicitly returns 501 with device-local guidance; the
  local development Node API still supports server-side /v1/route.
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
