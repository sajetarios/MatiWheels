import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { routingConfig, permittedOSRM, normalizeTomTom, normalizeOSRM,
  routingSnapshot, routingUsage, requestRoute, distanceFromRoute, requestFareDistance, routeProgressForFix } from "../cloud/routing.js";

const tomtom = () => ({ routes: [{ summary: { lengthInMeters: 1000,
  travelTimeInSeconds: 180, trafficDelayInSeconds: 20, noTrafficTravelTimeInSeconds: 160 },
  legs: [{ points: [{ latitude: 6.95, longitude: 126.21 },
    { latitude: 6.95, longitude: 126.215 }, { latitude: 6.9568, longitude: 126.20755 }] }],
  guidance: { instructions: [
    { pointIndex: 0, routeOffsetInMeters: 0, travelTimeInSeconds: 0,
      maneuver: "DEPART", message: "Head east on Test Street", street: "Test Street" },
    { pointIndex: 1, routeOffsetInMeters: 400, travelTimeInSeconds: 60,
      maneuver: "TURN_LEFT", message: "Turn left onto Market Road", street: "Market Road" },
    { pointIndex: 2, routeOffsetInMeters: 1000, travelTimeInSeconds: 180,
      maneuver: "ARRIVE", message: "You have arrived" },
  ] } }] });
const osrm = () => normalizeTomTom(tomtom()).route;
const secret = "synthetic-routing-secret-not-an-account-key";
const env = { TOMTOM_API_KEY: secret };
const fallback = { OSRM_BASE_URL: "https://routing.matiwheels.example",
  OSRM_COMMERCIAL_USE_CONFIRMED: "true", OSRM_FREE_PLAN_CONFIRMED: "true" };

// Use real SQLite transactions with D1's prepare/bind/batch interface. This
// checks actual SQL constraints and rollback, including concurrent callers,
// without allowing a synthetic test to reach an external routing provider.
function database(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const file of ["0001.sql", "0002-routing.sql", "0002-routing.sql", "0003-production-hardening.sql", "0003-production-hardening.sql"])
    sqlite.exec(readFileSync("cloud/migrations/" + file, "utf8"));
  const make = (query, args = []) => ({ query, args,
    bind(...values) { return make(query, values); },
    async first() { return sqlite.prepare(query).get(...args) || null; },
    async all() { return { results: sqlite.prepare(query).all(...args) }; },
    async run() { return { meta: sqlite.prepare(query).run(...args) }; },
  });
  const db = { prepare: query => make(query), async batch(jobs) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = jobs.map(job => ({ meta: sqlite.prepare(job.query).run(...job.args) }));
      sqlite.exec("COMMIT"); return results;
    } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  } };
  return { db, sqlite };
}
function ride(sqlite, i, now, overrides = {}) {
  const driver = { id: "driver-" + i, role: "driver" }, passenger = "passenger-" + i;
  const trip = { id: "ride-" + i, d: driver.id, p: passenger, s: 4,
    a: 0, b: 1, v: 0, sid: "sharing-" + i,
    live: { pos: [6.95,126.21], accuracy: 12, at: now, time: now }, ...overrides };
  for (const [id, role] of [[driver.id,"driver"],[passenger,"passenger"]])
    sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)")
      .run(id, role, id, "salt", "verifier", "{}");
  sqlite.prepare("INSERT INTO rides(id,p,d,stage,stamp,data) VALUES(?,?,?,?,?,?)")
    .run(trip.id, passenger, driver.id, trip.s, now, JSON.stringify(trip));
  const session = "session-" + i;
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run(session, driver.id, now + 86400000);
  return { trip, driver, session, consent: true, reason: "start" };
}

test("routing configuration is conservative and free-plan caps cannot be raised past guardrails", () => {
  const config = routingConfig(env);
  assert.equal(config.tomtom.monthlyLimit, 18000);
  assert.equal(config.tomtom.dailyLimit, 600);
  assert.equal(config.fallbackConfigured, false);
  assert.equal(routingConfig({ ...env, TOMTOM_MONTHLY_LIMIT: "900000" }).tomtom.monthlyLimit, 18000);
  assert.equal(routingConfig({ ...env, TOMTOM_MONTHLY_LIMIT: "invalid" }).tomtom.monthlyLimit, 0);
  assert.equal(routingConfig({ ...env, TOMTOM_DAILY_LIMIT: "0" }).tomtom.dailyLimit, 0);
  assert.equal(routingConfig({}).primaryConfigured, false);
  assert.equal(permittedOSRM(fallback), fallback.OSRM_BASE_URL);
  assert.equal(permittedOSRM({ ...fallback, OSRM_COMMERCIAL_USE_CONFIRMED: "false" }), null);
  assert.equal(permittedOSRM({ ...fallback, OSRM_FREE_PLAN_CONFIRMED: "false" }), null);
  for (const url of ["http://routing.matiwheels.example", "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car", "https://sub.router.project-osrm.org",
    "https://routing.osrmroute.com", "https://user:secret@routes.example.com", "https://127.0.0.1",
    "https://[::1]", "https://localhost", "https://router.internal", "https://host.example.com?key=secret"])
    assert.equal(permittedOSRM({ ...fallback, OSRM_BASE_URL: url }), null, url);
});

