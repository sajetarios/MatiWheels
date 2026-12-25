# MatiWheels Maps foundation implementation — 22 December 2026

## Release scope

This candidate implements focused routing, GPS synchronization and traffic-evidence corrections. It retains the existing renderer, regional tiles, local catalog, provider adapters, authenticated trip APIs, booking states and shared Super Admin composition. It is one foundation phase of the larger MatiWheels Maps program, not completion of all six phases.

The pre-change audit is in `BASELINE-20261222.md`; implementation and acceptance states are in `STATUS-20261222.md`. The public app declared version 0.60, code 60, revision `df61af2d789556293de76064e573e8c69afdc64b` when reloaded during this work. That source tree equals the original PR106 integration tree. Two subsequent passenger-layout commits, ending at `563cfd1d52be9d62d4e310702e990cd035041a42`, were preserved separately before final integration checks. They change three files, do not establish a new production deployment, and are not credited as newly implemented mapping work.

The candidate release metadata is 0.61/code61. A version change in source is not evidence of deployment, signed APK availability or successful installation.

## Architecture retained and corrected

```mermaid
flowchart TD
    A["Browser / Android observations"] --> B["Authenticated trip API"]
    B --> C["Freshness, motion and quality ordering"]
    C --> D["Current ride state in D1"]
    D --> E["Authorized participant snapshot"]
    D --> F["Routing coordinator"]
    F --> G["Existing provider adapters"]
    G --> H["Candidate eligibility and progress timing"]
    H --> I["Versioned route or invalidation"]
    I --> D
    E --> J["Shared navigation and map renderer"]
    J --> K["Neutral path and evidenced traffic segments"]
```

The following boundaries remain independently identifiable in source:

| Responsibility | Existing module/storage | Foundation change |
| --- | --- | --- |
| Geographic data, service coverage and places | `maps/`, `web/coverage.js`, `cloud/ride-rules.js`, local location APIs | No coordinates, roads, entrances or restrictions invented or imported |
| Regional vector distribution | PMTiles archive and `cloud/build-map.js` | Existing archive and provenance retained |
| Map rendering | `web/vector-map.js`, `web/streets.js`, native copy `assets/streets.js` | Neutral route color; retire invalid route geometry and speech |
| GPS acquisition | `web/pilot.js`, `LiveService.java` | Preserve valid measured motion; order browser quality reports and uploads |
| GPS validation and participant state | `cloud/worker.js` | Canonical heading, weak/live distinction, quality timestamp ordering |
| Routing/provider gateway | `cloud/routing.js` | Reject known prohibited candidates; keep provider-specific prohibition evidence across retries |
| Navigation and ETA | `cloud/routing.js`, `web/streets.js` | Equivalent maneuver-aware remaining distance/time calculations; bounded detailed-geometry projection; stationary heading handling |
| Routing persistence | Existing `routing_routes`, `routing_jobs`, usage/state tables | Policy version, metadata-only invalidations and active-leg retention |
| Fare-distance persistence | Existing `fare_distance_cache`, namespaced `idempotency_keys` | Versioned positive cache keys and short-lived negative access evidence |
| Administration/security | Existing official/hosted-admin workers and APIs | No access expansion or configuration replacement |

The full requested sensor-fusion matcher, new fleet traffic model, constrained shared-pedicab optimizer, new consolidated Mapping Intelligence Center and predictive mobility system are not implemented by these corrections. Existing capabilities and outstanding work remain separately recorded in the status ledger.

## Functional changes

### Route eligibility and retirement

Closed or restricted candidates are removed before ranking and before presenting alternatives. A finite score penalty no longer permits a short prohibited road to beat a longer acceptable candidate. Raw provider closure evidence remains relevant even when it cannot be drawn as a valid bounded traffic segment. Compact and fare routing requests retain the provider's relevant safety-section requests.

