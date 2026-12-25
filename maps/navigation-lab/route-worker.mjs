// All route searches and graph preparation run in this browser worker.
import {
  buildGraph,
  calculateRoute,
  profiles,
} from "../road-routing/router.mjs";
import "../../web/coverage.js";
const MANAGED = new URL(import.meta.url).searchParams.has("managed");
const SNAPSHOT_SHA =
  "68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
const point = (p) =>
  p &&
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lon) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lon) <= 180;
let dataset = null;
const graphs = new Map();
async function boot() {
  const response = await fetch(
    new URL("../road-routing/mati-osm.json.gz", import.meta.url),
    { cache: "no-store", credentials: MANAGED ? "same-origin" : "omit" },
  );
  if (!response.ok) throw Error("Road snapshot unavailable");
  const bytes = await response.arrayBuffer();
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (c) => c.toString(16).padStart(2, "0"),
  ).join("");
  if (hash !== SNAPSHOT_SHA) throw Error("Road snapshot checksum mismatch");
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  dataset = JSON.parse(await new Response(stream).text());
  if (
    dataset.source.license !== "ODbL-1.0" ||
    !Array.isArray(dataset.nodes) ||
    !Array.isArray(dataset.ways)
  )
    throw Error("Invalid snapshot");
  const nodes = new Map(dataset.nodes.map((row) => [row[0], row]));
  const roads = dataset.ways.map(([, refs, tags]) => {
    const coords = new Float64Array(refs.length * 2);
    refs.forEach((id, i) => {
      const row = nodes.get(id);
      if (!row) throw Error("Missing road node");
      coords[2 * i] = row[2];
      coords[2 * i + 1] = row[1];
    });
    const kind = /^(motorway|trunk|primary)(_|$)/.test(tags.highway)
      ? 2
      : /^(secondary|tertiary|unclassified)(_|$)/.test(tags.highway)
        ? 1
        : 0;
    return {
      coords,
      kind,
      name: typeof tags.name === "string" ? tags.name : null,
    };
  });
  postMessage(
    {
      type: "ready",
      roads,
      counts: { nodes: dataset.nodes.length, ways: dataset.ways.length },
      source: dataset.source,
    },
    roads.map((r) => r.coords.buffer),
  );
}
const loading = boot().catch(() => {
  postMessage({
    type: "fatal",
    message:
      "Could not verify or load the local OSM snapshot. Refresh to try again.",
  });
});
self.onmessage = async ({ data }) => {
  if (data?.type !== "route") return;
  await loading;
  let result = { status: "unavailable", reason: "routing-unavailable" };
  try {
    const { from, to, profile } = data;
    if (!dataset) throw Error("Not loaded");
    if (!point(from) || !point(to) || !profiles.includes(profile))
      result = { status: "unavailable", reason: "invalid-parameters" };
    else if (
      !globalThis.matiArea.contains([from.lat, from.lon]) ||
      !globalThis.matiArea.contains([to.lat, to.lon])
    )
      result = { status: "unavailable", reason: "outside-mati-service-area" };
    else {
      if (!graphs.has(profile))
        graphs.set(profile, buildGraph(dataset, profile));
      let graph=graphs.get(profile), advisory, segmentKey;
      if(MANAGED){
        const response=await fetch("/v1/advisories",{cache:"no-store",credentials:"same-origin",signal:AbortSignal.timeout(10000)});
        if(!response.ok)throw Error("management unavailable");
        advisory=await response.json();
        if(advisory.snapshotSha256!==SNAPSHOT_SHA||advisory.environment!=="isolated-testing"||
           !Number.isSafeInteger(advisory.revision)||!Number.isFinite(advisory.asOf)||Math.abs(Date.now()-advisory.asOf)>60000)throw Error("management unavailable");
        const overlay=await import("../traffic-management/overlay.mjs");segmentKey=overlay.segmentKey;
        graph=overlay.applyOverlay(graph,advisory.closures,advisory.traffic.filter(t=>t.expiresAt>Date.now())).graph;
      }
      result = calculateRoute(graph, from, to);
      if(MANAGED&&result.status==="ready"){
        result.management={revision:advisory.revision,asOf:advisory.asOf,nextTrafficExpiry:advisory.nextTrafficExpiry};
        result.segmentKeys=[...new Set(result.segments.map(s=>segmentKey(s.wayId,s.fromNodeId,s.toNodeId)))];
        result.etaKind=advisory.traffic.length?"test-traffic-estimate":"static-estimate";
      }
      if (result.status === "ready") {
        const points = result.geometry.coordinates;
        const outsideVertices = points.filter(
          ([lon, lat]) => !globalThis.matiArea.contains([lat, lon]),
        ).length;
        result.coverage = {
          leavesMati: outsideVertices > 0,
          outsideVertices,
          totalVertices: points.length,
        };
      }
    }
  } catch {
    /* Fail closed; never substitute a straight-line route. */
  }
  postMessage({ type: "route", requestId: data.requestId, result });
};
