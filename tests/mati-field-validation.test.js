import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { loadMatiDataset } from "../maps/road-routing/load.mjs";
import {
  buildGraph,
  calculateRoute,
  meters,
} from "../maps/road-routing/router.mjs";
import {
  ACCESS_WAYPOINTS,
  FORD,
  REVIEW_ONLY_WAYS,
  originalPinWarning,
  routeCaution,
} from "../maps/navigation-lab/access-waypoints.mjs";
import {
  startFieldReport,
  observeFieldFix,
  observeIgnoredFieldFix,
  setFieldCheck,
} from "../maps/navigation-lab/field-report.mjs";
import {
  classifyDeviceFix,
  isUsableDeviceFix,
  deviceFixExpired,
} from "../maps/navigation-lab/gps-quality.mjs";
import { exportFieldPreview } from "../maps/navigation-lab/export-static.mjs";
import { allow } from "../maps/navigation-lab/serve.mjs";
import "../web/coverage.js";
import "../web/locations.js";
const { dataset } = loadMatiDataset();
const byName = (name) => {
  const r = matiLocations.find((x) => x[0] === name);
  return { lat: r[1], lon: r[2] };
};
const bus = byName("Bus Terminal");
const beach = byName("Dahican Beach");
const school = byName("Cabuaya Integrated School");
const placePoint = (r) => ({ lat: r[1], lon: r[2] });
test("waypoints are exact original OSM nodes on named way IDs, not inferred access coordinates", () => {
  for (const wp of Object.values(ACCESS_WAYPOINTS)) {
    const n = dataset.nodes.find((n) => n[0] === wp.nodeId);
    assert.deepEqual(placePoint(n), wp.point);
    const way = dataset.ways.find(
      (w) => w[0] === wp.roadWayId && w[1].includes(wp.nodeId),
    );
    assert.ok(way);
    assert.ok(
      !way[2].access ||
        ["yes", "permissive", "designated"].includes(way[2].access),
    );
    assert.equal(
      Math.round(meters(wp.point, byName(wp.originalName))),
      wp.originalDistanceMeters,
    );
    assert.equal(matiArea.contains([wp.point.lat, wp.point.lon]), true);
  }
  assert.deepEqual(beach, { lat: 6.92443, lon: 126.28302 });
  assert.deepEqual(school, { lat: 6.51887, lon: 126.216153 });
});
test("both profiles route to explicit Dahican road node while the original beach pin remains unavailable", () => {
  for (const profile of ["car", "motorcycle"]) {
    const graph = buildGraph(dataset, profile);
    const wp = ACCESS_WAYPOINTS["wp:dahican"];
    assert.equal(
      calculateRoute(graph, bus, beach).reason,
      "no-nearby-permitted-road",
    );
    const r = calculateRoute(graph, bus, wp.point);
    assert.equal(r.status, "ready");
    assert.equal(r.distanceMeters, 12481);
    assert.equal(r.snap.destination.offsetMeters, 0);
    assert.deepEqual(r.geometry.coordinates.at(-1), [
      wp.point.lon,
      wp.point.lat,
    ]);
    assert.ok(
      r.geometry.coordinates.every(([lon, lat]) =>
        matiArea.contains([lat, lon]),
      ),
    );
    assert.equal(calculateRoute(graph, wp.point, bus).status, "ready");
  }
  assert.match(
    originalPinWarning("no-nearby-permitted-road", ["Dahican Beach"]),
    /271 m/,
  );
  assert.equal(routeCaution(null, [{ key: "wp:dahican" }]).previewOnly, false);
});
test("Dahican paved turn-off stops on the named road; closer lane is simulation-only in both directions", () => {
  const paved = ACCESS_WAYPOINTS["wp:dahican-amihan-turnoff"];
  const lane = ACCESS_WAYPOINTS["wp:dahican-amihan-lane"];
  const highway = dataset.ways.find((w) => w[0] === paved.roadWayId);
  const service = dataset.ways.find((w) => w[0] === lane.roadWayId);
  assert.equal(highway[2].name, "Dahican-Lawigan Road");
  assert.equal(highway[2].surface, "concrete");
  assert.equal(service[2].highway, "service");
  assert.equal(service[1][0], paved.nodeId);
  assert.equal(service[1].at(-1), lane.nodeId);
  assert.ok(REVIEW_ONLY_WAYS[lane.roadWayId]);
  assert.equal(routeCaution(null, [{ key: "wp:dahican-amihan-turnoff" }]).previewOnly, false);
  assert.equal(routeCaution(null, [{ key: "wp:dahican-amihan-lane" }]).previewOnly, true);
  assert.equal(routeCaution(null, [{ key: "custom", point: lane.point }]).previewOnly, true);
  assert.equal(
    routeCaution({ segments: [], snap: { destination: { location: lane.point } } }, []).previewOnly,
    true,
  );
  const laneInterior = placePoint(dataset.nodes.find((n) => n[0] === 2185525744));
  for (const profile of ["car", "motorcycle"]) {
    const graph = buildGraph(dataset, profile);
    const custom = calculateRoute(graph, bus, laneInterior);
    assert.equal(custom.status, "ready");
    assert.ok(custom.segments.some((s) => s.wayId === lane.roadWayId));
    assert.equal(routeCaution(custom, [{ key: "custom", point: laneInterior }]).previewOnly, true);
    for (const [key, wp, outbound, inbound] of [
      ["wp:dahican-amihan-turnoff", paved, 12862, 15482],
      ["wp:dahican-amihan-lane", lane, 13057, 15678],
    ]) {
      const out = calculateRoute(graph, bus, wp.point);
      const back = calculateRoute(graph, wp.point, bus);
      assert.equal(out.status, "ready");
      assert.equal(back.status, "ready");
      assert.equal(out.distanceMeters, outbound);
      assert.equal(back.distanceMeters, inbound);
      assert.equal(out.snap.destination.offsetMeters, 0);
      assert.equal(back.snap.origin.offsetMeters, 0);
      assert.deepEqual(out.geometry.coordinates.at(-1), [wp.point.lon, wp.point.lat]);
      assert.deepEqual(back.geometry.coordinates[0], [wp.point.lon, wp.point.lat]);
      for (const r of [out, back]) {
        assert.ok(r.geometry.coordinates.every(([lon, lat]) => matiArea.contains([lat, lon])));
        assert.equal(r.segments.some((s) => s.wayId === lane.roadWayId), wp.previewOnly);
        assert.equal(routeCaution(r, [{ key }]).previewOnly, wp.previewOnly);
        // A custom start or destination does not bypass a review-only way.
        assert.equal(routeCaution(r, [{ key: "custom" }, { key: "custom" }]).previewOnly, wp.previewOnly);
      }
      assert.equal(out.segments.at(-1).wayId, wp.roadWayId);
    }
  }
});
test("northern Magum-Cabuaya corridor remains incomplete and excludes its severely deteriorated mapped way", () => {
  const north = dataset.ways.find((w) => w[0] === 301605799);
  assert.equal(north[2].name, "Magum-Cabuaya Road");
  assert.equal(north[2].smoothness, "horrible");
  const northEnd = dataset.nodes.find((n) => n[0] === 11662755470);
  const northernAllowedEnd = dataset.nodes.find((n) => n[0] === 8621246590);
  assert.ok(north[1].includes(northEnd[0]));
  assert.ok(north[1].includes(northernAllowedEnd[0]));
  // Straight-line gap, not a route, and no implied road travel across it.
  assert.equal(Math.round(meters(placePoint(northEnd), school)), 17730);
  for (const profile of ["car", "motorcycle"]) {
    const graph = buildGraph(dataset, profile);
    assert.equal(graph.edges.some((e) => e.way === north[0]), false);
    assert.equal(calculateRoute(graph, bus, placePoint(northernAllowedEnd)).status, "ready");
    assert.equal(calculateRoute(graph, bus, placePoint(northEnd)).status, "unavailable");
    assert.equal(calculateRoute(graph, bus, school).reason, "no-permitted-connected-road");
  }
});
test("mapped Cabuaya ford remains blocked; actual 128 km approach is simulation-only and not school arrival", () => {
  const ford = dataset.nodes.find((n) => n[0] === FORD.nodeId);
  assert.equal(ford[3].ford, "yes");
  for (const id of [FORD.nearWayId, FORD.farWayId])
    assert.ok(
      dataset.ways.some((w) => w[0] === id && w[1].includes(FORD.nodeId)),
    );
  for (const profile of ["car", "motorcycle"]) {
    const graph = buildGraph(dataset, profile);
    assert.ok(
      graph.edges.every((e) => e.from !== FORD.nodeId && e.to !== FORD.nodeId),
    );
    assert.equal(
      calculateRoute(graph, bus, school).reason,
      "no-permitted-connected-road",
    );
    assert.equal(
      calculateRoute(graph, bus, byName("Cabuaya")).reason,
      "no-permitted-connected-road",
    );
    const wp = ACCESS_WAYPOINTS["wp:cabuaya"];
    const r = calculateRoute(graph, bus, wp.point);
    assert.equal(r.status, "ready");
    assert.equal(r.distanceMeters, 128047);
    assert.equal(r.snap.destination.offsetMeters, 0);
    assert.deepEqual(r.geometry.coordinates.at(-1), [
      wp.point.lon,
      wp.point.lat,
    ]);
    assert.ok(
      r.geometry.coordinates.some(
        ([lon, lat]) => !matiArea.contains([lat, lon]),
      ),
    );
    assert.ok(
      r.geometry.coordinates.every(
        ([lon, lat]) => lat !== ford[1] || lon !== ford[2],
      ),
    );
    assert.equal(calculateRoute(graph, wp.point, bus).status, "ready");
  }
  assert.match(
    originalPinWarning("no-permitted-connected-road", [
      "Cabuaya Integrated School",
    ]),
    /ford/,
  );
  assert.equal(routeCaution(null, [{ key: "wp:cabuaya" }]).previewOnly, true);
  assert.equal(
    routeCaution({ coverage: { leavesMati: true } }, []).previewOnly,
    true,
  );
});
test("field report aggregates only explicit live metrics and manual checks, not raw location or times", () => {
  const r = startFieldReport("iphone-safari", "market", "car");
  observeFieldFix(r, 5, true, "guiding");
  observeFieldFix(r, 60, false, "gps-unavailable");
  observeFieldFix(r, 10, true, "off-route");
  observeIgnoredFieldFix(r);
  observeIgnoredFieldFix(r);
  setFieldCheck(r, "zoom-anchor", "pass");
  setFieldCheck(r, "arrival", "fail");
  setFieldCheck(r, "unrecognized", "pass");
  assert.equal(r.schema, 2);
  assert.equal(r.fixes, 5);
  assert.equal(r.ignoredFixes, 2);
  assert.equal(r.usableFixes, 2);
  assert.equal(r.weakFixes, 1);
  assert.equal(r.minAccuracyMeters, 5);
  assert.equal(r.maxAccuracyMeters, 60);
  assert.equal(r.checks["zoom-anchor"], "pass");
  assert.equal(r.checks.arrival, "fail");
  assert.equal(r.checks["gps-stopped"], "not-tested");
  assert.equal(r.guidanceCounts["off-route"], 1);
  assert.equal(r.checks.unrecognized, undefined);
  assert.doesNotMatch(
    JSON.stringify(r),
    /"(?:lat|lon|latitude|longitude|timestamp|trace|location|coordinates|name)"\s*:/i,
  );
  assert.match(r.evidence, /not independently verified/);
  assert.throws(() =>
    startFieldReport("iphone-safari", "cabuaya-approach", "car"),
  );
  assert.throws(() =>
    startFieldReport("iphone-safari", "dahican-amihan-lane", "car"),
  );
  assert.equal(
    startFieldReport("android-chrome", "dahican-amihan-turnoff", "car").scenario,
    "dahican-amihan-turnoff",
  );
});
test("mobile callback quality ignores duplicates, time reversals, expired and malformed coordinates", () => {
  const now = 1800000000000;
  const fix = { lat: 6.95, lon: 126.21, accuracy: 5, speed: null, heading: null, timestamp: now };
  assert.equal(classifyDeviceFix(fix, null, now), "usable");
  assert.equal(classifyDeviceFix(fix, now, now), "ignored");
  assert.equal(classifyDeviceFix({ ...fix, timestamp: now - 1 }, now, now), "ignored");
  assert.equal(classifyDeviceFix({ ...fix, accuracy: 100 }, now, now), "ignored");
  assert.equal(classifyDeviceFix({ ...fix, timestamp: now + 1, accuracy: 100 }, now, now + 1), "weak");
  assert.equal(classifyDeviceFix({ ...fix, timestamp: now + 2 }, now + 1, now + 2), "usable");
  for (const bad of [
    { timestamp: now - 20001 }, { timestamp: now + 5001 },
    { timestamp: Infinity }, { timestamp: "1800000000000" },
    { lat: NaN }, { lon: 181 }, { accuracy: 0 }, { accuracy: Infinity },
  ]) {
    assert.equal(classifyDeviceFix({ ...fix, ...bad }, null, now), "ignored");
    assert.equal(isUsableDeviceFix({ ...fix, ...bad }, now), false);
  }
  assert.equal(isUsableDeviceFix({ ...fix, accuracy: 36 }, now), false);
  assert.equal(isUsableDeviceFix({ ...fix, accuracy: 35 }, now), true);
  assert.equal(classifyDeviceFix({ ...fix, timestamp: now + 1000 }, now, now + 1000), "usable");
});
test("GPS silence and repeated callbacks cannot extend a live fix deadline", () => {
  const startedAt = 1800000000000;
  const fix = { lat: 6.95, lon: 126.21, accuracy: 5, timestamp: startedAt + 1000 };
  assert.equal(deviceFixExpired(null, startedAt, startedAt + 20000), false);
  assert.equal(deviceFixExpired(null, startedAt, startedAt + 20001), true);
  assert.equal(classifyDeviceFix(fix, fix.timestamp, startedAt + 20000), "ignored");
  assert.equal(deviceFixExpired(fix, startedAt, fix.timestamp + 20000), false);
  assert.equal(deviceFixExpired(fix, startedAt, fix.timestamp + 20001), true);
  assert.equal(isUsableDeviceFix(fix, fix.timestamp + 20001), false);
});
test("field preview export is only the static allowlist and header template; no production files or credentials", async () => {
  const temp = await mkdtemp(join(tmpdir(), "mati-field-export-test-"));
  const out = join(temp, "preview");
  try {
    await exportFieldPreview(out);
    const entries = [];
    async function walk(dir, rel = "") {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = rel + e.name;
        if (e.isDirectory()) await walk(join(dir, e.name), p + "/");
        else entries.push(p);
      }
    }
    await walk(out);
    assert.deepEqual(
      entries.sort(),
      ["index.html", "_headers", ...allow.map(([p]) => p)].sort(),
    );
    const file = await readFile(
      join(out, "maps/road-routing/mati-osm.json.gz"),
    );
    assert.equal(
      createHash("sha256").update(file).digest("hex"),
      "68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35",
    );
    assert.match(
      await readFile(join(out, "_headers"), "utf8"),
      /Permissions-Policy: geolocation=\(self\)/,
    );
    await assert.rejects(() => exportFieldPreview(out));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
