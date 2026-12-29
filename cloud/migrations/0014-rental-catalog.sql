CREATE TABLE IF NOT EXISTS rental_catalog (
 car TEXT PRIMARY KEY REFERENCES rental_cars(id),
 details TEXT NOT NULL CHECK(json_valid(details)),
 photos TEXT NOT NULL CHECK(json_valid(photos))
);