When all candidates are explicitly unusable, the coordinator returns `no-valid-route`. It does not draw a straight line or immediately try a provider unable to honor the known evidence. An ordinary provider timeout remains distinct from an explicit access prohibition, preserving the existing outage fallback behavior where no prohibition was learned.

New route snapshots carry `routePolicyVersion: 1`. Older snapshots are replaced with `route-refresh-required` metadata rather than being treated as having passed the new eligibility policy. Client guidance clears the old route, alternatives, maneuver speech and route credit on either explicit retirement reason. The last valid road can still be retained for an ordinary temporary provider interruption within its existing retention window.

Client response ordering uses `invalidatedAt`, route generation time and the retired revision. A delayed version-1 response, legacy response or previously unseen older route cannot restore retired guidance. A newer checked route can restore guidance; an older invalidation cannot remove that newer route.

### Prohibition evidence across retries

For navigation, the metadata records `invalidationProvider`. Only that source can revalidate the active leg after an explicit prohibition. Provider quota exhaustion, cooldown, a subsequent failure or configuration removal does not authorize a secondary provider to erase the evidence. The metadata remains pinned while the same ride stage and sharing session are active, including after the usual ten-minute geometry-retention boundary. It contains no route polyline. Existing stop/stage/end cleanup removes the row; expired orphan metadata is eligible for opportunistic cleanup on routing activity.

Fare-distance requests use the existing operation store under reserved owner `maps-routing` and operation `fare-prohibition-v1`. The key is derived using the existing keyed signing helper from the rounded endpoint/vehicle cache context. The value contains only provider and invalidation time, without passenger identity or raw coordinates. The shared key prevents a second passenger from bypassing current evidence for the same context. Evidence is checked before successful cached distance, and a guarded batch prevents an older in-flight success from clearing newer evidence. Evidence-storage failure refuses a new quote rather than silently treating access as known.

Non-active fare evidence expires after ten minutes. This is a bounded quote-cache policy, not proof a road has reopened and not a permanent road-closure registry. New quote evaluation after that window depends on configured providers' current data. Persistent verified closures, cross-endpoint road-segment exclusions and field-validated vehicle restrictions remain separate dataset work. Active navigation evidence has the stronger lifecycle described above.

### Progress timing and GPS

Server remaining time now follows the maneuver/segment timing used by the browser, with fractional progress within a segment. The equal-length fixture with 60- and 600-second segments reports 600 seconds at the second-segment boundary in both implementations, replacing the server's previous 330-second uniform-distance estimate. Geometry-only routes retain an explicit proportional fallback because maneuver timing is unavailable. This fixes internal consistency; it does not establish real-trip ETA accuracy below 15%.

Review found a supported-input regression in that timing change: the OSRM normalizer already accepted up to 24,000 total step-coordinate entries, but the internal projector rejected reconstructed guidance above 12,000 points. A normalized synthetic candidate with 200 overview points, 13,000 detailed points, 13,099 step entries and a snapshot below the existing `serialized.length <= 600000` guard reproduced missing server progress. An on-road detailed route could also be treated as off-route and trigger an unnecessary provider request.

The correction preserves the external 12,000-point overview limit and the existing 24,000-entry total step budget. It checks the budget while merging step geometry and explicitly permits that bounded result in internal progress and cached-route matching. Public overview projection keeps its original 12,000-point default. Cached deviation checking reuses the already calculated match distance, removing a redundant projection. The correction retains maneuver timing and detailed geometry; it does not substitute the simplified overview when valid guidance exceeds 12,000 points.

Five additional source regressions cover 12,000-, 12,001- and 23,999-point detailed routes; the exact 24,000-entry total step boundary; rejection beyond the overview and step limits; actual browser/server timing and distance agreement; and fresh-cache reuse without provider calls. The fixtures pass real normalization and endpoint validation and remain below the snapshot-size cap. Independent review reran those five tests successfully; the executing engineer reported 74/74 in the focused foundation-plus-routing suite. These are local functional results, not CI, production, real-road or CPU-budget acceptance. Dense-route processing remains an infrastructure risk described below.

