// Routing stays in the authenticated Worker. No provider key, provider URL,
// raw response or passenger identity is returned to the browser or audit log.
import { check, id, sign } from "./security.js";
import { loadNavConfig, loadNavTelemetry, recordNavTelemetry } from "./locations-store.js";

const DAY = 86400000;
export const ROUTE_FRESH_MS = 90000;
export const ROUTE_RETENTION_MS = 600000;
// Older snapshots did not retain restriction evidence after route selection.
// They must be refreshed once rather than treated as reviewed legal routes.
const ROUTE_POLICY_VERSION = 1;
const REQUEST_GAP_MS = 30000;
const DEVIATION_GAP_MS = 3000;
const LEASE_MS = 20000;
const MAX_POINTS = 12000;
const MAX_STEP_POINTS = MAX_POINTS * 2;
const MAX_BODY = 1500000;
import { points as stops } from "./ride-rules.js";
const nonnegative = n => Number.isFinite(n) && n >= 0;
import {pin as within} from "./ride-rules.js";
const coordinate = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const safeText = (value, max = 200) => typeof value === "string"
  ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max) : "";
const sql = (db, query, ...args) => db.prepare(query).bind(...args);
const guard = (db, query, ...args) => sql(db,
  "INSERT INTO routing_abort SELECT 1 WHERE NOT EXISTS (" + query + ")", ...args);
const periods = now => ({ day: new Date(now).toISOString().slice(0, 10),
  month: new Date(now).toISOString().slice(0, 7),
  rollingStart: new Date(now - 30 * DAY).toISOString().slice(0, 10) });
const cap = (value, fallback, maximum) => value == null || value === ""
  ? fallback : /^\d+$/.test(String(value)) ? Math.min(Number(value), maximum) : 0;

export function permittedOSRM(env) {
  // The public demos forbid commercial use. A bare URL is never sufficient:
  // the operator must attest a separate license/owned deployment and free plan.
  if (env.OSRM_COMMERCIAL_USE_CONFIRMED !== "true" || env.OSRM_FREE_PLAN_CONFIRMED !== "true") return null;
  try {
    const url = new URL(env.OSRM_BASE_URL);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        !host.includes(".") || host.endsWith(".") || host === "localhost" ||
        /^[\d.:\[\]]+$/.test(host) || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host) ||
        /(?:^|\.)(?:project-osrm\.org|openstreetmap\.de|osrmroute\.com)$/.test(host)) return null;
    return url.href.replace(/\/+$/, "");
  } catch { return null; }
}

const V2_PROVIDERS = new Set(["ors", "geoapify", "valhalla"]);
const usageTable = (p) => V2_PROVIDERS.has(p) ? "routing_v2_usage" : "routing_usage";
const stateTable = (p) => V2_PROVIDERS.has(p) ? "routing_v2_state" : "routing_provider_state";
const providerAttribution = (p) => ({
  ors: "Routing: OpenRouteService · © OpenStreetMap contributors",
  geoapify: "Routing: Geoapify · © OpenStreetMap contributors",
  valhalla: "Routing: Valhalla · © OpenStreetMap contributors",
  tomtom: "Routing © TomTom",
  osrm: "Routing: OSRM · © OpenStreetMap contributors",
}[p] || "Routing: OpenStreetMap contributors");

export function permittedValhalla(env) {
  if (env.VALHALLA_COMMERCIAL_USE_CONFIRMED !== "true" || env.VALHALLA_FREE_PLAN_CONFIRMED !== "true") return null;
  try {
    const url = new URL(env.VALHALLA_BASE_URL);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        !host.includes(".") || host.endsWith(".") || host === "localhost" ||
        /^[\d.:\[\]]+$/.test(host) || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host)) return null;
    return url.href.replace(/\/+$/, "");
  } catch { return null; }
}

export function routingConfig(env) {
  const orsConfigured = typeof env.ORS_API_KEY === "string" && env.ORS_API_KEY.trim().length >= 16;
  const geoapifyConfigured = typeof env.GEOAPIFY_API_KEY === "string" && env.GEOAPIFY_API_KEY.trim().length >= 16;
  const valhallaConfigured = !!permittedValhalla(env);
  const tomtomConfigured = typeof env.TOMTOM_API_KEY === "string" && env.TOMTOM_API_KEY.trim().length >= 16;
  const osrmConfigured = !!permittedOSRM(env);
  return {
    enabled: env.ROUTING_DISABLED !== "true",
    orsConfigured,
    geoapifyConfigured,
    valhallaConfigured,
    primaryConfigured: tomtomConfigured || orsConfigured || geoapifyConfigured || valhallaConfigured,
    tomtomConfigured,
    fallbackConfigured: osrmConfigured,
    // Defaults stay strictly below each provider's published free allowance.
    ors: { monthlyLimit: cap(env.ORS_MONTHLY_LIMIT, 50000, 50000),
      dailyLimit: cap(env.ORS_DAILY_LIMIT, 1800, 2000), externalReserve: 0, minGapMs: 300 },
    geoapify: { monthlyLimit: cap(env.GEOAPIFY_MONTHLY_LIMIT, 70000, 70000),
      dailyLimit: cap(env.GEOAPIFY_DAILY_LIMIT, 2500, 3000), externalReserve: 0, minGapMs: 250 },
    valhalla: { monthlyLimit: cap(env.VALHALLA_MONTHLY_LIMIT, 50000, 50000),
      dailyLimit: cap(env.VALHALLA_DAILY_LIMIT, 2000, 5000), externalReserve: 0, minGapMs: 250 },
    tomtom: { monthlyLimit: cap(env.TOMTOM_MONTHLY_LIMIT, 18000, 18000),
      dailyLimit: cap(env.TOMTOM_DAILY_LIMIT, 600, 2250),
      externalReserve: cap(env.TOMTOM_EXTERNAL_RESERVE, 0, 18000), minGapMs: 250 },
    osrm: { monthlyLimit: cap(env.OSRM_MONTHLY_LIMIT, 18000, 18000),
      dailyLimit: cap(env.OSRM_DAILY_LIMIT, 600, 2250), externalReserve: 0, minGapMs: 1000 },
    refreshMs: ROUTE_FRESH_MS, rerouteMs: DEVIATION_GAP_MS, retentionMs: ROUTE_RETENTION_MS,
  };
}

