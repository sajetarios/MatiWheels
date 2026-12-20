// Routing stays in the authenticated Worker. No provider key, provider URL,
// raw response or passenger identity is returned to the browser or audit log.
import { check, id, sign } from "./security.js";

const DAY = 86400000;
export const ROUTE_FRESH_MS = 90000;
export const ROUTE_RETENTION_MS = 600000;
const REQUEST_GAP_MS = 30000;
const DEVIATION_GAP_MS = 3000;
const LEASE_MS = 20000;
const MAX_POINTS = 12000;
const MAX_BODY = 1500000;
import { points as stops } from "./ride-rules.js";
const nonnegative = n => Number.isFinite(n) && n >= 0;
const within = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  p[0] >= 6.9 && p[0] <= 6.99 && p[1] >= 126.17 && p[1] <= 126.31;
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

function providerOrder(config) {
  return [
    config.valhallaConfigured && "valhalla",
    config.orsConfigured && "ors",
    config.geoapifyConfigured && "geoapify",
    config.tomtomConfigured && "tomtom",
    config.fallbackConfigured && "osrm",
  ].filter(Boolean);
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
  if (coded) return { type: coded[0], modifier: coded[1] };
  // Older provider responses may omit codes. Limit fallback parsing to the
  // action before the road name, so "Right Avenue" cannot change a left turn.
  const action = text.split(/\s(?:onto|on|towards?)\s/i)[0].toLowerCase();
  const type = /\barriv|destination/.test(action) ? "arrive" : /^(?:head|depart|drive|start)\b/.test(action) ? "depart"
    : /roundabout/.test(action) ? "roundabout" : /^(?:keep|stay)\b/.test(action) ? "fork" : "turn";
  const modifier = /u[ -]?turn|turn around/.test(action) ? "uturn" : /sharp.*left/.test(action) ? "sharp left"
    : /sharp.*right/.test(action) ? "sharp right" : /slight.*left/.test(action) ? "slight left"
    : /slight.*right/.test(action) ? "slight right" : /\bleft\b/.test(action) ? "left" : /\bright\b/.test(action) ? "right" : "straight";
  return { type, modifier };
}
function indexedGeometry(coords, starts, index) {
  const start = starts[index], end = starts[index+1] ?? coords.length-1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= coords.length)
    throw Error("Invalid guidance geometry");
  return { type:"LineString", coordinates:coords.slice(start,end+1) };
}

export function normalizeORS(data) {
  const feat = data?.features?.[0];
  const coords = feat?.geometry?.coordinates;
  const props = feat?.properties;
  const summary = props?.summary;
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > MAX_POINTS ||
      !coords.every(coordinate) || !summary || !nonnegative(summary.distance) ||
      summary.distance > 200000 || !nonnegative(summary.duration) || summary.duration > DAY / 1000)
    throw Error("Invalid ORS route");
  const rawSteps = props?.segments?.flatMap((seg) => seg.steps || []) || [];
  const starts = rawSteps.map(s => s.way_points?.[0]);
  const steps = rawSteps.map((s,index) => {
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
  });
  return {
    route: { code: "Ok", routes: [{
      distance: summary.distance, duration: summary.duration,
      geometry: { type: "LineString", coordinates: coords },
      legs: [{ steps: steps.length ? steps : [{ distance: summary.distance, duration: summary.duration, name: "", maneuver: { type: "depart", modifier: "straight", location: coords[0] } }] }],
    }] },
    trafficSections: [],
  };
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
  const steps = rawSteps.map((s,index) => {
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
  });
  return {
    route: { code: "Ok", routes: [{
      distance: props.distance, duration: props.time,
      geometry: { type: "LineString", coordinates: coords },
      legs: [{ steps: steps.length ? steps : [{ distance: props.distance, duration: props.time, name: "", maneuver: { type: "depart", modifier: "straight", location: coords[0] } }] }],
    }] },
    trafficSections: [],
  };
}

