# MatiWheels cloud pilot

For the 0.32 routing integration and the existing production Pages/D1 release,
use [Routing operations](ROUTING.md). It supersedes the older noncommercial
OSRM-only guidance below. The original reconstruction notes are retained as
historical context; they are not instructions to create another production
database or replace the existing deployment.

This is a rebuild for a separate Cloudflare Free account. No legacy database, hosting credentials or previous private dashboard source is included. The original pilot remains independent. The existing build script still targets it. No public URL is reserved by this repository.

## How the clients connect

Pages hosts the original role pages, icons and manifests at `/passenger/` and `/driver/`, plus the operations console at `/admin/`. The output directory contains an advanced-mode Worker. Only `/api/*` and `/admin/placements` invoke it. All three interfaces use the same D1 binding, DB. Passenger and Driver use JSON POST at `/api/pilot` and `/api/pilot/photo`. Use one approved HTTPS origin with no cross-origin redirects. Install each iPhone role separately from its own Safari URL.

After checks, set MW_ORIGIN to that HTTPS origin and run `bash build-central.sh` with the SDK layout in README.md. The script builds in a scratch directory. For the private Pages origin, also set MW_ACCESS_TEAM as described in ANDROID-ACCESS.md. Both v0.16 APKs retain the v0.14 pilot application IDs and labels. Use the existing private signing certificate for an in-place update. Without it, test on a clean device profile. Do not uninstall an existing pilot or distribute disposable signed builds. Existing sessions and legacy profile linking cannot transfer to a different issuer.

## Security and scope

- Use fictional pilot data only. Sign-up does not prove phone ownership. No live identity checks, document uploads, SMS or payment provider integration. Driver review covers sample fields, vehicle, references and expiration dates. Approval lasts up to 90 days. Suspended drivers must submit for review again. Disabling an account ends sessions and blocks sign-in. Access changes require a reason and no active trip.
- A single Super Admin exchanges a random secret for a revocable ten-minute session kept in page memory. Use Lock on exit. Require an independent Cloudflare Access policy with MFA over the entire admin path, including the POST handler and every alias, before exposing it to real operators. Keep preview builds separate from the live DB and secrets. The audit records one owner role, not individual operators.
- Web Crypto derives password verifiers with PBKDF2-SHA256, 100,000 iterations and unique salts, followed by a secret HMAC. Phone indexes and session lookups use domain-separated HMACs. Sessions expire after one day. Authentication and admin unlock share a 12-attempt per IP minute window. Restrict pilot access and check CPU usage on the target plan before inviting users.
- Passenger discovery returns the selected driver's shared exterior only. The Worker checks baseline JPEG segments and dimensions, strips metadata, encrypts each photo with AES-GCM and stores the ciphertext in D1. No public media bucket or direct download path. Each driver can have one photo. Remove it while offline. Use exteriors with no faces, readable plates or documents. Marker checks do not verify the scene.
- The matching pin is separate from consented live GPS. Fresh positions are visible to the pair during stages 2–4, never in the admin report. The API hides fixes after 30 seconds. The latest fix can remain in an inactive open ride until replaced, stopped or closed. Closing strips coordinates. Historical backups can retain earlier state. Availability times out after 90 seconds without polling. Pending requests expire on interaction. Automatic matches can rotate after 45 seconds. Direct requests never reassign.
- On confirmed test payment, the ride JSON now retains the two display names and approved vehicle details for the passenger receipt. The driver history omits this snapshot. Previously closed rides have limited details. Custom pickup pins remain labelled without storing coordinates. The receipt uses the settlement timestamp in Manila time. The base fare is the settled fare less the approved pickup charge. No database migration is required.
- Driver guidance starts after acceptance with pickup navigation, previews the destination at pickup, and follows the drop-off leg during the trip. The shared map uses a large road view with compact next-turn and ETA overlays, voice on/off, repeat, overview and recenter controls. Start navigation requests live GPS sharing; confirming Load route consents to sending the current leg endpoints to the public OSRM test router and, after sustained accurate off-route fixes, the current position for a throttled reroute. Use synthetic data for noncommercial test rides only. Spoken turns require a fresh GPS fix accurate to 35 metres or better, the current loaded route, connectivity and a visible app. Weak or expired GPS, hidden/offline state, rerouting and ride/leg changes silence directions. The driver map uses consented local fixes immediately while central sharing remains throttled. Loaded route previews remain visible during connection loss; rerouting and unavailable road tiles require connectivity. The external Waze action has been replaced by in-app guidance. There is no live traffic feed, downloadable offline map region, guaranteed routing availability or claimed live-road validation. Guidance never advances ride stages or changes charges. See RELEASE-0.22.md for the current UI, voice and release scope.
- Test wallets open with ₱500. One approved placement costs ₱25 for 24 hours, with a Sponsored label. The current commission applies to new bookings. A returning passenger can explicitly approve an extra ₱1–₱100 on a direct pickup over 5 km. Admin cannot force that surcharge, mark payments as received or change an existing fare. The passenger offers payment and the driver confirms it. QR data is a test string only. Wallet amounts are integer centavos. Ride fares are whole pesos.
- Unique active indexes and revision checks inside D1 transactional batches protect assignments, fee approvals and financial writes. Refresh after a network failure or conflict before retrying. Admin can cancel through arrival at pickup, with a reason. Rides already underway must finish through the paired clients. The portal displays the latest 30 closed rides and 60 audit and wallet entries. D1 retains older records. Overview, rides, activity and wallet refresh every 15 seconds while visible. Use Refresh during reviews.

