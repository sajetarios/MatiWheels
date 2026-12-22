# Foundation validation evidence — 22 December 2026

## Scope and reproducibility

These results concern the foundation working tree based on the publicly declared `df61af2d789556293de76064e573e8c69afdc64b` release, with the three concurrent upstream passenger-interface files preserved from `563cfd1d52be9d62d4e310702e990cd035041a42`. Publication commit and subsequent CI receipts are recorded in the foundation pull request. This report captures local verification; it does not substitute for the PR's final required checks or a deployment receipt.

Environment: Debian 13 executor, Node 24.24.0, Python 3.12, repository-pinned npm dependencies installed using ordinary `npm ci`. Dependencies and lockfile were not changed. Fixtures use isolated in-memory/Miniflare D1 state, synthetic users, synthetic routes and timestamps. No production passenger/driver data or private location trace was used.

## Baseline and corrected results

| Check | Before changes | Corrected local result |
| --- | --- | --- |
| Complete primary Node suite | 319 passed, 0 failed/skipped | 365 passed, 0 failed/skipped |
| Hosted-admin owner/Access checks | 2 passed | 2 passed |
| Single-host redirect and route isolation | Passed | Passed |
| Official shared-admin packaging | Passed | Passed; byte-equal to the hosted-admin Worker/routes |
| Advisory audit | Zero reported vulnerabilities | Zero reported vulnerabilities at every severity |
| New routing regression set on preserved production module | 32 failures and 1 pass | 33 passed |
| Existing plus new focused routing tests | Existing defects uncovered by additional cases | 69 passed, 0 skipped |
| GPS/API, hybrid, synchronization and capacity group | New serializer/quality races reproduced before their corrections | 84 passed, 0 skipped |
| Client navigation, renderer and retired-response group | New traffic/retirement regressions reproduced | 61 passed at the focused checkpoint |
| Existing v53 geography/navigation suite | Obsolete entire-route-green source-string expectation detected during integration | 6 passed after checking neutral route and actual unknown-traffic behavior |
| Production-hardening plus new routing fixtures | Old positive cache fixtures no longer qualified under policy version 1 | 52 passed, preserving booking/payment/capacity/privacy assertions |
| Actual WebKit retirement/traffic/recovery case | New test introduced with this work | Passed for driver and passenger views |
| Complete local WebKit navigation suite | Not a physical-device baseline | Exit 0; all eight reported navigation/recovery/layout groups passed |

The primary suite grew by 46 tests. Suite totals overlap and must not be added together as a unique-test count. A test pass is not an estimate of physical GPS accuracy, route legality, latency or battery saving.

Final clean command:

```sh
npm test
npm audit --audit-level=high --json
```

`npm test` exited 0. The primary runner reported 365 tests, 365 passes, no failures, skips, cancellations or todo entries, and approximately 21.05 seconds of runner time. The subsequent hosted-admin suite passed 2/2, followed by successful single-host isolation and shared-admin packaging. Runner time is not an application latency measurement.

The audit command exited 0 and reported zero info, low, moderate, high and critical advisories. This is dependency-advisory evidence, not a penetration test or proof of absence of security defects.

`git diff --check`, Python syntax compilation of changed browser suites, and byte comparison of `web/streets.js` with `assets/streets.js` passed. The final `out/official/_worker.js` and `_routes.json` match their hosted-admin counterparts; the official route include list remains `/*`.

## Failures retained in the record

The first complete integration run reported **365 tests, 357 passes and 8 failures**. One existing source-string assertion required green to appear in the route renderer; it was replaced with the correct neutral-route check and an actual zero-delay/empty-section `unknown` assertion, while the remaining incident colors and GPS/map-matching assertions stayed intact.

Seven production-hardening cases depended on fixtures seeding an unversioned positive fare cache. The new safety policy correctly ignored those entries, exposing the fixture's simulated provider outage. The positive fixtures now explicitly represent policy-1 reviewed entries. The separate regression rejecting legacy positive entries remains unchanged. Booking, payment, seat/capacity, privacy and push assertions were preserved; the push case additionally checks its fare-quote prerequisite directly.

