// Mati Maps v1: an isolated, first-party API over the reviewed local catalog.
// No provider credentials, outbound requests, ride data or database writes.
import "../web/coverage.js";
import "../web/locations.js";

export const MATI_MAPS_ROOT = "/api/maps/v1";
const dataset = "v0.53-osm-2026-12-20";
const attribution = Object.freeze({
  places: "© OpenStreetMap contributors · OpenMapTiles · OpenFreeMap; other source records as documented",
  license: "https://opendatacommons.org/licenses/odbl/1-0/",
  source: "https://www.openstreetmap.org/copyright",
  provenance: "maps/README.md and maps/location-search-sources.json",
  boundaries: "Existing Mati PSGC/OCHA barangay boundary snapshot (approximate service-area geometry)",
});
const rows = globalThis.matiLocations;
const area = globalThis.matiArea;
const normalize = globalThis.matiPlaceSearch.normalize;
const localAliases = Object.freeze({
  "City Hall": ["Mati City Hall", "Munisipyo"],
  "Bus Terminal": ["Mati Bus Terminal", "Bus station", "Terminal"],
  "Mati Public Market": ["Palengke", "Merkado", "Public Market"],
  "DOrSU": ["Davao Oriental State University", "DOSCST"],
  "Subangan": ["Subangan Museum", "Davao Oriental Provincial Museum"],
  "Mati Airport": ["MXI", "RPMQ", "Imelda R. Marcos Airport"],
});
let cachedIndex;
const catalog = () => cachedIndex ??= rows.map(([name, lat, lon, category = "Landmark"], id) => {
  const base = name.split(" · ")[0];
  const aliases = [...(globalThis.matiLocationAliases[name] || []), ...(localAliases[base] || [])];
  const names = [name, base, ...aliases].map(normalize);
  return { id, name, lat, lon, category, names, tokens: [...new Set([...names, normalize(category)].join(" ").split(" "))] };
});
const barangays = area.barangays();
const barangayNames = new Map(barangays.map(b => [b.id, b.name]));
const headers = Object.freeze({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
const respond = (data, status = 200, extra = {}) => Response.json(data, { status, headers: { ...headers, ...extra } });
const failure = (status, code, message, extra) => respond({ error: { code, message } }, status, extra);
const success = data => respond({ apiVersion: "1", dataset, attribution, ...data });
const isCoordinate = p => p && typeof p === "object" && !Array.isArray(p) && Object.keys(p).length === 2 &&
  Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
const coordinates = p => [p.lat, p.lon];
const barangayFor = p => {
  const id = area.locate(coordinates(p));
  return id === null ? null : { id, name: barangayNames.get(id) };
};
const place = record => ({ id: record.id, name: record.name, category: record.category,
  location: { lat: record.lat, lon: record.lon }, barangay: barangayFor(record),
  approximate: true, source: "local-snapshot" });

// Great-circle distance is NOT road distance, travel time, or a fare input.
export function straightLineMeters(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371008.8 * 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h)))));
}

function findPlaces(query, limit) {
  const words = query.split(" ");
  const scored = [];
  for (const row of catalog()) {
    if (!words.every(word => row.tokens.some(token => token.startsWith(word)))) continue;
    const rank = row.names.includes(query) ? 3 : row.names.some(n => n.startsWith(query)) ? 2 : 1;
    scored.push({ row, rank });
  }
  return scored.sort((a, b) => b.rank - a.rank || a.row.id - b.row.id).slice(0, limit).map(x => place(x.row));
}

// Strict byte limit including chunked bodies; the response never echoes inputs.
async function readBody(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return { error: failure(415, "JSON_REQUIRED", "Use application/json.") };
  const reader = request.body?.getReader();
  if (!reader) return { error: failure(400, "INVALID_BODY", "A JSON object is required.") };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, body = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) {
        await reader.cancel().catch(() => {});
        return { error: failure(413, "BODY_TOO_LARGE", "Request exceeds 2048 bytes.") };
      }
      body += decoder.decode(value, { stream: true });
    }
    const data = JSON.parse(body + decoder.decode());
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("object required");
    return { data };
  } catch {
    await reader.cancel().catch(() => {});
    return { error: failure(400, "INVALID_BODY", "A valid JSON object is required.") };
  } finally { reader.releaseLock(); }
}
const allowed = (data, keys) => Object.keys(data).every(key => keys.includes(key));

