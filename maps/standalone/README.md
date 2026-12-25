# Mati Maps standalone operational API · 3.1.0

Independent OpenStreetMap routing, place search, device-local turn guidance, road incident reports and operator-managed road advisories. Deployed privately over HTTPS; **not connected to the existing MatiWheels backend, dispatch, admin, passenger or driver applications**.

## Operational records and security

- Migration `0003_operational_records.sql` creates separate `ops_*` tables in the dedicated Mati Maps database. No prior simulated report, closure, audit item, pending browser submission or speed observation is promoted to operational data. Existing test tables remain intact. New actual reports use new receipt IDs.
- Only signed-in admitted viewers can use the private Site. Operator identity is configured with the existing secret; the operator alone can confirm, renew or reopen closures and record measured traffic. Pending reports are never treated as closures. Confirm using actual field verification or an official notice. Unobserved traffic is unknown; no automatic live traffic feed.
- Do not distribute owner service credentials or make this Site public. Independent integration requires separately authorized service access and named driver admission. No access permissions were widened.
- The routing API accepts selected endpoint coordinates over HTTPS only when a route is explicitly requested. The app does not store route inputs or upload the ongoing GPS tracking stream. Live GPS guidance/progress, raw fixes and field validation remain on device. Incident requests contain only the selected road segment, incident kind/reason, receipt ID and pseudonymous account scope.

## URLs and API

- `/`: home; `/navigation`: place-name and one-time current-location route planning, map, GPS guidance; `/driver-report`: actual incident intake and receipts; `/traffic`: operator dashboard; `/docs`: API guide, read-only examples (never submit sample incidents).
- `GET /v1/health`, `GET /v1/map/manifest`, `GET /v1/places/search?q=Dahican`, `POST /v1/places/reverse`, `POST /v1/route` (from/to lat/lon, car or motorcycle), `GET /v1/advisories`, `POST /v1/route/check` (snapshot SHA and segment keys). The version is 3.1.0, environment is `standalone-operations`. Routing response includes geometry, steps, estimated duration, snap offsets, access caution, current management revision and segment keys.
- Managed route planner and dashboard now call the same server router; mobile devices no longer construct duplicate road-routing graphs. The pinned road snapshot is browser-cached only by its exact checksum. Bounded read-only calls retry temporary service failures; no unsafe automatic retry of mutations. Incident submission has idempotent receipt retries.
- Route checks verify the current route's exact segment keys, rather than discarding the route whenever an unrelated advisory changes. On connectivity/advisory failure, retain the route as a preview and pause guidance; a restored connection requires a successful check before starting guidance again. Confirmed route closures require a fresh route; estimates remain estimates.
- Road data © OpenStreetMap contributors, ODbL; boundaries NAMRIA/PSA via OCHA, CC BY-IGO 3.0. No TomTom dependency.

## Verification and release limitations

```sh
node maps/standalone/verify.mjs
```

Builds a temporary isolated Worker, tests OSM checksum, original road/guidance/model behavior, compact graph parity, API retries, operational/test record isolation, concurrent routing, closure exclusion, origin and role checks, receipt ownership, and real local D1. Does not touch the hosted database. Standalone deploy build: `node maps/traffic-management/dashboard/build.mjs --manifest /path/to/standalone/hosting.json --out dist`; existing hosting configuration and runtime secrets are retained.

Mati Maps is operational as a private standalone service, not field-certified transport navigation. API readiness is separate from fleet production readiness (`productionReady:false`, `fieldValidation:pending`). Physical Android/iPhone supervised GPS, safe road access verification for Cabuaya/Dahican, actual admitted driver accounts, response monitoring, backup and retention, and security/load review are prerequisites for a separate fleet rollout. Dahican's mapped paved turn-off is not guaranteed beach entry; original pins and Cabuaya unsafe/unconnected routes remain refused or preview-only. Never replace a refused route with a straight line.

Integration contract and remaining evidence: [INTEGRATION.md](INTEGRATION.md).
