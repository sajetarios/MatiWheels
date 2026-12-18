# Android private pilot

Build only from the reviewed Android branch. For the restricted Pages origin set MW_ORIGIN to the confirmed project HTTPS origin ending in .pages.dev and MW_ACCESS_TEAM to the team slug from Cloudflare One. Use the SDK and signing requirements in README.md and run bash build-central.sh. The default v0.14 and loopback origins do not initiate this login.

The verification window uses Cloudflare email PIN and authenticator verification. It has no native JavaScript bridge. The app uses its own WebView cookie store and sends only the Access session to its exact API and photo endpoints. The MatiWheels session remains separate. Native requests never follow redirects. Return to the foreground to renew access if sharing stops. Refresh ride and payment state before retrying any interrupted operation.

Do not distribute builds signed with a temporary certificate. Before releasing, test both roles on a clean physical device with current Android System WebView. Verify cancellation, incorrect PIN, MFA, re-entry, denied identity, sign-out, forced Access expiry during payment, and GPS notification stop. Confirm no write replays, then pair with Safari. Do not enable service-token bypasses or embed an account secret. An origin change requires an explicit review of the endpoint allowlist.
