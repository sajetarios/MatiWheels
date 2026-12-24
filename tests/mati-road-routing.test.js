import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  buildGraph,
  calculateRoute,
  project,
  meters,
} from "../maps/road-routing/router.mjs";
import {
  advanceGuidance,
  startGuidance,
} from "../maps/road-routing/guidance.mjs";
import { loadMatiDataset } from "../maps/road-routing/load.mjs";
import { createRoutingServer } from "../maps/road-routing/server.mjs";
const p = (lat, lon) => ({ lat, lon });
const pt = ([, lat, lon]) => p(lat, lon);
// Clearly synthetic road topology; never presented as a Mati street dataset.
const nodes = [
  [1, 6.95, 126.2],
  [2, 6.95, 126.201],
  [3, 6.951, 126.201],
  [4, 6.95, 126.202],
  [5, 6.951, 126.202],
];
const way = (id, refs, tags = {}) => [
  id,
  refs,
  { highway: "residential", name: "Synthetic road " + id, ...tags },
];
const data = (ways, restrictions = [], customNodes = nodes) => ({
  schema: 1,
  source: {
    snapshot: "synthetic",
    bounds: [6.9, 126.1, 7.1, 126.4],
    attribution: "Synthetic test only",
    license: "test-fixture",
  },
  nodes: customNodes,
  ways,
  restrictions,
});
const start = pt(nodes[0]),
  end = pt(nodes[2]),
  junction = pt(nodes[1]);
const fromTo = (from, to, restriction, via = 2) => [
  999,
  [
    ["w", from, "from"],
    ["n", via, "via"],
    ["w", to, "to"],
  ],
  { type: "restriction", restriction },
];
const wayIds = (route) => [...new Set(route.segments.map((s) => s.wayId))];

