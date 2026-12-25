import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { requestFareDistance } from "../cloud/routing.js";

// Synthetic endpoints and responses. These checks do not contact a provider.
const base = { MW_PEPPER: "synthetic-cache-policy-pepper", TOMTOM_API_KEY: "synthetic-cache-policy-key" };
const osrm = { OSRM_BASE_URL: "https://routing.matiwheels.example",
  OSRM_COMMERCIAL_USE_CONFIRMED: "true", OSRM_FREE_PLAN_CONFIRMED: "true" };
const key = "route-policy-1:6.9500,126.2100:1:0";
const tomtom = () => Response.json({ routes: [{ summary: { lengthInMeters: 1000, travelTimeInSeconds: 180 } }] });

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of ["0001", "0002-routing", "0003-production-hardening"])
    sqlite.exec(readFileSync(new URL("../cloud/migrations/" + name + ".sql", import.meta.url), "utf8"));
  const query = (text, values = []) => ({ text, values,
    bind(...values) { return query(text, values); },
    async first() { return sqlite.prepare(text).get(...values) || null; },
    async all() { return { results: sqlite.prepare(text).all(...values) }; },
    async run() { return { meta: sqlite.prepare(text).run(...values) }; },
  });
  const db = { prepare: text => query(text), async batch(jobs) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = jobs.map(job => ({ meta: sqlite.prepare(job.text).run(...job.values) }));
      sqlite.exec("COMMIT"); return results;
    } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  } };
  const now = Date.now();
  const passenger = name => {
    sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,'passenger',?,'s','v','{}')")
      .run(name, name);
    sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run(name + "-session", name, now + 60000);
    return { owner: name, session: name + "-session", from: [6.95, 126.21], to: [6.9568, 126.20755], vehicle: 0 };
  };
  return { db, sqlite, now, first: passenger("first"), second: passenger("second") };
}

for (const mode of ["explicit flag", "mixed provider order"]) {
  test("TomTom fare results are not shared between passengers through " + mode, async t => {
    const { db, sqlite, now, first, second } = fixture(t);
    const env = mode === "explicit flag" ? { ...base, MW_ENABLE_FARE_CACHE: "true" }
      : { ...base, ORS_API_KEY: "synthetic-disabled-ors-key", ORS_DAILY_LIMIT: "0" };
    let calls = 0;
    const provider = async url => {
      assert.equal(new URL(url).hostname, "api.tomtom.com");
      calls++; return tomtom();
    };
    assert.deepEqual(await requestFareDistance(db, env, first, now, provider), { meters: 1000, minutes: 3 });
    assert.deepEqual(await requestFareDistance(db, env, second, now + 1000, provider), { meters: 1000, minutes: 3 });
    assert.equal(calls, 2, "Each passenger's request must obtain a fresh result within provider budgets");
    assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache WHERE provider='tomtom'").get().n, 0);
    assert.equal(sqlite.prepare("SELECT used FROM routing_usage WHERE provider='tomtom' AND kind='day'").get().used, 2);
  });
}

test("an existing TomTom fare cache row is ignored and removed on successful verification", async t => {
  const { db, sqlite, now, first } = fixture(t);
  sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)").run(key, "tomtom", 1, 1, now + 300000);
  let calls = 0;
  const result = await requestFareDistance(db, { ...base, ...osrm, MW_ENABLE_FARE_CACHE: "true" }, first, now,
    async url => { assert.equal(new URL(url).hostname, "api.tomtom.com"); calls++; return tomtom(); });
  assert.deepEqual(result, { meters: 1000, minutes: 3 });
  assert.equal(calls, 1);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache WHERE provider='tomtom'").get().n, 0);
});

test("cache lookup refuses results from an unconfigured provider", async t => {
  const { db, sqlite, now, first } = fixture(t);
  sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)").run(key, "osrm", 1, 1, now + 300000);
  let calls = 0;
  const result = await requestFareDistance(db, { ...base, ORS_API_KEY: "synthetic-disabled-ors-key", ORS_DAILY_LIMIT: "0" },
    first, now, async () => { calls++; return tomtom(); });
  assert.deepEqual(result, { meters: 1000, minutes: 3 });
  assert.equal(calls, 1);
});

test("configured eligible provider retains bounded fare-cache reuse", async t => {
  const { db, sqlite, now, first, second } = fixture(t);
  const env = { ...osrm, MW_PEPPER: base.MW_PEPPER, MW_ENABLE_FARE_CACHE: "true" };
  let calls = 0;
  const provider = async url => {
    assert.equal(new URL(url).hostname, "routing.matiwheels.example"); calls++;
    return Response.json({ routes: [{ distance: 1000, duration: 180 }] });
  };
  assert.deepEqual(await requestFareDistance(db, env, first, now, provider), { meters: 1000, minutes: 3 });
  assert.deepEqual(await requestFareDistance(db, env, second, now + 1000, provider), { meters: 1000, minutes: 3 });
  assert.equal(calls, 1);
  const cached = sqlite.prepare("SELECT provider,expires_at FROM fare_distance_cache").get();
  assert.equal(cached.provider, "osrm");
  assert.equal(cached.expires_at, now + 300000);
});

test("ignoring legacy TomTom cache cannot bypass its exhausted quota", async t => {
  const { db, sqlite, now, first } = fixture(t);
  sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)").run(key, "tomtom", 1, 1, now + 300000);
  await assert.rejects(() => requestFareDistance(db, { ...base, MW_ENABLE_FARE_CACHE: "true", TOMTOM_DAILY_LIMIT: "0" },
    first, now, async () => assert.fail("An exhausted quota must not call a provider")),
    error => error instanceof Response && error.status === 429);
});

test("fare cache cleanup remains behind passenger authorization", async t => {
  const { db, sqlite, now, first } = fixture(t);
  sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)").run(key, "tomtom", 1, 1, now + 300000);
  await assert.rejects(() => requestFareDistance(db, { ...base, MW_ENABLE_FARE_CACHE: "true" },
    { ...first, session: "wrong-session" }, now, async () => assert.fail("Unauthorized request")),
    error => error instanceof Response && error.status === 403);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 1);
});
