import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { requestFareDistance } from "../cloud/routing.js";

// Synthetic routes and in-memory D1 transactions exercise the real fare adapter.
// No account credentials, provider requests, or verified road claims are used.
const points = [[126.21, 6.95], [126.214, 6.95], [126.214, 6.9568], [126.20755, 6.9568]];
const detour = [[126.21, 6.95], [126.22, 6.95], [126.22, 6.96], [126.20755, 6.9568]];
const envs = {
  tomtom: { TOMTOM_API_KEY: "synthetic-booking-road-key" },
  ors: { ORS_API_KEY: "synthetic-booking-road-key" },
  geoapify: { GEOAPIFY_API_KEY: "synthetic-booking-road-key" },
  valhalla: { VALHALLA_BASE_URL: "https://routing.matiwheels.example",
    VALHALLA_COMMERCIAL_USE_CONFIRMED: "true", VALHALLA_FREE_PLAN_CONFIRMED: "true" },
  osrm: { OSRM_BASE_URL: "https://routing.matiwheels.example",
    OSRM_COMMERCIAL_USE_CONFIRMED: "true", OSRM_FREE_PLAN_CONFIRMED: "true" },
};
function fixture(t) {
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
  const now = Date.now();
  sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)")
    .run("booking-passenger", "passenger", "booking-passenger", "synthetic", "synthetic", "{}");
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("booking-session", "booking-passenger", now + 600000);
  const context = { owner: "booking-passenger", session: "booking-session", from: [6.95, 126.21],
    to: [6.9568, 126.20755], vehicle: 0 };
  return { db, sqlite, now, context };
}
function encode(coords) {
  let lat = 0, lon = 0, result = "";
  const append = delta => {
    let value = delta < 0 ? -delta * 2 - 1 : delta * 2;
    while (value >= 32) { result += String.fromCharCode((value % 32 | 32) + 63); value = Math.floor(value / 32); }
    result += String.fromCharCode(value + 63);
  };
  for (const point of coords) {
    const y = Math.round(point[1] * 1e6), x = Math.round(point[0] * 1e6);
    append(y - lat); append(x - lon); lat = y; lon = x;
  }
  return result;
}
function response(provider, summaryOnly = false) {
  const rows = [{ distance: 4000, duration: 590, coords: detour }, { distance: 2400, duration: 600, coords: points }];
  if (provider === "tomtom") {
    // The denied candidate has exactly the winner's summary. A geometry lookup
    // by distance/duration instead of candidate identity must not select it.
    const candidates = [{ distance: 2400, duration: 600, coords: detour, denied: true }, ...rows];
    return { routes: candidates.map(r => ({
      summary: { lengthInMeters: r.distance, travelTimeInSeconds: r.duration },
      sections: r.denied ? [{ sectionType: "PEDESTRIAN" }] : [],
      ...(summaryOnly ? {} : { legs: [{ points: r.coords.map(([longitude, latitude]) => ({ longitude, latitude })) }] }),
    })) };
  }
  if (provider === "ors") return { features: rows.map(r => ({
    properties: { summary: { distance: r.distance, duration: r.duration } },
    geometry: { type: "LineString", coordinates: r.coords },
  })) };
  if (provider === "geoapify") return { features: rows.map(r => ({
    properties: { distance: r.distance, time: r.duration },
    geometry: { type: "MultiLineString", coordinates: [r.coords.slice(0, 3), r.coords.slice(2)] },
  })) };
  if (provider === "valhalla") {
    const trips = rows.map(r => ({ summary: { length: r.distance / 1000, time: r.duration }, legs: [{ shape: encode(r.coords) }] }));
    return { trip: trips[0], alternates: [{ trip: trips[1] }] };
  }
  return { code: "Ok", routes: rows.map(r => ({ distance: r.distance, duration: r.duration,
    geometry: { type: "LineString", coordinates: r.coords } })) };
}
const config = provider => ({ ...envs[provider], MW_PEPPER: "synthetic-booking-road-pepper" });
const credits = {
  tomtom: "Routing © TomTom",
  ors: "Routing: OpenRouteService · © OpenStreetMap contributors",
  geoapify: "Routing: Geoapify · © OpenStreetMap contributors",
  valhalla: "Routing: Valhalla · © OpenStreetMap contributors",
  osrm: "Routing: OSRM · © OpenStreetMap contributors",
};
async function rejected(request, status = 503, message = /road|routing/i) {
  let error;
  await assert.rejects(request, value => { error = value; return value instanceof Response && value.status === status; });
  assert.match((await error.json()).error, message);
}

