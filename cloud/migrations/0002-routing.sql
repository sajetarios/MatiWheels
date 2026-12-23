-- Additive routing state. Existing accounts, rides and payments are unchanged.
-- Safe to reapply after a partially interrupted deployment.
CREATE TABLE IF NOT EXISTS routing_usage (
 provider TEXT NOT NULL CHECK(provider IN ('tomtom','osrm')),
 kind TEXT NOT NULL CHECK(kind IN ('day','month')),
 period TEXT NOT NULL,
 used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0),
 success INTEGER NOT NULL DEFAULT 0 CHECK(success>=0),
 failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
 PRIMARY KEY(provider,kind,period)
);
CREATE TABLE IF NOT EXISTS routing_provider_state (
 provider TEXT PRIMARY KEY CHECK(provider IN ('tomtom','osrm')),
 last_started INTEGER NOT NULL DEFAULT 0,
 cooldown_until INTEGER NOT NULL DEFAULT 0,
 reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS routing_jobs (
 ride TEXT PRIMARY KEY REFERENCES rides(id),
 stage INTEGER NOT NULL,
 sharing TEXT NOT NULL,
 lease TEXT NOT NULL,
 until_ms INTEGER NOT NULL,
 next_at INTEGER NOT NULL,
 reason TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS routing_routes (
 ride TEXT PRIMARY KEY REFERENCES rides(id),
 stage INTEGER NOT NULL,
 sharing TEXT NOT NULL,
 generated_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data))
);
CREATE INDEX IF NOT EXISTS routing_route_expiry ON routing_routes(expires_at);
CREATE INDEX IF NOT EXISTS routing_job_expiry ON routing_jobs(next_at);
-- A failed precondition aborts its whole D1 batch, including usage increments.
CREATE TABLE IF NOT EXISTS routing_abort (
 failure INTEGER NOT NULL CONSTRAINT routing_precondition CHECK(failure=0)
);