export async function matiMaps(request, env, { official = false, device = false } = {}) {
  const url = new URL(request.url);
  // Phase 1 is explicitly local-only, never on a deployed host or official build.
  if (official || device || env.OFFICIAL_DB || env.MW_PRODUCTION_MODE === "true" ||
      env.MW_MATI_MAPS_API_ENABLED !== "true" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    return failure(404, "NOT_FOUND", "Mati Maps API is not enabled here.");
  const origin = request.headers.get("Origin");
  if ((origin && origin !== url.origin) || request.headers.get("Sec-Fetch-Site")?.toLowerCase() === "cross-site")
    return failure(403, "ORIGIN_DENIED", "Origin denied.");
  if (url.search) return failure(400, "QUERY_NOT_ALLOWED", "Use the JSON request body for search and coordinates.");
  if (!url.pathname.startsWith(MATI_MAPS_ROOT + "/")) return failure(404, "NOT_FOUND", "Unknown endpoint.");
  const endpoint = url.pathname.slice(MATI_MAPS_ROOT.length + 1);
  const readOnly = ["capabilities", "barangays"].includes(endpoint) || /^places\/\d{1,6}$/.test(endpoint);
  const withBody = ["search", "reverse", "coverage", "distance", "route"].includes(endpoint);
  if (!readOnly && !withBody) return failure(404, "NOT_FOUND", "Unknown endpoint.");
  if (request.method !== (readOnly ? "GET" : "POST"))
    return failure(405, "METHOD_NOT_ALLOWED", "Unsupported method.", { Allow: readOnly ? "GET" : "POST" });

  if (endpoint === "capabilities") return success({
    name: "Mati Maps API", mode: "local-development", places: rows.length, barangays: barangays.length,
    coordinateOrder: "named lat and lon (WGS84 degrees)",
    catalog: { kind: "static-snapshot", includesAdminOverrides: false, suitableForBooking: false },
    displayTiles: { staticTemplate: "/mati/{z}/{x}/{y}.pbf", r2Template: "/api/mati/{z}/{x}/{y}.pbf", minZoom: 10, maxZoom: 14,
      bounds: { west: 126.09, south: 6.84, east: 126.39, north: 7.05 }, displayOnly: true },
    services: { search: true, reverse: true, coverage: true, straightLineDistance: true,
      roadRouting: false, turnByTurn: false, liveTraffic: false, externalProviders: false },
    providers: { tomtom: "disabled", otherExternal: "disabled" },
    notice: "Local catalog and map-display coverage differ. No road graph or live traffic. Confirm exact entrances and current access independently.",
  });
  if (endpoint === "barangays") return success({ results: barangays });
  if (endpoint.startsWith("places/")) {
    const id = Number(endpoint.slice(7));
    const record = catalog()[id];
    return record ? success({ result: place(record) }) : failure(404, "PLACE_NOT_FOUND", "Unknown place ID.");
  }
  const { data, error } = await readBody(request);
  if (error) return error;
  if (endpoint === "route") return failure(503, "ROAD_NETWORK_NOT_READY", "Road routing is not available; no straight-line substitute is returned.");
  if (endpoint === "search") {
    const limit = data.limit ?? 10;
    if (!allowed(data, ["query", "limit"]) || typeof data.query !== "string" || data.query.length > 100 ||
        !Number.isInteger(limit) || limit < 1 || limit > 20)
      return failure(400, "INVALID_SEARCH", "Provide a search query up to 100 characters and a limit of 1–20.");
    const query = normalize(data.query);
    if (query.length < 2 || query.split(" ").length > 8)
      return failure(400, "INVALID_SEARCH", "Provide a search query of 2 or more characters and at most 8 words.");
    return success({ results: findPlaces(query, limit), snapshotOnly: true });
  }
  if (endpoint === "distance") {
    if (!allowed(data, ["from", "to"]) || !isCoordinate(data.from) || !isCoordinate(data.to))
      return failure(400, "INVALID_COORDINATE", "Supply from and to as numeric lat/lon objects.");
    if (!barangayFor(data.from) || !barangayFor(data.to))
      return failure(422, "OUTSIDE_SERVICE_AREA", "Both points must be within Mati's approximate service area.");
    return success({ meters: straightLineMeters(data.from, data.to), method: "great-circle", roadDistance: false, usableForFare: false });
  }
  if (!allowed(data, ["lat", "lon"]) || !isCoordinate(data))
    return failure(400, "INVALID_COORDINATE", "Supply numeric lat and lon.");
  const barangay = barangayFor(data);
  if (endpoint === "coverage") return success({ inServiceArea: barangay !== null, barangay, approximate: true, roadAccessVerified: false });
  if (!barangay) return success({ inServiceArea: false, barangay: null, nearest: null, approximate: true });
  let nearest = null, meters = 1501;
  for (const record of catalog()) {
    const distance = straightLineMeters(data, record);
    if (distance >= meters || distance > 1500) continue;
    if (!barangayFor(record)) continue;
    nearest = record; meters = distance;
  }
  return success({ inServiceArea: true, barangay, nearest: nearest ? { ...place(nearest), distanceMeters: meters } : null, approximate: true });
}
