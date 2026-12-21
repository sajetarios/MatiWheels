# Official D1 pre-launch record

Cloudflare D1 matiwheels-production was created on 2026-12-21 in the
MatiWheels account with an Asia Pacific placement hint. Its UUID is
90795bf4-afd4-4bfb-b9a1-730f14c92f23. The initial application object count
was zero. The SQL in cloud/migrations on feature/central-pilot was applied
through the D1 console in order, without Wrangler migration history.
Do not replay these files. Reconcile migration history before using Wrangler.

- 0001.sql at Git blob 4ab7ab5f017c14e3440bf8ef690b966327359073
- 0002-routing.sql at Git blob 310adb2b9d1681a8ce19247c166d4e58a323e3d8
- 0003-production-hardening.sql at Git blob c6416e0492e9cfa4fc3c374f0ac9c186d44a4b8c
- 0004-revenue.sql at Git blob e74b25c8ee81825d39316b2f40eb11f566944a20
- 0005-safety.sql at Git blob 33c398a396574685ae47850dc7d68a88a0fe001e
- 0006-driver-reviews.sql at Git blob 3a0f9dd276e6c9bff3c5a5a0948539e743a3b61f
- 0007-service-area.sql at Git blob 83e72f57e8881f7781aa6db372ce1dcea7b3cfab
- 0008-alerts.sql at Git blob 8d5ad37e5b3c7f81306233d93a4feb6cd7c022c9
- 0009-locations-nav.sql at Git blob 5b099cf8f2f77e976541c9cd04c0b2516ce71aef

The live result was 39 tables, 67 indexes including automatic indexes,
one settings row and zero rows across all other tables. Foreign key check
returned no violations and quick_check returned ok. Time Travel showed
seven days. A remote restore drill remains outstanding.

On 2026-12-21 the identity view returned matiwheels-production. The
production-only scripts/official-recovery.sql from app revision ffb02d8
was applied after verifying the original baseline. The live result was
40 tables and 68 indexes, zero recovery records, zero foreign key errors
and a successful quick check. Do not apply this change to the pilot.
The current check counts recovery rows along with all other operational
rows and verifies the recovery columns and owner constraint.

The manual Verify isolated MatiWheels production D1 workflow checks this
initial state only. It will fail once legitimate data exists. Never delete
data to make this check pass. Use the protected production-infrastructure
environment for Cloudflare credentials. Never reuse the pilot deployment
workflow or change its DB binding to the official database.

### Mandatory gates before any official site or PWA/APK cutover

1. Inventory the real Cloudflare Pages/Workers/functions, active API,
   identity provider, DB technology, buckets, and old domain bindings. Confirm
   D1 is compatible with the actual backend; if not, use that backend's supported
   database engine instead.
2. Verify the migration baseline above against the release revision.
3. Provision separate production auth/project secrets and uploads storage. Pilot
   and production must have no shared writable database or storage credentials.
4. Create the official Super Admin with an audited one-time bootstrap;
   never promote a fictional pilot account.
5. Bind the official API/PWA and APK endpoints exclusively to the production
   environment. Keep the old pilot site isolated, explicitly TEST-labelled and
   protected from production. Do not blindly redirect its active pilot users.
6. Verify data isolation in both directions, zero pilot records on production,
   login/session and API origin isolation, correct role access, backups/restore,
   and app/device smoke tests.
7. Keep monetization, paid rides and payment collection disabled. Preserve the
   Cloudflare Free plan; no subscription changes are authorized.

**Never release the official app if any of the above checks are unverified.**
