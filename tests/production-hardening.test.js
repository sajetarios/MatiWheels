import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import worker from "../out/pages/_worker.js";
if (typeof crypto.subtle.timingSafeEqual !== "function") {
  crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(a, b);
}
import { sign } from "../cloud/security.js";
import { prepareProduction, validateHardeningMigration } from "../cloud/prepare-production.js";
import {
  normalizeORS,
  normalizeGeoapify,
  normalizeValhalla,
  requestRoute,
  requestFareDistance,
} from "../cloud/routing.js";
import { verifyProduction } from "../cloud/verify-production.js";

function createDB(migrations = ["0001.sql", "0002-routing.sql", "0003-production-hardening.sql"]) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of migrations) sqlite.exec(readFileSync("cloud/migrations/" + file, "utf8"));
  const make = (query, args = []) => ({
    query, args,
    bind(...values) { return make(query, values); },
    async first() { return sqlite.prepare(query).get(...args) || null; },
    async all() { return { results: sqlite.prepare(query).all(...args) }; },
    async run() { return { meta: sqlite.prepare(query).run(...args) }; },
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

test("0003-production-hardening.sql validates cleanly, upgrades 0001+0002 idempotently, and reconciles", () => {
  const sql = readFileSync("cloud/migrations/0003-production-hardening.sql", "utf8");
  const objects = validateHardeningMigration(sql);
  assert.equal(objects.filter((o) => o.type === "table").length, 6);

  const db = createDB(["0001.sql", "0002-routing.sql"]);
  db.sqlite.exec(sql);
  db.sqlite.exec(sql); // idempotent re-apply
  const reconcile = readFileSync("cloud/reconcile.sql", "utf8");
  for (const stmt of reconcile.split(";").map((s) => s.trim()).filter(Boolean)) {
    const rows = db.sqlite.prepare(stmt).all();
    for (const row of rows) {
      for (const [k, v] of Object.entries(row)) {
        if (/incorrect|invalid|orphan|missing|mismatched/.test(k)) assert.equal(v, 0, `${k} must be 0`);
      }
    }
  }
  db.sqlite.close();
});

test("prepareProduction applies 0002 + 0003 idempotently and rejects plain_text optional secrets", async () => {
  const routingSql = readFileSync("cloud/migrations/0002-routing.sql", "utf8");
  const hardeningSql = readFileSync("cloud/migrations/0003-production-hardening.sql", "utf8");
  const prodEnv = {
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    CLOUDFLARE_API_TOKEN: "test-only-never-print",
    CF_PROJECT: "matiwheels-test",
    CF_BRANCH: "feature/central-pilot",
    CF_DB_ID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  };
  const makeFixture = (extraVars = {}) => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(readFileSync("cloud/migrations/0001.sql", "utf8"));
    const calls = [];
    const project = {
      name: prodEnv.CF_PROJECT,
      production_branch: prodEnv.CF_BRANCH,
      deployment_configs: {
        production: {
          d1_databases: { DB: { id: prodEnv.CF_DB_ID } },
          env_vars: { TOMTOM_API_KEY: { type: "secret_text" }, ...extraVars },
        },
      },
    };
    async function fetchImpl(url, init) {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      let result;
      if (url.endsWith("/pages/projects/" + prodEnv.CF_PROJECT)) result = project;
      else if (url.endsWith("/d1/database/" + prodEnv.CF_DB_ID)) result = { uuid: prodEnv.CF_DB_ID };
      else if (url.endsWith("/query")) {
        const body = JSON.parse(init.body);
        if (body.sql.startsWith("SELECT")) result = [{ success: true, results: sqlite.prepare(body.sql).all(...body.params) }];
        else {
          sqlite.exec(body.sql);
          result = body.sql.split(";").filter((item) => item.trim()).map(() => ({ success: true, results: [] }));
        }
      } else throw new Error("Unexpected URL " + url);
      return new Response(JSON.stringify({ success: true, result }), { status: 200 });
    }
    return { sqlite, calls, fetchImpl, log: () => {} };
  };

  const f = makeFixture();
  try {
    const first = await prepareProduction({ env: prodEnv, migration: routingSql, hardening: hardeningSql, fetchImpl: f.fetchImpl, log: f.log });
    assert.equal(first.createdObjects, 18); // 7 routing + 11 hardening
    const second = await prepareProduction({ env: prodEnv, migration: routingSql, hardening: hardeningSql, fetchImpl: f.fetchImpl, log: f.log });
    assert.equal(second.createdObjects, 0);
  } finally { f.sqlite.close(); }

  const bad = makeFixture({ ORS_API_KEY: { type: "plain_text" } });
  try {
    await assert.rejects(
      prepareProduction({ env: prodEnv, migration: routingSql, hardening: hardeningSql, fetchImpl: bad.fetchImpl, log: bad.log }),
      /ORS_API_KEY must be a Cloudflare secret/,
    );
    assert.equal(bad.calls.length, 1);
  } finally { bad.sqlite.close(); }
});

test("security gates: Sec-Fetch-Site cross-site rejection, account lockout, logoutAll, and GPS jump rejection", async () => {
  const db = createDB();
  const env = makeEnv(db);

  // Cross-site request denied
  const cross = await api(env, { op: "signin", role: "passenger", phone: "09170000001", password: "correct horse battery staple" },
    { headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.equal(cross.status, 403);

  // Signup passenger and driver
  const passSignup = await api(env, { op: "signup", role: "passenger", name: "Pat Rider", phone: "09170000001", password: "correct horse battery staple" });
  assert.equal(passSignup.status, 200);
  const pToken = passSignup.data.token;

  // Second session for logoutAll test
  const pSignin2 = await api(env, { op: "signin", role: "passenger", phone: "09170000001", password: "correct horse battery staple" });
  assert.equal(pSignin2.status, 200);
  const pToken2 = pSignin2.data.token;

  // logoutAll revokes BOTH sessions
  const outAll = await api(env, { op: "logoutAll", role: "passenger" }, { token: pToken });
  assert.equal(outAll.status, 200);
  assert.equal((await api(env, { op: "get", role: "passenger" }, { token: pToken })).status, 401);
  assert.equal((await api(env, { op: "get", role: "passenger" }, { token: pToken2 })).status, 401);

  // Per-account brute-force lockout across varying IPs
  for (let i = 0; i < 6; i++) {
    const fail = await api(env, { op: "signin", role: "passenger", phone: "09170000001", password: "wrong password attempt 12345" },
      { headers: { "CF-Connecting-IP": "198.51.100." + (i + 1) } });
    assert.equal(fail.status, 401);
  }
  const locked = await api(env, { op: "signin", role: "passenger", phone: "09170000001", password: "correct horse battery staple" },
    { headers: { "CF-Connecting-IP": "198.51.100.99" } });
  assert.equal(locked.status, 429);
  db.sqlite.close();
});

test("idempotency, QRPh payment intents, PayMongo/Xendit webhooks, receiptCode, GPS jump gate, and ledgerExport", async () => {
  const db = createDB();
  const env = makeEnv(db, {
    MW_PRODUCTION_MODE: "true",
    PAYMONGO_WEBHOOK_SECRET: "whsec_test_paymongo_secret_12345",
    XENDIT_CALLBACK_TOKEN: "xendit_test_token_1234567890",
  });

  // Unlock admin
  const unlock = await api(env, { op: "unlock" }, { path: "/admin/placements", token: env.MW_ADMIN_KEY });
  const adminToken = unlock.data.token;

  // Register & approve driver + go online
  const dSignup = await api(env, { op: "signup", role: "driver", name: "Dana Driver", phone: "09170000002", password: "driver safe passphrase ok", v: 0 });
  const dToken = dSignup.data.token;
  const driverRow = db.sqlite.prepare("SELECT id,rev,profile FROM accounts WHERE role='driver'").get();
  const dProfile = JSON.parse(driverRow.profile);
  const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  dProfile.check = {
    state: "approved", revision: 2, expires: Date.now() + 30 * 86400000,
    fields: { expiry: future, insuredUntil: future },
    vehicle: { type: "Car", make: "Toyota", model: "Vios", year: 2024, color: "Silver", seats: 4, number: "ABC 1234" },
    documents: [],
  };
  db.sqlite.prepare("UPDATE accounts SET profile=? WHERE id=?").run(JSON.stringify(dProfile), driverRow.id);
  const online = await api(env, { op: "online", role: "driver", zone: 0 }, { token: dToken });
  assert.equal(online.status, 200);
  assert.equal(online.data.mapProvider, "openfreemap");

  // Register passenger & preview
  const pSignup = await api(env, { op: "signup", role: "passenger", name: "Sam Rider", phone: "09170000003", password: "passenger safe passphrase" });
  const pToken = pSignup.data.token;
  const preview = await api(env, { op: "preview", role: "passenger", a: 0, b: 1, v: 0, n: 1 }, { token: pToken });
  assert.equal(preview.status, 200);
  const targetRef = preview.data.available.ref;

  // Book with QRPh + idempotencyKey replay
  const reqBody = { op: "request", role: "passenger", a: 0, b: 1, v: 0, n: 1, method: "QRPh", target: targetRef, idempotencyKey: "idem_booking_0001" };
  const booked1 = await api(env, reqBody, { token: pToken });
  assert.equal(booked1.status, 200);
  const rideId = booked1.data.trip.id;
  const booked2 = await api(env, reqBody, { token: pToken });
  assert.equal(booked2.status, 200);
  assert.equal(booked2.data.trip.id, rideId);

  // Driver accepts and starts live GPS
  assert.equal((await api(env, { op: "accept", role: "driver", id: rideId, s: 1 }, { token: dToken })).status, 200);
  const sid = "1".repeat(32);
  const t0 = Date.now();
  assert.equal((await api(env, { op: "liveStart", id: rideId, sid }, { token: dToken })).status, 200);

  // Valid fix with 5-decimal precision, heading & speed
  const f1 = await api(env, { op: "liveFix", id: rideId, sid, pos: [6.950123, 126.217074], accuracy: 8, time: t0, heading: 123.4, speed: 6.2 }, { token: dToken });
  assert.equal(f1.status, 200);
  const stateAfterFix = await api(env, { op: "get", role: "passenger" }, { token: pToken });
  assert.deepEqual(stateAfterFix.data.trip.live.pos, [6.95012, 126.21707]);
  assert.equal(stateAfterFix.data.trip.live.heading, 123.4);
  assert.equal(stateAfterFix.data.trip.live.speed, 6.2);

  // Impossible teleport jump rejected
  const jump = await api(env, { op: "liveFix", id: rideId, sid, pos: [6.985, 126.295], accuracy: 5, time: t0 + 1000 }, { token: dToken });
  assert.equal(jump.status, 409);
  assert.match(jump.data.error, /jump/i);

  // Advance to stage 5 (Payment) -> creates pending payment_intent and QRPh matrix
  for (const s of [2, 3, 4]) {
    assert.equal((await api(env, { op: "advance", role: "driver", id: rideId, s }, { token: dToken })).status, 200);
  }
  const stage5 = await api(env, { op: "get", role: "passenger" }, { token: pToken });
  assert.equal(stage5.data.trip.s, 5);
  assert.match(stage5.data.trip.receiptCode, /^[A-F0-9]{8}$/);
  assert.ok(Array.isArray(stage5.data.trip.qr) && stage5.data.trip.qr.length >= 33);

  // Passenger offers payment with paymentRef
  const offer = await api(env, { op: "offerPayment", role: "passenger", id: rideId, paymentRef: "GCASH-998877", idempotencyKey: "idem_offer_0001" }, { token: pToken });
  assert.equal(offer.status, 200);
  assert.equal(offer.data.trip.paymentRef, "GCASH-998877");

  // PayMongo webhook with valid HMAC-SHA256 marks intent 'paid'
  const pmPayload = JSON.stringify({ data: { id: "evt_pm_1234", attributes: { data: { id: "pay_123", attributes: { metadata: { ride_id: rideId } } } } } });
  const ts = Math.floor(Date.now() / 1000);
  const pmSig = await sign(env.PAYMONGO_WEBHOOK_SECRET, `${ts}.${pmPayload}`);
  const pmRes = await worker.fetch(new Request("https://matiwheels-pilot.pages.dev/api/v2/webhooks/payment", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Paymongo-Signature": `t=${ts},li=${pmSig}` },
    body: pmPayload,
  }), env, {});
  assert.equal(pmRes.status, 200);
  assert.equal(db.sqlite.prepare("SELECT status FROM payment_intents WHERE ride=?").get(rideId).status, "paid");

  // Duplicate PayMongo webhook is ignored idempotently
  const pmDup = await worker.fetch(new Request("https://matiwheels-pilot.pages.dev/api/v2/webhooks/payment", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Paymongo-Signature": `t=${ts},li=${pmSig}` },
    body: pmPayload,
  }), env, {});
  assert.equal((await pmDup.json()).duplicate, true);

  // Invalid Xendit token rejected
  const xenBad = await worker.fetch(new Request("https://matiwheels-pilot.pages.dev/api/v2/webhooks/payment", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-callback-token": "wrong_token" },
    body: JSON.stringify({ id: "xen_1" }),
  }), env, {});
  assert.equal(xenBad.status, 401);

  // Driver settles with confirmPayment + idempotencyKey replay (no double commission debit)
  const balBefore = JSON.parse(db.sqlite.prepare("SELECT profile FROM accounts WHERE id=?").get(driverRow.id).profile).balance;
  const settle1 = await api(env, { op: "confirmPayment", role: "driver", id: rideId, idempotencyKey: "idem_confirm_0001" }, { token: dToken });
  assert.equal(settle1.status, 200);
  const settle2 = await api(env, { op: "confirmPayment", role: "driver", id: rideId, idempotencyKey: "idem_confirm_0001" }, { token: dToken });
  assert.equal(settle2.status, 200);
  const balAfter = JSON.parse(db.sqlite.prepare("SELECT profile FROM accounts WHERE id=?").get(driverRow.id).profile).balance;
  const expectedFare = stage5.data.trip.fare;
  assert.equal(balBefore - balAfter, expectedFare * 10);

  // Frozen itemized receipt persisted on passenger history
  const pHist = (await api(env, { op: "get", role: "passenger" }, { token: pToken })).data.history[0];
  assert.equal(pHist.receipt.receiptCode, stage5.data.trip.receiptCode);
  assert.equal(pHist.receipt.paymentRef, "GCASH-998877");
  assert.equal(pHist.receipt.fareBreakdown.fare, expectedFare);
  assert.equal(pHist.receipt.fareBreakdown.method, "QRPh");

  // Admin ledgerExport returns CSV and accurate totals
  const exported = await api(env, { op: "ledgerExport" }, { path: "/admin/placements", token: adminToken });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.summary.settled, 1);
  assert.match(exported.data.csv, /QRPh/);
  assert.match(exported.data.csv, new RegExp(stage5.data.trip.receiptCode));

  // Reconcile SQL reports 0 discrepancies after real ride lifecycle
  for (const stmt of readFileSync("cloud/reconcile.sql", "utf8").split(";").map((s) => s.trim()).filter(Boolean)) {
    for (const row of db.sqlite.prepare(stmt).all()) {
      for (const [k, v] of Object.entries(row)) {
        if (/incorrect|invalid|orphan|missing|mismatched/.test(k)) assert.equal(v, 0, `${k} must be 0`);
      }
    }
  }
  db.sqlite.close();
});

