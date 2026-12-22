import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  normalizeTomTom, normalizeOSRM, validateRouteEndpoints, requestRoute, requestFareDistance, routingSnapshot,
  routeProgressForFix, distanceFromRoute, selectAlternativeRoute, selectFastestRoute, selectFareRoute,
} from "../cloud/routing.js";

// Synthetic fixtures exercise the real selectors, D1-compatible transactions,
// and the shipped browser navigator. They are not verified Mati road journeys.
const env = { TOMTOM_API_KEY: "synthetic-foundation-key-not-an-account-key" };
const fallback = {
  OSRM_BASE_URL: "https://routing.matiwheels.example",
  OSRM_COMMERCIAL_USE_CONFIRMED: "true", OSRM_FREE_PLAN_CONFIRMED: "true",
};
const points = [[126.21, 6.95], [126.215, 6.95], [126.20755, 6.9568]];
const rawRoute = () => ({ routes: [{
  summary: { lengthInMeters: 1000, travelTimeInSeconds: 180, trafficDelayInSeconds: 0 },
  legs: [{ points: points.map(([longitude, latitude]) => ({ longitude, latitude })) }],
  guidance: { instructions: [
    { pointIndex: 0, routeOffsetInMeters: 0, travelTimeInSeconds: 0, maneuver: "DEPART", message: "Depart", street: "Synthetic road" },
    { pointIndex: 1, routeOffsetInMeters: 400, travelTimeInSeconds: 60, maneuver: "STRAIGHT", message: "Continue" },
    { pointIndex: 2, routeOffsetInMeters: 1000, travelTimeInSeconds: 180, maneuver: "ARRIVE", message: "Arrive" },
  ] },
}] });
const closedResponse = () => {
  const data = rawRoute();
  data.routes[0].sections = [{ sectionType: "TRAFFIC", startPointIndex: 0, endPointIndex: 2,
    simpleCategory: "ROAD_CLOSURE", magnitudeOfDelay: 4 }];
  return data;
};
const candidate = (name, duration, restricted = false, closed = false) => {
  const value = normalizeTomTom(rawRoute());
  value.route.routes[0].duration = duration;
  value.route.routes[0].legs[0].steps[0].name = name;
  value._restricted = restricted;
  value.trafficSections = closed ? [{ startPointIndex: 0, endPointIndex: 2, magnitudeOfDelay: 4 }] : [];
  return value;
};
const noRoute = error => error?.code === "NO_VALID_ROUTE";

function database(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of ["0001.sql", "0002-routing.sql", "0003-production-hardening.sql"])
    sqlite.exec(readFileSync(new URL("../cloud/migrations/" + name, import.meta.url), "utf8"));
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
  return { db, sqlite };
}
function context(sqlite, now) {
  const driver = { id: "foundation-driver", role: "driver" };
  const trip = { id: "foundation-trip", d: driver.id, p: "foundation-passenger", s: 4,
    a: 0, b: 1, v: 0, sid: "foundation-sharing", destPin: [6.9568, 126.20755],
    live: { pos: [6.95, 126.21], time: now, at: now, accuracy: 8 } };
  for (const [id, role] of [[driver.id, "driver"], [trip.p, "passenger"]])
    sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)")
      .run(id, role, id, "synthetic", "synthetic", "{}");
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("foundation-session", driver.id, now + 86400000);
  sqlite.prepare("INSERT INTO rides(id,p,d,stage,stamp,data) VALUES(?,?,?,?,?,?)")
    .run(trip.id, trip.p, trip.d, trip.s, now, JSON.stringify(trip));
  return { trip, driver, session: "foundation-session", consent: true, reason: "start" };
}
function snapshot(route, ctx, now, fields = {}) {
  return { status: "ready", routePolicyVersion: 1, provider: "tomtom", route,
    tripId: ctx.trip.id, stage: ctx.trip.s, revision: "foundation-route",
    generatedAt: now, freshUntil: now + 90000, expiresAt: now + 600000, ...fields };
}
function save(sqlite, ctx, value, now) {
  sqlite.prepare("INSERT OR REPLACE INTO routing_routes(ride,stage,sharing,generated_at,expires_at,data) VALUES(?,?,?,?,?,?)")
    .run(ctx.trip.id, ctx.trip.s, ctx.trip.sid, now, value.expiresAt, JSON.stringify(value));
}
function updateFix(sqlite, ctx, time) {
  ctx.trip.live = { ...ctx.trip.live, time, at: time };
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(ctx.trip), ctx.trip.id);
}
async function rejectedFare(request, message = /No accessible road route could be verified/, status = 503) {
  let rejected;
  await assert.rejects(request, error => { rejected = error; return error instanceof Response && error.status === status; });
  assert.match((await rejected.json()).error, message);
}

