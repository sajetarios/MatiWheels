-- Additive: existing simulated reports survive. New signed-in driver receipts
-- are scoped to a pseudonymous site identity; no email or GPS is persisted.
ALTER TABLE reports ADD COLUMN reporterSubject TEXT;
