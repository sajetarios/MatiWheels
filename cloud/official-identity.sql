-- Apply once to the verified official database only, never in pilot migrations.
CREATE VIEW mw_official_identity AS SELECT 'matiwheels-production' AS environment;