test("TomTom traffic and cumulative instructions become exact shared navigation segments", () => {
  const result = normalizeTomTom(tomtom()), row = result.route.routes[0];
  assert.equal(result.trafficDelaySeconds, 20);
  assert.equal(result.noTrafficDuration, 160);
  assert.equal(row.duration, 180);
  assert.deepEqual(row.legs[0].steps.map(s => s.distance), [400,600,0]);
  assert.deepEqual(row.legs[0].steps.map(s => s.duration), [60,120,0]);
  assert.equal(row.legs[0].steps[1].instruction, "Turn left onto Market Road");
  assert.equal(row.legs[0].steps[1].maneuver.modifier, "left");
  assert.ok(distanceFromRoute(result.route, [6.95,126.212]) < 0.001);
  assert.ok(distanceFromRoute(result.route, [6.97,126.24]) > 60);
  for (const breakIt of [
    d => d.routes[0].summary.travelTimeInSeconds = -1,
    d => d.routes[0].legs[0].points[1].longitude = Infinity,
    d => d.routes[0].guidance.instructions[1].pointIndex = 900,
    d => d.routes[0].guidance.instructions[1].travelTimeInSeconds = 900,
    d => d.routes[0].guidance.instructions[1].message = "",
    d => d.routes[0].guidance.instructions = [],
  ]) { const data = tomtom(); breakIt(data); assert.throws(() => normalizeTomTom(data)); }
  const sanitized = tomtom();
  sanitized.key = secret;
  sanitized.routes[0].summary.debugUrl = "https://example.com/?key=" + secret;
  assert.ok(!JSON.stringify(normalizeTomTom(sanitized)).includes(secret));
  assert.equal(normalizeOSRM(osrm()).trafficDelaySeconds, null);
});

test("driver route is authenticated, deduplicated and shared with the same snapshot revision", async t => {
  const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, 1, now);
  let calls = 0, outbound;
  const fetcher = async (url, options) => {
    calls++; outbound = { url: new URL(url), options };
    await new Promise(resolve => setTimeout(resolve, 5));
    return Response.json(tomtom());
  };
  const responses = await Promise.all(Array.from({ length: 12 }, () => requestRoute(db, env, context, now, fetcher)));
  assert.equal(calls, 1);
  const ready = responses.find(r => r.routing.status === "ready").routing;
  assert.equal(ready.provider, "tomtom");
  assert.equal(ready.tripId, context.trip.id);
  assert.equal(ready.stage, 4);
  assert.equal(ready.trafficAware, true);
  assert.equal(ready.route.routes[0].duration, 180);
  assert.equal(outbound.url.hostname, "api.tomtom.com");
  assert.equal(outbound.url.searchParams.get("traffic"), "true");
  assert.equal(outbound.url.searchParams.get("sectionType"), "traffic");
  assert.equal(outbound.url.searchParams.get("routeRepresentation"), "polyline");
  assert.equal(outbound.url.searchParams.get("departAt"), "now");
  assert.equal(outbound.url.searchParams.get("key"), secret);
  assert.equal(outbound.options.redirect, "manual");
  const shared = await routingSnapshot(db, env, context.trip, now);
  assert.equal(shared.revision, ready.revision);
  assert.deepEqual(shared.route, ready.route);
  await requestRoute(db, env, { ...context, reason: "refresh" }, now + 1000, fetcher);
  assert.equal(calls, 1);
  assert.equal((await routingUsage(db, env, now)).providers[0].dailyUsed, 1);
  assert.ok(!JSON.stringify(responses).includes(secret));
  const stale = await routingSnapshot(db, env, context.trip, now + 100000);
  assert.equal(stale.trafficAware, false);
  assert.equal(stale.trafficStale, true);
  assert.equal((await routingSnapshot(db, env, context.trip, now + 610000)).route, null);
  await assert.rejects(requestRoute(db, env, { ...context, driver: { id: "outsider", role: "driver" } }, now, fetcher));
  await assert.rejects(requestRoute(db, env, { ...context, driver: { id: context.trip.p, role: "passenger" } }, now, fetcher));
  await assert.rejects(requestRoute(db, env, { ...context, consent: false }, now, fetcher));
  assert.equal(calls, 1);
});