const MAX_SNAP_METERS = 1500;
const RAD = Math.PI / 180;
function haversineM(a, b) {
  const dy = (b[0] - a[0]) * RAD, dx = (b[1] - a[1]) * RAD;
  const h = Math.sin(dy / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dx / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
function bearingDeg(a, b) {
  if (haversineM(a, b) < 2) return null;
  const y = Math.sin((b[1] - a[1]) * RAD) * Math.cos(b[0] * RAD);
  const x = Math.cos(a[0] * RAD) * Math.sin(b[0] * RAD) -
    Math.sin(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.cos((b[1] - a[1]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
function angleDiff(a, b) {
  const d = Math.abs(((a - b) % 360 + 540) % 360 - 180);
  return d;
}
function inRegion(coord) {
  return coord[0] >= 125.6 && coord[0] <= 126.9 && coord[1] >= 6.15 && coord[1] <= 7.5;
}
function validHeading(value) {
  return Number.isFinite(value) && value >= 0 && value < 360 ? Math.round(value) % 360 : null;
}

export function providerOrder(config, preferTraffic = false, navConfig = null) {
  const configured = {
    tomtom: !!config.tomtomConfigured,
    valhalla: !!config.valhallaConfigured,
    ors: !!config.orsConfigured,
    geoapify: !!config.geoapifyConfigured,
    osrm: !!config.fallbackConfigured,
  };
  let ordered;
  if (navConfig && Array.isArray(navConfig.providerOrder) && navConfig.providerOrder.length && navConfig.rev > 0) {
    ordered = navConfig.providerOrder.filter((p) => configured[p]);
    if (navConfig.fallbackEnabled === false && ordered.length > 1) ordered = ordered.slice(0, 1);
  } else {
    ordered = (preferTraffic
      ? ["tomtom", "valhalla", "ors", "geoapify", "osrm"]
      : ["valhalla", "ors", "geoapify", "tomtom", "osrm"]
    ).filter((p) => configured[p]);
    if (navConfig && navConfig.fallbackEnabled === false && ordered.length > 1) ordered = ordered.slice(0, 1);
  }
  return ordered;
}

function roadName(value) {
  const text = safeText(value, 140).trim().replace(/\s+/g, " ");
  return /^(?:[-–—]+|unnamed(?: road| street)?|unknown|undefined|null)$/i.test(text) ? "" : text;
}
// Use provider maneuver codes, never words found inside a street name.
// ORS: giscience.github.io/openrouteservice/api-reference/endpoints/directions/instruction-types
const orsTurns = [
  ["turn","left"], ["turn","right"], ["turn","sharp left"], ["turn","sharp right"],
  ["turn","slight left"], ["turn","slight right"], ["turn","straight"],
  ["roundabout","straight"], ["exit roundabout","straight"], ["turn","uturn"],
  ["arrive","straight"], ["depart","straight"], ["fork","left"], ["fork","right"],
];
// Valhalla: valhalla.github.io/valhalla/api/route/api-reference/#maneuver-types
const valhallaTurns = {
  0:["notification","straight"],1:["depart","straight"],2:["depart","right"],3:["depart","left"],
  4:["arrive","straight"],5:["arrive","right"],6:["arrive","left"],7:["new name","straight"],8:["turn","straight"],
  9:["turn","slight right"],10:["turn","right"],11:["turn","sharp right"],12:["turn","uturn"],13:["turn","uturn"],
  14:["turn","sharp left"],15:["turn","left"],16:["turn","slight left"],17:["on ramp","straight"],
  18:["on ramp","right"],19:["on ramp","left"],20:["off ramp","right"],21:["off ramp","left"],
  22:["fork","straight"],23:["fork","right"],24:["fork","left"],25:["merge","straight"],
  26:["roundabout","straight"],27:["exit roundabout","straight"],37:["merge","right"],38:["merge","left"],
};
const geoTurns = {
  None:["notification","straight"],StartAt:["depart","straight"],StartAtRight:["depart","right"],StartAtLeft:["depart","left"],
  DestinationReached:["arrive","straight"],DestinationReachedRight:["arrive","right"],DestinationReachedLeft:["arrive","left"],
  Straight:["turn","straight"],SlightRight:["turn","slight right"],Right:["turn","right"],TurnRight:["turn","right"],
  SharpRight:["turn","sharp right"],TurnAroundRight:["turn","uturn"],TurnAroundLeft:["turn","uturn"],
  SharpLeft:["turn","sharp left"],Left:["turn","left"],TurnLeft:["turn","left"],SlightLeft:["turn","slight left"],
  ExitRight:["off ramp","right"],ExitLeft:["off ramp","left"],StayRight:["fork","right"],StayLeft:["fork","left"],
  Merge:["merge","straight"],MergeRight:["merge","right"],MergeLeft:["merge","left"],Roundabout:["roundabout","straight"],
};
function providerTurn(coded, text) {
  if (coded) return { type: coded[0], modifier: coded[1], _coded: true };
  // Older provider responses may omit codes. Limit fallback parsing to the
  // action before the road name, so "Right Avenue" cannot change a left turn.
  const action = text.split(/\s(?:onto|on|towards?)\s/i)[0].toLowerCase();
  const type = /\barriv|destination/.test(action) ? "arrive" : /^(?:head|depart|drive|start)\b/.test(action) ? "depart"
    : /roundabout/.test(action) ? "roundabout" : /^(?:keep|stay)\b/.test(action) ? "fork" : "turn";
  const modifier = /u[ -]?turn|turn around/.test(action) ? "uturn" : /sharp.*left/.test(action) ? "sharp left"
    : /sharp.*right/.test(action) ? "sharp right" : /slight.*left/.test(action) ? "slight left"
    : /slight.*right/.test(action) ? "slight right" : /\bleft\b/.test(action) ? "left" : /\bright\b/.test(action) ? "right" : "straight";
  return { type, modifier, _coded: false };
}
function indexedGeometry(coords, starts, index) {
  const start = starts[index], end = starts[index+1] ?? coords.length-1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= coords.length)
    throw Error("Invalid guidance geometry");
  return { type:"LineString", coordinates:coords.slice(start,end+1) };
}
// Measure approach/departure bearing across at least ~12 m of polyline geometry
// so tiny 1-2 m junction chamfer vertices cannot skew uncoded turn angles.
function polylineEndBearing(coords, fromEnd) {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  if (fromEnd) {
    const end = [coords.at(-1)[1], coords.at(-1)[0]];
    for (let k = coords.length - 2; k >= 0; k--) {
      const pt = [coords[k][1], coords[k][0]];
      if (haversineM(pt, end) >= 12 || k === 0) return bearingDeg(pt, end);
    }
  } else {
    const start = [coords[0][1], coords[0][0]];
    for (let k = 1; k < coords.length; k++) {
      const pt = [coords[k][1], coords[k][0]];
      if (haversineM(start, pt) >= 12 || k === coords.length - 1) return bearingDeg(start, pt);
    }
  }
  return null;
}
// Refine uncoded ambiguous "turn/straight" steps using actual junction geometry
// bearings without ever overriding explicit provider maneuver codes.
function refineUncodedManeuvers(steps) {
  for (let i = 1; i < steps.length - 1; i++) {
    const step = steps[i], prev = steps[i - 1];
    const coded = step.maneuver?._coded;
    if (step.maneuver) delete step.maneuver._coded;
    if (coded || step.maneuver?.type !== "turn" || step.maneuver?.modifier !== "straight") continue;
    const pCoords = prev?.geometry?.coordinates, cCoords = step?.geometry?.coordinates;
    if (!Array.isArray(pCoords) || pCoords.length < 2 || !Array.isArray(cCoords) || cCoords.length < 2) continue;
    if (/\b(?:straight|continue|keep going)\b/i.test(step.instruction || "")) continue;
    const inBearing = polylineEndBearing(pCoords, true);
    const outBearing = polylineEndBearing(cCoords, false);
    if (inBearing === null || outBearing === null) continue;
    const turn = ((outBearing - inBearing) % 360 + 540) % 360 - 180;
    const abs = Math.abs(turn);
    if (abs >= 150) step.maneuver.modifier = "uturn";
    else if (abs >= 120) step.maneuver.modifier = turn > 0 ? "sharp right" : "sharp left";
    else if (abs >= 45) step.maneuver.modifier = turn > 0 ? "right" : "left";
    else if (abs >= 25) step.maneuver.modifier = turn > 0 ? "slight right" : "slight left";
  }
  for (const step of steps) if (step.maneuver && "_coded" in step.maneuver) delete step.maneuver._coded;
  return steps;
}
function pedicabMinDuration(distance) {
  return distance > 0 ? Math.round(distance / (28 / 3.6)) : 0;
}
function calibrateVehicleTiming(result, vehicle) {
  // Pedicabs (v=2) route on car-legal roads for providers without a native
  // tricycle profile, so cap effective urban average speed at 28 km/h (~7.78 m/s).
  if (vehicle !== 2 || !result?.route?.routes?.[0]) return result;
  const r = result.route.routes[0];
  const minDuration = pedicabMinDuration(r.distance);
  if (minDuration <= r.duration || !(r.duration > 0)) return result;
  const factor = minDuration / r.duration;
  const steps = r.legs[0].steps.map((s) => ({ ...s, duration: Math.round(s.duration * factor * 10) / 10 }));
  return {
    ...result,
    route: { ...result.route, routes: [{ ...r, duration: minDuration, legs: [{ steps }] }] },
  };
}
function countUturns(route) {
  const steps = route?.routes?.[0]?.legs?.[0]?.steps || [];
  return steps.filter((s) => s?.maneuver?.modifier === "uturn").length;
}
function countTurns(route) {
  const steps = route?.routes?.[0]?.legs?.[0]?.steps || [];
  return steps.filter((s) => {
    const t = s?.maneuver?.type, m = s?.maneuver?.modifier || "";
    return t === "turn" && m !== "straight" && m !== "uturn";
  }).length;
}
function primaryRoadLabel(route) {
  const steps = route?.routes?.[0]?.legs?.[0]?.steps || [];
  const totals = new Map();
  for (const step of steps) {
    const name = roadName(step?.name);
    if (!name) continue;
    totals.set(name, (totals.get(name) || 0) + (nonnegative(step.distance) ? step.distance : 0));
  }
  let best = "", max = -1;
  for (const [name, dist] of totals) {
    if (dist > max) { best = name; max = dist; }
  }
  return best;
}
function routeSimilarity(a, b) {
  const ca = a?.routes?.[0]?.geometry?.coordinates, cb = b?.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(ca) || !Array.isArray(cb) || ca.length < 2 || cb.length < 2) return 0;
  const samples = [0.25, 0.5, 0.75];
  let close = 0;
  for (const frac of samples) {
    const pt = ca[Math.min(ca.length - 1, Math.floor(frac * (ca.length - 1)))];
    if (distanceFromRoute(b, [pt[1], pt[0]]) <= 45) close++;
  }
  return close / samples.length;
}
function buildAlternativeSummary(candidate, index, baseDuration, baseDistance, recommended, allLabels) {
  const r = candidate.route.routes[0];
  const mainRoad = allLabels[index];
  const label = mainRoad ? "Via " + mainRoad : (recommended ? "Best route" : "Alternative " + (index + 1));
  return {
    index,
    label,
    recommended,
    distance: r.distance,
    duration: r.duration,
    deltaSeconds: Math.round(r.duration - baseDuration),
    deltaDistance: Math.round(r.distance - baseDistance),
    trafficDelaySeconds: candidate.trafficDelaySeconds ?? null,
    trafficSections: candidate.trafficSections ?? null,
    noTrafficDuration: candidate.noTrafficDuration ?? null,
    historicDuration: candidate.historicDuration ?? null,
    trafficSource: candidate.trafficSource || "unavailable",
    trafficOptimized: candidate.trafficOptimized === true,
    uturnCount: countUturns(candidate.route),
    geometryOnly: candidate.geometryOnly === true,
    route: candidate.route,
  };
}

function noValidRoute() {
  return Object.assign(Error("No accessible road route could be verified"), { code: "NO_VALID_ROUTE" });
}
function prohibitedRoute(candidate) {
  return candidate?._restricted === true || candidate?.restricted === true ||
    candidate?._closed === true || candidate?.hasClosure === true ||
    (Array.isArray(candidate?.trafficSections) && candidate.trafficSections.some(section =>
      section?.magnitudeOfDelay === 4 || section?.simpleCategory === "ROAD_CLOSURE"));
}
function reviewedSnapshot(value) {
  return value?.routePolicyVersion === ROUTE_POLICY_VERSION && !!value.route?.routes?.[0] &&
    !prohibitedRoute(value) && (!Array.isArray(value.alternatives) ||
      value.alternatives.every(alt => !!alt?.route?.routes?.[0] && !prohibitedRoute(alt)));
}

// Select the fairest practical road route for booking fare quotes.
// Rejects closed/restricted segments and prevents long highway/diversion bypasses
// (e.g. Mati Diversion Road) from inflating passenger fares for marginal time savings.
function selectFareCandidate(candidates, { vehicle = 0 } = {}) {
  if (!Array.isArray(candidates) || !candidates.length) throw Error("Invalid route");
  const clean = candidates.map((c, index) => {
    const distance = c.distance;
    const rawDuration = c.duration;
    const duration = vehicle === 2 ? Math.max(rawDuration, pedicabMinDuration(distance)) : rawDuration;
    const rawBase = nonnegative(c.noTrafficDuration) && c.noTrafficDuration > 0 ? c.noTrafficDuration : rawDuration;
    const baseDuration = vehicle === 2 ? Math.max(rawBase, pedicabMinDuration(distance)) : rawBase;
    return {
      index,
      distance,
      duration,
      baseDuration,
      hasClosure: !!c.hasClosure,
      restricted: !!c.restricted,
    };
  });
  const viable = clean.filter((c) => !c.hasClosure && !c.restricted);
  if (!viable.length) throw noValidRoute();
  const minDistance = Math.min(...viable.map((c) => c.distance));
  const scored = viable.map((c) => {
    // Blend no-traffic baseline with 50% of live delay for corridor choice so
    // brief congestion does not push fare quotes onto multi-km bypass detours,
    // while requiring >=140s saved per extra km to justify charging more distance.
    const travelCost = c.duration > c.baseDuration
      ? c.baseDuration + (c.duration - c.baseDuration) * 0.5
      : c.duration;
    const extraMeters = Math.max(0, c.distance - minDistance);
    const score = travelCost + extraMeters * 0.14;
    return { ...c, score };
  });
  scored.sort((a, b) => a.score - b.score || a.distance - b.distance || a.duration - b.duration);
  return scored[0];
}
export function selectFareRoute(candidates, options = {}) {
  const { distance, duration } = selectFareCandidate(candidates, options);
  return { distance, duration };
}

// Compare valid candidate routes using a Google-Maps-style balanced practical
// cost combining travel time, distance efficiency (90 s/km detour threshold),
// closures, non-drivable segments, U-turn & turn simplicity, and anti-flapping
// hysteresis on automatic refreshes.
export function selectFastestRoute(candidates, { previousRoute = null, reason = "start", vehicle = null } = {}) {
  if (!Array.isArray(candidates) || !candidates.length) throw Error("Invalid route");
  const clean = candidates.map((c) => {
    const { _restricted, _closed, ...pub } = c;
    const r = pub.route.routes[0];
    const hasClosure = _closed === true || (Array.isArray(pub.trafficSections) && pub.trafficSections.some((s) => s.magnitudeOfDelay === 4));
    const uturns = countUturns(pub.route);
    const turns = countTurns(pub.route);
    const effectiveDuration = vehicle === 2 ? Math.max(r.duration, pedicabMinDuration(r.distance)) : r.duration;
    return { pub, distance: r.distance, duration: r.duration, effectiveDuration, hasClosure, restricted: !!_restricted, uturns, turns };
  });
  const viable = clean.filter((c) => !c.hasClosure && !c.restricted);
  if (!viable.length) throw noValidRoute();
  const minDistance = Math.min(...viable.map((c) => c.distance));
  const minUturns = Math.min(...viable.map((c) => c.uturns));
  const minTurns = Math.min(...viable.map((c) => c.turns));
  const scored = viable.map((c, idx) => {
    const extraMeters = Math.max(0, c.distance - minDistance);
    // Require ~90s saved per extra km to beat a shorter clear road, preventing
    // unnecessary highway/diversion detours while still routing around real jams.
    let score = c.effectiveDuration + extraMeters * 0.09;
    score += 35 * Math.max(0, c.uturns - minUturns);
    score += Math.min(36, 4 * Math.max(0, c.turns - minTurns));
    return { ...c, score, originalIndex: idx };
  });
  scored.sort((a, b) => a.score - b.score || a.effectiveDuration - b.effectiveDuration || a.distance - b.distance);
  // Deduplicate near-identical alternatives (same geometry and <= 20m & <= 5s difference)
  const unique = [];
  for (const item of scored) {
    if (unique.some((u) => Math.abs(u.distance - item.distance) <= 20 && Math.abs(u.duration - item.duration) <= 5 && routeSimilarity(u.pub.route, item.pub.route) >= 0.99))
      continue;
    unique.push(item);
    if (unique.length >= 3) break;
  }
  let chosenIndex = 0;
  // Minimize route churn on automatic refresh if the continuing road is clear
  // and the alternative improves total score by less than 35 seconds.
  if (reason === "refresh" && previousRoute && unique.length > 1) {
    let bestMatch = -1, bestSim = 0;
    for (let i = 0; i < unique.length; i++) {
      const sim = routeSimilarity(unique[i].pub.route, previousRoute);
      if (sim > bestSim) { bestSim = sim; bestMatch = i; }
    }
    if (bestMatch > 0 && bestSim >= 0.66 && !unique[bestMatch].hasClosure && !unique[bestMatch].restricted &&
        unique[bestMatch].score - unique[0].score < 35) {
      chosenIndex = bestMatch;
    }
  }
  const chosen = unique[chosenIndex].pub;
  if (unique.length === 1) return chosen;
  const baseDuration = unique[0].duration;
  const baseDistance = unique[0].distance;
  const labels = unique.map((u) => primaryRoadLabel(u.pub.route));
  const alternatives = unique.map((u, i) =>
    buildAlternativeSummary(u.pub, i, baseDuration, baseDistance, i === 0, labels));
  return { ...chosen, selectedIndex: chosenIndex, alternatives };
}

export function validateRouteEndpoints(candidate, start, target) {
  const coords = candidate?.route?.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2 || !coords.every((c) => coordinate(c) && inRegion(c)))
    throw Error("Invalid geometry");
  const startDist = haversineM(start, [coords[0][1], coords[0][0]]);
  const endDist = haversineM(target, [coords.at(-1)[1], coords.at(-1)[0]]);
  if (startDist > MAX_SNAP_METERS || endDist > MAX_SNAP_METERS)
    throw Error("Invalid geometry");
  const pickupSnapMeters = Math.round(startDist);
  const destSnapMeters = Math.round(endDist);
  candidate.roadAccess = {
    pickupSnapMeters,
    destSnapMeters,
    warning: destSnapMeters > 120
      ? `Destination is ${destSnapMeters} m from the nearest drivable road. Confirm exact drop-off.`
      : pickupSnapMeters > 120
        ? `Pickup is ${pickupSnapMeters} m from the nearest drivable road.`
        : "",
  };
  return candidate;
}

function normalizeORSFeature(feat) {
  const coords = feat?.geometry?.coordinates;
  const props = feat?.properties;
  const summary = props?.summary;
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > MAX_POINTS ||
      !coords.every(coordinate) || !summary || !nonnegative(summary.distance) ||
      summary.distance > 200000 || !nonnegative(summary.duration) || summary.duration > DAY / 1000)
    throw Error("Invalid ORS route");
  const rawSteps = props?.segments?.flatMap((seg) => seg.steps || []) || [];
  const starts = rawSteps.map(s => s.way_points?.[0]);
  const steps = refineUncodedManeuvers(rawSteps.map((s,index) => {
    const geometry = indexedGeometry(coords,starts,index);
    const text = safeText(s.instruction || "Continue on the road");
    return {
      distance: nonnegative(s.distance) ? s.distance : 0,
      duration: nonnegative(s.duration) ? s.duration : 0,
      name: roadName(s.name),
      instruction: text,
      maneuver: { ...providerTurn(orsTurns[s.type],text), location: geometry.coordinates[0],
        ...(Number.isInteger(s.exit_number) ? {exit:s.exit_number} : {}) },
      geometry,
    };
  }));
  return {
    route: { code: "Ok", routes: [{
      distance: summary.distance, duration: summary.duration,
      geometry: { type: "LineString", coordinates: coords },
      legs: [{ steps: steps.length ? steps : [{ distance: summary.distance, duration: summary.duration, name: "", maneuver: { type: "depart", modifier: "straight", location: coords[0] } }] }],
    }] },
    trafficDelaySeconds: null,
    trafficSections: [],
    noTrafficDuration: null,
    historicDuration: null,
    trafficSource: "unavailable",
    trafficOptimized: false,
  };
}

export function normalizeORS(data, selectionOptions = {}) {
  const features = data?.features;
  if (!Array.isArray(features) || !features.length) throw Error("Invalid ORS route");
  const candidates = [normalizeORSFeature(features[0])];
  for (const feat of features.slice(1, 3)) {
    try { candidates.push(normalizeORSFeature(feat)); } catch {}
  }
  return selectFastestRoute(candidates, selectionOptions);
}

export function normalizeGeoapify(data) {
  const feat = data?.features?.[0];
  const rawGeom = feat?.geometry;
  if (rawGeom?.type === "MultiLineString" && (!Array.isArray(rawGeom.coordinates) ||
      rawGeom.coordinates.some((segment,index) => !Array.isArray(segment) || !segment.length ||
        !segment.every(coordinate) || index > 0 &&
        segment[0].some((n,axis) => n !== rawGeom.coordinates[index-1].at(-1)?.[axis]))))
    throw Error("Invalid Geoapify geometry");
  const coords = rawGeom?.type === "MultiLineString"
    ? rawGeom.coordinates.flatMap((seg, i) => i ? seg.slice(1) : seg)
    : rawGeom?.coordinates;
  const props = feat?.properties;
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > MAX_POINTS ||
      !coords.every(coordinate) || !props || !nonnegative(props.distance) ||
      props.distance > 200000 || !nonnegative(props.time) || props.time > DAY / 1000)
    throw Error("Invalid Geoapify route");
  let offset = 0;
  const rawSteps = props?.legs?.flatMap((leg,index) => {
    const rows = (leg.steps || []).map(s => ({...s,pointIndex:s.from_index+offset}));
    if (rawGeom.type === "MultiLineString") offset += (rawGeom.coordinates[index]?.length || 1)-1;
    return rows;
  }) || [];
  const starts = rawSteps.map(s => s.pointIndex);
  const steps = refineUncodedManeuvers(rawSteps.map((s,index) => {
    const geometry = indexedGeometry(coords,starts,index);
    const text = safeText(s.instruction?.text || "Continue on the road");
    return {
      distance: nonnegative(s.distance) ? s.distance : 0,
      duration: nonnegative(s.time) ? s.time : 0,
      name: roadName(s.name || s.instruction?.streets?.[0]),
      instruction: text,
      maneuver: { ...providerTurn(geoTurns[s.instruction?.type],text), location: geometry.coordinates[0],
        ...(Number.isInteger(s.instruction?.roundabout_exit) ? {exit:s.instruction.roundabout_exit} : {}) },
      geometry,
    };
  }));
  return {
    route: { code: "Ok", routes: [{
      distance: props.distance, duration: props.time,
      geometry: { type: "LineString", coordinates: coords },
      legs: [{ steps: steps.length ? steps : [{ distance: props.distance, duration: props.time, name: "", maneuver: { type: "depart", modifier: "straight", location: coords[0] } }] }],
    }] },
    trafficDelaySeconds: null,
    trafficSections: [],
    noTrafficDuration: null,
    historicDuration: null,
    trafficSource: "unavailable",
    trafficOptimized: false,
  };
}

function decodePolyline6(encoded) {
  if (typeof encoded !== "string") throw Error("Invalid encoded geometry");
  const coords = [];
  let index = 0, lat = 0, lon = 0;
  const delta = () => {
    let shift = 0, result = 0, byte;
    do {
      if (index >= encoded.length || shift > 30) throw Error("Invalid encoded geometry");
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) throw Error("Invalid encoded geometry");
      result += (byte & 0x1f) * 2 ** shift;
      shift += 5;
    } while (byte >= 0x20);
    return result % 2 ? -(result + 1) / 2 : result / 2;
  };
  while (index < encoded.length) {
    if (coords.length >= MAX_POINTS) throw Error("Invalid encoded geometry");
    lat += delta(); lon += delta();
    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

// A booking preview needs only the selected provider's road geometry. Do not
// infer turns, join disconnected parts, or choose a different candidate merely
// because its distance and duration happen to match the selected fare.
function fareGeometry(provider, source) {
  let coordinates;
  if (provider === "tomtom") {
    if (!Array.isArray(source?.legs) || source.legs.length !== 1 ||
        !Array.isArray(source.legs[0]?.points)) throw Error("Invalid fare geometry");
    coordinates = source.legs[0].points.map(point => [point?.longitude, point?.latitude]);
  } else if (provider === "valhalla") {
    if (!Array.isArray(source?.legs) || source.legs.length !== 1) throw Error("Invalid fare geometry");
    coordinates = decodePolyline6(source.legs[0]?.shape);
  } else if (provider === "geoapify" && source?.geometry?.type === "MultiLineString") {
    const parts = source.geometry.coordinates;
    if (!Array.isArray(parts) || !parts.length) throw Error("Invalid fare geometry");
    coordinates = [];
    for (const part of parts) {
      if (!Array.isArray(part) || !part.length || !part.every(coordinate) ||
          coordinates.length + part.length - (coordinates.length ? 1 : 0) > MAX_POINTS ||
          (coordinates.length && part[0].some((value, axis) => value !== coordinates.at(-1)[axis])))
        throw Error("Invalid fare geometry");
      coordinates.push(...(coordinates.length ? part.slice(1) : part));
    }
  } else {
    if (source?.geometry?.type !== "LineString") throw Error("Invalid fare geometry");
    coordinates = source.geometry.coordinates;
  }
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > MAX_POINTS ||
      !coordinates.every(coordinate)) throw Error("Invalid fare geometry");
  return { type: "LineString", coordinates };
}

function normalizeValhallaTrip(trip) {
  const leg = trip?.legs?.[0];
  if (!trip || !leg || typeof leg.shape !== "string" || !nonnegative(trip.summary?.length) || !nonnegative(trip.summary?.time))
    throw Error("Invalid Valhalla route");
  const coords = decodePolyline6(leg.shape);
  if (coords.length < 2 || !coords.every(coordinate)) throw Error("Invalid Valhalla geometry");
  const distM = trip.summary.length * 1000, durS = trip.summary.time;
  const rawSteps = leg.maneuvers || [], starts = rawSteps.map(m => m.begin_shape_index);
  const steps = refineUncodedManeuvers(rawSteps.map((m,index) => {
    const geometry = indexedGeometry(coords,starts,index);
    const text = safeText(m.instruction || "Continue on the road");
    return {
      distance: nonnegative(m.length) ? m.length * 1000 : 0,
      duration: nonnegative(m.time) ? m.time : 0,
      name: roadName(m.street_names?.[0]),
      instruction: text,
      maneuver: { ...providerTurn(valhallaTurns[m.type],text), location: geometry.coordinates[0],
        ...(Number.isInteger(m.roundabout_exit_count) ? {exit:m.roundabout_exit_count} : {}) },
      geometry,
    };
  }));
  return {
    route: { code: "Ok", routes: [{
      distance: distM, duration: durS,
      geometry: { type: "LineString", coordinates: coords },
      legs: [{ steps: steps.length ? steps : [{ distance: distM, duration: durS, name: "", maneuver: { type: "depart", modifier: "straight", location: coords[0] } }] }],
    }] },
    trafficDelaySeconds: null,
    trafficSections: [],
    noTrafficDuration: null,
    historicDuration: null,
    trafficSource: "unavailable",
    trafficOptimized: false,
  };
}

export function normalizeValhalla(data, selectionOptions = {}) {
  const candidates = [normalizeValhallaTrip(data?.trip)];
  if (Array.isArray(data?.alternates)) {
    for (const alt of data.alternates.slice(0, 2)) {
      try { candidates.push(normalizeValhallaTrip(alt?.trip || alt)); } catch {}
    }
  }
  return selectFastestRoute(candidates, selectionOptions);
}

const codedTurns = new Set([
  "DEPART","ARRIVE","ARRIVE_LEFT","ARRIVE_RIGHT","STRAIGHT","KEEP_RIGHT","BEAR_RIGHT",
  "TURN_RIGHT","SHARP_RIGHT","KEEP_LEFT","BEAR_LEFT","TURN_LEFT","SHARP_LEFT","MAKE_UTURN",
  "ENTER_MOTORWAY","ENTER_FREEWAY","ENTER_HIGHWAY","TAKE_EXIT","MOTORWAY_EXIT_LEFT",
  "MOTORWAY_EXIT_RIGHT","ROUNDABOUT_CROSS","ROUNDABOUT_RIGHT","ROUNDABOUT_LEFT",
  "ROUNDABOUT_BACK","ENTRANCE_RAMP"
]);
function turnType(code) {
  const value = String(code || "");
  const side = value.includes("LEFT") ? "left" : value.includes("RIGHT") ? "right" : "straight";
  if (value.startsWith("ARRIVE") || value.startsWith("WAYPOINT")) return { type: "arrive", modifier: side };
  if (value === "DEPART") return { type: "depart", modifier: "straight" };
  if (value.includes("UTURN")) return { type: "turn", modifier: "uturn" };
  if (value.startsWith("ROUNDABOUT")) return { type: "roundabout", modifier: side };
  if (value.includes("EXIT")) return { type: "off ramp", modifier: side };
  if (value.startsWith("ENTER_") || value === "ENTRANCE_RAMP") return { type: "on ramp", modifier: side };
  if (value.startsWith("KEEP_")) return { type: "fork", modifier: side };
  return { type: "turn", modifier: (value.startsWith("SHARP_") ? "sharp " : value.startsWith("BEAR_") ? "slight " : "") + side };
}

// Optional traffic sections describe reported incidents on this route, not
// citywide free-flow coverage. Keep bounded indices into the original geometry.
function normalizeTrafficSections(sections, count) {
  if (!Array.isArray(sections) || sections.length > 200) return null;
  let covered = 0;
  const result = [];
  for (const section of sections) {
    if (section?.sectionType !== "TRAFFIC") continue;
    const start = section.startPointIndex, end = section.endPointIndex;
    if (!Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end < start || end >= count ||
        (covered += end - start + 1) > MAX_POINTS * 4) return null;
    const magnitude = section.magnitudeOfDelay;
    const category = ["JAM", "ROAD_WORK", "ROAD_CLOSURE", "OTHER"].includes(section.simpleCategory)
      ? section.simpleCategory : "OTHER";
    result.push({ startPointIndex: start, endPointIndex: end,
      magnitudeOfDelay: category === "ROAD_CLOSURE" ? 4 :
        Number.isInteger(magnitude) && magnitude >= 0 && magnitude <= 4 ? magnitude : 0 });
  }
  return result;
}
function hasRestrictedTomTomSection(sections) {
  if (!Array.isArray(sections)) return false;
  return sections.some((section) =>
    section?.sectionType === "PEDESTRIAN" ||
    section?.sectionType === "FERRY" ||
    (section?.sectionType === "TRAVEL_MODE" && section?.travelMode === "other"));
}
function hasClosedTomTomSection(sections) {
  // Safety evidence is independent of optional display indices. A malformed
  // overlay cannot erase a reported closure and make the road selectable.
  return Array.isArray(sections) && sections.some(section =>
    section?.simpleCategory === "ROAD_CLOSURE" || section?.magnitudeOfDelay === 4);
}

function normalizeTomTomRoute(source, allowPartial = false) {
  const summary = source?.summary;
  if (!summary || !nonnegative(summary.lengthInMeters) || summary.lengthInMeters > 200000 ||
      !nonnegative(summary.travelTimeInSeconds) || summary.travelTimeInSeconds > DAY / 1000 ||
      !Array.isArray(source.legs) || source.legs.length !== 1) throw Error("Invalid route");
  const coordinates = source.legs[0]?.points?.map(p => [p.longitude, p.latitude]);
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > MAX_POINTS ||
      !coordinates.every(coordinate)) throw Error("Invalid geometry");
  const distance = summary.lengthInMeters, duration = summary.travelTimeInSeconds;
  // Instructions are optional. Preserve validated road geometry independently
  // of guidance and never synthesize a turn from a bend in the polyline.
  const raw = source.guidance?.instructions;
  if (allowPartial && (raw == null || Array.isArray(raw) && !raw.length)) {
    return roadResult(source, coordinates, distance, duration, []);
  }
  if (!Array.isArray(raw) || !raw.length || raw.length > 500) throw Error("Missing guidance");
  const instructions = raw.map(item => {
    if (!item || !nonnegative(item.routeOffsetInMeters) || item.routeOffsetInMeters > distance + 1 ||
        ((!allowPartial || item.travelTimeInSeconds != null) && (!nonnegative(item.travelTimeInSeconds) || item.travelTimeInSeconds > duration + 1)) ||
        !Number.isInteger(item.pointIndex) || item.pointIndex < 0 || item.pointIndex >= coordinates.length ||
        !(safeText(item.message).trim() || allowPartial && codedTurns.has(item.maneuver))) throw Error("Invalid guidance");
    return { offset: Math.min(distance, item.routeOffsetInMeters), time: item.travelTimeInSeconds == null ? null : Math.min(duration, item.travelTimeInSeconds),
      index: item.pointIndex, name: roadName(item.street) || roadName(item.roadNumbers?.join(" / ")), instruction: safeText(item.message).trim(),
      maneuver: { ...turnType(item.maneuver),
        ...(Number.isInteger(item.roundaboutExitNumber) ? { exit: item.roundaboutExitNumber } : {}) } };
  });
  if (instructions[0].offset !== 0 || instructions[0].maneuver.type !== "depart")
    instructions.unshift({ offset: 0, time: 0, index: 0, name: "", instruction: "Continue on the road", maneuver: { type: "depart", modifier: "straight" } });
  if (instructions.at(-1).maneuver.type !== "arrive" || instructions.at(-1).offset !== distance)
    instructions.push({ offset: distance, time: duration, index: coordinates.length - 1,
      name: "", instruction: "Your stop is ahead", maneuver: { type: "arrive", modifier: "straight" } });
  instructions[0].index = 0;
  instructions[0].time = 0;
  instructions.at(-1).index = coordinates.length - 1;
  instructions.at(-1).time = duration;
  // Interpolate missing timing only between known cumulative offsets.
  for (let i = 1; i < instructions.length - 1; i++) {
    if (instructions[i].time !== null) continue;
    const before = instructions[i-1];
    let j = i + 1;
    while (instructions[j].time === null) j++;
    const after = instructions[j], span = after.offset - before.offset;
    for (; i < j; i++) instructions[i].time = before.time +
      (span > 0 ? (after.time - before.time) * (instructions[i].offset - before.offset) / span : 0);
  }
  const steps = instructions.map((item, index) => {
    const next = instructions[index + 1] || item;
    if (next.offset < item.offset || next.time < item.time || next.index < item.index) throw Error("Unordered guidance");
    return { distance: next.offset - item.offset, duration: next.time - item.time,
      name: item.name, instruction: item.instruction,
      maneuver: { ...item.maneuver, location: coordinates[item.index] },
      geometry: { type: "LineString", coordinates: coordinates.slice(item.index, next.index + 1) } };
  });
  return roadResult(source, coordinates, distance, duration, steps);
}