Measured speed below 1.5 m/s prevents an unstable stationary heading from moving server route progress onto a nearby parallel road. This is a narrow correction to route-progress matching, not a guarantee of lane-level accuracy or a complete connectivity-based map matcher.

PWA and native upload paths preserve finite speed from 0 through 45 m/s. Valid measured headings are optional; missing motion is not converted into zero. Android retains its bearing-quality/speed checks. Server headings are wrapped after rounding so a near-north observation that rounds to 360 becomes 0.

Weak signal quality withdraws the verified-live claim even when the previous observation is still fresh. The previous internal observation remains in current ride state for existing jump/replay checks. Freshness expiry withdraws its live claim; existing sharing/trip cleanup governs removal. No new raw-trace archive is created.

Browser weak-quality reports and recovered fixes share upload ordering. A weak event waits for a fix already in flight; a recovered fix waits for the quality report. Recovery can send one immediate valid update instead of being suppressed as a stationary duplicate. The server independently rejects older recovery observations and ignores delayed quality events at or before the last accepted fix. Legacy clients may omit the new quality timestamp and retain their existing compatibility path.

### Traffic display

A fresh zero-delay route summary plus no remaining traffic sections is labeled **No reported delay**, with street coverage unknown. It is not evidence that every road is free-flowing. MapLibre and Leaflet keep the navigation path neutral blue. Actual bounded provider traffic segments and provider traffic tiles keep their own evidence-based coloring and freshness behavior. No artificial traffic observations, segment speeds or historical patterns are generated.

## Authenticated API changes

The established official `/api/app` path and pilot test path remain unchanged. Existing role/session/ride/sharing guards apply; no public tracking endpoint is added.

| Operation or response | Fields/behavior |
| --- | --- |
| `liveFix` request | Existing `pos`, `time`, `accuracy`, trip and sharing context; optional valid `speed` in m/s and `heading` in degrees now survive client serialization |
| `liveCheck` request | Existing `weak: true`; optional `qualityTime` is the original observation time in epoch milliseconds |
| Quality timestamp bounds | If supplied, finite and from 30 seconds before through 5 seconds after server receipt; older/equal-to-last-fix quality reports are ignored |
| Recovery ordering | A recovery must be newer than the last accepted fix and any internal `weakGpsTime` watermark |
| Participant state | Weak GPS is not advertised as a live position; the internal quality watermark is excluded from the response |
| Ready routing response | `routePolicyVersion: 1` accompanies the existing generation/revision, route, freshness and provider information |
| Invalidated routing response | `route: null`, `reason: route-refresh-required` or `no-valid-route`, `invalidatedAt`, trip/stage and retry information |
| Prohibition metadata | Navigation additionally carries its source as `invalidationProvider`; it is not a provider credential or private geographic dataset |
| Fare-distance failure | Explicit no-access evidence or unavailable evidence storage produces a clear failure; no booking or fictitious distance is created |

No new SQL migration is introduced. The implementation uses existing JSON ride/route fields and existing tables from migrations 0002 and 0003. Live schema correspondence still requires verification before release. Old clients can omit the new quality timestamp. Older server code does not enforce the new routing eligibility policy, so schema compatibility alone is not sufficient justification for a production rollback.

## Security, privacy and infrastructure assessment

There are no new providers, paid resources, credentials, endpoints, background permissions, government roles or account privileges. Provider keys remain server-side. Existing disabled paid-ride/payment behavior, protected Super Admin composition, package identity and Android signing process are preserved in source. Live flags and account usage have not been independently attested by this source review.

New persistence is small policy/ordering metadata rather than a movement archive. Fare evidence is scoped by a keyed context and short TTL; active navigation metadata follows the authorized leg lifecycle. This does not turn precise geographic contexts into a general claim of anonymization. Existing access controls, minimization, deletion and organizational privacy obligations continue to apply.