test("daily and monthly reservations stop before the cap including cross-isolate races", async t => {
  const { db, sqlite } = database(t), now = Date.now();
  const contexts = Array.from({ length: 8 }, (_, i) => ride(sqlite, i, now));
  const config = { ...env, TOMTOM_DAILY_LIMIT: "2", TOMTOM_MONTHLY_LIMIT: "2" };
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json(tomtom()); };
  const results = await Promise.all(contexts.map((context, i) => requestRoute(db, config, context, now + i * 1000, fetcher)));
  assert.equal(calls, 2);
  assert.equal(results.filter(r => r.routing.status === "ready").length, 2);
  const usage = await routingUsage(db, config, now);
  assert.equal(usage.providers[0].dailyUsed, 2);
  assert.equal(usage.providers[0].monthlyUsed, 2);
  assert.equal(usage.providers[0].monthlyRemaining, 0);
  assert.equal(usage.providers[0].success, 2);
  assert.ok(usage.alerts.some(a => a.level === "protected"));
  assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_abort").get().n, 0);
});

test("global pacing prevents concurrent calls and arbitrary off-route refreshes do not spend quota", async t => {
  const { db, sqlite } = database(t), now = Date.now();
  const contexts = Array.from({ length: 5 }, (_, i) => ride(sqlite, i, now));
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json(tomtom()); };
  const results = await Promise.all(contexts.map(context => requestRoute(db, env, context, now, fetcher)));
  assert.equal(calls, 1);
  const winner = contexts[results.findIndex(r => r.routing.status === "ready")];
  winner.trip.live.at = winner.trip.live.time = now + 31000;
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(winner.trip), winner.trip.id);
  await requestRoute(db, env, { ...winner, reason: "off-route" }, now + 31000, fetcher);
  assert.equal(calls, 1);
  // A parallel road about 50m away exceeds the precise-fix threshold, but a
  // marginal 35m fix cannot cause the same deviation to trigger rerouting.
  winner.trip.live = { ...winner.trip.live, pos: [6.94955,126.212], accuracy: 35, at: now + 32000, time: now + 32000 };
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(winner.trip), winner.trip.id);
  const deviation = distanceFromRoute(results.find(r => r.routing.status === "ready").routing.route, winner.trip.live.pos);
  assert.ok(deviation > 45 && deviation < 55);
  await requestRoute(db, env, { ...winner, reason: "off-route" }, now + 32000, fetcher);
  assert.equal(calls, 1);
  winner.trip.live.accuracy = 9;
  winner.trip.live.at = winner.trip.live.time = now + 33000;
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(winner.trip), winner.trip.id);
  const reroute = await requestRoute(db, env, { ...winner, reason: "off-route" }, now + 33000, fetcher);
  assert.equal(reroute.routing.status, "ready");
  assert.equal(calls, 2);
});

test("rolling budget and other-key reserve protect monthly reset ambiguity", async t => {
  const { db, sqlite } = database(t), now = Date.now();
  const date = new Date(now - 10 * 86400000).toISOString().slice(0,10);
  sqlite.prepare("INSERT INTO routing_usage(provider,kind,period,used) VALUES('tomtom','day',?,4)").run(date);
  const context = ride(sqlite, 1, now);
  let calls = 0;
  const result = await requestRoute(db, { ...env, TOMTOM_MONTHLY_LIMIT: "5", TOMTOM_EXTERNAL_RESERVE: "1" }, context, now,
    async () => { calls++; return Response.json(tomtom()); });
  assert.equal(calls, 0);
  assert.equal(result.routing.reason, "free-limit-protected");
});

