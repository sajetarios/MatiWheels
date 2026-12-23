-- Read-only reconciliation checks for MatiWheels v0.60 authentication and
-- account recovery tables (0010-auth-security.sql). No PII or secrets in output.
PRAGMA foreign_key_check;
SELECT COUNT(*) AS orphan_account_emails FROM account_emails e LEFT JOIN accounts a ON a.id=e.owner WHERE a.id IS NULL;
SELECT COUNT(*) AS orphan_email_otps FROM email_otps o LEFT JOIN accounts a ON a.id=o.owner WHERE a.id IS NULL;
SELECT COUNT(*) AS orphan_passkeys FROM passkeys p LEFT JOIN accounts a ON a.id=p.owner WHERE a.id IS NULL;
SELECT COUNT(*) AS orphan_session_meta FROM session_meta m LEFT JOIN accounts a ON a.id=m.owner WHERE a.id IS NULL;
SELECT COUNT(*) AS orphan_login_activity FROM login_activity l LEFT JOIN accounts a ON a.id=l.owner WHERE a.id IS NULL;
SELECT COUNT(*) AS orphan_admin_recoveries FROM admin_recovery_requests r LEFT JOIN accounts a ON a.id=r.owner WHERE a.id IS NULL;
SELECT COUNT(*) AS verified_emails FROM account_emails WHERE verified=1;
SELECT COUNT(*) AS pending_emails FROM account_emails WHERE verified=0;
SELECT COUNT(*) AS active_passkeys FROM passkeys WHERE revoked_at IS NULL;
SELECT status, COUNT(*) AS admin_recovery_requests FROM admin_recovery_requests GROUP BY status;
SELECT provider, kind, period, sent, failed, quota_blocked FROM email_usage ORDER BY kind, period DESC LIMIT 12;
