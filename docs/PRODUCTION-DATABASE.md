# MatiWheels official production database — provisioning boundary

The fictional pilot records at `matiwheels-pilot.pages.dev` are NOT production data.

## Scope of this change

This branch adds a non-destructive Cloudflare D1 **provisioning utility** only.
No production database, application bindings, migrations, or domain cutover are
claimed until Cloudflare reports actual success. The application source is on feature/central-pilot. Its cloud/worker.js uses
env.DB and its nine SQL migrations live in cloud/migrations. Local SQLite
replay produced 39 tables and 67 indexes including automatic indexes, with
only one settings row. Recheck the exact release revision before applying.
The existing deployment workflow preserves pilot dashboard bindings.
Keep its MW_PRODUCTION_D1_ID scoped to the pilot. Never reuse it for the
official site. Verify the actual live bindings independently and use a
separate Pages project. The blank-schema check is for pre-migration use only.
A successful check cannot establish ownership or rule out other bindings.

### Create the empty D1 database, when Cloudflare credentials are available

Using a Cloudflare API token scoped to D1 edit in the intended account:

```bash
export CLOUDFLARE_ACCOUNT_ID="your-account-id"
export CLOUDFLARE_API_TOKEN="set-outside-git"
node scripts/provision-production-d1.mjs
```

Alternatively, manually run the `Provision isolated MatiWheels production D1`
GitHub Actions workflow after setting these as protected production-infrastructure environment secrets.
The operation does not delete or import any records, and checks whether a D1
database named `matiwheels-production` already exists before creating one.
**Do not add database tokens or user data to the repository.**

### Mandatory gates before any official site or PWA/APK cutover

1. Inventory the real Cloudflare Pages/Workers/functions, active API,
   identity provider, DB technology, buckets, and old domain bindings. Confirm
   D1 is compatible with the actual backend; if not, use that backend's supported
   database engine instead.
2. Apply actual application schema/migrations to the new production database
   only. Do not seed production with demo users, vehicles, rides, documents or
   transactions.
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
