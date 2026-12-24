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
  originalPinWarning,
  routeCaution,
} from "../maps/navigation-lab/access-waypoints.mjs";
import {
  startFieldReport,
  observeFieldFix,
  setFieldCheck,
} from "../maps/navigation-lab/field-report.mjs";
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
  setFieldCheck(r, "zoom-anchor", "pass");
  setFieldCheck(r, "arrival", "fail");
  setFieldCheck(r, "unrecognized", "pass");
  assert.equal(r.fixes, 3);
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
