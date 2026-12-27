import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import worker from "../out/pages/_worker.js";
if (typeof crypto.subtle.timingSafeEqual !== "function") {
  crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(a, b);
}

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

function assertCleanReconcile(sqlite) {
  const reconcile = readFileSync("cloud/reconcile.sql", "utf8");
  for (const stmt of reconcile.split(";").map((s) => s.trim()).filter(Boolean)) {
    const rows = sqlite.prepare(stmt).all();
    if (/^PRAGMA\s+foreign_key_check/i.test(stmt)) {
      assert.equal(rows.length, 0, "foreign_key_check must have 0 violations");
      continue;
    }
    for (const row of rows) {
      for (const [k, v] of Object.entries(row)) {
        if (/incorrect|invalid|orphan|missing|mismatched/.test(k)) {
          assert.equal(v, 0, `reconcile.sql ${k} must be 0, got ${v}`);
        }
      }
    }
  }
}

async function seedDriverAndPassenger(db, env, { driverPhone = "09171110001", passengerPhone = "09172220002", password = "safe synthetic passphrase 1" } = {}) {
  const dSignup = await api(env, { op: "signup", role: "driver", name: "Marco Driver", phone: driverPhone, password, v: 0 });
  assert.equal(dSignup.status, 200);
  const pSignup = await api(env, { op: "signup", role: "passenger", name: "Lina Rider", phone: passengerPhone, password });
  assert.equal(pSignup.status, 200);
  const dRow = db.sqlite.prepare("SELECT id,profile FROM accounts WHERE role='driver' ORDER BY rowid DESC LIMIT 1").get();
  const pRow = db.sqlite.prepare("SELECT id FROM accounts WHERE role='passenger' ORDER BY rowid DESC LIMIT 1").get();
  const dProfile = JSON.parse(dRow.profile);
  dProfile.check = {
    state: "approved",
    revision: 2,
    expires: Date.now() + 60 * 86400000,
    vehicle: { type: "Car", make: "Toyota", model: "Vios", year: 2024, color: "Silver", seats: 4, number: "MAT 1234" },
  };
  db.sqlite.prepare("UPDATE accounts SET profile=? WHERE id=?").run(JSON.stringify(dProfile), dRow.id);
  const on = await api(env, { op: "online", role: "driver", zone: 0 }, { token: dSignup.data.token });
  assert.equal(on.status, 200);
  const adminToken = (await api(env, { op: "unlock" }, { path: "/admin/placements", token: env.MW_ADMIN_KEY })).data.token;
  return {
    dId: dRow.id,
    pId: pRow.id,
    dToken: dSignup.data.token,
    pToken: pSignup.data.token,
    adminToken,
    password,
    d: (op, q = {}) => api(env, { op, role: "driver", ...q }, { token: dSignup.data.token }),
    p: (op, q = {}) => api(env, { op, role: "passenger", ...q }, { token: pSignup.data.token }),
    admin: (op, q = {}) => api(env, { op, ...q }, { path: "/admin/placements", token: adminToken }),
  };
}

