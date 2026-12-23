# MatiWheels official release checks

Use one candidate commit throughout. A change to ride behavior requires retesting the affected scenarios. Keep the current live version available for rollback. Do not publish the pilot directory.

## Before field testing

- Build on Node 24 with `npm ci`, then run `MW_RELEASE_MATRIX=1 npm test` and `npm audit --audit-level=high`. The matrix uses isolated D1 instances, 26 barangay fixtures and four destination directions. Each request must produce one matching receipt. Repeated payment confirmation must fail without changing history.
- Run `node tests/capacity.mjs` locally. Record machine, concurrency, errors and p95 for reads and mixed GPS writes. Benchmark separately from browser tests. These are bursts against a local emulator, not daily production capacity.
- Run the browser checks from the central verification workflow plus driver-layout.py, driver-location.py, nearby-map-browser.py and alert-browser.py. Verify Android build and WebKit exchange. Check local backup restore and wallet reconciliation.
- Confirm the official app's deployed revision, official database binding, admin host, notification settings, road provider, service area, payment mode, free quota headroom and rollback deployment in the existing dashboards. Stop if a newer live change is missing. Use the composed out/official artifact only. Keep all billing upgrades and live payments off.

## Supervised rides

Use five approved test drivers (D1–D5), ten consenting adult testers (P1–P10) and a stationary coordinator. Keep tests isolated from public dispatch and real money. Use approved routes and vehicles only. Drivers should park before interacting with the device. Do not call emergency services during a drill.

Run each of the ten pairings three times. Assign D1 to P1 and P6, D2 to P2 and P7, and continue through D5 with P5 and P10. Alternate Android and iPhone between roles. Confirm each ride has one assigned driver and one receipt. Use a separate cancellation test before the completed rides.

1. Start with a short city route such as Mati Terminal to City Hall. Check pickup pin, road shape, driver identity, ETA and both trip histories.
2. Use a longer route such as the city center to Dahican. Check a planned lawful detour, rerouting, voice guidance, traffic availability and destination accuracy. Distinguish unavailable traffic data from clear roads.
3. Repeat a known route with a locked phone and a controlled signal interruption while parked. Verify notification delivery and opening, stale GPS indication, reconnection and exactly one settlement. Also check new offers and document corrections with the app closed on both platforms.

Record only pseudonymous test IDs in private notes. Keep real phone numbers, exact home locations, documents, tokens and receipts out of GitHub.

| Ride | Pair | Phones and app versions | Route | Quoted km | Measured km | Quoted fare | Expected fare | Receipt | Commission | GPS and push | Result |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---|---|
| 01–30 | | | | | | | | | | | |

Compare the suggested route with independent distance evidence on the same roads. Record detours separately. Recalculate the approved tariff, passenger count, extras and rounding independently. Check the locked quote, passenger receipt, driver net, wallet and admin ledger. Escalate unexplained differences, missing messages, duplicate charges or unsafe guidance before expanding the pilot.

## Operations

Rehearse a dispute from receipt lookup to a documented resolution and ledger reconciliation. Test account suspension, recovery, driver document privacy, verification corrections and session expiry using synthetic data. Assign a dispatcher and incident contact, confirm the support escalation process and check applicable local operating permissions, insurance and privacy obligations with qualified local advisers before commercial use.

Record pass, fail or pending for each check, with the candidate SHA and reviewer. Only deploy after checks pass. Verify the live revision and portal access after deployment. Roll back to the previous known working deployment if startup, matching, location or settlement regresses.
