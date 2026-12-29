CREATE TABLE IF NOT EXISTS rental_cars (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id),
 model TEXT NOT NULL, area TEXT NOT NULL, seats INTEGER NOT NULL,
 gearbox TEXT NOT NULL, rate INTEGER NOT NULL,
 windows TEXT NOT NULL CHECK(json_valid(windows)),
 published INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS rental_owner ON rental_cars(owner);
CREATE TABLE IF NOT EXISTS rental_requests (
 id TEXT PRIMARY KEY, car TEXT NOT NULL REFERENCES rental_cars(id),
 renter TEXT NOT NULL REFERENCES accounts(id), start TEXT NOT NULL, end TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending', meeting TEXT, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rental_schedule ON rental_requests(car,state,end,start);
CREATE INDEX IF NOT EXISTS rental_renter ON rental_requests(renter,end);
