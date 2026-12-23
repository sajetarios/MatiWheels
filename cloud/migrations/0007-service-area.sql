-- An empty table enables every barangay.
CREATE TABLE IF NOT EXISTS service_area (
 id INTEGER PRIMARY KEY CHECK(id=1),
 paused TEXT NOT NULL CHECK(json_valid(paused)),
 rev INTEGER NOT NULL CHECK(rev>0)
);
