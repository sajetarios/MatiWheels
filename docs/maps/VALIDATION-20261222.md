# Foundation validation evidence — 22 December 2026

## Scope and reproducibility

These results concern the foundation working tree based on the publicly declared `df61af2d789556293de76064e573e8c69afdc64b` release, with the three concurrent upstream passenger-interface files preserved from `563cfd1d52be9d62d4e310702e990cd035041a42`. Publication commit and subsequent CI receipts are recorded in the foundation pull request. This report captures local verification; it does not substitute for the PR's final required checks or a deployment receipt.

Environment: Debian 13 executor, Node 24.24.0, Python 3.12, repository-pinned npm dependencies installed using ordinary `npm ci`. Dependencies and lockfile were not changed. Fixtures use isolated in-memory/Miniflare D1 state, synthetic users, synthetic routes and timestamps. No production passenger/driver data or private location trace was used.

## Baseline and corrected results

| Check | Before changes | Corrected local result |
| --- | --- | --- |
| Complete primary Node suite | 319 passed, 0 failed/skipped | 370 passed, 0 failed/skipped |
| Hosted-admin owner/Access checks | 2 passed | 2 passed |
| Single-host redirect and route isolation | Passed | Passed |
| Official shared-admin packaging | Passed | Passed; byte-equal to the hosted-admin Worker/routes |
| Advisory audit | Zero reported vulnerabilities | Zero reported vulnerabilities at every severity |
| Initial new routing regression set on preserved production module | 32 failures and 1 pass | All 33 passed; five later geometry-budget regressions are recorded separately below |
| Existing plus new focused routing tests | Existing defects uncovered by additional cases | 74 passed, 0 skipped, including the five geometry-budget regressions |
| GPS/API, hybrid, synchronization and capacity group | New serializer/quality races reproduced before their corrections | 84 passed, 0 skipped |
| Client navigation, renderer and retired-response group | New traffic/retirement regressions reproduced | 61 passed at the focused checkpoint |
| Existing v53 geography/navigation suite | Obsolete entire-route-green source-string expectation detected during integration | 6 passed after checking neutral route and actual unknown-traffic behavior |
| Production-hardening plus new routing fixtures | Old positive cache fixtures no longer qualified under policy version 1 | 52 passed, preserving booking/payment/capacity/privacy assertions |
| Actual WebKit retirement/traffic/recovery case | New test introduced with this work | Passed for driver and passenger views |
| Complete local WebKit navigation suite | Not a physical-device baseline | Exit 0; all eight reported navigation/recovery/layout groups passed |

The primary suite grew by 51 tests. Suite totals overlap and must not be added together as a unique-test count. A test pass is not an estimate of physical GPS accuracy, route legality, latency or battery saving.

Final clean command:

```sh
npm test
npm audit --audit-level=high --json
```

`npm test` exited 0. The latest primary runner reported 370 tests, 370 passes, no failures, skips, cancellations or todo entries, and approximately 22.71 seconds of runner time. The prior 365/365 local checkpoint remains recorded in the earlier CI attempt below. The subsequent hosted-admin suite passed 2/2, followed by successful single-host isolation and shared-admin packaging. Runner time is not an application latency measurement.

The audit command exited 0 and reported zero info, low, moderate, high and critical advisories. This is dependency-advisory evidence, not a penetration test or proof of absence of security defects.

`git diff --check`, Python syntax compilation of changed browser suites, and byte comparison of `web/streets.js` with `assets/streets.js` passed. The final `out/official/_worker.js` and `_routes.json` match their hosted-admin counterparts; the official route include list remains `/*`.

## Failures retained in the record

The first complete integration run reported **365 tests, 357 passes and 8 failures**. One existing source-string assertion required green to appear in the route renderer; it was replaced with the correct neutral-route check and an actual zero-delay/empty-section `unknown` assertion, while the remaining incident colors and GPS/map-matching assertions stayed intact.

Seven production-hardening cases depended on fixtures seeding an unversioned positive fare cache. The new safety policy correctly ignored those entries, exposing the fixture's simulated provider outage. The positive fixtures now explicitly represent policy-1 reviewed entries. The separate regression rejecting legacy positive entries remains unchanged. Booking, payment, seat/capacity, privacy and push assertions were preserved; the push case additionally checks its fare-quote prerequisite directly.

An early targeted baseline failed to load a missing cached dependency. Ordinary dependency installation resolved that environment gap without changing versions; the full baseline then passed. It was not a functional application failure.

