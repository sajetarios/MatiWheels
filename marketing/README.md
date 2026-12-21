# MatiWheels website and Android publication

| Address | Cloudflare Pages project | Permitted content |
| --- | --- | --- |
| matiwheels.com and www | matiwheels-site | Public static site, verified production Android release |
| app.matiwheels.com | matiwheels-official-app after cutover | Unified PWA, production API with OFFICIAL_DB only |
| matiwheels-pilot.pages.dev | matiwheels-pilot | Restricted testing with fictional data |

Keep both application hosts behind Access until the isolation checks pass. Never connect the official hostname to the pilot for a release or rollback. Preserve the separate restricted pilot project. Never import its accounts, media, settings or activity. Keep payments and paid rides disabled and remain on Free.

## Package and deploy

Run `node marketing/tests/smoke.mjs` and the Chromium and WebKit layout checks in CI. Package only the reviewed main revision. The live site uses direct upload. Upload the resulting ZIP to matiwheels-site production after checks pass. Do not upload the repository, a raw directory, a test build or signing credentials.

* With no approved APK, omit marketing/android-release.json and run `python marketing/tests/package.py /tmp/site.zip`. Verify the availability notice and absence of Android binaries. The Cloudflare rule for /downloads/MatiWheels-v0.58.apk must keep redirecting to https://matiwheels.com/#install.
* For a release, build with the official Android release script using the existing protected identity. Verify real-device behavior, both origins, API isolation, update compatibility and rollback before approval. Review and commit marketing/android-release.json with code (integer), version (string), size (bytes) and sha256 (lowercase). Require the code to increase from the last published version. Use Android SDK apksigner and aapt on PATH. Run `python marketing/tests/package.py /secure/path/MatiWheels.apk /tmp/site.zip`. The packager validates the signed artifact and publishes /downloads/android.json and /downloads/MatiWheels.apk together.
* Verify both HTTPS downloads have no-store responses and that the downloaded APK matches all four metadata fields, the approved package and certificate. Inspect the page on mobile. Keep the previous known-good production deployment ID for rollback.

## Incident response

Disable download links by publishing a reviewed package with no pin. Purge the exact file and manifest URLs and verify them externally. If cached copies persist, use a path-specific redirect to installation guidance. Never roll back to a deployment containing a pilot build. If a bad APK is installed, release a verified correction with a higher version code. Android users must confirm installation. Users whose package or signing identity differs need a separate installation or removal of the incompatible app after saving any needed local data. Pilot credentials and records do not transfer.