function decodePolyline6(encoded) {
  const coords = [];
  let index = 0, lat = 0, lon = 0;
  while (index < encoded.length && coords.length < MAX_POINTS) {
    let shift = 0, result = 0, byte;
    do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    lon += (result & 1) ? ~(result >> 1) : (result >> 1);
    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

export function normalizeValhalla(data) {
  const trip = data?.trip, leg = trip?.legs?.[0];
  if (!trip || !leg || typeof leg.shape !== "string" || !nonnegative(trip.summary?.length) || !nonnegative(trip.summary?.time))
    throw Error("Invalid Valhalla route");
  const coords = decodePolyline6(leg.shape);
  if (coords.length < 2 || !coords.every(coordinate)) throw Error("Invalid Valhalla geometry");
  const distM = trip.summary.length * 1000, durS = trip.summary.time;
  const rawSteps = leg.maneuvers || [], starts = rawSteps.map(m => m.begin_shape_index);
  const steps = rawSteps.map((m,index) => {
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
  });
  return {
    route: { code: "Ok", routes: [{
      distance: distM, duration: durS,
      geometry: { type: "LineString", coordinates: coords },
      legs: [{ steps: steps.length ? steps : [{ distance: distM, duration: durS, name: "", maneuver: { type: "depart", modifier: "straight", location: coords[0] } }] }],
    }] },
    trafficSections: [],
  };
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

// TomTom Guidance offsets/times are cumulative, whereas our shared navigation
// renderer consumes per-segment distance/time. Preserve the exact geometry
// point indices so bends and maneuver progress work identically on both maps.
export function normalizeTomTom(data, allowPartial = false) {
  const source = data?.routes?.[0], summary = source?.summary;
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

function roadResult(source, coordinates, distance, duration, steps) {
  const summary = source.summary;
  // Only compare an explicitly live estimate with the no-traffic baseline.
  // Ordinary duration may include historical speeds or fallback routing.
  const live = summary.liveTrafficIncidentsTravelTimeInSeconds;
  const baseline = summary.noTrafficTravelTimeInSeconds;
  const trafficDelaySeconds = nonnegative(summary.trafficDelayInSeconds) ? summary.trafficDelayInSeconds :
    nonnegative(live) && baseline > 0 && nonnegative(baseline) && live >= baseline ? live - baseline : null;
  const geometryOnly = !steps.length;
  if (geometryOnly) steps = [{distance, duration, name: "", instruction: "Turn guidance unavailable", maneuver: {type: "notification", location: coordinates[0]}}];
  return { geometryOnly, route: { code: "Ok", routes: [{ distance, duration,
    geometry: { type: "LineString", coordinates }, legs: [{ steps }] }] },
    trafficDelaySeconds, trafficSections: normalizeTrafficSections(source.sections, coordinates.length),
    noTrafficDuration: nonnegative(summary.noTrafficTravelTimeInSeconds)
      ? summary.noTrafficTravelTimeInSeconds : null };
}

export function normalizeOSRM(data) {
  const row = data?.routes?.[0];
  if (data?.code !== "Ok" || !nonnegative(row?.distance) || row.distance > 200000 ||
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
        (count += step.geometry.coordinates.length) > MAX_POINTS * 2) throw Error("Invalid fallback guidance");
    return { distance: step.distance, duration: step.duration, name: roadName(step.name) || roadName(step.ref),
      maneuver: { type: safeText(step.maneuver.type, 40), modifier: safeText(step.maneuver.modifier, 40),
        location: step.maneuver.location,
        ...(Number.isInteger(step.maneuver.exit) ? { exit: step.maneuver.exit } : {}) },
      geometry: { type: "LineString", coordinates: step.geometry.coordinates } };
  });
  return { route: { code: "Ok", routes: [{ distance: row.distance, duration: row.duration,
    geometry: { type: "LineString", coordinates: row.geometry.coordinates }, legs: [{ steps }] }] },
    trafficDelaySeconds: null, noTrafficDuration: null };
}

function positionOnRoute(route, point, maximum = Infinity, minimum = 0) {
  const coordinates = route?.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length > MAX_POINTS) return null;
  const factor = Math.cos(point[0] * Math.PI / 180), x = point[1] * factor, y = point[0];
  let best = null, along = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const a = coordinates[i - 1], b = coordinates[i], ax = a[0] * factor, ay = a[1];
    const dx = b[0] * factor - ax, dy = b[1] - ay;
    const length = Math.hypot(dx,dy) * 111195;
    if (along > maximum) break;
    if (along+length < minimum) {along += length;continue;}
    const part = length ? Math.max(0, (minimum-along)/length, Math.min(1, (maximum-along)/length,
      ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    const away = Math.hypot(x - ax - part * dx, y - ay - part * dy) * 111195;
    // Favor the earlier segment at crossings, matching the client navigator.
    if (!best || away < best.away-1) best = {away,along:along+part*length};
    along += length;
  }
  return best;
}
export function distanceFromRoute(route, point) {
  return positionOnRoute(route,point)?.away ?? Infinity;
}

// Only the Worker calls this after validating a liveFix's timestamp, precise
// coordinates and jump limit. Store numeric progress with the ephemeral fix,
// never a location history. Ending sharing already removes this entire value.
export async function routeProgressForFix(db, trip, fix, now = Date.now()) {
  if (![2,4].includes(trip.s) || !trip.sid || !within(fix.pos) || !nonnegative(fix.accuracy) ||
      !Number.isFinite(fix.time) || fix.time <= now-30000 || fix.time > now+5000) return null;
  if (fix.accuracy > 35) return trip.live?.routeProgress ? {...trip.live.routeProgress,reverse:0} : null;
  try {
    const saved = await sql(db,"SELECT data FROM routing_routes WHERE ride=? AND stage=? AND sharing=? AND expires_at>?",
      trip.id,trip.s,trip.sid,now).first();
    if (!saved) return null;
    const route = JSON.parse(saved.data), old = trip.live?.routeProgress;
    const same = old?.revision === route.revision && old.stage === trip.s && Number.isFinite(old.highWater);
    const previous = same ? old.highWater : 0;
    const movement = within(trip.live?.pos) ? Math.hypot((trip.live.pos[0]-fix.pos[0])*111195,
      (trip.live.pos[1]-fix.pos[1])*110400) : 0;
    // Existing sessions can acquire progress metadata well into a cached
    // route after an app update or reconnect. Bootstrap from the whole road;
    // only later fixes use a bounded forward window to avoid crossing jumps.
    const forward = positionOnRoute(route.route,fix.pos,same?previous+Math.max(250,movement*2+fix.accuracy*2):Infinity,
      same?Math.max(0,previous-30):0);
    const threshold = Math.max(22,fix.accuracy*1.6), onForward = forward && forward.away <= threshold;
    // A planned U-turn or return leg can occupy a road already travelled.
    // Prefer the nearby forward continuation before diagnosing backtracking.
    const matched = onForward ? forward : positionOnRoute(route.route,fix.pos,same?previous:Infinity);
    if (!matched) return null;
    const onRoad = matched.away <= threshold;
    const reverse = !onForward && onRoad && previous-matched.along > Math.max(45,fix.accuracy*2);
    const consecutive = same && old.fixTime === trip.live.time && trip.live.accuracy <= 35 &&
      old.fixTime < fix.time && fix.time-old.fixTime < 30000;
    const path=route.route.routes[0], coords=path.geometry.coordinates;
    let length=0;
    for(let i=1;i<coords.length;i++)length+=Math.hypot((coords[i][0]-coords[i-1][0])*Math.cos(fix.pos[0]*Math.PI/180),coords[i][1]-coords[i-1][1])*111195;
    const fraction=length>0?Math.max(0,1-matched.along/length):1;
    return {revision:route.revision,stage:trip.s,fixTime:fix.time,away:onForward?forward.away:distanceFromRoute(route.route,fix.pos),
      ...(onForward && matched.away<=30 && length>0 ? {meters:path.distance*fraction,seconds:path.duration*fraction,gap:matched.away}:{}),
      highWater:onForward?Math.max(previous,matched.along):previous,
      reverse:reverse?Math.min(2,(consecutive?old.reverse||0:0)+1):0};
  } catch { return null; }
}

function envelope(config, reason, retryAfterMs = REQUEST_GAP_MS) {
  return { status: config.enabled ? "waiting" : "unavailable", route: null, provider: null,
    trafficAware: false, trafficDelaySeconds: null, reason, retryAfterMs,
    primaryConfigured: config.primaryConfigured, fallbackConfigured: config.fallbackConfigured };
}
function freshen(value, now) {
  return { ...value, trafficAware: value.provider === "tomtom" && value.freshUntil > now,
    trafficStale: value.provider === "tomtom" && value.freshUntil <= now,
    retryAfterMs: Math.max(0, value.freshUntil - now) };
}

export async function routingSnapshot(db, env, trip, now = Date.now()) {
  const config = routingConfig(env);
  if (!trip || ![2, 4].includes(trip.s)) return null;
  if (!config.enabled) return envelope(config, "routing-disabled");
  if (!trip.sid) return envelope(config, "start-navigation");
  try {
    const row = await sql(db,
      "SELECT data,expires_at FROM routing_routes WHERE ride=? AND stage=? AND sharing=?",
      trip.id, trip.s, trip.sid).first();
    const job = await sql(db, "SELECT lease,reason,next_at,until_ms FROM routing_jobs WHERE ride=? AND stage=? AND sharing=?",
      trip.id, trip.s, trip.sid).first();
    if (row?.expires_at > now) {
      const value = freshen(JSON.parse(row.data), now);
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
  const target = trip.s === 2 ? trip.pin || stops[trip.a] : stops[trip.b];
  let url, method = "GET", headers = { Accept: "application/json" }, body;
  if (provider === "ors") {
    const profile = trip.v === 2 ? "cycling-regular" : "driving-car";
    url = new URL(`https://api.openrouteservice.org/v2/directions/${profile}/geojson`);
    method = "POST";
    headers["Content-Type"] = "application/json";
    headers["Authorization"] = env.ORS_API_KEY.trim();
    body = JSON.stringify({
      coordinates: [[start[1], start[0]], [target[1], target[0]]],
      instructions: !context.quote,
      units: "m",
    });
  } else if (provider === "geoapify") {
    const mode = trip.v === 2 ? "bicycle" : trip.v === 1 ? "motorcycle" : "drive";
    url = new URL("https://api.geoapify.com/v1/routing");
    url.search = new URLSearchParams({
      waypoints: `${start[0]},${start[1]}|${target[0]},${target[1]}`,
      mode,
      ...(context.quote ? {} : {details:"instruction_details",lang:"en"}),
      apiKey: env.GEOAPIFY_API_KEY.trim(),
    }).toString();
  } else if (provider === "valhalla") {
    const costing = trip.v === 2 ? "bicycle" : trip.v === 1 ? "motorcycle" : "auto";
    url = new URL(permittedValhalla(env) + "/route");
    method = "POST";
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      locations: [{ lat: start[0], lon: start[1] }, { lat: target[0], lon: target[1] }],
      costing,
      units: "kilometers",
    });
  } else if (provider === "tomtom") {
    url = new URL("https://api.tomtom.com/routing/1/calculateRoute/" + start.join(",") + ":" + target.join(",") + "/json");
    url.search = new URLSearchParams({ key: env.TOMTOM_API_KEY.trim(), traffic: "true", departAt: "now",
      computeTravelTimeFor: "all", sectionType: "traffic", routeRepresentation: "polyline", instructionsType: "text", language: "en-GB",
      routeType: "fastest", travelMode: trip.v === 1 ? "motorcycle" : "car", vehicleCommercial: "true" }).toString();
    if (compact) {
      url.searchParams.delete("computeTravelTimeFor");
      url.searchParams.delete("language");
      url.searchParams.set("instructionsType", "coded");
    }
    if (context.quote) {
      for (const name of ["instructionsType","sectionType","computeTravelTimeFor","language"]) url.searchParams.delete(name);
      url.searchParams.set("routeRepresentation","summaryOnly");
    }
    if (trip.v !== 0) url.searchParams.set("avoid", "motorways");
  } else {
    url = new URL(permittedOSRM(env) + "/route/v1/driving/" +
      [start, target].map(p => [p[1], p[0]].join(",")).join(";"));
    url.search = new URLSearchParams({ overview: "full", geometries: "geojson", steps: "true" }).toString();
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
    if (provider === "ors") {
      const s = data?.features?.[0]?.properties?.summary;
      if (!nonnegative(s?.distance) || !nonnegative(s?.duration)) throw Error("Invalid route");
      return { route: { routes: [{ distance: s.distance, duration: s.duration }] } };
    }
    if (provider === "geoapify") {
      const p = data?.features?.[0]?.properties;
      if (!nonnegative(p?.distance) || !nonnegative(p?.time)) throw Error("Invalid route");
      return { route: { routes: [{ distance: p.distance, duration: p.time }] } };
    }
    if (provider === "valhalla") {
      const s = data?.trip?.summary;
      if (!nonnegative(s?.length) || !nonnegative(s?.time)) throw Error("Invalid route");
      return { route: { routes: [{ distance: s.length * 1000, duration: s.time }] } };
    }
    if (provider === "osrm") {
      const r = data?.routes?.[0];
      if (!nonnegative(r?.distance) || !nonnegative(r?.duration)) throw Error("Invalid route");
      return { route: { routes: [{ distance: r.distance, duration: r.duration }] } };
    }
    const summary=data?.routes?.[0]?.summary;
    if (!nonnegative(summary?.lengthInMeters) || !nonnegative(summary?.travelTimeInSeconds)) throw Error("Invalid route");
    return {route:{routes:[{distance:summary.lengthInMeters,duration:summary.travelTimeInSeconds}]}};
  }
  try {
    if (provider === "ors") return normalizeORS(data);
    if (provider === "geoapify") return normalizeGeoapify(data);
    if (provider === "valhalla") return normalizeValhalla(data);
    return provider === "tomtom" ? normalizeTomTom(data, true) : normalizeOSRM(data);
  } catch (error) {
    if (provider === "tomtom" && /guidance/i.test(error.message)) {
      const source = data.routes[0];
      return normalizeTomTom({routes:[{...source,guidance:null}]},true);
    }
    throw error;
  }
}

function failureCategory(error) {
  if (error?.status === 429) return "provider-cooldown";
  if ([401,403].includes(error?.status)) return "provider-configuration-required";
  if ([400,404,422].includes(error?.status)) return "provider-request-rejected";
  if (error?.status >= 500) return "provider-unavailable";
  if (["TimeoutError","AbortError"].includes(error?.name)) return "provider-timeout";
  if (error instanceof SyntaxError || /Invalid geometry|Invalid route|Response too large|Route too large/.test(error?.message))
    return "provider-invalid-route";
  return "provider-unavailable";
}

export async function requestRoute(db, env, context, now = Date.now(), fetcher = fetch) {
  const { trip, driver, consent, reason, session } = context, config = routingConfig(env);
  check(driver?.role === "driver" && trip?.d === driver.id && [2, 4].includes(trip.s) &&
    consent === true && typeof session === "string" && typeof trip.sid === "string" &&
    ["start", "refresh", "off-route"].includes(reason), "Start navigation for the active ride.", 409);
  if (!config.enabled) return { routing: envelope(config, "routing-disabled") };
  if (!within(trip.live?.pos) || !nonnegative(trip.live.accuracy) || trip.live.accuracy > 35 ||
      !Number.isFinite(trip.live.at) || trip.live.at <= now - 30000 || trip.live.at > now + 5000 ||
      !Number.isFinite(trip.live.time) || trip.live.time <= now - 30000 || trip.live.time > now + 5000 ||
      !within(trip.s === 2 ? trip.pin || stops[trip.a] : stops[trip.b]))
    return { routing: envelope(config, "fresh-gps-required", 2000) };
  const cached = await routingSnapshot(db, env, trip, now);
  if (cached?.reason === "usage-storage-unavailable") return { routing: cached };
  // Match the shared navigator's deviation threshold. A different parallel
  // road must not leave guidance paused while a stricter server returns the
  // unchanged route. Accuracy-aware distance plus the 3s interval still bounds
  // noise; the client requires successive off-route fixes before requesting.
  const progress = trip.live.routeProgress;
  const reverse = cached?.route && progress?.revision === cached.revision && progress.stage === trip.s &&
    progress.fixTime === trip.live.time && progress.reverse >= 2 && Number.isFinite(progress.highWater) &&
    progress.highWater-(positionOnRoute(cached.route,trip.live.pos)?.along ?? Infinity) > Math.max(45,trip.live.accuracy*2);
  const offRoute = cached?.route && (reverse || distanceFromRoute(cached.route, trip.live.pos) >
    Math.max(22, trip.live.accuracy * 1.6));
  if (cached?.route && cached.freshUntil > now && !(reason === "off-route" && offRoute && now - cached.generatedAt >= DEVIATION_GAP_MS))
    return { routing: cached };
  const lease = id();
  try {
    await db.batch([
      activeGuard(db, context, now),
      // Physical deletion is opportunistic on routing activity, in addition to
      // immediate deletes on stop/logout/stage change/end. No location archive.
      sql(db, "DELETE FROM routing_routes WHERE expires_at<=?", now),
      sql(db, "DELETE FROM routing_jobs WHERE next_at<?", now - DAY),
      sql(db, `INSERT INTO routing_jobs(ride,stage,sharing,lease,until_ms,next_at,reason) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(ride) DO UPDATE SET stage=excluded.stage,sharing=excluded.sharing,lease=excluded.lease,
        until_ms=excluded.until_ms,next_at=excluded.next_at,reason=excluded.reason
        WHERE routing_jobs.until_ms<=? AND (routing_jobs.stage<>? OR routing_jobs.sharing<>? OR routing_jobs.next_at<=?)`,
      trip.id, trip.s, trip.sid, lease, now + LEASE_MS, now + REQUEST_GAP_MS, "route-pending", now, trip.s, trip.sid, now),
      guard(db, "SELECT 1 FROM routing_jobs WHERE ride=? AND lease=?", trip.id, lease),
    ]);
  } catch (error) {
    return { routing: /routing_precondition/.test(String(error?.message))
      ? cached?.route ? { ...cached, reason: "request-throttled" } : envelope(config, "route-pending", 2000)
      : { ...envelope(config, "usage-storage-unavailable"), status: "unavailable" } };
  }
  let failure = "provider-not-configured", attempted = false;
  for (const provider of providerOrder(config)) {
    const at = Math.max(now, Date.now());
    const blocked = await reserveProvider(db, provider, config, context, lease, at);
    if (blocked) {
      failure = blocked;
      if (blocked === "usage-storage-unavailable") break;
      continue;
    }
    attempted = true;
    let answered = false;
    const compact = provider === "tomtom" && ["provider-request-rejected","provider-invalid-route","provider-retry-compact"].includes(cached?.reason);
    try {
      const result = await providerRequest(provider, env, context, fetcher, compact);
      const generatedAt = Math.max(now, Date.now());
      const value = { status: "ready", ...result, provider, trafficAware: provider === "tomtom",
        tripId: trip.id, stage: trip.s,
        trafficStale: false, generatedAt, freshUntil: generatedAt + ROUTE_FRESH_MS,
        expiresAt: generatedAt + ROUTE_RETENTION_MS, revision: lease,
        reason: provider === "tomtom" ? "traffic-aware" : "fallback-no-live-traffic",
        attribution: providerAttribution(provider),
        primaryConfigured: config.primaryConfigured, fallbackConfigured: config.fallbackConfigured,
        retryAfterMs: ROUTE_FRESH_MS };
      const serialized = JSON.stringify(value);
      if (serialized.length > 600000) throw Error("Route too large");
      answered = true;
      await outcome(db, provider, true, at);
      await db.batch([
        activeGuard(db, context, generatedAt),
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
      try { await outcome(db, provider, false, at, cooldown, failure); }
      catch { failure = "usage-storage-unavailable"; break; }
    }
  }
  let retryAfterMs = !attempted && failure === "request-throttled" ? 1500 : REQUEST_GAP_MS;
  if (["provider-cooldown","provider-configuration-required"].includes(failure)) {
    const order = providerOrder(config);
    const checkProvider = order.at(-1) || "tomtom";
    const state = await sql(db, `SELECT cooldown_until FROM ${stateTable(checkProvider)} WHERE provider=?`,
      checkProvider).first().catch(()=>null);
    retryAfterMs = Math.max(retryAfterMs, (state?.cooldown_until || 0) - Date.now());
  }
  try { await sql(db, "UPDATE routing_jobs SET until_ms=0,reason=?,next_at=? WHERE ride=? AND lease=?",
    failure, Math.max(now, Date.now()) + retryAfterMs, trip.id, lease).run(); }
  catch { failure = "usage-storage-unavailable"; }
  const current = await routingSnapshot(db, env, trip, now);
  return { routing: current?.route && failure !== "ride-changed" ? { ...current, reason: failure, retryAfterMs } :
    { ...envelope(config, failure, retryAfterMs), status: failure === "route-pending" ? "waiting" : "unavailable" } };
}

async function providerUsage(db, provider, limits, now) {
  const { day, month, rollingStart } = periods(now);
  const ut = usageTable(provider), st = stateTable(provider);
  const rows = (await sql(db, `SELECT * FROM ${ut} WHERE provider=? AND (kind='day' AND period>=? OR kind='month' AND period=?)`,
    provider, rollingStart, month).all()).results;
  const today = rows.find(r => r.kind === "day" && r.period === day),
    monthly = rows.find(r => r.kind === "month" && r.period === month),
    rolling = rows.filter(r => r.kind === "day").reduce((sum, row) => sum + row.used, 0),
    state = await sql(db, `SELECT cooldown_until,reason FROM ${st} WHERE provider=?`, provider).first();
  const used = Math.max(monthly?.used || 0, rolling) + limits.externalReserve;
  return { provider, dailyLimit: limits.dailyLimit, monthlyLimit: limits.monthlyLimit,
    dailyUsed: today?.used || 0, monthlyUsed: monthly?.used || 0, rollingUsed: rolling,
    externalReserve: limits.externalReserve, dailyRemaining: Math.max(0, limits.dailyLimit - (today?.used || 0)),
    monthlyRemaining: Math.max(0, limits.monthlyLimit - used),
    success: monthly?.success || 0, failures: monthly?.failures || 0,
    percent: limits.monthlyLimit ? Math.min(100, Math.round(used / limits.monthlyLimit * 100)) : 100,
    cooldownUntil: state?.cooldown_until || 0, reason: state?.cooldown_until > now ? state.reason : "",
    daily: rows.filter(r => r.kind === "day").map(r => ({ date: r.period, used: r.used, success: r.success, failures: r.failures })) };
}

export async function routingUsage(db, env, now = Date.now()) {
  const config = routingConfig(env), { day, month } = periods(now);
  const listed = ["tomtom", "osrm"];
  if (config.orsConfigured) listed.push("ors");
  if (config.geoapifyConfigured) listed.push("geoapify");
  if (config.valhallaConfigured) listed.push("valhalla");
  try {
    const providers = await Promise.all(listed.map(provider => providerUsage(db, provider, config[provider], now)));
    const isConfigured = (p) => p === "tomtom" ? config.tomtomConfigured : p === "osrm" ? config.fallbackConfigured : config[p + "Configured"];
    return { storageReady: true, ...config, providers, generatedAt: now, day, month, timezone: "UTC",
      basis: "MatiWheels outbound request reservations; includes errors and timeouts. External keys are not measured.",
      protection: "Daily, calendar-month and rolling 31-day hard stops; reservations are atomic before provider calls.",
      accountUsageRealtime: false, paidOveragesEnabled: false,
      alerts: providers.filter(p => isConfigured(p.provider))
        .flatMap(p => [p.percent >= 90 ? { provider: p.provider, level: "critical", message: "90% of routing budget reserved" } :
          p.percent >= 75 ? { provider: p.provider, level: "warning", message: "75% of routing budget reserved" } :
          p.percent >= 50 ? { provider: p.provider, level: "notice", message: "50% of routing budget reserved" } : null,
          !p.dailyRemaining || !p.monthlyRemaining ? { provider: p.provider, level: "protected", message: "Provider calls paused at the free-plan safety limit" } : null].filter(Boolean)) };
  } catch { return { storageReady: false, ...config, providers: [], generatedAt: now, day, month,
    timezone: "UTC", paidOveragesEnabled: false, reason: "Routing is paused because usage storage is unavailable.", alerts: [] }; }
}

 // Explicit passenger fare checks share the exact same daily, monthly, rolling and
 // provider pacing budget as navigation. No road geometry or coordinates are stored.
export async function requestFareDistance(db,env,{owner,session,from,to,vehicle},now=Date.now(),fetcher=fetch) {
  const config=routingConfig(env);
  const order=providerOrder(config);
  check(config.enabled&&order.length>0&&within(from)&&within(to),"Road pricing is unavailable. Try again when routing is available.",503);
  const bucket=await sign(env.MW_PEPPER,"fare-quote:"+owner);
  const context={quote:true,owner,session,bucket,trip:{s:4,v:vehicle,live:{pos:from},b:stops.findIndex(p=>p[0]===to[0]&&p[1]===to[1])}};
  check(context.trip.b>=0,"Choose a valid destination.");
  const useCache = env.MW_ENABLE_FARE_CACHE === "true" || order.some((p) => V2_PROVIDERS.has(p));
  const cacheKey = `${from[0].toFixed(4)},${from[1].toFixed(4)}:${context.trip.b}:${vehicle}`;
  if (useCache) {
    try {
      const hit = await sql(db, "SELECT meters,minutes,expires_at FROM fare_distance_cache WHERE cache_key=? AND expires_at>?", cacheKey, now).first();
      if (hit) return { meters: hit.meters, minutes: hit.minutes };
    } catch {}
  }
  let lastBlocked = null, lastError = null;
  for (const provider of order) {
    const blocked = await reserveProvider(db, provider, config, context, null, now);
    if (blocked) {
      lastBlocked = { provider, blocked };
      if (blocked === "usage-storage-unavailable") break;
      continue;
    }
    try {
      const result = await providerRequest(provider, env, context, fetcher);
      const road = result.route.routes[0];
      if (!(road.distance > 0 && road.distance <= 200000 && road.duration >= 0 && road.duration <= 86400)) throw Error("Invalid road length");
      await outcome(db, provider, true, now);
      const out = { meters: Math.max(1, Math.round(road.distance)), minutes: Math.max(1, Math.ceil(road.duration / 60)) };
      if (useCache) {
        await db.batch([
          sql(db, "DELETE FROM fare_distance_cache WHERE expires_at<=?", now),
          sql(db, "INSERT INTO fare_distance_cache(cache_key,provider,meters,minutes,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET provider=excluded.provider,meters=excluded.meters,minutes=excluded.minutes,expires_at=excluded.expires_at",
            cacheKey, provider, out.meters, out.minutes, now + 300000),
        ]).catch(() => {});
      }
      return out;
    } catch (error) {
      lastError = error;
      const cooldown = error?.status === 429 ? now + (error.retryMs || 300000) : [401, 403].includes(error?.status) ? now + DAY : now + 30000;
      await outcome(db, provider, false, now, cooldown, failureCategory(error));
    }
  }
  if (lastError) check(false, "Could not calculate the road fare. No booking was made.", 503);
  if (lastBlocked?.blocked === "provider-cooldown") {
    const usage = await providerUsage(db, lastBlocked.provider, config[lastBlocked.provider], now);
    check(false, "Road fare paused. Try again in " + Math.max(1, Math.ceil((usage.cooldownUntil - now) / 1000)) + " seconds.", 429);
  }
  check(lastBlocked?.blocked !== "free-limit-protected", "The free routing allowance has been reached. Fares are paused.", 429);
  check(lastBlocked?.blocked !== "usage-storage-unavailable", "Cannot verify road fare usage right now. Try again later.", 503);
  check(false, "Please wait a minute before checking this fare again.", 429);
}
