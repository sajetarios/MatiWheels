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

function createDB(migrations = ["0001.sql", "0002-routing.sql", "0003-production-hardening.sql", "0004-revenue.sql", "0005-safety.sql", "0006-driver-reviews.sql", "0007-service-area.sql", "0008-alerts.sql"]) {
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

async function api(env, body, { path = "/api/pilot", token = "", headers = {}, origin = "https://localhost", handler = worker } = {}) {
  const req = new Request(origin + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const res = await handler.fetch(req, env, {});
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

  // Fallback chain: Valhalla 503 -> ORS 500 -> Geoapify 200, and fare_distance_cache prevents duplicate call
  const db = createDB();
  const env = makeEnv(db, {
    VALHALLA_BASE_URL: "https://routing.example.org",
    VALHALLA_FREE_PLAN_CONFIRMED: "true",
    VALHALLA_COMMERCIAL_USE_CONFIRMED: "true",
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
    if (calls === 1) {
      assert.equal(url, "https://routing.example.org/route");
      return new Response("unavailable",{status:503});
    }
    if (calls === 2) assert.match(url,/openrouteservice/);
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
  assert.equal(calls, 3); // ORS failed, Geoapify succeeded
  const q2 = await requestFareDistance(db, env, { owner: "p1", session: "sess1", from: [6.95, 126.21], to: [6.9568, 126.20755], vehicle: 2 }, now + 1000, fetcher);
  assert.equal(q2.meters, 1500);
  assert.equal(calls, 3); // Served from fare_distance_cache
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

test("Service credits, PayMongo verification, incentives, ride charges and reconciliation", async (t) => {
  const db = createDB();
  t.after(() => db.sqlite.close());
  const env = makeEnv(db, {
    MW_PRODUCTION_MODE: "true",
    PAYMONGO_WEBHOOK_SECRET: "synthetic-webhook-value",
  });
  const path = "/admin/placements";
  const token = (
    await api(env, { op: "unlock" }, { path, token: env.MW_ADMIN_KEY })
  ).data.token;
  const admin = (action, fields = {}) =>
    api(env, { op: "finance", action, ...fields }, { path, token });
  const report = () =>
    admin("report", {
      start: Date.now() - 86400000,
      end: Date.now() + 86400000,
      page: 0,
    });
  const settings = { rev: 0, rate: 10, pass: 5000, enabled: true };
  assert.equal((await report()).data.enabled, false);
  assert.equal((await admin("settings", settings)).status, 409);
  const signup = async (role, phone) =>
    (
      await api(env, {
        op: "signup",
        name: "Dana Smith",
        role,
        phone,
        password: "safe synthetic passphrase",
        v: 0,
      })
    ).data.token;
  const driver = await signup("driver", "09170000002"),
    passenger = await signup("passenger", "09170000003");
  const d = (op, q = {}) =>
    api(env, { role: "driver", op, ...q }, { token: driver });
  const p = (op, q = {}) =>
    api(env, { role: "passenger", op, ...q }, { token: passenger });
  const order = { method: "GCash", cents: 20000 };
  assert.equal((await d("buyCredit", order)).status, 409);
  assert.equal(
    (
      await api(
        env,
        { op: "finance", action: "report" },
        { path, token: driver },
      )
    ).status,
    403,
  );
  env.PAYMONGO_SECRET_KEY = "sk_live_mock_only";
  assert.equal((await admin("settings", settings)).status, 200);
  assert.equal((await admin("settings", settings)).status, 409);
  const row = db.sqlite
    .prepare("SELECT id,profile FROM accounts WHERE role='driver'")
    .get();
  const profile = JSON.parse(row.profile);
  const future = new Date(Date.now() + 30 * 86400000)
    .toISOString()
    .slice(0, 10);
  profile.check = {
    state: "approved",
    revision: 2,
    expires: Date.now() + 30 * 86400000,
    fields: { expiry: future, insuredUntil: future },
    vehicle: {
      type: "Car",
      make: "Toyota",
      model: "Vios",
      year: 2024,
      color: "Silver",
      seats: 4,
      number: "ABC 1234",
    },
    documents: [],
  };
  db.sqlite
    .prepare("UPDATE accounts SET profile=? WHERE id=?")
    .run(JSON.stringify(profile), row.id);
  assert.equal((await d("online", { zone: 0 })).status, 200);
  const ride = { a: 0, b: 1, v: 0, n: 1, method: "Cash" };
  assert.equal((await p("request", ride)).status, 409);
  let amount = 21000;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const channel =
      init.method === "POST"
        ? JSON.parse(init.body).data.attributes.payment_method_types[0]
        : url.split("_").at(-1);
    assert.ok(["gcash", "paymaya"].includes(channel));
    return Response.json({
      data: {
        id: "cs_" + channel,
        attributes: {
          livemode: true,
          checkout_url: "https://checkout.paymongo.com/cs_" + channel,
          payments: [
            {
              id: "pay_" + channel,
              attributes: {
                status: "paid",
                currency: "PHP",
                amount,
                fee: 200,
                livemode: true,
                source: { type: channel },
              },
            },
          ],
        },
      },
    });
  });
  const { session } = (await d("buyCredit", order)).data;
  assert.equal(session, "cs_gcash");
  assert.equal((await d("verifyCredit", { session })).status, 409);
  amount = 20000;
  assert.equal((await d("verifyCredit", { session })).data.paid, true);
  assert.equal((await d("verifyCredit", { session })).data.duplicate, true);
  const maya = await d("buyCredit", { ...order, method: "Maya" });
  assert.equal(maya.data.session, "cs_paymaya");
  const body = JSON.stringify({
    data: {
      id: "evt_mock",
      attributes: {
        type: "checkout_session.payment.paid",
        data: { id: maya.data.session },
      },
    },
  });
  const ts = Math.floor(Date.now() / 1000);
  const signature = await sign(env.PAYMONGO_WEBHOOK_SECRET, ts + "." + body);
  const notify = () =>
    worker.fetch(
      new Request(
        "https://matiwheels-pilot.pages.dev/api/v2/webhooks/payment",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Paymongo-Signature": "t=" + ts + ",li=" + signature,
          },
          body,
        },
      ),
      env,
      {},
    );
  assert.equal((await (await notify()).json()).paid, true);
  assert.equal((await (await notify()).json()).duplicate, true);
  const settle = async () => {
    const trip = (await p("request", ride)).data.trip;
    const id = trip.id;
    assert.equal((await d("accept", { id, s: 1 })).status, 200);
    for (const s of [2, 3, 4])
      assert.equal((await d("advance", { id, s })).status, 200);
    assert.equal((await p("offerPayment", { id })).status, 200);
    assert.equal((await d("confirmPayment", { id })).status, 200);
    assert.notEqual((await d("confirmPayment", { id })).status, 200);
    return trip;
  };
  const first = await settle();
  assert.equal(first.rate, 10);
  assert.equal((await d("subscribe", { cents: 5000 })).status, 200);
  assert.equal((await d("subscribe", { cents: 5000 })).status, 409);
  assert.equal((await settle()).rate, 0);
  const promo = {
    code: "FIRST",
    label: "First ride",
    kind: "Promo",
    ends: Date.now() + 86400000,
    quota: 2,
    cents: 500,
  };
  assert.equal((await admin("offer", promo)).status, 200);
  assert.equal((await d("redeem", { code: promo.code })).status, 200);
  assert.equal((await d("redeem", { code: promo.code })).status, 409);
  await signup("driver", "09170000004");
  const owner = db.sqlite
    .prepare("SELECT id FROM accounts WHERE role='driver' AND id<>?")
    .get(row.id).id;
  assert.equal(
    (
      await admin("offer", {
        ...promo,
        code: "FRIEND",
        kind: "Referral",
        owner,
      })
    ).status,
    200,
  );
  assert.equal((await d("redeem", { code: "FRIEND" })).status, 200);
  assert.equal(
    (await admin("offer", { ...promo, code: "STORE", kind: "Partner" })).status,
    200,
  );
  const receipt = { code: "STORE", cents: 500, ref: "AD-1234" };
  assert.equal((await admin("ad", receipt)).status, 200);
  assert.equal((await admin("ad", receipt)).status, 409);
  assert.equal(
    (await admin("expense", { code: "Fuel", ref: "INV-123", cents: 100 }))
      .status,
    200,
  );
  const match = { event: session, ref: "BANK-123", cents: 19800 };
  assert.equal((await admin("match", { ...match, cents: 20000 })).status, 409);
  assert.equal((await admin("match", match)).status, 200);
  assert.equal((await admin("match", match)).status, 409);
  const data = (await report()).data;
  assert.deepEqual(data.discrepancies, []);
  assert.equal(
    data.summary.reduce((sum, x) => sum + x.income, 0),
    5500 + first.fare * 10,
  );
  assert.equal(
    data.summary.reduce((sum, x) => sum + x.cost, 0),
    2000,
  );
  assert.equal(
    data.drivers.find((x) => x.id === row.id).balance,
    36000 - first.fare * 10,
  );
  assert.equal(data.offers.find((x) => x.code === "FIRST").used, 1);
  assert.equal(
    (await admin("settings", { ...settings, rev: data.rev, enabled: false }))
      .status,
    200,
  );
  assert.equal((await d("buyCredit", order)).status, 409);
});

import {points as dispatchStops} from "../cloud/ride-rules.js";
import {allocate} from "../cloud/dispatch.js";

async function dispatchFixture(t,vehicles){
  const db=createDB(),now=Date.now();
  const env=makeEnv(db,{MW_ROAD_FARES:"true",ORS_API_KEY:"synthetic-ors-key-test"});
  t.mock.method(globalThis,"fetch",async()=>new Response("",{status:503}));
  t.after(()=>db.sqlite.close());
  const users={};
  for(const [index,name] of ["p1","p2","p3",...Object.keys(vehicles)].entries()){
    const token=(index+1).toString(16).repeat(64);
    const role=vehicles[name]?"driver":"passenger";
    const profile={name,ref:name,vehicle:vehicles[name]===5?2:0,zone:0,online:true,seen:now,balance:50000,
      check:{state:"approved",expires:now+600000,vehicle:{seats:vehicles[name]||1,model:"Test"}}};
    db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,0)").run(name,role,name,"salt","verify",JSON.stringify(profile));
    db.sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run(await sign(env.MW_PEPPER,"session:"+token),name,now+600000);
    users[name]=async(op,args={},status=200)=>{
      const r=await api(env,{op,role,...args},{token});
      assert.ok([status].flat().includes(r.status),name+" "+op+" "+r.status+" "+JSON.stringify(r.data.error));
      return r.data;
    };
  }
  for(const v of [0,2]){
    // These synthetic road distances have passed the current selection policy.
    // Legacy unreviewed cache entries are rejected by the foundation regressions.
    const key="route-policy-1:"+dispatchStops[0].map(x=>x.toFixed(4)).join(",")+":1:"+v;
    db.sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)").run(key,"ors",5000,10,now+120000);
  }
  const book=async(user,fields,status=200)=>{
    const q={a:0,b:1,method:"Cash",...fields};
    const {priceQuote,groupPlan}=await user("fareQuote",{...q,consent:true});
    return user("request",{...q,priceQuote,groupPlan},status);
  };
  return {db,env,book,...users};
}

