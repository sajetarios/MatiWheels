-- Add only on matiwheels-production. No user account or pilot foreign keys.
CREATE TABLE IF NOT EXISTS official_owner_key (
 slot INTEGER PRIMARY KEY CHECK(slot=1), owner TEXT NOT NULL,
 credential TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL,
 counter INTEGER NOT NULL, registered INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS official_owner_challenge (
 digest TEXT PRIMARY KEY, purpose TEXT NOT NULL CHECK(purpose IN ('pair','register','login')),
 owner TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS owner_expiry ON official_owner_challenge(expires);
