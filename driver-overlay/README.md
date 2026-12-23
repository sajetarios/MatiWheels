# Driver map-first production adapter

This is an additive presentation-only layer, not a backup of the private Pages
application source. It activates on the existing driver navigation layout for
mobile screens, after verifying that the expected original driver assets and
DOM are present. No database, session, map routing engine, or ride state is
replaced.

## Build and verification

```sh
node driver-overlay/build-attachment.mjs
node driver-overlay/test-attachment.mjs
```

The exact deployed module is `driver-compact-adapter.js`.
SHA-256: `68a397df3f47553395339079713f9e3f70397028f704a2c8078745f911990378`.

The production Cloudflare Worker `matiwheels-passenger-gps-hotfix` already owns
the driver routes. Version `92250ae0` updates this module and wraps the existing
default request handler; all original handler code remains intact apart from
its export declaration. No new route, binding, secret, or Pages deployment was
created. The previous working compact UI version is `4d3f60e5` (immediate rollback target). The pre-adapter version is `d56b3269`.

```js
import { attachCompactDriverUI } from "./driver-compact-adapter.js";
// Existing code remains untouched; name its existing default object:
const mwOriginalHotfix = {
  /* existing fetch handler */
};
export default attachCompactDriverUI(mwOriginalHotfix);
```

The adapter is pinned to the existing driver stylesheet and script paths on
production revision a19e28e01f20421d027d90486a642b2479bf1969. If either path is
absent it preserves the existing HTML response. When it injects the two additional
resources, the response contains X-MatiWheels-Driver-UI: compact-trip-v2. Legacy v1 asset URLs remain supported. After
a newer release, re-check the UI and retire or adapt the temporary Worker layer
rather than repointing it blindly.

The synthetic regression workflow tests driver states, viewport sizes, map
identity, existing buttons and notifications, session cleanup and fallback.
Verification of the actual production page confirmed the original driver files,
additional CSS and JS, and successful execution without changing the Pages
release. Authenticated live trips were not created or completed during tests.

## Map-first update (2026-12-24)

Tested code commit: `b760526e6664d3ce5f121b762d08cdbd1720e940`.
[Verification run](https://github.com/sajetarios/MatiWheels/actions/runs/51450750363) passed.
On the synthetic 390 × 844 active-trip fixture, actual map height increased
from 379 px to 534 px. ETA/GPS/traffic status remain visible; the existing traffic,
voice and alternative-route controls are available in Route details. The legend
has an accessible close button. Original ride actions, SOS, dock, session and
online/offline handlers passed the regression suite.

The live driver page was verified to load the original pinned driver assets plus
both new v2 assets, and to execute the UI adapter. The backend version endpoint
still reports 0.60, revision a19e28e01f20421d027d90486a642b2479bf1969.
No authenticated live ride was modified for verification.
