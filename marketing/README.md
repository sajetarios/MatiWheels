# MatiWheels official website

Release with `python marketing/tests/package.py /path/to/MatiWheels-v0.58.apk /tmp/site.zip` and upload that archive to the existing Cloudflare Pages project matiwheels-site. The signed binary is supplied separately and checked against its SHA-256. Never upload the raw marketing folder without the APK.

Original, Grab-inspired visual direction without Grab assets or claims of affiliation. A static marketing website with native mobile layout, accessible navigation, clear prelaunch wording, SEO metadata, no analytics/tracking scripts, and links into the existing PWA. No application code, session handling, D1 bindings or production Pages deployment is changed by this directory.

## Two free Cloudflare Pages projects; no change to the live PWA build

| Address | Cloudflare Pages project | Source |
| --- | --- | --- |
| https://matiwheels.com/ | New Pages project, e.g. "matiwheels-site" | This repository, main branch, output directory "marketing" (no build command) |
| https://www.matiwheels.com/ | Redirect to apex through Cloudflare Redirect Rule, or alias on marketing project | No second hosting plan |
| https://app.matiwheels.com/ | **Existing production project** "matiwheels-pilot" | Existing production branch "feature/central-pilot", output "out/pages", advanced Worker and D1 |

The production PWA serves its unified app at "/" and installs with start_url "/". **Do not replace the root on its Pages project.** This website is an entirely separate Pages project, with a separate public hostname. Never point marketing DNS to the app project or vice versa.

### Operator checklist (no secret keys needed in chat)

1. Confirm that matiwheels.com is Active in Cloudflare DNS and in the **same Cloudflare account** as the Pages projects. If registered elsewhere, add it as a Cloudflare zone and update nameservers at the registrar (review current MX/TXT email routing records first).
2. Create a new Cloudflare Pages project connected to GitHub "sajetarios/MatiWheels": production branch "main", build command blank / none, build output directory "marketing", root directory repository root. No Worker, D1, or billing upgrade. Select the new marketing project's Custom domains and add "matiwheels.com". Let Cloudflare provision DNS and SSL. Optionally add "www.matiwheels.com" and a **301 redirect** from www to apex.
3. In the *existing* Pages project "matiwheels-pilot", open Custom domains and add "app.matiwheels.com". Confirm Cloudflare's created CNAME targets that project and TLS is Active. Do NOT alter D1, API, worker, admin Access, app build output, origin API routes, or existing pages.dev hostname.
4. Verify **both** hosts independently with HTTPS. Open "app.matiwheels.com/" (unified sign-in) and "app.matiwheels.com/driver/" (driver), and test API/session, static tiles, registration, admin Access only at "/admin*", and physical phone behavior.
5. In Cloudflare Email Routing, enable the desired alias "partners@matiwheels.com" pointing to an inbox you control. Until routing is verified, the website keeps the partnership section informational. Do not create an unauthenticated form endpoint.
6. Keep the old "matiwheels-pilot.pages.dev" hostname working while existing users transition. Explain that moving to a different origin does not automatically transfer cookies, local storage, or PWA installations. Users need to sign in again at the new app hostname and re-add the PWA to Home Screen. Avoid forcing redirects while the APK's origin and Android update configuration remain pinned to the old hostname.
7. Inspect existing Android APK hardcoded origin, push/Firebase allowed origins, Cloudflare Access policies, Worker route includes, auth cookie host/path rules, GPS/notifications, app links and release manifests before considering a native domain migration. A website DNS change alone does not update the already-installed APK or PWA launch URL.
8. Keep **paid rides and payments disabled**. Launch materials must not promise regulatory authorization, guaranteed safety or availability.
9. Only after healthy smoke tests, update public QR links, social profiles, bookmarks and announcements.

### Tests
Run "node marketing/tests/smoke.mjs" at repository root; it checks required assets, links and prelaunch messaging. Cloudflare Pages Git builds are static; no npm install or Workers allocation is needed for the marketing site.

### Cloudflare references
- https://developers.cloudflare.com/pages/configuration/custom-domains/
- https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-subdomain/
