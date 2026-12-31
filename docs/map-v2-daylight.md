# Map V2 daylight appearance (revision 33)

The appearance adapter is deliberately separate from the pinned routing and
camera assets. The app stylesheet is included in the normal build. The
production edge adapter additionally intercepts the four checksum-pinned v32
passenger/driver map URLs when explicitly requested with `appearance=33`.
Existing URLs remain byte-for-byte unchanged. API and other hosts pass through.

## Verification and release

1. Run `npm test` and the passenger and driver browser layout regressions.
   CI runs the adapter against all four immutable v32 scripts from the
   map safeguard manifest. In an authorized release workspace, an optional
   `MW_V32_PINNED_MAP_FIXTURE` may be provided to verify a fresh private backup
   matches the manifest. Run `node --test tests/map-v2-daylight.test.js`.
2. Confirm the existing edge worker still has the v32 protection wrapper and
   back up its active version. Do not replace the GPS or route wrappers.
3. Generate the additive Worker entry from the verified backup:
   `node maps/stable/check.mjs daylight current.mjs EXPECTED_SHA256 daylight.mjs`.
   Run `node --check daylight.mjs`. The generator requires the existing v32
   guard to be the last wrapper and refuses hash mismatch or unknown suffixes.
   Preview and validate the exact appended Worker, keeping its bindings,
   production data and payment configuration unchanged.
4. Run `node maps/stable/check.mjs live 33` after release and verify the
   new assets return `X-MW-Map-Appearance: 33`, old assets still match their pinned hashes, and driver/passenger daylight maps are readable.
   Toggle optional dark mode and return to light; confirm the route and camera
   are retained. Check a small phone, landscape and desktop, and confirm the
   passenger route confirmation and collapsed map-first state still work.
5. Roll back to the prior edge worker version if live checks fail. Do not
   migrate or reset the database to release or roll back this appearance change.
