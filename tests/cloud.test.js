import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { discoveryPolicy, monthlyPerformance, recordCompletedRating } from "../cloud/discovery.js";

const DAY = 86400000;
const now = 1800000000000;
const timeline = (reviews) => reviews.map(([days, stars]) => [now - days * DAY, stars]);

test("Monthly recognition requires a full maintained month of verified ratings", () => {
  const qualified = timeline([[40, 5], [38, 5], [35, 5], [20, 5], [10, 5], [5, 5]]);
  const result = monthlyPerformance({ ratingTimeline: qualified }, now);
  assert.equal(result.monthlyTopRated, true);
  assert.equal(result.monthlyVotes, 3);
  assert.equal(result.monthlyRating, 5);
  assert.equal(result.monthlySince, now - 30 * DAY);
  // Lifetime totals, unknown legacy dates and a newly earned average prove no streak.
  for (const driver of [
    { votes: 300, sum: 1500 },
    { ratingTimeline: timeline([[2, 5], [1, 5], [0, 5]]) },
    { ratingTimeline: timeline([[40, 5], [38, 5], [35, 5]]) },
    { ratingTimeline: [...qualified, [now - 7 * DAY, 1]] },
    { ratingTimeline: [...qualified, [now + DAY, 5]] },
    { ratingTimeline: [...qualified, [now + DAY, 5]], ratingHistoryIncompleteUntil: now + DAY },
    { ratingTimeline: [...qualified, [now, 6]] },
  ]) assert.equal(monthlyPerformance(driver, now).monthlyTopRated, false);
  // A dip earlier in the month cannot be hidden by a recovered current average.
  const recovery = timeline([[40, 5], [38, 5], [35, 5], [25, 1],
    ...Array.from({ length: 20 }, (_, i) => [20 - i / 2, 5])]);
  assert.ok(monthlyPerformance({ ratingTimeline: recovery }, now).monthlyRating >= 4.8);
  assert.equal(monthlyPerformance({ ratingTimeline: recovery }, now).monthlyTopRated, false);
  // Expiry can cause a gap even if every submitted score is five stars.
  const gap = timeline([[40, 5], [38, 5], [35, 5], [1, 5], [1, 5], [0, 5]]);
  assert.equal(monthlyPerformance({ ratingTimeline: gap }, now).monthlyTopRated, false);
});

test("Rating evidence is bounded and truncation cannot award a monthly badge", () => {
  const driver = { ratingTimeline: timeline([[70, 5], [40, 5]]) };
  recordCompletedRating(driver, 4, now);
  assert.deepEqual(driver.ratingTimeline, [[now - 40 * DAY, 5], [now, 4]]);
  assert.throws(() => recordCompletedRating(driver, 6, now));
  const busy = { ratingTimeline: Array.from({ length: 2048 }, (_, i) => [now - 40 * DAY + i, 5]) };
  recordCompletedRating(busy, 5, now);
  assert.equal(busy.ratingTimeline.length, 2048);
  assert.ok(busy.ratingHistoryIncompleteUntil > now);
  assert.equal(monthlyPerformance(busy, now).monthlyTopRated, false);
});

const random = () => randomBytes(32).toString("hex");
const bindings = {
  MW_ADMIN_KEY: random(),
  MW_PEPPER: random(),
  MW_MEDIA: random(),
};
const password = random(),
  driver = "driver",
  passenger = "passenger";
const route = { a: 0, b: 1, v: 0, n: 1, method: "Maya" };
const application = {
  first: "Mika",
  last: "Reyes",
  birth: "1990-02-01",
  phone: "0123",
  email: "m@example.test",
  address: "Test Street",
  contact: "Test",
  emergency: "0123",
  license: "ABC123",
  category: "Professional",
  expiry: "2099-02-28",
  type: "Car",
  make: "Toyota",
  model: "Vios",
  year: "2024",
  color: "Blue",
  number: "ABC 000",
  seats: "4",
  ownership: "Owned",
  receipt: "OR123",
  registration: "CR123",
  insurance: "AB123",
  insuredUntil: "2099-02-28",
};
test("Preview aliases cannot access the pilot database", async () => {
  const { default: worker } = await import("../out/pages/_worker.js");
  for (const path of ["/api/pilot", "/api/pilot/photo", "/admin/placements"]) {
    const request = new Request("https://preview.matiwheels-pilot.pages.dev" + path, {method:"POST"});
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 403);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
  }
});

