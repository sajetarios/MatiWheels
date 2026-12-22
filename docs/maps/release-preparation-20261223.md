# Mapping release preparation — 23 December 2026

This follow-up addresses two bounded source defects after the verified provider/cache candidate `d7920c13e1a62cd2fa1f45be4f42fcee0ff982e0`. Its verification receipt remains [PR107](https://github.com/sajetarios/MatiWheels/pull/107). A later source revision requires its own combined checks; the earlier 467 primary and two hosted-admin passes do not validate a later change.

## Traffic off must suspend tile work

The existing vector map changed traffic-layer opacity when the user disabled traffic. MapLibre still considered those sources in use, so moving the map could request more traffic tiles. The same distinction mattered after a traffic allowance failure: hiding a layer did not stop its source.

The correction removes only traffic layers and their sources, retaining their definitions and ordering for an eligible re-enable. MapLibre's public source-removal path releases that source's decoded tiles. The street basemap, route and vehicle layers remain available. Initially disabled traffic is removed from the style before creating the renderer.

A separate traffic cancellation generation guards queued calls, permitted byte-cache hits, response headers and delayed body completion. Disabling traffic, reaching a terminal quota response or disposing the map aborts associated traffic requests. An old response cannot repopulate traffic state or mark a newly enabled source as limited. Turning the control on does not override an existing quota stop. The established refresh cadence remains unchanged.

This is a request-lifecycle and off-state correction. It does not establish a provider agreement, change public-provider access, set a global zero-sized tile cache, or solve every expiry/retention case for traffic that remains enabled. Complete provider notices and rendered/offscreen retention under the applicable agreement remain separate release requirements.

## Scheduled alerts behind Access

The existing scheduled clock has a signed application request and fixed pilot/test destinations, but previously had no way to supply a separate Cloudflare Access service identity. An interactive Access login can therefore stop that machine request before application authentication. A rejected HTTP redirect alone does not prove which layer generated it.

The optional `MW_ALERT_ACCESS_CLIENT_ID` and `MW_ALERT_ACCESS_CLIENT_SECRET` pair now provides the two dedicated Access headers. Both absent preserves the previous request. A partial or malformed configured pair fails before sending a request, with an error that does not disclose the values. The original application bearer, timestamp, fixed destinations, manual redirect handling and scheduled-only interface are preserved. The API's existing authorization remains required.

[ALERTS.md](../../ALERTS.md) documents encrypted clock-only configuration and the required narrowly scoped Service Auth policy. The [Cloudflare service-token documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) specifies the separate request headers and policy type. This source change creates no service identity, changes no Access policy and activates no scheduled task. The official application remains a separate deployment contract; the existing pilot clock is not retargeted to it.

## Verification and release boundary

Focused tests exercise actual request behavior, source/layer lifecycle, cancellation races and unchanged application authentication. The traffic browser fixture uses the installed MapLibre renderer with intercepted synthetic tiles. A rendered traffic assertion must be distinguished from a WebGL-unavailable fallback; neither is a physical-device or real-road test.

The exact integrated local and GitHub results, source and artifact identities are recorded on PR107 and in the private release receipt after completion. Do not promote an older local output directory merely because the tests for an earlier commit passed.

At this source capture, the complete local `npm test` gate passed **522/522 primary and 2/2 hosted-admin tests**, with zero failures, skips, cancellations or todo. Single-host isolation and shared-admin composition passed. Fresh GitHub CI remains pending for this later revision; its exact result belongs on PR107.

The initial 41 clock regressions had seven passes and 34 failures against the unchanged clock. All 41 then passed, alongside the existing fixed-origin/signature regression, including independent review. The initial 12 traffic-lifecycle regressions had one pass and 11 failures; the expanded vector/cache suite passed 98/98 after two further cancellation cases. These focused groups overlap the complete suite and must not be summed into its count.

The real WebKit probe passed both hybrid and TomTom configurations with decoded MapLibre tiles. The unchanged-source browser comparison failed specifically at the OFF source-removal/held-request cancellation assertion, before reaching the later pan assertion. The local Chromium binary was absent, so no local Chromium renderer pass is claimed. Fresh CI must show actual renderer PASS output, not merely the explicitly labeled WebGL-unavailable path, to supply that evidence.

The first integrated run exposed two older source-extraction fixtures that omitted the new helper dependencies (520 passes, two failures). They now execute the actual suspension/refresh helpers while retaining the existing behavior assertions and adding terminal-limit checks. Independent review and all four map-control tests passed before the final complete 522-test run. No application behavior or acceptance condition was weakened to address these fixture failures.

| Requirement | Boundary |
| --- | --- |
| Existing production accounts and bookings | No migration or production-data operation is part of these changes |
| Provider permission and account-wide usage | Written permission, full attribution/retention and aggregate budgeting remain required |
| Live scheduled-alert recovery | Separate approved identity/policy, secret provisioning, deployment and scheduled-run observation |
| Notification receipt | Provider acceptance, device fetch/display and observed receipt require distinct evidence |
| Official preview | Requires an isolated official test profile and synthetic database; current production bindings must not be copied into preview |
| Workers performance | Requires actual complete-handler CPU/resource measurements; local wall time is insufficient |
| Physical acceptance | Android/iPhone GNSS, background behavior, battery and verified Mati road/access tests remain required |
| Release and rollback | Use a fresh exact-revision artifact, retain production data and validate the actual deployed revision |

No paid service, payment flow, government access, production deployment or signed APK is introduced by this source follow-up.
