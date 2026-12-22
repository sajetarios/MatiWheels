# Provider cache and booking road preview follow-up

Date: 22 December 2026. Scope: candidate source changes and local regression evidence. **The combined local test run passed; fresh GitHub CI for the final candidate is Pending. Preview acceptance, production deployment, and physical validation are not established by this note.** This document contains no account telemetry or credentials.

## 1. Bounded HTTP and application memory caching

The previous map gateway manufactured 45-second traffic and 300-second map cache lifetimes without inspecting the provider's permission. The browser then extracted a numeric `max-age` without considering restrictive directives, response age, or transport time.

The correction in [cloud/navigation-map.js](../../cloud/navigation-map.js), `clientCacheHeaders` / `navigationMapResource`, requires explicit valid provider permission and a usable `Date`; validates `Age` when supplied; and deducts response age, request delay, and body-processing time. Remaining permission is capped at 45 seconds for traffic and 300 seconds for other resources. Missing, malformed, restrictive, expired, or unsupported policies return `private, no-store`. Positive permission is rebased into a private response with a reduced lifetime and `must-revalidate`; its response date is not a new traffic observation.

The existing header allowlist remains: decoded or scrubbed content does not inherit upstream encoding, length, validators, ranges, cookies, or arbitrary metadata. A style marked `no-transform` is refused before rewriting, its stream is cancelled, and the existing style-failure fallback remains available. Authentication, quota reservation, geographic/resource restrictions, redirects, MIME checks, and size bounds remain in place.

In [web/vector-map.js](../../web/vector-map.js), `tileCacheLifetime` / `fetchProxiedTile`, the explicit per-map byte cache accepts only the gateway's canonical private policy, independently accounts for age and elapsed time, and uses a monotonic expiry clock. It retains the existing 32-entry / 256 KiB-per-entry limits, returns copied bytes, and preserves the original cache-hit observation time. Aborted or disposed requests cannot return cached bytes or repopulate the cache after body reading.

**Boundary:** MapLibre's rendered/offscreen tile retention and refresh cadence were not changed. Its own retention does not follow all restrictive HTTP directives merely because they are forwarded. This correction covers the gateway and the explicit application memory cache; it is not a claim that all renderer retention or licensing obligations are satisfied. The compression regression models an already decoded body with upstream compression headers, not a live Cloudflare compression test.

## 2. Shared fare-cache policy

[cloud/routing.js](../../cloud/routing.js), `requestFareDistance`, previously enabled shared summary caching through a general flag or the presence of another provider in the order. That could also admit a successful TomTom result.

The corrected eligible-provider list explicitly excludes TomTom and includes only configured providers satisfying the existing cache policy. Both reads and writes use that list. Legacy TomTom rows are ignored, and a matching legacy row is retired only after an authorized, successful, guarded provider result. Existing five-minute reuse remains for eligible non-TomTom summaries; it is not a new grant of rights for those providers. An exhausted quota cannot be bypassed through a legacy row. Authentication, provider budgets, and known road-prohibition evidence remain enforced.

## 3. Reproduced road-preview adapter defect and correction

The initial road-preview integration lost the selected provider candidate when the fare adapter reduced it to distance and duration. Geometry extraction consequently failed for otherwise usable provider responses. Looking up a route again by equal distance/time would also be unsafe: a rejected candidate can have the same summary as the selected candidate.

The combined correction preserves each candidate's source object through selection and extracts geometry from that exact candidate with `fareGeometry`. The provider-specific paths cover TomTom points, ORS/OSRM LineStrings, contiguous Geoapify parts, and bounded Valhalla encoded geometry. The adapter rejects missing, malformed, disconnected, out-of-region, wrong-endpoint, or excessive geometry. It does not substitute another candidate or invent a straight road connection. The 12,000-point limit remains, including exact-boundary encoded-route coverage.

`includePath` is explicit. Summary-only API callers preserve their existing distance/time response; TomTom requests use `polyline` only for path mode and keep access/closure sections. Path requests bypass the summary-cache read and write paths. Preview geometry is returned transiently, is not stored in `fare_distance_cache` or `routing_routes`, and does not create a ride. Existing fare-quote and safety-evidence lifecycle remains distinct from preview geometry.

