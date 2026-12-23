CREATE TABLE IF NOT EXISTS safety_cases (
 id TEXT PRIMARY KEY, ride TEXT NOT NULL, source TEXT NOT NULL,
 opened INTEGER NOT NULL, acknowledged INTEGER, closed INTEGER, outcome TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS safety_pending ON safety_cases(ride,source) WHERE closed IS NULL;
CREATE INDEX IF NOT EXISTS safety_history ON safety_cases(opened);