test("routes along OSM node references, blocks a forbidden turn and generates maneuver instructions", () => {
  const ways = [way(100, [1, 2]), way(200, [2, 3]), way(300, [2, 4, 5, 3])];
  const direct = calculateRoute(buildGraph(data(ways)), start, end);
  assert.equal(direct.status, "ready");
  assert.deepEqual(wayIds(direct), [100, 200]);
  assert.ok(direct.steps.some((s) => s.type === "left"));
  const detour = calculateRoute(
    buildGraph(data(ways, [fromTo(100, 200, "no_left_turn")])),
    start,
    end,
  );
  assert.equal(detour.status, "ready");
  assert.deepEqual(wayIds(detour), [100, 300]);
  assert.ok(detour.distanceMeters > direct.distanceMeters);
  assert.equal(detour.traffic, "unavailable");
  assert.equal(detour.verifiedForProduction, false);
  const only = calculateRoute(
    buildGraph(data(ways, [fromTo(100, 300, "only_right_turn")])),
    start,
    end,
  );
  assert.deepEqual(wayIds(only), [100, 300]);
});
test("one-way and reverse one-way, including endpoints snapped to the middle of a road", () => {
  const x = p(6.95, 126.2002),
    y = p(6.95, 126.2008);
  const forward = buildGraph(data([way(10, [1, 2], { oneway: "yes" })]));
  const r = calculateRoute(forward, x, y);
  assert.equal(r.status, "ready");
  assert.ok(r.distanceMeters >= 65 && r.distanceMeters <= 68);
  assert.deepEqual(r.geometry.coordinates[0], [x.lon, x.lat]);
  assert.equal(calculateRoute(forward, y, x).status, "unavailable");
  const backward = buildGraph(data([way(10, [1, 2], { oneway: "-1" })]));
  assert.equal(calculateRoute(backward, y, x).status, "ready");
  assert.equal(calculateRoute(backward, x, y).status, "unavailable");
});
test("motor-vehicle restrictions, private roads and vehicle-specific access are enforced", () => {
  const rows = [
    way(100, [1, 2]),
    way(200, [2, 3], { motorcar: "no", motorcycle: "yes" }),
    way(300, [2, 4, 5, 3]),
  ];
  assert.deepEqual(
    wayIds(calculateRoute(buildGraph(data(rows), "car"), start, end)),
    [100, 300],
  );
  assert.deepEqual(
    wayIds(calculateRoute(buildGraph(data(rows), "motorcycle"), start, end)),
    [100, 200],
  );
  const privateWay = [
    way(100, [1, 2]),
    way(200, [2, 3], { access: "private" }),
    way(300, [2, 4, 5, 3]),
  ];
  assert.deepEqual(
    wayIds(calculateRoute(buildGraph(data(privateWay)), start, end)),
    [100, 300],
  );
  const conditionalWay = [
    way(100, [1, 2]),
    way(200, [2, 3], { "access:conditional": "no @ (Mo-Fr)" }),
    way(300, [2, 4, 5, 3]),
  ];
  assert.deepEqual(
    wayIds(calculateRoute(buildGraph(data(conditionalWay)), start, end)),
    [100, 300],
  );
});
test("crossing geometries without common OSM nodes never become a fabricated junction", () => {
  const n = [
    [1, 6.95, 126.2],
    [2, 6.95, 126.204],
    [3, 6.948, 126.202],
    [4, 6.952, 126.202],
  ];
  const g = buildGraph(data([way(1, [1, 2]), way(2, [3, 4])], [], n));
  assert.equal(
    calculateRoute(g, pt(n[0]), pt(n[3])).reason,
    "no-permitted-connected-road",
  );
  assert.equal(
    calculateRoute(g, p(6.96, 126.21), pt(n[3])).reason,
    "no-nearby-permitted-road",
  );
});
test("barriers and unsupported via-way restrictions are conservative", () => {
  const n = nodes.map((row) =>
    row[0] === 2 ? [...row, { barrier: "gate" }] : row,
  );
  const g = buildGraph(
    data([way(100, [1, 2]), way(200, [2, 3]), way(300, [4, 5])], [], n),
  );
  assert.equal(calculateRoute(g, start, end).status, "unavailable");
  const relation = [
    999,
    [
      ["w", 100, "from"],
      ["w", 200, "via"],
      ["w", 300, "to"],
    ],
    { type: "restriction", restriction: "no_left_turn" },
  ];
  const via = buildGraph(
    data(
      [
        way(100, [1, 2]),
        way(200, [2, 3]),
        way(300, [3, 5]),
        way(400, [1, 4, 5]),
      ],
      [relation],
    ),
  );
  assert.equal(via.stats.unsupportedRestrictions, 1);
  assert.ok(via.edges.every((e) => e.way === 400));
});
test("static ETA honors numeric speed limits and never claims traffic data", () => {
  const normal = calculateRoute(
    buildGraph(data([way(1, [1, 2])])),
    start,
    junction,
  );
  const slow = calculateRoute(
    buildGraph(data([way(1, [1, 2], { maxspeed: "10" })])),
    start,
    junction,
  );
  assert.ok(slow.durationSeconds > normal.durationSeconds);
  assert.equal(normal.distanceMeters, slow.distanceMeters);
  assert.equal(slow.etaKind, "static-estimate");
});
test("guidance tracks route progress, ignores inaccurate/stale fixes and gives turns and arrival", () => {
  const route = calculateRoute(
    buildGraph(data([way(100, [1, 2]), way(200, [2, 3])])),
    start,
    end,
  );
  let state = startGuidance();
  const now = 1700000000000;
  state = advanceGuidance(
    route,
    { ...start, accuracy: 5, speed: 5, heading: 90, timestamp: now },
    state,
    now,
  );
  assert.equal(state.status, "guiding");
  assert.equal(state.next.type, "left");
  assert.ok(state.distanceToTurnMeters > 100);
  const weak = advanceGuidance(
    route,
    { ...junction, accuracy: 100, speed: 8, timestamp: now + 9000 },
    state,
    now + 9000,
  );
  assert.equal(weak.status, "gps-unavailable");
  assert.equal(weak.progressMeters, state.progressMeters);
  assert.equal(weak.next, null);
  const q = p(6.95, 126.2007);
  state = advanceGuidance(
    route,
    { ...q, accuracy: 5, speed: 8, heading: 90, timestamp: now + 10000 },
    state,
    now + 10000,
  );
  assert.ok(state.progressMeters > 60);
  assert.equal(state.next.type, "left");
  const dup = advanceGuidance(
    route,
    { ...start, accuracy: 5, speed: 8, timestamp: now + 10000 },
    state,
    now + 10000,
  );
  assert.equal(dup.status, "gps-unavailable");
  assert.equal(dup.progressMeters, state.progressMeters);
  state = advanceGuidance(
    route,
    { ...junction, accuracy: 5, speed: 4, heading: 0, timestamp: now + 18000 },
    state,
    now + 18000,
  );
  assert.ok(state.progressMeters > 100);
  state = advanceGuidance(
    route,
    { ...end, accuracy: 5, speed: 0, timestamp: now + 33000 },
    state,
    now + 33000,
  );
  assert.equal(state.status, "arrived");
  assert.equal(state.remainingMeters, 0);
});
test("unknown mobile GPS speed requires fresh stable endpoint fixes and keeps confirmed arrival stable", () => {
  const route = calculateRoute(
    buildGraph(data([way(100, [1, 2]), way(200, [2, 3])])),
    start,
    end,
  );
  const startedAt = 1700000000000;
  let state = startGuidance();
  const fix = (point, seconds, speed = null, accuracy = 5) => {
    const timestamp = startedAt + seconds * 1000;
    state = advanceGuidance(
      route,
      { ...point, accuracy, speed, heading: null, timestamp },
      state,
      timestamp,
    );
    return state.status;
  };
  assert.equal(fix(start, 0), "guiding");
  assert.equal(fix(junction, 15), "guiding");
  assert.equal(fix(end, 30), "guiding", "one unknown-speed location is not arrival");
  assert.equal(fix(end, 31), "guiding", "confirmation must span at least two seconds");
  assert.equal(fix(end, 32, null, 50), "gps-unavailable");
  assert.equal(fix(end, 33), "guiding", "weak fixes reset confirmation");
  assert.equal(fix(end, 35, 8), "guiding", "reported motion cannot confirm arrival");
  assert.equal(fix(end, 36), "guiding");
  assert.equal(fix({ lat: end.lat - 0.00008, lon: end.lon }, 38), "guiding", "moving endpoint fixes must not confirm arrival");
  assert.equal(fix(end, 40), "guiding");
  assert.equal(fix(end, 42), "arrived");
  assert.equal(fix(end, 43), "arrived", "stationary unknown-speed callbacks must not undo arrival");
  assert.equal(state.remainingMeters, 0);
});
test("weak GPS interrupts consecutive off-route confirmation and hides stale turn metrics", () => {
  const route = calculateRoute(
    buildGraph(data([way(100, [1, 2]), way(200, [2, 3])])),
    start,
    end,
  );
  let g = startGuidance();
  const next = (point, timestamp, accuracy) =>
    (g = advanceGuidance(route, { ...point, timestamp, accuracy, speed: null }, g, timestamp));
  assert.equal(next(start, 10000, 5).status, "guiding");
  assert.equal(next(p(6.96, 126.21), 12000, 5).status, "checking-position");
  assert.equal(next(p(6.96, 126.21), 13000, 80).status, "gps-unavailable");
  assert.equal(g.remainingMeters, null);
  assert.equal(g.matchedLocation, null);
  assert.equal(next(p(6.96, 126.21), 14000, 5).status, "checking-position");
  assert.equal(next(p(6.96, 126.21), 15000, 5).status, "off-route");
});
test("two reliable off-route observations request rerouting, not a fabricated connector", () => {
  const route = calculateRoute(
    buildGraph(data([way(100, [1, 2]), way(200, [2, 3])])),
    start,
    end,
  );
  const a = advanceGuidance(
    route,
    {
      lat: 6.96,
      lon: 126.21,
      accuracy: 5,
      speed: 8,
      heading: 0,
      timestamp: 10000,
    },
    startGuidance(),
    10000,
  );
  assert.equal(a.status, "checking-position");
  assert.equal(a.rerouteRequired, false);
  const b = advanceGuidance(
    route,
    {
      lat: 6.961,
      lon: 126.21,
      accuracy: 5,
      speed: 8,
      heading: 0,
      timestamp: 20000,
    },
    a,
    20000,
  );
  assert.equal(b.status, "off-route");
  assert.equal(b.rerouteRequired, true);
  assert.equal(b.next, null);
});
let realGraph;
test("actual OSM-derived data has verified provenance; real road geometry, way IDs and safe failure", () => {
  const { dataset, sha256 } = loadMatiDataset();
  assert.equal(
    sha256,
    "68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35",
  );
  assert.equal(dataset.source.snapshot, "2026-12-23T00:24:18Z");
  assert.equal(dataset.source.license, "ODbL-1.0");
  assert.equal(dataset.nodes.length, 65735);
  assert.equal(dataset.ways.length, 3747);
  assert.equal(dataset.restrictions.length, 122);
  realGraph = buildGraph(dataset, "car");
  const baywalk = p(6.95012, 126.21707),
    dorsu = p(6.93227, 126.25522);
  const route = calculateRoute(realGraph, baywalk, dorsu);
  assert.equal(route.status, "ready");
  assert.ok(route.distanceMeters > 6000 && route.distanceMeters < 9000);
  assert.ok(route.steps.length > 3);
  assert.equal(route.geometry.coordinates.length, route.segments.length + 1);
  const byWay = new Map();
  for (const s of realGraph.segments) {
    const wid = s.edges[0].way,
      list = byWay.get(wid) || [];
    list.push(s);
    byWay.set(wid, list);
  }
  for (const [i, step] of route.segments.entries()) {
    const [alon, alat] = route.geometry.coordinates[i],
      [blon, blat] = route.geometry.coordinates[i + 1];
    assert.ok(
      byWay
        .get(step.wayId)
        .some(
          (s) =>
            project(p(alat, alon), s.a, s.b).distance < 0.05 &&
            project(p(blat, blon), s.a, s.b).distance < 0.05,
        ),
    );
  }
  const beach = calculateRoute(realGraph, baywalk, p(6.92443, 126.28302));
  assert.equal(beach.status, "unavailable");
  assert.equal(beach.reason, "no-nearby-permitted-road");
  assert.equal(beach.route, null);
});
test("standalone loopback HTTP API serves health and real routes without calling existing backend", async () => {
  const server = createRoutingServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = `http://127.0.0.1:${server.address().port}`;
  try {
    const h = await (await fetch(root + "/v1/health")).json();
    assert.equal(h.productionReady, false);
    assert.equal(h.nodes, 65735);
    const request = async (body, headers = {}) =>
      fetch(root + "/v1/route", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const route = await request({
      from: p(6.95744, 126.20773),
      to: p(6.9568, 126.20755),
      profile: "car",
    });
    assert.equal(route.status, 200);
    assert.equal((await route.json()).status, "ready");
    assert.equal(
      (await request({ from: start, to: end, profile: "pedicab" })).status,
      400,
    );
    assert.equal(
      (await request({ from: start, to: p(0, 0), profile: "car" })).status,
      422,
    );
    assert.equal(
      (
        await request(
          { from: start, to: end, profile: "car" },
          { Origin: "https://other.example" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request({
          from: start,
          to: end,
          profile: "car",
          padding: "x".repeat(5000),
        })
      ).status,
      413,
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