for (const provider of Object.keys(envs)) {
  test(`booking road ${provider}: summary-only requests keep the existing distance contract`, async t => {
    const { db, sqlite, now, context } = fixture(t);
    let calls = 0;
    const result = await requestFareDistance(db, config(provider), context, now, async (url, options) => {
      calls++; assert.equal(options.redirect, "manual");
      if (provider === "tomtom") assert.equal(new URL(url).searchParams.get("routeRepresentation"), "summaryOnly");
      return Response.json(response(provider, true));
    });
    assert.deepEqual(result, { meters: 2400, minutes: 10 });
    assert.equal(calls, 1);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
  });
  test(`booking road ${provider}: path and quoted fare refer to the same legal candidate`, async t => {
    const { db, sqlite, now, context } = fixture(t);
    let calls = 0;
    const result = await requestFareDistance(db, config(provider), { ...context, includePath: true }, now, async (url, options) => {
      calls++; assert.equal(options.redirect, "manual");
      if (provider === "tomtom") {
        const params = new URL(url).searchParams;
        assert.equal(params.get("routeRepresentation"), "polyline");
        assert.deepEqual(params.getAll("sectionType"), ["traffic", "travelMode", "ferry", "pedestrian"]);
      }
      return Response.json(response(provider));
    });
    assert.deepEqual(result, { meters: 2400, minutes: 10, roadPath: points, roadAttribution: credits[provider] });
    assert.ok(!JSON.stringify(result).includes("synthetic-booking-road-key"));
    assert.equal(calls, 1);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM rides").get().n, 0);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 0);
    const table = ["ors", "geoapify", "valhalla"].includes(provider) ? "routing_v2_usage" : "routing_usage";
    assert.equal(sqlite.prepare(`SELECT used FROM ${table} WHERE kind='day' AND provider=?`).get(provider).used, 1);
  });
}

test("booking road path request bypasses a summary-only cache without storing geometry", async t => {
  const { db, sqlite, now, context } = fixture(t);
  const env = { ...config("osrm"), MW_ENABLE_FARE_CACHE: "true" };
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json(response("osrm")); };
  await requestFareDistance(db, env, context, now, fetcher);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 1);
  const result = await requestFareDistance(db, env, { ...context, includePath: true }, now + 31000, fetcher);
  assert.equal(calls, 2);
  assert.deepEqual(result.roadPath, points);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
});

test("booking road keeps authentication ahead of provider calls", async t => {
  const { db, now, context } = fixture(t);
  let calls = 0;
  await rejected(() => requestFareDistance(db, config("tomtom"), { ...context, session: "wrong", includePath: true }, now,
    async () => { calls++; return Response.json(response("tomtom")); }), 403, /Sign in/);
  assert.equal(calls, 0);
});

test("booking road preserves an exactly 12000-point encoded route without truncation", async t => {
  const { db, now, context } = fixture(t);
  const data = response("valhalla");
  const complete = [points[0], ...Array(11998).fill(points[1]), points.at(-1)];
  data.alternates[0].trip.legs[0].shape = encode(complete);
  const result = await requestFareDistance(db, config("valhalla"), { ...context, includePath: true }, now,
    async () => Response.json(data));
  assert.deepEqual(result.roadPath, complete);
});

test("booking road cannot bypass a known prohibition through path mode or a different provider", async t => {
  const { db, sqlite, now, context } = fixture(t), hosts = [];
  const env = { ...config("tomtom"), ...envs.osrm };
  const denied = { routes: [{ summary: { lengthInMeters: 2400, travelTimeInSeconds: 600 },
    sections: [{ simpleCategory: "ROAD_CLOSURE" }] }] };
  const fetcher = async url => { hosts.push(new URL(url).hostname); return Response.json(denied); };
  await rejected(() => requestFareDistance(db, env, { ...context, includePath: true }, now, fetcher), 503, /No accessible road route/);
  await rejected(() => requestFareDistance(db, { ...env, TOMTOM_DAILY_LIMIT: "1" },
    { ...context, includePath: true }, now + 31000, fetcher), 503, /No accessible road route/);
  assert.deepEqual(hosts, ["api.tomtom.com"]);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM idempotency_keys WHERE owner='maps-routing'").get().n, 1);
});