test("failed calls stay reserved and 429 cools down without leaking provider errors or keys", async t => {
  const { db, sqlite } = database(t), now = Date.now();
  const first = ride(sqlite, 1, now), second = ride(sqlite, 2, now);
  let calls = 0;
  const fetcher = async () => { calls++; return new Response(secret, { status: 429, headers: { "Retry-After": "300" } }); };
  const one = await requestRoute(db, env, first, now, fetcher);
  const two = await requestRoute(db, env, second, now + 1000, fetcher);
  assert.equal(calls, 1);
  assert.equal(one.routing.reason, "provider-cooldown");
  assert.equal(two.routing.reason, "provider-cooldown");
  assert.ok(!JSON.stringify([one,two]).includes(secret));
  const usage = (await routingUsage(db, env, now)).providers[0];
  assert.equal(usage.dailyUsed, 1);
  assert.equal(usage.failures, 1);
  assert.ok(usage.cooldownUntil >= now + 300000 && usage.cooldownUntil < now + 301000);
});

test("HTTP-date Retry-After is respected without retrying against the provider cooldown", async t => {
  const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, 1, now);
  const until = now + 600000;
  await requestRoute(db, env, context, now, async () =>
    new Response("", { status: 429, headers: { "Retry-After": new Date(until).toUTCString() } }));
  const usage = (await routingUsage(db, env, now)).providers[0];
  assert.ok(usage.cooldownUntil >= until - 2000 && usage.cooldownUntil <= until + 1000);
  assert.equal(usage.dailyUsed, 1);
});

test("permitted fallback runs only after primary fails and never labels its ETA as live traffic", async t => {
  const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, 1, now);
  const calls = [];
  const result = await requestRoute(db, { ...env, ...fallback }, context, now, async url => {
    const host = new URL(url).hostname; calls.push(host);
    if (host === "api.tomtom.com") throw Error("synthetic timeout " + secret);
    return Response.json(osrm());
  });
  assert.deepEqual(calls, ["api.tomtom.com", "routing.matiwheels.example"]);
  assert.equal(result.routing.provider, "osrm");
  assert.equal(result.routing.trafficAware, false);
  assert.equal(result.routing.trafficDelaySeconds, null);
  assert.equal(result.routing.reason, "fallback-no-live-traffic");
  assert.ok(!JSON.stringify(result).includes(secret));
  const usage = await routingUsage(db, { ...env,...fallback }, now);
  assert.equal(usage.providers[0].dailyUsed, 1);
  assert.equal(usage.providers[0].failures, 1);
  assert.equal(usage.providers[1].dailyUsed, 1);
  assert.equal(usage.providers[1].success, 1);
});

test("a changed trip stage or sharing session cannot resurrect an in-flight route", async t => {
  for (const change of ["stage", "session"]) {
    const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, change, now);
    let calls = 0;
    const result = await requestRoute(db, { ...env,...fallback }, context, now, async () => {
      calls++;
      if (change === "stage") sqlite.prepare("UPDATE rides SET stage=5 WHERE id=?").run(context.trip.id);
      else sqlite.prepare("DELETE FROM sessions WHERE digest=?").run(context.session);
      return Response.json(tomtom());
    });
    assert.equal(result.routing.reason, "ride-changed");
    assert.equal(result.routing.route, null);
    assert.equal(calls, 1);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM routing_routes").get().n, 0);
    const usage = (await routingUsage(db, env, now)).providers[0];
    assert.equal(usage.dailyUsed, 1);
    assert.equal(usage.success, 1);
    assert.equal(usage.failures, 0);
  }
});

test("usage storage failure, disabled routing and weak GPS fail closed before sending locations", async t => {
  const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, 1, now);
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json(tomtom()); };
  context.trip.live.accuracy = 40;
  assert.equal((await requestRoute(db, env, context, now, fetcher)).routing.reason, "fresh-gps-required");
  context.trip.live.accuracy = 12;
  context.trip.live.time = now - 31000;
  assert.equal((await requestRoute(db, env, context, now, fetcher)).routing.reason, "fresh-gps-required");
  context.trip.live.time = now + 6000;
  assert.equal((await requestRoute(db, env, context, now, fetcher)).routing.reason, "fresh-gps-required");
  context.trip.live.time = now;
  assert.equal((await requestRoute(db, { ...env, ROUTING_DISABLED: "true" }, context, now, fetcher)).routing.reason, "routing-disabled");
  const broken = { ...db, batch: async () => { throw Error("D1 unavailable"); } };
  assert.equal((await requestRoute(broken, env, context, now, fetcher)).routing.reason, "usage-storage-unavailable");
  sqlite.exec("DROP TABLE routing_usage");
  assert.equal((await requestRoute(db, env, context, now, fetcher)).routing.reason, "usage-storage-unavailable");
  assert.equal(calls, 0);
});

