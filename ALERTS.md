# MatiWheels 0.52 release gate

Keep the pull request in draft until the real-device matrix passes against an isolated HTTPS deployment with synthetic accounts. The centralized branch deploys to production on merge when its deployment flags are enabled. Never use real rides for acceptance.

## Configuration

- Use Node 24 and npm ci. Apply cloud/migrations/0006-alerts.sql after 0005-safety. The production helper validates the additive schema and required Pages secrets.
- Store the same base64url P-256 VAPID key pair as VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in Pages secrets. Only the public half goes to clients. Set VAPID_SUBJECT to a monitored mailto address or HTTPS contact. Keep MW_MEDIA, MW_PEPPER and MW_ADMIN_KEY separate. Rotating MW_MEDIA requires a migration for existing media and encrypted registrations.
- Enable Firebase Cloud Messaging HTTP v1. Put the messaging service account JSON in FCM_SERVICE_ACCOUNT as a server secret. Limit its project permissions to message delivery. Never package service account data in an APK.
- Deploy cloud/alert-clock.js via wrangler deploy -c wrangler.alerts.jsonc with an independent random MW_ALERT_CLOCK secret of at least 32 bytes on both the clock Worker and Pages. Use an isolated URL in a separate test configuration. The production clock targets only the pilot origin. Inspect scheduled logs every minute for queue delay and failures. Verify free-tier limits before rollout. No browser needs to be open. Pages also starts a drain after the event transaction commits. Delivery has a six-attempt cap, exponential backoff and per-event expiry. A short offer can expire before the next scheduled retry.
- Use the Gradle project for unified FCM builds. Install Gradle 8.11.1, JDK 21, Android platform 35 and build tools 35.0.0. For MatiWheels Unified in matiwheels-5740b, set MW_GOOGLE_SERVICES_JSON to the absolute path of the Android google-services.json outside the checkout. Alternatively set MW_FIREBASE_CLIENT_KEY to the restricted Android client key. The build checks the project, sender and app ID. Keep FCM_SERVICE_ACCOUNT exclusively on the server. Supply KEY as an absolute protected key path, MW_SIGN_ALIAS and MW_SIGN_PASSWORD through a secure environment. Run bash android/release.sh. It checks the signer against the previously released unified v0.31 APK before signing and after verification. Legacy two-package builds have no FCM service.
- Run npm test, python tests/alert-browser.py in a notifications-capable Chromium profile, npm audit --audit-level=high, the central verification workflow, and gradle -p android assembleDebug. For restricted Chromium shells, MW_CAPTURE_DISPLAY=1 captures the notification arguments instead of testing OS display. Never treat a debug APK as a signed release. A debug build without Firebase values can only test offline UI.
- Use Alerts to enable push on each device. Use a fixed landmark only while stationary. A fixed shift with a registered device lasts up to 30 minutes without a heartbeat. For GPS, go online and choose **Receive rides while parked** while stationary with a fix less than 30 seconds old. This authorizes the last confirmed position for up to 30 minutes, bounded by the registered session. Stop parking before driving away. A new fix over 150 m away, ride acceptance, going offline or signing out ends the window. A disconnected device with a revoked registration is excluded from matching. Moving drivers still need fresh GPS. Active navigation requires consent, precise GPS and a road route. MW_APPROACH_BANDS accepts three descending [meters, seconds] pairs, default [[500,240],[200,120],[30,35]]. Remaining time is proportional to progress along the provider route. Each leg records the highest announced level so jitter cannot cross a threshold twice.
- The admin portal uses the existing shared console account. All authorized sessions share its read state. Its 15-minute lock limits push delivery. No new admin identity or background authentication bypass is provided. Notifications are tied to sessions and device proof. A browser subscription is associated with one account at a time. Re-enable after changing accounts or losing browser storage. Android token rotation may require reopening and re-enabling alerts.
- Provider acceptance is distinct from a device fetching its ticket and a person reading an item. Compare alert_jobs.sent, fetched, status and attempts with alerts.seen. Do not log device secrets, credentials or raw positions. History is retained up to 30 days with scheduled cleanup. Reconnect to reload history even if permission is denied. Expired offers must not be actionable.

## Isolated device build

1. Verify ownership of the separate matiwheels-alert-test.pages.dev project before enabling the Android device build or starting its timer. Provision a fresh synthetic D1 database bound only as TEST_DB and apply the migrations there. Never bind the pilot database. Use separate test secrets for the accounts, Web Push and clock. Store a random 24–64 character code as MW_TEST_PASS on the test project only. Distribute it privately to testers. The signed device cookie lasts seven days, and rotating the code invalidates it. Test pages and APIs refuse access without a valid cookie, except the separately authenticated retry clock. Keep real payments off.
2. Run npm run build and then node cloud/build.js --device-test. Only out/device-test belongs on the device site. The test API refuses the production origin, a DB binding, missing TEST_DB, production mode and payment webhooks. The normal bundle still blocks the test origin.
3. Use wrangler.alert-test.jsonc for the isolated retry Worker with the same test MW_ALERT_CLOCK as the test site. The production timer cannot be retargeted by an environment variable.
4. With the Android client file configured and the test signing certificate authorized for that client, run MW_DEVICE_TEST=true gradle -p android assembleDebug. Use a clean Android test profile on a dedicated handset. The application ID matches the unified APK, so never uninstall a real driver's app to install this test. Unconfigured debug builds target an invalid origin. Release builds target the pilot site regardless of MW_DEVICE_TEST.
5. Check the test release.json revision before testing. Disable the test timer and remove synthetic subscriptions after acceptance. Record results below without secrets.

## Physical acceptance record

All rows are pending. Record OS, browser/build, revision, permission state, timestamp, event identifier, delivery delay and observed result for each test. Use independent devices/accounts, including one ineligible driver. Never attach push tokens or passenger information.

| Test | Unified Android APK | Android installed PWA | iOS Home Screen PWA |
| --- | --- | --- | --- |
| Enable alerts from a user gesture, deny and re-enable | Pending | Pending | Pending |
| Close normally, lock, wait five minutes, request at a fixed location and again in GPS parked mode, verify one offer with fare, tap and authenticate | Pending | Pending | Pending |
| Decline, reassign, race acceptance, verify a single winner and both Group Ride slots | Pending | Pending | Pending |
| Follow a consented test route through 500 m, 200 m, arrival and driver waiting | Pending | Pending | Pending |
| Hear both legs, volume, mute, turn priority, skipped turn, fresh reroute, jitter and no repeats | Pending | Pending | Pending |
| Background speech during an active GPS foreground service | Pending | OS dependent | OS dependent |
| Disconnect briefly, reconnect before expiry, then repeat past expiry | Pending | Pending | Pending |
| Sign out, switch accounts, revoke, mute, clear and verify isolation | Pending | Pending | Pending |
| Closed admin application, pending count and review after unlock | Web console | Pending | Pending |
| Approval, correction, rejection and revision audit | Pending | Pending | Pending |

An installed iOS Home Screen app needs notification permission. Background web GPS and speech may pause. Android requires Play services for FCM and permission for notifications. Force-stop, battery restrictions, Focus, silent mode, poor GPS, no data, expired sessions and OS throttling can block sound, updates or delivery. A notification action opens the account and requires confirmation before changing a booking. During tests a passenger or observer should handle the phone while a driver is moving.

After the device gate passes, verify the production SHA and Pages health, repeat authorized synthetic smoke tests, record results, then release the verified APK. Roll back the Pages bundle and disable the clock if needed. Preserve the database and audit records.