test("Option 1 routing adapters normalize ORS, Geoapify, and Valhalla and cache fare quotes", async () => {
  const ors = normalizeORS({
    features: [{
      geometry: { coordinates: [[126.21, 6.95], [126.217, 6.951]] },
      properties: { summary: { distance: 850, duration: 180 }, segments: [{ steps: [{ distance: 850, duration: 180, instruction: "Head east", name: "Rizal St", type: 11, way_points: [0, 1] }] }] },
    }],
  });
  assert.equal(ors.route.routes[0].distance, 850);
  assert.equal(ors.route.routes[0].legs[0].steps[0].maneuver.type, "depart");

  const geo = normalizeGeoapify({
    features: [{
      geometry: { type: "LineString", coordinates: [[126.21, 6.95], [126.217, 6.951]] },
      properties: { distance: 920, time: 200, legs: [{ steps: [{ distance: 920, time: 200, from_index: 0, instruction: { text: "Turn right onto Baywalk", type: "TurnRight" } }] }] },
    }],
  });
  assert.equal(geo.route.routes[0].distance, 920);
  assert.equal(geo.route.routes[0].legs[0].steps[0].maneuver.modifier, "right");

  const val = normalizeValhalla({
    trip: {
      summary: { length: 1.2, time: 240 },
      legs: [{ shape: "gr_gA_e_gW??", maneuvers: [{ type: 1, instruction: "Drive east", length: 1.2, time: 240, begin_shape_index: 0, street_names: ["Main Rd"] }] }],
    },
  });
  assert.equal(Math.round(val.route.routes[0].distance), 1200);

  // Fallback chain: ORS 500 -> Geoapify 200, and fare_distance_cache prevents duplicate call
  const db = createDB();
  const env = makeEnv(db, {
    ORS_API_KEY: "ors_test_key_1234567890",
    GEOAPIFY_API_KEY: "geo_test_key_1234567890",
  });
  const now = Date.now();
  db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,'0')".replace(",'0'", ",0"))
    .run("p1", "passenger", "hash1", "salt1", "ver1", JSON.stringify({ name: "Pat" }));
  db.sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("sess1", "p1", now + 60000);

  let calls = 0;
  const fetcher = async (url) => {
    calls++;
    if (url.includes("openrouteservice")) return new Response("err", { status: 500 });
    return Response.json({
      features: [{
        geometry: { type: "LineString", coordinates: [[126.21, 6.95], [126.217, 6.951]] },
        properties: { distance: 1500, time: 300 },
      }],
    });
  };
  const q1 = await requestFareDistance(db, env, { owner: "p1", session: "sess1", from: [6.95, 126.21], to: [6.9568, 126.20755], vehicle: 2 }, now, fetcher);
  assert.equal(q1.meters, 1500);
  assert.equal(calls, 2); // ORS failed, Geoapify succeeded
  const q2 = await requestFareDistance(db, env, { owner: "p1", session: "sess1", from: [6.95, 126.21], to: [6.9568, 126.20755], vehicle: 2 }, now + 1000, fetcher);
  assert.equal(q2.meters, 1500);
  assert.equal(calls, 2); // Served from fare_distance_cache
  db.sqlite.close();
});

