-- Additive production hardening migration (v0.48).
-- Existing accounts, rides, wallet entries, audit history and routing tables are unchanged.
-- Safe to apply on a fresh database or upgrade an existing 0001+0002 database.
CREATE TABLE IF NOT EXISTS idempotency_keys (
 owner TEXT NOT NULL,
 op TEXT NOT NULL,
 idem_key TEXT NOT NULL,
 status INTEGER NOT NULL,
 response TEXT NOT NULL CHECK(json_valid(response)),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(owner, op, idem_key)
);
CREATE INDEX IF NOT EXISTS idempotency_expiry ON idempotency_keys(expires_at);

CREATE TABLE IF NOT EXISTS payment_intents (
 id TEXT PRIMARY KEY,
 ride TEXT NOT NULL REFERENCES rides(id),
 method TEXT NOT NULL CHECK(method IN ('Cash','GCash','Maya','QRPh')),
 provider TEXT NOT NULL DEFAULT 'manual',
 provider_ref TEXT,
 amount_cents INTEGER NOT NULL CHECK(amount_cents>=0),
 receipt_code TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','offered','paid','settled','disputed','refunded','cancelled')),
 metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata)),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_ride ON payment_intents(ride);
CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_provider_ref ON payment_intents(provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_intents_status ON payment_intents(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
 provider TEXT NOT NULL,
 event_id TEXT NOT NULL,
 ride TEXT,
 received_at INTEGER NOT NULL,
 payload_hash TEXT NOT NULL,
 PRIMARY KEY(provider, event_id)
);

CREATE TABLE IF NOT EXISTS routing_v2_usage (
 provider TEXT NOT NULL CHECK(provider IN ('ors','geoapify','valhalla','osrm','tomtom')),
 kind TEXT NOT NULL CHECK(kind IN ('day','month')),
 period TEXT NOT NULL,
 used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0),
 success INTEGER NOT NULL DEFAULT 0 CHECK(success>=0),
 failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
 PRIMARY KEY(provider, kind, period)
);

CREATE TABLE IF NOT EXISTS routing_v2_state (
 provider TEXT PRIMARY KEY CHECK(provider IN ('ors','geoapify','valhalla','osrm','tomtom')),
 last_started INTEGER NOT NULL DEFAULT 0,
 cooldown_until INTEGER NOT NULL DEFAULT 0,
 reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS fare_distance_cache (
 cache_key TEXT PRIMARY KEY,
 provider TEXT NOT NULL,
 meters INTEGER NOT NULL CHECK(meters>0),
 minutes INTEGER NOT NULL CHECK(minutes>0),
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fare_cache_expiry ON fare_distance_cache(expires_at);
