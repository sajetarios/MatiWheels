// Independent overlay: never changes OSM data, grants access, or removes an OSM restriction.
export const segmentKey = (wayId, a, b) =>
  `${wayId}:${Math.min(a, b)}:${Math.max(a, b)}`;
export const directedKey = (profile, wayId, from, to) =>
  `${profile}:${wayId}:${from}:${to}`;
export function edgeIndex(graphs) {
  const segments = new Map(), directed = new Map();
  for (const graph of graphs.values())
    for (const e of graph.edges) {
      const key = segmentKey(e.way, e.from, e.to);
      const s = segments.get(key) || {
        key, wayId: e.way, nodeA: Math.min(e.from, e.to), nodeB: Math.max(e.from, e.to),
        roadName: e.name || null,
        coordinates: [Math.min(e.from, e.to), Math.max(e.from, e.to)].map(id => {
          const n = graph.nodes.get(id);
          return [n.lon, n.lat];
        }),
      };
      segments.set(key, s);
      directed.set(directedKey(graph.profile, e.way, e.from, e.to), e);
    }
  return { segments, directed };
}
export function trafficIndicator(edge, observation) {
  const baseSpeed = edge.length / edge.seconds * 3.6;
  return {
    speedKph: observation.speedKph,
    baseSpeedKph: Math.round(baseSpeed * 10) / 10,
    level: observation.speedKph <= baseSpeed * 0.5 ? "heavy" :
      observation.speedKph <= baseSpeed * 0.75 ? "moderate" : "no-significant-slowdown",
    sampleCount: observation.sampleCount, observedAt: observation.observedAt,
    expiresAt: observation.expiresAt,
  };
}
export function applyOverlay(graph, closures, traffic) {
  const closed = new Set(closures.map(c => c.segmentKey));
  const fresh = new Map(traffic.map(t => [t.directedKey, t]));
  const adj = new Map(), edges = [], trafficByEdge = new Map();
  // Keep original snap candidates (including closed edges with an empty edge list).
  // A point inside a closure cannot silently snap to a nearby unrelated road.
  const segments = graph.segments.map(s => ({ ...s, edges: [] }));
  for (const original of graph.edges) {
    if (closed.has(segmentKey(original.way, original.from, original.to))) continue;
    const key = directedKey(graph.profile, original.way, original.from, original.to);
    const observation = fresh.get(key);
    let e = original;
    if (observation) {
      const baseSpeed = original.length / original.seconds * 3.6;
      const effective = Math.max(Math.min(2, baseSpeed), Math.min(baseSpeed, observation.speedKph));
      e = { ...original, seconds: original.length / (effective / 3.6) };
      trafficByEdge.set(key, trafficIndicator(original, observation));
    }
    edges.push(e);
    segments[e.segment].edges.push(e);
    const list = adj.get(e.from) || [];
    list.push(e);
    adj.set(e.from, list);
  }
  return { graph: { ...graph, edges, adj, segments }, trafficByEdge };
}