test("maps foundation: closed and restricted candidates are excluded, even against a much slower legal route", () => {
  const restricted = candidate("Restricted", 100, true);
  const closed = candidate("Closed", 100, false, true);
  const legal = candidate("Legal", 8000);
  for (const blocked of [restricted, closed]) {
    const result = selectFastestRoute([blocked, legal]);
    assert.equal(result.route.routes[0].legs[0].steps[0].name, "Legal");
    assert.ok(!result.alternatives?.some(alt => /Restricted|Closed/.test(alt.label)), "Unsafe alternatives cannot be offered");
  }
  for (const candidates of [[closed], [restricted], [closed, restricted]])
    assert.throws(() => selectFastestRoute(candidates), noRoute);
});

test("maps foundation: fare selection cannot assign a finite cost to a closed or prohibited road", () => {
  for (const blocked of [
    { distance: 1000, duration: 100, hasClosure: true },
    { distance: 1000, duration: 100, restricted: true },
  ]) {
    assert.deepEqual(selectFareRoute([blocked, { distance: 2000, duration: 8000 }]), { distance: 2000, duration: 8000 });
    assert.throws(() => selectFareRoute([blocked]), noRoute);
  }
});

test("maps foundation: malformed display indices cannot erase a reported TomTom closure", () => {
  const data = closedResponse();
  data.routes[0].sections[0].endPointIndex = 999999;
  assert.throws(() => normalizeTomTom(data), noRoute);
  for (const section of [{ sectionType: "PEDESTRIAN" }, { sectionType: "FERRY" },
    { sectionType: "TRAVEL_MODE", travelMode: "other" }]) {
    const denied = rawRoute(); denied.routes[0].sections = [section];
    assert.throws(() => normalizeTomTom(denied), noRoute);
  }
});

test("maps foundation: explicit closure evidence cannot be bypassed by a fallback without transferred exclusions", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now), hosts = [];
  const result = await requestRoute(db, { ...env, ...fallback }, ctx, now, async url => {
    const host = new URL(url).hostname; hosts.push(host);
    return Response.json(host === "api.tomtom.com" ? closedResponse() : normalizeTomTom(rawRoute()).route);
  });
  assert.deepEqual(hosts, ["api.tomtom.com"]);
  assert.equal(result.routing.status, "unavailable");
  assert.equal(result.routing.reason, "no-valid-route");
  assert.equal(result.routing.route, null);
  assert.ok(result.routing.invalidatedAt >= now);
  assert.ok(!JSON.stringify(result).includes(env.TOMTOM_API_KEY));
  assert.equal(sqlite.prepare("SELECT sum(used) n FROM routing_usage WHERE kind='day'").get().n, 1);
});

test("maps foundation: new closure evidence retires a cached road instead of returning it as a fallback", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const first = (await requestRoute(db, env, ctx, now, async () => Response.json(rawRoute()))).routing;
  const later = first.generatedAt + 91000;
  ctx.trip.live = { ...ctx.trip.live, time: later, at: later };
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(ctx.trip), ctx.trip.id);
  const result = (await requestRoute(db, env, { ...ctx, reason: "refresh" }, later,
    async () => Response.json(closedResponse()))).routing;
  assert.equal(result.status, "unavailable");
  assert.equal(result.reason, "no-valid-route");
  assert.equal(result.route, null);
  const retired = JSON.parse(sqlite.prepare("SELECT data FROM routing_routes").get().data);
  assert.equal(retired.route, null);
  assert.ok(!JSON.stringify(retired).includes("coordinates"));
  assert.equal(retired.invalidatedAt, result.invalidatedAt);
  for (const at of [later + 1000, later + 5000]) {
    const polled = await routingSnapshot(db, env, ctx.trip, at);
    assert.equal(polled.route, null);
    assert.equal(polled.invalidatedAt, result.invalidatedAt, "Polling cannot advance an invalidation past a newer valid response");
  }
  assert.equal(sqlite.prepare("SELECT sum(used) n FROM routing_usage WHERE kind='day'").get().n, 2);
});