An early targeted baseline failed to load a missing cached dependency. Ordinary dependency installation resolved that environment gap without changing versions; the full baseline then passed. It was not a functional application failure.

Browser setup initially lacked Chromium and GTK libraries. Chromium's normal installer received HTTP403, and system dependency installation could not obtain the required host privileges. No certificate validation, browser security control or release check was disabled. The already-installed Playwright WebKit bundle can run its headless WPE engine using the tests' existing `MW_WEBKIT` executable override. That engine was used for the local WebKit observations below; Chromium remains a CI/environment gate.

One WebKit run overlapped a rebuild and failed when the build replaced a tile fixture beneath it. This scheduling error is retained in the log and is not a map crash result. Later browser verification uses a stable completed build. Initial new browser assertions also incorrectly read a hidden navigation-options paragraph with `innerText` and expected a hidden passenger-only repeat control to be disabled. The corrected case verifies both the hidden detailed text and the visible map-card explanation, and verifies the actual driver/passenger control contract. No application behavior or acceptance requirement was relaxed to accommodate these fixture mistakes.

The existing full browser scenario expected measured motion to be omitted and an older GPS callback to discard a newer still-fresh fix. Those assertions described the behaviors this phase intentionally changes. It now verifies exact measured heading/speed, excludes derived server navigation state from the upload, preserves the newer fix when an older callback arrives, and separately advances time to verify real observation expiry through `refreshLive()`. This does not claim an exact 24-second autonomous expiry on a suspended page; the existing independent map expiry budget can reach 30 seconds.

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

The final complete local navigation invocation exited 0. Its eight reported groups passed: navigation/voice; retained-route retry; fresh-GPS route retry; basemap/context-loss fallback; native Java-bridge fixture; traffic/alternatives/wrong-direction/arrival; route-policy retirement/recovery; and driver/passenger layouts. The log also contains request-teardown `BrokenPipeError`/`CancelledError` diagnostics while browser contexts close; no testcase assertion failed in that final invocation. GitHub Chromium/WebKit/emulator receipts remain separate release checks. The native bridge fixture runs in a browser and is not an installed APK test.

No physical Android APK, iPhone Safari/PWA, road driving, GNSS open-sky accuracy, background-battery or signed in-place update acceptance is claimed. The native motion serializer is implemented in source; protected APK compilation/signing/update verification remains required. Native weak-signal-report parity is still pending.

The existing 26-barangay fixture suite uses the repository's catalog and coverage data. Its pass validates internal application consistency against that dataset. It does not verify actual road distances, destination entrances, one-way restrictions, private access, road surface, pedicab restrictions or safe loading points. No catalog coordinates or routing graph corrections were invented in this phase.

The requested real journeys around Mati Terminal, Public Market, City Hall, Dahican, Baywalk, Subangan, Sleeping Dinosaur, hospitals, schools, subdivisions and barangay roads still need independently verified endpoints and access information, both travel directions, every supported vehicle category and explicit field evidence.

## Performance and operating cost

The baseline's device/network target table remains unmeasured. There is no valid before/after p50/p95/p99, 60FPS, 5–10m accuracy, three-second delivery or battery claim. The corrected synthetic outputs above are measurable correctness improvements, not performance substitutes.

No infrastructure was purchased or activated. The candidate retains existing adapters, provider budgets and Cloudflare storage. Actual account plan, concurrent workload, CPU, D1 row counts and provider entitlement remain unverified. Additional policy reads and metadata updates must be included in a representative cost/load test; no zero-cost scale guarantee is made.

## Production gate

No production deployment, protected admin change or APK download-link update is established by this report. The existing workflow's automatic upload targets the pilot artifact, while the official app needs the composed shared-admin artifact. Correct official project/bindings, isolated preview, final CI, protected rollback point, native/physical acceptance and post-deployment health evidence remain applicable gates. User authorization exists to release verified improvements; missing access or test evidence must not be replaced with a claim that the release happened.
