import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matiMaps, MATI_MAPS_ROOT, straightLineMeters } from "../cloud/mati-maps.js";

const enabled = { MW_MATI_MAPS_API_ENABLED: "true", TOMTOM_API_KEY: "not-a-real-key" };
const host = "http://localhost:8765";
const get = (endpoint, options = {}) => new Request(host + MATI_MAPS_ROOT + "/" + endpoint, options);
const post = (endpoint, data, options = {}) => get(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), ...options });
const call = (request, env = enabled, mode) => matiMaps(request, env, mode);
const code = async response => (await response.json()).error.code;
const central = { lat: 6.95012, lon: 126.21707 };
const dahican = { lat: 6.92443, lon: 126.28302 };

test("explicit enablement; deny official, device, production or non-local hosts", async () => {
  const options = [
    [get("capabilities"), {}],
    [get("capabilities"), { ...enabled, OFFICIAL_DB: {} }],
    [get("capabilities"), { ...enabled, MW_PRODUCTION_MODE: "true" }],
    [get("capabilities"), enabled, { official: true }],
    [get("capabilities"), enabled, { device: true }],
    [new Request("https://app.matiwheels.com" + MATI_MAPS_ROOT + "/capabilities"), enabled],
    [new Request("https://preview.pages.dev" + MATI_MAPS_ROOT + "/capabilities"), enabled],
  ];
  for (const args of options) assert.equal((await call(...args)).status, 404);
});

test("capabilities report real source counts, no routing or third-party use", async () => {
  const r = await call(get("capabilities"));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Cache-Control"), "private, no-store");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
  const data = await r.json();
  assert.equal(data.places, globalThis.matiLocations.length);
  assert.equal(data.places, 685);
  assert.equal(data.barangays, 26);
  assert.equal(data.catalog.suitableForBooking, false);
  assert.equal(data.displayTiles.displayOnly, true);
  assert.equal(data.services.roadRouting, false);
  assert.equal(data.services.liveTraffic, false);
  assert.equal(data.services.externalProviders, false);
  assert.equal(data.providers.tomtom, "disabled");
  assert.match(data.attribution.places, /OpenStreetMap/);
  assert.match(data.attribution.license, /odbl/);
});

test("all 26 barangays and original stable place IDs are retained", async () => {
  const r = await call(get("barangays"));
  const { results } = await r.json();
  assert.equal(new Set(results.map(r => r.id)).size, 26);
  assert.equal(results.find(r => r.name === "Bobon").name, "Bobon");
  const place = (await (await call(get("places/0"))).json()).result;
  assert.equal(place.id, 0);
  assert.equal(place.name, "Mati Baywalk");
  assert.deepEqual(place.location, central);
  assert.equal(place.approximate, true);
  assert.equal((await call(get("places/999999"))).status, 404);
});

test("search uses stable records, local names, aliases and bounded results", async () => {
  for (const [query, id] of [["Dahican Beach", 4], ["Palengke", 1], ["Mati Bus Terminal", 3], ["Munisipyo", 2]]) {
    const r = await call(post("search", { query, limit: 1 }));
    assert.equal(r.status, 200);
    const { results, snapshotOnly } = await r.json();
    assert.equal(results[0].id, id);
    assert.equal(results.length, 1);
    assert.equal(snapshotOnly, true);
  }
  assert.deepEqual((await (await call(post("search", { query: "zzzznonexistent" }))).json()).results, []);
  const matches = (await (await call(post("search", { query: "school", limit: 20 }))).json()).results;
  assert.ok(matches.length > 0 && matches.length <= 20);
});

test("geographic coverage is approximate, not road access; reverse never invents an address", async () => {
  const inArea = (await (await call(post("coverage", central))).json());
  assert.equal(inArea.inServiceArea, true);
  assert.equal(inArea.barangay.name, "Central");
  assert.equal(inArea.roadAccessVerified, false);
  const reverse = await (await call(post("reverse", dahican))).json();
  assert.equal(reverse.inServiceArea, true);
  assert.equal(reverse.approximate, true);
  assert.equal(reverse.nearest.id, 4);
  assert.equal(reverse.nearest.distanceMeters, 0);
  const outside = await (await call(post("reverse", { lat: 7.1, lon: 125.6 }))).json();
  assert.equal(outside.inServiceArea, false);
  assert.equal(outside.nearest, null);
  assert.equal(outside.barangay, null);
});

test("distance is great-circle only; route cannot silently use that estimate or external providers", async () => {
  const savedFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw Error("No provider use permitted"); };
  try {
    const d = await (await call(post("distance", { from: central, to: dahican }))).json();
    assert.ok(d.meters > 7000 && d.meters < 8500);
    assert.equal(d.meters, straightLineMeters(dahican, central));
    assert.equal(d.roadDistance, false);
    assert.equal(d.usableForFare, false);
    assert.equal(straightLineMeters(central, central), 0);
    assert.equal((await call(post("distance", { from: central, to: { lat: 0, lon: 0 } }))).status, 422);
    const r = await call(post("route", { from: central, to: dahican }));
    assert.equal(r.status, 503);
    assert.equal(await code(r), "ROAD_NETWORK_NOT_READY");
    await call(post("search", { query: "Mati" }));
    assert.equal(calls, 0);
  } finally { globalThis.fetch = savedFetch; }
});

test("malformed or oversized requests fail closed with no reflected user data", async () => {
  for (const data of [{}, { lat: "6.9", lon: 126 }, { lat: 100, lon: 126 }, { lat: 6.95, lon: 126.2, secret: "TEST" }])
    assert.equal((await call(post("coverage", data))).status, 400);
  for (const data of [{ query: "" }, { query: "a" }, { query: "!!!" }, { query: "a".repeat(101) }, { query: "Mati", limit: 21 }, { query: "Mati", limit: "1" }, { query: "Mati", extra: true }])
    assert.equal((await call(post("search", data))).status, 400);
  const big = await call(post("search", { query: "x".repeat(3000) }));
  assert.equal(big.status, 413);
  assert.equal(await code(big), "BODY_TOO_LARGE");
  assert.equal((await call(get("search", { method: "POST", body: "not json" }))).status, 415);
  assert.equal((await call(get("search", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" }))).status, 400);
  assert.equal((await call(get("search?query=secret"))).status, 400);
  assert.equal((await call(get("search"))).headers.get("Allow"), "POST");
  assert.equal((await call(get("capabilities", { headers: { Origin: "https://other.test" } }))).status, 403);
  assert.equal((await call(get("capabilities", { headers: { "Sec-Fetch-Site": "cross-site" } }))).status, 403);
  assert.equal((await call(get("not-real"))).status, 404);
});

test("Worker dispatch occurs after environment isolation and only for the exact API namespace", () => {
  const worker = readFileSync(new URL("../cloud/worker.js", import.meta.url), "utf8");
  const isolateIndex = worker.indexOf("env = await isolate(request,env,official)");
  const dispatchIndex = worker.indexOf("if (path === MATI_MAPS_ROOT || path.startsWith(MATI_MAPS_ROOT + \"/\"))");
  assert.ok(isolateIndex > 0 && dispatchIndex > isolateIndex);
  assert.match(worker.slice(dispatchIndex, dispatchIndex + 250), /return matiMaps\(request, env, \{ official, device:/);
});