for (const [name, provider, change] of [
  ["missing geometry", "osrm", data => { delete data.routes[1].geometry; }],
  ["outside-region geometry", "osrm", data => { data.routes[1].geometry.coordinates = [points[0], [0, 0], points.at(-1)]; }],
  ["wrong destination", "osrm", data => { data.routes[1].geometry.coordinates = [points[0], [126.4, 7]]; }],
  ["over-budget geometry", "osrm", data => { data.routes[1].geometry.coordinates = [points[0], ...Array(11999).fill(points[1]), points.at(-1)]; }],
  ["disconnected road parts", "geoapify", data => { data.features[1].geometry.coordinates[1][0] = [126.25, 6.97]; }],
  ["truncated encoded geometry", "valhalla", data => { data.alternates[0].trip.legs[0].shape = "?"; }],
  ["over-budget encoded geometry", "valhalla", data => {
    data.alternates[0].trip.legs[0].shape = encode([points[0], ...Array(11999).fill(points[1]), points.at(-1)]);
  }],
  ["unexpected additional encoded legs", "valhalla", data => {
    data.alternates[0].trip.legs.push({ shape: encode(points) });
  }],
]) {
  test(`booking road excludes ${name} before quoting the surviving exact alternate`, async t => {
    const { db, sqlite, now, context } = fixture(t);
    const data = response(provider); change(data);
    let calls = 0;
    const result = await requestFareDistance(db, config(provider), { ...context, includePath: true }, now,
      async () => { calls++; return Response.json(data); });
    assert.deepEqual(result, { meters: 4000, minutes: 10, roadPath: detour, roadAttribution: credits[provider] });
    assert.equal(calls, 1, "validation does not make a second provider request");
    assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 0);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
  });
  test(`booking road rejects ${name} when no valid alternate remains`, async t => {
    const { db, sqlite, now, context } = fixture(t);
    const data = response(provider); change(data);
    // The malformed option is the only remaining candidate. A separate test
    // above verifies that a valid alternative receives its own fare and path.
    if (provider === "osrm") data.routes = [data.routes[1]];
    if (provider === "geoapify") data.features = [data.features[1]];
    if (provider === "valhalla") { data.trip = data.alternates[0].trip; data.alternates = []; }
    await rejected(() => requestFareDistance(db, config(provider), { ...context, includePath: true }, now,
      async () => Response.json(data)));
    assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 0);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
    const table = ["ors", "geoapify", "valhalla"].includes(provider) ? "routing_v2_state" : "routing_provider_state";
    assert.equal(sqlite.prepare(`SELECT reason FROM ${table} WHERE provider=?`).get(provider).reason, "provider-invalid-route");
  });
}

test("booking road preserves PR112's valid TomTom alternate when a shorter candidate has malformed geometry", async t => {
  const { db, sqlite, now, context } = fixture(t);
  // Preserve the production regression's alternatives and expected 2200m
  // choice while using accepted fixture endpoints, without stubbing coverage.
  const { from, to } = context, road = [points[0],points[1],points.at(-1)];
  const row = (distance, coordinates) => ({ summary: { lengthInMeters: distance, travelTimeInSeconds: 180 },
    legs: [{ points: coordinates.map(([longitude,latitude]) => ({longitude,latitude})) }] });
  let calls = 0;
  const result = await requestFareDistance(db, config("tomtom"), { ...context, from, to, includePath: true }, now, async url => {
    calls++; assert.equal(new URL(url).searchParams.get("routeRepresentation"), "polyline");
    return Response.json({routes:[row(500,[[0,0],[1,1]]),row(3300,[road[0],road[2]]),row(2200,road)]});
  });
  assert.deepEqual(result, {meters:2200,minutes:3,roadPath:road,roadAttribution:credits.tomtom});
  assert.equal(calls, 1);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 0);
});

test("booking road malformed candidates cannot rescue a valid but prohibited alternative or bypass its evidence", async t => {
  const { db, sqlite, now, context } = fixture(t), hosts = [];
  const env = { ...config("tomtom"), ...envs.osrm };
  const row = (distance, coords, sections = []) => ({summary:{lengthInMeters:distance,travelTimeInSeconds:600},sections,
    legs:[{points:coords.map(([longitude,latitude])=>({longitude,latitude}))}]});
  const data = {routes:[row(500,[[0,0],[1,1]]),row(2400,points,[{simpleCategory:"ROAD_CLOSURE"}]),
    row(2500,detour,[{sectionType:"PEDESTRIAN"}])]};
  const fetcher = async url => {hosts.push(new URL(url).hostname);return Response.json(data)};
  await rejected(() => requestFareDistance(db, env, {...context,includePath:true}, now, fetcher), 503, /No accessible road route/);
  await rejected(() => requestFareDistance(db, {...env,TOMTOM_DAILY_LIMIT:"1"}, {...context,includePath:true}, now+31000, fetcher), 503, /No accessible road route/);
  assert.deepEqual(hosts, ["api.tomtom.com"]);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM idempotency_keys WHERE owner='maps-routing'").get().n, 1);
  assert.equal(sqlite.prepare("SELECT count(*) n FROM fare_distance_cache").get().n, 0);
});
