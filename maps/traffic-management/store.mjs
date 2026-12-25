// Private SQLite database, created only in a dedicated operator-selected directory.
// No account, driver, phone, GPS trace, booking data, production DB, or external integration.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, lstatSync, chmodSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
export const TRAFFIC_TTL = 15 * 60 * 1000;
export const MAX_REVIEW = 7 * 24 * 60 * 60 * 1000;
export class InputError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalid = (message) => { throw new InputError(400, message); };
const reasons = new Set(["flooding", "landslide", "construction", "accident", "event", "other", "congestion"]);
const evidence = new Set(["official-notice", "field-verified"]);
const fields = (q, allowed) => q && typeof q === "object" && !Array.isArray(q) &&
  Object.keys(q).every(k => allowed.includes(k));
const id = x => Number.isSafeInteger(x) && x > 0;
export function openTrafficStore(directory, snapshot, index) {
  if (!directory || !isAbsolute(directory)) throw Error("MATI_TRAFFIC_DATA_DIR must be a dedicated absolute directory");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory() || (lstatSync(directory).mode & 0o077) !== 0)
    throw Error("Traffic data directory must be private (0700), not a symlink");
  const file = join(directory, "mati-maps-traffic.sqlite");
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0)
      throw Error("Traffic database must be a private regular file");
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  try {
    db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY, segmentKey TEXT NOT NULL, kind TEXT NOT NULL,
        reason TEXT NOT NULL, status TEXT NOT NULL, reportedAt INTEGER NOT NULL,
        reviewedAt INTEGER, evidence TEXT
      );
      CREATE TABLE IF NOT EXISTS closures (
        segmentKey TEXT PRIMARY KEY, reportId TEXT NOT NULL REFERENCES reports(id),
        reason TEXT NOT NULL, evidence TEXT NOT NULL, confirmedAt INTEGER NOT NULL,
        reviewAt INTEGER NOT NULL, reopenedAt INTEGER
      );
      CREATE TABLE IF NOT EXISTS traffic (
        directedKey TEXT PRIMARY KEY, profile TEXT NOT NULL, wayId INTEGER NOT NULL,
        fromNodeId INTEGER NOT NULL, toNodeId INTEGER NOT NULL, speedKph REAL NOT NULL,
        sampleCount INTEGER NOT NULL, observedAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL,
        evidence TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL
      );
    `);
    const meta = db.prepare("SELECT value FROM metadata WHERE key=?");
    const put = db.prepare("INSERT INTO metadata(key,value) VALUES(?,?)");
    if (!meta.get("snapshot")) {
      db.exec("BEGIN IMMEDIATE");
      try {
        put.run("schema", "1"); put.run("snapshot", snapshot); put.run("revision", "0");
        db.exec("COMMIT");
      } catch(e) { db.exec("ROLLBACK"); throw e; }
    }
    if (meta.get("schema")?.value !== "1" || meta.get("snapshot")?.value !== snapshot)
      throw Error("Traffic store schema or road snapshot mismatch; explicit migration/revalidation required");
    const revision = () => Number(meta.get("revision").value);
    const run = (action, target, now, f) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = f();
        db.prepare("INSERT INTO audit(action,target,at) VALUES(?,?,?)").run(action,target,now);
        db.prepare("UPDATE metadata SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE key='revision'").run();
        db.exec("COMMIT");
        return { ...result, revision: revision() };
      } catch (err) { db.exec("ROLLBACK"); throw err; }
    };
    const requireSegment = key => {
      if (typeof key !== "string" || !index.segments.has(key)) invalid("unknown-permitted-osm-segment");
      return key;
    };
    const record = (q, now) => {
      if (!fields(q, ["segmentKey","kind","reason"]) ||
          !["closure","congestion"].includes(q.kind) || !reasons.has(q.reason) ||
          (q.kind === "congestion") !== (q.reason === "congestion")) invalid("invalid-report");
      requireSegment(q.segmentKey);
      const record = { id: randomUUID(), segmentKey: q.segmentKey, kind: q.kind, reason: q.reason, status: "pending", reportedAt: now };
      return run("report", record.id, now, () => {
        if (db.prepare("SELECT COUNT(*) AS n FROM reports WHERE status='pending'").get().n >= 1000)
          throw new InputError(429, "pending-report-limit");
        db.prepare("INSERT INTO reports(id,segmentKey,kind,reason,status,reportedAt) VALUES(?,?,?,?,?,?)")
          .run(record.id,record.segmentKey,record.kind,record.reason,record.status,now);
        return record;
      });
    };
    const review = (reportId, q, now) => {
      if (!fields(q, ["decision","evidence","reviewAt"]) || !["confirm","dismiss"].includes(q.decision) ||
        (q.decision === "confirm" && !evidence.has(q.evidence)) ||
        (q.decision === "dismiss" && (q.evidence !== undefined || q.reviewAt !== undefined))) invalid("invalid-review");
      return run(q.decision, reportId, now, () => {
        const r = db.prepare("SELECT * FROM reports WHERE id=?").get(reportId);
        if (!r) throw new InputError(404, "report-not-found");
        if (r.status !== "pending") throw new InputError(409, "already-reviewed");
        if (q.decision === "confirm" && r.kind === "closure") {
          if (!Number.isSafeInteger(q.reviewAt) || q.reviewAt <= now || q.reviewAt > now + MAX_REVIEW) invalid("invalid-review-time");
          const existing = db.prepare("SELECT * FROM closures WHERE segmentKey=?").get(r.segmentKey);
          if (existing && existing.reopenedAt === null) throw new InputError(409, "already-closed");
          db.prepare(`INSERT INTO closures VALUES(?,?,?,?,?,?,NULL)
             ON CONFLICT(segmentKey) DO UPDATE SET reportId=excluded.reportId, reason=excluded.reason,
             evidence=excluded.evidence, confirmedAt=excluded.confirmedAt, reviewAt=excluded.reviewAt, reopenedAt=NULL`)
            .run(r.segmentKey, r.id, r.reason, q.evidence, now, q.reviewAt);
        } else if (q.reviewAt !== undefined) invalid("review-time-only-for-closure");
        const status = q.decision === "confirm" ? "confirmed" : "dismissed";
        db.prepare("UPDATE reports SET status=?,reviewedAt=?,evidence=? WHERE id=?")
          .run(status,now,q.evidence ?? null,reportId);
        return { id: reportId, status, segmentKey: r.segmentKey };
      });
    };
    const renew = (key, q, now) => {
      requireSegment(key);
      if (!fields(q, ["evidence","reviewAt"]) || !evidence.has(q.evidence) ||
          !Number.isSafeInteger(q.reviewAt) || q.reviewAt <= now || q.reviewAt > now + MAX_REVIEW)
        invalid("invalid-closure-renewal");
      return run("renew:" + q.evidence, key, now, () => {
        const result = db.prepare("UPDATE closures SET reviewAt=?, evidence=? WHERE segmentKey=? AND reopenedAt IS NULL")
          .run(q.reviewAt,q.evidence,key);
        if (!result.changes) throw new InputError(409,"not-closed");
        return { segmentKey:key,status:"closed",reviewAt:q.reviewAt };
      });
    };
    const reopen = (key, q, now) => {
      requireSegment(key);
      if (!fields(q, ["evidence"]) || !evidence.has(q.evidence)) invalid("reopening-requires-verification");
      return run("reopen:" + q.evidence, key, now, () => {
        const result = db.prepare("UPDATE closures SET reopenedAt=? WHERE segmentKey=? AND reopenedAt IS NULL").run(now,key);
        if (!result.changes) throw new InputError(409, "not-closed");
        return { segmentKey: key, status: "reopened" };
      });
    };
    const observe = (q, now) => {
      if (!fields(q, ["profile","wayId","fromNodeId","toNodeId","speedKph","sampleCount","observedAt","evidence"]) ||
        !["car","motorcycle"].includes(q.profile) || !id(q.wayId) || !id(q.fromNodeId) || !id(q.toNodeId) ||
        !Number.isFinite(q.speedKph) || q.speedKph < 0 || q.speedKph > 130 ||
        !Number.isSafeInteger(q.sampleCount) || q.sampleCount < 5 || q.sampleCount > 100000 ||
        !Number.isSafeInteger(q.observedAt) || q.observedAt > now || q.observedAt <= now - TRAFFIC_TTL ||
        !evidence.has(q.evidence)) invalid("invalid-aggregate-observation");
      const key = `${q.profile}:${q.wayId}:${q.fromNodeId}:${q.toNodeId}`;
      if (!index.directed.has(key)) invalid("unknown-permitted-directed-segment");
      return run("traffic-observation",key,now,() => {
        const existing = db.prepare("SELECT observedAt FROM traffic WHERE directedKey=?").get(key);
        if (existing && existing.observedAt >= q.observedAt) throw new InputError(409,"observation-not-newer");
        const expiresAt = q.observedAt + TRAFFIC_TTL;
        db.prepare(`INSERT INTO traffic VALUES(?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(directedKey) DO UPDATE SET speedKph=excluded.speedKph, sampleCount=excluded.sampleCount,
          observedAt=excluded.observedAt, expiresAt=excluded.expiresAt, evidence=excluded.evidence`)
          .run(key,q.profile,q.wayId,q.fromNodeId,q.toNodeId,q.speedKph,q.sampleCount,q.observedAt,expiresAt,q.evidence);
        return { directedKey:key, expiresAt, status:"recorded" };
      });
    };
    const current = now => {
      // A single read transaction makes the closure list, observations and revision consistent.
      db.exec("BEGIN");
      try {
        const closures = db.prepare("SELECT * FROM closures WHERE reopenedAt IS NULL ORDER BY segmentKey").all()
          .map(c => ({...c, state:c.reviewAt <= now ? "review-required" : "closed"}));
        const traffic = db.prepare("SELECT * FROM traffic WHERE expiresAt>? AND observedAt<=? ORDER BY directedKey").all(now,now);
        const snapshot = { revision:revision(), closures, traffic, asOf:now };
        db.exec("COMMIT"); return snapshot;
      } catch(e) { db.exec("ROLLBACK"); throw e; }
    };
    return { record, review, renew, reopen, observe, current,
      reports: () => db.prepare("SELECT * FROM reports ORDER BY (status='pending') DESC, reportedAt DESC,id LIMIT 1000").all(),
      close: () => db.close() };
  } catch(err) { db.close(); throw err; }
}
