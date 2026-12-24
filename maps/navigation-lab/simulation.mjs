// Deterministic synthetic GNSS. Never accesses device GPS or transmits data.
import { bearing } from "../road-routing/router.mjs";
const point = ([lon, lat]) => ({ lat, lon });
export function makeSimulation(route, time = Date.now()) {
  if (route?.status !== "ready") throw Error("A calculated route is required");
  const offsets = [0];
  for (const seg of route.segments) offsets.push(offsets.at(-1) + seg.meters);
  return { route, offsets, distance: 0, time, speed: 10, done: false };
}
export function simulatedFix(sim, seconds = 1, advance = true) {
  const total = sim.offsets.at(-1);
  const coords = sim.route.geometry.coordinates;
  sim.time += Math.max(1, seconds * 1000);
  if (advance)
    sim.distance = Math.min(total, sim.distance + sim.speed * seconds);
  const i = Math.min(
    coords.length - 2,
    Math.max(0, sim.offsets.findIndex((v) => v > sim.distance) - 1),
  );
  let p,
    heading = null,
    speed = 0;
  if (sim.distance >= total) {
    p = point(coords.at(-1));
    sim.done = true;
  } else {
    const a = point(coords[i]),
      b = point(coords[i + 1]),
      t =
        (sim.distance - sim.offsets[i]) / (sim.offsets[i + 1] - sim.offsets[i]);
    p = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    heading = bearing(a, b);
    speed = sim.speed;
  }
  return { ...p, accuracy: 5, speed, heading, timestamp: sim.time };
}
export function syntheticFault(fix, kind) {
  if (kind === "weak") return { ...fix, accuracy: 120 };
  if (kind === "off-route")
    return {
      ...fix,
      lat: fix.lat + 0.0025,
      lon: fix.lon + 0.0025,
      accuracy: 5,
      heading: null,
      speed: 0,
    };
  throw Error("Unknown test fault");
}