test("TomTom traffic sections preserve exact bounded indices without raw metadata", () => {
  const data=tomtom(), route=data.routes[0];
  assert.equal(normalizeTomTom(data).trafficSections,null);
  route.sections=[];
  assert.deepEqual(normalizeTomTom(data).trafficSections,[]);
  route.sections=[{sectionType:"TRAFFIC",startPointIndex:0,endPointIndex:1,
    magnitudeOfDelay:2,simpleCategory:"JAM",raw:secret},
    {sectionType:"TRAFFIC",startPointIndex:2,endPointIndex:2,
    magnitudeOfDelay:0,simpleCategory:"ROAD_CLOSURE"}];
  const result=normalizeTomTom(data);
  assert.deepEqual(result.trafficSections,[
    {startPointIndex:0,endPointIndex:1,magnitudeOfDelay:2},
    {startPointIndex:2,endPointIndex:2,magnitudeOfDelay:4}]);
  assert.ok(!JSON.stringify(result).includes(secret));
  route.sections[0].endPointIndex=999;
  assert.equal(normalizeTomTom(data).trafficSections,null);
  delete route.summary.trafficDelayInSeconds;
  assert.equal(normalizeTomTom(data).trafficDelaySeconds,null);
});

test("Fare distance shares the TomTom budget, requires a passenger session, and stores no route geometry",async t=>{
  const {db,sqlite}=database(t),now=Date.now();
  sqlite.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)").run("rider","passenger","phone","s","v","{}");
  sqlite.prepare("INSERT INTO sessions VALUES(?,?,?)").run("rider-session","rider",now+60000);
  const config={...env,MW_PEPPER:"synthetic-fare-test",TOMTOM_DAILY_LIMIT:"2"};
  const context={owner:"rider",session:"rider-session",from:[6.95,126.21],to:[6.9568,126.20755],vehicle:2};
  let calls=0;
  const provider=async(url,init)=>{
    calls++;
    assert.equal(init.redirect,"manual");
    assert.equal(new URL(url).hostname,"api.tomtom.com");
    assert.equal(new URL(url).searchParams.get("routeRepresentation"),"summaryOnly");
    return Response.json({routes:[{summary:tomtom().routes[0].summary}]});
  };
  await assert.rejects(()=>requestFareDistance(db,config,{...context,session:"wrong"},now,provider));
  assert.deepEqual(await requestFareDistance(db,config,context,now,provider),{meters:1000,minutes:3});
  await assert.rejects(()=>requestFareDistance(db,config,context,now+100,provider));
  assert.deepEqual(await requestFareDistance(db,config,context,now+300,provider),{meters:1000,minutes:3});
  await assert.rejects(()=>requestFareDistance(db,config,context,now+600,provider));
  assert.equal(calls,2);
  assert.equal(sqlite.prepare("SELECT sum(used) AS n FROM routing_usage WHERE kind='day'").get().n,2);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM routing_routes").get().n,0);
});

test("live adapter preserves a validated road and ETA without inventing missing instructions",async t=>{
 const {db,sqlite}=database(t),now=Date.now(),context=ride(sqlite,1,now)
 const raw=tomtom()
 delete raw.routes[0].guidance
 const result=await requestRoute(db,env,context,now,async()=>Response.json(raw))
 assert.equal(result.routing.status,'ready')
 assert.equal(result.routing.geometryOnly,true)
 assert.equal(result.routing.route.routes[0].duration,180)
 assert.equal(result.routing.route.routes[0].geometry.coordinates.length,3)
 assert.equal((await routingSnapshot(db,env,context.trip,now)).geometryOnly,true)
 raw.routes[0].legs[0].points=[]
 assert.throws(()=>normalizeTomTom(raw,true))
})

test("coded maneuvers with missing timing retain the full journey time and correct turn",()=>{
 const data=tomtom(),step=data.routes[0].guidance.instructions[1]
 delete step.message
 delete step.travelTimeInSeconds
 const response=normalizeTomTom(data,true)
 assert.equal(response.geometryOnly,false)
 const steps=response.route.routes[0].legs[0].steps
 assert.equal(steps[1].maneuver.modifier,'left')
 assert.deepEqual(steps.map(s=>s.duration),[72,108,0])
})

test("rejected routing calls report safe categories without returning provider details",async t=>{
 const {db,sqlite}=database(t),now=Date.now(),context=ride(sqlite,1,now)
 const result=await requestRoute(db,env,context,now,async()=>new Response(secret,{status:422}))
 assert.equal(result.routing.reason,"provider-request-rejected")
 assert.ok(!JSON.stringify(result).includes(secret))
})

