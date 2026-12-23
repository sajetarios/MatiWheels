CREATE TABLE IF NOT EXISTS revenue_config (
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 pass INTEGER NOT NULL CHECK(pass>=0)
);
CREATE TABLE IF NOT EXISTS revenue_entries (
 event TEXT PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL,
 credit INTEGER NOT NULL, income INTEGER NOT NULL, cost INTEGER NOT NULL, cash INTEGER NOT NULL,
 reference TEXT UNIQUE, matched TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS revenue_time ON revenue_entries(at);
CREATE INDEX IF NOT EXISTS revenue_subject ON revenue_entries(subject,kind);
CREATE TABLE IF NOT EXISTS revenue_offers (
 code TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, owner TEXT,
 amount INTEGER NOT NULL, ends INTEGER NOT NULL, quota INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
 active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS revenue_orders (
 session TEXT PRIMARY KEY, driver TEXT NOT NULL, cents INTEGER NOT NULL, method TEXT NOT NULL,
 created INTEGER NOT NULL, payment TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS revenue_pending ON revenue_orders(payment,created);