test("Super Admin resolveRide force-cancels stuck stage 4 trips and unlocks both accounts cleanly", async () => {
  const db = createDB();
  const env = makeEnv(db);
  const { dId, pId, d, p, admin } = await seedDriverAndPassenger(db, env);

  const booked = await p("request", { a: 0, b: 1, v: 0, n: 1, method: "Cash" });
  assert.equal(booked.status, 200);
  const rideId = booked.data.trip.id;
  assert.equal((await d("accept", { id: rideId, s: 1 })).status, 200);
  for (const s of [2, 3]) assert.equal((await d("advance", { id: rideId, s })).status, 200);

  // Stage 4 (On trip) with live GPS sharing active
  const sid = "a".repeat(32);
  assert.equal((await d("liveStart", { id: rideId, sid })).status, 200);
  assert.equal((await d("liveFix", { id: rideId, sid, pos: [6.9501, 126.2171], accuracy: 10, time: Date.now() })).status, 200);

  const before = await admin("list");
  const active = before.data.rides.find((r) => r.id === rideId);
  assert.equal(active.s, 4);

  // Regular cancelRide refuses stage 4; resolveRide refuses settle on stage 4 and short notes
  assert.equal((await admin("cancelRide", { id: rideId, rev: active.rev, note: "Driver phone died" })).status, 409);
  assert.equal((await admin("resolveRide", { id: rideId, rev: active.rev, outcome: "settle", note: "Cannot settle stage 4" })).status, 409);
  assert.equal((await admin("resolveRide", { id: rideId, rev: active.rev, outcome: "cancel", note: "no" })).status, 409);

  // Force-cancel stage 4 succeeds, unlocks both accounts, strips live GPS, notifies both parties, and audits
  const resolved = await admin("resolveRide", {
    id: rideId,
    rev: active.rev,
    outcome: "cancel",
    note: "Driver phone lost power mid-trip",
  });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.data.rides.length, 0);
  const closedRow = db.sqlite.prepare("SELECT stage,data FROM rides WHERE id=?").get(rideId);
  assert.equal(closedRow.stage, 7);
  const closedData = JSON.parse(closedRow.data);
  assert.equal(closedData.live, undefined);
  assert.equal(closedData.sid, undefined);

  const auditRow = db.sqlite.prepare("SELECT action,target,detail FROM audit WHERE action='resolveRide' AND target=?").get(rideId);
  assert.ok(auditRow);
  assert.equal(JSON.parse(auditRow.detail).outcome, "cancel");
  assert.equal(JSON.parse(auditRow.detail).stage, 4);

  // Both accounts are unlocked: passenger has no active trip and alerts exist for both
  assert.equal((await p("get")).data.trip, undefined);
  assert.equal((await d("get")).data.trip, undefined);
  const cancelAlerts = db.sqlite.prepare("SELECT owner,title FROM alerts WHERE kind='cancel' AND target=?").all(rideId);
  assert.deepEqual(cancelAlerts.map((a) => a.owner).sort(), [dId, pId].sort());
  assertCleanReconcile(db.sqlite);
  db.sqlite.close();
});

test("Super Admin resolveRide force-completes stuck stage 5 rides and alerts use live wording", async () => {
  const db = createDB();
  const env = makeEnv(db);
  const { dId, pId, d, p, admin } = await seedDriverAndPassenger(db, env);

  const booked = await p("request", { a: 0, b: 1, v: 0, n: 1, method: "Cash" });
  const rideId = booked.data.trip.id;
  assert.equal((await d("accept", { id: rideId, s: 1 })).status, 200);
  for (const s of [2, 3, 4]) assert.equal((await d("advance", { id: rideId, s })).status, 200);

  // Regular (non-testRide) stage 5 notification says "Trip finished", not "Test trip finished"
  const stage5Alert = db.sqlite.prepare("SELECT title FROM alerts WHERE owner=? AND target=? AND stage=5").get(pId, rideId);
  assert.equal(stage5Alert.title, "Trip finished");

  const active = (await admin("list")).data.rides.find((r) => r.id === rideId);
  assert.equal(active.s, 5);

  // Force-complete settles commission, payment_intent, receipt, and unlocks both accounts
  const settled = await admin("resolveRide", {
    id: rideId,
    rev: active.rev,
    outcome: "settle",
    note: "Passenger paid cash and lost signal before tapping confirm",
  });
  assert.equal(settled.status, 200);
  assert.equal(settled.data.rides.length, 0);

  const stage6Alert = db.sqlite.prepare("SELECT title FROM alerts WHERE owner=? AND target=? AND stage=6").get(pId, rideId);
  assert.equal(stage6Alert.title, "Payment confirmed");

  const pi = db.sqlite.prepare("SELECT status FROM payment_intents WHERE ride=?").get(rideId);
  assert.equal(pi.status, "settled");
  assertCleanReconcile(db.sqlite);
  db.sqlite.close();
});