test("Group Ride reserves together, blocks early departure and settles one discounted invoice",async t=>{
  const {db,book,p1,p2,d1,d2}=await dispatchFixture(t,{d1:4,d2:4});
  const request={v:0,n:8};
  const state=await book(p1,request);
  assert.equal(state.trip.invoice.total,30400);
  assert.equal(state.trip.invoice.discount,1600);
  await p2("fareQuote",{...request,a:0,b:1,consent:true},409);
  const a=(await d1("get")).trip.id,b=(await d2("get")).trip.id;
  await d1("accept",{id:a});
  await d1("advance",{id:a,s:2},409);
  await d2("accept",{id:b});
  for(const [d,id] of [[d1,a],[d2,b]]){
    for(const s of [2,3,4])await d("advance",{id,s});
    await p1("offerPayment",{id});
    const closed=await d("confirmPayment",{id});
    assert.equal(closed.balance,49200);
  }
  const receipt=await p1("get");
  assert.equal(receipt.history.length,1);
  assert.equal(receipt.history[0].invoice.complete,true);
  assert.equal(receipt.history[0].fare,304);
  assert.equal(db.sqlite.prepare("SELECT sum(amount_cents) paid FROM payment_intents WHERE status='settled'").get().paid,30400);
  assert.equal(db.sqlite.prepare("SELECT sum(delta) cents FROM wallet WHERE reason='Group Ride discount credit'").get().cents,1600);
  const reconcile=readFileSync("cloud/reconcile.sql","utf8").split(";").find(sql=>sql.includes("incorrect_group_credits"));
  assert.equal(db.sqlite.prepare(reconcile).get().incorrect_group_credits,0);
  db.sqlite.exec("UPDATE wallet SET delta=delta-1 WHERE reason='Group Ride discount credit'");
  assert.equal(db.sqlite.prepare(reconcile).get().incorrect_group_credits,2);
});