// TomTom Guidance offsets/times are cumulative, whereas our shared navigation
// renderer consumes per-segment distance/time. Preserve the exact geometry
// point indices so bends and maneuver progress work identically on both maps.
export function normalizeTomTom(data, allowPartial = false, selectionOptions = {}) {
  const routes = data?.routes;
  if (!Array.isArray(routes) || !routes.length) throw Error("Invalid route");
  const candidates = [normalizeTomTomRoute(routes[0], allowPartial)];
  for (const alt of routes.slice(1, 3)) {
    try { candidates.push(normalizeTomTomRoute(alt, allowPartial)); } catch {}
  }
  return selectFastestRoute(candidates, selectionOptions);
}

function roadResult(source, coordinates, distance, duration, steps) {
  const summary = source.summary;
  // Only compare an explicitly live estimate with the no-traffic baseline.
  // Ordinary duration may include historical speeds or fallback routing.
  const live = summary.liveTrafficIncidentsTravelTimeInSeconds;
  const baseline = summary.noTrafficTravelTimeInSeconds;
  const historic = summary.historicTrafficTravelTimeInSeconds;
  const trafficDelaySeconds = nonnegative(summary.trafficDelayInSeconds) ? summary.trafficDelayInSeconds :
    nonnegative(live) && baseline > 0 && nonnegative(baseline) && live >= baseline ? live - baseline : null;
  const trafficSections = normalizeTrafficSections(source.sections, coordinates.length);
  const hasLive = trafficDelaySeconds !== null || (nonnegative(live) && live > 0) ||
    (Array.isArray(trafficSections) && trafficSections.length > 0);
  const hasHistoric = !hasLive && nonnegative(historic) && historic > 0;
  const trafficSource = hasLive ? "live" : hasHistoric ? "historical" : "unavailable";
  const geometryOnly = !steps.length;
  if (geometryOnly) steps = [{distance, duration, name: "", instruction: "Turn guidance unavailable", maneuver: {type: "notification", location: coordinates[0]}}];
  return { geometryOnly, route: { code: "Ok", routes: [{ distance, duration,
    geometry: { type: "LineString", coordinates }, legs: [{ steps }] }] },
    trafficDelaySeconds, trafficSections,
    noTrafficDuration: nonnegative(baseline) ? baseline : null,
    historicDuration: nonnegative(historic) ? historic : null,
    trafficSource,
    trafficOptimized: trafficSource === "live",
    _restricted: hasRestrictedTomTomSection(source.sections),
    _closed: hasClosedTomTomSection(source.sections) };
}

