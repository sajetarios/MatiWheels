CREATE TABLE IF NOT EXISTS driver_reviews (
 driver TEXT PRIMARY KEY,
 revision INTEGER NOT NULL,
 plate_key TEXT UNIQUE,
 body_key TEXT UNIQUE,
 sealed TEXT,
 deadline INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS driver_reviews_deadline ON driver_reviews(deadline);