test("Group rejection releases every reserved car without charging",async t=>{
  const {db,book,p1,d1,d2}=await dispatchFixture(t,{d1:4,d2:6});
  await book(p1,{v:0,n:10});
  await d1("accept",{id:(await d1("get")).trip.id});
  await d2("skip",{id:(await d2("get")).trip.id});
  assert.equal((await p1("get")).trip,undefined);
  assert.equal(db.sqlite.prepare("SELECT count(*) n FROM rides WHERE stage=7").get().n,2);
  assert.equal(db.sqlite.prepare("SELECT count(*) n FROM wallet").get().n,0);
});

test("Shared pedicab joins only compatible bookings, protects seats and settles separately",async t=>{
  const {book,p1,p2,p3,d1}=await dispatchFixture(t,{d1:5});
  const q={v:2,n:2,pedicab:"shared"};
  const a=(await book(p1,q)).trip.id;
  await d1("accept",{id:a});
  const b=(await book(p2,q)).trip.id;
  await book(p3,q,409);
  await book(p3,{...q,n:1,pedicab:"exclusive"},409);
  assert.equal((await p3("preview",{...q,n:1,a:0,b:2})).available,null);
  await d1("accept",{id:b});
  const id=(await d1("get")).trip.id;
  for(const s of [2,3])await d1("advance",{id,s});
  const joined=await d1("roadside",{id,delta:1,previous:0});
  assert.equal(joined.trip.occupied,5);
  await d1("roadside",{id,delta:1,previous:1},409);
  await d1("advance",{id,s:4});
  for(const [p,ride] of [[p1,a],[p2,b]]){
    const state=await p("get");
    assert.equal(state.trip.s,5);
    assert.equal(state.trip.manifest,undefined);
    await p("offerPayment",{id:ride});
    await d1("confirmPayment",{id:ride});
  }
  const exclusive=(await book(p3,{...q,n:1,pedicab:"exclusive"})).trip;
  assert.equal(exclusive.fare,130);
  await book(p2,q,409);
});

