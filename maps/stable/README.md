# MatiWheels map release 32

The passenger and driver files in v32 are the exact public JavaScript bodies verified against app.matiwheels.com on 29 December 2026. The manifest records the originating Cloudflare Worker version and hashes. Git history keeps this release recoverable independently of Pages, rental features and the application database.

## Release policy

Keep version 32 immutable. Make intentional map changes in a new release directory with a new URL revision. Keep old URLs available to existing sessions. For unrelated work preserve the scripts, Leaflet, map CSS, coverage data and the order of the map loaders. A dependency change stops the build and requires a compatibility review. Keep the existing Worker and adapter modules when changing Pages.

## Verification

Run these commands from the repository root.

    node maps/stable/check.mjs
    node --test tests/stable-map.test.js
    python tests/stable_map.py
    node maps/stable/check.mjs live

The browser suite needs Playwright with Chromium and WebKit. The local checks run within the standard build, npm test and navigation tests. The live command verifies both public pages and all four served scripts against Git. Run it before and after a release. A nonzero exit requires investigation. Do not deploy a stale branch that lacks these checks.

## Worker updates

Start from the active matiwheels-passenger-gps-hotfix entry module. Save a private copy and record its version ID and SHA-256. Keep Worker source, bindings and secrets outside this repository. Generate the protected entry module with the recorded hash and a new output filename.

    node maps/stable/check.mjs bundle current.mjs EXPECTED_SHA256 protected.mjs
    node --check protected.mjs

The guard embeds all four approved map responses. On recognized passenger and driver pages it restores stale script references and drops duplicate map loaders. It leaves other requests with the existing handler. It does not restore whole HTML pages, missing containers or unknown loaders. This is automatic recovery at the map layer. It does not roll back unrelated deployments.

Publish only the checked entry module in the existing frontend Worker. Keep prior Cloudflare versions. If the wrapper itself breaks a portal, restore the immediately preceding healthy frontend Worker from deployment history and repeat the public checks. Never roll back the application database or unrelated Pages features to recover a map. A manual replacement of the entire Worker bypasses this protection.

## Appearance revision 33

The daylight adapter is an outer wrapper: version 32 remains immutable and
its old URLs remain available byte-for-byte. The standard CI verifies both
wrappers together. Use `node maps/stable/check.mjs live 32` before the
appearance release, and `node maps/stable/check.mjs live 33` afterward. The
second command checks both the original hashes and exact derived bytes. See
`docs/map-v2-daylight.md` for the additive, checksum-gated release procedure.
