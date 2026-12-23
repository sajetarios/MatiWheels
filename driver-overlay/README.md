# Driver compact trip production adapter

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
SHA-256: `1b48a13fe907019a97d112bebee946d7e7d015800342b4864b6cbe07c47bfd1b`.

The production Cloudflare Worker `matiwheels-passenger-gps-hotfix` already owns
the driver routes. Version `4d3f60e5` adds this module and wraps the existing
default request handler; all original handler code remains intact apart from
its export declaration. No new route, binding, secret, or Pages deployment was
created. The previous version is `d56b3269` (rollback target).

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
resources, the response contains X-MatiWheels-Driver-UI: compact-trip-v1. After
a newer release, re-check the UI and retire or adapt the temporary Worker layer
rather than repointing it blindly.

The synthetic regression workflow tests driver states, viewport sizes, map
identity, existing buttons and notifications, session cleanup and fallback.
Verification of the actual production page confirmed the original driver files,
additional CSS and JS, and successful execution without changing the Pages
release. Authenticated live trips were not created or completed during tests.