test("HTTP 400 retries with coded guidance only after a new GPS fix and quota reservation",async t=>{
 const {db,sqlite}=database(t),now=Date.now(),context=ride(sqlite,1,now)
 let calls=0
 const fetcher=async url=>{
  const params=new URL(url).searchParams
  calls++
  if(calls===1)return new Response("",{status:400})
  assert.equal(params.get("instructionsType"),"coded")
  assert.equal(params.get("traffic"),"true")
  assert.equal(params.get("vehicleCommercial"),"true")
  const raw=tomtom()
  for(const item of raw.routes[0].guidance.instructions)delete item.message
  return Response.json(raw)
 }
 assert.equal((await requestRoute(db,env,context,now,fetcher)).routing.reason,"provider-retry-compact")
 await requestRoute(db,env,context,now+1000,fetcher)
 assert.equal(calls,1)
 context.trip.live.at=context.trip.live.time=now+61000
 sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(context.trip),context.trip.id)
 const next=(await requestRoute(db,env,context,now+61000,fetcher)).routing
 assert.equal(next.status,"ready")
 assert.equal(next.geometryOnly,false)
 assert.equal(next.route.routes[0].legs[0].steps[1].maneuver.modifier,"left")
 assert.equal(calls,2)
 assert.equal((await routingUsage(db,env,now+61000)).providers[0].dailyUsed,2)
})

test("cached route refresh keeps the failed job's retry state and recovers with coded guidance", async t => {
  const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, 1, now);
  t.mock.timers.enable({ apis: ["Date"], now });
  let calls = 0;
  const requests = [];
  const fetcher = async url => {
    calls++;
    requests.push(new URL(url).searchParams);
    if (calls === 2) return new Response(secret, { status: 400 });
    const raw = tomtom();
    if (calls === 3) for (const item of raw.routes[0].guidance.instructions) delete item.message;
    return Response.json(raw);
  };
  const initial = (await requestRoute(db, env, context, now, fetcher)).routing;
  const advance = milliseconds => {
    t.mock.timers.setTime(now + milliseconds);
    context.trip.live.at = context.trip.live.time = now + milliseconds;
    sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(context.trip), context.trip.id);
  };
  context.reason = "refresh";
  advance(100000);
  const failed = (await requestRoute(db, env, context, Date.now(), fetcher)).routing;
  assert.equal(failed.reason, "provider-retry-compact");
  const shared = await routingSnapshot(db, env, context.trip, Date.now());
  assert.equal(shared.reason, "provider-retry-compact");
  assert.equal(shared.retryAfterMs, 30000);
  assert.equal(shared.revision, initial.revision);
  assert.equal(shared.generatedAt, initial.generatedAt);
  assert.equal(shared.freshUntil, initial.freshUntil);
  assert.equal(shared.expiresAt, initial.expiresAt);
  assert.deepEqual(shared.route, initial.route);
  assert.equal(shared.trafficAware, false);
  assert.equal(shared.trafficStale, true);
  assert.ok(!JSON.stringify(shared).includes(secret));

  advance(110000);
  await requestRoute(db, env, context, Date.now(), fetcher);
  assert.equal(calls, 2, "polling cannot skip the failed job's request gap");
  assert.equal((await routingSnapshot(db, env, context.trip, Date.now())).reason, "provider-retry-compact");
  advance(131000);
  assert.equal((await routingSnapshot(db, env, context.trip, Date.now())).retryAfterMs, 0,
    "polling after the retry deadline cannot keep postponing recovery");
  const recovered = (await requestRoute(db, env, context, Date.now(), fetcher)).routing;
  assert.equal(requests[2].get("instructionsType"), "coded");
  assert.equal(requests[2].get("traffic"), "true");
  assert.equal(requests[2].get("vehicleCommercial"), "true");
  assert.equal(recovered.status, "ready");
  assert.equal(recovered.reason, "traffic-aware");
  assert.notEqual(recovered.revision, initial.revision);
  assert.equal(recovered.geometryOnly, false);
  assert.equal(recovered.trafficAware, true);
  assert.equal(recovered.route.routes[0].legs[0].steps[1].maneuver.modifier, "left");
  const current = await routingSnapshot(db, env, context.trip, Date.now());
  assert.equal(current.reason, "traffic-aware");
  assert.equal(current.retryAfterMs, 90000);
  assert.equal((await routingUsage(db, env, Date.now())).providers[0].dailyUsed, 3);
});

