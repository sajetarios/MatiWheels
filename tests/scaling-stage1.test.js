import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import worker from "../out/pages/_worker.js";
if (typeof crypto.subtle.timingSafeEqual !== "function") {
  crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(a, b);
}
import { sign } from "../cloud/security.js";
import { validateScaleIndexesMigration } from "../cloud/prepare-production.js";
import { requestFareDistance } from "../cloud/routing.js";
import { points } from "../cloud/ride-rules.js";

const ALL_MIGRATIONS = readdirSync("cloud/migrations")
  .filter((file) => file.endsWith(".sql"))
  .sort();

function createDB(migrations = ALL_MIGRATIONS) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of migrations) sqlite.exec(readFileSync("cloud/migrations/" + file, "utf8"));
  const make = (query, args = []) => ({
    query,
    args,
    bind(...values) {
      return make(query, values);
    },
    async first() {
      return sqlite.prepare(query).get(...args) || null;
    },
    async all() {
      return { results: sqlite.prepare(query).all(...args) };
    },
    async run() {
      return { meta: sqlite.prepare(query).run(...args) };
    },
  });
  return {
    sqlite,
    prepare: (q) => make(q),
    async batch(stmts) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const out = [];
        for (const s of stmts) {
          const isReturning = /\bRETURNING\b/i.test(s.query);
          const stmt = sqlite.prepare(s.query);
          out.push(isReturning ? { results: stmt.all(...s.args) } : { results: [], meta: stmt.run(...s.args) });
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

function makeEnv(db, extra = {}) {
  return {
    DB: db,
    MW_ADMIN_KEY: "a".repeat(32),
    MW_PEPPER: "b".repeat(32),
    MW_MEDIA: "c".repeat(32),
    ...extra,
  };
}

async function api(env, body, { path = "/api/pilot", token = "", headers = {}, origin = "https://localhost" } = {}) {
  const req = new Request(origin + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const res = await worker.fetch(req, env, {});
  return { status: res.status, data: await res.json() };
}

test("Stage 1: CDN cache headers and hosted-admin static route exclusions stay strict", () => {
  const headers = readFileSync("out/official/_headers", "utf8");
  assert.match(headers, /\/maplibre-5\.24\.2\/\*[\s\S]*Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /\/mati\/\*[\s\S]*Cache-Control: public, max-age=604800/);

  const hostedBuild = readFileSync("cloud/build-hosted-admin.js", "utf8");
  const singleBuild = readFileSync("cloud/build-single-admin.js", "utf8");
  const allowlistMatch = singleBuild.match(/const allowedStaticExcludes = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(allowlistMatch, "single-admin must define allowedStaticExcludes");
  const allowlistBlock = allowlistMatch[1];
  for (const asset of ["/mati/*", "/maplibre-5.24.2/*", "/static/*", "/mati-login.webp"]) {
    assert.ok(hostedBuild.includes(`"${asset}"`), `hosted-admin must exclude static ${asset}`);
    assert.ok(allowlistBlock.includes(`"${asset}"`), `single-admin guard must allowlist ${asset}`);
  }
  for (const dynamic of ["/admin", "/api", "/session", "/release.json", "/alert-worker.js", ".html"]) {
    assert.ok(!allowlistBlock.includes(dynamic), `single-admin allowlist must never exclude ${dynamic}`);
  }
});

test("Stage 1: 0011-scale-indexes.sql validates idempotently and SQLite uses all five indexes", () => {
  const sql = readFileSync("cloud/migrations/0011-scale-indexes.sql", "utf8");
  const objects = validateScaleIndexesMigration(sql);
  assert.equal(objects.length, 5);
  assert.throws(() => validateScaleIndexesMigration("DROP TABLE accounts;"), /Only reviewed, idempotent scale index creation is permitted/);
  assert.throws(() => validateScaleIndexesMigration("CREATE INDEX IF NOT EXISTS bad ON sessions(owner);"), /Only reviewed, idempotent scale index creation is permitted/);

  const db = createDB();
  db.sqlite.exec(sql); // idempotent second application

  const plan = (query, ...args) =>
    db.sqlite.prepare("EXPLAIN QUERY PLAN " + query).all(...args).map((r) => r.detail).join(" | ");

  assert.match(
    plan("SELECT id FROM accounts WHERE role='driver' AND json_extract(profile,'$.online')=1 AND json_extract(profile,'$.vehicle')=?", 0),
    /accounts_online_drivers/,
  );
  assert.match(
    plan("SELECT id FROM accounts WHERE role='driver' AND json_extract(profile,'$.ad.state') IN ('active','pending') AND json_extract(profile,'$.vehicle')=?", 0),
    /accounts_driver_ads/,
  );
  assert.match(
    plan("SELECT id FROM accounts WHERE role='driver' AND json_extract(profile,'$.check.state')='pending'"),
    /accounts_driver_review_state/,
  );
  assert.match(
    plan("SELECT id FROM rides WHERE stage<6 ORDER BY stamp DESC LIMIT 200"),
    /rides_active_stage/,
  );
  assert.match(
    plan("SELECT * FROM audit WHERE action=? ORDER BY seq DESC LIMIT 10", "tariffApprove"),
    /audit_action_seq/,
  );
  db.sqlite.close();
});

test("Stage 1: Pilot.report() paginates drivers/accounts while preserving exact KPI counts and active ride names", async () => {
  const db = createDB();
  const env = makeEnv(db);
  const now = Date.now();
  const addAcct = (id, role, name, extra = {}) => {
    const profile = role === "driver"
      ? {
          name,
          ref: id,
          vehicle: 0,
          zone: 0,
          online: false,
          seen: now,
          balance: 10000,
          check: { state: "approved", expires: now + 86400000, vehicle: { seats: 4, number: "M-" + id } },
          ...extra,
        }
      : { name, ref: id, ...extra };
    db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,0)")
      .run(id, role, "09" + id.replace(/\D/g, "").padEnd(9, "0").slice(0, 9), "s", "v", JSON.stringify(profile));
  };
  addAcct("d1", "driver", "Alpha Driver", { online: true });
  addAcct("d2", "driver", "Bravo Driver", { online: true });
  addAcct("d3", "driver", "Charlie Review", { check: { state: "pending", vehicle: { seats: 4, number: "M-d3" } } });
  addAcct("d4", "driver", "Delta Sponsor", { ad: { state: "pending", requestedAt: now - 1000 } });
  addAcct("d5", "driver", "Zulu Offline", { online: false });
  addAcct("p1", "passenger", "Ana Rider");
  addAcct("p2", "passenger", "Ben Rider");
  addAcct("p3", "passenger", "Cara Rider");
  addAcct("p4", "passenger", "Zed ActiveRider");

  // Active ride uses driver d5 and passenger p4 (both outside the first page when limit=2).
  db.sqlite.prepare("INSERT INTO rides(id,p,d,stage,stamp,data,rev) VALUES(?,?,?,?,?,?,1)")
    .run("ride-active-1", "p4", "d5", 2, now, JSON.stringify({ fare: 120, extra: 0, method: "Cash" }));

  const adminToken = (await api(env, { op: "unlock" }, { path: "/admin/placements", token: env.MW_ADMIN_KEY })).data.token;
  const admin = (body) =>
    api(env, body, { path: "/admin/placements", token: adminToken });

  const page1 = await admin({ op: "list", driverLimit: 2, driverOffset: 0, accountLimit: 2, accountOffset: 0 });
  assert.equal(page1.status, 200);
  assert.equal(page1.data.drivers.length, 2);
  assert.equal(page1.data.accounts.length, 2);
  assert.deepEqual(page1.data.counts, {
    drivers: 5,
    passengers: 4,
    accounts: 9,
    onlineDrivers: 2,
    pendingReviews: 1,
    pendingAds: 1,
  });
  assert.equal(page1.data.pagination.driversTruncated, true);
  assert.equal(page1.data.pagination.accountsTruncated, true);
  assert.equal(page1.data.pagination.driverTotal, 5);
  assert.equal(page1.data.pagination.accountTotal, 9);
  // Active ride participants outside the first page still resolve display names via `names`.
  assert.equal(page1.data.names.p4, "Zed ActiveRider");
  assert.equal(page1.data.names.d5, "Zulu Offline");

  // Search query returns exact filtered totals and clears truncated flag when all matches fit.
  const search = await admin({ op: "list", driverLimit: 10, driverQuery: "Zulu", accountLimit: 10, accountQuery: "Zed" });
  assert.equal(search.status, 200);
  assert.equal(search.data.drivers.length, 1);
  assert.equal(search.data.drivers[0].id, "d5");
  assert.equal(search.data.pagination.driverTotal, 1);
  assert.equal(search.data.pagination.driversTruncated, false);
  assert.equal(search.data.accounts.length, 1);
  assert.equal(search.data.accounts[0].id, "p4");
  assert.equal(search.data.pagination.accountTotal, 1);
  assert.equal(search.data.pagination.accountsTruncated, false);

  // Finance report also includes driverTotal metadata.
  const fin = await admin({ op: "finance", action: "report", start: now - 86400000, end: now + 86400000, page: 0, driverPage: 0 });
  assert.equal(fin.status, 200);
  assert.equal(fin.data.driverTotal, 5);
  assert.equal(fin.data.drivers.length, 5);
  db.sqlite.close();
});

test("Stage 1: Push-aware polling relaxes idle drivers without slowing active rides or push wake-ups", () => {
  const pilot = readFileSync("web/pilot.js", "utf8");
  const start = pilot.indexOf("function syncDelay(");
  const syncDelay = runInNewContext("(" + pilot.slice(start, pilot.indexOf("\n}", start) + 2) + ")");

  // Without pushReady (default false), original 5s/3s cadence is preserved.
  assert.equal(syncDelay({ approved: 1, online: true, matchingSource: "gps" }, 0, 0), 5000);
  assert.equal(syncDelay({ approved: 1, online: true, matchingSource: "manual" }, 0, 0), 5000);
  assert.equal(syncDelay({ approved: 0 }, 0, 0), 5000);

  // With pushReady = true, idle online/pending clients back off while active trips keep 3s/5s.
  assert.equal(syncDelay({ approved: 1, online: true, matchingSource: "gps" }, 0, 0, true), 15000);
  assert.equal(syncDelay({ approved: 1, online: true, matchingSource: "manual" }, 0, 0, true), 20000);
  assert.equal(syncDelay({ approved: 0 }, 0, 0, true), 20000);
  assert.equal(syncDelay({ approved: 1, online: true, trip: { s: 1 } }, 0, 0, true), 5000);
  assert.equal(syncDelay({ approved: 1, online: true, trip: { s: 3 } }, 0, 0, true), 3000);

  assert.ok(pilot.includes("window.addEventListener('mwPushSync',refreshSession)"));
  const alerts = readFileSync("web/alerts.js", "utf8");
  assert.ok(alerts.includes("data.registered ? 180 : 45"));
  assert.ok(alerts.includes('new Event("mwPushSync")'));
});

test("Stage 1: Driver heartbeat writes throttle to 45s and liveFix GPS telemetry samples at 30s without leaking fields", async () => {
  const db = createDB();
  const env = makeEnv(db);
  const now = Date.now();
  const dToken = "1".repeat(64);
  const pToken = "2".repeat(64);
  const dProfile = {
    name: "Driver One",
    ref: "d1",
    vehicle: 0,
    zone: 0,
    online: true,
    matchingSource: "manual",
    seen: now - 35000, // 35s ago: below 45s write threshold
    availableUntil: now + 3600000 - 35000,
    shiftUntil: now + 3600000,
    balance: 10000,
    check: { state: "approved", expires: now + 86400000, vehicle: { seats: 4, model: "Vios", number: "MAT-1" } },
  };
  db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,1)").run("d1", "driver", "09171111111", "s", "v", JSON.stringify(dProfile));
  db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,1)").run("p1", "passenger", "09172222222", "s", "v", JSON.stringify({ name: "Rider One", ref: "p1" }));
  const dSession = await sign(env.MW_PEPPER, "session:" + dToken);
  const pSession = await sign(env.MW_PEPPER, "session:" + pToken);
  db.sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run(dSession, "d1", now + 86400000);
  db.sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run(pSession, "p1", now + 86400000);
  db.sqlite.prepare("UPDATE accounts SET profile=json_set(profile,'$.shiftSession',?) WHERE id='d1'").run(dSession);

  // 35s after last write -> read-only get (no accounts rev bump)
  const g1 = await api(env, { op: "get", role: "driver", foreground: true }, { token: dToken });
  assert.equal(g1.status, 200);
  assert.equal(db.sqlite.prepare("SELECT rev FROM accounts WHERE id='d1'").get().rev, 1);

  // 46s after last write -> refreshes seen and bumps rev to 2
  db.sqlite.prepare("UPDATE accounts SET profile=json_set(profile,'$.seen',?) WHERE id='d1'").run(now - 46000);
  const g2 = await api(env, { op: "get", role: "driver", foreground: true }, { token: dToken });
  assert.equal(g2.status, 200);
  assert.equal(db.sqlite.prepare("SELECT rev FROM accounts WHERE id='d1'").get().rev, 2);

  // Active ride liveFix: telemetry writes once on first fix, skips rapid second fix, never leaks gpsTelemetryAt
  const sid = "a".repeat(32);
  db.sqlite.prepare("INSERT INTO rides(id,p,d,stage,stamp,data,rev) VALUES(?,?,?,?,?,?,1)")
    .run("ride-fix-1", "p1", "d1", 4, now, JSON.stringify({ a: 0, b: 1, v: 0, fare: 100, extra: 0, method: "Cash" }));
  assert.equal((await api(env, { op: "liveStart", role: "driver", id: "ride-fix-1", sid }, { token: dToken })).status, 200);
  const f1 = await api(env, { op: "liveFix", role: "driver", id: "ride-fix-1", sid, pos: [6.9501, 126.2171], accuracy: 10, time: now - 5000 }, { token: dToken });
  assert.equal(f1.status, 200);
  const f2 = await api(env, { op: "liveFix", role: "driver", id: "ride-fix-1", sid, pos: [6.9502, 126.2172], accuracy: 10, time: now - 2000 }, { token: dToken });
  assert.equal(f2.status, 200);
  const telemetry = db.sqlite.prepare("SELECT count FROM nav_telemetry WHERE metric='gps' AND bucket='strong'").get();
  assert.equal(telemetry.count, 1, "Rapid liveFix pings within 30s should not double-write nav_telemetry");

  const riderView = await api(env, { op: "get", role: "passenger" }, { token: pToken });
  assert.equal(riderView.status, 200);
  assert.equal(riderView.data.trip.gpsTelemetryAt, undefined);
  db.sqlite.close();
});

test("Stage 1: Fixed catalog stop-to-stop OSM fare quotes cache for 6h while dynamic pins and TomTom stay at 5m", async () => {
  const db = createDB();
  const now = Date.now();
  const sess = "rider-session-cache";
  db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,0)").run("r1", "passenger", "09170000001", "s", "v", "{}");
  db.sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run(sess, "r1", now + 86400000);

  let orsCalls = 0;
  const orsFetch = async () => {
    orsCalls++;
    return Response.json({
      features: [{
        geometry: { type: "LineString", coordinates: [[points[0][1], points[0][0]], [points[1][1], points[1][0]]] },
        properties: { summary: { distance: 4200, duration: 540 } },
      }],
    });
  };
  const orsEnv = makeEnv(db, { ORS_API_KEY: "synthetic-ors-key", MW_ENABLE_FARE_CACHE: "true" });

  // 1. Fixed stop-to-stop OSM route -> cached for 6 hours (hit at +1 hour)
  const r1 = await requestFareDistance(db, orsEnv, { owner: "r1", session: sess, from: points[0], to: points[1], vehicle: 0 }, now, orsFetch);
  assert.deepEqual(r1, { meters: 4200, minutes: 9 });
  assert.equal(orsCalls, 1);
  const r2 = await requestFareDistance(db, orsEnv, { owner: "r1", session: sess, from: points[0], to: points[1], vehicle: 0 }, now + 3600000, orsFetch);
  assert.deepEqual(r2, { meters: 4200, minutes: 9 });
  assert.equal(orsCalls, 1, "Fixed stop-to-stop OSM quote must still hit cache after 1 hour");

  // 2. Dynamic GPS pickup pin -> cached for 5 minutes only (misses after 6 minutes)
  const dynPin = [6.9502, 126.2172];
  const tDyn = now + 70000;
  await requestFareDistance(db, orsEnv, { owner: "r1", session: sess, from: dynPin, to: points[1], vehicle: 0 }, tDyn, orsFetch);
  assert.equal(orsCalls, 2);
  await requestFareDistance(db, orsEnv, { owner: "r1", session: sess, from: dynPin, to: points[1], vehicle: 0 }, tDyn + 360000, orsFetch);
  assert.equal(orsCalls, 3, "Dynamic GPS pin quote must expire after 5 minutes");

  // 3. TomTom fixed stop-to-stop route -> never cached beyond 5 minutes
  let ttCalls = 0;
  const ttFetch = async () => {
    ttCalls++;
    return Response.json({ routes: [{ summary: { lengthInMeters: 4300, travelTimeInSeconds: 600 } }] });
  };
  const ttEnv = makeEnv(db, { TOMTOM_API_KEY: "synthetic-tomtom-key", MW_ENABLE_FARE_CACHE: "true" });
  const tTt = tDyn + 500000;
  await requestFareDistance(db, ttEnv, { owner: "r1", session: sess, from: points[0], to: points[2], vehicle: 0 }, tTt, ttFetch);
  assert.equal(ttCalls, 1);
  const ttRow = db.sqlite.prepare("SELECT expires_at FROM fare_distance_cache WHERE provider='tomtom'").get();
  assert.equal(ttRow.expires_at, tTt + 300000, "TomTom cache TTL must stay capped at 5 minutes");
  db.sqlite.close();
});