Browser setup initially lacked Chromium and GTK libraries. Chromium's normal installer received HTTP403, and system dependency installation could not obtain the required host privileges. No certificate validation, browser security control or release check was disabled. The already-installed Playwright WebKit bundle can run its headless WPE engine using the tests' existing `MW_WEBKIT` executable override. That engine was used for the local WebKit observations below; Chromium remains a CI/environment gate.

One WebKit run overlapped a rebuild and failed when the build replaced a tile fixture beneath it. This scheduling error is retained in the log and is not a map crash result. Later browser verification uses a stable completed build. Initial new browser assertions also incorrectly read a hidden navigation-options paragraph with `innerText` and expected a hidden passenger-only repeat control to be disabled. The corrected case verifies both the hidden detailed text and the visible map-card explanation, and verifies the actual driver/passenger control contract. No application behavior or acceptance requirement was relaxed to accommodate these fixture mistakes.

The existing full browser scenario expected measured motion to be omitted and an older GPS callback to discard a newer still-fresh fix. Those assertions described the behaviors this phase intentionally changes. It now verifies exact measured heading/speed, excludes derived server navigation state from the upload, preserves the newer fix when an older callback arrives, and separately advances time to verify real observation expiry through `refreshLive()`. This does not claim an exact 24-second autonomous expiry on a suspended page; the existing independent map expiry budget can reach 30 seconds.

## First branch CI attempt and browser fixture correction