test("reconcile.sql accepts official controlled test-ride wallet events with zero false positives", () => {
  const db = createDB();
  const now = Date.now();
  db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,0)")
    .run("p-test", "passenger", "09170000010", "s", "v", JSON.stringify({ name: "Test Rider" }));
  db.sqlite.prepare("INSERT INTO accounts VALUES(?,?,?,?,?,?,0)")
    .run("d-test", "driver", "09170000011", "s", "v", JSON.stringify({ name: "Test Driver", balance: 49500 }));
  db.sqlite.prepare("INSERT INTO wallet VALUES(?,?,?,?,?,?)")
    .run("open-1", "d-test", now - 2000, "Opening test credits", 50000, 50000);
  db.sqlite.prepare("INSERT INTO wallet VALUES(?,?,?,?,?,?)")
    .run("test-ride-r1", "d-test", now - 1000, "Test ride commission", -500, 49500);
  db.sqlite.prepare("INSERT INTO rides(id,p,d,stage,stamp,data,rev) VALUES(?,?,?,?,?,?,1)")
    .run("r1", "p-test", "d-test", 6, now - 1000, JSON.stringify({ fare: 50, rate: 10, feeCents: 500, testRide: true, method: "Test" }));

  assertCleanReconcile(db.sqlite);

  // Deliberately corrupting commission delta is still caught
  db.sqlite.prepare("UPDATE wallet SET delta=-400 WHERE event='test-ride-r1'").run();
  const reconcile = readFileSync("cloud/reconcile.sql", "utf8");
  const commQuery = reconcile.split(";").find((s) => s.includes("incorrect_commissions"));
  assert.equal(db.sqlite.prepare(commQuery).get().incorrect_commissions, 1);
  db.sqlite.close();
});

