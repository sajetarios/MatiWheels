# MatiWheels 0.20 — featured drivers and navigation

Release metadata: `release.json`, version **0.20**, Android version code **20**.

## Official environment

The canonical environment is [matiwheels-pilot.pages.dev](https://matiwheels-pilot.pages.dev), with Passenger at `/passenger/`, Driver at `/driver/`, and Super Admin at `/admin/`. The source of truth is [sajetarios/MatiWheels](https://github.com/sajetarios/MatiWheels), branch `feature/central-pilot`. All portals continue to use the existing centralized Cloudflare D1 database bound as `DB` to that Pages project.

This release uses the existing free infrastructure. It creates no public environment, introduces no database schema migration, and changes no paid service plan. The sample local Wrangler database identifier is not a production target.

## Passenger discovery

- Passenger Home shows separate **Sponsored** and **Top rated for 30 days** sections before booking, including explicit loading, empty, invalid-selection, and connection-error states.
- Sponsored placement remains visibly paid and requires an active, approved, unexpired placement. A driver may independently earn the monthly badge as well.
- Monthly recognition requires a rolling 30-day average of at least **4.8**, with at least **three verified completed-ride ratings** in that rolling window, maintained for **30 consecutive days**. Rating arrivals and expirations are checked throughout the period. A recovered current average cannot erase an earlier dip.
- New reviews record a server timestamp atomically with the completed-ride rating. Undated legacy totals remain valid lifetime ratings but cannot prove monthly consistency. Bounded or incomplete evidence cannot award the badge. Clients receive aggregate scores and eligibility, not the private rating timeline.
- Featured drivers must match the selected vehicle, seat count, nearby pickup, approval, availability, and wallet eligibility. Selecting a card opens the existing vehicle/driver details and direct-request flow; availability is checked again before booking. Previous-driver preferences and explicit approval of any extra pickup charge remain in place.
- Discovery reuses the preview response and is throttled to approximately one quiet refresh per 20 seconds while visible. Stable cards retain their focus and scroll position. Session changes discard old responses. Only the selected exterior photo is included in the response, without duplication in each group.

## Driver navigation

The driver portal shows a navigation-ready strip while idle. Accepted rides show pickup guidance, then a destination preview at pickup and drop-off guidance during the trip. The in-page panel includes the next maneuver, road route, driver/pickup/drop-off markers, remaining distance, an ETA based on remaining route-step durations, route steps, overview, and recenter/follow controls. Guidance does not advance ride stages or change fares.

**Road route → Load route** explicitly consents to sending the leg endpoints to OSRM for noncommercial test routing. Sustained accurate off-route fixes may send the current position again, with throttling and failure backoff. Weak or expired GPS pauses progression. Leg changes cancel obsolete requests. An explicit **Waze** action opens the current stop in Waze or its web fallback; native Android derives that target from its assigned trip.

Loaded directions remain available in the current session during connection loss, with an offline or paused-GPS label. Rerouting and unavailable street tiles require connectivity. This release provides no live traffic feed, downloadable offline map regions, guaranteed routing availability, or verified live-road navigation. Use synthetic data with the public test router.

## Versioning and verification

The Pages build and central Android build read the same release metadata. Pages exposes `/release.json` and applies release queries to mutable client assets so a new page does not mix old and new interfaces. Android and browser navigation source and styles are kept identical.

Verified locally: all 20 backend/D1 and navigation automated tests; Passenger discovery flows in Chromium and WebKit, including session isolation and stable refresh; navigation lifecycle tests in both engines; Android source compilation and both role APK builds. The complete centralized booking suite passed in Chromium and WebKit against the bundled Worker and a synthetic persistent D1 database, including sponsorship, driver selection, messaging, trip progression, settlement, receipts, ratings, preferred drivers, pickup surcharges, and cancellation. The synthetic backup-and-restore drill passed all 12 reconciliation result sets and financial, relationship, role, and photo integrity checks. Dependency audit reported no known vulnerabilities. No live-road or physical-device sign-off is claimed.

Production deployment is verified separately through the existing Pages project's deployment record and the canonical site's `/release.json`; this source document does not establish deployment by itself.

**Installed Android update remains pending.** The original native signing key was not found in the available workspace. Compilation was verified, but no replacement-signed build is an approved in-place update and no native 0.20 release is claimed.