for (const blocked of ["quota", "cooldown", "source-error", "source-disabled", "route-expiry"]) {
  test("maps foundation: known navigation prohibition survives a later " + blocked + " without secondary-provider clearance", async t => {
    const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now), hosts = [];
    const config = { ...env, ...fallback, ...(blocked === "quota" || blocked === "route-expiry" ? { TOMTOM_DAILY_LIMIT: "1" } : {}) };
    const first = (await requestRoute(db, config, ctx, now, async url => {
      hosts.push(new URL(url).hostname); return Response.json(closedResponse());
    })).routing;
    assert.equal(first.invalidationProvider, "tomtom");
    const later = now + (blocked === "route-expiry" ? 610000 : 31000);
    updateFix(sqlite, ctx, later);
    if (blocked === "cooldown") sqlite.prepare("UPDATE routing_provider_state SET cooldown_until=? WHERE provider='tomtom'").run(later + 60000);
    const response = (await requestRoute(db, blocked === "source-disabled" ? fallback : config,
      { ...ctx, reason: "refresh" }, later, async url => {
        hosts.push(new URL(url).hostname);
        return new URL(url).hostname === "api.tomtom.com" ? new Response("Unavailable", { status: 503 }) :
          Response.json(normalizeTomTom(rawRoute()).route);
      })).routing;
    assert.equal(response.reason, "no-valid-route");
    assert.equal(response.route, null);
    assert.equal(response.invalidatedAt, first.invalidatedAt);
    assert.ok(!hosts.includes("routing.matiwheels.example"));
    assert.equal(hosts.length, blocked === "source-error" ? 2 : 1);
    assert.equal((await routingSnapshot(db, config, ctx.trip, later + 5000)).invalidatedAt, first.invalidatedAt);
    if (blocked === "route-expiry") {
      // The expired marker remains only while the exact active leg exists.
      sqlite.prepare("UPDATE rides SET stage=6 WHERE id=?").run(ctx.trip.id);
      assert.equal((await routingSnapshot(db, config, ctx.trip, later + 6000)).route, null);
      assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
    }
  });
}

test("maps foundation: only a fresh source response clears a navigation prohibition", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now), hosts = [];
  const config = { ...env, ...fallback };
  const first = (await requestRoute(db, config, ctx, now, async () => Response.json(closedResponse()))).routing;
  updateFix(sqlite, ctx, now + 610000);
  const cleared = (await requestRoute(db, config, { ...ctx, reason: "refresh" }, now + 610000, async url => {
    hosts.push(new URL(url).hostname); return Response.json(rawRoute());
  })).routing;
  assert.deepEqual(hosts, ["api.tomtom.com"]);
  assert.equal(cleared.status, "ready");
  assert.ok(cleared.generatedAt > first.invalidatedAt);
  assert.equal(cleared.invalidationProvider, undefined);
});

test("maps foundation: legacy cached routes cannot supply progress or survive snapshot reads", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const value = snapshot(normalizeTomTom(rawRoute()).route, ctx, now);
  delete value.routePolicyVersion;
  save(sqlite, ctx, value, now);
  ctx.trip.live.routeProgress = { revision: value.revision, stage: ctx.trip.s, highWater: 10, seconds: 179, meters: 999, reverse: 1 };
  assert.equal(await routeProgressForFix(db, ctx.trip, { ...ctx.trip.live, accuracy: 80, time: now + 1000 }, now + 1000), null);
  assert.equal(await routeProgressForFix(db, ctx.trip, { ...ctx.trip.live, time: now + 1000 }, now + 1000), null);
  const read = await routingSnapshot(db, env, ctx.trip, now + 1000);
  assert.equal(read.route, null);
  assert.equal(read.reason, "route-refresh-required");
  assert.equal(read.retryAfterMs, 0);
  assert.equal(read.invalidatedAt, now + 1000);
  assert.equal((await routingSnapshot(db, env, ctx.trip, now + 2000)).invalidatedAt, read.invalidatedAt);
  assert.equal(JSON.parse(sqlite.prepare("SELECT data FROM routing_routes").get().data).route, null);
  const refreshed = (await requestRoute(db, env, ctx, now + 2000, async () => Response.json(rawRoute()))).routing;
  assert.equal(refreshed.routePolicyVersion, 1);
  assert.ok(refreshed.generatedAt > read.invalidatedAt);
  assert.ok(refreshed.route);
});