test("Group allocation optimizes available seats, rounds once and supports disabling the discount",()=>{
  for(let n=7;n<=24;n++){
    const plan=allocate(n,{4:6,6:4},{4:16013,6:19216},5);
    assert.equal(plan.cars.reduce((sum,c)=>sum+c.passengers,0),n);
    assert.ok(plan.cars.every(c=>c.passengers>0&&c.passengers<=c.size));
    assert.equal(plan.discount,Math.round(plan.gross*0.05));
  }
  assert.equal(allocate(8,{4:2,6:2},{4:16000,6:19200},0).total,32000);
  assert.throws(()=>allocate(8,{4:0,6:1},{4:16000,6:19200},5));
});

test("Super Admin sets the Group Ride rate and the platform funds it without reducing earnings",async t=>{
  const {db,env,book,p1,d1,d2}=await dispatchFixture(t,{d1:4,d2:4});
  const path="/admin/placements";
  const {token}=(await api(env,{op:"unlock"},{path,token:env.MW_ADMIN_KEY})).data;
  const settings={op:"finance",action:"settings",rev:0,rate:10,pass:0,enabled:false};
  assert.equal((await api(env,{...settings,groupPercent:110},{path,token})).status,409);
  assert.equal((await api(env,{...settings,groupPercent:7},{path,token})).status,200);
  db.sqlite.exec("UPDATE revenue_config SET enabled=1; UPDATE accounts SET profile=json_set(profile,'$.serviceCents',50000) WHERE role='driver'");
  const state=await book(p1,{v:0,n:8});
  assert.equal(state.trip.invoice.total,29760);
  const cars=[d1,d2],ids=[];
  for(const d of cars){
    const id=(await d("get")).trip.id;
    ids.push(id);
    await d("accept",{id});
  }
  for(const [i,d] of cars.entries()){
    const id=ids[i];
    for(const s of [2,3,4])await d("advance",{id,s});
    await p1("offerPayment",{id});
    const settled=await d("confirmPayment",{id});
    assert.equal(settled.service.cents,50000+1120-1600);
    assert.equal(settled.service.cents-50000+14880,14400);
  }
  assert.equal(db.sqlite.prepare("SELECT sum(cost) cost FROM revenue_entries").get().cost,2240);
  assert.equal(db.sqlite.prepare("SELECT sum(income) income FROM revenue_entries").get().income,3200);
});

test("Concurrent organizers cannot reserve the same cars or reuse a changed group quote",async t=>{
  const {db,p1,p2}=await dispatchFixture(t,{d1:4,d2:4});
  const q={v:0,a:0,b:1,n:8,method:"Cash",consent:true};
  const offers=await Promise.all([p1,p2].map(user=>user("fareQuote",q)));
  await p1("request",{...q,...offers[0],groupPlan:"changed"},409);
  assert.equal(db.sqlite.prepare("SELECT count(*) n FROM rides").get().n,0);
  const entries=await Promise.all([p1,p2].map((user,i)=>user("request",{...q,...offers[i]},[200,409])));
  assert.equal(entries.filter(r=>r.trip).length,1);
  assert.equal(db.sqlite.prepare("SELECT count(*) n FROM rides WHERE stage=1").get().n,2);
  assert.equal(db.sqlite.prepare("SELECT count(distinct p) n FROM rides WHERE stage=1").get().n,1);
});

