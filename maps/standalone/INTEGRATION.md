# Mati Maps 3.2 — independent integration contract

This release provides authenticated private planning, road advisory checks and an explicit fleet gate. It does not deploy, modify or connect to MatiWheels production, admin or database. No TomTom material or routing is used.

- GET /v1/integration/status: schema/version/snapshot, planningReady, fleetReady, productionReady and outstanding gates.
- GET /v1/access/waypoints: explicit coordinates plus mapped-road-approach or preview-only; never substitute an approach for the original destination. No entrance/parking is verified.
- POST /v1/route: {from:{lat,lon},to:{lat,lon},profile:"car"|"motorcycle"}. HTTP 200 mapped route, geometry, maneuvers, segment keys, caution, management revision and snapshot. HTTP 422 means unavailable: never replace it with a straight line. Display caution notes, reject preview-only for actual guidance, refresh confirmed closures via /v1/route/check before resuming. No automatic live traffic feed.
- POST /v1/fleet/route: HTTP 409 fleet-verification-required. No fleet dispatch yet.
- /verification: operator-only GPS evidence collection. On a physical Android Chrome and iPhone Safari, a passenger can record aggregate real GPS quality and manually observed outcomes on a familiar legal city trip. Reports are downloaded and reviewed locally, not uploaded. No raw GPS trace is retained. A complete report is self-reported evidence, not independent proof. Do not deliberately drive off route or visit unsafe roads.

`integration-client.mjs` is an independent planning adapter; inject an authorized same-origin transport (for example requestJson in service-client.mjs). It explicitly marks results planning-only and refuses fleet dispatch, even if a remote status mistakenly claims ready. Do not use Sites owner service credentials in MatiWheels, mobile apps or browser bundles. Future integration requires a separately scoped, revocable server identity, approved origin/authentication, quotas, monitoring, incident staffing and OSM refresh/review. No credential, production integration, or deployment authority has been provisioned by this release.

## Road access review — 25 December 2026

The pinned 23 December OSM graph accepts the Dahican-Lawigan Road paved turn-off (OSM way 159475229); the original beach pin remains beyond the 60 m snap limit. The turn-off is **not a parking space or verified entrance**. The closer access lane (208235207) remains preview-only. The city historically discussed access near Amihan and hours ([Manila Bulletin, May 2024](https://mb.com.ph/2024/5/23/mati-city-to-build-bay-watch-tower-at-dahican-beach)); this does not establish current permission or parking.

Cabuaya school remains disconnected under permitted-vehicle policy. Southern approach includes mapped ford node 6133925487, north corridor includes severely deteriorated way 301605799. [PNA July 2025](https://www.pna.gov.ph/articles/1253636) reports a past Macambol barricade removal; [DPWH March 2026 procurement](https://www.youtube.com/watch?v=Ap1ShTS3L7Y) describes Langka–Luban–Cabuaya works, not proof of completed, public, safe connectivity. No current official confirmation of a continuous passable route was established. Do not relax routing restrictions, assume a road is closed without verified evidence, or direct drivers to test a crossing.

Review current official notices and entrance/parking evidence, then refresh the licensed road graph if needed. A separate release decision must reconcile physical device outcomes, road access and service authentication. No production readiness claim follows from software tests alone.
