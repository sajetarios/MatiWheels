# Map V2 daylight appearance (revision 33)

The appearance adapter is deliberately separate from the pinned routing and
camera assets. The app stylesheet is included in the normal build. The
production edge adapter additionally intercepts the four checksum-pinned v32
passenger/driver map URLs when explicitly requested with `appearance=33`.
Existing URLs remain byte-for-byte unchanged. API and other hosts pass through.

## Verification and release

1. Run `npm test` and the passenger and driver browser layout regressions. In
   an authorized release workspace, set `MW_V32_PINNED_MAP_FIXTURE` to the
   previously verified production asset JSON and run
   `node --test tests/map-v2-daylight.test.js`. The fixture contains the exact
   production assets and is not committed or distributed.
2. Confirm the existing edge worker still has the v32 protection wrapper and
   back up its active version. Do not replace the GPS or route wrappers.
3. Generate an additive worker suffix using the exports from
   `cloud/map-v2-daylight.mjs` and the contents of `web/map-daylight.css`:
   append `navigationRelease.fetch=(<installMapDaylight function expression>)(navigationRelease.fetch.bind(navigationRelease),<JSON-encoded attachDaylightPalette source>,<JSON-encoded CSS>);`.
   Preview and validate the exact appended worker. The existing worker and its
   bindings, production data and payment configuration remain unchanged.
4. Verify the new assets return `X-MW-Map-Appearance: 33`, old assets still
   match their pinned hashes, and driver/passenger daylight maps are readable.
   Toggle optional dark mode and return to light; confirm the route and camera
   are retained. Check a small phone, landscape and desktop, and confirm the
   passenger route confirmation and collapsed map-first state still work.
5. Roll back to the prior edge worker version if live checks fail. Do not
   migrate or reset the database to release or roll back this appearance change.