test('push transport signs VAPID, encrypts capabilities and retries transient delivery failures',async t=>{
 const {drain,notify,proximity}=await import('../cloud/alerts.js')
 const db=createDB(),keyPair=async()=>crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 const vapid=await keyPair(),client=await keyPair()
 const pub=async k=>Buffer.from(await crypto.subtle.exportKey('raw',k.publicKey)).toString('base64url')
 const env=makeEnv(db,{VAPID_PUBLIC_KEY:await pub(vapid),VAPID_PRIVATE_KEY:(await crypto.subtle.exportKey('jwk',vapid.privateKey)).d})
 const token=(await api(env,{op:'signup',role:'passenger',phone:'09170000112',name:'Jane Rider',password:'synthetic rider passphrase'})).data.token
 const owner=db.sqlite.prepare('SELECT id FROM accounts').get().id
 const request=(op,fields={})=>api(env,{role:'passenger',op,...fields},{token})
 const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{p256dh:await pub(client),auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url')}}
 assert.equal((await request('alertRegister',{subscription:{...subscription,endpoint:'https://localhost/push'}})).status,409)
 const registration=await request('alertRegister',{subscription})
 assert.equal(registration.status,200)
 assert.ok(!db.sqlite.prepare('SELECT sealed FROM alert_devices').get().sealed.includes('googleapis'))
 const p={env,add:(sql,...args)=>db.sqlite.prepare(sql).run(...args)}
 const event=i=>notify(p,owner,'decision','test'+i,'Private ride','Pickup details')
 event(1);event(1)
 assert.equal((await request('alerts')).data.items.length,1)
 const sent=[],codes=[503,201,410]
 t.mock.method(globalThis,'fetch',async(url,options)=>{
 sent.push({url,options})
 return new Response('',{status:codes.shift()})
 })
 const job=()=>db.sqlite.prepare('SELECT * FROM alert_jobs ORDER BY rowid DESC LIMIT 1').get()
 await drain(env)
 assert.equal(job().state,'queued')
 assert.equal(sent.length,1)
 assert.match(sent[0].options.headers.get('Authorization'),/^vapid t=/)
 assert.equal(sent[0].options.headers.get('Content-Encoding'),'aes128gcm')
 assert.ok(!Buffer.from(sent[0].options.body).toString().includes('Pickup details'))
 await drain(env);assert.equal(sent.length,1)
 db.sqlite.exec('UPDATE alert_jobs SET due=0')
 await Promise.all([drain(env),drain(env)])
 assert.equal(sent.length,2)
 assert.equal(job().state,'accepted')
 const read=secret=>api(env,{op:'resolveTicket',secret,ticket:job().ticket})
 assert.equal((await read('f'.repeat(64))).status,410)
 assert.equal((await read(registration.data.secret)).data.title,'Private ride')
 assert.equal((await read(registration.data.secret)).status,410)
 await request('alertRead',{event:null})
 assert.equal((await request('alerts')).data.items[0].seen,1)
 await request('alertClear',{event:null})
 assert.equal((await request('alerts')).data.items.length,0)
 event(2);await drain(env)
 assert.equal(job().state,'gone')
 assert.equal((await request('alerts')).data.registered,false)
 const ride={p:owner,s:2,id:'ride1'},d={name:'Dana',check:{vehicle:{color:'Red',model:'Car'}}}
 const fix=(meters,seconds=15,time=Date.now(),accuracy=10)=>proximity(p,ride,d,{time,accuracy,routeProgress:{stage:2,meters,seconds,gap:5,fixTime:time}})
 assert.equal(fix(120,20,Date.now()-31000),undefined)
 assert.equal(fix(120,500),undefined)
 assert.equal(fix(490).level,1)
 assert.equal(fix(499),undefined)
 assert.equal(fix(195).level,2)
 assert.equal(fix(199),undefined)
 assert.equal(fix(19).level,3)
 assert.equal(fix(10),undefined)
})

test("Opt-in production push keeps paired matching and phone tests private",async t=>{
 const {db,env}=await dispatchFixture(t,{d1:4,d2:4});
 env.FCM_SERVICE_ACCOUNT="synthetic-only";
 const origin="https://matiwheels-pilot.pages.dev";
 const as=(role,index)=>(op,extra={})=>api(env,{role,op,...extra},{origin,token:String(index).repeat(64)});
 const rider=as("passenger",1), other=as("passenger",2), driver=as("driver",4), outside=as("driver",5);
 const sub={channel:"android",subscription:"x".repeat(90)};
 assert.equal((await driver("alertRegister",sub)).status,200);
 assert.equal((await driver("alertRemove")).status,200);
 db.sqlite.exec("INSERT INTO alert_pilot VALUES('passenger','p1'),('driver','d1')");
 assert.equal((await other("alerts")).data.deviceCheckEnabled,undefined);
 assert.equal((await outside("alertRegister",{...sub,subscription:"y".repeat(90)})).status,200);
 assert.equal((await outside("alertDeviceCheck")).status,403);
 assert.equal((await outside("park")).status,409);
 assert.equal((await other("get")).data.alertsAvailable,true);
 assert.equal((await rider("get")).data.alertsAvailable,true);
 assert.equal((await rider("alertPartnerCheck")).status,409);
 const route={v:0,a:0,b:1,n:1,method:"Cash"};
 const preview=await rider("preview",route);
 assert.equal(preview.data.choices.length,1);
 const ordinary=await other("preview",route);
 assert.equal(ordinary.data.choices.length,1);
 assert.notEqual(ordinary.data.available.ref,preview.data.available.ref);
 const registered=await driver("alertRegister",sub);
 assert.equal(registered.status,200);
 assert.equal((await rider("alertPartnerCheck",{target:"d2"})).status,200);
 assert.equal((await rider("alertPartnerCheck")).status,429);
 assert.equal((await other("alertPartnerCheck")).status,403);
 assert.equal((await driver("alerts")).data.items[0].kind,"partnerCheck");
 assert.equal((await driver("alertDeviceCheck",{channel:"android"})).status,200);
 assert.equal((await driver("alertDeviceCheck",{channel:"android"})).status,429);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM alert_jobs").get().n,2);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM alerts WHERE owner!='d1'").get().n,0);
 for (const name of ["rides","wallet","payment_intents"])
   assert.equal(db.sqlite.prepare("SELECT count(*) n FROM "+name).get().n,0);
 const ticket=db.sqlite.prepare("SELECT ticket FROM alert_jobs ORDER BY due LIMIT 1").get().ticket;
 const read=()=>api(env,{op:"resolveTicket",ticket,secret:registered.data.secret},{origin});
 db.sqlite.exec("DELETE FROM alert_pilot WHERE role='driver'");
 assert.equal((await read()).status,410);
 assert.equal((await rider("preview",route)).data.choices.length,0);
 db.sqlite.exec("INSERT INTO alert_pilot VALUES('driver','d1')");
 assert.equal((await read()).status,200);
 assert.equal((await read()).status,410);
 const quote=await rider("fareQuote",{...route,consent:true});
 assert.equal(quote.status,200,JSON.stringify(quote.data.error));
 const booking=await rider("request",{...route,priceQuote:quote.data.priceQuote});
 assert.equal(booking.status,200);
 assert.equal(db.sqlite.prepare("SELECT d FROM rides").get().d,"d1");
 await driver("skip",{id:booking.data.trip.id});
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM rides WHERE stage<6").get().n,0);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM alerts WHERE owner='d2'").get().n,0);
});