function normalizeOSRMRoute(row) {
  if (!nonnegative(row?.distance) || row.distance > 200000 ||
      !nonnegative(row?.duration) || row.duration > DAY / 1000 ||
      !Array.isArray(row.geometry?.coordinates) || row.geometry.coordinates.length < 2 ||
      row.geometry.coordinates.length > MAX_POINTS || !row.geometry.coordinates.every(coordinate) ||
      !Array.isArray(row.legs) || row.legs.length !== 1 || !Array.isArray(row.legs[0].steps) ||
      !row.legs[0].steps.length || row.legs[0].steps.length > 500) throw Error("Invalid fallback");
  let count = 0;
  const steps = row.legs[0].steps.map(step => {
    if (!nonnegative(step.distance) || !nonnegative(step.duration) || !coordinate(step.maneuver?.location) ||
        typeof step.maneuver.type !== "string" || !Array.isArray(step.geometry?.coordinates) ||
        !step.geometry.coordinates.length || !step.geometry.coordinates.every(coordinate) ||
        (count += step.geometry.coordinates.length) > MAX_STEP_POINTS) throw Error("Invalid fallback guidance");
    return { distance: step.distance, duration: step.duration, name: roadName(step.name) || roadName(step.ref),
      maneuver: { type: safeText(step.maneuver.type, 40), modifier: safeText(step.maneuver.modifier, 40),
        location: step.maneuver.location,
        ...(Number.isInteger(step.maneuver.exit) ? { exit: step.maneuver.exit } : {}) },
      geometry: { type: "LineString", coordinates: step.geometry.coordinates } };
  });
  return { route: { code: "Ok", routes: [{ distance: row.distance, duration: row.duration,
    geometry: { type: "LineString", coordinates: row.geometry.coordinates }, legs: [{ steps }] }] },
    trafficDelaySeconds: null, noTrafficDuration: null, historicDuration: null,
    trafficSource: "unavailable", trafficOptimized: false };
}

export function normalizeOSRM(data, selectionOptions = {}) {
  if (data?.code !== "Ok" || !Array.isArray(data.routes) || !data.routes.length) throw Error("Invalid fallback");
  const candidates = [normalizeOSRMRoute(data.routes[0])];
  for (const alt of data.routes.slice(1, 3)) {
    try { candidates.push(normalizeOSRMRoute(alt)); } catch {}
  }
  return selectFastestRoute(candidates, selectionOptions);
}

function positionOnRoute(route, point, maximum = Infinity, minimum = 0, heading = null, pointLimit = MAX_POINTS, prepared = null) {
  const coordinates = route?.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length > Math.min(pointLimit, MAX_STEP_POINTS)) return null;
  // Only locally prepared geometry can supply lengths. Provider JSON and the
  // public overview projector keep the original bounded calculation path.
  const metrics = prepared?.route === route && prepared.lengths?.length === coordinates.length &&
    prepared.cumulative?.length === coordinates.length ? prepared : null;
  const factor = Math.cos(point[0] * Math.PI / 180), x = point[1] * factor, y = point[0];
  let best = null, along = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const a = coordinates[i - 1], b = coordinates[i], ax = a[0] * factor, ay = a[1];
    const dx = b[0] * factor - ax, dy = b[1] - ay;
    const length = metrics ? metrics.lengths[i] : haversineM([a[1], a[0]], [b[1], b[0]]);
    if (metrics) along = metrics.cumulative[i - 1];
    if (along > maximum) break;
    if (along+length < minimum) {along += length;continue;}
    let part = length ? Math.max(0, (minimum-along)/length, Math.min(1, (maximum-along)/length,
      ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    part = Math.min(1, part);
    const away = Math.hypot(x - ax - part * dx, y - ay - part * dy) * 111195;
    const segBearing = length >= 2 ? (Math.atan2(dx, dy) / RAD + 360) % 360 : null;
    const headingPenalty = heading !== null && segBearing !== null && angleDiff(heading, segBearing) > 75
      ? (angleDiff(heading, segBearing) - 75) * 0.25 : 0;
    const score = away + headingPenalty;
    // Favor the earlier segment at crossings, matching the client navigator.
    if (!best || score < best.score - 1) best = { away, along: along + part * length, bearing: segBearing, score };
    along += length;
  }
  return best;
}
export function distanceFromRoute(route, point) {
  return positionOnRoute(route,point)?.away ?? Infinity;
}

// Mirror the shipped browser navigator's geometry and maneuver timing contract.
// Provider distance need not equal polyline length; slow downstream segments
// must retain their own duration instead of inheriting a route-average speed.
// Parity tests execute web/streets.js on the same route and GPS observations.
function navigationMetrics(route) {
  const path = route?.routes?.[0];
  let coordinates = path?.geometry?.coordinates;
  if (!path || !nonnegative(path.distance) || !nonnegative(path.duration) ||
      !Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > MAX_POINTS || !coordinates.every(coordinate) ||
      !Array.isArray(path.legs) || !path.legs.length ||
      !path.legs.every(leg => Array.isArray(leg?.steps) && leg.steps.length)) throw Error("Invalid route");
  const rawSteps = path.legs.flatMap(leg => leg.steps), parts = rawSteps.map(step => step?.geometry?.coordinates);
  const distance = (a, b) => haversineM([a[1], a[0]], [b[1], b[0]]);
  let starts = null, cumulative = null, lengths = null;
  if (parts.every(part => Array.isArray(part) && part.length)) {
    const street = [], indices = [], offsets = [0], segments = [0];
    let count = 0;
    for (const part of parts) {
      // Detailed guidance already permits twice the overview point budget.
      // Bound its merge as well as projection; never discard maneuver timing
      // merely because a simplified overview has fewer coordinates.
      if ((count += part.length) > MAX_STEP_POINTS) throw Error("Invalid geometry");
      indices.push(Math.max(0, street.length - 1));
      for (const [i, point] of part.entries()) {
        if (!coordinate(point)) throw Error("Invalid geometry");
        const gap = street.length ? distance(street.at(-1), point) : 0;
        if (!i && street.length && gap > 3) throw Error("Invalid geometry");
        if (!street.length || gap > .01) {
          if (street.length) { offsets.push(offsets.at(-1) + gap); segments.push(gap); }
          street.push(point);
        }
      }
    }
    if (street.length >= 2 && distance(coordinates[0], street[0]) < 3 &&
        distance(coordinates.at(-1), street.at(-1)) < 3) {
      coordinates = street; starts = indices; cumulative = offsets; lengths = segments;
    }
  }
  if (!cumulative) {
    cumulative = [0]; lengths = [0];
    for (let i = 1; i < coordinates.length; i++) {
      const length = distance(coordinates[i - 1], coordinates[i]);
      cumulative.push(cumulative[i - 1] + length); lengths.push(length);
    }
  }
  let at = 0;
  const steps = rawSteps.map((step, i) => {
    if (!nonnegative(step.distance) || !nonnegative(step.duration)) throw Error("Invalid route");
    const result = { at, distance: step.distance, duration: step.duration,
      type: step.maneuver?.type, geometryAt: starts ? cumulative[starts[i]] : null };
    at += step.distance;
    return result;
  });
  return { distance: path.distance, length: cumulative.at(-1), steps, cumulative, lengths,
    route: { routes: [{ geometry: { coordinates } }] } };
}
function remainingMetrics(metrics, progress) {
  const { length, steps, distance } = metrics;
  let passed = distance * (length ? Math.min(1, progress / length) : 1);
  const geometryIndex = steps[0].geometryAt == null || !length ? -1 : steps.findIndex((step, i) =>
    i === steps.length - 1 || steps[i + 1].geometryAt > progress);
  if (geometryIndex >= 0) {
    const step = steps[geometryIndex], end = steps[geometryIndex + 1]?.geometryAt ?? length;
    const span = end - step.geometryAt;
    passed = Math.min(distance, step.at + (span > 0 ? step.distance * (progress - step.geometryAt) / span : 0));
  }
  const index = Math.max(0, steps.findIndex((step, i) => {
    if (i === steps.length - 1) return true;
    const next = steps[i + 1];
    if (passed <= 2 && step.type === "depart" && step.distance === 0 && next.type !== "arrive" && next.at <= 2) return true;
    return next.at > passed + 2;
  }));
  const current = steps[index];
  const fraction = current.distance ? Math.max(0, Math.min(1, 1 - (passed - current.at) / current.distance)) : 0;
  return { meters: Math.max(0, distance - passed),
    seconds: current.duration * fraction + steps.slice(index + 1).reduce((sum, step) => sum + step.duration, 0) };
}

