CREATE TABLE reports (
  id TEXT PRIMARY KEY, segmentKey TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('closure','congestion')),
  reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','confirmed','dismissed')),
  reportedAt INTEGER NOT NULL, reviewedAt INTEGER, evidence TEXT, reviewAt INTEGER, reopenedAt INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX active_closure ON reports(segmentKey) WHERE kind='closure' AND status='confirmed' AND reopenedAt IS NULL;
--> statement-breakpoint
CREATE TABLE traffic (
  directedKey TEXT PRIMARY KEY, profile TEXT NOT NULL, wayId INTEGER NOT NULL,
  fromNodeId INTEGER NOT NULL, toNodeId INTEGER NOT NULL, speedKph REAL NOT NULL,
  sampleCount INTEGER NOT NULL, observedAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL, evidence TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE snapshot_pin (
  snapshot TEXT PRIMARY KEY CHECK(snapshot='68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35')
);
--> statement-breakpoint
CREATE TRIGGER audit_report_insert AFTER INSERT ON reports BEGIN
  INSERT INTO audit(action,target,at) VALUES('report',NEW.id,NEW.reportedAt);
END;
--> statement-breakpoint
CREATE TRIGGER audit_report_update AFTER UPDATE ON reports BEGIN
  INSERT INTO audit(action,target,at) VALUES(CASE WHEN NEW.reopenedAt IS NOT NULL THEN 'reopen' WHEN OLD.reviewAt IS NOT NEW.reviewAt AND OLD.status='confirmed' THEN 'renew' ELSE NEW.status END,NEW.id,NEW.reviewedAt);
END;
--> statement-breakpoint
CREATE TRIGGER audit_traffic_insert AFTER INSERT ON traffic BEGIN
  INSERT INTO audit(action,target,at) VALUES('traffic',NEW.directedKey,NEW.observedAt);
END;
--> statement-breakpoint
CREATE TRIGGER audit_traffic_update AFTER UPDATE ON traffic BEGIN
  INSERT INTO audit(action,target,at) VALUES('traffic',NEW.directedKey,NEW.observedAt);
END;