test("Official app host keeps driver review and excludes admin and payment callbacks", async t => {
  const origin = "https://app.matiwheels.com";
  const {env} = await dispatchFixture(t,{d1:4,d2:4});
  const {default:official}=await import('../out/official/_worker.js');
  assert.equal((await worker.fetch(new Request(origin+'/api/pilot'),env,{})).status,403);
  const {DB,MW_MEDIA,MW_ADMIN_KEY,MW_PEPPER,...rest}=env;
  DB.sqlite.exec(readFileSync('cloud/official-identity.sql','utf8'));
  const bindings={...rest,OFFICIAL_DB:DB,OFFICIAL_MEDIA:MW_MEDIA,OFFICIAL_PEPPER:MW_PEPPER,
    OFFICIAL_ADMIN_KEY:MW_ADMIN_KEY,MW_PRODUCTION_MODE:'true'};
  for (const path of ["/admin","/admin/","/admin/placements","/api/v2/webhooks/payment"]) {
    const response = await official.fetch(new Request(origin+path),bindings,{});
    assert.equal(response.status,404);
  }
  const routes = JSON.parse(readFileSync("out/official/_routes.json","utf8"));
  assert.ok(routes.include.includes("/admin*"));
  const result = await api(bindings,{role:"driver",op:"get"},{handler:official,path:"/api/app",origin,token:"4".repeat(64)});
  assert.equal(result.status,200);
  assert.equal(result.data.publicReview,true);
});

