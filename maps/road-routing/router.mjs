// Independent, conservative OSM routing prototype. No network, backend, or GPS persistence.
const radians = Math.PI / 180;
const R = 6371008.8;
const roadSpeeds = Object.freeze({
  motorway: 70,
  motorway_link: 35,
  trunk: 50,
  trunk_link: 30,
  primary: 45,
  primary_link: 28,
  secondary: 40,
  secondary_link: 25,
  tertiary: 35,
  tertiary_link: 22,
  unclassified: 25,
  residential: 22,
  living_street: 12,
  service: 15,
  track: 12,
  road: 15,
});
export const profiles = Object.freeze(["car", "motorcycle"]);
const permitted = new Set(["yes", "permissive", "designated"]);
const tagsOf = (x) =>
  x && typeof x === "object" && !Array.isArray(x) ? x : {};
const validPoint = (p) =>
  p &&
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lon) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lon) <= 180;
const point = (lat, lon) => ({ lat, lon });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function meters(a, b) {
  const d = (b.lat - a.lat) * radians,
    l = (b.lon - a.lon) * radians;
  const h =
    Math.sin(d / 2) ** 2 +
    Math.cos(a.lat * radians) *
      Math.cos(b.lat * radians) *
      Math.sin(l / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(clamp(h, 0, 1)));
}
export function bearing(a, b) {
  const l = (b.lon - a.lon) * radians,
    p = a.lat * radians,
    q = b.lat * radians;
  return (
    (Math.atan2(
      Math.sin(l) * Math.cos(q),
      Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(l),
    ) /
      radians +
      360) %
    360
  );
}
export function angle(a, b) {
  return ((b - a + 540) % 360) - 180;
}
export function project(p, a, b) {
  const sx = R * radians * Math.cos(p.lat * radians),
    sy = R * radians;
  const ax = (a.lon - p.lon) * sx,
    ay = (a.lat - p.lat) * sy,
    bx = (b.lon - p.lon) * sx,
    by = (b.lat - p.lat) * sy,
    dx = bx - ax,
    dy = by - ay;
  const t = clamp(-(ax * dx + ay * dy) / (dx * dx + dy * dy || 1), 0, 1);
  const loc = point(a.lat + t * (b.lat - a.lat), a.lon + t * (b.lon - a.lon));
  return { t, location: loc, distance: meters(p, loc) };
}
const accessKeys = (profile) => [
  profile === "car" ? "motorcar" : "motorcycle",
  "motor_vehicle",
  "vehicle",
  "access",
];
function access(tags, profile) {
  for (const k of accessKeys(profile)) {
    if (tags[k] !== undefined)
      return permitted.has(String(tags[k]).toLowerCase()) ? true : false;
  }
  return null;
}
function conditional(tags, profile, keys) {
  return Object.keys(tags).some(
    (k) =>
      k.includes(":conditional") &&
      keys.some((x) => k === x + ":conditional" || k.startsWith(x + ":")),
  );
}
function directions(tags, profile) {
  const exact = profile === "car" ? "motorcar" : "motorcycle";
  if (
    conditional(tags, profile, [
      "oneway",
      "access",
      "vehicle",
      "motor_vehicle",
      exact,
    ])
  )
    return [];
  const dir =
    tags["oneway:" + exact] ??
    tags["oneway:motor_vehicle"] ??
    tags["oneway:vehicle"] ??
    tags.oneway ??
    (tags.junction === "roundabout" || tags.highway === "motorway"
      ? "yes"
      : "no");
  if (["yes", "1", "true"].includes(dir)) return [1];
  if (dir === "-1") return [-1];
  if (["no", "0", "false"].includes(dir)) return [1, -1];
  return [];
}
function speedValue(v) {
  if (
    typeof v !== "string" ||
    !/^\d+(?:\.\d+)?(?:\s*(?:km\/h|kph|mph))?$/i.test(v.trim())
  )
    return null;
  const n = parseFloat(v) * (v.toLowerCase().includes("mph") ? 1.609344 : 1);
  return n > 0 ? n : null;
}
function waySpeed(tags, profile, direction) {
  if (
    !Object.hasOwn(roadSpeeds, tags.highway) ||
    tags.area === "yes" ||
    tags.route === "ferry" ||
    (tags.ford && tags.ford !== "no") ||
    tags.construction ||
    tags.proposed ||
    tags.toll === "yes"
  )
    return null;
  const permittedAccess = access(tags, profile);
  if (permittedAccess === false) return null;
  if (["track", "road"].includes(tags.highway) && permittedAccess !== true)
    return null;
  if (
    ["driveway", "parking_aisle", "drive-through", "emergency_access"].includes(
      tags.service,
    ) &&
    permittedAccess !== true
  )
    return null;
  if (
    ["impassable", "very_horrible", "horrible", "very_bad"].includes(
      tags.smoothness,
    )
  )
    return null;
  const exact = profile === "car" ? "motorcar" : "motorcycle",
    orientation = direction === 1 ? "forward" : "backward";
  if (
    conditional(tags, profile, [
      "maxspeed",
      "access",
      "vehicle",
      "motor_vehicle",
      exact,
    ])
  )
    return null;
  for (const key of accessKeys(profile)) {
    const v = tags[key + ":" + orientation];
    if (v !== undefined && !permitted.has(v)) return null;
  }
  let speed = roadSpeeds[tags.highway];
  if (
    [
      "unpaved",
      "gravel",
      "dirt",
      "ground",
      "earth",
      "sand",
      "mud",
      "cobblestone",
    ].includes(tags.surface)
  )
    speed = Math.min(speed, 12);
  if (tags.surface === "sand" || tags.surface === "mud") return null;
  if (["bad", "intermediate"].includes(tags.smoothness))
    speed = Math.min(speed, 15);
  const limit =
    speedValue(tags["maxspeed:" + orientation]) ?? speedValue(tags.maxspeed);
  if (limit !== null) speed = Math.min(speed, limit);
  return Math.max(2, Math.min(speed, profile === "motorcycle" ? 60 : 65));
}
function blockedNode(node, profile) {
  const tags = node.tags;
  if (
    (tags.ford && tags.ford !== "no") ||
    conditional(tags, profile, accessKeys(profile))
  )
    return true;
  const a = access(tags, profile);
  if (a === false) return true;
  if (
    tags.barrier &&
    !["no", "entrance", "cattle_grid"].includes(tags.barrier) &&
    a !== true
  )
    return true;
  return false;
}
function relationValue(tags, profile) {
  const exact = profile === "car" ? "motorcar" : "motorcycle";
  const type = tags.type || "restriction";
  if (
    type.startsWith("restriction:") &&
    ![
      "restriction:" + exact,
      "restriction:motor_vehicle",
      "restriction:vehicle",
      "restriction:conditional",
    ].includes(type)
  )
    return null;
  const except = String(tags.except || "").split(/[; ,]+/);
  if (except.some((x) => [exact, "motor_vehicle", "vehicle"].includes(x)))
    return null;
  const conditionalKey = Object.keys(tags).some(
    (k) => k.startsWith("restriction") && k.includes("conditional"),
  );
  const value =
    tags["restriction:" + exact] ??
    tags["restriction:motor_vehicle"] ??
    tags["restriction:vehicle"] ??
    tags.restriction;
  return conditionalKey
    ? { unsupported: true }
    : value
      ? { value: String(value) }
      : { unsupported: true };
}
const ruleKey = (node, way) => `${node}:${way}`;
export function buildGraph(dataset, profile = "car") {
  if (!profiles.includes(profile)) throw Error("Unsupported vehicle profile");
  if (
    dataset?.schema !== 1 ||
    !Array.isArray(dataset.nodes) ||
    !Array.isArray(dataset.ways) ||
    !Array.isArray(dataset.restrictions) ||
    !dataset.source?.snapshot ||
    !Array.isArray(dataset.source.bounds) ||
    dataset.source.bounds.length !== 4 ||
    !dataset.source.bounds.every(Number.isFinite) ||
    dataset.nodes.length > 200000 ||
    dataset.ways.length > 100000 ||
    dataset.restrictions.length > 30000
  )
    throw Error("Invalid OSM dataset");
  const nodes = new Map();
  for (const row of dataset.nodes) {
    const [id, lat, lon, tags] = row;
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !validPoint({ lat, lon }) ||
      nodes.has(id)
    )
      throw Error("Invalid or duplicate OSM node");
    nodes.set(id, { id, lat, lon, tags: tagsOf(tags) });
  }
  const blockedWays = new Set(),
    rules = new Map();
  let unsupportedRestrictions = 0,
    appliedRestrictions = 0;
  for (const [, members, raw] of dataset.restrictions) {
    const tags = tagsOf(raw),
      r = relationValue(tags, profile);
    if (!r) continue;
    const from = members.filter((x) => x[0] === "w" && x[2] === "from"),
      to = members.filter((x) => x[0] === "w" && x[2] === "to"),
      via = members.filter((x) => x[2] === "via");
    const valid =
      r.value &&
      /^(no|only)_(left_turn|right_turn|straight_on|u_turn|entry|exit)$/.test(
        r.value,
      ) &&
      from.length === 1 &&
      to.length === 1 &&
      via.length === 1 &&
      via[0][0] === "n";
    if (!valid) {
      unsupportedRestrictions++;
      for (const m of members) if (m[0] === "w") blockedWays.add(m[1]);
      continue;
    }
    const key = ruleKey(via[0][1], from[0][1]);
    const list = rules.get(key) || [];
    list.push({ kind: r.value, from: from[0][1], to: to[0][1] });
    rules.set(key, list);
    appliedRestrictions++;
  }
  const adj = new Map(),
    edges = [],
    segments = [];
  let rejectedWays = 0;
  const add = (e) => {
    edges.push(e);
    const list = adj.get(e.from) || [];
    list.push(e);
    adj.set(e.from, list);
    return e;
  };
  for (const [way, refs, raw] of dataset.ways) {
    if (
      !Number.isSafeInteger(way) ||
      way <= 0 ||
      !Array.isArray(refs) ||
      refs.length < 2
    )
      throw Error("Invalid OSM way");
    const tags = tagsOf(raw);
    if (blockedWays.has(way)) {
      rejectedWays++;
      continue;
    }
    const dirs = directions(tags, profile)
      .map((d) => [d, waySpeed(tags, profile, d)])
      .filter(([, s]) => s !== null);
    if (!dirs.length) {
      rejectedWays++;
      continue;
    }
    for (let i = 1; i < refs.length; i++) {
      const a = nodes.get(refs[i - 1]),
        b = nodes.get(refs[i]);
      if (!a || !b) throw Error("OSM way has a missing node");
      if (a.id === b.id || blockedNode(a, profile) || blockedNode(b, profile))
        continue;
      const length = meters(a, b);
      if (length < 0.05) continue;
      const segment = { id: segments.length, a, b, length, edges: [] };
      for (const [d, s] of dirs) {
        const e = add({
          id: edges.length,
          segment: segment.id,
          way,
          from: d === 1 ? a.id : b.id,
          to: d === 1 ? b.id : a.id,
          forward: d === 1,
          length,
          seconds: length / (s / 3.6),
          name:
            typeof tags.name === "string"
              ? tags.name
              : typeof tags.ref === "string"
                ? tags.ref
                : "",
          roundabout:
            tags.junction === "roundabout" ||
            (tags.junction === "circular" && dirs.length === 1),
          roadType: tags.highway,
        });
        segment.edges.push(e);
      }
      segments.push(segment);
    }
  }
  if (!segments.length)
    throw Error("Dataset has no permitted roads for profile");
  if (edges.length > 600000)
    throw Error("Road graph exceeds development limit");
  return {
    profile,
    source: dataset.source,
    nodes,
    adj,
    edges,
    segments,
    rules,
    stats: {
      nodes: nodes.size,
      segments: segments.length,
      directedEdges: edges.length,
      appliedRestrictions,
      unsupportedRestrictions,
      excludedWays: rejectedWays,
    },
  };
}
function matchesRule(rule, incoming, out) {
  if (out.way !== rule.to) return false;
  if (rule.from !== rule.to) return true;
  if (rule.kind.endsWith("_u_turn")) return out.to === incoming.from;
  if (rule.kind.endsWith("_straight_on")) return out.to !== incoming.from;
  return true;
}
function turnAllowed(graph, incoming, out) {
  if (!incoming) return true;
  const rules = graph.rules.get(ruleKey(incoming.to, incoming.way)) || [];
  const only = rules.filter((r) => r.kind.startsWith("only_"));
  if (only.length && !only.every((r) => matchesRule(r, incoming, out)))
    return false;
  return !rules.some(
    (r) => r.kind.startsWith("no_") && matchesRule(r, incoming, out),
  );
}
function turnPenalty(incoming, out) {
  return incoming && incoming.from === out.to ? 20 : 0;
}
function snap(graph, p) {
  let best = null;
  for (const segment of (graph.snapCandidates ? graph.snapCandidates(p) : graph.segments)) {
    const f = project(p, segment.a, segment.b);
    if (!best || f.distance < best.distance - 1e-5) {
      best = { ...f, segment };
    }
  }
  if (!best || best.distance > 60) return null;
  const { segment } = best;
  if (best.t * segment.length < 0.5)
    return {
      ...best,
      t: 0,
      location: point(segment.a.lat, segment.a.lon),
      node: segment.a.id,
      distance: meters(p, segment.a),
    };
  if ((1 - best.t) * segment.length < 0.5)
    return {
      ...best,
      t: 1,
      location: point(segment.b.lat, segment.b.lon),
      node: segment.b.id,
      distance: meters(p, segment.b),
    };
  return best;
}
class MinHeap {
  constructor() {
    this.items = [];
  }
  push(x) {
    const a = this.items;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      let p = (i - 1) >> 1;
      if ((a[p].rank ?? a[p].cost) <= (x.rank ?? x.cost)) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = x;
  }
  pop() {
    const a = this.items;
    if (!a.length) return null;
    const root = a[0],
      end = a.pop();
    if (a.length) {
      let i = 0;
      while (i * 2 + 1 < a.length) {
        let child = i * 2 + 1;
        if (child + 1 < a.length && (a[child + 1].rank ?? a[child + 1].cost) < (a[child].rank ?? a[child].cost)) child++;
        if ((a[child].rank ?? a[child].cost) >= (end.rank ?? end.cost)) break;
        a[i] = a[child];
        i = child;
      }
      a[i] = end;
    }
    return root;
  }
}
const getPoint = (g, id) => {
  const n = g.nodes.get(id);
  return point(n.lat, n.lon);
};
const part = (edge, a, b, fraction) => ({
  edge,
  a,
  b,
  meters: edge.length * fraction,
  seconds: edge.seconds * fraction,
});
function noRoute(reason) {
  return { status: "unavailable", reason, roadDistance: false, route: null };
}
function boundsContain(bounds, p) {
  return (
    p.lat >= bounds[0] &&
    p.lon >= bounds[1] &&
    p.lat <= bounds[2] &&
    p.lon <= bounds[3]
  );
}
export function calculateRoute(graph, from, to, {heuristic = false} = {}) {
  if (!validPoint(from) || !validPoint(to))
    return noRoute("invalid-coordinate");
  if (
    !boundsContain(graph.source.bounds, from) ||
    !boundsContain(graph.source.bounds, to)
  )
    return noRoute("outside-road-extract");
  const start = snap(graph, from),
    end = snap(graph, to);
  if (!start || !end) return noRoute("no-nearby-permitted-road");
  if (start.distance > 60 || end.distance > 60)
    return noRoute("no-nearby-permitted-road");
  const rank = (node, cost) => cost + (heuristic ? meters(getPoint(graph,node),end.location)/(65/3.6) : 0);
  let best = Infinity,
    final = null;
  const heap = new MinHeap(),
    states = new Map();
  const seed = (node, incoming, p, cost) => {
    const key = incoming?.id ?? -1,
      old = states.get(key);
    if (old && old.cost <= cost) return;
    const state = { node, incoming, cost, prev: null, p };
    states.set(key, state);
    heap.push({ key, cost, rank: rank(node,cost) });
  };
  if (start.node !== undefined) seed(start.node, null, null, 0);
  else
    for (const e of start.segment.edges) {
      const f = e.forward ? 1 - start.t : start.t;
      seed(
        e.to,
        e,
        part(e, start.location, getPoint(graph, e.to), f),
        e.seconds * f,
      );
    }
  if (start.segment.id === end.segment.id) {
    for (const e of start.segment.edges) {
      const f = e.forward ? end.t - start.t : start.t - end.t;
      if (f >= 0 && e.seconds * f < best) {
        best = e.seconds * f;
        final = { state: null, p: part(e, start.location, end.location, f) };
      }
    }
  }
  let visited = 0;
  for (let next; (next = heap.pop()) !== null; ) {
    const cur = states.get(next.key);
    if (!cur || cur.cost !== next.cost) continue;
    if ((next.rank ?? cur.cost) >= best) break;
    if (++visited > 250000) return noRoute("search-budget-exceeded");
    if (end.node !== undefined) {
      if (cur.node === end.node) {
        best = cur.cost;
        final = { state: cur, p: null };
        continue;
      }
    } else {
      for (const e of end.segment.edges) {
        if (e.from !== cur.node || !turnAllowed(graph, cur.incoming, e))
          continue;
        const f = e.forward ? end.t : 1 - end.t;
        const cost = cur.cost + turnPenalty(cur.incoming, e) + e.seconds * f;
        if (cost < best) {
          best = cost;
          final = {
            state: cur,
            p: part(e, getPoint(graph, e.from), end.location, f),
          };
        }
      }
    }
    for (const e of graph.adj.get(cur.node) || []) {
      if (!turnAllowed(graph, cur.incoming, e)) continue;
      const cost = cur.cost + turnPenalty(cur.incoming, e) + e.seconds;
      if (cost >= best || states.get(e.id)?.cost <= cost) continue;
      const state = {
        node: e.to,
        incoming: e,
        cost,
        prev: cur,
        p: part(e, getPoint(graph, e.from), getPoint(graph, e.to), 1),
      };
      states.set(e.id, state);
      heap.push({ key: e.id, cost, rank: rank(e.to,cost) });
    }
  }
  if (!final) return noRoute("no-permitted-connected-road");
  const pieces = [];
  if (final.p && final.p.meters > 0.01) pieces.push(final.p);
  for (let s = final.state; s; s = s.prev)
    if (s.p && s.p.meters > 0.01) pieces.push(s.p);
  pieces.reverse();
  return assemble(graph, pieces, start, end, best, visited);
}
function instruction(type, name) {
  const tail = name ? " onto " + name : "";
  switch (type) {
    case "depart":
      return "Start on " + (name || "the mapped road");
    case "arrive":
      return "Reach the snapped destination";
    case "roundabout-enter":
      return "Enter the traffic circle";
    case "roundabout-exit":
      return "Exit the traffic circle" + tail;
    case "uturn":
      return "Make a U-turn only where permitted" + tail;
    case "continue":
      return "Continue" + tail;
    default:
      return "Turn " + type.replaceAll("-", " ") + tail;
  }
}
function assemble(graph, pieces, start, end, best, visited) {
  let distance = 0;
  const geometry = [[start.location.lon, start.location.lat]],
    steps = [],
    segments = [];
  const add = (type, name, p) =>
    steps.push({
      type,
      roadName: name || null,
      location: p,
      offsetMeters: Math.round(distance),
      instruction: instruction(type, name),
    });
  let prev = null;
  add("depart", pieces[0]?.edge.name, start.location);
  for (const p of pieces) {
    const e = p.edge;
    if (prev) {
      const diff = angle(bearing(prev.a, prev.b), bearing(p.a, p.b)),
        abs = Math.abs(diff);
      let type = null;
      if (!prev.edge.roundabout && e.roundabout) type = "roundabout-enter";
      else if (prev.edge.roundabout && !e.roundabout) type = "roundabout-exit";
      else if (prev.edge.from === e.to && prev.edge.to === e.from)
        type = "uturn";
      else if (prev.edge.way !== e.way && !e.roundabout) {
        if (abs >= 150) type = "uturn";
        else if (abs >= 100) type = "sharp-" + (diff < 0 ? "left" : "right");
        else if (abs >= 35) type = diff < 0 ? "left" : "right";
        else if (abs >= 16 && prev.edge.name !== e.name)
          type = "slight-" + (diff < 0 ? "left" : "right");
        else if (e.name && prev.edge.name !== e.name) type = "continue";
      }
      if (type) add(type, e.name, p.a);
    }
    distance += p.meters;
    geometry.push([p.b.lon, p.b.lat]);
    segments.push({
      wayId: e.way,
      fromNodeId: e.from,
      toNodeId: e.to,
      roadName: e.name || null,
      roadType: e.roadType,
      meters: p.meters,
      seconds: p.seconds + (prev ? turnPenalty(prev.edge, e) : 0),
    });
    prev = p;
  }
  add("arrive", null, end.location);
  return {
    status: "ready",
    roadDistance: true,
    profile: graph.profile,
    source: {
      snapshot: graph.source.snapshot,
      attribution: graph.source.attribution,
      license: graph.source.license,
      url: graph.source.url,
    },
    traffic: "unavailable",
    etaKind: "static-estimate",
    verifiedForProduction: false,
    distanceMeters: Math.round(distance),
    durationSeconds: Math.ceil(best),
    geometry: {
      type: "LineString",
      coordinates:
        geometry.length === 1 ? [geometry[0], geometry[0]] : geometry,
    },
    steps,
    segments,
    snap: {
      origin: {
        location: start.location,
        offsetMeters: Math.round(start.distance),
      },
      destination: {
        location: end.location,
        offsetMeters: Math.round(end.distance),
      },
    },
    visitedStates: visited,
  };
}