// Only the Worker calls this after validating a liveFix's timestamp, precise
// coordinates and jump limit. Store numeric progress with the ephemeral fix,
// never a location history. Ending sharing already removes this entire value.
export async function routeProgressForFix(db, trip, fix, now = Date.now()) {
  if (![2,4].includes(trip.s) || !trip.sid || !within(fix.pos) || !nonnegative(fix.accuracy) ||
      !Number.isFinite(fix.time) || fix.time <= now-30000 || fix.time > now+5000) return null;
  try {
    const saved = await sql(db,"SELECT data FROM routing_routes WHERE ride=? AND stage=? AND sharing=? AND expires_at>?",
      trip.id,trip.s,trip.sid,now).first();
    if (!saved) return null;
    const route = JSON.parse(saved.data), old = trip.live?.routeProgress;
    if (!reviewedSnapshot(route)) return null;
    const same = old?.revision === route.revision && old.stage === trip.s && Number.isFinite(old.highWater);
    if (fix.accuracy > 35) return same ? { ...old, reverse: 0 } : null;
    const metrics = navigationMetrics(route.route), matchingRoute = metrics.route;
    const previous = same ? old.highWater : 0;
    const movement = within(trip.live?.pos) ? Math.hypot((trip.live.pos[0]-fix.pos[0])*111195,
      (trip.live.pos[1]-fix.pos[1])*110400) : 0;
    // A measured stationary course is unstable. Preserve the observation, but
    // do not let it move progress onto an adjacent road or a return leg.
    const heading = Number.isFinite(fix.speed) && fix.speed < 1.5 ? null :
      validHeading(fix.heading) ?? validHeading(fix.course);
    // Existing sessions can acquire progress metadata well into a cached
    // route after an app update or reconnect. Bootstrap from the whole road;
    // only later fixes use a bounded forward window to avoid crossing jumps.
    const forward = positionOnRoute(matchingRoute,fix.pos,same?previous+Math.max(250,movement*2+fix.accuracy*2):Infinity,
      same?Math.max(0,previous-30):0, heading, MAX_STEP_POINTS, metrics);
    const threshold = Math.max(22,fix.accuracy*1.6), onForward = forward && forward.away <= threshold;
    // A planned U-turn or return leg can occupy a road already travelled.
    // Prefer the nearby forward continuation before diagnosing backtracking.
    const matched = onForward ? forward : positionOnRoute(matchingRoute,fix.pos,same?previous:Infinity,0,null,MAX_STEP_POINTS,metrics);
    if (!matched) return null;
    const onRoad = matched.away <= threshold;
    const wrongWayHeading = onRoad && heading !== null && matched.bearing !== null &&
      (movement >= 8 || (Number.isFinite(fix.speed) && fix.speed >= 2)) &&
      angleDiff(heading, matched.bearing) > 130;
    const reverse = (!onForward && onRoad && previous-matched.along > Math.max(45,fix.accuracy*2)) ||
      (wrongWayHeading && (!onForward || matched.along <= previous + 5));
    const consecutive = same && old.fixTime === trip.live.time && trip.live.accuracy <= 35 &&
      old.fixTime < fix.time && fix.time-old.fixTime < 30000;
    return {revision:route.revision,stage:trip.s,fixTime:fix.time,away:onForward?forward.away:
      positionOnRoute(matchingRoute,fix.pos,Infinity,0,null,MAX_STEP_POINTS,metrics)?.away ?? Infinity,
      ...(onForward && !wrongWayHeading && matched.away<=30 && metrics.length>0 ? {...remainingMetrics(metrics,matched.along),gap:matched.away}:{}),
      highWater:onForward&&!wrongWayHeading?Math.max(previous,matched.along):previous,
      reverse:reverse?Math.min(2,(consecutive?old.reverse||0:0)+1):0};
  } catch { return null; }
}

function envelope(config, reason, retryAfterMs = REQUEST_GAP_MS) {
  return { status: config.enabled ? "waiting" : "unavailable", route: null, provider: null,
    trafficAware: false, trafficDelaySeconds: null, trafficSource: "unavailable", trafficOptimized: false,
    reason, retryAfterMs,
    primaryConfigured: config.primaryConfigured, fallbackConfigured: config.fallbackConfigured };
}
function isRouteInvalidation(value) {
  return value?.routePolicyVersion === ROUTE_POLICY_VERSION && value.route === null &&
    ["route-refresh-required", "no-valid-route"].includes(value.reason) &&
    Number.isFinite(value.invalidatedAt) && value.invalidatedAt > 0;
}
function invalidatedRoute(config, trip, reason, at, provider = null) {
  return { ...envelope(config, reason, reason === "route-refresh-required" ? 0 : REQUEST_GAP_MS),
    status: reason === "no-valid-route" ? "unavailable" : "waiting",
    routePolicyVersion: ROUTE_POLICY_VERSION, tripId: trip.id, stage: trip.s,
    invalidatedAt: at, expiresAt: at + ROUTE_RETENTION_MS,
    ...(reason === "no-valid-route" ? { invalidationProvider: provider } : {}) };
}
async function retireSnapshot(db, config, env, trip, row, now) {
  const value = invalidatedRoute(config, trip, "route-refresh-required", now);
  // Replace geometry with a bounded metadata-only tombstone. A newer route
  // must not be overwritten by a read of the older cache revision.
  try {
    const result = await sql(db,
      "UPDATE routing_routes SET generated_at=?,expires_at=?,data=? WHERE ride=? AND stage=? AND sharing=? AND data=?",
      now, value.expiresAt, JSON.stringify(value), trip.id, trip.s, trip.sid, row.data).run();
    return result.meta?.changes === 0 ? await routingSnapshot(db, env, trip, now) : value;
  } catch {
    // The response must still retire the known unsafe client geometry if
    // storage fails; a subsequent request rechecks the unreviewed row.
    return { ...value, refreshReason: "usage-storage-unavailable", retryAfterMs: REQUEST_GAP_MS };
  }
}
function freshen(value, now) {
  const isLiveTomTom = value.provider === "tomtom" && value.trafficSource !== "historical";
  return { ...value, trafficAware: isLiveTomTom && value.freshUntil > now,
    trafficStale: isLiveTomTom && value.freshUntil <= now,
    retryAfterMs: Math.max(0, value.freshUntil - now) };
}

export async function routingSnapshot(db, env, trip, now = Date.now()) {
  const config = routingConfig(env);
  if (!trip || ![2, 4].includes(trip.s)) return null;
  if (!config.enabled) return envelope(config, "routing-disabled");
  if (!trip.sid) return envelope(config, "start-navigation");
  try {
    const row = await sql(db,
      `SELECT data,expires_at,EXISTS(SELECT 1 FROM rides r
        WHERE r.id=routing_routes.ride AND r.stage=routing_routes.stage AND r.stage IN (2,4)
          AND json_extract(r.data,'$.sid')=routing_routes.sharing) AS active_leg
        FROM routing_routes WHERE ride=? AND stage=? AND sharing=?`,
      trip.id, trip.s, trip.sid).first();
    const job = await sql(db, "SELECT lease,reason,next_at,until_ms FROM routing_jobs WHERE ride=? AND stage=? AND sharing=?",
      trip.id, trip.s, trip.sid).first();
    const saved = row ? JSON.parse(row.data) : null;
    // Known prohibition is pinned to the active leg until its source
    // revalidates it. Expiry makes only orphaned metadata eligible for cleanup;
    // it cannot turn an unverified secondary provider into clearance evidence.
    const pinned = row?.active_leg && isRouteInvalidation(saved) && saved.reason === "no-valid-route";
    if (row?.expires_at > now || pinned) {
      if (isRouteInvalidation(saved)) return { ...saved,
        refreshReason: job?.reason || saved.reason,
        retryAfterMs: Math.max(0, (job?.next_at || saved.invalidatedAt) - now) };
      if (!reviewedSnapshot(saved)) return retireSnapshot(db, config, env, trip, row, now);
      const value = freshen(saved, now);
      // Keep the last route available while a later refresh is pending or has
      // failed. Its job owns the retry reason and delay, including compact
      // guidance retries and provider cooldowns; it cannot renew this route.
      if (job && job.lease !== value.revision) {
        value.reason = job.until_ms > now ? "route-pending" : job.reason || value.reason;
        value.retryAfterMs = Math.max(0, (job.next_at || now + REQUEST_GAP_MS) - now);
      }
      return value;
    }
    if (row) await sql(db, "DELETE FROM routing_routes WHERE ride=? AND expires_at<=?", trip.id, now).run();
    return envelope(config, job?.until_ms > now ? "route-pending" : job?.reason ||
      (config.primaryConfigured || config.fallbackConfigured ? "waiting-for-driver" : "provider-not-configured"),
      Math.max(1000, (job?.next_at || now + REQUEST_GAP_MS) - now));
  } catch { return { ...envelope(config, "usage-storage-unavailable"), status: "unavailable" }; }
}

function activeGuard(db, { trip, driver, session }, now) {
  return guard(db,
    `SELECT 1 FROM rides r JOIN sessions s ON s.owner=r.d
     WHERE r.id=? AND r.d=? AND r.stage=? AND s.digest=? AND s.expires>?
       AND json_extract(r.data,'$.sid')=? AND json_extract(r.data,'$.live.at')>?
       AND json_extract(r.data,'$.live.time')>? AND json_extract(r.data,'$.live.time')<=?
       AND json_extract(r.data,'$.live.accuracy')<=35`,
    trip.id, driver.id, trip.s, session, now, trip.sid, now - 30000, now - 30000, now + 5000);
}

async function reserveProvider(db, provider, config, context, lease, now) {
  const limits = config[provider], { day, month, rollingStart } = periods(now);
  const monthly = Math.max(0, limits.monthlyLimit - limits.externalReserve);
  const ut = usageTable(provider), st = stateTable(provider);
  try {
    await db.batch([
      ...(context.quote ? [
        guard(db,"SELECT 1 FROM sessions s JOIN accounts a ON a.id=s.owner WHERE s.digest=? AND s.owner=? AND s.expires>? AND a.role='passenger' AND coalesce(json_extract(a.profile,'$.disabled'),0)=0 AND NOT EXISTS(SELECT 1 FROM rides WHERE p=a.id AND stage<6)",context.session,context.owner,now),
        sql(db,"INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END",context.bucket,now+60000,now,now),
        guard(db,"SELECT 1 FROM attempts WHERE bucket=? AND hits<=4",context.bucket),
      ] : [activeGuard(db, context, now),
        guard(db, "SELECT 1 FROM routing_jobs WHERE ride=? AND lease=? AND until_ms>?", context.trip.id, lease, now)]),
      guard(db, `SELECT 1 WHERE coalesce((SELECT used FROM ${ut} WHERE provider=? AND kind='day' AND period=?),0)<?
        AND coalesce((SELECT used FROM ${ut} WHERE provider=? AND kind='month' AND period=?),0)<?
        AND coalesce((SELECT sum(used) FROM ${ut} WHERE provider=? AND kind='day' AND period>=?),0)<?`,
      provider, day, limits.dailyLimit, provider, month, monthly, provider, rollingStart, monthly),
      guard(db, `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM ${st}
        WHERE provider=? AND (last_started>? OR cooldown_until>?))`, provider, now - limits.minGapMs, now),
      sql(db, `INSERT INTO ${st}(provider,last_started) VALUES(?,?)
        ON CONFLICT(provider) DO UPDATE SET last_started=excluded.last_started`, provider, now),
      ...[["day", day], ["month", month]].map(([kind, period]) => sql(db,
        `INSERT INTO ${ut}(provider,kind,period,used) VALUES(?,?,?,1)
         ON CONFLICT(provider,kind,period) DO UPDATE SET used=used+1`, provider, kind, period)),
    ]);
    return null;
  } catch (error) {
    if (!/routing_precondition/.test(String(error?.message))) return "usage-storage-unavailable";
    // Read-only diagnostics; no retry can bypass the failed atomic guard.
    const usage = await providerUsage(db, provider, limits, now).catch(() => null);
    if (!usage) return "usage-storage-unavailable";
    if (!usage.dailyRemaining || !usage.monthlyRemaining) return "free-limit-protected";
    if (usage.cooldownUntil > now) return "provider-cooldown";
    return "request-throttled";
  }
}

async function outcome(db, provider, ok, at, cooldownUntil = 0, reason = "") {
  const { day, month } = periods(at), column = ok ? "success" : "failures";
  const ut = usageTable(provider), st = stateTable(provider);
  const jobs = [["day", day], ["month", month]].map(([kind, period]) => sql(db,
    `UPDATE ${ut} SET ${column}=${column}+1 WHERE provider=? AND kind=? AND period=?`, provider, kind, period));
  if (cooldownUntil) jobs.push(sql(db,
    `UPDATE ${st} SET cooldown_until=max(cooldown_until,?),reason=? WHERE provider=?`,
    cooldownUntil, reason, provider));
  await db.batch(jobs);
}

