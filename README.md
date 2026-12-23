# MatiWheels · Cloud pilot candidate

## Current candidate · 0.33

The [passenger UI update](RELEASE-0.33.md) fixes clipped home content, gives the
booking flow a compact charcoal-and-lime layout, and reserves space for mobile
navigation. It includes browser regressions for phone and tablet layouts,
payment controls, receipt printing and map-unavailable states.

### Routing integration · introduced in 0.32

The [routing operations guide](ROUTING.md) describes TomTom integration,
centralized driver/passenger routes, voice navigation, Super Admin API usage,
free-plan protection, and the checked production/Android release requirements.
The existing production origin is `https://matiwheels-pilot.pages.dev`.
Provider setup and successful release checks are required before publication.
The v0.14 sections below are historical baseline documentation.

The [Cloudflare setup and recovery guide](CLOUD.md) covers the rebuilt Worker, D1 schema, private media, Super Admin console and v0.15 Android build option. This is a separate test candidate. The instructions below describe the unchanged v0.14 baseline and original endpoint.

## MatiWheels 0.14 · Passenger and Driver pilot

This update continues the two native apps in the supplied v0.13 archive. It keeps the original package IDs and pilot URL. It also includes editable copies of the corresponding public Passenger and Driver web clients and a local service for testing. No hosted site, live data, or private Super Admin installation was modified.

**Test rides only.** Use fictional details and places. No real transfer, ad purchase, driver verification or fare authorization is provided. Share a vehicle exterior only with permission, without readable plates, faces, documents or addresses.

## What changed from v0.13

| Area | Already in the Android ZIP | In this update |
| --- | --- | --- |
| Vehicle image | Driver upload, removal, detail photo and assigned-vehicle image | Home and details use the selected driver's exterior. Missing images have a text fallback. No generic picture represents an available driver. |
| Before booking | An optional preview, separate from the immediate request button | Find a ride opens details. Review driver, vehicle, seats, route, payment and fare before sending a request. |
| Discovery | One informational match | Eligible suggestions, rating counts, paid labels, completed-ride reviews and Wallet placement requests |
| Return trips | Favorite ride type and saved routes | Previous drivers, name or vehicle search, preference, status and direct preview |
| Distant pickup | Ordinary acceptance | Driver proposal, explicit approval of the total or cancellation, and a separate approved fee line |

## Start on Android

The two APKs are test signed with a new certificate. If a previous install has a different signing key, Android will reject an in-place update. A separate device or Android user profile avoids disturbing an existing installation. To update in place, rebuild with the original signing identity. Keep your sign-in details and finish active trips before switching versions. The signing key is excluded from the source.

1. Sign in on Passenger and Driver. Returning pilot-code users can use **Link existing profile**. Use a separate account per role. The original onboarding, vehicle application, private review and GPS steps are in BASELINE-v0.13.md. Its version and signing notes describe the previous release.
2. In Driver, go offline after approval. Choose **Add vehicle photo** or **Replace vehicle photo**. Review your image, confirm sharing and go online near the pickup. Keep the driver app visible for availability.
3. In Passenger, choose stops and party size. Select the matching vehicle type. Tap **View details**, an alternative driver or **Find a ride**. Sending a named request targets that driver. The explicit nearby option allows ordinary matching instead. An expired preview requires a refresh. No automatic substitution follows a failed named request.
4. Complete the ride and test payment. Passenger marks payment sent, then Driver confirms receipt. In Passenger, use **History → Rate ride** to rate a completed ride. A paid badge is independent of ratings.
5. Open **Previous & preferred drivers** on Home or under Saved. Search by name or vehicle. Save a driver or remove the preference. Only an online driver can be previewed for booking. The heart in ride details still saves a vehicle type.
6. For a return trip, have that driver go online at Dahican Beach and set passenger pickup at Mati Baywalk. Check the server's eligibility. For a direct pickup over 5 km, the driver can accept the base fare or propose ₱1–₱100 in whole test pesos when allowed. Passenger sees the base fare, additional charge and new total. Backing out leaves the charge pending. Declining cancels the request. Approval confirms the ride and the service supplies the new fare.
7. In **Driver → Wallet → Promote**, request 24 hours for ₱25 in test credit. Pending requests can be withdrawn. In the included local admin screen, approval deducts the test credit once. Rejecting a pending request does not debit the wallet. Revoking an active placement removes visibility without a refund. Sponsored results are labeled even if the driver has high ratings.

## Build both Android apps

Use Linux, Java 21, Bash, zip, Android platform 35, Build Tools 35.0.1 and Eclipse ECJ 3.39.0. The script accepts the layout below, as in v0.13. Without KEY the build uses a disposable key. To keep a test key, supply a private KEY path and set MW_SIGN_PASSWORD in your local environment. Use the original password if reusing an existing pilot key. Retain your key securely if you plan to install future updates.

