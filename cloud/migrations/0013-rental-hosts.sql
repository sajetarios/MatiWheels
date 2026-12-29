CREATE TABLE IF NOT EXISTS rental_hosts (
 owner TEXT PRIMARY KEY REFERENCES accounts(id),
 kind TEXT NOT NULL CHECK(kind IN ('company','individual')),
 name TEXT NOT NULL, area TEXT NOT NULL, description TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected','suspended')),
 revision INTEGER NOT NULL DEFAULT 1, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rental_review ON rental_hosts(state,updated);