test("maps foundation: a failed retirement write still tells clients to discard unreviewed geometry", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const value = snapshot(normalizeTomTom(rawRoute()).route, ctx, now, { routePolicyVersion: undefined });
  save(sqlite, ctx, value, now);
  const prepare = db.prepare;
  db.prepare = query => {
    if (query.startsWith("UPDATE routing_routes SET generated_at")) throw Error("Synthetic write failure");
    return prepare(query);
  };
  const result = await routingSnapshot(db, env, ctx.trip, now + 1000);
  assert.equal(result.route, null);
  assert.equal(result.reason, "route-refresh-required");
  assert.equal(result.invalidatedAt, now + 1000);
  assert.equal(result.refreshReason, "usage-storage-unavailable");
});

test("maps foundation: selecting an alternative cannot overwrite a concurrently replaced or retired cache", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const legal = candidate("Legal", 180), alternate = candidate("Legal alternative", 210);
  const old = snapshot(legal.route, ctx, now, {
    alternatives: [{ ...legal, index: 0 }, { ...alternate, index: 1 }], selectedIndex: 0,
  });
  const batch = db.batch.bind(db);
  for (const retired of [false, true]) {
    save(sqlite, ctx, old, now);
    db.batch = async jobs => {
      if (retired) sqlite.prepare("DELETE FROM routing_routes WHERE ride=?").run(ctx.trip.id);
      else save(sqlite, ctx, { ...old, revision: "replacement-route" }, now);
      return batch(jobs);
    };
    let rejected;
    await assert.rejects(() => selectAlternativeRoute(db, env,
      { ...ctx, index: 1, revision: old.revision }, now + 1000), error => {
      rejected = error; return error instanceof Response && error.status === 409;
    });
    assert.match((await rejected.json()).error, /route changed/i);
    const row = sqlite.prepare("SELECT data FROM routing_routes WHERE ride=?").get(ctx.trip.id);
    assert.equal(row ? JSON.parse(row.data).revision : null, retired ? null : "replacement-route");
  }
});

test("maps foundation: cache retirement precedes alternate-route revision and selected-index fast paths", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const legal = candidate("Legal", 180), denied = candidate("Restricted", 120, true);
  for (const fields of [
    { routePolicyVersion: undefined },
    { routePolicyVersion: 1, trafficSections: [{ magnitudeOfDelay: 4 }] },
    { routePolicyVersion: 1, alternatives: [{ ...legal, index: 0 }, { ...denied, index: 1 }] },
  ]) {
    for (const revision of ["foundation-route", "old-client-revision"]) {
      const value = snapshot(legal.route, ctx, now, {
        alternatives: [{ ...legal, index: 0 }, { ...legal, index: 1 }], selectedIndex: 0, ...fields,
      });
      save(sqlite, ctx, value, now);
      const result = await selectAlternativeRoute(db, env, { ...ctx, index: 0, revision }, now + 1000);
      assert.equal(result.routing.route, null);
      assert.equal(result.routing.reason, "route-refresh-required");
      assert.equal(result.routing.invalidatedAt, now + 1000);
    }
  }
});

function passenger(sqlite, now) {
  sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)")
    .run("fare-passenger", "passenger", "fare-passenger", "synthetic", "synthetic", "{}");
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("fare-session", "fare-passenger", now + 60000);
  return { owner: "fare-passenger", session: "fare-session", from: [6.95, 126.21], to: [6.9568, 126.20755], vehicle: 0 };
}
test("maps foundation: summary-only fare requests retain supported safety sections without storing geometry", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now);
  let requested;
  const result = await requestFareDistance(db, { ...env, MW_PEPPER: "synthetic-fare-pepper" }, ctx, now, async url => {
    const params = new URL(url).searchParams;
    requested = params.getAll("sectionType");
    assert.equal(params.get("routeRepresentation"), "summaryOnly");
    return Response.json({ routes: [
      { summary: { lengthInMeters: 1000, travelTimeInSeconds: 100 },
        ...(requested.includes("traffic") ? { sections: [{ sectionType: "TRAFFIC", simpleCategory: "ROAD_CLOSURE" }] } : {}) },
      { summary: { lengthInMeters: 2000, travelTimeInSeconds: 300 }, sections: [] },
    ] });
  });
  assert.deepEqual(new Set(requested), new Set(["traffic", "travelMode", "ferry", "pedestrian"]));
  assert.equal(result.meters, 2000);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
  assert.equal(sqlite.prepare("SELECT sum(used) n FROM routing_usage WHERE kind='day'").get().n, 1);
});

