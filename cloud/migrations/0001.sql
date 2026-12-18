-- New, empty MatiWheels D1 only. No destructive initialization.
CREATE TABLE accounts (
 id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('passenger','driver')),
 phone TEXT NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL,
 profile TEXT NOT NULL CHECK(json_valid(profile)), rev INTEGER NOT NULL DEFAULT 0,
 UNIQUE(role,phone)
);
CREATE TABLE sessions (digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL);
CREATE INDEX session_expiry ON sessions(expires);
CREATE TABLE attempts (bucket TEXT PRIMARY KEY, until_ms INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE INDEX throttle_expiry ON attempts(until_ms);
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK(id=1), rate INTEGER NOT NULL CHECK(rate BETWEEN 0 AND 100), rev INTEGER NOT NULL);
INSERT INTO settings VALUES(1,10,0);
CREATE TABLE rides (
 id TEXT PRIMARY KEY, p TEXT NOT NULL REFERENCES accounts(id), d TEXT NOT NULL REFERENCES accounts(id),
 stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 7), stamp INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)), rev INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX passenger_active ON rides(p) WHERE stage<6;
CREATE UNIQUE INDEX driver_active ON rides(d) WHERE stage<6;
CREATE INDEX passenger_history ON rides(p,stamp DESC);
CREATE INDEX driver_history ON rides(d,stamp DESC);
CREATE INDEX closed_history ON rides(stamp DESC) WHERE stage>=6;
CREATE TABLE links (p TEXT REFERENCES accounts(id),d TEXT REFERENCES accounts(id),link TEXT UNIQUE,preferred INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(p,d));
CREATE TABLE wallet (event TEXT PRIMARY KEY, driver TEXT NOT NULL REFERENCES accounts(id), at INTEGER NOT NULL, reason TEXT NOT NULL, delta INTEGER NOT NULL, balance INTEGER NOT NULL CHECK(balance>=0));
CREATE INDEX wallet_time ON wallet(at DESC);
CREATE TABLE media (driver TEXT PRIMARY KEY REFERENCES accounts(id), tag TEXT NOT NULL, ciphertext TEXT NOT NULL);
CREATE TABLE audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL);
-- INSERT only on failed precondition. CHECK aborts the entire D1 batch.
CREATE TABLE stale (failure INTEGER NOT NULL CONSTRAINT stale_revision CHECK(failure=0));
CREATE TABLE owners (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
