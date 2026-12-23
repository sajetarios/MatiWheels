# MatiWheels 0.22 — larger maps and spoken navigation

Shared release metadata: `release.json`, version **0.22**, Android version code **22**.

## Driver and passenger maps

The active driver view gives most of the viewport to the map. A compact next-turn card overlays the top, and route time, remaining distance, voice, recenter and overview controls overlay the bottom. The primary trip action stays below the map, and Messages remains available in the navigation dock. Short portrait screens use compact cards; landscape screens place the dock along the right edge. Pickup, at-pickup preview and the drop-off leg retain their existing trip-state transitions.

The passenger map is larger and uses the same readable road treatment. Both roles retain real OpenStreetMap road tiles, with the previous dark inversion removed, visible attribution, clearer pickup/drop-off pins and a prominent live vehicle marker. A direction arrow appears only when the location provider or measured movement supplies a heading. An unknown heading is shown as a position dot.

The external Waze action is replaced by navigation inside MatiWheels. The map is a two-dimensional road view; this release does not add Waze traffic data, hazard reports, lane guidance or a three-dimensional map engine.

## Starting guidance and voice

**Start navigation** enables voice through an explicit tap and asks to start live GPS sharing when needed. Road routing still requires the existing per-leg confirmation: **Load route** sends that leg's endpoints to the public OSRM test router and permits throttled reroutes after sustained deviation. The consent explains that routing is for noncommercial test rides. Cancelling GPS or routing consent leaves navigation paused. Loading a preview never changes the booking, fare or trip stage.

**Voice** switches spoken directions on or off; the speaker button repeats the current direction when guidance is usable. Prompts use the actual remaining distance to the maneuver, rounded for speech, and are deduplicated as the driver approaches it. Browser speech prefers an available local English voice, including Philippine English when available. The Android source uses an installed local English text-to-speech voice and displays an unavailable state if no suitable voice is ready.

Turn prompts require the current ride and leg, an accepted road route, a fresh location reading with accuracy of 35 metres or better, a visible app and connectivity. Preview at pickup is silent. Speech stops when GPS becomes weak or expires, the app is hidden, connectivity is lost, a reroute is in progress, the driver leaves the route, the leg changes or the ride ends. Old route responses and older location updates cannot restore obsolete guidance. Device audio settings and speech-engine availability still determine audible playback.

## Faster location feedback

The driver's browser map consumes fresh, consented device fixes directly, before waiting for the next server poll. Backend location sharing keeps its existing throttle. Heading and speed are used locally and are not added to the central location payload. A weak or stale local fix pauses guidance instead of falling back to an older server location.

The native location service exposes a copied, ride-scoped local fix to the driver map and retains the existing backend update interval. Location sharing still ends through its existing stop control, ride lifecycle and service checks. Browser guidance and sharing pause when the page is hidden; native voice pauses when the activity is not visible. The visible navigation screen requests a screen wake lock where supported, and releases it when sharing stops.

## Environment and release scope

The canonical environment remains `https://matiwheels-pilot.pages.dev`, using the same central repository, `feature/central-pilot` branch and existing D1 database. This release introduces no database migration, new public environment, paid service or infrastructure-plan change. The shared version also refreshes mutable web asset URLs.

The browser/PWA deployment is established separately by the successful release workflow and the canonical site's `/release.json`. Android source and compilation are included; a signed native update still requires the existing signing keystore. A source release does not establish that installed APKs have been updated.

## Validation

Navigation unit and browser checks cover route parsing and progress, spoken cue distances, voice opt-in and mute, repeat controls, duplicate suppression, GPS accuracy/freshness, hidden/offline state, obsolete route responses, end-of-trip cleanup, immediate local fixes and older server polls. Layout checks exercise the complete driver and passenger pages at 390 × 844, 320 × 568 and 844 × 390. Synthetic map and routing responses avoid transmitting test locations to external providers.

The existing release gate also builds the Pages bundle, runs backend and discovery checks, exercises the central ride flow in Chromium and WebKit, verifies synthetic database recovery, and runs Android-to-WebKit ride exchanges. Native Java compilation covers both role applications. These checks do not substitute for physical-device audio or live-road validation.
