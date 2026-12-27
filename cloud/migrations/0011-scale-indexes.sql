-- Additive D1 scaling indexes for high-concurrency driver discovery,
-- sponsorship lookups, active ride dispatch, and tariff/audit reads.
-- 100% additive and idempotent; preserves all existing tables and data.

CREATE INDEX IF NOT EXISTS accounts_online_drivers
  ON accounts(role, json_extract(profile, '$.vehicle'))
  WHERE role = 'driver' AND json_extract(profile, '$.online') = 1;

CREATE INDEX IF NOT EXISTS accounts_driver_ads
  ON accounts(json_extract(profile, '$.vehicle'), json_extract(profile, '$.ad.state'))
  WHERE role = 'driver' AND json_extract(profile, '$.ad.state') IN ('active', 'pending');

CREATE INDEX IF NOT EXISTS accounts_driver_review_state
  ON accounts(json_extract(profile, '$.check.state'))
  WHERE role = 'driver';

CREATE INDEX IF NOT EXISTS rides_active_stage
  ON rides(stage, stamp DESC)
  WHERE stage < 6;

CREATE INDEX IF NOT EXISTS audit_action_seq
  ON audit(action, seq DESC);