async function providerRequest(provider, env, context, fetcher, compact = false) {
  const { trip } = context, start = trip.live.pos.map(n => +n.toFixed(5));
  const target = context.target || (trip.s === 2
    ? (trip.pin || trip.pickupPos || stops[trip.a])
    : (trip.destPin || trip.destPos || stops[trip.b]));
  // Never pass a stationary/parked vehicle heading that could force a long
  // opposite-direction U-turn loop when starting a trip.
  const stationary = Number.isFinite(trip.live?.speed) && trip.live.speed < 2;
  const heading = !context.quote && !compact && !stationary
    ? (validHeading(context.heading) ?? validHeading(trip.live?.heading) ?? validHeading(trip.live?.course))
    : null;
  const straightM = haversineM(start, target);
  let url, method = "GET", headers = { Accept: "application/json" }, body;
  if (provider === "ors") {
    // Pedicabs (v=2) are motorized 3-wheel road vehicles; never route them on
    // bicycle footpaths, promenades, stairs, or contraflow cycle lanes.
    // Do not ban "highways": Mati City has no expressways, and its main
    // National Highway spine is legally shared by cars, motorcycles and pedicabs.
    url = new URL("https://api.openrouteservice.org/v2/directions/driving-car/geojson");
    method = "POST";
    headers["Content-Type"] = "application/json";
    headers["Authorization"] = env.ORS_API_KEY.trim();
    const payload = {
      coordinates: [[start[1], start[0]], [target[1], target[0]]],
      preference: "recommended",
      instructions: !context.quote,
      units: "m",
      options: { avoid_features: ["ferries", "tollways"] },
    };
    if (straightM >= 300 && straightM <= 90000) {
      payload.alternative_routes = { target_count: 2, weight_factor: 1.4, share_factor: 0.6 };
    }
    if (!context.quote) {
      payload.continue_straight = true;
      if (heading !== null) payload.bearings = [[heading, 45], null];
    }
    body = JSON.stringify(payload);
  } else if (provider === "geoapify") {
    const mode = trip.v === 1 ? "motorcycle" : "drive";
    url = new URL("https://api.geoapify.com/v1/routing");
    url.search = new URLSearchParams({
      waypoints: `${start[0]},${start[1]}|${target[0]},${target[1]}`,
      mode,
      type: "balanced",
      avoid: "ferries|tolls",
      ...(trip.v === 2 ? { max_speed: "35" } : {}),
      ...(context.quote ? {} : { details: "instruction_details", lang: "en" }),
      apiKey: env.GEOAPIFY_API_KEY.trim(),
    }).toString();
  } else if (provider === "valhalla") {
    const costing = trip.v === 1 ? "motorcycle" : "auto";
    url = new URL(permittedValhalla(env) + "/route");
    method = "POST";
    headers["Content-Type"] = "application/json";
    const startLoc = { lat: start[0], lon: start[1], ...(heading !== null ? { heading, heading_tolerance: 45 } : {}) };
    // Avoid ferries, tolls and farm tracks, while keeping normal barangay roads
    // and Mati's National Highway accessible to all passenger vehicles.
    const costingOptions = trip.v === 2
      ? { auto: { use_tolls: 0, use_ferry: 0, use_tracks: 0, top_speed: 35 } }
      : trip.v === 1
        ? { motorcycle: { use_tolls: 0, use_ferry: 0, use_tracks: 0 } }
        : { auto: { use_tolls: 0, use_ferry: 0, use_tracks: 0 } };
    body = JSON.stringify({
      locations: [startLoc, { lat: target[0], lon: target[1] }],
      costing,
      costing_options: costingOptions,
      units: "kilometers",
      alternates: 2,
    });
  } else if (provider === "tomtom") {
    url = new URL("https://api.tomtom.com/routing/1/calculateRoute/" + start.join(",") + ":" + target.join(",") + "/json");
    // Omit vehicleCommercial (defaults to false): passenger cars, motorcycles
    // and motorized pedicabs must never receive commercial-truck bypass detours
    // (such as Mati Diversion Road). Avoid only ferries and tollRoads so normal
    // Mati barangay roads and the National Highway remain directly routable.
    url.search = new URLSearchParams({ key: env.TOMTOM_API_KEY.trim(), traffic: "true", departAt: "now",
      computeTravelTimeFor: "all", sectionType: "traffic", routeRepresentation: "polyline", instructionsType: "text", language: "en-GB",
      routeType: "fastest", travelMode: trip.v === 1 ? "motorcycle" : "car" }).toString();
    url.searchParams.append("avoid", "ferries");
    url.searchParams.append("avoid", "tollRoads");
    if (trip.v === 2) url.searchParams.set("vehicleMaxSpeed", "35");
    // TomTom Calculate Route v1 documents summaryOnly as omitting points,
    // not sections. Retain safety sections for fares and compact retries too.
    // https://docs.tomtom.com/routing-api/documentation/tomtom-maps/v1/calculate-route
    for (const type of ["travelMode", "ferry", "pedestrian"]) url.searchParams.append("sectionType", type);
    if (!compact && !context.quote) {
      if (heading !== null) url.searchParams.set("vehicleHeading", String(heading));
      url.searchParams.set("maxAlternatives", "2");
      url.searchParams.set("alternativeType", "anyRoute");
    }
    if (compact) {
      url.searchParams.delete("computeTravelTimeFor");
      url.searchParams.delete("language");
      url.searchParams.set("instructionsType", "coded");
    }
    if (context.quote) {
      for (const name of ["instructionsType","language"]) url.searchParams.delete(name);
      url.searchParams.set("routeRepresentation",context.includePath ? "polyline" : "summaryOnly");
      if (straightM >= 250) {
        url.searchParams.set("maxAlternatives", "2");
        url.searchParams.set("alternativeType", "anyRoute");
      }
    }
  } else {
    url = new URL(permittedOSRM(env) + "/route/v1/driving/" +
      [start, target].map(p => [p[1], p[0]].join(",")).join(";"));
    const params = { overview: "full", geometries: "geojson", steps: "true", alternatives: "true" };
    if (!context.quote) {
      params.continue_straight = "true";
      if (heading !== null) params.bearings = `${heading},45;`;
    }
    url.search = new URLSearchParams(params).toString();
  }
  const response = await fetcher(url.href, { method, redirect: "manual",
    headers, ...(body ? { body } : {}), signal: AbortSignal.timeout(6500) });
  if (!response.ok) {
    const error = Error("Provider unavailable");
    error.status = response.status;
    const retry = response.headers.get("Retry-After");
    const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry || "") - Date.now();
    error.retryMs = Number.isFinite(delay) ? Math.max(60000, Math.min(DAY, delay)) : 300000;
    throw error;
  }
  if (Number(response.headers.get("Content-Length")) > MAX_BODY) throw Error("Response too large");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let text = "", size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); throw Error("Response too large"); }
    text += decoder.decode(value, { stream: true });
  }
  const data = JSON.parse(text + decoder.decode());
  if (context.quote) {
    const quoteCandidates = [];
    if (provider === "ors") {
      for (const feat of (data?.features || []).slice(0, 3)) {
        const s = feat?.properties?.summary;
        if (nonnegative(s?.distance) && nonnegative(s?.duration)) {
          quoteCandidates.push({ distance: s.distance, duration: s.duration, source: feat });
        }
      }
    } else if (provider === "geoapify") {
      for (const feat of (data?.features || []).slice(0, 3)) {
        const p = feat?.properties;
        if (nonnegative(p?.distance) && nonnegative(p?.time)) {
          quoteCandidates.push({ distance: p.distance, duration: p.time, source: feat });
        }
      }
    } else if (provider === "valhalla") {
      const trips = [data?.trip, ...(Array.isArray(data?.alternates) ? data.alternates.slice(0, 2).map((a) => a?.trip || a) : [])];
      for (const t of trips) {
        const s = t?.summary;
        if (nonnegative(s?.length) && nonnegative(s?.time)) {
          quoteCandidates.push({ distance: s.length * 1000, duration: s.time, source: t });
        }
      }
    } else if (provider === "osrm") {
      for (const r of (data?.routes || []).slice(0, 3)) {
        if (nonnegative(r?.distance) && nonnegative(r?.duration)) {
          quoteCandidates.push({ distance: r.distance, duration: r.duration, source: r });
        }
      }
    } else {
      for (const r of (data?.routes || []).slice(0, 3)) {
        const s = r?.summary;
        if (nonnegative(s?.lengthInMeters) && nonnegative(s?.travelTimeInSeconds)) {
          const hasClosure = hasClosedTomTomSection(r.sections);
          quoteCandidates.push({
            distance: s.lengthInMeters,
            duration: s.travelTimeInSeconds,
            noTrafficDuration: nonnegative(s.noTrafficTravelTimeInSeconds) ? s.noTrafficTravelTimeInSeconds : null,
            hasClosure,
            restricted: hasRestrictedTomTomSection(r.sections),
            source: r,
          });
        }
      }
    }
    if (!quoteCandidates.length) throw Error("Invalid route");
    const usable = context.includePath ? quoteCandidates.filter(candidate => {
      // Keep prohibition evidence even when that route has no usable geometry.
      // A malformed alternative must not turn a closure into a provider error.
      if (candidate.hasClosure || candidate.restricted) return true;
      try {
        const checked = { route: { routes: [{ geometry: fareGeometry(provider, candidate.source) }] } };
        validateRouteEndpoints(checked, start, target);
        candidate.geometry = checked.route.routes[0].geometry;
        candidate.roadAccess = checked.roadAccess;
        return true;
      } catch { return false; }
    }) : quoteCandidates;
    const best = selectFareCandidate(usable, { vehicle: trip.v });
    const road = { distance: best.distance, duration: best.duration };
    const result = { route: { routes: [road] } };
    if (context.includePath) {
      road.geometry = usable[best.index].geometry;
      result.roadAccess = usable[best.index].roadAccess;
    }
    return result;
  }
  const selectionOptions = { previousRoute: context.previousRoute || null, reason: context.reason || "start", vehicle: trip.v };
  let normalized;
  try {
    if (provider === "ors") normalized = normalizeORS(data, selectionOptions);
    else if (provider === "geoapify") normalized = normalizeGeoapify(data);
    else if (provider === "valhalla") normalized = normalizeValhalla(data, selectionOptions);
    else if (provider === "tomtom") normalized = normalizeTomTom(data, true, selectionOptions);
    else normalized = normalizeOSRM(data, selectionOptions);
  } catch (error) {
    if (provider === "tomtom" && /guidance/i.test(error.message) && data?.routes?.[0]) {
      const source = data.routes[0];
      normalized = normalizeTomTom({routes:[{...source,guidance:null}]},true, selectionOptions);
    } else throw error;
  }
  // Validate coordinates lie in Mati and start/end snap within drivable tolerance.
  validateRouteEndpoints(normalized, start, target);
  if (provider === "ors" || provider === "osrm") {
    normalized = calibrateVehicleTiming(normalized, trip.v);
  }
  if (Array.isArray(normalized.alternatives)) {
    const validAlts = [];
    for (const alt of normalized.alternatives) {
      try {
        validateRouteEndpoints(alt, start, target);
        const cal = (provider === "ors" || provider === "osrm") ? calibrateVehicleTiming(alt, trip.v) : alt;
        const r = cal.route.routes[0];
        validAlts.push({ ...cal, distance: r.distance, duration: r.duration });
      } catch {}
    }
    if (validAlts.length > 1) {
      const baseDur = validAlts[0].duration;
      const baseDist = validAlts[0].distance;
      const reindexed = validAlts.map((a, i) => ({
        ...a,
        index: i,
        deltaSeconds: Math.round(a.duration - baseDur),
        deltaDistance: Math.round(a.distance - baseDist),
      }));
      normalized = { ...normalized, alternatives: reindexed };
      if (!reindexed[normalized.selectedIndex]) normalized.selectedIndex = 0;
    } else {
      delete normalized.alternatives;
      delete normalized.selectedIndex;
    }
  }
  return normalized;
}

function failureCategory(error) {
  if (error?.code === "NO_VALID_ROUTE") return "no-valid-route";
  if (error?.status === 429) return "provider-cooldown";
  if ([401,403].includes(error?.status)) return "provider-configuration-required";
  if ([400,404,422].includes(error?.status)) return "provider-request-rejected";
  if (error?.status >= 500) return "provider-unavailable";
  if (["TimeoutError","AbortError"].includes(error?.name)) return "provider-timeout";
  if (error instanceof SyntaxError || /Invalid (?:fare |encoded )?geometry|Invalid route|Response too large|Route too large/.test(error?.message))
    return "provider-invalid-route";
  return "provider-unavailable";
}