test("maps foundation: fare cache entries created before safety filtering are not reused", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now);
  sqlite.exec("CREATE TABLE IF NOT EXISTS fare_distance_cache(cache_key TEXT PRIMARY KEY,provider TEXT,meters INTEGER,minutes INTEGER,expires_at INTEGER)");
  sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)")
    .run("6.9500,126.2100:1:0", "tomtom", 1, 1, now + 300000);
  let calls = 0;
  const result = await requestFareDistance(db, { ...env, MW_PEPPER: "synthetic-fare-pepper", MW_ENABLE_FARE_CACHE: "true" }, ctx, now,
    async () => { calls++; return Response.json(rawRoute()); });
  assert.equal(calls, 1);
  assert.equal(result.meters, 1000);
});

test("maps foundation: a prohibited fare route fails clearly without fallback or a fabricated distance", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now), hosts = [];
  let rejected;
  await assert.rejects(() => requestFareDistance(db, { ...env, ...fallback, MW_PEPPER: "synthetic-fare-pepper" }, ctx, now,
    async url => { hosts.push(new URL(url).hostname); return Response.json(closedResponse()); }),
  error => { rejected = error; return error instanceof Response && error.status === 503; });
  assert.match((await rejected.json()).error, /No accessible road route could be verified/);
  assert.deepEqual(hosts, ["api.tomtom.com"]);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
  assert.equal(sqlite.prepare("SELECT sum(used) n FROM routing_usage WHERE kind='day'").get().n, 1);
});

for (const blocked of ["quota", "cooldown", "source-error", "source-disabled", "success-cache"]) {
  test("maps foundation: known fare prohibition precedes " + blocked + " and cannot fall through to another provider", async t => {
    const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now), hosts = [];
    const config = { ...env, ...fallback, MW_PEPPER: "synthetic-fare-pepper",
      ...(blocked === "quota" || blocked === "success-cache" ? { TOMTOM_DAILY_LIMIT: "1" } : {}) };
    await rejectedFare(() => requestFareDistance(db, config, ctx, now, async url => {
      hosts.push(new URL(url).hostname); return Response.json(closedResponse());
    }));
    const evidence = sqlite.prepare("SELECT owner,op,idem_key,response,created_at,expires_at FROM idempotency_keys").get();
    assert.equal(evidence.owner, "maps-routing");
    assert.equal(evidence.op, "fare-prohibition-v1");
    assert.match(evidence.idem_key, /^[a-f0-9]{64}$/);
    assert.deepEqual(Object.keys(JSON.parse(evidence.response)).sort(), ["invalidatedAt", "provider"]);
    assert.equal(evidence.expires_at - evidence.created_at, 600000);
    const later = now + 31000;
    if (blocked === "cooldown") sqlite.prepare("UPDATE routing_provider_state SET cooldown_until=? WHERE provider='tomtom'").run(later + 60000);
    if (blocked === "success-cache") sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)")
      .run("route-policy-1:6.9500,126.2100:1:0", "osrm", 1000, 3, later + 300000);
    await rejectedFare(() => requestFareDistance(db,
      blocked === "source-disabled" ? { ...fallback, MW_PEPPER: config.MW_PEPPER } : { ...config, MW_ENABLE_FARE_CACHE: "true" },
      ctx, later, async url => {
        hosts.push(new URL(url).hostname);
        return new URL(url).hostname === "api.tomtom.com" ? new Response("Unavailable", { status: 503 }) :
          Response.json(normalizeTomTom(rawRoute()).route);
      }));
    assert.ok(!hosts.includes("routing.matiwheels.example"));
    assert.equal(hosts.length, blocked === "source-error" ? 2 : 1);
    assert.equal(sqlite.prepare("SELECT response FROM idempotency_keys").get().response, evidence.response);
  });
}

test("maps foundation: fare prohibition is shared without passenger identifiers and source revalidation clears it", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now), hosts = [];
  const config = { ...env, ...fallback, MW_PEPPER: "synthetic-fare-pepper" };
  await rejectedFare(() => requestFareDistance(db, config, ctx, now, async () => Response.json(closedResponse())));
  sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)")
    .run("second-passenger", "passenger", "second-passenger", "synthetic", "synthetic", "{}");
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("second-session", "second-passenger", now + 86400000);
  const other = { ...ctx, owner: "second-passenger", session: "second-session" };
  const stored = JSON.stringify(sqlite.prepare("SELECT * FROM idempotency_keys").get());
  assert.ok(!stored.includes(ctx.owner) && !stored.includes("126.21") && !stored.includes("6.95"));
  await rejectedFare(() => requestFareDistance(db, { ...config, TOMTOM_DAILY_LIMIT: "1" }, other, now + 31000,
    async () => { assert.fail("A second passenger cannot bypass the same prohibition"); }));
  const result = await requestFareDistance(db, config, other, now + 32000, async url => {
    hosts.push(new URL(url).hostname); return Response.json(rawRoute());
  });
  assert.deepEqual(hosts, ["api.tomtom.com"]);
  assert.equal(result.meters, 1000);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM idempotency_keys").get().n, 0);
});

