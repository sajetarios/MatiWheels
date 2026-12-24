// Standalone local development API; use a separate deployment and credentials for any future rollout.
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { loadMatiDataset } from "../road-routing/load.mjs";
import { buildGraph, calculateRoute, profiles } from "../road-routing/router.mjs";
import { routeCaution } from "../navigation-lab/access-waypoints.mjs";
import { applyOverlay, directedKey, edgeIndex, segmentKey, trafficIndicator } from "./overlay.mjs";
import { InputError, openTrafficStore } from "./store.mjs";
import "../../web/coverage.js";
const digest = value => createHash("sha256").update(value).digest();
const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type":"application/json; charset=utf-8",
    "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer" });
  res.end(JSON.stringify(body));
};
const object = (q, keys) => q && typeof q === "object" && !Array.isArray(q) &&
  Object.keys(q).every(k => keys.includes(k));
const point = p => object(p, ["lat","lon"]) && Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
  Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
async function readJSON(req) {
  if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new InputError(415,"json-required");
  let length = 0;
  const parts = [];
  for await (const b of req) {
    length += b.length;
    if (length > 256 * 1024) throw new InputError(413,"body-too-large");
    parts.push(b);
  }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); }
  catch { throw new InputError(400,"invalid-json"); }
}
const summary = (s, sha) => ({
  revision:s.revision, snapshotSha256:sha, asOf:s.asOf,
  closedSegments:s.closures.length,
  reviewRequired:s.closures.filter(c => c.state === "review-required").length,
  observedDirectedSegments:s.traffic.length,
  trafficSource:"operator-verified-aggregate-only",
  // Revision changes on writes; time also affects freshness, so clients must refresh.
  nextTrafficExpiry:s.traffic.length ? s.traffic.reduce((min,t)=>Math.min(min,t.expiresAt),Infinity) : null,
  realtimeTrafficFeed:false, productionReady:false,
});
export function createTrafficServer({ directory, adminToken, reporterToken, clock = Date.now,
  // Test fixtures only; CLI always uses the verified pinned extract.
  roadData = loadMatiDataset(), area = globalThis.matiArea } = {}) {
  if (typeof adminToken !== "string" || typeof reporterToken !== "string" ||
      adminToken.length < 32 || reporterToken.length < 32 || adminToken === reporterToken)
    throw Error("Separate admin and reporter tokens of at least 32 characters are required");
  const adminHash = digest(adminToken), reporterHash = digest(reporterToken);
  const {dataset, sha256} = roadData;
  const graphs = new Map(profiles.map(profile => [profile, buildGraph(dataset,profile)]));
  const index = edgeIndex(graphs);
  const store = openTrafficStore(directory, sha256, index);
  const role = req => {
    const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization || "");
    if (!match) return null;
    const hash = digest(match[1]);
    return timingSafeEqual(hash, adminHash) ? "admin" : timingSafeEqual(hash, reporterHash) ? "reporter" : null;
  };
  const server = createServer(async (req,res) => {
    const fail = (status,reason) => {
      if (!res.headersSent) json(res,status,{status:"unavailable",reason});
    };
    if (!/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host || "") ||
      req.socket.remoteAddress !== "127.0.0.1" ||
      req.headers.origin || ["cross-site","same-site"].includes(req.headers["sec-fetch-site"]))
      return fail(403,"local-only");
    const who = role(req);
    if (!who) return fail(401,"authentication-required");
    const now = clock(), method = req.method;
    try {
      const url = new URL(req.url,"http://127.0.0.1");
      const path = url.pathname;
      if (path.startsWith("/v1/admin/") && who !== "admin") return fail(403,"admin-required");
      if (method === "GET" && path === "/v1/health") {
        return json(res,200,{service:"Mati Maps Road Closure & Traffic",mode:"local-development",
          source:dataset.source, ...summary(store.current(now),sha256)});
      }
      if (method === "GET" && path === "/v1/advisories") {
        const s = store.current(now), closedKeys=new Set(s.closures.map(c=>c.segmentKey));
        return json(res,200,{...summary(s,sha256), closures:s.closures.map(c => ({...c, segment:index.segments.get(c.segmentKey)})),
          traffic:s.traffic.map(t => {
            const e=index.directed.get(t.directedKey);
            const segment=index.segments.get(segmentKey(t.wayId,t.fromNodeId,t.toNodeId));
            return { ...t, ...trafficIndicator(e,t), segment,
              closed:closedKeys.has(segment.key) };
          })});
      }
      if (method === "GET" && path === "/v1/segments") {
        const way = url.searchParams.get("wayId");
        if (!way || !/^\d+$/.test(way)) return fail(400,"wayId-required");
        const segments = [...index.segments.values()].filter(s => String(s.wayId) === way);
        if (!segments.length) return fail(404,"no-permitted-segments");
        return json(res,200,{snapshotSha256:sha256,segments});
      }
      if (method === "GET" && path === "/v1/admin/reports")
        return json(res,200,{reports:store.reports()});
      if (method === "POST" && path === "/v1/reports")
        return json(res,201,store.record(await readJSON(req),clock()));
      let match;
      if (method === "POST" && (match=/^\/v1\/admin\/reports\/([a-f0-9-]{36})\/review$/.exec(path)))
        return json(res,200,store.review(match[1],await readJSON(req),clock()));
      if (method === "POST" && (match=/^\/v1\/admin\/closures\/(\d+:\d+:\d+)\/renew$/.exec(path)))
        return json(res,200,store.renew(match[1],await readJSON(req),clock()));
      if (method === "POST" && (match=/^\/v1\/admin\/closures\/(\d+:\d+:\d+)\/reopen$/.exec(path)))
        return json(res,200,store.reopen(match[1],await readJSON(req),clock()));
      if (method === "POST" && path === "/v1/admin/traffic")
        return json(res,201,store.observe(await readJSON(req),clock()));
      if (method === "POST" && path === "/v1/route/check") {
        const q = await readJSON(req);
        if (!object(q,["snapshotSha256","segmentKeys"]) || q.snapshotSha256 !== sha256 ||
          !Array.isArray(q.segmentKeys) || q.segmentKeys.length > 10000 ||
          q.segmentKeys.some(k => typeof k !== "string" || !index.segments.has(k)))
          return fail(400,"invalid-route-segments-or-snapshot");
        const s = store.current(clock()), keys = new Set(q.segmentKeys);
        const blockedSegments = s.closures.filter(c => keys.has(c.segmentKey)).map(c => c.segmentKey);
        return json(res,200,{...summary(s,sha256),rerouteRequired:blockedSegments.length>0,blockedSegments});
      }
      if (method === "POST" && path === "/v1/route") {
        const q = await readJSON(req);
        if (!object(q,["from","to","profile"]) || !point(q.from) || !point(q.to) || !profiles.includes(q.profile))
          return fail(400,"invalid-parameters");
        if (![q.from,q.to].every(p=>area.contains([p.lat,p.lon]))) return fail(422,"outside-mati-service-area");
        const s=store.current(clock()), overlay=applyOverlay(graphs.get(q.profile),s.closures,s.traffic);
        const route=calculateRoute(overlay.graph,q.from,q.to), management=summary(s,sha256);
        if (route.status !== "ready")
          return json(res,422,{...route,management,advice:"No permitted route under current known restrictions; do not cross a closure."});
        route.coverage = {leavesMati: route.geometry.coordinates.some(([lon,lat])=>!area.contains([lat,lon]))};
        const caution=routeCaution(route,[{point:q.from},{point:q.to}]);
        const keys = new Set();
        let observedSegments=0;
        for (const segment of route.segments) {
          segment.segmentKey=segmentKey(segment.wayId,segment.fromNodeId,segment.toNodeId);
          keys.add(segment.segmentKey);
          const t=overlay.trafficByEdge.get(directedKey(q.profile,segment.wayId,segment.fromNodeId,segment.toNodeId));
          segment.traffic=t || null;
          if (t) observedSegments++;
        }
        return json(res,200,{...route,caution,management,segmentKeys:[...keys],
          traffic:observedSegments ? "partial-or-full-operator-observations" : "unavailable",
          etaKind:observedSegments ? "operator-observed-traffic-estimate" : "static-estimate",
          trafficCoverage:{observedSegments,totalSegments:route.segments.length},
          advisory:"Known closures excluded; absence of a report does not establish that a road is open."});
      }
      return fail(404,"not-found");
    } catch (e) {
      if (e instanceof InputError) return fail(e.status,e.message);
      // Never return credentials, filesystem paths or storage internals.
      return fail(503,"traffic-management-unavailable");
    }
  });
  server.requestTimeout=15000;
  server.headersTimeout=10000;
  server.on("close",()=>store.close());
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port=Number(process.env.MATI_TRAFFIC_PORT || 8790);
  if (!Number.isInteger(port) || port<1024 || port>65535) throw Error("Invalid port");
  createTrafficServer({directory:process.env.MATI_TRAFFIC_DATA_DIR,
    adminToken:process.env.MATI_TRAFFIC_ADMIN_TOKEN,reporterToken:process.env.MATI_TRAFFIC_REPORTER_TOKEN})
    .listen(port,"127.0.0.1",()=>console.log(`Mati Maps traffic development API: http://127.0.0.1:${port}`));
}