test("Official account recovery requires a valid single-use code and revokes sessions",async t=>{
 const origin="https://app.matiwheels.com";
 const {env:{DB,MW_MEDIA,MW_ADMIN_KEY,MW_PEPPER}}=await dispatchFixture(t,{d1:4,d2:4});
 const {default:handler}=await import('../out/official/_worker.js');
 for(const name of ['identity','recovery']) DB.sqlite.exec(readFileSync('cloud/official-'+name+'.sql','utf8'));
 const env={OFFICIAL_DB:DB,OFFICIAL_MEDIA:MW_MEDIA,OFFICIAL_PEPPER:MW_PEPPER,OFFICIAL_ADMIN_KEY:MW_ADMIN_KEY,MW_PRODUCTION_MODE:'true'};
 const base={phone:'09998887761',role:'passenger',password:'synthetic test recovery one'};
 const post=(op,data={},token='')=>api(env,{...base,op,...data},{handler,path:'/api/app',origin,token});
 const signup=await post('signup',{name:'Test Member'});
 assert.equal(signup.status,200);
 assert.equal((await post('createRecovery',{password:'wrong test passphrase'})).status,401);
 const initial=await post('createRecovery');
 assert.match(initial.data.code,/^[a-f0-9]{64}$/);
 const {data:{code}}=await post('createRecovery');
 const replacement={password:'synthetic replacement password',code};
 assert.equal((await post('resetPassword',{...replacement,code:initial.data.code})).status,401);
 assert.equal((await post('resetPassword',{...replacement,role:'driver'})).status,401);
 assert.equal((await post('resetPassword',replacement)).status,200);
 assert.equal((await post('resetPassword',replacement)).status,401);
 assert.equal((await post('get',{},signup.data.token)).status,401);
 assert.equal((await post('signin',{role:'auto'})).status,401);
 assert.equal((await post('signin',{password:replacement.password,role:'auto'})).data.role,'passenger');
})


test('Separate compiled environments reject each other’s sessions and enforce 30-day renewal and revocation',async t=>{
 const {default:handler}=await import('../out/official/_worker.js');

  const origin='https://app.matiwheels.com';
  const DB=createDB(),pilot=createDB();
  for(const db of [DB,pilot])db.sqlite.exec(readFileSync('cloud/migrations/0009-locations-nav.sql','utf8'));
  for(const name of ['identity','recovery'])DB.sqlite.exec(readFileSync('cloud/official-'+name+'.sql','utf8'));
  const env={OFFICIAL_DB:DB,OFFICIAL_MEDIA:'x'.repeat(32),OFFICIAL_PEPPER:'y'.repeat(32),OFFICIAL_ADMIN_KEY:'z'.repeat(32),MW_PRODUCTION_MODE:'true'};
  const post=(body,token='')=>api(env,body,{path:'/api/app',handler,origin,token});
  const count=db=>db.sqlite.prepare('select count(*) as n from accounts').get().n;
  for(const role of ['passenger','driver']){
   const auth={role,phone:role==='driver'?'09990001112':'09990001111',password:'synthetic local password 12345'};
   const signup={...auth,op:'signup',name:'Local Test',registration:'launch',v:2};
   const old=await api(makeEnv(pilot),signup);
   assert.equal(old.status,200);
   assert.equal((await post({op:'get',role},old.data.token)).status,401);
   assert.equal((await post({...auth,role:'auto',op:'signin'})).status,401);
   const s=await post(signup);assert.equal(s.status,200);
   assert.equal((await api(makeEnv(pilot),{role,op:'get'},{token:s.data.token})).status,401);
   const state=await post({role,op:'get'},s.data.token);
   assert.equal(state.status,200);assert.equal(state.data.role,role);
   if(role==='driver'){
    assert(!state.data.approved);
    assert.notEqual((await post({role,op:'online'},s.data.token)).status,200);
   }
   for(const op of ['request','confirmPayment','offerPayment','finance','buyCredit','subscribe'])assert.equal((await post({role,op},s.data.token)).status,403);
   const login=await post({...auth,op:'signin',role:'auto',remember:true,browserSession:true,trustedDays:30});
   assert.equal(login.data.role,role);assert.match(login.data.token,/^mwp\./);
   assert.equal((await post({op:'get',role},login.data.token)).status,401);
  }
  assert.equal(count(DB),2);assert.equal(count(pilot),2);
  const send=async(q,token,cookie)=>{
   const headers={'Content-Type':'application/json',Origin:origin};
   if(token) headers.Authorization='Bearer '+token;
   if(cookie)headers.Cookie=cookie;
   return handler.fetch(new Request(origin+'/api/app',{method:'POST',headers,body:JSON.stringify(q)}),env,{});
  };
  for(const role of ['passenger','driver']){
   const res=await send({role:'auto',phone:role==='driver'?'09990001112':'09990001111',password:'synthetic local password 12345',op:'signin',remember:true,browserSession:true,trustedDays:30});
   const {token}=await res.json(), cookie=res.headers.get('set-cookie');
   assert.equal(res.status,200);
   assert(cookie.includes('HttpOnly')&&cookie.includes('Secure')&&cookie.includes('Max-Age=2592000'));
   const pair=cookie.split(';')[0];
   const prev=Date.now;
   try{
    const future=prev()+3*86400000;
    Date.now=()=>future;
    const renew=await send({role,op:'get',renewTrusted:true},token,pair);
    assert.equal(renew.status,200);
    assert(renew.headers.get('set-cookie')?.includes('Max-Age=2592000'));
    assert.equal((await send({role,op:'logoutAll'},token,pair)).status,200);
    assert.equal((await send({role,op:'get',renewTrusted:true},token,pair)).status,401);
   }finally{Date.now=prev}
  }
  DB.sqlite.close();pilot.sqlite.close();
})

