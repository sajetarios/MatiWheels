# MatiWheels 0.33 — passenger home UI

## What changes

The passenger home was inserted inside the fixed-height map container. That
clipped its vehicle photo and actions, placed white greeting text on the map's
pale background, and could hide the whole home when the map library failed.
Home content now sits before the map container and grows with its content.

The passenger booking flow now has:

- A readable greeting and a compact latest-receipt action.
- A prominent destination entry and three illustrated ride-type controls.
- A compact vehicle thumbnail with separate driver, rating, seat and availability
  labels. A single review is correctly labelled “1 rating”.
- A distinct map, route editor, payment selection and primary booking action.
- Previous-driver and discovery sections after the booking controls.
- A scrolling home area with space reserved for the five-tab navigation and
  device safe area. The Home tab resets the actual scroll container.
- Photo, unavailable-driver, service-error and missing-map states that leave
  booking controls accessible.
- A confirmed cancellation waits for a background account refresh, then checks
  the current session, ride and stage before submitting once. A second tap does
  not submit a duplicate, and an outdated cancellation is discarded.

The new viewport constraints apply to screen media. Receipt printing retains
its complete content. Active-trip navigation keeps its existing map layout.

## Validation

Local validation used Chromium 156 and WebKit 26.5 with synthetic accounts and
local test services:

- Build and all 54 automated tests passed.
- New passenger layout checks passed at 320×568, 375×667, 390×844, 430×932,
  768×1024, 1024×768 and 844×390.
- Controls were checked by hit testing for clipping and dock obstruction.
- Payment selection, latest receipt, Home navigation, receipt print layout,
  selected-driver details, ride-type capacity and active-trip transitions passed.
- Long names, missing photos, unavailable drivers, service failures and a missing
  map library passed.
- Existing discovery, chosen-driver booking, session-race, navigation, voice and
  driver/passenger map-layout browser checks passed in both engines.
- A held-refresh regression reproduces the dropped cancellation on the previous
  implementation. The corrected flow passes in both engines, including duplicate
  taps and changes to the session, ride or stage while the refresh is pending.

The new layout checks are included in the existing verification workflow.
These are browser-engine checks, not a claim of a physical iPhone or Android
device test.

## Publication status

This is a source candidate on `feature/central-pilot`. Production was observed
at version 0.31, revision `990e35adfc70708edd67c1300954f79cd39d3a61`, on
19 December 2026 (Asia/Manila). A source push does not establish deployment.

Production publication remains controlled by the existing `MW_ROUTING_READY`
gate and the post-deployment verification. See [ROUTING.md](ROUTING.md).
This UI change leaves the routing configuration unchanged.

The web build stamps 0.33 into the page and versioned asset URLs. Native Android
packages must be built and signed separately with the existing release identity;
this update does not claim that installed APKs have changed.
