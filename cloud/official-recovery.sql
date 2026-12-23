-- Apply to the isolated production D1 only, after its identity view.
CREATE TABLE IF NOT EXISTS account_recovery (
 owner TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 digest TEXT NOT NULL, expires INTEGER NOT NULL
);