test("Self-service deleteAccount blocks active rides, erases PII atomically, frees phone, and stays reconciled", async () => {
  const db = createDB();
  const env = makeEnv(db);
  const { dId, pId, d, p, admin, password } = await seedDriverAndPassenger(db, env, {
    driverPhone: "09175550001",
    passengerPhone: "09175550002",
  });

  // Seed linked PII artifacts (media photo, driver review, email, passkey, favorite link, login activity)
  const now = Date.now();
  const dProfile = JSON.parse(db.sqlite.prepare("SELECT profile FROM accounts WHERE id=?").get(dId).profile);
  dProfile.photoTag = "photo-tag-1";
  db.sqlite.prepare("UPDATE accounts SET profile=? WHERE id=?").run(JSON.stringify(dProfile), dId);
  db.sqlite.prepare("INSERT INTO media(driver,tag,ciphertext) VALUES(?,?,?)").run(dId, "photo-tag-1", "encrypted-photo");
  db.sqlite.prepare("INSERT INTO driver_reviews(driver,revision,plate_key,body_key,sealed,deadline) VALUES(?,2,'plate-k','body-k','sealed-docs',?)").run(dId, now + 86400000);
  db.sqlite.prepare("INSERT INTO account_emails(owner,email_hash,email_encrypted,masked_email,verified,updated_at) VALUES(?,?,?,?,1,?)").run(pId, "ehash1", "enc1", "l***@example.com", now);
  db.sqlite.prepare("INSERT INTO passkeys(id,owner,role,public_key_jwk,alg,sign_count,label,created_at) VALUES(?,?,?,?,?,?,?,?)").run("pk-1", pId, "passenger", "{}", -7, 0, "Phone", now);

  // Complete one historical ride so both accounts have rides + wallet + links history
  const r1 = await p("request", { a: 0, b: 1, v: 0, n: 1, method: "Cash" });
  const ride1Id = r1.data.trip.id;
  await d("accept", { id: ride1Id, s: 1 });
  for (const s of [2, 3, 4]) await d("advance", { id: ride1Id, s });
  await p("offerPayment", { id: ride1Id });
  await d("confirmPayment", { id: ride1Id });

  // Start a second active ride -> deletion must be blocked while ride is open
  const r2 = await p("request", { a: 0, b: 1, v: 0, n: 1, method: "Cash" });
  const ride2Id = r2.data.trip.id;
  assert.equal((await p("deleteAccount", { currentPassword: password, confirm: "DELETE" })).status, 409);
  assert.equal((await d("deleteAccount", { currentPassword: password, confirm: "DELETE" })).status, 409);

  // Cancel active ride, then test validation failures
  assert.equal((await p("cancel", { id: ride2Id, s: 1 })).status, 200);
  assert.equal((await p("deleteAccount", { currentPassword: password, confirm: "NOPE" })).status, 400);
  assert.equal((await p("deleteAccount", { currentPassword: "wrong synthetic password", confirm: "DELETE" })).status, 401);

  // Delete passenger and driver accounts cleanly
  const pDel = await p("deleteAccount", { currentPassword: password, confirm: "DELETE" });
  assert.equal(pDel.status, 200);
  assert.equal(pDel.data.deleted, true);

  const dDel = await d("deleteAccount", { currentPassword: password, confirm: "DELETE" });
  assert.equal(dDel.status, 200);
  assert.equal(dDel.data.deleted, true);

  // Old sessions immediately rejected
  assert.equal((await p("get")).status, 401);
  assert.equal((await d("get")).status, 401);

  // All PII and credential tables erased
  for (const [table, col, owner] of [
    ["sessions", "owner", pId],
    ["sessions", "owner", dId],
    ["account_emails", "owner", pId],
    ["passkeys", "owner", pId],
    ["media", "driver", dId],
    ["driver_reviews", "driver", dId],
    ["links", "p", pId],
    ["alerts", "owner", pId],
    ["alert_devices", "owner", dId],
    ["login_activity", "owner", pId],
  ]) {
    assert.equal(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${col}=?`).get(owner).n, 0, `${table} must be empty for deleted account`);
  }

  // Accounts rows are anonymized tombstones with phone freed and verifier wiped
  const dAcct = db.sqlite.prepare("SELECT phone,salt,verifier,profile,rev FROM accounts WHERE id=?").get(dId);
  assert.equal(dAcct.phone, "deleted:" + dId);
  assert.equal(dAcct.salt, "");
  assert.equal(dAcct.verifier, "");
  const dTomb = JSON.parse(dAcct.profile);
  assert.equal(dTomb.name, "Deleted account");
  assert.equal(dTomb.deleted, true);
  assert.equal(dTomb.disabled, true);
  assert.equal(dTomb.maskedPhone, undefined);
  assert.equal(dTomb.photoTag, undefined);

  // Super Admin report hides deleted tombstones from active lists & counts and refuses reactivation
  const rep = await admin("list");
  assert.equal(rep.data.counts.drivers, 0);
  assert.equal(rep.data.counts.passengers, 0);
  assert.equal(rep.data.drivers.length, 0);
  assert.equal(rep.data.accounts.length, 0);
  assert.equal((await admin("enable", { id: dId, rev: dAcct.rev, note: "Attempt reactivate" })).status, 409);

  // Original phone numbers can be re-registered cleanly as brand-new accounts
  const reSignup = await api(env, { op: "signup", role: "passenger", name: "Fresh Rider", phone: "09175550002", password: "brand new passphrase 2026" });
  assert.equal(reSignup.status, 200);

  // All accounting, balance, photo, and foreign-key invariants stay 100% clean
  assertCleanReconcile(db.sqlite);
  db.sqlite.close();
});

test("Client UI wires Delete Account card, deep links, and Super Admin stuck-ride buttons", () => {
  const secUi = readFileSync("web/security-ui.js", "utf8");
  assert.ok(secUi.includes("deleteAccountCard") && secUi.includes("deleteAccountDetails"));
  assert.ok(secUi.includes("op: 'deleteAccount'"));
  assert.ok(secUi.includes("focusSection === 'delete-account'"));

  const journey = readFileSync("web/journey.js", "utf8");
  assert.ok(journey.includes("onAccountDeleted:()=>logout('?login=1&deleted=1')"));

  const pilot = readFileSync("web/pilot.js", "utf8");
  assert.ok(pilot.includes("delete-account") && pilot.includes("deleted"));

  const adminJs = readFileSync("cloud/admin.js", "utf8");
  assert.ok(adminJs.includes("Force-cancel ride") && adminJs.includes("Force-complete ride") && adminJs.includes('"resolveRide"'));
});
