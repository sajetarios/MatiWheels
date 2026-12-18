# Verification · MatiWheels 0.14

The primary baseline was MatiWheels-Android-Source-v0.13.zip. Its separate native Passenger and Driver projects were edited in place. The source preserves the original map files, application form, drawable resources and LiveService.java byte for byte.

## Checks completed

- Both APKs compiled with Java 21, Eclipse ECJ 3.39.0, Android platform 35 and Build Tools 35.0.1. The manifest reports version 14, minimum API 26 and target 35. The original package IDs and HTTPS pilot endpoint are intact.
- Each APK passed independent archive integrity, 4-byte alignment and APK v2 and v3 signature checks. Both have the same new test certificate. Certificate SHA-256 is `fd1608cf1d96218c130d3e280f406976d6d2ee10698a1488902b683eb0fc6daa`.
- JVM tests passed for label precedence, review-count threshold, preference display, missing references and boolean flags. They exercise shared Java code with a JVM JSON library.
- Eight isolated service tests passed for driver eligibility, expiry, privacy, seat limits, near/far behavior, role checks, amount validation, cancellation, repeat requests, settlement, reviews and sponsorship decisions.
- Chromium and WebKit passed the mobile happy path at 390 × 844 using the included clients and isolated service. The driver shared a test image through the real upload UI. The preview displayed the uploaded image, with a separate missing-image case. The test covered paid approval, revocation, review-based placement, named booking, cancellation, online/offline history, preference, pickup proposal and approval, settlement and rating.
- A ₱100 base ride with a proposed ₱30 pickup stayed at ₱100 before approval, then settled at ₱130. Service tests checked a ₱13 test commission exactly once. The decline test left zero extra and no debit.
- Chromium and WebKit also passed a 320 × 640 run for unauthorized admin access denial, PWA manifests and icons, saved routes, insufficient seats, stale selection, backing out of approval and explicit decline. Street tiles were intercepted during browser tests. The image upload used a bundled test fixture. No real vehicle identity was verified.

## Limits

No real passenger or driver registration, paid promotion, booking, charge, live location sharing or deployment occurred. The ZIP did not supply hosted backend or private dashboard source. Public web code was inspected, but hosted account state, server validation, placement controls and billing were not verified against live accounts. Local admin actions affect only the isolated service. WebKit automation does not verify physical iPhone installation. Physical Android devices, background GPS, notifications, device-specific image pickers and upgrades from the old signing key still need confirmation.

## Rebuild and test package separation

A clean extraction of the candidate source rebuilt both roles with byte-identical classes.dex files. The standalone pilot APKs contain only the hosted HTTPS pilot endpoint for ride operations. The optional tests/local-apks files built separately with distinct ph.matiwheels.local package IDs, a different test certificate and loopback-only HTTP permissions. Their package metadata, endpoint, signing and network configuration were checked. The downloadable source ZIP includes their hashes in tests/local-apks/checksums.txt. Do not install local packages as upgrades to the hosted pilot.

## Emulator and public repository

Both pilot APKs installed on an Android 11 software emulator. The Passenger welcome and Driver sign-in screens rendered. An Android System UI timeout overlaid the screens on this unaccelerated emulator. An instrumented local variant logged successful retrieval of the uploaded test image on the native home and detail screens. Full native interaction, the native driver's fee proposal and real-device operation remain unverified. The end-to-end results above are browser and isolated service tests.

The reviewed repository baseline at 239f2d7 matched all 36 tracked files by Git blob ID. The private owner link stayed excluded. Local passwords are generated at runtime. The build script now generates disposable signing credentials or reads an externally supplied test key and password. Rebuilt DEX payloads were compared with the standalone pilot APKs. No cloud provisioning, database migration or plan change was made.
