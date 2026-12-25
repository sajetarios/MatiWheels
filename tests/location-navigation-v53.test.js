import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import vm from "node:vm";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import "../web/coverage.js";
import "../web/locations.js";
import { routingUsage, requestRoute, validateRouteEndpoints } from "../cloud/routing.js";
import { makeFareOffer, verifyFareOffer, pilotPolicy, priceFor } from "../cloud/tariff.js";
import { prepareDispatch } from "../cloud/dispatch.js";

if (!globalThis.crypto.subtle.timingSafeEqual) {
  globalThis.crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const matiLocations = globalThis.matiLocations;
const matiArea = globalThis.matiArea;
const placeSearch = globalThis.matiPlaceSearch.create();
const streetsSrc = readFileSync(new URL("../web/streets.js", import.meta.url), "utf8");
const navCtx = vm.createContext({});
vm.runInContext(streetsSrc + "\nglobalThis.nav = mwNavigation;", navCtx);
const nav = navCtx.nav;

const ALL_26_BARANGAYS = [
  "Badas", "Bobon", "Buso", "Cabuaya", "Central", "Culian", "Dahican", "Danao",
  "Dawan", "Don Enrique Lopez", "Don Martin Marundan", "Don Salvador Lopez, Sr.",
  "Langka", "Lawigan", "Libudon", "Luban", "Macambol", "Mamali", "Matiao",
  "Mayo", "Sainz", "Sanghay", "Tagabakid", "Tagbinonga", "Taguibo", "Tamisan",
];

test("All 26 barangays have verified searchable locations, valid coordinates, and offline reverse geocoding", () => {
  assert.equal(matiLocations.length, 685);
  const byBarangay = new Map(ALL_26_BARANGAYS.map((b) => [b, []]));
  matiLocations.forEach(([name, lat, lon, category], id) => {
    const barangay = matiArea.name([lat, lon]);
    assert.ok(barangay && byBarangay.has(barangay), `Location #${id} (${name}) must lie inside one of Mati's 26 barangays`);
    byBarangay.get(barangay).push({ id, name, lat, lon, category });
  });
  for (const name of ALL_26_BARANGAYS) {
    const items = byBarangay.get(name);
    assert.ok(items.length >= 2, `Barangay ${name} must have at least 2 verified searchable locations, found ${items.length}`);
    const filtered = placeSearch.search("", { barangay: name }).matches;
    assert.ok(filtered.length >= 2, `Barangay filter for ${name} must return its verified locations`);
    const sample = items[0];
    const rev = placeSearch.reverseGeocode([sample.lat, sample.lon]);
    assert.ok(rev && rev.barangay === name, `Offline reverse geocoding must resolve Barangay ${name}`);
    assert.ok(rev.label.includes(name));
  }
  // Bobon specifically must have rich verified coverage
  assert.ok(byBarangay.get("Bobon").length >= 30, `Bobon must have comprehensive coverage (found ${byBarangay.get("Bobon").length})`);
  const bobonHits = placeSearch.search("Bobon").matches;
  assert.ok(bobonHits.length >= 10);
  assert.ok(bobonHits.some((e) => /Bobon/i.test(e.name)));
  // Remote and coastal barangays are searchable
  for (const remote of ["Cabuaya", "Langka", "Luban", "Macambol", "Lawigan", "Tamisan", "Danao", "Tagbinonga"]) {
    const hits = placeSearch.search(remote).matches;
    assert.ok(hits.length >= 1, `Remote/coastal barangay ${remote} must be searchable`);
  }
});

test("Invalid, ocean, and out-of-city coordinates are rejected cleanly", () => {
  const invalidPoints = [
    [6.86, 126.22],       // Pujada Bay ocean
    [7.1907, 125.4553],   // Davao City
    [6.663, 126.077],     // Governor Generoso
    [7.05, 126.45],       // Pacific Ocean east of Mati
    [NaN, 126.21],
    [6.95, Infinity],
    [0, 0],
  ];
  for (const pt of invalidPoints) {
    assert.equal(matiArea.contains(pt), false, `Out-of-Mati / ocean point ${JSON.stringify(pt)} must be rejected`);
  }
  // Route endpoint validator rejects endpoints snapped > MAX_SNAP_METERS or out-of-region without silent fallback
  assert.throws(() => validateRouteEndpoints(
    { route: { routes: [{ geometry: { coordinates: [[126.22, 6.86], [126.21707, 6.95012]] } }] } },
    [7.1907, 125.4553],
    [6.95012, 126.21707],
  ), /Invalid geometry/);
});

test("Road snapping diagnostics flag long snap offsets without hiding access warnings", () => {
  const start = [6.8707, 126.3118]; // Bobon
  const end = [6.95012, 126.21707]; // Mati Baywalk
  const clean = validateRouteEndpoints(
    { route: { routes: [{ geometry: { coordinates: [[126.3119, 6.8708], [126.27, 6.91], [126.2171, 6.9502]] } }] } },
    start,
    end,
  );
  assert.ok(clean.roadAccess.pickupSnapMeters < 50);
  assert.equal(clean.roadAccess.warning, "");

  const offset = validateRouteEndpoints(
    { route: { routes: [{ geometry: { coordinates: [[126.3125, 6.8722], [126.27, 6.91], [126.2171, 6.9502]] } }] } },
    start,
    end,
  );
  assert.ok(offset.roadAccess.pickupSnapMeters > 120);
  assert.match(offset.roadAccess.warning, /nearest drivable road/i);
});

test("GPS signal quality, map matching, route progress, and 6-color traffic rules", () => {
  assert.equal(nav.gpsSignal(8, true).level, "strong");
  assert.equal(nav.gpsSignal(25, true).level, "good");
  assert.ok(["fair", "weak"].includes(nav.gpsSignal(55, true).level));
  assert.ok(["weak", "poor"].includes(nav.gpsSignal(90, true).level));
  assert.equal(nav.gpsSignal(10, false).level, "paused");

  // Raw-preserving road-aware map matching on a parsed road route
  const parsed = nav.parse({
    code: "Ok",
    routes: [{
      distance: 1100,
      duration: 180,
      geometry: { coordinates: [[126.2100, 6.9500], [126.2150, 6.9500], [126.2200, 6.9500]] },
      legs: [{
        steps: [
          { name: "Quezon Street", distance: 1100, duration: 180, maneuver: { type: "depart", location: [126.2100, 6.9500] } },
          { name: "", distance: 0, duration: 0, maneuver: { type: "arrive", location: [126.2200, 6.9500] } },
        ],
      }],
    }],
  });
  assert.ok(parsed, "Route must parse cleanly");
  parsed.progress = 420;
  const rawPos = [6.95010, 126.2140]; // ~11m off the road segment
  const matched = nav.mapMatch(parsed, rawPos, 12, 90);
  assert.deepEqual(matched.raw, rawPos, "Original raw GPS coordinates must be preserved");
  assert.equal(matched.snapped, true, "Vehicle near road must snap cleanly to road geometry");
  assert.ok(Math.abs(matched.matched[0] - 6.95) < 0.0001);
  assert.ok(matched.awayMeters < 20);

  // Far off-road reading must NOT force fake road snapping
  const farRaw = [6.9520, 126.2140]; // ~220m off road
  const unmatched = nav.mapMatch(parsed, farRaw, 15, 90);
  assert.deepEqual(unmatched.raw, farRaw);
  assert.equal(unmatched.snapped, false);
  assert.deepEqual(unmatched.matched, farRaw);

  // Route progress indicator
  const prog = nav.routeProgress(parsed);
  assert.ok(prog.percent > 30 && prog.percent < 50, `Expected progress around 38%, got ${JSON.stringify(prog)}`);
  assert.ok(prog.passedMeters > 0 && prog.remainingMeters > 0);

  // A route-wide zero does not establish green flow on every road. The route
  // stays blue; provider traffic tiles supply measured free-flow coloring.
  assert.match(streetsSrc, /#229bff/);
  const unknownTraffic = nav.trafficIndicator({...parsed, provider:"tomtom", trafficAware:true,
    traffic:true, freshUntil:Date.now()+90000, trafficDelaySeconds:0, trafficSections:[]}, Date.now());
  assert.equal(unknownTraffic.state, "unknown");
  assert.equal(unknownTraffic.label, "No reported delay");
  assert.match(streetsSrc, /#eab308/); // Yellow: Moderate
  assert.match(streetsSrc, /#f97316/); // Orange: Slow
  assert.match(streetsSrc, /#ff3048/); // Red: Heavy
  assert.match(streetsSrc, /#991b1b/); // Dark red: Severe congestion
  assert.match(streetsSrc, /#64748b/); // Gray: Traffic data unavailable
  assert.match(streetsSrc, /Free-flowing/);
  assert.match(streetsSrc, /Severe congestion/);
  assert.match(streetsSrc, /Traffic data unavailable/);
});

test("Locked booking tariff prevents GPS drift, traffic changes, or rerouting from inflating fares", async () => {
  const secret = randomBytes(32).toString("hex");
  const now = 1800000000000;
  const policy = pilotPolicy(0);
  const bobonDestPin = [6.8707, 126.3118];
  const booking = {
    v: 0, n: 1, a: 0, b: 4, pin: [6.95012, 126.21707], destPin: bobonDestPin,
  };
  const expected = priceFor(policy, 18290, 1, 10, 27);
  const offer = await makeFareOffer(secret, "passenger-1", booking, policy, 1, 18290, 27, now);
  booking.priceQuote = offer;
  const verified = await verifyFareOffer(secret, "passenger-1", booking, policy, 1, 10, now + 60000);
  assert.equal(verified.fare, expected.fare);
  // Altered destination pin or tampered quote fails signature verification
  await assert.rejects(() => verifyFareOffer(secret, "passenger-1", { ...booking, destPin: [6.88, 126.31] }, policy, 1, 10, now + 60000));
  await assert.rejects(() => verifyFareOffer(secret, "passenger-1", { ...booking, priceQuote: { ...offer, meters: 25000 } }, policy, 1, 10, now + 60000));
});

test("End-to-end Worker + D1: 26-barangay booking, destPin, pickupNote, suggestions, Super Admin CRUD, import/export, navConfig, quota alerts & fallback", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mw-v53-"));
  const bindings = {
    MW_ADMIN_KEY: randomBytes(32).toString("hex"),
    MW_PEPPER: randomBytes(32).toString("hex"),
    MW_MEDIA: randomBytes(32).toString("hex"),
    TOMTOM_API_KEY: "synthetic-tomtom-key",
    ORS_API_KEY: "synthetic-ors-key",
  };
  const mf = new Miniflare({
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
  t.after(async () => {
    await mf.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("cloud/migrations")).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = await readFile("cloud/migrations/" + file, "utf8");
    for (const q of sql.replace(/^--.*$/gm, "").split(";"))
      if (q.trim()) await db.prepare(q).run();
  }
  await prepareDispatch({ db, first: (sql) => db.prepare(sql).first() });

  const post = async (path, token, body, expected = 200) => {
    const text = JSON.stringify(body);
    const res = await mf.dispatchFetch("https://example.test" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(text)),
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: text,
    });
    const data = await res.json();
    assert.equal(res.status, expected, `${body.op} expected ${expected} got ${res.status}: ${JSON.stringify(data)}`);
    return data;
  };

  // Unlock admin
  const adminToken = (await post("/admin/placements", bindings.MW_ADMIN_KEY, { op: "unlock" })).token;
  const admin = (op, fields = {}, status = 200) => post("/admin/placements", adminToken, { op, ...fields }, status);

  // Sign up passenger & driver
  const password = randomBytes(16).toString("hex");
  const pTok = (await post("/api/pilot", "", { role: "passenger", op: "signup", phone: "09171110001", name: "Bobon Rider", password, v: 0 })).token;
  const dTok = (await post("/api/pilot", "", { role: "driver", op: "signup", phone: "09171110002", name: "Mati Driver", password, v: 2 })).token;
  const p = (op, fields = {}, status = 200) => post("/api/pilot", pTok, { role: "passenger", op, ...fields }, status);
  const d = (op, fields = {}, status = 200) => post("/api/pilot", dTok, { role: "driver", op, ...fields }, status);

  // 1. Public read-only /api/locations delta endpoint
  const pubRes = await mf.dispatchFetch("https://example.test/api/locations");
  assert.equal(pubRes.status, 200);
  const pubData = await pubRes.json();
  assert.equal(pubData.staticCount, 685);
  assert.deepEqual(pubData.overrides, []);

  // 2. Passenger submits a Bobon location suggestion; Super Admin inspects and approves it live
  const sug = await p("suggestLocation", {
    name: "Bobon Coastal Viewpoint",
    lat: 6.8712,
    lon: 126.3125,
    category: "Landmark",
    address: "Sitio Baybay, Bobon",
    note: "Near coastal waiting shed",
  });
  assert.equal(sug.ok, true);
  assert.equal(sug.barangay, "Bobon");

  let rep = await admin("list");
  assert.equal(rep.locationsCatalog.staticCount, 685);
  assert.equal(rep.locationsCatalog.barangayCounts.length, 26);
  assert.equal(rep.locationSuggestions.length, 1);
  assert.equal(rep.locationSuggestions[0].status, "pending");

  rep = await admin("reviewSuggestion", { id: rep.locationSuggestions[0].id, decision: "approve" });
  assert.equal(rep.locationSuggestions[0].status, "approved");
  const addedLoc = rep.locationsCatalog.overrides.find((o) => o.name === "Bobon Coastal Viewpoint");
  assert.ok(addedLoc && addedLoc.id >= 10000);

  // Live /api/locations now serves the newly approved location without redeployment!
  const pubAfter = await (await mf.dispatchFetch("https://example.test/api/locations")).json();
  assert.ok(pubAfter.overrides.some((o) => o.id === addedLoc.id && o.name === "Bobon Coastal Viewpoint"));

  // 3. Super Admin edits, verifies/unverifies, deactivates/reactivates, exports CSV & JSON, imports batch, and restores revision
  rep = await admin("saveLocation", {
    locId: addedLoc.id,
    name: "Bobon Coastal Viewpoint Pier",
    lat: 6.8712,
    lon: 126.3125,
    category: "Beach",
    address: "Bobon Coast",
    aliases: "Bobon Pier, Coastal View",
    verified: true,
    active: true,
  });
  assert.equal(rep.locationsCatalog.overrides.find((o) => o.id === addedLoc.id).name, "Bobon Coastal Viewpoint Pier");

  rep = await admin("toggleLocation", { locId: addedLoc.id, active: false });
  assert.equal(rep.locationsCatalog.overrides.find((o) => o.id === addedLoc.id).active, false);
  rep = await admin("toggleLocation", { locId: addedLoc.id, active: true });
  assert.equal(rep.locationsCatalog.overrides.find((o) => o.id === addedLoc.id).active, true);

  const exportedJson = await admin("exportLocations", { format: "json" });
  assert.equal(exportedJson.format, "json");
  assert.equal(exportedJson.count, 686);
  const exportedCsv = await admin("exportLocations", { format: "csv" });
  assert.equal(exportedCsv.format, "csv");
  assert.ok(exportedCsv.csv.includes("Bobon Coastal Viewpoint Pier"));

  rep = await admin("importLocations", {
    items: [
      { name: "Danao Community Center", lat: 6.9241, lon: 126.126, category: "Community", verified: true, active: true },
    ],
  });
  assert.ok(rep.locationsCatalog.overrides.some((o) => o.name === "Danao Community Center"));

  // Reject invalid out-of-city coordinate on saveLocation
  await admin("saveLocation", { name: "Ocean Fake", lat: 6.86, lon: 126.22, category: "Landmark" }, 409);

  // Update navConfig live without redeployment and verify restoreRevision works
  const revBefore = rep.navConfig.rev;
  rep = await admin("saveNavConfig", {
    rev: revBefore,
    providerOrder: ["tomtom", "ors", "geoapify", "valhalla", "osrm"],
    fallbackEnabled: true,
    trafficRefreshMovingS: 60,
    trafficRefreshIdleS: 180,
    gpsMaxAccuracyM: 30,
    navMaxAccuracyM: 30,
    datasetVersion: "osm-mati-26brgy-v0.53-live",
  });
  assert.equal(rep.navConfig.trafficRefreshMovingS, 60);
  assert.equal(rep.navConfig.datasetVersion, "osm-mati-26brgy-v0.53-live");

  const navRev = rep.locationRevisions.find((r) => r.kind === "nav_config");
  assert.ok(navRev);
  rep = await admin("restoreRevision", { id: navRev.id });
  assert.equal(rep.navConfig.trafficRefreshMovingS, 90, "Restoring nav_config revision must restore previous interval");

  // 4. Quota alerts at 50%, 75%, 90%, and 100% + projected monthly usage + provider fallback recovery
  const day = new Date().toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  for (const [used, expectedThreshold] of [[9000, 50], [13500, 75], [16200, 90], [18000, 100]]) {
    await db.prepare("DELETE FROM routing_usage").run();
    await db.prepare("INSERT INTO routing_usage(provider,kind,period,used,success,failures) VALUES('tomtom','month',?,?,?,0)").bind(month, used, used).run();
    await db.prepare("INSERT INTO routing_usage(provider,kind,period,used,success,failures) VALUES('tomtom','day',?,200,200,0)").bind(day).run();
    const u = await routingUsage(db, bindings, Date.now());
    const tt = u.providers.find((x) => x.provider === "tomtom");
    assert.ok(Number.isFinite(tt.projectedMonthly), "Projected monthly usage must be reported");
    assert.ok(u.alerts.some((a) => a.provider === "tomtom" && a.threshold === expectedThreshold),
      `Expected ${expectedThreshold}% quota alert at used=${used}, got ${JSON.stringify(u.alerts)}`);
  }

  // Fallback recovery: TomTom at 100% quota -> automatically uses ORS free fallback without blocking
  const mockFetch = async (url) => {
    assert.ok(String(url).includes("openrouteservice.org"), "Exhausted TomTom must fall back to free ORS");
    return new Response(JSON.stringify({
      features: [{
        geometry: {
          type: "LineString",
          coordinates: [[126.21707, 6.95012], [126.265, 6.915], [126.3118, 6.8707]],
        },
        properties: {
          summary: { distance: 15800, duration: 1620 },
          segments: [{
            steps: [
              { instruction: "Head southeast on Quezon Street", name: "Quezon Street", distance: 1200, duration: 120, type: 11, way_points: [0, 1] },
              { instruction: "Arrive at Bobon", name: "Bobon Road", distance: 14600, duration: 1500, type: 10, way_points: [1, 2] },
            ],
          }],
        },
      }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const nowTs = Date.now();
  const realDriver = await db.prepare("SELECT id FROM accounts WHERE role='driver' LIMIT 1").first();
  const realPassenger = await db.prepare("SELECT id FROM accounts WHERE role='passenger' LIMIT 1").first();
  const tripObj = {
    id: "fallback-bobon-test",
    d: realDriver.id,
    p: realPassenger.id,
    s: 4,
    v: 0,
    a: 0,
    b: 4,
    sid: "sid-1",
    destPin: [6.8707, 126.3118],
    live: { pos: [6.95012, 126.21707], accuracy: 10, at: nowTs, time: nowTs },
  };
  await db.prepare("INSERT OR REPLACE INTO sessions(digest,owner,expires) VALUES(?,?,?)").bind("sess-1", realDriver.id, nowTs + 600000).run();
  await db.prepare("INSERT OR REPLACE INTO rides(id,p,d,stage,stamp,data,rev) VALUES(?,?,?,?,?,?,1)")
    .bind(tripObj.id, tripObj.p, tripObj.d, tripObj.s, nowTs, JSON.stringify(tripObj)).run();
  const fallbackRes = await requestRoute(db, bindings, {
    trip: tripObj,
    driver: { id: realDriver.id, role: "driver" },
    consent: true,
    reason: "start",
    session: "sess-1",
  }, nowTs, mockFetch);
  assert.equal(fallbackRes.routing.status, "ready", JSON.stringify(fallbackRes));
  assert.equal(fallbackRes.routing.provider, "ors");
  assert.equal(fallbackRes.routing.trafficAware, false, "Non-TomTom fallback must honestly report live traffic unavailable");
  assert.equal(fallbackRes.routing.trafficSource, "unavailable");
  // Mark synthetic active ride completed so passenger preview check below can run cleanly
  await db.prepare("UPDATE rides SET stage=6 WHERE id=?").bind(tripObj.id).run();

  // 5. Separated eligibility / driver availability / routing availability on preview
  const prevBobon = await p("preview", {
    a: 0,
    b: addedLoc.id,
    v: 2,
    n: 1,
    pin: [6.8707, 126.3118],
    destPin: [6.95012, 126.21707],
  });
  assert.ok(prevBobon.eligibility, "Preview must report separated location/driver/routing eligibility");
  assert.equal(prevBobon.eligibility.locationEligible, true);
  assert.equal(prevBobon.eligibility.pickupBarangay, "Bobon");
  assert.equal(prevBobon.eligibility.destBarangay, "Central");
  assert.equal(prevBobon.eligibility.driverAvailable, false);
  assert.equal(prevBobon.eligibility.routingAvailable, true);
});
