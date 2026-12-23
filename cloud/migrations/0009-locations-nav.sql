-- Additive migration for Super Admin location overrides, user suggestions,
-- configuration revision history, navigation provider policy and anonymous telemetry.
CREATE TABLE IF NOT EXISTS location_overrides(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  category TEXT NOT NULL,
  barangay_id INTEGER NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'admin',
  verified INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS location_overrides_barangay ON location_overrides(barangay_id,active);

CREATE TABLE IF NOT EXISTS location_suggestions(
  id TEXT PRIMARY KEY,
  submitted_by TEXT NOT NULL,
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  category TEXT NOT NULL,
  barangay_id INTEGER NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_at INTEGER NOT NULL DEFAULT 0,
  review_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS location_suggestions_status ON location_suggestions(status,created_at);

CREATE TABLE IF NOT EXISTS location_revisions(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS location_revisions_created ON location_revisions(created_at);

CREATE TABLE IF NOT EXISTS nav_config(
  id INTEGER PRIMARY KEY CHECK(id=1),
  provider_order_json TEXT NOT NULL,
  fallback_enabled INTEGER NOT NULL DEFAULT 1,
  traffic_refresh_moving_s INTEGER NOT NULL DEFAULT 90,
  traffic_refresh_idle_s INTEGER NOT NULL DEFAULT 240,
  gps_max_accuracy_m INTEGER NOT NULL DEFAULT 35,
  nav_max_accuracy_m INTEGER NOT NULL DEFAULT 35,
  dataset_version TEXT NOT NULL DEFAULT 'v0.53-osm-2026-12-20',
  rev INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS nav_telemetry(
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  bucket TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day,metric,bucket)
);
