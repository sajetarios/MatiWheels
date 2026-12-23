CREATE TABLE IF NOT EXISTS alert_devices (
 device TEXT PRIMARY KEY, owner TEXT NOT NULL, role TEXT NOT NULL, session TEXT NOT NULL,
 channel TEXT NOT NULL, sealed TEXT NOT NULL, proof TEXT NOT NULL, until_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS alert_owner ON alert_devices(owner,until_ms);
CREATE TABLE IF NOT EXISTS alerts (
 event TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL,
 title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
 seen INTEGER DEFAULT 0, cleared INTEGER DEFAULT 0, stage INTEGER
);
CREATE INDEX IF NOT EXISTS alert_history ON alerts(owner,created);
CREATE TABLE IF NOT EXISTS alert_preferences (owner TEXT PRIMARY KEY, muted INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS alert_jobs (
 ticket TEXT PRIMARY KEY, event TEXT NOT NULL, device TEXT NOT NULL, proof TEXT NOT NULL,
 due INTEGER NOT NULL, attempts INTEGER DEFAULT 0, state TEXT DEFAULT 'queued',
 status INTEGER, sent INTEGER, fetched INTEGER, UNIQUE(event,device)
);
CREATE INDEX IF NOT EXISTS alert_due ON alert_jobs(state,due);
-- No members by default. Configure the two existing role IDs privately in D1.
CREATE TABLE IF NOT EXISTS alert_pilot (
 role TEXT PRIMARY KEY CHECK(role IN ('driver','passenger')),
 owner TEXT UNIQUE NOT NULL REFERENCES accounts(id)
);