test("Controlled official booking uses test credits once and never settles money",async t=>{
 const {db,env:{MW_MEDIA,MW_ADMIN_KEY,MW_PEPPER,...base}}=await dispatchFixture(t,{d1:4});
 const {default:handler}=await import('../out/official/_worker.js');
 db.sqlite.exec(readFileSync('cloud/official-identity.sql','utf8'));
 const env={OFFICIAL_DB:db,OFFICIAL_MEDIA:MW_MEDIA,OFFICIAL_PEPPER:MW_PEPPER,
   OFFICIAL_ADMIN_KEY:MW_ADMIN_KEY,MW_PRODUCTION_MODE:'true',ORS_API_KEY:base.ORS_API_KEY,MW_ENABLE_FARE_CACHE:'true'};
 const call=async(index,op,args={},status=200)=>{
   const r=await api(env,{role:index===4?'driver':'passenger',op,...args},
     {handler,path:'/api/app',origin:'https://app.matiwheels.com',token:String(index).repeat(64)});
   assert.equal(r.status,status,op+" "+r.data.error);
   return r.data;
 };
 const reset=()=>db.sqlite.exec("UPDATE accounts SET profile=json_set(profile,'$.balance',0) WHERE id='d1'");
 reset();
 for(let i=0;i<2;i++)assert.equal((await call(4,'get')).balance,50000);
 assert.equal((await call(1,'get')).controlledBooking,true);
 for(const op of ['request','offerPayment','confirmPayment','buyCredit'])await call(1,op,{},403);
 const q={a:0,b:1,v:0,n:1,carSeats:4,method:'Test',consent:true};
 for(const method of ['Cash','GCash','QRPh','Maya'])await call(1,'requestTestRide',{...q,method},403);
 const {priceQuote}=await call(1,'fareQuote',q);
 const first=await call(1,'requestTestRide',{...q,priceQuote});
 await call(1,'cancel',{id:first.trip.id,s:1});
 assert.equal((await call(4,'get')).balance,50000);
 const {trip}=await call(1,'requestTestRide',{...q,priceQuote});
 assert.equal(trip.testRide,true);
 const id=trip.id,matchingFix={pos:dispatchStops[0],accuracy:9,time:Date.now()};
 await call(4,'accept',{id,matchingFix:{...matchingFix,accuracy:80}},409);
 await call(4,'accept',{id,matchingFix});
 for(const s of [2,3,4])await call(4,'advance',{id,s});
 await call(4,'advance',{id,s:4},409);
 const h=(await call(1,'get')).history[0];
 assert.equal(h.s,6);
 assert.equal(h.testRide,true);
 assert.equal(h.receipt.amountPaidCents,0);
 assert.equal((await call(4,'get')).balance,48400);
 db.sqlite.exec("UPDATE accounts SET profile=json_set(profile,'$.check.state','pending'),rev=rev+1 WHERE id='d1'");
 const pending=await call(1,'requestTestRide',{...q,priceQuote});
 assert.equal(pending.trip.search.waiting,true);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM rides WHERE stage<6").get().n,0);
 db.sqlite.exec("UPDATE accounts SET profile=json_set(profile,'$.check.state','approved'),rev=rev+1 WHERE id='d1'");
 for(const table of ['payment_intents','revenue_entries'])assert.equal(db.sqlite.prepare('SELECT count(*) n FROM '+table).get().n,0);
 reset();
 assert.equal((await call(4,'get')).balance,0);
});
