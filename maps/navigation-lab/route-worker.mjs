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
  const url=new URL("../road-routing/mati-osm.json.gz"+(MANAGED?"?snapshot="+SNAPSHOT_SHA:""), import.meta.url);
  let bytes;
  for(let attempt=0;attempt<(MANAGED?2:1);attempt++){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    try{
      const response=await fetch(url,{cache:MANAGED?"default":"no-store",credentials:MANAGED?"same-origin":"omit",signal:controller.signal});
      if(!response.ok)throw Error("Road snapshot unavailable");
      bytes=await response.arrayBuffer();break;
    }catch(error){if(!MANAGED||attempt===1)throw error;}
    finally{clearTimeout(timer)}
  }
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
  // Hosted navigation uses the same authoritative API as integrations. Do not build
  // large duplicate client routing graphs on phones; only road rendering is local.
  if(MANAGED){
    try{
      const {requestJson,ENVIRONMENT,SNAPSHOT}=await import("/assets/service-client.mjs");
      const result=await requestJson("/v1/route",{from:data.from,to:data.to,profile:data.profile},{timeout:25000,retries:1});
      if(result.status!=="ready"||result.management?.environment!==ENVIRONMENT||result.management?.snapshotSha256!==SNAPSHOT||!Array.isArray(result.segmentKeys))throw Error("invalid-service-response");
      postMessage({type:"route",requestId:data.requestId,result});
    }catch(error){postMessage({type:"route",requestId:data.requestId,result:{status:"unavailable",reason:error.reason||error.message||"routing-unavailable"}})}
    return;
  }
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
      result = calculateRoute(graphs.get(profile), from, to);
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
