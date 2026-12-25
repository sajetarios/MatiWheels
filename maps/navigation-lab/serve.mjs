// Read-only loopback static preview. No API endpoints, request logging, or production changes.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const root = new URL("../../", import.meta.url);
export const allow = [
  ["maps/navigation-lab/index.html", "text/html; charset=utf-8"],
  ["maps/navigation-lab/lab.css", "text/css; charset=utf-8"],
  ["maps/navigation-lab/lab.mjs", "text/javascript; charset=utf-8"],
  ["maps/navigation-lab/road-map.mjs", "text/javascript; charset=utf-8"],
  ["maps/navigation-lab/route-worker.mjs", "text/javascript; charset=utf-8"],
  ["maps/navigation-lab/simulation.mjs", "text/javascript; charset=utf-8"],
  [
    "maps/navigation-lab/access-waypoints.mjs",
    "text/javascript; charset=utf-8",
  ],
  ["maps/navigation-lab/gps-quality.mjs", "text/javascript; charset=utf-8"],
  ["maps/navigation-lab/place-picker.mjs", "text/javascript; charset=utf-8"],
  ["maps/navigation-lab/field-report.mjs", "text/javascript; charset=utf-8"],
  ["maps/road-routing/router.mjs", "text/javascript; charset=utf-8"],
  ["maps/road-routing/guidance.mjs", "text/javascript; charset=utf-8"],
  ["maps/road-routing/mati-osm.json.gz", "application/gzip"],
  ["web/coverage.js", "text/javascript; charset=utf-8"],
  ["web/locations.js", "text/javascript; charset=utf-8"],
];
export const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
export function createLabServer() {
  const files = new Map(
    allow.map(([path, contentType]) => [
      `/${path}`,
      { contentType, body: readFileSync(new URL(path, root)) },
    ]),
  );
  return createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", CSP);
    res.setHeader(
      "Permissions-Policy",
      "geolocation=(self), microphone=(), camera=()",
    );
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    const finish = (code) => {
      res.writeHead(code);
      res.end();
    };
    if (
      !/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host || "") ||
      (req.headers.origin &&
        req.headers.origin !== `http://${req.headers.host}`) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return finish(403);
    if (!["GET", "HEAD"].includes(req.method)) return finish(405);
    if (req.url === "/" || req.url === "/maps/navigation-lab") {
      res.writeHead(302, { Location: "/maps/navigation-lab/" });
      return res.end();
    }
    const path =
      req.url === "/maps/navigation-lab/"
        ? "/maps/navigation-lab/index.html"
        : req.url;
    const file = files.get(path);
    if (!file) return finish(404);
    res.writeHead(200, {
      "Content-Type": file.contentType,
      "Content-Length": file.body.length,
    });
    res.end(req.method === "HEAD" ? undefined : file.body);
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.MATI_LAB_PORT || 8789);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Invalid port");
  createLabServer().listen(port, "127.0.0.1", () =>
    console.log(
      `Mati Maps Navigation Lab: http://127.0.0.1:${port}/maps/navigation-lab/`,
    ),
  );
}