test("maps foundation: fare evidence storage failure fails closed before provider calls or success-cache reads", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now);
  sqlite.prepare("INSERT INTO fare_distance_cache VALUES(?,?,?,?,?)")
    .run("route-policy-1:6.9500,126.2100:1:0", "osrm", 1000, 3, now + 300000);
  const prepare = db.prepare;
  db.prepare = query => {
    if (query.includes("FROM idempotency_keys")) throw Error("Synthetic storage failure");
    return prepare(query);
  };
  await rejectedFare(() => requestFareDistance(db, { ...env, MW_PEPPER: "synthetic-fare-pepper", MW_ENABLE_FARE_CACHE: "true" },
    ctx, now, async () => { assert.fail("Unknown prohibition state cannot send a new provider request"); }),
    /Cannot verify road access/);
});

for (const provider of ["tomtom", "osrm"]) {
  test("maps foundation: an in-flight " + provider + " fare cannot overwrite newer prohibition evidence", async t => {
    const { db, sqlite } = database(t), now = Date.now(), ctx = passenger(sqlite, now), hosts = [];
    const config = { ...(provider === "tomtom" ? env : fallback), MW_PEPPER: "synthetic-fare-pepper" };
    await rejectedFare(() => requestFareDistance(db, config, ctx, now, async url => {
      hosts.push(new URL(url).hostname);
      await rejectedFare(() => requestFareDistance(db, { ...env, MW_PEPPER: config.MW_PEPPER }, ctx, now + 2000,
        async sourceUrl => { hosts.push(new URL(sourceUrl).hostname); return Response.json(closedResponse()); }));
      return Response.json(provider === "tomtom" ? rawRoute() : normalizeTomTom(rawRoute()).route);
    }));
    assert.deepEqual(hosts, [provider === "tomtom" ? "api.tomtom.com" : "routing.matiwheels.example", "api.tomtom.com"]);
    const evidence = JSON.parse(sqlite.prepare("SELECT response FROM idempotency_keys").get().response);
    assert.equal(evidence.provider, "tomtom");
    assert.ok(evidence.invalidatedAt >= now + 2000);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 0);
  });
}

test("maps foundation: equal-millisecond fare responses cannot clear prohibition evidence", async t => {
  const { db, sqlite } = database(t), now = Date.now() + 60000, ctx = passenger(sqlite, now);
  const config = { ...env, MW_PEPPER: "synthetic-fare-pepper" };
  await rejectedFare(() => requestFareDistance(db, config, ctx, now - 31000, async () => Response.json(closedResponse())));
  const prior = sqlite.prepare("SELECT * FROM idempotency_keys").get();
  sqlite.prepare("DELETE FROM idempotency_keys").run();
  await rejectedFare(() => requestFareDistance(db, config, ctx, now, async () => {
    sqlite.prepare("INSERT INTO idempotency_keys VALUES(?,?,?,?,?,?,?)").run(
      prior.owner, prior.op, prior.idem_key, 503, JSON.stringify({ provider: "tomtom", invalidatedAt: now }), now, now + 600000);
    return Response.json(rawRoute());
  }));
  assert.equal(sqlite.prepare("SELECT created_at FROM idempotency_keys").get().created_at, now);
});