export async function requestRoute(db, env, context, now = Date.now(), fetcher = fetch) {
  const { trip, driver, consent, reason, session } = context, config = routingConfig(env);
  check(driver?.role === "driver" && trip?.d === driver.id && [2, 4].includes(trip.s) &&
    consent === true && typeof session === "string" && typeof trip.sid === "string" &&
    ["start", "refresh", "off-route"].includes(reason), "Start navigation for the active ride.", 409);
  if (!config.enabled) return { routing: envelope(config, "routing-disabled") };
  const navConfig = await loadNavConfig(db);
  const maxNavAcc = navConfig.navMaxAccuracyM || 35;
  const routeTarget = trip.s === 2
    ? (trip.pin || trip.pickupPos || stops[trip.a])
    : (trip.destPin || trip.destPos || stops[trip.b]);
  const cached = await routingSnapshot(db, env, trip, now);
  if (cached?.reason === "usage-storage-unavailable") return { routing: cached };
  if (!within(trip.live?.pos) || !nonnegative(trip.live.accuracy) || trip.live.accuracy > maxNavAcc ||
      !Number.isFinite(trip.live.at) || trip.live.at <= now - 30000 || trip.live.at > now + 5000 ||
      !Number.isFinite(trip.live.time) || trip.live.time <= now - 30000 || trip.live.time > now + 5000 ||
      !within(routeTarget))
    return { routing: isRouteInvalidation(cached)
      ? { ...cached, refreshReason: "fresh-gps-required", retryAfterMs: 2000 }
      : envelope(config, "fresh-gps-required", 2000) };
  // Match the shared navigator's deviation threshold. A different parallel
  // road must not leave guidance paused while a stricter server returns the
  // unchanged route. Accuracy-aware distance plus the 3s interval still bounds
  // noise; the client requires successive off-route fixes before requesting.
  const progress = trip.live.routeProgress;
  const metrics = cached?.route ? navigationMetrics(cached.route) : null;
  const matchedNow = metrics ? positionOnRoute(metrics.route, trip.live.pos,Infinity,0,null,MAX_STEP_POINTS,metrics) : null;
  const reverseByDistance = cached?.route && progress?.revision === cached.revision && progress.stage === trip.s &&
    progress.fixTime === trip.live.time && progress.reverse >= 2 && Number.isFinite(progress.highWater) &&
    progress.highWater - (matchedNow?.along ?? Infinity) > Math.max(45, trip.live.accuracy * 2);
  const reverseByHeading = cached?.route && progress?.revision === cached.revision && progress.stage === trip.s &&
    progress.fixTime === trip.live.time && progress.reverse >= 2 && matchedNow?.bearing != null &&
    (validHeading(context.heading) ?? validHeading(trip.live?.heading) ?? validHeading(trip.live?.course)) !== null &&
    angleDiff(validHeading(context.heading) ?? validHeading(trip.live?.heading) ?? validHeading(trip.live?.course), matchedNow.bearing) > 130;
  const reverse = reverseByDistance || reverseByHeading;
  const offRoute = cached?.route && (reverse || (matchedNow?.away ?? Infinity) >
    Math.max(22, trip.live.accuracy * 1.6));
  if (cached?.route && cached.freshUntil > now && !(reason === "off-route" && offRoute && now - cached.generatedAt >= DEVIATION_GAP_MS))
    return { routing: cached };
  const lease = id();
  try {
    await db.batch([
      activeGuard(db, context, now),
      // Physical deletion is opportunistic on routing activity, in addition to
      // immediate deletes on stop/logout/stage change/end. No location archive.
      sql(db, `DELETE FROM routing_routes WHERE expires_at<=? AND NOT (
        coalesce(json_extract(data,'$.routePolicyVersion'),0)=? AND json_type(data,'$.route')='null'
        AND coalesce(json_extract(data,'$.reason'),'')='no-valid-route'
        AND EXISTS(SELECT 1 FROM rides r WHERE r.id=routing_routes.ride
          AND r.stage=routing_routes.stage AND r.stage IN (2,4)
          AND json_extract(r.data,'$.sid')=routing_routes.sharing))`, now, ROUTE_POLICY_VERSION),
      sql(db, "DELETE FROM routing_jobs WHERE next_at<?", now - DAY),
      sql(db, `INSERT INTO routing_jobs(ride,stage,sharing,lease,until_ms,next_at,reason) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(ride) DO UPDATE SET stage=excluded.stage,sharing=excluded.sharing,lease=excluded.lease,
        until_ms=excluded.until_ms,next_at=excluded.next_at,reason=excluded.reason
        WHERE routing_jobs.until_ms<=? AND (routing_jobs.stage<>? OR routing_jobs.sharing<>? OR routing_jobs.next_at<=?)`,
      trip.id, trip.s, trip.sid, lease, now + LEASE_MS, now + REQUEST_GAP_MS, "route-pending", now, trip.s, trip.sid, now),
      guard(db, "SELECT 1 FROM routing_jobs WHERE ride=? AND lease=?", trip.id, lease),
    ]);
  } catch (error) {
    if (isRouteInvalidation(cached)) return { routing: { ...cached,
      refreshReason: /routing_precondition/.test(String(error?.message)) ? "route-pending" : "usage-storage-unavailable",
      retryAfterMs: 2000 } };
    return { routing: /routing_precondition/.test(String(error?.message))
      ? cached?.route ? { ...cached, reason: "request-throttled" } : envelope(config, "route-pending", 2000)
      : { ...envelope(config, "usage-storage-unavailable"), status: "unavailable" } };
  }
  const routeContext = { ...context, target: routeTarget, previousRoute: cached?.route || null };
  const activeProviders = providerOrder(config, true, navConfig).filter(provider =>
    cached?.reason !== "no-valid-route" || provider === cached.invalidationProvider);
  const adaptiveRefreshMs = Math.max(30000, Math.min(300000, (navConfig.trafficRefreshMovingS || 90) * 1000));
  const idleRefreshMs = Math.max(60000, Math.min(600000, (navConfig.trafficRefreshIdleS || 240) * 1000));
  let failure = "provider-not-configured", attempted = false, noValidReported = false, invalidatedAt = 0, invalidationProvider = null;
  for (const provider of activeProviders) {
    const at = Math.max(now, Date.now());
    const blocked = await reserveProvider(db, provider, config, routeContext, lease, at);
    if (blocked) {
      failure = blocked;
      if (blocked === "usage-storage-unavailable") break;
      continue;
    }
    attempted = true;
    let answered = false;
    const compact = provider === "tomtom" && ["provider-request-rejected","provider-invalid-route","provider-retry-compact"].includes(cached?.refreshReason || cached?.reason);
    try {
      const result = await providerRequest(provider, env, routeContext, fetcher, compact);
      const generatedAt = Math.max(now, Date.now(), (cached?.invalidatedAt || 0) + 1);
      const trafficSource = provider === "tomtom" ? (result.trafficSource || "unavailable") : "unavailable";
      const trafficOptimized = provider === "tomtom" && trafficSource === "live";
      const value = { status: "ready", ...result, routePolicyVersion: ROUTE_POLICY_VERSION, provider, trafficAware: provider === "tomtom" && trafficSource !== "historical",
        trafficSource, trafficOptimized,
        trafficUpdatedAt: trafficSource === "live" ? generatedAt : null,
        tripId: trip.id, stage: trip.s,
        trafficStale: false, generatedAt, freshUntil: generatedAt + adaptiveRefreshMs,
        expiresAt: generatedAt + ROUTE_RETENTION_MS, revision: lease,
        reason: provider === "tomtom" && trafficSource !== "historical" ? "traffic-aware" : "fallback-no-live-traffic",
        attribution: providerAttribution(provider),
        primaryConfigured: config.primaryConfigured, fallbackConfigured: config.fallbackConfigured,
        retryAfterMs: adaptiveRefreshMs,
        adaptiveRefreshMs, idleRefreshMs };
      let serialized = JSON.stringify(value);
      if (serialized.length > 500000 && Array.isArray(value.alternatives)) {
        // Keep the selected route even when detailed alternatives are large.
        value.alternatives = value.alternatives.slice(0, 2);
        if (value.selectedIndex >= value.alternatives.length) value.selectedIndex = 0;
        serialized = JSON.stringify(value);
        if (serialized.length > 500000) {
          delete value.alternatives;
          delete value.selectedIndex;
          serialized = JSON.stringify(value);
        }
      }
      if (serialized.length > 600000) throw Error("Route too large");
      answered = true;
      await outcome(db, provider, true, at);
      await db.batch([
        activeGuard(db, routeContext, generatedAt),
        guard(db, "SELECT 1 FROM routing_jobs WHERE ride=? AND lease=? AND until_ms>?", trip.id, lease, generatedAt),
        sql(db, `INSERT INTO routing_routes(ride,stage,sharing,generated_at,expires_at,data) VALUES(?,?,?,?,?,?)
          ON CONFLICT(ride) DO UPDATE SET stage=excluded.stage,sharing=excluded.sharing,
          generated_at=excluded.generated_at,expires_at=excluded.expires_at,data=excluded.data`,
        trip.id, trip.s, trip.sid, generatedAt, value.expiresAt, serialized),
        // Only a successful route shortens the lease cooldown. The fresh
        // cache still blocks ordinary refreshes and on-route requests.
        sql(db, "UPDATE routing_jobs SET until_ms=0,reason=?,next_at=? WHERE ride=? AND lease=?",
          value.reason, generatedAt + DEVIATION_GAP_MS, trip.id, lease),
      ]);
      await recordNavTelemetry(db, "traffic", trafficSource, generatedAt);
      return { routing: value };
    } catch (error) {
      // A failed post-fetch guard must not start a fallback for a changed ride.
      if (/routing_precondition/.test(String(error?.message))) {
        failure = "ride-changed"; break;
      }
      if (answered) { failure = "usage-storage-unavailable"; break; }
      const cooldown = error?.status === 429 ? at + (error.retryMs || 300000) :
        [401, 403].includes(error?.status) ? at + DAY : at + 30000;
      failure = failureCategory(error);
      if (failure === "provider-request-rejected" && error.status === 400 && provider === "tomtom" && !compact)
        failure = "provider-retry-compact";
      noValidReported = failure === "no-valid-route";
      if (noValidReported) { invalidatedAt = Math.max(now, Date.now()); invalidationProvider = provider; }
      await recordNavTelemetry(db, "route_fail", `${provider}:${failure}`, at);
      try {
        if (noValidReported) {
          // New closure/restriction evidence cannot leave an older cached road
          // drawable. The metadata tombstone also orders delayed responses.
          const retired = invalidatedRoute(config, trip, failure, invalidatedAt, provider);
          await db.batch([
            activeGuard(db, routeContext, invalidatedAt),
            guard(db, "SELECT 1 FROM routing_jobs WHERE ride=? AND lease=? AND until_ms>?", trip.id, lease, invalidatedAt),
            sql(db, `INSERT INTO routing_routes(ride,stage,sharing,generated_at,expires_at,data) VALUES(?,?,?,?,?,?)
              ON CONFLICT(ride) DO UPDATE SET stage=excluded.stage,sharing=excluded.sharing,
              generated_at=excluded.generated_at,expires_at=excluded.expires_at,data=excluded.data`,
              trip.id, trip.s, trip.sid, invalidatedAt, retired.expiresAt, JSON.stringify(retired)),
          ]);
        }
        await outcome(db, provider, false, at, cooldown, failure);
      } catch (error) {
        failure = /routing_precondition/.test(String(error?.message)) ? "ride-changed" : "usage-storage-unavailable";
        break;
      }
      // A different provider cannot clear explicit prohibition evidence until
      // the exclusions can be transferred and verified on its candidate roads.
      if (noValidReported) break;
    }
  }
  if (noValidReported && !["ride-changed", "usage-storage-unavailable"].includes(failure)) failure = "no-valid-route";
  if (!attempted && failure !== "ride-changed") await recordNavTelemetry(db, "route_fail", failure, now);
  let retryAfterMs = !attempted && failure === "request-throttled" ? 1500 : REQUEST_GAP_MS;
  if (["provider-cooldown","provider-configuration-required"].includes(failure)) {
    const checkProvider = activeProviders.at(-1) || "tomtom";
    const state = await sql(db, `SELECT cooldown_until FROM ${stateTable(checkProvider)} WHERE provider=?`,
      checkProvider).first().catch(()=>null);
    retryAfterMs = Math.max(retryAfterMs, (state?.cooldown_until || 0) - Date.now());
  }
  try { await sql(db, "UPDATE routing_jobs SET until_ms=0,reason=?,next_at=? WHERE ride=? AND lease=?",
    failure, Math.max(now, Date.now()) + retryAfterMs, trip.id, lease).run(); }
  catch { failure = "usage-storage-unavailable"; }
  const current = await routingSnapshot(db, env, trip, now);
  if (noValidReported && failure !== "ride-changed")
    return { routing: { ...invalidatedRoute(config, trip, "no-valid-route", invalidatedAt, invalidationProvider), retryAfterMs } };
  if (isRouteInvalidation(current) && failure !== "ride-changed")
    return { routing: { ...current, refreshReason: failure, retryAfterMs } };
  return { routing: current?.route && !noValidReported && failure !== "ride-changed" ? { ...current, reason: failure, retryAfterMs } :
    { ...envelope(config, failure, retryAfterMs), status: failure === "route-pending" ? "waiting" : "unavailable" } };
}

// Switch between already-fetched route alternatives without consuming provider
// quota or altering the original traffic freshness window.
export async function selectAlternativeRoute(db, env, context, now = Date.now()) {
  const { trip, driver, session, index, revision } = context, config = routingConfig(env);
  check(driver?.role === "driver" && trip?.d === driver.id && [2, 4].includes(trip.s) &&
    typeof session === "string" && typeof trip.sid === "string" &&
    Number.isInteger(index) && index >= 0 && index < 3, "Select a valid route option.", 409);
  if (!config.enabled) return { routing: envelope(config, "routing-disabled") };
  const row = await sql(db,
    "SELECT data,expires_at FROM routing_routes WHERE ride=? AND stage=? AND sharing=?",
    trip.id, trip.s, trip.sid).first().catch(() => null);
  check(row, "Current route has expired. Refresh to load routes.", 409);
  const saved = JSON.parse(row.data);
  if (isRouteInvalidation(saved)) return { routing: await routingSnapshot(db, env, trip, now) };
  check(row.expires_at > now, "Current route has expired. Refresh to load routes.", 409);
  if (!reviewedSnapshot(saved)) return { routing: await retireSnapshot(db, config, env, trip, row, now) };
  if (revision != null && String(revision) !== String(saved.revision)) {
    return { routing: freshen(saved, now) };
  }
  check(Array.isArray(saved.alternatives) && index < saved.alternatives.length, "Alternative route unavailable.", 409);
  if (saved.selectedIndex === index) return { routing: freshen(saved, now) };
  const chosen = saved.alternatives[index];
  const nextRevision = id();
  const updated = {
    ...saved,
    route: chosen.route,
    geometryOnly: chosen.geometryOnly === true,
    trafficDelaySeconds: chosen.trafficDelaySeconds ?? null,
    trafficSections: chosen.trafficSections ?? null,
    noTrafficDuration: chosen.noTrafficDuration ?? null,
    historicDuration: chosen.historicDuration ?? null,
    trafficSource: saved.provider === "tomtom" ? (chosen.trafficSource || saved.trafficSource || "unavailable") : "unavailable",
    trafficOptimized: saved.provider === "tomtom" && (chosen.trafficOptimized === true),
    selectedIndex: index,
    revision: nextRevision,
  };
  const serialized = JSON.stringify(updated);
  check(serialized.length <= 600000, "Route too large.", 409);
  try { await db.batch([
    guard(db,
      `SELECT 1 FROM rides r JOIN sessions s ON s.owner=r.d
       WHERE r.id=? AND r.d=? AND r.stage=? AND s.digest=? AND s.expires>?
         AND json_extract(r.data,'$.sid')=?`,
      trip.id, driver.id, trip.s, session, now, trip.sid),
    guard(db, "SELECT 1 FROM routing_routes WHERE ride=? AND stage=? AND sharing=? AND expires_at>? AND data=?",
      trip.id, trip.s, trip.sid, now, row.data),
    sql(db, "UPDATE routing_routes SET data=? WHERE ride=? AND stage=? AND sharing=? AND expires_at>?",
      serialized, trip.id, trip.s, trip.sid, now),
  ]); } catch (error) {
    check(!/routing_precondition/.test(String(error?.message)), "The route changed. Refresh before selecting an alternative.", 409);
    throw error;
  }
  return { routing: freshen(updated, now) };
}

