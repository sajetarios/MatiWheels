import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { distanceFromRoute, normalizeOSRM } from "../cloud/routing.js";

// Exercise the production private projector with and without prepared metrics.
// The public overview projector remains the independent distance contract.
const source = readFileSync(new URL("../cloud/routing.js", import.meta.url), "utf8");
function geometryHarness() {
  let sineCalls = 0;
  const math = Object.create(Math);
  math.sin = value => { sineCalls++; return Math.sin(value); };
  const context = vm.createContext({ Math: math });
  const constants = source.slice(source.indexOf("const MAX_POINTS"), source.indexOf("const MAX_BODY"));
  const validation = source.slice(source.indexOf("const nonnegative"), source.indexOf("const safeText"));
  const geography = source.slice(source.indexOf("const RAD"), source.indexOf("export function providerOrder"));
  const projection = source.slice(source.indexOf("function positionOnRoute("), source.indexOf("function envelope("));
  vm.runInContext((constants + validation + geography + projection)
    .replace(/^import .*;\n/gm, "").replace(/^export /gm, "") +
    "\nglobalThis.geometry = { prepare: navigationMetrics, project: positionOnRoute };", context);
  return { ...context.geometry, reset() { sineCalls = 0; }, get sineCalls() { return sineCalls; } };
}
function road(coordinates, parts = coordinates.slice(1).map((_, i) => coordinates.slice(i, i + 2))) {
  const steps = parts.map((part, i) => ({ distance: 200 + i * 100, duration: 30 + i * 90,
    maneuver: { type: i ? "turn" : "depart", modifier: "straight", location: part?.[0] || coordinates[0] },
    ...(part ? { geometry: { type: "LineString", coordinates: part } } : {}),
  }));
  return { code: "Ok", routes: [{ distance: steps.reduce((sum, step) => sum + step.distance, 0),
    duration: steps.reduce((sum, step) => sum + step.duration, 0),
    geometry: { type: "LineString", coordinates }, legs: [{ steps }],
  }] };
}
function assertSameProjection(harness, metrics, point, maximum = Infinity, minimum = 0, heading = null) {
  const ordinary = harness.project(metrics.route, point, maximum, minimum, heading, 24000);
  const prepared = harness.project(metrics.route, point, maximum, minimum, heading, 24000, metrics);
  assert.deepEqual(prepared, ordinary, "Preparation must preserve every projection field and tie-break");
  if (metrics.route.routes[0].geometry.coordinates.length <= 12000 && maximum === Infinity && minimum === 0 && heading === null)
    assert.equal(prepared?.away ?? Infinity, distanceFromRoute(metrics.route, point));
}

test("prepared matching preserves first, subsequent, off-road, backtracking and heading projections", () => {
  const harness = geometryHarness();
  const coordinates = [[126.21, 6.95], [126.212, 6.95], [126.212, 6.952],
    [126.214, 6.952], [126.214, 6.9501], [126.21, 6.9501]];
  const metrics = harness.prepare(road(coordinates));
  assert.ok(Array.isArray(metrics.cumulative) && Array.isArray(metrics.lengths));
  assertSameProjection(harness, metrics, [6.95, 126.211]);
  assertSameProjection(harness, metrics, [6.951, 126.212], metrics.cumulative[2] + 250, metrics.cumulative[1] - 30);
  assertSameProjection(harness, metrics, [6.96, 126.22]);
  assertSameProjection(harness, metrics, [6.95, 126.211], metrics.cumulative[3]);
  for (const heading of [0, 90, 180, 270, 359.9])
    assertSameProjection(harness, metrics, [6.95004, 126.211], Infinity, 0, heading);
});

test("prepared metrics preserve duplicate junctions and overview fallback geometry", () => {
  const harness = geometryHarness();
  const coordinates = [[126.21, 6.95], [126.21, 6.95], [126.212, 6.95], [126.212, 6.952]];
  for (const route of [road(coordinates), road(coordinates, [null]),
    road(coordinates, [[[126.22, 6.95], [126.222, 6.95], [126.222, 6.952]]])]) {
    const metrics = harness.prepare(route);
    assert.ok(Array.isArray(metrics.cumulative) && Array.isArray(metrics.lengths));
    assertSameProjection(harness, metrics, [6.95, 126.211]);
    assertSameProjection(harness, metrics, [6.951, 126.212], metrics.length, 100, 0);
  }
});

test("prepared projection reuses computed segment distances without repeating haversines", () => {
  const harness = geometryHarness();
  const metrics = harness.prepare(road([[126.21, 6.95], [126.212, 6.95], [126.212, 6.952]]));
  harness.reset();
  const ordinary = harness.project(metrics.route, [6.951, 126.212], Infinity, 0, null, 24000);
  assert.ok(harness.sineCalls > 0, "The generic path measures segment geometry");
  harness.reset();
  const prepared = harness.project(metrics.route, [6.951, 126.212], Infinity, 0, null, 24000, metrics);
  assert.deepEqual(prepared, ordinary);
  assert.equal(harness.sineCalls, 0, "Matching must reuse prepared lengths, including repeated projections");
  harness.project(metrics.route, [6.95, 126.211], metrics.length, 10, 270, 24000, metrics);
  assert.equal(harness.sineCalls, 0);
});

test("prepared matching preserves the exact detailed budget and default overview bound", () => {
  const harness = geometryHarness();
  const coordinates = Array.from({ length: 23999 }, (_, i) => [Number((126.21 + i * .000001).toFixed(6)), 6.95]);
  const raw = road([coordinates[0], coordinates.at(-1)], [coordinates.slice(0, 12000), coordinates.slice(11999)]);
  const route = normalizeOSRM(raw).route, metrics = harness.prepare(route);
  assert.equal(metrics.route.routes[0].geometry.coordinates.length, 23999);
  assert.ok(Array.isArray(metrics.cumulative) && Array.isArray(metrics.lengths));
  assertSameProjection(harness, metrics, [6.95, 126.218]);
  assertSameProjection(harness, metrics, [6.95, 126.218], metrics.cumulative[9000], metrics.cumulative[7000], 90);
  assertSameProjection(harness, metrics, [6.951, 126.218], metrics.cumulative[9000], 0, 270);
  assert.equal(distanceFromRoute(metrics.route, [6.95, 126.218]), Infinity);
  raw.routes[0].legs[0].steps[1].geometry.coordinates.push(coordinates.at(-1));
  assert.throws(() => harness.prepare(raw), /Invalid geometry/);
});
