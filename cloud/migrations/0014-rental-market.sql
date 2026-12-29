CREATE TABLE IF NOT EXISTS rental_details (
 car TEXT PRIMARY KEY REFERENCES rental_cars(id),
 plate TEXT UNIQUE, info TEXT NOT NULL CHECK(json_valid(info)),
 review TEXT NOT NULL CHECK(review IN ('pending','approved','rejected','suspended'))
);
CREATE TABLE IF NOT EXISTS rental_images (
 car TEXT NOT NULL REFERENCES rental_cars(id),
 position INTEGER NOT NULL, jpeg TEXT NOT NULL, PRIMARY KEY(car,position)
);
CREATE TABLE IF NOT EXISTS rental_terms (
 booking TEXT PRIMARY KEY REFERENCES rental_requests(id),
 terms TEXT NOT NULL CHECK(json_valid(terms))
);