There is additional D1 work for checking fare evidence, guarding updates and identifying active invalidations. Production Workers CPU, account usage and operating cost remain unmeasured. Preserve provider limits and measure Worker invocations, D1 rows read/written, query latency, error counts and provider quota before scaling. The official shared-admin artifact routes `/*` through its Worker, which must be included in actual usage accounting.

### Dense-route processing risk

The geometry correction resolves missing progress and avoidable provider calls; it does not establish that dense routes fit the free-plan CPU budget. The current per-fix path parses the snapshot, validates and merges step geometry, creates cumulative distances and calculates maneuver-aware progress. Its work is approximately linear in serialized bytes, overview points, step entries, merged points and maneuver count. Additional working memory is linear in step entries and maneuvers. The forward matching window restricts eligible matches but still scans the preceding route to accumulate distance; an off-route fix may require additional linear projections. No new quadratic scan was identified in these server functions.

An exploratory local probe compared the actual `routeProgressForFix()` implementation with local audit snapshot `08f5683`, which represents upstream `16dab645` and is not a production deployment identifier. The executing engineer used Node v24.24.0 on a Linux x64 shared host, the same normalized serialized synthetic routes, an immediate in-memory database-read stub, 40 warm-up calls per version and alternating baseline/current execution order. JSON parsing was included. Each smaller fixture had 300 measured calls per version; each dense fixture had 150. Provider calls, database network latency, authentication, telemetry and response serialization were excluded.

**The following values are Node wall times, not Cloudflare Workers CPU measurements.** Shared-host scheduling, allocation and garbage collection are included. The fixture sizes illustrate accepted inputs and do not describe a measured production route distribution.

| Synthetic route: overview points / total step entries / maneuvers | Snapshot bytes | Calls per version | Baseline p50 / p95 | Corrected implementation p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| 200 / 219 / 20 | 21,098 | 300 | 0.087 / 0.287 ms | 0.137 / 0.429 ms |
| 2,000 / 2,099 / 100 | 182,862 | 300 | 0.847 / 2.849 ms | 1.212 / 6.400 ms |
| 200 / 13,099 / 100 | 540,382 | 150 | 2.162 / 4.104 ms | 4.864 / 8.770 ms |
| 2 / 24,000 / 2 | 429,983 | 150 | 3.014 / 4.590 ms | 9.298 / 14.393 ms |

These measurements concern a subsequent precise fix with existing progress. Initial progress acquisition in the corrected implementation measured 5.770 ms p50, 21.266 ms p95 and 46.592 ms p99 for the 540,382-byte fixture, and 10.113 ms p50, 15.240 ms p95 and 17.744 ms p99 for the exact step-budget fixture. An earlier 1.07 MB stress probe exceeded the accepted snapshot-size cap and is excluded from this table and from supported-input acceptance evidence.

