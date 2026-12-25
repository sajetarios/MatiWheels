ALTER TABLE reports ADD COLUMN source TEXT NOT NULL DEFAULT 'operator' CHECK(source IN ('operator','driver-test'));
