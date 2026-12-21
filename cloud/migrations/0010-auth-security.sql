-- Additive authentication, verified email, OTP, passkey, session activity,
-- email quota monitoring, and Super Admin-assisted recovery tables (v0.60).
-- Fully backward-compatible: existing accounts, sessions, rides, wallet,
-- media, alerts, and audit tables are untouched.
-- Note: avoids ON DELETE CASCADE to remain compatible with strict additive
-- schema validation in cloud/prepare-production.js; cleanup is atomic in code.
-- Note: account_recovery already exists on matiwheels-production (official-recovery.sql).

CREATE TABLE IF NOT EXISTS account_emails (
 owner TEXT PRIMARY KEY REFERENCES accounts(id),
 email_hash TEXT NOT NULL,
 email_encrypted TEXT NOT NULL,
 masked_email TEXT NOT NULL,
 verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
 verified_at INTEGER,
 pending_email_hash TEXT,
 pending_email_encrypted TEXT,
 pending_masked_email TEXT,
 security_notify INTEGER NOT NULL DEFAULT 1 CHECK(security_notify IN (0,1)),
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_emails_hash ON account_emails(email_hash);

CREATE TABLE IF NOT EXISTS email_otps (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL REFERENCES accounts(id),
 role TEXT NOT NULL CHECK(role IN ('passenger','driver')),
 action TEXT NOT NULL CHECK(action IN ('verify_email','change_email','password_reset','admin_recovery_email')),
 target_hash TEXT NOT NULL,
 otp_hash TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 max_attempts INTEGER NOT NULL DEFAULT 5 CHECK(max_attempts BETWEEN 1 AND 10),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 consumed_at INTEGER,
 invalidated_at INTEGER
);
CREATE INDEX IF NOT EXISTS email_otps_active ON email_otps(owner, action, created_at DESC);
CREATE INDEX IF NOT EXISTS email_otps_expiry ON email_otps(expires_at);

CREATE TABLE IF NOT EXISTS email_usage (
 provider TEXT NOT NULL CHECK(provider IN ('resend','local')),
 kind TEXT NOT NULL CHECK(kind IN ('day','month')),
 period TEXT NOT NULL,
 sent INTEGER NOT NULL DEFAULT 0 CHECK(sent >= 0),
 failed INTEGER NOT NULL DEFAULT 0 CHECK(failed >= 0),
 quota_blocked INTEGER NOT NULL DEFAULT 0 CHECK(quota_blocked >= 0),
 PRIMARY KEY(provider, kind, period)
);

CREATE TABLE IF NOT EXISTS email_delivery_log (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL,
 kind TEXT NOT NULL,
 owner TEXT,
 status TEXT NOT NULL CHECK(status IN ('sent','failed','quota_blocked','unconfigured')),
 provider_id TEXT,
 error_code TEXT,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS email_delivery_time ON email_delivery_log(created_at DESC);

CREATE TABLE IF NOT EXISTS passkeys (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL REFERENCES accounts(id),
 role TEXT NOT NULL CHECK(role IN ('passenger','driver')),
 public_key_jwk TEXT NOT NULL CHECK(json_valid(public_key_jwk)),
 alg INTEGER NOT NULL CHECK(alg IN (-7, -257)),
 sign_count INTEGER NOT NULL DEFAULT 0 CHECK(sign_count >= 0),
 transports TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(transports)),
 backup_eligible INTEGER NOT NULL DEFAULT 0 CHECK(backup_eligible IN (0,1)),
 backup_state INTEGER NOT NULL DEFAULT 0 CHECK(backup_state IN (0,1)),
 label TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 last_used_at INTEGER,
 revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_owner ON passkeys(owner, revoked_at);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
 id TEXT PRIMARY KEY,
 challenge TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('register','authenticate')),
 owner TEXT,
 role TEXT,
 rp_id TEXT NOT NULL,
 origin TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS webauthn_challenges_expiry ON webauthn_challenges(expires_at);

CREATE TABLE IF NOT EXISTS session_meta (
 digest TEXT PRIMARY KEY,
 owner TEXT NOT NULL REFERENCES accounts(id),
 method TEXT NOT NULL,
 device_label TEXT NOT NULL,
 trusted INTEGER NOT NULL DEFAULT 0 CHECK(trusted IN (0,1)),
 created_at INTEGER NOT NULL,
 last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_meta_owner ON session_meta(owner, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS login_activity (
 id TEXT PRIMARY KEY,
 owner TEXT NOT NULL REFERENCES accounts(id),
 event TEXT NOT NULL,
 method TEXT NOT NULL DEFAULT '',
 device_label TEXT NOT NULL DEFAULT '',
 ip_hash TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed')),
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_activity_owner ON login_activity(owner, created_at DESC);

CREATE TABLE IF NOT EXISTS admin_recovery_requests (
 id TEXT PRIMARY KEY,
 reference_no TEXT NOT NULL UNIQUE,
 owner TEXT NOT NULL REFERENCES accounts(id),
 role TEXT NOT NULL CHECK(role IN ('passenger','driver')),
 masked_phone TEXT NOT NULL,
 phone_encrypted TEXT NOT NULL,
 account_verification_status TEXT NOT NULL,
 identity_status TEXT NOT NULL DEFAULT 'unverified' CHECK(identity_status IN ('unverified','in_review','verified','failed')),
 identity_method TEXT NOT NULL DEFAULT '',
 identity_evidence_note TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','completed','expired')),
 user_reason TEXT NOT NULL DEFAULT '',
 admin_remarks TEXT NOT NULL DEFAULT '',
 token_hash TEXT,
 token_expires_at INTEGER,
 token_consumed_at INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 reviewed_at INTEGER,
 completed_at INTEGER,
 reviewed_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS admin_recovery_status ON admin_recovery_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_recovery_owner ON admin_recovery_requests(owner, created_at DESC);
