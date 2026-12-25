-- Operational Mati Maps namespace. Historical test tables and rows remain untouched.
CREATE TABLE ops_reports (
  id TEXT PRIMARY KEY, segmentKey TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('closure','congestion')),
  reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','confirmed','dismissed')),
  reportedAt INTEGER NOT NULL, reviewedAt INTEGER, evidence TEXT, reviewAt INTEGER, reopenedAt INTEGER,
  source TEXT NOT NULL DEFAULT 'operator' CHECK(source IN ('operator','driver')), reporterSubject TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX ops_active_closure ON ops_reports(segmentKey) WHERE kind='closure' AND status='confirmed' AND reopenedAt IS NULL;
--> statement-breakpoint
CREATE TABLE ops_traffic (
  directedKey TEXT PRIMARY KEY, profile TEXT NOT NULL, wayId INTEGER NOT NULL,
  fromNodeId INTEGER NOT NULL, toNodeId INTEGER NOT NULL, speedKph REAL NOT NULL,
  sampleCount INTEGER NOT NULL, observedAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL, evidence TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE ops_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE ops_snapshot_pin (
  snapshot TEXT PRIMARY KEY CHECK(snapshot='68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35')
);
--> statement-breakpoint
CREATE TRIGGER ops_audit_report_insert AFTER INSERT ON ops_reports BEGIN
  INSERT INTO ops_audit(action,target,at) VALUES('report',NEW.id,NEW.reportedAt);
END;
--> statement-breakpoint
CREATE TRIGGER ops_audit_report_update AFTER UPDATE ON ops_reports BEGIN
  INSERT INTO ops_audit(action,target,at) VALUES(CASE WHEN NEW.reopenedAt IS NOT NULL THEN 'reopen' WHEN OLD.reviewAt IS NOT NEW.reviewAt AND OLD.status='confirmed' THEN 'renew' ELSE NEW.status END,NEW.id,NEW.reviewedAt);
END;
--> statement-breakpoint
CREATE TRIGGER ops_audit_traffic_insert AFTER INSERT ON ops_traffic BEGIN
  INSERT INTO ops_audit(action,target,at) VALUES('traffic',NEW.directedKey,NEW.observedAt);
END;
--> statement-breakpoint
CREATE TRIGGER ops_audit_traffic_update AFTER UPDATE ON ops_traffic BEGIN
  INSERT INTO ops_audit(action,target,at) VALUES('traffic',NEW.directedKey,NEW.observedAt);
END;