The Worker passes `roadPath` and `roadAttribution` through the existing authorized quote operation. [web/rides.js](../../web/rides.js) rejects responses after the selected stops change; [web/streets.js](../../web/streets.js), `bookingRoad`, draws validated provider geometry and clears invalid/stale previews instead of joining pickup and destination pins directly. Attribution is bounded plain text, not HTML. The mirrored asset source carries the same rendering behavior. This attribution correction does not replace a complete provider-notice/Copyright API review.

## 4. Recorded focused evidence

These are local automated/regression outcomes, not external CI receipts. Runs overlap and must not be added into a unique-test total. Provider responses and geographic fixtures were synthetic; no result establishes real road accuracy or physical driving validation.

| Area | Before correction | After correction / focused evidence |
|---|---|---|
| Gateway and explicit byte cache | Initial 80-test regression run: 27 passed, 53 failed | Expanded source checks 84/84; isolated build plus Worker/gateway/browser suite 87/87, exit 0, no skipped/cancelled tests; `git diff --check` passed |
| Shared fare cache | 7 tests: 2 passed, 5 failed | 7/7; combined routing coverage 85/85; independent 7/7 plus three SQLite lifecycle/concurrency probes |
| Booking road adapter | Initial 19 tests: 11 passed, 8 failed | Initial correction 19/19; expanded provider coverage 22/22 plus booking UI 2/2 = 24/24 |
| Combined focused regression run | Not a before/after timing benchmark | 103/103 passed; this is still focused evidence |
| New combined integration review | Not a separate release approval | 69/69 focused checks passed, with asset parity and diff checks |
| Responsive overlap | Rendered WebKit check failed at 320-pixel width | Corrected layout passed 320×568, 390×844, and 844×390 checks for both roles and vector visibility; browser layout evidence only |
| Combined local `npm test` | Earlier checkpoints do not validate this combined candidate | 467/467 primary tests and 2/2 hosted-admin tests passed; zero failed, skipped, cancelled, or todo; single-host isolation and shared-admin composition passed |

Executable evidence: [map-cache-policy.test.js](../../tests/map-cache-policy.test.js), [navigation-map.test.js](../../tests/navigation-map.test.js), [vector-map.test.js](../../tests/vector-map.test.js), [fare-cache-provider.test.js](../../tests/fare-cache-provider.test.js), [booking-road-provider.test.js](../../tests/booking-road-provider.test.js), [booking-road.test.js](../../tests/booking-road.test.js), and the existing routing/cloud/layout suites. The combined local log is `out/provider-integration-npm-test.log`; the primary suite took 23,817.881 ms, which is test-run duration, not application latency. `npm audit --json` exited 0; inspection of its JSON reported zero known advisories across all severity categories. **Fresh GitHub CI for the final candidate remains Pending.**

## 5. Remaining release gates

| Gate | Status / required evidence |
|---|---|
| Applicable provider rights | Unverified. Confirm the agreement governing navigation, evaluation use, server-held trip state, reuse, and required notices. Neither the billing label nor these source corrections proves permission or breach. |
| MapLibre retention | Pending. Review rendered/offscreen reuse separately, without introducing a provider-request storm or changing live traffic claims. |
| Final integration CI and preview | Combined local tests passed as recorded above; fresh GitHub CI and preview acceptance remain Pending for the exact candidate. Verify correct isolated artifacts, booking/auth/SOS regressions, provider-error behavior, headers, notices, and preview readiness before production release. |
| Workers capacity | Pending actual Workers CPU/resource profiling. Earlier dense-route Node measurements in the [foundation report](FOUNDATION-IMPLEMENTATION-20261222.md) are not Workers CPU evidence. Stricter cache permission may increase authorized requests; existing quotas remain active. |
| Devices and roads | Pending representative Android APK/PWA, iPhone Safari/PWA, network interruption, battery/GNSS, both-direction road/access tests, and protected APK signing/update acceptance where native changes require it. Browser or synthetic tests cannot satisfy these gates. |
| Production and rollback | Pending authorized release, deployed-version verification, compatible rollback/backup review, and post-release monitoring. No provider activation, purchase, deployment, or account change is established by this note. |

Implementation status for the bounded changes: **Implemented in candidate source; focused automated tests passed; physically verified: Pending; production deployed: Pending.** Broader status remains in [STATUS-20261222.md](STATUS-20261222.md).