test("a retained route exposes the current refresh lease and provider cooldown without extending its life", async t => {
  const { db, sqlite } = database(t), now = Date.now(), context = ride(sqlite, 1, now);
  t.mock.timers.enable({ apis: ["Date"], now });
  let calls = 0, pending;
  const fetcher = async () => {
    calls++;
    if (calls === 1) return Response.json(tomtom());
    pending = await routingSnapshot(db, env, context.trip, Date.now());
    return new Response(secret, { status: 429, headers: { "Retry-After": "300" } });
  };
  const initial = (await requestRoute(db, env, context, now, fetcher)).routing;
  t.mock.timers.setTime(now + 100000);
  context.trip.live.at = context.trip.live.time = Date.now();
  context.reason = "refresh";
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(context.trip), context.trip.id);
  await requestRoute(db, env, context, Date.now(), fetcher);
  assert.equal(pending.reason, "route-pending");
  assert.equal(pending.revision, initial.revision);
  assert.equal(pending.retryAfterMs, 30000);
  const cooled = await routingSnapshot(db, env, context.trip, Date.now());
  assert.equal(cooled.reason, "provider-cooldown");
  assert.equal(cooled.retryAfterMs, 300000);
  assert.deepEqual(cooled.route, initial.route);
  assert.equal(cooled.expiresAt, initial.expiresAt);
  t.mock.timers.setTime(now + 110000);
  assert.equal((await routingSnapshot(db, env, context.trip, Date.now())).retryAfterMs, 290000);
  await requestRoute(db, env, context, Date.now(), fetcher);
  assert.equal(calls, 2);
  t.mock.timers.setTime(now + 610000);
  assert.equal((await routingSnapshot(db, env, context.trip, Date.now())).route, null);
});

test("only a verified deviation can replace a fresh route after three seconds", async t => {
  const { db, sqlite } = database(t), now = Date.now(), ctx = ride(sqlite, 0, now);
  let calls = 0;
  const fetcher = async () => { calls++; return Response.json(tomtom()); };
  const first = (await requestRoute(db, env, ctx, now, fetcher)).routing;
  const at = first.generatedAt + 3000;
  ctx.trip.live = { pos: [6.94975,126.212], accuracy: 8, at: at-100, time: at-100 };
  sqlite.prepare("UPDATE rides SET data=? WHERE id=?").run(JSON.stringify(ctx.trip), ctx.trip.id);
  const query = (reason, time) => requestRoute(db, env, { ...ctx, reason }, time, fetcher);
  await query("off-route", at-1);
  await query("refresh", at);
  assert.equal(calls, 1);
  const updated = (await query("off-route", at)).routing;
  assert.equal(updated.status, "ready");
  assert.notEqual(updated.revision, first.revision);
  await query("off-route", at+1000);
  assert.equal(calls, 2);
});

test("road labels preserve proper names and use a reference only when unnamed",()=>{
 const data=tomtom();data.routes[0].guidance.instructions[1].roadNumbers=['N74'];
 assert.equal(normalizeTomTom(data).route.routes[0].legs[0].steps[1].name,'Market Road');
 data.routes[0].guidance.instructions[1].street=' - ';
 assert.equal(normalizeTomTom(data).route.routes[0].legs[0].steps[1].name,'N74');
 const raw=osrm();raw.routes[0].legs[0].steps[1].name='Unnamed road';
 assert.equal(normalizeOSRM(raw).route.routes[0].legs[0].steps[1].name,'');
});