## Reproduce without a cloud account

Use Node 24, npm, Python with Playwright Chromium and WebKit, and the Android toolchain in README.md. In a clean checkout run the following commands. The Wrangler configuration in Git uses a deliberately non-production database identifier. The generated local secrets must never be reused live.

```bash
npm ci
npm test
umask 077
python3 - <<'PY'
import secrets
with open('.dev.vars','x') as f:
    for name in ['MW_ADMIN_KEY','MW_MEDIA','MW_PEPPER']:
        print(name+'='+secrets.token_hex(32),file=f)
PY
npx wrangler d1 migrations apply DB --local
npx wrangler pages dev out/pages --port 8765 --ip 127.0.0.1
```

In a second terminal in the same clean checkout, export the locally generated environment and run the browser suite once against empty synthetic storage.

```bash
set -a
source .dev.vars
set +a
python3 tests/central.py
# Optional paired test with a booted, disposable Android emulator as the only adb device.
# Set SDK and put adb on PATH first. Leave both role apps on the lab network.
python3 tests/cross.py
```

The paired test injects actions into temporary Android builds, uses loopback via adb reverse and drives mobile WebKit. It never launches a production package. Stop Pages before running `bash tests/recovery.sh` for a synthetic export, isolated restore and comparison. Never run these tests against real records. Use a fresh checkout or separate scratch directory for another run.

## Free-plan release gates

1. Confirm a dedicated MatiWheels Cloudflare account with Workers Free, D1 Free and Pages Free. Use no existing shared project, custom domain, credentials or database. Stop on a paid prompt. Avoid R2, paid upgrades, temporary public accounts and automatic deploy-on-push. Use a separate empty D1 and a new Pages project for evaluation.
2. Verify the GitHub tree and run local suites, dependency audit, credential scan, restore drill and paired bookings. Require physical Android and iPhone sign-off, including permission prompts, app resume, offline interruption, notification stop, WebKit home screen installs and test receipts. Hold promotion while any required checks or the original backup remain outstanding.
3. For an authorized isolated deployment, generate a private configuration outside Git by copying the Wrangler configuration. Resolve its output and migration paths to the checkout, set the new Pages project name, and replace the D1 name and ID with that project's verified empty database. Check the account and binding with Wrangler. Apply only the reviewed migrations to that empty target. Create three distinct high-entropy secrets using the Pages dashboard, each 32 random bytes encoded as hex. Keep MW_PEPPER and MW_MEDIA in separate secure escrow. Losing either prevents login or media recovery. Store MW_ADMIN_KEY in the operator's password manager. Check admin access policy, project origin, preview restrictions and HTTPS.
4. Build with `npm ci && npm run build`. Use Pages Direct Upload for only out/pages, including the bundled Worker and routing file. Never upload the repository, .dev.vars, the test service, APKs or local database. Check that no public route can serve the Worker source or private files. Verify secrets and DB binding without printing values. Test fresh accounts, role denials, GPS, vehicle photo, settlement, recovery and CPU headroom on the isolated origin before distributing the signed apps. Record the real HTTPS origin and deployment ID. Do not redirect existing users automatically.