test("Pages Worker and persistent D1", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mw-"));
  let mf, db, admin;
  async function start() {
    mf = new Miniflare({
      ...convertV4MiniflareOptions({
        cf: false,
        modules: true,
        scriptPath: "out/pages/_worker.js",
        compatibilityDate: "2026-06-01",
        d1Databases: ["DB"],
        bindings,
      }),
      resourcePersistencePath: dir,
    });
    db = await mf.getD1Database("DB");
  }
  t.after(async () => {
    await mf?.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  await start();
  const sql = await readFile("cloud/migrations/0001.sql", "utf8");
  for (const query of sql.replace(/^--.*$/gm, "").split(";"))
    if (query.trim()) await db.prepare(query).run();
  async function api(token, role, op, fields = {}, status = 200) {
    const body = JSON.stringify({ role, op, ...fields });
    const path = role === "admin" ? "/admin/placements" : "/api/pilot";
    const res = await mf.dispatchFetch("https://example.test" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(body)),
        Authorization: "Bearer " + token,
      },
      body,
    });
    const data = await res.json();
    if (status === 0) return res.status;
    assert.equal(
      res.status,
      status,
      op + " " + JSON.stringify(data.error) + " " + res.status,
    );
    return data;
  }
  const owner = (...args) => api(admin, "admin", ...args);
  const signup = async (role, i) =>
    (
      await api("", role, "signup", {
        phone: "0900000000" + i,
        name: "Test " + i,
        password,
        v: 0,
      })
    ).token;
  const dk = await signup(driver, 1),
    pk = await signup(passenger, 2),
    other = await signup(passenger, 3);
  const d = (...args) => api(dk, driver, ...args);
  let driverId, target, ride, who;
  const p = (...args) => api(who, passenger, ...args);
  const race = async (jobs) => {
    const codes = await Promise.all(jobs);
    assert.deepEqual(codes.sort(), [200, ...jobs.slice(1).map(() => 409)]);
    return codes;
  };
  await t.test(
    "sessions, role separation, verification, corrections and stale approvals",
    async () => {
      await api("", passenger, "get", {}, 401);
      await api(dk, "admin", "list", {}, 403);
      await api(dk, passenger, "get", {}, 409);
      await api(
        "",
        passenger,
        "signin",
        { phone: "09000000002", password: random() },
        401,
      );
      const session = await api("", passenger, "signin", {
        phone: "+639000000002",
        password,
      });
      await api(session.token, passenger, "logout");
      await api(session.token, passenger, "get", {}, 401);
      admin = (await api(bindings.MW_ADMIN_KEY, "admin", "unlock")).token;
      await d("online", { zone: 0 }, 409);
      const submit = { step: 4, revision: 1, application, attest: true };
      await d("saveApplication", submit);
      await d("submitCheck", submit);
      driverId = (await owner("list")).drivers[0].id;
      await owner("correction", {
        id: driverId,
        revision: 2,
        note: "Please review",
      });
      await d("submitCheck", { ...submit, revision: 2 });
      await owner("verify", { id: driverId, revision: 2 }, 409);
      await owner("verify", { id: driverId, revision: 3 });
      await d("vehiclePhoto", { revision: 3, share: true, jpeg: "bad" }, 409);
    },
  );
  await t.test("duplicate wallet and sponsorship decisions", async () => {
    const row = (await owner("list")).drivers[0];
    const credit = {
      id: row.id,
      rev: row.rev,
      amount: 100,
      balance: row.balance,
    };
    await race([owner("credit", credit, 0), owner("credit", credit, 0)]);
    await d("promote", { amount: 25 });
    const placement = (await owner("list")).drivers[0].ad.id;
    const vote = { id: driverId, placement };
    await race([owner("approve", vote, 0), owner("approve", vote, 0)]);
    assert.equal((await d("get")).balance, 57500);
    await d("online", { zone: 0 });
    const featured = await api(pk, passenger, "preview", route);
    assert.equal(featured.sponsored.length, 1);
    assert.equal(featured.sponsored[0].badge, "Sponsored");
    assert.equal(featured.sponsored[0].monthlyTopRated, false);
    assert.equal(featured.sponsored[0].status, "Online");
    assert.deepEqual(featured.discoveryPolicy, discoveryPolicy);
    await owner("revoke", vote);
    await d("online", { zone: 0 });
    assert.deepEqual((await d("get")).matchingPoint, [6.95012,126.21707]);
    assert.equal((await api(pk, passenger, "get", {})).matchingPoint, undefined);
  });
  await t.test("Discovery groups enforce month evidence, ad expiry and booking eligibility", async () => {
    const original = (await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile;
    const profile = JSON.parse(original);
    const at = Date.now();
    const reviews = [40, 38, 35, 20, 10, 5].map((days) => [at - days * DAY, 5]);
    const put = async (changes) => db.prepare("UPDATE accounts SET profile=? WHERE id=?")
      .bind(JSON.stringify({ ...profile, votes: 100, sum: 500, seen: Date.now(), ...changes }), driverId).run();
    try {
      await put({});
      let data = await api(pk, passenger, "discover", route);
      assert.equal(data.choices.length, 1);
      assert.equal(data.monthlyTopRated.length, 0);
      assert.equal(data.available.badge, "");
      await put({ ratingTimeline: reviews });
      data = await api(pk, passenger, "preview", route);
      assert.equal(data.monthlyTopRated.length, 1);
      assert.equal(data.available.monthlyTopRated, true);
      assert.equal(data.available.badge, "Top rated · 30 days");
      assert.equal(data.sponsored.length, 0);
      assert.equal(data.available.ratingTimeline, undefined);
      assert.equal(data.available.ratingHistoryIncompleteUntil, undefined);
      await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "active", ends: at + DAY } });
      data = await api(pk, passenger, "preview", route);
      assert.equal(data.sponsored.length, 1);
      assert.equal(data.monthlyTopRated.length, 1);
      assert.equal(data.available.badge, "Sponsored");
      assert.equal(data.available.monthlyTopRated, true);
      await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "active", ends: at - 1 } });
      assert.equal((await api(pk, passenger, "preview", route)).sponsored.length, 0);
      await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "pending" } });
      assert.equal((await api(pk, passenger, "preview", route)).sponsored.length, 0);
      for (const changes of [
        { online: false }, { seen: at - 91000 }, { balance: 0 }, { disabled: true },
        { vehicle: 1 }, { zone: 4 },
        { check: { ...profile.check, state: "suspended" } },
        { check: { ...profile.check, expires: at - 1 } },
      ]) {
        await put({ ratingTimeline: reviews, ad: { id: "test-placement", state: "active", ends: at + DAY }, ...changes });
        data = await api(pk, passenger, "preview", route);
        assert.equal(data.available, null, JSON.stringify(changes));
        assert.deepEqual(data.sponsored, []);
        assert.deepEqual(data.monthlyTopRated, []);
      }
      await put({ check: { ...profile.check, vehicle: { ...profile.check.vehicle, seats: 1 } } });
      assert.equal((await api(pk, passenger, "preview", { ...route, n: 2 })).available, null);
    } finally {
      await db.prepare("UPDATE accounts SET profile=? WHERE id=?").bind(original, driverId).run();
    }
  });
  await t.test("one driver, eight racing requests, one ride", async () => {
    target = (await api(pk, passenger, "preview", route)).available.ref;
    await race(
      Array.from({ length: 8 }, (_, i) =>
        api(i % 2 ? pk : other, passenger, "request", { ...route, target }, 0),
      ),
    );
    who = (await api(pk, passenger, "get")).trip ? pk : other;
    ride = (await p("get")).trip.id;
    assert.equal((await owner("list")).active, 1);
    assert.equal((await d("get")).trip.a, undefined);
    await owner("rate", { rate: 12, rev: 0 });
    await d("message", { id: ride, text: "Too early" }, 409);
    await d("accept", { id: ride });
  });
  await t.test("private ride chat and opt-in contact", async () => {
    const id = ride;
    await api(
      who === pk ? other : pk,
      passenger,
      "message",
      { id, text: "intruder" },
      409,
    );
    await p("message", { id, text: " " }, 409);
    await p("message", { id, text: "x".repeat(401) }, 409);
    await p("message", { id, text: " At the gate ", from: driver });
    const result = (await d("message", { id, text: "On my way" })).trip;
    assert.deepEqual(
      result.messages.map((m) => m.from),
      [passenger, driver],
    );
    assert.equal((await p("get")).trip.messages[0].text, "At the gate");
    assert.equal(result.contact, "");
    await d("shareNumber", { id, text: "09000000002" }, 409);
    await d("shareNumber", { id, text: "09000000001" });
    assert.equal((await p("get")).trip.contact, "+639000000001");
    assert.equal((await p("get")).trip.contacts, undefined);
    assert.doesNotMatch(
      JSON.stringify(await owner("list")),
      /At the gate|639000000001/,
    );
    await d("shareNumber", { id, text: "" });
    assert.equal((await p("get")).trip.contact, "");
    await d("shareNumber", { id, text: "09000000001" });
  });
  await t.test(
    "Worker restart, fresh GPS only, no location in admin or closed records",
    async () => {
      await mf.dispose();
      await start();
      assert.equal((await p("get")).trip.rate, 10);
      assert.equal((await p("get")).trip.origin, undefined);
      assert.ok((await d("get")).trip.origin);
      const fix = { id: ride, sid: random().slice(0, 32) };
      await d("liveStart", fix);
      const update = {
        ...fix,
        pos: [6.95, 126.21],
        accuracy: 9,
        time: Date.now(),
      };
      await d("liveFix", update);
      await d("liveFix", update, 409);
      assert.deepEqual((await p("get")).trip.live.pos, update.pos);
      assert.equal(
        (await api(who === pk ? other : pk, passenger, "get")).trip,
        undefined,
      );
      assert(!JSON.stringify(await owner("list")).includes("126.21"));
      for (const s of [2, 3, 4]) await d("advance", { id: ride, s });
      const state = await p("get");
      assert(!state.trip.live && state.trip.qr.length === 33);
    },
  );
  await t.test(
    "payment and rating replay block, wallet reconciles",
    async () => {
      await d("confirmPayment", { id: ride }, 409);
      await p("offerPayment", { id: ride });
      await race(
        Array.from({ length: 6 }, () => d("confirmPayment", { id: ride }, 0)),
      );
      await race([
        p("reviewRide", { id: ride, stars: 5 }, 0),
        p("reviewRide", { id: ride, stars: 5 }, 0),
      ]);
      const report = await owner("list");
      const settled = (await p("get")).history[0];
      assert.equal(settled.receipt.passenger, who === pk ? "Test 2" : "Test 3");
      assert.equal(settled.receipt.driver, "Test 1");
      assert.equal(settled.receipt.vehicle.number, application.number);
      assert.equal((await d("get")).history[0].receipt, undefined);
      assert.equal(report.drivers[0].votes, 1);
      assert.ok(Number.isSafeInteger(settled.ratedAt));
      const evidence = JSON.parse((await db.prepare("SELECT profile FROM accounts WHERE id=?").bind(driverId).first()).profile).ratingTimeline;
      assert.deepEqual(evidence, [[settled.ratedAt, 5]]);
      assert.equal(monthlyPerformance({ ratingTimeline: evidence }).monthlyTopRated, false);
      assert.equal(report.drivers[0].balance, 56500);
      assert.equal(
        report.wallet.reduce((n, r) => n + r.delta, 0),
        56500,
      );
      assert.deepEqual(report.totals, [1, 100, 1000]);
      assert(
        !JSON.stringify(
          (await db.prepare("SELECT * FROM rides").all()).results,
        ).includes("126.21"),
      );
    },
  );
  await t.test(
    "preferred driver, fee consent, admin cancellation, suspension and session lock",
    async () => {
      const link = (await p("previous")).drivers[0].link;
      await p("prefer", { id: link, on: true });
      await d("offline");
      assert.equal((await p("previous")).drivers[0].status, "Offline");
      await d("online", { zone: 4 });
      await p("message", { id: ride, text: "Too late" }, 409);
      assert.doesNotMatch(
        JSON.stringify(await p("get")),
        /At the gate|639000000001/,
      );
      const id = (await p("request", { ...route, target })).trip.id;
      await d("proposePickup", { id, amount: 20 });
      await p("approvePickup", { id, amount: 21 }, 409);
      assert.equal((await p("get")).trip.fare, 100);
      await race([
        p("approvePickup", { id, amount: 20 }, 0),
        p("approvePickup", { id, amount: 20 }, 0),
      ]);
      const report = await owner("list");
      assert.equal(report.rides[0].fare, 120);
      await owner("cancelRide", { id, rev: 0, note: "Test" }, 409);
      await owner("cancelRide", { id, rev: report.rides[0].rev, note: "Test" });
      assert.equal((await d("get")).balance, 56500);
      await owner("suspend", {
        id: driverId,
        rev: report.drivers[0].rev,
        note: "Review",
      });
      await d("online", { zone: 0 }, 409);
      const account = (await owner("list")).accounts.find(
        (r) => r.name === "Test 2",
      );
      const disabled = await owner("disable", {
        id: account.id,
        rev: account.rev,
        note: "Account check",
      });
      await api(pk, passenger, "get", {}, 401);
      await api(
        "",
        passenger,
        "signin",
        { phone: "09000000002", password },
        401,
      );
      await owner("enable", {
        id: account.id,
        rev: disabled.accounts.find((x) => x.id === account.id).rev,
        note: "Verified",
      });
      await api("", passenger, "signin", { phone: "09000000002", password });
      await owner("lock");
      await owner("list", {}, 403);
    },
  );
});