test("two verified precise fixes detect reverse travel on the loaded road without bypassing route guards",async t=>{
 const {db,sqlite}=database(t),now=Date.now(),ctx=ride(sqlite,0,now);
 let calls=0;
 const fetcher=async()=>{calls++;return Response.json(tomtom());};
 const first=(await requestRoute(db,env,ctx,now,fetcher)).routing;
 async function fix(longitude,advance,accuracy=8){
  const time=now+advance,next={pos:[6.95,longitude],time,at:time,accuracy};
  const progress=await routeProgressForFix(db,ctx.trip,next,time);
  if(progress)next.routeProgress=progress;
  ctx.trip.live=next;
  sqlite.prepare('UPDATE rides SET data=? WHERE id=?').run(JSON.stringify(ctx.trip),ctx.trip.id);
  return next.routeProgress;
 }
 let progress=await fix(126.214,15000);
 assert.ok(progress.highWater>400);
 assert.equal(progress.reverse,0);
 progress=await fix(126.2134,17000);
 assert.equal(progress.reverse,1);
  const delayed={pos:[6.95,126.2133],accuracy:8,at:now+48000,time:now+48000};
  assert.equal((await routeProgressForFix(db,ctx.trip,delayed,now+48000)).reverse,1,
    'A stale prior reverse fix must not count as consecutive confirmation');
 await requestRoute(db,env,{...ctx,reason:'off-route'},now+17000,fetcher);
 assert.equal(calls,1,'One reverse fix cannot spend a new route');
 progress=await fix(126.2133,18000,80);
 assert.equal(progress.reverse,0,'Weak GPS breaks consecutive reverse confirmation');
 assert.equal((await fix(126.2132,19000)).reverse,1);
 assert.equal((await fix(126.213,21000)).reverse,2);
 assert.ok(distanceFromRoute(first.route,ctx.trip.live.pos)<1,'The reverse position is still on the original road');
 const updated=(await requestRoute(db,env,{...ctx,reason:'off-route'},now+21000,fetcher)).routing;
 assert.equal(calls,2,'Confirmed backtracking must not reuse the old forward route');
 assert.notEqual(updated.revision,first.revision);
 progress=await fix(126.213,22000);
 assert.equal(progress.revision,updated.revision);
 assert.equal(progress.reverse,0,'A new route does not inherit the old reverse count');
 const next={...ctx.trip.live,time:now+23000,at:now+23000};
 assert.equal(await routeProgressForFix(db,{...ctx.trip,s:2},next,now+23000),null);
 assert.equal(await routeProgressForFix(db,{...ctx.trip,sid:'different-sharing-session'},next,now+23000),null);
});

test("progress metadata can resume more than a kilometre into a cached route",async t=>{
 const {db,sqlite}=database(t),now=Date.now(),ctx=ride(sqlite,0,now);
 await requestRoute(db,env,ctx,now,async()=>Response.json(tomtom()));
 const pos=[6.95408,126.21053];
 ctx.trip.live={pos,accuracy:8,at:now+14000,time:now+14000};
 const fix={pos,accuracy:8,at:now+15000,time:now+15000};
 const progress=await routeProgressForFix(db,ctx.trip,fix,now+15000);
 assert.ok(progress.highWater>1000,'The initial high-water mark must not stay trapped at the first 250 m');
 assert.equal(progress.reverse,0);
});

test("a planned U-turn follows the forward return leg instead of being flagged as reverse travel",async t=>{
 const {db,sqlite}=database(t),now=Date.now(),ctx=ride(sqlite,0,now),data=tomtom();
 data.routes[0].legs[0].points=[126.21,126.214,126.21,126.208].map(longitude=>({latitude:6.95,longitude}));
 data.routes[0].guidance.instructions[1].maneuver='MAKE_UTURN';
 data.routes[0].guidance.instructions[1].message='Make a U-turn';
 data.routes[0].guidance.instructions[2].pointIndex=3;
 await requestRoute(db,env,ctx,now,async()=>Response.json(data));
 const values=[];
 for(const [index,longitude] of [126.2138,126.214,126.2134,126.2128].entries()){
  const time=now+15000+index*3000,fix={pos:[6.95,longitude],accuracy:8,at:time,time};
  fix.routeProgress=await routeProgressForFix(db,ctx.trip,fix,time);
  values.push(fix.routeProgress);
  ctx.trip.live=fix;
 }
 assert.deepEqual(values.map(p=>p.reverse),[0,0,0,0]);
 assert.ok(values.every((p,i)=>!i||p.highWater>=values[i-1].highWater));
 assert.ok(values[3].highWater>values[1].highWater+100,'Progress continues along the return leg');
});

test("explicit live and baseline times recover a missing route delay without inventing incidents", () => {
  const data = tomtom(), summary = data.routes[0].summary;
  summary.liveTrafficIncidentsTravelTimeInSeconds = 245;
  assert.equal(normalizeTomTom(data).trafficDelaySeconds, 20);
  delete summary.trafficDelayInSeconds;
  assert.equal(normalizeTomTom(data).trafficDelaySeconds, 85);
  assert.equal(normalizeTomTom(data).trafficSections, null);
  summary.liveTrafficIncidentsTravelTimeInSeconds = 160;
  assert.equal(normalizeTomTom(data).trafficDelaySeconds, 0);
  delete summary.noTrafficTravelTimeInSeconds;
  assert.equal(normalizeTomTom(data).trafficDelaySeconds, null);
});