const browser = vm.createContext({});
vm.runInContext(readFileSync(new URL("../web/streets.js", import.meta.url), "utf8") + "\nglobalThis.nav = mwNavigation;", browser);
const nav = browser.nav;
function detailedOSRMRoute(pointCount) {
  const coordinates = Array.from({ length: pointCount }, (_, i) => [Number((126.21 + i * .000001).toFixed(6)), 6.95]);
  const middle = Math.floor((pointCount - 1) / 2);
  const spans = [[0, middle], [middle, pointCount - 1]];
  return { code: "Ok", routes: [{ distance: 3000, duration: 900,
    geometry: { type: "LineString", coordinates: [coordinates[0], coordinates.at(-1)] },
    legs: [{ steps: spans.map(([start, end], i) => ({ distance: [600, 2400][i], duration: [60, 840][i],
      name: "Synthetic detailed segment", maneuver: { type: i ? "turn" : "depart", modifier: "straight", location: coordinates[start] },
      geometry: { type: "LineString", coordinates: coordinates.slice(start, end + 1) },
    })) }],
  }] };
}
for (const pointCount of [12000, 12001, 23999]) {
  test("maps foundation: detailed OSRM geometry retains maneuver timing at " + pointCount + " points", async t => {
    const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
    const raw = detailedOSRMRoute(pointCount), candidate = normalizeOSRM(raw), route = candidate.route;
    const ends = route.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    validateRouteEndpoints(candidate, ends[0], ends[1]);
    const value = snapshot(route, ctx, now, { provider: "osrm" });
    assert.ok(JSON.stringify(value).length < 600000, "This accepted fixture must fit the real snapshot limit");
    assert.equal(route.routes[0].legs[0].steps.reduce((sum, step) => sum + step.geometry.coordinates.length, 0), pointCount + 1);
    save(sqlite, ctx, value, now);
    const client = nav.parse(route);
    assert.equal(client.points.length, pointCount, "The detailed geometry must not collapse to the overview");
    const pos = Array.from(client.points[Math.floor(pointCount / 4)]);
    client.progress = nav.project(client, pos).along;
    const expected = nav.guidance(client);
    const actual = await routeProgressForFix(db, ctx.trip, { pos, time: now + 1000, accuracy: 8 }, now + 1000);
    assert.ok(Number.isFinite(actual?.seconds), "Accepted detailed geometry must retain live progress");
    assert.ok(Math.abs(actual.seconds - expected.duration) < .001, "Server timing must follow the same maneuvers as the browser");
    assert.ok(Math.abs(actual.meters - expected.remaining) < .001, "Server distance must follow the same detailed geometry");
    assert.ok(Math.abs(actual.seconds - 900 * (1 - client.progress / client.length)) > 100,
      "The slow downstream maneuver must not inherit the route-average speed");
  });
}
test("maps foundation: navigation geometry keeps the existing overview and total step point limits", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const overSteps = detailedOSRMRoute(24000);
  assert.throws(() => normalizeOSRM(overSteps), /Invalid fallback guidance/);
  save(sqlite, ctx, snapshot(overSteps, ctx, now, { provider: "osrm" }), now);
  assert.equal(await routeProgressForFix(db, ctx.trip, { pos: [6.95, 126.215], time: now + 1000, accuracy: 8 }, now + 1000), null,
    "A persisted over-budget detailed route must fail closed before projection");
  const overOverview = detailedOSRMRoute(12001);
  overOverview.routes[0].geometry.coordinates = overOverview.routes[0].legs[0].steps.flatMap((step, i) =>
    i ? step.geometry.coordinates.slice(1) : step.geometry.coordinates);
  assert.throws(() => normalizeOSRM(overOverview), /Invalid fallback/);
  assert.equal(distanceFromRoute(overOverview, [6.95, 126.215]), Infinity,
    "Public overview projection keeps its 12,000-point limit");
  save(sqlite, ctx, snapshot(overOverview, ctx, now, { provider: "osrm" }), now);
  assert.equal(await routeProgressForFix(db, ctx.trip, { pos: [6.95, 126.215], time: now + 1000, accuracy: 8 }, now + 1000), null,
    "The internal guidance budget must not expand the external overview limit");
});
test("maps foundation: on-road detailed guidance reuses the fresh cache without a provider call", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  let calls = 0;
  for (const pointCount of [13000, 23999]) {
    const route = normalizeOSRM(detailedOSRMRoute(pointCount)).route;
    const point = route.routes[0].legs[0].steps[0].geometry.coordinates[Math.floor(pointCount / 4)];
    ctx.trip.live = { pos: [point[1], point[0]], accuracy: 8, time: now, at: now };
    sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(ctx.trip), ctx.trip.id);
    const value = snapshot(route, ctx, now - 5000, { provider: "osrm" });
    save(sqlite, ctx, value, now - 5000);
    const result = await requestRoute(db, { ...env, ...fallback }, { ...ctx, reason: "off-route" }, now, async () => {
      calls++;
      return Response.json(rawRoute());
    });
    assert.equal(calls, 0, "An on-road point must not spend provider quota for " + pointCount + " detailed points");
    assert.equal(result.routing.revision, value.revision);
    assert.equal(result.routing.generatedAt, value.generatedAt);
  }
});
function timedRoute({ multiLeg = false, simplifiedOverview = false, geometryOnly = false } = {}) {
  const coordinates = [[126.21, 6.954], [126.21, 6.955], [126.211, 6.955], [126.211, 6.956]];
  const distances = [400, 1700, 900], durations = [40, 600, 60];
  let steps = distances.map((distance, i) => ({ distance, duration: durations[i], name: "Synthetic segment " + i,
    maneuver: { type: i ? "turn" : "depart", modifier: i ? "right" : "straight", location: coordinates[i] },
    geometry: { type: "LineString", coordinates: coordinates.slice(i, i + 2) } }));
  steps.push({ distance: 0, duration: 0, name: "", maneuver: { type: "arrive", location: coordinates.at(-1) },
    geometry: { type: "LineString", coordinates: [coordinates.at(-1)] } });
  if (geometryOnly) steps = [{ distance: 3000, duration: 700, name: "", instruction: "Turn guidance unavailable",
    maneuver: { type: "notification", location: coordinates[0] } }];
  return { code: "Ok", routes: [{ distance: 3000, duration: 700,
    geometry: { type: "LineString", coordinates: simplifiedOverview ? [coordinates[0], coordinates.at(-1)] : coordinates },
    legs: multiLeg ? [{ steps: steps.slice(0, 2) }, { steps: steps.slice(2) }] : [{ steps }],
  }] };
}
for (const options of [{}, { multiLeg: true }, { simplifiedOverview: true }, { geometryOnly: true }]) {
  test("maps foundation: server/browser remaining ETA agrees for the same road and GPS " + JSON.stringify(options), async t => {
    const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
    const route = timedRoute(options), value = snapshot(route, ctx, now, { geometryOnly: !!options.geometryOnly });
    save(sqlite, ctx, value, now);
    const positions = [[6.954, 126.21], [6.9545, 126.21], [6.955, 126.21],
      [6.955, 126.2105], [6.955, 126.211], [6.9555, 126.211], [6.956, 126.211]];
    for (const pos of positions) {
      const client = nav.parse(route), projected = nav.project(client, pos);
      client.progress = projected.along;
      const expected = nav.guidance(client);
      const actual = await routeProgressForFix(db, ctx.trip, { pos, time: now + 1000, accuracy: 8 }, now + 1000);
      assert.ok(Number.isFinite(actual?.seconds), "Fresh on-road timing must be available at " + pos);
      assert.ok(Math.abs(actual.seconds - expected.duration) < .001,
        `ETA mismatch at ${pos}: server ${actual.seconds}, browser ${expected.duration}`);
      assert.ok(Math.abs(actual.meters - expected.remaining) < .001,
        `Distance mismatch at ${pos}: server ${actual.meters}, browser ${expected.remaining}`);
    }
  });
}