The dense fixtures establish a concrete CPU-budget risk. They neither prove a Workers quota failure nor justify claiming the complete request fits the published [Workers Free 10 ms CPU allowance](https://developers.cloudflare.com/workers/platform/limits/). Profile the actual Worker handler with representative and maximum accepted routes, including initial acquisition, subsequent fixes and off-route cases, before asserting compatibility at those sizes. That measurement must include authorization, storage, telemetry and response work omitted by this probe. Any further optimization must preserve maneuver timing and bounded geometry. No paid plan or other infrastructure change was activated to accommodate this risk.

The public terms/privacy review is in `PROVIDER-AND-PRIVACY-REVIEW.md`. It does not certify account entitlements or compliance with the Philippine Data Privacy Act.

## Release, rollback and recovery

The existing `npm test` command builds pilot, official and admin variants, runs the automated suites, and finally composes the hosted-admin Worker/routes into `out/official`. Preserve that final artifact. A standalone `node cloud/build.js --official` rebuild after packaging would remove the reviewed composition and must not be substituted for it.

The checked-in automatic deployment job publishes `out/pages`, the pilot artifact. It is not an established official-app deployment path. Do not change its gates, enable billable services, expose restricted admin origins or attach an unverified preview to production D1 merely to publish this candidate.

Before a production release, retain the currently verified official deployment identifier/artifact, exact source revision, bindings/secret names (never secret values in reports), account/provider budgets, feature-flag inventory and protected database recovery point. Verify an isolated preview with the correct shared-admin artifact, final CI and applicable native/physical acceptance. Recheck upstream and live revisions so concurrent releases cannot be overwritten.

Prefer reverting a specific regression in a forward patch while retaining eligibility enforcement. If an emergency full rollback is necessary, use the established protected release process and a verified official artifact; previous code can reintroduce the known closed-route behavior. Where necessary, use the existing routing-disable control while the regression is resolved, with verified target/configuration and explicit service messaging. Never substitute a fake route. No destructive table rollback is needed for this phase.

Preserve production accounts, rides, verified driver records and payment/safety state. Do not restore the entire live database just to roll back these code changes: doing so can erase legitimate intervening operations. Any recovery operation requires the established protected backup/restore procedure and post-restore consistency verification. Existing synthetic recovery tests are necessary evidence, not proof of a real production restore.

The native motion change requires a candidate APK built and signed through `android/release.sh` with the existing protected certificate. Build/code61 is reserved in this branch. The protected signer, real installation, in-place update, foreground/background location, battery and road tests remain outstanding. Keep the official APK download link unchanged until those gates pass.

## Acceptance boundary

Automated results for this candidate must be recorded separately from the 319-test baseline. Synthetic closures, parallel-road traces and maneuver timings are deliberately test data, not geographic corrections or driven journeys. Browser WebKit tests do not establish iPhone PWA background behavior. Neither a passing build nor a PR is a production deployment.

The release evidence record must include the final tested commit, complete suite results, browser/emulator results, advisory audit, preview/production receipts when available, unchanged protected boundaries and all remaining device/geographic/performance acceptance items. Until those are verified, the capability ledger remains the authoritative statement of incomplete gates.

## Prepared geometry follow-up

After the passing e7db6e3 source checkpoint, a separately reviewed optimization removes repeated route-only distance calculations. It keeps each exact segment length and cumulative offset local to a single invocation. Step continuity, duplicate suppression and cumulative distance reuse the same computed gap; forward, backtracking and off-route projections then reuse the prepared lengths.

Prepared values are accepted only for the identical internal route object and matching bounded array lengths. Public overview projection retains its original path and 12,000-point default. Detailed geometry still uses the 24,000 raw step-entry budget. Exact segment lengths are retained independently of cumulative offsets to preserve floating-point threshold behavior. Authorization, fresh D1 reads, policy/prohibition checks, replay guards, expiry, database writes and response fields do not change.

There is no cross-request cache or additional location history. The bounded arrays remain in request memory; additional retained segment-length storage and cumulative-offset lifetime must be included in actual Worker memory/CPU profiling.

Independent comparison against the unchanged passing source found exact parity across 109 synthetic fixtures (101 accepted and eight identically rejected), 46,242 projections, 808 remaining-metric comparisons and 1,710 actual exported progress-function comparisons. Four new regression tests and 74 existing focused routing tests passed. An optimization-contract test checks zero repeated haversine calls during prepared projection; its prior failure describes redundant work, not an incorrect prior location result.

The same accepted synthetic JSON fixtures showed approximately 11–17% lower dense-route median Node wall time. Exact-budget subsequent-fix p95 remained approximately 16.4 ms. Some tail measurements worsened. Full methodology and every p50/p95/p99 value are in the validation follow-up; neither this optimization nor local timing clears the actual complete-handler Workers CPU gate.

Later authorized account inspection reconciled the public release declaration 7f1d45b to the already preserved 563cfd1 source tree. Official target, environment metadata and D1 identity were inspected. Private operational findings remain outside the public source reports. Authenticated inspection is complete; provider entitlement/configuration, isolated functional preview, physical/geographic acceptance and actual production deployment remain separate gates.
