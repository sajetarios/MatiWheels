## Owner verification before cutover

Keep both the bare official Pages domain and all its previews behind the
dedicated single-owner Access application. Keep the preview environment free of
production bindings. Use the bare official Pages domain for the following checks.

1. Sign into Cloudflare Access and open /admin/readiness. Confirm ready is true.
   The initial ownerConfigured value is false. Stop on a missing release marker,
   mixed bindings, enabled revenue, a missing recovery table or an unexpected owner.
2. Open /admin/ and unlock using the independent production Super Admin key.
   The first successful unlock pins the signed Access subject in the audit table
   and creates a short-lived console session in one transaction. No passenger,
   driver or pilot account is required. Confirm ownerConfigured becomes true.
3. Lock, unlock again and verify a single ownerBootstrap audit row. Preserve
   this row in backups and restores. Never clear the audit history to change
   the owner. Rotate a compromised key and revoke sessions before recovery.
4. Keep the public application and pilot behind Access until all launch gates
   above are proven. Never attach the pilot deployment job to the official project.
   Before enabling public access, separate the public hostname from pilot Access
   and replace its pre-cutover challenge check with live origin and isolation
   tests. Keep the owner and preview challenges after launch.