test("verifyProduction rejects Cloudflare Access redirects on /static/* assets", async () => {
  const release = { version: "0.48", androidVersionCode: 48, revision: "a".repeat(40) };
  await assert.rejects(() => verifyProduction({
    project: "matiwheels-pilot",
    release,
    fetchImpl: async (url) => {
      if (url.includes("release.json")) return Response.json(release);
      if (url.includes("/static/")) return new Response("", { status: 302, headers: { Location: "https://team.cloudflareaccess.com/cdn-cgi/access/login" } });
      return new Response(`<meta name="matiwheels-release" content="0.48"><script src="/static/abcdef0123456789abcdef01/pilot.js"></script>`, { status: 200 });
    },
  }), /not directly reachable/);
});

test("v0.49: vector-map uses modern MapLibre expression filters, guards removed, and streets.js accepts ORS/Geoapify/Valhalla", async () => {
  const vmSrc = readFileSync("web/vector-map.js", "utf8");
  assert.ok(!vmSrc.includes("'$type'"), "vector-map.js must not mix legacy $type filters with modern expressions");
  assert.ok(vmSrc.includes("['geometry-type']"), "vector-map.js must use ['geometry-type'] expressions");
  assert.ok(vmSrc.includes("if(removed)return"), "vector-map.js must guard removed before flipping data-vector=on");
  assert.ok(vmSrc.includes("styleimagemissing"), "vector-map.js must silence missing OpenFreeMap sprite icon warnings");

  const streetsSrc = readFileSync("web/streets.js", "utf8");
  const vm = await import("node:vm");
  const nav = vm.runInNewContext(streetsSrc.match(/const mwNavigation=\(\(\)=>\{[\s\S]*?\}\)\(\)/)[0] + ";mwNavigation");
  const now = Date.now();
  const baseRoute = {
    code: "Ok",
    routes: [{
      distance: 1000,
      duration: 180,
      geometry: { type: "LineString", coordinates: [[126.21, 6.95], [126.219, 6.95]] },
      legs: [{
        steps: [
          { distance: 1000, duration: 180, name: "National Hwy", maneuver: { type: "depart", location: [126.21, 6.95] } },
          { distance: 0, duration: 0, name: "Market", maneuver: { type: "arrive", location: [126.219, 6.95] } },
        ],
      }],
    }],
  };
  for (const [provider, expected] of [
    ["ors", "OpenRouteService road estimate · No live traffic"],
    ["geoapify", "Geoapify road estimate · No live traffic"],
    ["valhalla", "Valhalla road estimate · No live traffic"],
    ["osrm", "OSRM road estimate · No live traffic"],
  ]) {
    const snap = nav.snapshot({
      status: "ready", provider, revision: "r1",
      generatedAt: now - 1000, freshUntil: now + 60000, expiresAt: now + 180000,
      route: baseRoute,
    }, now);
    assert.ok(snap, `${provider} snapshot must be accepted`);
    const ind = nav.trafficIndicator(snap, now, false, false);
    assert.equal(ind.text, expected);
  }
});