Free accounts share [100,000 Worker requests per day and a 10 ms CPU budget per invocation](https://developers.cloudflare.com/workers/platform/limits/). [Pages static requests](https://developers.cloudflare.com/pages/functions/pricing/) bypass this budget only when they do not invoke a Function. [Pages Free](https://developers.cloudflare.com/pages/platform/limits/) includes 500 builds per month. [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) includes 5 million rows read and 100,000 rows written each day. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) include 500 MB per database, 5 GB per account, 10 databases, 50 queries per Worker invocation and seven days of Time Travel.

One foreground client polling every five seconds generates 720 requests per hour before previews and actions. A sharing driver can add 450 GPS calls per hour. A pair at that cadence for eight hours consumes about 15,120 requests before extras. This is a small pilot. Indexed writes also count, and discovery and admin list costs grow with fleet size. Watch CPU, requests, D1 rows and storage daily. Pause new sessions before limits. Do not upgrade automatically.

## Recovery and migration

1. Keep the original hosted pilot unchanged. Obtain authorized server source or provider exports including schema, data, media, configuration inventory and version history. Do not scrape user pages for private data. Timestamp, encrypt and checksum the artifacts outside Git. Restore into quarantine, verify checksums independently and compare per-role counts, active rides, totals, credits, sponsorship periods, review ownership and photo associations.
2. Document a field map and stable ID map. Resolve duplicate phones by role and reconcile monetary units and time zones. Migrate password verifiers only with a verified compatible scheme. Otherwise require a verified account reset process. Never import active sessions, old admin keys or GPS fixes. Do not issue new opening credit to imported drivers. No legacy importer can safely run until the old schema is available.
3. Rehearse in an isolated copy. Compare counts, ride and wallet totals, and audit samples before and after. Validate decryption and authentication with consented test accounts. Agree on a write freeze, final delta and rollback point before any cutover. Keep both systems separate until the original restore and migration have been approved.
4. For the rebuilt D1, record the code revision and database ID. Use [Wrangler export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) with the verified target, `d1 export DB --remote --output` and a protected path outside Git. Encrypt the dump and checksum it. Restore into an empty isolated D1 with `d1 execute DB --remote --file` using the recovery binding only. Run cloud/reconcile.sql against both. Foreign-key results must be empty and all discrepancy counts zero. Compare totals, sequences and photo counts. Verify selected photos decrypt with the escrowed key and invalidate restored sessions before reopening access.
5. If a deployment fails, stop writes, preserve new records, restore the previous Pages revision and compatible database binding, then reconcile the intervening changes. [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) is a limited recovery option. Preserve a fresh export before any in-place recovery and confirm the restore point and target with the owner. Never run a restore against the legacy pilot.

## Production hardening & Option 1 deployment notes (v0.48)

### Cloudflare Zero Trust Access scope (critical)
Protect **only** `/admin*` (e.g., `/admin/`, `/admin/*`, `/admin/placements`).
**Never** put Cloudflare Access in front of `/*`, `/`, `/driver/`, `/passenger/`, or `/static/*`. Redirecting public JS/CSS bundles to `*.cloudflareaccess.com` triggers the strict CSP (`script-src 'self'`, `style-src 'self'`) and leaves users stuck on `Loading MatiWheels…`.
`cloud/verify-production.js` now explicitly verifies that `/` , `/driver/`, and every referenced `/static/*` asset return HTTP 200 without redirecting to `cloudflareaccess.com`.

### Mati basemap
MapLibre renders the checked-in OpenFreeMap extract for booking and navigation. The Pages build expands it to same-origin vector tiles and a local SVG street layer for Leaflet. Android packages those assets. MapLibre uses device fonts. A failed archive switches to OpenFreeMap Liberty. A failed renderer leaves the local street layer available. No public OSM tile requests are needed.

For optional R2 delivery, upload the exact checked archive from `maps/mati.pmtiles` as `mati.pmtiles` in a dedicated private bucket and bind it to Pages production as `MATI_MAPS`. Check request allowances before enabling this path. The Worker serves bounded vector tiles at `/api/mati/{z}/{x}/{y}.pbf` without exposing the bucket. Compare a tile such as 14/13936/7874 with the static build before enabling traffic. Removing the binding and republishing returns to static delivery. No R2 subscription or routing account is created by a build.
- Legacy TomTom proxy mode stays available only when `MW_MAP_PROVIDER=tomtom`, `MW_NAVIGATION_MAP_READY=true`, and `TOMTOM_API_KEY` are all explicitly set.

### Additive migration `0003-production-hardening.sql`
Apply after `0001.sql` and `0002-routing.sql` (all statements use `CREATE TABLE/INDEX IF NOT EXISTS` and never modify prior tables):
- `idempotency_keys` (24-hour replay protection for `request`, `approvePickup`, `offerPayment`, `confirmPayment`, `promote`, and admin `credit`/`approve`)
- `payment_intents` & `payment_webhook_events` (`Cash`, `GCash`, `Maya`, `QRPh`, HMAC receipt codes, webhook deduplication)
- `routing_v2_usage`, `routing_v2_state`, and `fare_distance_cache` (free commercial providers + 5-minute fare distance cache)

Run `cloud/reconcile.sql` after migration and confirm every mismatch/orphan count is `0`.

### Production fare collection & payment webhooks
- Set `MW_PRODUCTION_MODE=true` only after completing official tariff approval, driver verification, and payment settlement review. When unset, pilot wording and sample QR payloads remain active.
- Optional **PayMongo** webhook: configure `PAYMONGO_WEBHOOK_SECRET` and point webhooks to `POST /api/v2/webhooks/payment` (`Paymongo-Signature` HMAC-SHA256 verified with ±300 s timestamp tolerance).
- Optional **Xendit** webhook: configure `XENDIT_CALLBACK_TOKEN` and point webhooks to `POST /api/v2/webhooks/payment` (`x-callback-token` constant-time verified).
- Super Admin **Wallet → Export fare ledger (CSV)** exports up to 500 `payment_intents` with commission reconciliation (`op: "ledgerExport"`).