[GitHub Actions run 51071536940](https://github.com/sajetarios/MatiWheels/actions/runs/51071536940) tested published foundation commit `8b1b12699d416edfd5aa0b8c16c896c5f5badc51`, tree `418147e07e8d00afb3de8adcf51e48b4f97e6788`, and **failed**. Dependency installation, 365/365 primary tests, 2/2 hosted-admin tests, isolation/packaging, artifact upload and dependency audit passed. Chromium failed at the new route-retirement fixture's initial `.mw-steps.is_visible()` assertion. Downstream D1 restore and Android/WebKit exchange gates did not run; deployment was skipped. The uploaded artifact therefore has no release approval.

Source inspection confirmed that the step control is nested inside a closed `.mw-options` details element. A ready route correctly removes the control's own hidden state; Chromium still treats the closed ancestor as invisible. The fixture now first asserts `!node.hidden` to prove ready guidance was installed, clicks the actual Route details summary, and retains the original rendered-visibility assertion. All retirement, stale-response rejection and checked-recovery assertions remain. The test does not change the route callback, production UI or browser security settings. Independent read-only review confirmed this distinction.

The follow-up source also includes the geometry-budget correction described below. Required CI must run on that newer head. [PR107](https://github.com/sajetarios/MatiWheels/pull/107) carries the revision-specific latest CI receipt; neither this failed attempt nor an earlier local success substitutes for that receipt.

## Synthetic correctness improvements

| Scenario | Observed correction | What is not established |
| --- | --- | --- |
| All candidates closed/restricted | No candidate or prohibited alternative selected; explicit unavailability | Complete current restrictions for every Mati road |
| Same active navigation leg retried after source quota/cooldown or 610 seconds | Original prohibition remains; no uninformed OSRM fallback call | Cross-provider transfer of a verified segment-closure dataset |
| Fare retry, second passenger or positive-cache hit after prohibition | Shared evidence takes precedence for its bounded ten-minute TTL | Permanent road-closure management or evidence after TTL |
| In-flight success arrives after new prohibition, including equal-millisecond event time | Transaction refuses clearance and retains evidence | Arbitrary distributed clock-fault resilience |
| Old/legacy/reordered route arrives after retirement | Client keeps path, alternatives and directions withdrawn | Behavior of already-open older clients before update/reload |
| Equal-length 60s + 600s route at the second-segment boundary | Server remaining time aligns with browser at 600s, replacing 330s | Median real-trip ETA error below 15% |
| Extended maneuver timing replay | Seven positions across four route configurations agree within 0.001s/metres in the regression | Real road speed, traffic or pickup-delay accuracy |
| Accepted detailed route exceeds 12,000 points | Internal progress accepts bounded guidance up to the existing 24,000 step-entry budget; external overview limit stays 12,000 | Unbounded geometry or measured Workers CPU compliance |
| On-road cached detailed route at 13,000 and 23,999 points | Fresh cache is reused with zero provider calls in the actual request handler | Representative production quota reduction or latency |
| Stationary heading beside a parallel/return road | Low-speed heading no longer chooses the adjacent route segment | Lane-level positioning or a full road-connectivity matcher |
| Valid zero speed/north heading or near-north rounding | Valid measurements survive; rounded heading stays in [0,360) | Hardware GNSS calibration |
| Weak-quality event reordered around recovery | Stale quality cannot hide a newer fix; older recovery cannot revive live status | Native weak-report parity or unrestricted PWA background GPS |
| Zero traffic delay with no section evidence | Visible unknown-coverage state and neutral route | Measured free flow on each road |

Independent review reproduced the sequential quota bypasses and response-ordering cases before correction, then rechecked the fixes. It reported no remaining concrete blocker in these reviewed source paths. That review is not a full penetration test, field survey or production sign-off.

## Browser, native and geographic acceptance

Local browser invocation:

```sh
MW_WEBKIT=/home/agent/.cache/ms-playwright/webkit-2336/pw_run.sh \
  python3 tests/navigation.py webkit
```

The new isolated browser case exercises both actual driver and passenger map views, with two labeled synthetic route alternatives. It verifies neutral traffic, removal of visible alternatives and path geometry, loss of maneuver/repeat availability, speech cancellation, visible explanation, rejection of reviewed/legacy/unseen older responses and recovery from a newer checked route.

The final complete local navigation invocation after the route-details fixture correction exited 0 (`../navigation-webkit-boundary-final.log`). Its eight reported groups passed: navigation/voice; retained-route retry; fresh-GPS route retry; basemap/context-loss fallback; native Java-bridge fixture; traffic/alternatives/wrong-direction/arrival; route-policy retirement/recovery; and driver/passenger layouts. The log also contains request-teardown `BrokenPipeError`/`CancelledError` diagnostics while browser contexts close; no testcase assertion failed in that final invocation. GitHub Chromium/WebKit/emulator receipts remain separate release checks. The native bridge fixture runs in a browser and is not an installed APK test.

No physical Android APK, iPhone Safari/PWA, road driving, GNSS open-sky accuracy, background-battery or signed in-place update acceptance is claimed. The native motion serializer is implemented in source; protected APK compilation/signing/update verification remains required. Native weak-signal-report parity is still pending.

The existing 26-barangay fixture suite uses the repository's catalog and coverage data. Its pass validates internal application consistency against that dataset. It does not verify actual road distances, destination entrances, one-way restrictions, private access, road surface, pedicab restrictions or safe loading points. No catalog coordinates or routing graph corrections were invented in this phase.

The requested real journeys around Mati Terminal, Public Market, City Hall, Dahican, Baywalk, Subangan, Sleeping Dinosaur, hospitals, schools, subdivisions and barangay roads still need independently verified endpoints and access information, both travel directions, every supported vehicle category and explicit field evidence.

## Performance and operating cost

The baseline's device/network target table remains unmeasured. There is no valid production or real-device before/after p50/p95/p99, 60FPS, 5–10m accuracy, three-second delivery or battery claim. The corrected synthetic outputs above establish correctness. The isolated timing probe below measures only the stated server function on the local host.

No infrastructure was purchased or activated. The candidate retains existing adapters, provider budgets and Cloudflare storage. Actual account plan, concurrent workload, CPU, D1 row counts and provider entitlement remain unverified. Additional policy reads and metadata updates must be included in a representative cost/load test; no zero-cost scale guarantee is made.

### Bounded detailed geometry: regression and local timing probe

Review reproduced a regression introduced by the new maneuver-timing path: OSRM normalization accepted routes with up to 24,000 total step entries, but projection of reconstructed detailed geometry still enforced the 12,000-point overview limit. An accepted 540 KB snapshot with 200 overview points and 13,099 step entries lost progress. An on-road detailed cached route also unnecessarily called a provider.

The correction retains the 12,000 external overview limit and 24,000 total step-entry limit, validates the detailed merge, passes the bounded allowance only to internal navigation projections, and reuses the existing projection for the cached-route deviation check. Five regressions cover 12,000, 12,001 and 23,999 detailed points; exactly 24,000 total step entries; oversized geometry rejection; actual normalization and snapshots below 600 KB; browser/server maneuver timing; and zero-provider-call cache reuse. The focused combined routing suite passed 74/74 and independent execution of the five new tests passed 5/5. No cache, schema, retention limit or provider was added.

The timing probe compared the actual `routeProgressForFix()` with local preserved baseline commit `08f5683`. Environment: Node 24.24.0, Linux x64 shared executor; immediate in-memory database read; JSON parsing included; 40 warm-up calls per version; alternating baseline/current execution order; 300 measured calls for the two smaller fixtures and 150 for each dense fixture. No authentication, database network latency, provider fetch, audit or response serialization was included. The synthetic fixture sizes are not a measured production distribution.

| Subsequent precise fix with existing progress | Serialized snapshot | Baseline p50 / p95 | Corrected p50 / p95 |
| --- | ---: | ---: | ---: |
| 200 overview points, 219 step entries, 20 maneuvers | 21,098 B | 0.087 / 0.287 ms | 0.137 / 0.429 ms |
| 2,000 overview points, 2,099 step entries, 100 maneuvers | 182,862 B | 0.847 / 2.849 ms | 1.212 / 6.400 ms |
| 200 overview points, 13,099 step entries, 100 maneuvers | 540,382 B | 2.162 / 4.104 ms | 4.864 / 8.770 ms |
| 2 overview points, 24,000 step entries, 2 maneuvers | 429,983 B | 3.014 / 4.590 ms | 9.298 / 14.393 ms |

For initial progress acquisition, the 540 KB fixture measured 5.770 / 21.266 / 46.592 ms at p50/p95/p99. The exact step-budget fixture measured 10.113 / 15.240 / 17.744 ms. All tabulated synthetic snapshots fit the existing `serialized.length <= 600000` guard; their ASCII fixture contents make the tabulated byte sizes equivalent to string length. An earlier 1.07 MB stress fixture exceeded that cap and is excluded from the acceptance table.

These are **Node wall times, not Cloudflare Workers CPU measurements**. Shared-host scheduling, allocation and garbage collection affect them. The algorithm remains linear in serialized input, overview/step geometry and maneuvers, but additional validation, merging and segment calculations add work. The dense fixtures establish a concrete CPU-budget risk; they do not prove a Workers quota failure or support a claim that a complete request fits a 10 ms CPU envelope. Profiling the complete request on the actual Worker is a remaining release gate.

## Production gate

No production deployment, protected admin change or APK download-link update is established by this report. The existing workflow's automatic upload targets the pilot artifact, while the official app needs the composed shared-admin artifact. Correct official project/bindings, isolated preview, final CI, protected rollback point, native/physical acceptance and post-deployment health evidence remain applicable gates. User authorization exists to release verified improvements; missing access or test evidence must not be replaced with a claim that the release happened.

Automatic approval review blocked opening the Cloudflare dashboard before account inspection. Its stated reason was the user's restriction on restricted portals without separate approval. A specific read-only dashboard-access question was presented; no approval or private-account inspection is recorded at this report's capture time. No alternate access path was used. Public source/release inspection and CI work continued independently.

## Prepared geometry follow-up: behavior and cost

This follow-up compares the optimized source with passing candidate e7db6e3, represented locally by 069ef600b5ba00c38743a367c044b86577e23c27 and tree 1145ae4ac61a3cd3081f9e3d70580ac507a1afe3. It is a later source change and requires its own complete CI receipt on PR107.

Four new tests plus the existing focused routing group passed: **78/78**, zero skips, approximately 6.06 seconds. They cover first/subsequent/off-route/backtracking/heading matching, duplicate junctions, overview fallback, accepted detailed budgets and the original overview bound. The deterministic zero-repeated-haversines assertion is an optimization contract; it is not by itself evidence of faster requests or a prior geographic error.

Independent comparison directly against the unchanged earlier source, rather than only the new generic/prepared paths, found exact parity across 109 fixtures: 101 accepted and eight identically rejected; 46,242 projection comparisons; 808 remaining-distance/time comparisons; 1,710 actual exported routeProgressForFix comparisons, including 1,188 non-null results. Cases include duplicate/zero-length segments, partial/missing geometry, endpoint fallback, invalid continuity, thresholds near 0.01/2/3 metres, bounded windows, headings, parallel return segments and both geometry budgets. No material source flaw was found.

### Local before/after measurements

Method: actual routeProgressForFix; same normalized persisted synthetic JSON; immediate in-memory D1 read stub; JSON parsing included; Node v24.24.0 on Linux x64 shared executor; 40 warm-up calls per version; alternating version order; 300 measured calls per version for small/medium fixtures and 150 for dense fixtures. Every fixture/mode's returned fields were checked for exact equality before timing. No live coordinates or account records were used. All snapshots fit the existing 600 KB serialized-size cap.

| Fixture / mode | Snapshot | Baseline p50 / p95 / p99 ms | Optimized p50 / p95 / p99 ms |
| --- | ---: | ---: | ---: |
| 200 overview / 219 step entries / 20 maneuvers; initial | 21,098 B | 0.1980 / 1.5893 / 4.3574 | 0.1830 / 1.7657 / 2.6638 |
| Same small fixture; subsequent | 21,098 B | 0.2122 / 0.7453 / 1.2282 | 0.1923 / 0.5571 / 1.3440 |
| 2,000 overview / 2,099 step entries / 100 maneuvers; initial | 182,862 B | 1.5530 / 7.6382 / 15.0391 | 1.3687 / 6.7041 / 12.4132 |
| Same medium fixture; subsequent | 182,862 B | 1.4167 / 4.5736 / 7.2053 | 1.2579 / 4.5540 / 8.5849 |
| 200 overview / 13,099 step entries / 100 maneuvers; initial | 540,382 B | 6.8249 / 19.0661 / 65.3132 | 5.9508 / 16.6794 / 51.9958 |
| Same detailed fixture; subsequent | 540,382 B | 4.8983 / 8.4722 / 10.6303 | 4.3493 / 7.0486 / 8.4733 |
| 2 overview / exactly 24,000 step entries / 2 maneuvers; initial | 429,983 B | 11.0928 / 17.3747 / 18.8891 | 9.2475 / 16.4653 / 20.9132 |
| Same exact-budget fixture; subsequent | 429,983 B | 9.5916 / 16.4293 / 23.5507 | 8.3989 / 16.4069 / 20.6605 |

Dense-route median reduction is approximately 11–17%. The exact-budget subsequent p95 is effectively unchanged; some p99 values and maxima worsen. The largest optimized maximum was 113.0965 ms for the detailed initial fixture and 58.7844 ms for exact-budget subsequent fixes. Tail variation is retained, not excluded.

These are **Node wall times, not Workers CPU**, including shared-host scheduling and garbage collection. They exclude actual D1/network latency, authentication, audit and response work. They are not a production route distribution or physical-device measurement. Actual complete-handler Worker CPU/load acceptance remains required.

### Later account/source evidence

The authorized authenticated Cloudflare inspection completed after the earlier sign-in blockage. Public release.json now declares version 0.60/code60 at 7f1d45b41005633e4831e4cfd90a3c7dd82b4ad8. GitHub identifies this as PR106's synthetic merge, with tree 638c7a30db8a8d8b9caca8040b2b379403c249ac, identical to preserved 563cfd1. No integration delta was needed. Private account/Access/usage/recovery observations are retained outside the public source tree.

The e7db6e3 checkpoint passed full CI in run 51073936880: 370 primary and two hosted-admin tests, browser/D1/native-emulator gates; production deployment and official APK upload were skipped. This later optimization must pass fresh mandatory CI. Neither checkpoint establishes provider entitlement, a functional isolated official preview, physical road/device acceptance or a production deployment.

### Complete local gate for the optimization

The integrated follow-up completed npm test with exit 0: **374/374 primary tests**, **2/2 hosted-admin tests**, zero failures/skips/cancellations/todo, single-host isolation and official shared-admin composition passed. The primary runner reported 26,765.95 ms; this is suite duration, not application latency. The source/lockfile dependency versions remain unchanged. Fresh GitHub CI on this later head is still required; the earlier e7db6e3 success does not attest the follow-up.

## Provider/cache/preview follow-up and current evidence

The prepared-geometry checkpoint `ef4195a` subsequently passed full GitHub verification in [run 51084265608](https://github.com/sajetarios/MatiWheels/actions/runs/51084265608): 374 primary tests, two hosted-admin tests, browser/D1/native-emulator checks. Source and actual PR-merge checkout shared tree `fc52296e85caf90996e6a3282247a3e3c93cf45a`. Deployment was skipped. This closes the earlier optimization-CI Pending entry for that checkpoint only.

The later combined source includes provider-header-derived cache permission, TomTom shared-fare-cache exclusion, concurrent central/passenger changes, and selected-candidate booking-road geometry with visible provider credit. Its local `npm test` completed successfully with **467/467 primary and 2/2 hosted-admin tests**, no failures/skips/cancellations/todo, isolation and shared-admin composition. The inspected audit JSON reports zero known dependency advisories. Independent integration checks passed 69/69. A layout regression reproduced SOS/credit overlap at 320px before correction and passed the three recorded WebKit viewports afterward. [The follow-up report](provider-cache-and-road-preview-20261222.md) distinguishes overlapping focused runs, reproduced defects and remaining limits.

Fresh GitHub CI for this later exact revision is Pending at capture and recorded on PR107. No provider-output/real-road benchmark, physical device result, live Worker CPU measurement, protected official APK or production deployment is inferred. Authorized account inspection later resolved the historical sign-in blockage; applicable provider rights, safe renderer retention, aggregate quotas, isolated official preview and operational acceptance remain open.
