import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createLabServer } from "../maps/navigation-lab/serve.mjs";
import {
  toScreen,
  fromScreen,
  toWorld,
  zoomAt,
  fitCamera,
} from "../maps/navigation-lab/road-map.mjs";
import {
  makeSimulation,
  simulatedFix,
  syntheticFault,
} from "../maps/navigation-lab/simulation.mjs";
import {
  advanceGuidance,
  startGuidance,
} from "../maps/road-routing/guidance.mjs";
import { buildGraph, calculateRoute } from "../maps/road-routing/router.mjs";
import { loadMatiDataset } from "../maps/road-routing/load.mjs";
import "../web/locations.js";
const place = (i) => ({
  lat: globalThis.matiLocations[i][1],
  lon: globalThis.matiLocations[i][2],
});
const hash = "68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
const nearly = (a, b, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
const routes = new Map();
function routeFor(from, to, profile = "car") {
  const key = `${from}:${to}:${profile}`;
  if (!routes.has(key))
    routes.set(
      key,
      calculateRoute(
        buildGraph(loadMatiDataset().dataset, profile),
        place(from),
        place(to),
      ),
    );
  return routes.get(key);
}
test("map position round trip is geographic and zoom anchor is invariant", () => {
  const p = place(0),
    width = 701,
    height = 560,
    camera = { ...toWorld(place(5)), scale: 0.1 };
  const pixel = toScreen(p, camera, width, height);
  const back = fromScreen(pixel, camera, width, height);
  nearly(back.lat, p.lat);
  nearly(back.lon, p.lon);
  const zoomed = zoomAt(camera, pixel, 4, width, height);
  const projected = toScreen(p, zoomed, width, height);
  nearly(projected.x, pixel.x);
  nearly(projected.y, pixel.y);
  const roundTrip = zoomAt(zoomed, pixel, 0.25, width, height);
  nearly(roundTrip.x, camera.x);
  nearly(roundTrip.y, camera.y);
  nearly(roundTrip.scale, camera.scale);
  // Raw GPS and the same coordinate in route geometry use exactly the same projection.
  const routePoint = { lon: p.lon, lat: p.lat };
  assert.deepEqual(
    toScreen(routePoint, zoomed, width, height),
    toScreen(p, zoomed, width, height),
  );
});
test("fit camera includes all route and endpoint coordinates on desktop and phone", () => {
  const route = routeFor(0, 5);
  assert.equal(route.status, "ready");
  const points = route.geometry.coordinates
    .map(([lon, lat]) => ({ lon, lat }))
    .concat([place(0), place(5)]);
  for (const [width, height] of [
    [750, 650],
    [348, 420],
  ]) {
    const camera = fitCamera(points, width, height, 60);
    for (const p of points) {
      const s = toScreen(p, camera, width, height);
      assert.ok(
        s.x >= 59.99 &&
          s.x <= width - 59.99 &&
          s.y >= 59.99 &&
          s.y <= height - 59.99,
      );
    }
  }
});
test("synthetic city and campus journeys use real routes and reach arrival", () => {
  for (const [from, to, profile] of [
    [3, 1, "car"],
    [0, 5, "car"],
    [3, 1, "motorcycle"],
  ]) {
    const route = routeFor(from, to, profile);
    assert.equal(route.status, "ready");
    const sim = makeSimulation(route, 1000000);
    let g = startGuidance();
    let ticks = 0;
    while (!sim.done && ticks++ < 2000) {
      const fix = simulatedFix(sim);
      g = advanceGuidance(route, fix, g, fix.timestamp);
      assert.ok(["guiding", "arrived"].includes(g.status), g.status);
    }
    assert.equal(g.status, "arrived");
    assert.equal(g.remainingMeters, 0);
    assert.ok(sim.done);
    assert.ok(ticks < 2000);
  }
});
test("weak and off-route test fixes are explicit and resume recovers on actual road", () => {
  const route = routeFor(3, 1),
    sim = makeSimulation(route, 1000000);
  let g = startGuidance();
  const step = (kind, advance = false) => {
    let fix = simulatedFix(sim, 1, advance);
    if (kind) fix = syntheticFault(fix, kind);
    g = advanceGuidance(route, fix, g, fix.timestamp);
    return g;
  };
  assert.equal(step(null).status, "guiding");
  const progress = g.progressMeters;
  assert.equal(step("weak").status, "gps-unavailable");
  assert.equal(g.progressMeters, progress);
  assert.equal(step(null, true).status, "guiding");
  assert.equal(step("off-route").status, "checking-position");
  assert.equal(step("off-route").status, "off-route");
  assert.equal(g.rerouteRequired, true);
  assert.equal(step(null, true).status, "guiding");
  assert.equal(g.rerouteRequired, false);
});
async function withServer(fn) {
  const server = createLabServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const rawRequest = (base, path, opts = {}) =>
  new Promise((resolve, reject) => {
    const req = request(base, { path, ...opts }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
test("static laboratory serves only approved read-only files; no API or external origin", async () =>
  withServer(async (base) => {
    const redirect = await fetch(base, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    const page = await fetch(`${base}/maps/navigation-lab/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Navigation Lab/);
    assert.match(
      page.headers.get("content-security-policy"),
      /connect-src 'self'/,
    );
    assert.match(
      page.headers.get("permissions-policy"),
      /geolocation=\(self\)/,
    );
    assert.equal(page.headers.get("cache-control"), "no-store");
    const dataset = await fetch(`${base}/maps/road-routing/mati-osm.json.gz`);
    assert.equal(dataset.headers.get("content-type"), "application/gzip");
    assert.equal(
      createHash("sha256")
        .update(Buffer.from(await dataset.arrayBuffer()))
        .digest("hex"),
      hash,
    );
    for (const path of [
      "lab.css",
      "lab.mjs",
      "road-map.mjs",
      "route-worker.mjs",
      "simulation.mjs",
    ])
      assert.equal(
        (await fetch(`${base}/maps/navigation-lab/${path}`, { method: "HEAD" }))
          .status,
        200,
      );
    for (const path of [
      "/v1/route",
      "/api/maps/v1/route",
      "/cloud/worker.js",
      "/package.json",
      "/maps/navigation-lab/../../package.json",
      "/maps/navigation-lab/%2e%2e/serve.mjs",
      "/maps/navigation-lab/serve.mjs",
    ])
      assert.equal(await rawRequest(base, path), 404);
    assert.equal(
      await rawRequest(base, "/maps/navigation-lab/", { method: "POST" }),
      405,
    );
    assert.equal(
      await rawRequest(base, "/maps/navigation-lab/", {
        headers: { host: "external.example" },
      }),
      403,
    );
    assert.equal(
      await rawRequest(base, "/maps/navigation-lab/", {
        headers: { origin: "https://external.example" },
      }),
      403,
    );
    assert.equal(
      await rawRequest(base, "/maps/navigation-lab/", {
        headers: { "sec-fetch-site": "cross-site" },
      }),
      403,
    );
  }));
// Run the actual browser worker in Node's worker runtime with only the browser messaging
// surface adapted. The checked gzip is fetched over the local read-only HTTP server.
async function withRouteWorker(base, fn, corrupt = false) {
  const worker = new Worker(
    `const { parentPort, workerData } = require('node:worker_threads');
    globalThis.self = globalThis;
    globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer);
    const realFetch = fetch;
    globalThis.fetch = async (url, options) => {
      if (!url.pathname.endsWith('/maps/road-routing/mati-osm.json.gz')) throw Error('Unexpected network request');
      parentPort.postMessage({type:'fetch',path:'/maps/road-routing/mati-osm.json.gz'});
      if (workerData.corrupt) return new Response('bad data');
      return realFetch(workerData.base + '/maps/road-routing/mati-osm.json.gz', options);
    };
    import(workerData.file).then(() => { parentPort.on('message', data => self.onmessage({data})); });`,
    {
      eval: true,
      workerData: {
        base,
        corrupt,
        file: new URL(
          "../maps/navigation-lab/route-worker.mjs",
          import.meta.url,
        ).href,
      },
    },
  );
  const messages = [],
    waiters = [];
  worker.on("message", (msg) => {
    messages.push(msg);
    for (const waiter of waiters.splice(0)) waiter();
  });
  const wait = async (predicate) => {
    const limit = Date.now() + 15000;
    while (!messages.some(predicate)) {
      if (Date.now() > limit) throw Error("Worker response timed out");
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 100);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return messages.find(predicate);
  };
  try {
    return await fn(worker, wait, messages);
  } finally {
    await worker.terminate();
  }
}
test(
  "browser worker calculates both vehicle profiles and fails closed at unresolved pins",
  { timeout: 30000 },
  async () =>
    withServer((base) =>
      withRouteWorker(base, async (worker, wait, messages) => {
        const ready = await wait((m) => m.type === "ready");
        assert.equal(ready.counts.nodes, 65735);
        assert.equal(ready.counts.ways, 3747);
        assert.equal(ready.source.license, "ODbL-1.0");
        assert.ok(ready.roads.every((r) => r.coords instanceof Float64Array));
        let requestId = 0;
        const ask = async (from, to, profile = "car") => {
          const id = ++requestId;
          worker.postMessage({
            type: "route",
            requestId: id,
            from,
            to,
            profile,
          });
          return (await wait((m) => m.type === "route" && m.requestId === id))
            .result;
        };
        for (const profile of ["car", "motorcycle"]) {
          const r = await ask(place(3), place(1), profile);
          assert.equal(r.status, "ready");
          assert.equal(r.distanceMeters, 409);
          assert.equal(r.etaKind, "static-estimate");
        }
        const dahican = await ask(place(3), place(4));
        assert.equal(dahican.status, "unavailable");
        assert.equal(dahican.reason, "no-nearby-permitted-road");
        assert.equal(dahican.geometry, undefined);
        const cabuayaIndex = globalThis.matiLocations.findIndex(
          (r) => r[0] === "Cabuaya Integrated School",
        );
        const cabuaya = await ask(place(3), place(cabuayaIndex));
        assert.equal(cabuaya.reason, "no-permitted-connected-road");
        assert.equal(cabuaya.geometry, undefined);
        const outside = await ask(place(3), { lat: 14.6, lon: 121 });
        assert.equal(outside.reason, "outside-mati-service-area");
        assert.equal(
          (await ask(place(3), place(1), "pedicab")).reason,
          "invalid-parameters",
        );
        assert.deepEqual(
          messages.filter((m) => m.type === "fetch").map((m) => m.path),
          ["/maps/road-routing/mati-osm.json.gz"],
        );
      }),
    ),
);
test(
  "worker refuses corrupt snapshots instead of rendering or routing them",
  { timeout: 20000 },
  async () =>
    withServer((base) =>
      withRouteWorker(
        base,
        async (worker, wait, messages) => {
          const err = await wait((m) => m.type === "fatal");
          assert.match(err.message, /verify or load/);
          assert.equal(
            messages.some((m) => m.type === "ready"),
            false,
          );
        },
        true,
      ),
    ),
);
test("navigation lab contains no booking, production API, storage or external tile integrations", () => {
  const code = [
    "lab.mjs",
    "road-map.mjs",
    "route-worker.mjs",
    "simulation.mjs",
    "index.html",
  ]
    .map((file) =>
      readFileSync(
        new URL("../maps/navigation-lab/" + file, import.meta.url),
        "utf8",
      ),
    )
    .join("\n");
  assert.doesNotMatch(
    code,
    /\b(?:localStorage|sessionStorage|indexedDB|sendBeacon|XMLHttpRequest|WebSocket)\b|\/api\/|tomtom\.com|tile\.openstreetmap\.org/i,
  );
  assert.match(code, /watchPosition/);
  assert.match(code, /clearWatch/);
});
