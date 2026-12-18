# Android private pilot

Build only from the reviewed Android branch. For the restricted Pages origin set MW_ORIGIN to the confirmed project HTTPS origin ending in .pages.dev and MW_ACCESS_TEAM to the team slug from Cloudflare One. Use the SDK and signing requirements in README.md and run bash build-central.sh. The default v0.14 and loopback origins do not initiate this login.

The verification window uses Cloudflare email PIN and authenticator verification. It has no native JavaScript bridge. The app uses its own WebView cookie store and sends only the Access session to its exact API and photo endpoints. The MatiWheels session remains separate. Native requests never follow redirects. Return to the foreground to renew access if sharing stops. Refresh ride and payment state before retrying any interrupted operation.

Do not distribute builds signed with a temporary certificate. Before releasing, test both roles on a clean physical device with current Android System WebView. Verify cancellation, incorrect PIN, MFA, re-entry, denied identity, sign-out, forced Access expiry during payment, and GPS notification stop. Confirm no write replays, then pair with Safari. Do not enable service-token bypasses or embed an account secret. An origin change requires an explicit review of the endpoint allowlist.

## Tester apps v0.17

Use `bash build-testers.sh` for the Passenger and Driver tester update. It builds the v0.16 privatepilot package IDs with version code 17. The original v0.14 apps and the private build command above stay separate. The tester transport only accepts the two fixed JSON endpoints. It sends no Access cookie, shows no Access window, and rejects redirects and HTML. Users still sign in to MatiWheels. Drivers still need review.

Use the SDK layout in README.md. Run `bash tests/tester-transport.sh`, then the paired emulator and WebKit test in CLOUD.md. Without a signing file the output under out/testers-check has a disposable certificate and is for build checks only. For in-place updates use an absolute KEY path to the encrypted v0.16 keystore and supply MW_SIGN_PASSWORD through a protected environment. The script checks the signing certificate before copying exports to out/testers. Keep the keystore and unlock value outside the repository. Never uninstall the old app to work around an unexpected signer.

### Cloudflare scope

Use public path overrides on the **exact production hostname** only. Review the deployed bundle before publication. Allow the two role directories, invitation directory, their referenced static files, and only the exact API paths /api/pilot and /api/pilot/photo. Do not expose /admin, /admin/placements, preview hosts or all of /api. Use /join/ for invitations once verified. Keep normal Access policies on other paths. To roll back remove only the tester path overrides, then verify both role URLs require Access again. This does not change database records.

Before sharing, open all three links signed out, confirm non-admin API authentication, check that Super Admin and previews still require Access, and complete a ride each way using clean Android and iPhone devices. Use synthetic test data and test payments only.