test("maps foundation: stationary heading cannot jump progress onto an adjacent return leg", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = context(sqlite, now);
  const coordinates = [[126.21, 6.95], [126.215, 6.95], [126.215, 6.9501], [126.21, 6.9501]];
  const distances = [550, 11, 550], durations = [100, 2, 100];
  const route = { code: "Ok", routes: [{ distance: 1111, duration: 202,
    geometry: { type: "LineString", coordinates },
    legs: [{ steps: distances.map((distance, i) => ({ distance, duration: durations[i],
      maneuver: { type: i ? "turn" : "depart", location: coordinates[i] },
      geometry: { type: "LineString", coordinates: coordinates.slice(i, i + 2) },
    })) }],
  }] };
  save(sqlite, ctx, snapshot(route, ctx, now), now);
  ctx.trip.live = { pos: [6.95, 126.212], time: now, at: now, accuracy: 5 };
  const fix = { ...ctx.trip.live, time: now + 1000, at: now + 1000 };
  const baseline = await routeProgressForFix(db, ctx.trip, fix, now + 1000);
  assert.ok(baseline.highWater < 300);
  for (const speed of [0, .4, 1.49]) {
    const processed = await routeProgressForFix(db, ctx.trip, { ...fix, heading: 270, speed }, now + 1000);
    assert.equal(processed.highWater, baseline.highWater);
    assert.equal(processed.seconds, baseline.seconds);
    assert.equal(processed.meters, baseline.meters);
    assert.equal(processed.reverse, 0);
  }
});
