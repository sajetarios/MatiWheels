// Optional, standalone local-only development API. Never imported by the existing Worker.
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { loadMatiDataset } from "./load.mjs";
import { buildGraph, calculateRoute, profiles } from "./router.mjs";
import "../../web/coverage.js";
const point = (p) =>
  p &&
  typeof p === "object" &&
  !Array.isArray(p) &&
  Object.keys(p).length === 2 &&
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lon);
function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}
export function createRoutingServer() {
  const { dataset, sha256 } = loadMatiDataset();
  const graphs = new Map();
  let busy = false;
  const graph = (profile) => {
    if (!graphs.has(profile)) graphs.set(profile, buildGraph(dataset, profile));
    return graphs.get(profile);
  };
  return createServer(async (req, res) => {
    const reject = (status, reason) =>
      send(res, status, { status: "unavailable", reason });
    if (
      !/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host || "") ||
      req.headers.origin ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return reject(403, "local-only");
    if (req.url === "/v1/health" && req.method === "GET")
      return send(res, 200, {
        service: "Mati Maps OSM Routing",
        mode: "local-development",
        source: dataset.source,
        compressedSha256: sha256,
        nodes: dataset.nodes.length,
        wayRuns: dataset.ways.length,
        restrictionRelations: dataset.restrictions.length,
        profiles,
        traffic: "unavailable",
        productionReady: false,
      });
    if (req.url !== "/v1/route") return reject(404, "not-found");
    if (req.method !== "POST") return reject(405, "post-required");
    if (
      req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
      "application/json"
    )
      return reject(415, "json-required");
    if (busy) return reject(429, "busy");
    busy = true;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) {
          reject(413, "body-too-large");
          return;
        }
        chunks.push(chunk);
      }
      let q;
      try {
        q = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return reject(400, "invalid-json");
      }
      if (
        !q ||
        typeof q !== "object" ||
        Object.keys(q).some((k) => !["from", "to", "profile"].includes(k)) ||
        !point(q.from) ||
        !point(q.to) ||
        !profiles.includes(q.profile)
      )
        return reject(400, "invalid-parameters");
      if (
        !globalThis.matiArea.contains([q.from.lat, q.from.lon]) ||
        !globalThis.matiArea.contains([q.to.lat, q.to.lon])
      )
        return reject(422, "outside-mati-service-area");
      const route = calculateRoute(graph(q.profile), q.from, q.to);
      return send(res, route.status === "ready" ? 200 : 422, route);
    } catch {
      return reject(503, "routing-unavailable");
    } finally {
      busy = false;
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.MATI_ROUTING_PORT || 8788);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Invalid port");
  createRoutingServer().listen(port, "127.0.0.1", () =>
    console.log(
      `Mati Maps OSM routing development API: http://127.0.0.1:${port}`,
    ),
  );
}