async function providerUsage(db, provider, limits, now) {
  const { day, month, rollingStart } = periods(now);
  const ut = usageTable(provider), st = stateTable(provider);
  const rows = (await sql(db, `SELECT * FROM ${ut} WHERE provider=? AND (kind='day' AND period>=? OR kind='month' AND period=?)`,
    provider, rollingStart, month).all()).results;
  const today = rows.find(r => r.kind === "day" && r.period === day),
    monthly = rows.find(r => r.kind === "month" && r.period === month),
    dailyRows = rows.filter(r => r.kind === "day"),
    rolling = dailyRows.reduce((sum, row) => sum + row.used, 0),
    state = await sql(db, `SELECT cooldown_until,reason FROM ${st} WHERE provider=?`, provider).first();
  const used = Math.max(monthly?.used || 0, rolling) + limits.externalReserve;
  const nowDate = new Date(now);
  const dayOfMonth = Math.max(1, nowDate.getUTCDate());
  const daysInMonth = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() + 1, 0)).getUTCDate();
  const monthPrefix = month + "-";
  const monthDaysUsed = dailyRows.filter((r) => r.period.startsWith(monthPrefix)).reduce((s, r) => s + r.used, 0);
  const monthBasis = Math.max(monthly?.used || 0, monthDaysUsed);
  const dailyAverage = Math.round((monthBasis / dayOfMonth) * 10) / 10;
  const projectedMonthly = Math.round(dailyAverage * daysInMonth) + limits.externalReserve;
  const projectedPercent = limits.monthlyLimit ? Math.min(999, Math.round((projectedMonthly / limits.monthlyLimit) * 100)) : 100;
  return { provider, dailyLimit: limits.dailyLimit, monthlyLimit: limits.monthlyLimit,
    dailyUsed: today?.used || 0, monthlyUsed: monthly?.used || 0, rollingUsed: rolling,
    externalReserve: limits.externalReserve, dailyRemaining: Math.max(0, limits.dailyLimit - (today?.used || 0)),
    monthlyRemaining: Math.max(0, limits.monthlyLimit - used),
    success: monthly?.success || 0, failures: monthly?.failures || 0,
    percent: limits.monthlyLimit ? Math.min(100, Math.round(used / limits.monthlyLimit * 100)) : 100,
    dailyAverage, projectedMonthly, projectedPercent,
    cooldownUntil: state?.cooldown_until || 0, reason: state?.cooldown_until > now ? state.reason : "",
    daily: dailyRows.map(r => ({ date: r.period, used: r.used, success: r.success, failures: r.failures })) };
}

export async function routingUsage(db, env, now = Date.now()) {
  const config = routingConfig(env), { day, month } = periods(now);
  const listed = ["tomtom", "osrm"];
  if (config.orsConfigured) listed.push("ors");
  if (config.geoapifyConfigured) listed.push("geoapify");
  if (config.valhallaConfigured) listed.push("valhalla");
  try {
    const [providers, navConfig, navTelemetry] = await Promise.all([
      Promise.all(listed.map(provider => providerUsage(db, provider, config[provider], now))),
      loadNavConfig(db),
      loadNavTelemetry(db, now),
    ]);
    const isConfigured = (p) => p === "tomtom" ? config.tomtomConfigured : p === "osrm" ? config.fallbackConfigured : config[p + "Configured"];
    return { storageReady: true, ...config, providers, navConfig, navTelemetry, generatedAt: now, day, month, timezone: "UTC",
      basis: "MatiWheels outbound request reservations; includes errors and timeouts. External keys are not measured.",
      protection: "Daily, calendar-month and rolling 31-day hard stops; reservations are atomic before provider calls.",
      accountUsageRealtime: false, paidOveragesEnabled: false,
      alerts: providers.filter(p => isConfigured(p.provider))
        .flatMap(p => {
          const out = [];
          if (p.percent >= 100 || !p.dailyRemaining || !p.monthlyRemaining) {
            out.push({ provider: p.provider, level: "protected", threshold: 100, message: "100% of free routing budget reached — provider calls paused at the free-plan safety limit" });
          } else if (p.percent >= 90) {
            out.push({ provider: p.provider, level: "critical", threshold: 90, message: "90% of routing budget reserved" });
          } else if (p.percent >= 75) {
            out.push({ provider: p.provider, level: "warning", threshold: 75, message: "75% of routing budget reserved" });
          } else if (p.percent >= 50) {
            out.push({ provider: p.provider, level: "notice", threshold: 50, message: "50% of routing budget reserved" });
          }
          return out;
        }) };
  } catch { return { storageReady: false, ...config, providers: [], generatedAt: now, day, month,
    timezone: "UTC", paidOveragesEnabled: false, reason: "Routing is paused because usage storage is unavailable.", alerts: [] }; }
}

 // Explicit passenger fare checks share the exact same daily, monthly, rolling and
 // provider pacing budget as navigation. Preview geometry is transient; the optional
 // summary cache uses rounded endpoint keys and stores distance and time.
export async function requestFareDistance(db,env,{owner,session,from,to,vehicle,destId=null,includePath=false},now=Date.now(),fetcher=fetch) {
  const config=routingConfig(env);
  const navConfig = await loadNavConfig(db);
  const order=providerOrder(config, false, navConfig);
  check(config.enabled&&order.length>0&&within(from)&&within(to),"Road pricing is unavailable. Try again when routing is available.",503);
  const bucket=await sign(env.MW_PEPPER,"fare-quote:"+owner);
  const staticDestIdx = stops.findIndex(p=>p[0]===to[0]&&p[1]===to[1]);
  const destKey = staticDestIdx >= 0 ? String(staticDestIdx) : `${to[0].toFixed(4)},${to[1].toFixed(4)}`;
  const context={quote:true,includePath,owner,session,bucket,target:to,trip:{s:4,v:vehicle,live:{pos:from},b:staticDestIdx>=0?staticDestIdx:(Number.isInteger(destId)?destId:0),destPin:staticDestIdx<0?to:null}};
  // A different adapter or a general cache flag cannot grant permission to
  // share TomTom results across users. Retain the existing policy only for
  // eligible providers that are actually configured in this request.
  const cacheProviders = order.filter(provider => provider !== "tomtom" &&
    (env.MW_ENABLE_FARE_CACHE === "true" || V2_PROVIDERS.has(provider)));
  const useCache = cacheProviders.length > 0;
  const cacheKey = `route-policy-${ROUTE_POLICY_VERSION}:${from[0].toFixed(4)},${from[1].toFixed(4)}:${destKey}:${vehicle}`;
  // Reuse the existing expiring operation store for evidence, not the positive
  // distance cache. Its key is signed and its body contains no coordinates or
  // passenger identifier. A shared namespace prevents another passenger from
  // bypassing the same known prohibition when the source is at its quota.
  const safetyKey = await sign(env.MW_PEPPER, "maps-fare-prohibition:" + cacheKey);
  let prohibition = null;
  try {
    check(await sql(db, `SELECT 1 FROM sessions s JOIN accounts a ON a.id=s.owner
      WHERE s.digest=? AND s.owner=? AND s.expires>? AND a.role='passenger'
        AND coalesce(json_extract(a.profile,'$.disabled'),0)=0
        AND NOT EXISTS(SELECT 1 FROM rides WHERE p=a.id AND stage<6)`, session, owner, now).first(),
      "Sign in as the passenger before checking a road fare.", 403);
    const evidence = await sql(db, `SELECT response FROM idempotency_keys
      WHERE owner='maps-routing' AND op='fare-prohibition-v1' AND idem_key=? AND expires_at>?`, safetyKey, now).first();
    if (evidence) {
      prohibition = JSON.parse(evidence.response);
      if (!prohibition || typeof prohibition.provider !== "string" || !Number.isFinite(prohibition.invalidatedAt))
        throw Error("Invalid road access evidence");
    }
  } catch (error) {
    if (error instanceof Response) throw error;
    check(false, "Cannot verify road access right now. No booking was made.", 503);
  }
  if (useCache && !includePath && !prohibition) {
    try {
      const hit = await sql(db, `SELECT meters,minutes,expires_at FROM fare_distance_cache WHERE cache_key=? AND expires_at>?
        AND provider IN (${cacheProviders.map(() => "?").join(",")})
        AND NOT EXISTS(SELECT 1 FROM idempotency_keys WHERE owner='maps-routing' AND op='fare-prohibition-v1'
          AND idem_key=? AND expires_at>?)`, cacheKey, now, ...cacheProviders, safetyKey, now).first();
      if (hit) return { meters: hit.meters, minutes: hit.minutes };
    } catch { check(false, "Cannot verify road access right now. No booking was made.", 503); }
  }
  let lastBlocked = null, lastError = null;
  for (const provider of order.filter(provider => !prohibition || provider === prohibition.provider)) {
    const blocked = await reserveProvider(db, provider, config, context, null, now);
    if (blocked) {
      lastBlocked = { provider, blocked };
      if (blocked === "usage-storage-unavailable") break;
      continue;
    }
    const startedAt = Math.max(now, Date.now());
    let answered = false;
    try {
      const result = await providerRequest(provider, env, context, fetcher);
      const road = result.route.routes[0];
      if (!(road.distance > 0 && road.distance <= 200000 && road.duration >= 0 && road.duration <= 86400)) throw Error("Invalid road length");
      answered = true;
      await outcome(db, provider, true, now);
      const out = { meters: Math.max(1, Math.round(road.distance)), minutes: Math.max(1, Math.ceil(road.duration / 60)) };
      // Do not let an in-flight success overwrite newer prohibition evidence.
      // Only a request started after that evidence, at its source, can clear it.
      await db.batch([
        guard(db, `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM idempotency_keys
          WHERE owner='maps-routing' AND op='fare-prohibition-v1' AND idem_key=? AND expires_at>?
            AND (json_extract(response,'$.provider')<>? OR created_at>=?))`, safetyKey, now, provider, startedAt),
        sql(db, `DELETE FROM idempotency_keys WHERE owner='maps-routing' AND op='fare-prohibition-v1'
          AND (expires_at<=? OR (idem_key=? AND json_extract(response,'$.provider')=? AND created_at<?))`,
          now, safetyKey, provider, startedAt),
        // Retire expired entries and any legacy TomTom row for these endpoints
        // only after authorization and a successful, guarded provider result.
        sql(db, "DELETE FROM fare_distance_cache WHERE expires_at<=? OR (cache_key=? AND provider='tomtom')", now, cacheKey),
        ...(useCache && !includePath && cacheProviders.includes(provider) ? [
          sql(db, "INSERT INTO fare_distance_cache(cache_key,provider,meters,minutes,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET provider=excluded.provider,meters=excluded.meters,minutes=excluded.minutes,expires_at=excluded.expires_at",
            cacheKey, provider, out.meters, out.minutes, now + 300000),
        ] : []),
      ]);
      return includePath ? {...out, roadPath:road.geometry.coordinates, roadAttribution:providerAttribution(provider)} : out;
    } catch (error) {
      if (/routing_precondition/.test(String(error?.message))) { lastError = noValidRoute(); break; }
      if (answered) check(false, "Cannot verify road access right now. No booking was made.", 503);
      lastError = error;
      if (error?.code === "NO_VALID_ROUTE") {
        const invalidatedAt = Math.max(now, Date.now());
        prohibition = { provider, invalidatedAt };
        await db.batch([
          sql(db, `DELETE FROM fare_distance_cache WHERE cache_key=?`, cacheKey),
          sql(db, `DELETE FROM idempotency_keys WHERE owner='maps-routing' AND op='fare-prohibition-v1' AND expires_at<=?`, now),
          sql(db, `INSERT INTO idempotency_keys(owner,op,idem_key,status,response,created_at,expires_at)
            VALUES('maps-routing','fare-prohibition-v1',?,503,?,?,?)
            ON CONFLICT(owner,op,idem_key) DO UPDATE SET status=excluded.status,response=excluded.response,
              created_at=excluded.created_at,expires_at=excluded.expires_at
            WHERE idempotency_keys.created_at<=excluded.created_at`,
            safetyKey, JSON.stringify(prohibition), invalidatedAt, invalidatedAt + ROUTE_RETENTION_MS),
        ]);
      }
      const cooldown = error?.status === 429 ? now + (error.retryMs || 300000) : [401, 403].includes(error?.status) ? now + DAY : now + 30000;
      await recordNavTelemetry(db, "route_fail", `fare:${provider}:${failureCategory(error)}`, now);
      await outcome(db, provider, false, now, cooldown, failureCategory(error));
      if (error?.code === "NO_VALID_ROUTE") break;
    }
  }
  if (prohibition || lastError?.code === "NO_VALID_ROUTE") check(false, "No accessible road route could be verified. Review the pickup or destination. No booking was made.", 503);
  if (lastError) check(false, "Could not calculate the road fare. No booking was made.", 503);
  if (lastBlocked?.blocked === "provider-cooldown") {
    const usage = await providerUsage(db, lastBlocked.provider, config[lastBlocked.provider], now);
    check(false, "Road fare paused. Try again in " + Math.max(1, Math.ceil((usage.cooldownUntil - now) / 1000)) + " seconds.", 429);
  }
  check(lastBlocked?.blocked !== "free-limit-protected", "The free routing allowance has been reached. Fares are paused.", 429);
  check(lastBlocked?.blocked !== "usage-storage-unavailable", "Cannot verify road fare usage right now. Try again later.", 503);
  check(false, "Please wait a minute before checking this fare again.", 429);
}

// Only the two leading candidates are compared, once per automatic search.
// Use the same atomic daily/monthly and cooldown guards as navigation.
export async function pickupSeconds(db,env,owner,session,from,to,v,fetcher=fetch) {
  const cfg=routingConfig(env);
  if(!cfg.enabled||!cfg.tomtomConfigured||!within(from)||!within(to)||
     !providerOrder(cfg,true,await loadNavConfig(db)).includes("tomtom"))return null;
  const now=Date.now();
  const context={quote:true,owner,session,target:to,bucket:await sign(env.MW_PEPPER,"pickup-eta:"+owner),
    trip:{s:2,v,live:{pos:from},pin:to,a:0}};
  if(await reserveProvider(db,"tomtom",cfg,context,null,now))return null;
  try {
    const result=await providerRequest("tomtom",env,context,(url,opts)=>
      fetcher(url,{...opts,signal:AbortSignal.timeout(2400)}));
    await outcome(db,"tomtom",true,now);
    return result.route.routes[0].duration;
  }catch(e){
    await outcome(db,"tomtom",false,now,now+(e.status===429?300000:30000),"pickup-unavailable");
    return null;
  }
}