```sh
export SDK=/absolute/path/to/sdk
# $SDK/android-35/android.jar
# $SDK/android-15/{aapt2,aapt,d8,zipalign,apksigner,core-lambda-stubs.jar}
# $SDK/ecj.jar
mkdir -p "$HOME/.matiwheels"
chmod 700 "$HOME/.matiwheels"
# For a reusable test identity, uncomment these three lines.
# export KEY="$HOME/.matiwheels/pilot-test.jks"
# read -rs -p "Test keystore password " MW_SIGN_PASSWORD
# export MW_SIGN_PASSWORD
bash build.sh
```

Files are written under out/. The passenger entry point is Main.java, the driver entry point is driver/Main.java. Both compile RideActions.java and LiveService.java. The foreground location service and notification permission remain driver-only. Network access and a current Android System WebView are needed. The original art, map files, application form and Leaflet license are included. Map data © OpenStreetMap contributors, https://www.openstreetmap.org/copyright. Map tile requests disclose the viewed area.

The hashes in checksums.txt identify this delivery. Rebuilding with different timestamps or another certificate will produce different hashes.

## iPhone and web

- [Existing Passenger](https://matiwheels-test-drive.ariel-sajeta-2363.chatgpt.site/passenger/)
- [Existing Driver](https://matiwheels-test-drive.ariel-sajeta-2363.chatgpt.site/driver/)
- The private Super Admin URL is available from the owner.

On iPhone, open the appropriate HTTPS link in Safari, use Share, then Add to Home Screen. Keep the Driver page visible for GPS. Each role retains its own manifest, home-screen icon, session and standalone launch path. These clients require connectivity. The URLs above point to the existing deployment. Changes under web/ are source only.

The ZIP did not contain the web service or admin implementation. The public role pages already used the preview, review, sponsorship and fee operations. The web/ directory contains those client assets with shared logic factored into pilot.js and passenger discovery in rides.js. The private dashboard requires a separate sign-in. Its code, live placement decisions and the hosted server's authorization and charging logic could not be verified. See INTEGRATION.md before deploying changes.

## Run the isolated pilot on a computer

Use Python 3.10 or newer. No external runtime packages are needed for the local server.

```sh
python3 pilot/service.py
```

This serves **loopback only**. It starts with fictional users and in-memory state, including sample reviews and ride history. Restart to reset. Keep this test service private. The Android delivery uses the existing HTTPS pilot, so it does not communicate with this local service.

| Browser page | Local user | Local mobile |
| --- | --- | --- |
| http://127.0.0.1:8765/passenger/ | Alex | 09000000000 |
| http://127.0.0.1:8765/driver/ | Mika, top rated | 09000000001 |
| http://127.0.0.1:8765/driver/ | Noel, nearby | 09000000002 |
| http://127.0.0.1:8765/driver/ | Rico, previous and distant | 09000000003 |
| http://127.0.0.1:8765/driver/ | Ana, offline | 09000000004 |
| http://127.0.0.1:8765/admin/ | Super Admin | Use the random key printed at start |

Sign in with the temporary passenger and driver password printed when the local service starts. It is separate from the admin key. Use separate tabs. For a photo and paid placement, use Noel. For the fee workflow choose Rico from Alex's previous drivers. Drivers lapse after 90 seconds without a heartbeat. Reopen the driver page and go online again if needed. Local samples use cars. Choose Cash for the full payment test. The local service focuses on matching and settlement. It does not implement registration, document review, real GPS uploads, QR generation, or the full production dispatch queue.

## Checks

```sh
python3 tests/rules.py
# Optional browser tests in a virtual environment
python3 -m pip install playwright
python3 -m playwright install chromium webkit
python3 tests/mobile.py
python3 tests/edge_mobile.py
# Optional JVM helper test with org.json 20240303 from Maven Central
JSON_JAR=/absolute/path/to/json-20240303.jar bash tests/native.sh
```

See VERIFICATION.md for results and limits.

## Optional Android testing with the local Super Admin

To exercise a local admin decision from native Android, use the separate test build below. These local packages have distinct IDs and labels. They allow HTTP only to 127.0.0.1 through an Android Debug Bridge (ADB) reverse tunnel. The two primary pilot APKs always use the hosted HTTPS service. Never type real pilot credentials into a local build.

With the local server running, an emulator or USB test device connected and ADB installed, run the following from another terminal. The downloadable source archive includes optional prebuilt local APKs under tests/local-apks. When working from GitHub, run `bash tests/build-local.sh` first and use the out/local paths described below.

```sh
adb reverse tcp:8765 tcp:8765
adb install tests/local-apks/MatiWheels-Local-Passenger-v0.14.apk
adb install tests/local-apks/MatiWheels-Local-Driver-v0.14.apk
```

Use the local accounts listed above. To rebuild the local packages, configure the SDK and run `bash tests/build-local.sh`. Install the results under out/local instead. The test script generates a temporary local signing key unless LOCAL_KEY points to a dedicated test key. Keep the simulated pilot separate from the hosted service. Remove the tunnel with `adb reverse --remove tcp:8765` after testing.
