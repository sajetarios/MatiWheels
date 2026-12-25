# MatiWheels routing operations

## Current entitlement and release gate — 22 December 2026

An account, API key, readiness flag or description in an earlier PR is not a
provider license grant. The bounded setup-history review found instructions to
verify TomTom entitlement, but no provider-issued navigation/caching agreement
or completed verification record. See the initial [routing setup](https://github.com/sajetarios/MatiWheels/commit/0915a890a02a00bcb1613b9af50cbc7885b7d53f)
and [map readiness change](https://github.com/sajetarios/MatiWheels/commit/c3a5e9ad8d8d055f76ba56665aeaa619c4d4ae1e).

The [current TomTom terms](https://docs.tomtom.com/legal/terms-and-conditions)
require review of navigation rights, active-trip storage, shared result caching,
attribution and validation methods for the actual agreement. Do not infer those
rights from the general commercial-use FAQ or from using an API instead of an SDK.
Account metadata inspection and passing synthetic tests do not close this gate.

The source follow-up excludes TomTom from the shared fare-distance cache, and
the map gateway/application byte cache obey explicit upstream permission and
remaining lifetime. These changes do not establish permission for active-trip
route snapshots or control MapLibre's separate rendered/offscreen tile retention.
Applicable rights, complete provider attribution, actual Worker performance,
isolated preview and physical/geographic acceptance remain release requirements.
No provider, billing or production configuration is activated by this document.

## Production selection

For live turn-by-turn navigation (`op: "route"`), MatiWheels prioritizes **TomTom** first when configured and within budget so drivers and passengers receive live traffic ETAs and road-aligned congestion data, failing over to attested Valhalla, ORS, Geoapify, then attested OSRM when TomTom is unavailable or throttled. For passenger fare distance quotes (`op: "fare"`), the cost-saving order remains attested Valhalla, ORS, Geoapify, TomTom, then attested OSRM.

## Navigation accuracy, fastest route & live traffic (v0.51)

- **Heading & road snapping**: Drivers forward validated moving heading (`vehicleHeading` for TomTom, `bearings` for ORS/OSRM, `locations[0].heading` for Valhalla). Provider heading hints do not prove correct road matching. Pedicabs (`v=2`) use the existing motor-vehicle modes and speed constraints, not bicycle/footpath profiles; legal local road access still requires verified restrictions and field acceptance.
- **Fastest-route selection & alternatives**: Providers request up to 2 alternative routes (`maxAlternatives=2` for TomTom, `alternative_routes` for ORS, `alternates` for Valhalla, `alternatives=true` for OSRM). Explicitly closed/restricted candidates are excluded before ranking. Remaining candidates are ranked by reliable ETA and route penalties, and small automatic refresh changes are suppressed. Drivers can switch among eligible fetched alternatives (`op: "selectRoute"`) at zero additional provider quota; originating-provider prohibitions cannot be cleared by an unverified fallback.
- **Hybrid road-aligned traffic overlays**: OpenFreeMap / Mati PMTiles basemaps remain the default map architecture, with server-proxied TomTom Orbis Traffic Flow raster tiles (`/maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}?apiVersion=2&tileSize=512&style=light`) layered below active route geometry on both driver and passenger maps whenever TomTom map readiness is enabled (`trafficOverlay: true`). A compact Traffic ON/OFF control, 4-level traffic legend (Green free-flowing, Orange moderate, Red heavy, Dark red severe/closure), and last-updated timestamp clearly distinguish live traffic, historical estimates, and unavailable traffic data.

## Navigation recovery (v0.49)

The native 3D map uses MapLibre expression filters throughout. Leaflet remains
visible until the renderer has both usable basemap content and valid route
layers. Failed source loads, WebGL loss, and a sustained empty vector view
restore the street map and expose a retry button. Retrying disposes the previous
renderer before creating another one.

Transient route failures retry after 60, 120, 240, then at most 300 seconds.
Longer server cooldowns still take precedence. Reconnection and foregrounding
can resume recovery only for an active, consented driver trip with fresh,
precise GPS. A cached route retains its original expiry while carrying the
latest refresh failure and retry deadline; it cannot turn a failed request into
a successful refresh. Off-route updates are labelled separately from expired
traffic reports. All configured routing providers are accepted by both clients.

`npm test` covers renderer lifecycle, style validation, routing cooldowns and
cached-route recovery. `python tests/navigation.py` runs mobile Chromium and
WebKit checks with synthetic GPS, vector tiles and provider failures. These
checks do not replace the final iPhone Safari and Android Chrome drive check.

## Historical pilot release scope

Version 0.32 integrates routing into the existing Cloudflare Pages Worker and
central D1 database. The deployment target remains
`https://matiwheels-pilot.pages.dev`, with the existing Passenger, Driver and
Super Admin interfaces and Android package IDs. Preparing this source does not
mean the release is deployed or the provider accounts are configured.

The traffic adapter uses TomTom Routing API v1 (TomTom Maps) for traffic
routes and guidance instructions. The key is read only from the Worker's
`TOMTOM_API_KEY` secret. It is absent from client assets, Android WebViews, API
responses and application logs. The API URL in server memory includes the v1
key parameter and must never be added to tracing or error output.

Map/traffic overlays use separate API products and counters from routing.
Current source can request Orbis raster-flow tiles when explicitly configured;
do not use the earlier routing-only release description to estimate overlay use.

## Provider setup

These legacy binding instructions describe the pilot. The official application
uses its dedicated `OFFICIAL_DB` identity and composed shared-admin release;
do not copy a pilot deployment or attach an official preview to production D1.

1. Establish the applicable provider agreement for the intended use and resolve
   the current entitlement gate above. In the existing TomTom account, confirm
   **Freemium**, the actual API products, allowance and reset date. Do not buy
   credits, enable automatic top-ups or
   upgrade the plan. Create a dedicated MatiWheels server key with Routing API
   / TomTom Maps access only. Where offered, reduce QPS to the application's
   four-per-second ceiling. Cloudflare has no guaranteed static outbound IP,
   so do not invent an IP allowlist or a browser referrer restriction for this
   server key.
2. In the existing Cloudflare Pages project's **Production → Variables and
   secrets**, add **Secret** `TOMTOM_API_KEY`. Do not use a plaintext variable,
   build-time public variable, repository file or APK resource.
3. Keep the existing `DB` binding and the existing authentication/media secrets.
   The checked-in Wrangler database identifier is for local tests only.
4. Confirm the account is on Cloudflare Free. The application does not upgrade
   plans or purchase allowances. Platform limits can pause service; they are
   not a guarantee of unlimited availability.
5. Verify a controlled route in Mati after the checked release is live. Confirm
   both assigned devices receive the same route revision and provider, and
   review the private usage counters. Do not use real passenger identities for
   provider configuration tests.

TomTom currently publishes 20,000 free Routing API requests monthly. The
application defaults are deliberately below that published allowance, and
must still be checked against the specific account. Freemium itself blocks
requests after its allowance is exhausted. Other projects or keys sharing the
account can consume the account allowance.

## Budget controls

| Setting | Default | Behavior |
| --- | ---: | --- |
| `TOMTOM_DAILY_LIMIT` | 600 | Daily UTC ceiling; configurable up to 2,250 |
| `TOMTOM_MONTHLY_LIMIT` | 18,000 | Calendar-month and rolling 31-day ceiling; cannot exceed 18,000 |
| `TOMTOM_EXTERNAL_RESERVE` | 0 | Deduct an allowance reserved for other apps or keys |
| `ROUTING_DISABLED` | false | Set exactly `true` to pause provider calls |
| `OSRM_DAILY_LIMIT` | 600 | Separate allowance for an eligible fallback |
| `OSRM_MONTHLY_LIMIT` | 18,000 | Separate monthly and rolling fallback allowance |

Use nonnegative whole numbers. Invalid numeric configuration stops that
provider rather than raising its budget. Daily, monthly and rolling ceilings
must all have capacity before an outbound request starts.

Reservations use atomic D1 transactions, including a per-ride lease and
provider pacing shared within that database. Separate pilot/official/preview
databases and external callers need an aggregate allocation and pacing plan;
these counters are not account-wide. Failed requests and timeouts remain counted, because an
uncertain response may already have consumed the upstream allowance. Usage
storage failure prevents new provider requests. HTTP 429 honors a bounded
`Retry-After` cooldown; authentication failures pause the provider for a day.
No provider error body or secret is copied into the client response.

Super Admin has **Routing & usage**, with provider readiness, daily and
protected monthly budgets, alerts at 50%, 75% and 90%, and 7/14/31-day charts.
It polls a small authenticated usage response every 15 seconds while visible.
These are **MatiWheels-measured outbound reservations**, not account-wide live
TomTom analytics. TomTom's dashboard aggregates once daily; requests made today
appear there the next day.

## Commercially permitted OSRM fallback

OSRM is optional until an eligible server is verified. Configure all of:

```text
OSRM_BASE_URL=https://your-owned-or-licensed-routing-host.example
OSRM_COMMERCIAL_USE_CONFIRMED=true
OSRM_FREE_PLAN_CONFIRMED=true
```

These flags are an operator attestation, not a license grant. Establish the
endpoint's commercial-use permission, geographic coverage, privacy terms,
quotas and absence of paid overages before enabling it. The adapter requires
HTTPS, disallows embedded credentials and redirects, and blocks known public
demo hosts. TomTom failure or exhaustion can use this fallback only while its
own request budget has capacity. OSRM does not provide live traffic in this
integration, and the maps label its ETA accordingly.

The OSRM project describes the shared FOSSGIS demo service at
`router.project-osrm.org` and `routing.openstreetmap.de` as noncommercial.
FOSSGIS's full terms allow limited commercial use only when its service is
incidental to the online offering, such as a website's directions sketch.
That exception does not establish permission for MatiWheels' navigation and
ETA features, so these hosts remain blocked. A verified free commercial
endpoint covering Mati has not been provisioned by this source change.
Cloudflare Containers require a paid Workers plan, so deploying native OSRM
there would violate the free-infrastructure requirement.

If neither provider is available, the app reports routing unavailable or a
protection notice. An unexpired route can remain visible with its freshness
status; no synthetic traffic ETA is presented as a live provider result.

## Shared route and navigation lifecycle

- Only the assigned, authenticated driver can request routing for the current
  pickup or destination leg. The Worker derives both endpoints from the
  central ride and fresh shared GPS; arbitrary client coordinates are rejected.
- Passenger and driver get the same route snapshot, revision, provider, traffic
  delay and timestamps. Passengers do not create additional provider requests.
- Moving, visible navigation refreshes traffic after 90 seconds. Stationary
  navigation can refresh after 300 seconds. Both require consent and accurate,
  fresh GPS. Hidden pages do not request these updates.
- Confirmed deviation uses a minimum 6-second interval after a successful route and a threshold of
  `max(32 metres, GPS accuracy × 1.6)`. Weak/stale observations cannot trigger
  spending or spoken guidance.
- Traffic is fresh for 90 seconds; the delay badge says it was measured at the
  last update. GPS progress adjusts the remaining estimate without claiming a
  new traffic observation. Routes expire after ten minutes.
- Route data belongs only to the current trip. Stop-sharing, session and leg
  changes, and trip completion clear snapshots. Expired records are physically
  removed on subsequent reads or routing activity. No independent cleanup
  scheduler or reusable route archive is introduced.
- Voice remains opt-in through existing browser speech or Android native TTS.
  Background, offline, weak-GPS and expired-route states stop spoken guidance.
  Guidance never advances a ride or changes its fare automatically.

TomTom lists Philippines routing and real-time traffic coverage; that does not
promise live observations on every Mati street. Motorcycle routing uses the
provider's motorcycle profile. Pedicabs use a road profile with motorways
avoided; this does not certify local tricycle restrictions or replace road
signs and driver judgment. No paid Navigation SDK is included.

## Verification and deployment

The existing `feature/central-pilot` push workflow remains the release gate:

All verification checks run on branch pushes regardless of account readiness.
Production deployment additionally requires both repository Actions variables
`MW_AUTO_DEPLOY=true` and `MW_ROUTING_READY=true`. Keep `MW_ROUTING_READY` absent
or false until the real TomTom Freemium entitlement and Routing API key are
verified and production account configuration, including the encrypted
`TOMTOM_API_KEY` secret, is complete. An absent or false readiness variable skips
the deployment job; it does not turn an account setup blocker into a failed
verification check. This explicit account readiness authorization gate does not
override the protected environment, successful checks, branch freshness, secret
type, existing binding or migration requirements below.

1. Build, Node tests, dependency audit and browser navigation/discovery/admin
   checks.
2. Synthetic D1 restore and full ride exchange tests, including Android emulator
   and mobile WebKit.
3. The protected `matiwheels-production` environment verifies the current branch
   commit, existing Pages project/production branch, original D1 UUID and secret
   type. `cloud/prepare-production.js` only creates the reviewed routing tables
   and indexes from `cloud/migrations/0002-routing.sql`. It rejects unrelated
   SQL, schema conflicts and uncertain writes.
4. Upload the checked bundle outside the checkout, retaining dashboard bindings
   and secrets. Verify the public release metadata and both role pages match
   the checked version and commit.

The deployment token needs Pages and D1 access for verification and additive
migration. A Pages-only token causes a safe stop before upload. Do not widen
token permissions without the owner's authorization. The helper never falls
back to the sample local database.

The full local test suite uses synthetic provider responses and locations.
Passing it does not prove a real TomTom key's entitlement, actual Mati route
quality or physical-device GPS/speech behavior. Required GitHub checks and a
controlled production smoke check remain release evidence.

## Android and iOS release

The production Android build uses `build-central.sh` with version 0.32/code 32,
the existing production origin, `MW_PILOT_ACCESS=app`, and the original private
keystore/password supplied through private environment values. Preserve
`ph.matiwheels.pilot.passenger` and `ph.matiwheels.pilot.driver` and compare
signer certificate digests with the previous delivered APKs. A disposable test
key is not an update for installed production packages. No private key or
password belongs in Git or build logs.

The iOS deliverable remains the existing hosted PWA. It receives the versioned
assets on refresh/reopen after publication. This source contains no service
worker and does not claim offline cold-start navigation or background iOS GPS.

## Primary references

- [TomTom pricing](https://docs.tomtom.com/pricing)
- [Freemium and top-ups](https://docs.tomtom.com/platform/documentation/my-tomtom/plans-balance-and-top-ups)
- [Calculate Route v1](https://docs.tomtom.com/routing-api/documentation/tomtom-maps/v1/calculate-route)
- [Guidance instructions](https://docs.tomtom.com/routing-api/documentation/tomtom-maps/v1/guidance-instructions)
- [Philippines market coverage](https://docs.tomtom.com/routing-api/documentation/tomtom-maps/v1/product-information/market-coverage)
- [TomTom Analytics freshness](https://docs.tomtom.com/platform/documentation/my-tomtom/dashboard-analytics-faqs)
- [OSRM demo policy](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server)
- [FOSSGIS full usage terms, official website source](https://github.com/fossgis/fossgis-webseite/blob/master/content/arbeitsgruppen/osm-server/nutzungsbedingungen.md)
- [Cloudflare Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/)
- [D1 query API](https://developers.cloudflare.com/api/d1/methods/query/)

## Provider adapters and local budgets

The source has independently configured adapters. The Production selection
section describes current navigation versus fare ordering. Each provider's
actual account, terms, endpoint coverage, privacy conditions and output rights
must be verified before activation; the limits below are application ceilings,
not a provider entitlement or a guarantee of free operation. Keys remain Worker
secrets and are not exposed to clients.

| Provider | Secret / Env | Default Daily Cap | Default Monthly Cap | Notes |
| --- | --- | ---: | ---: | --- |
| OpenRouteService | `ORS_API_KEY` | 1,800 | 50,000 | Existing motor-vehicle `driving-car` request profile |
| Geoapify | `GEOAPIFY_API_KEY` | 2,500 | 70,000 | `motorcycle` for motorcycle; `drive` for other vehicle classes |
| Valhalla (self-hosted) | `VALHALLA_BASE_URL` + `VALHALLA_COMMERCIAL_USE_CONFIRMED=true` + `VALHALLA_FREE_PLAN_CONFIRMED=true` | 2,000 | 50,000 | Attested endpoint; `motorcycle` or `auto` request profile |
| TomTom | `TOMTOM_API_KEY` | 600 | 18,000 | Navigation-first/fare fallback only when configured and permitted |
| OSRM (attested) | `OSRM_BASE_URL` + attestation flags | 600 | 18,000 | Optional fallback |

Usage for `ors`, `geoapify`, and `valhalla` is tracked atomically in
`routing_v2_usage` and `routing_v2_state`. The five-minute shared fare cache is
limited to eligible, currently configured non-TomTom providers. A general cache
flag or another provider in the order cannot enable TomTom cache reads/writes.
Legacy TomTom entries are ignored and a matching entry is removed after a
successful guarded request. Unknown or unconfigured providers cannot supply a
cache hit. Known route-prohibition evidence always precedes positive reuse.

Explicit road-path quotes bypass positive cache reads and writes. They return
the same selected candidate's real bounded geometry after endpoint validation;
no straight connector substitutes for a missing road. Default summary-only
responses remain compatible. Provider-specific navigation, snapshot storage,
attribution and renderer-retention rights remain separate release checks.
