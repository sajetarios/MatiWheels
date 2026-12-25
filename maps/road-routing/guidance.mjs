// Device-local turn guidance. Input is a route from the independent router and
// caller-supplied GNSS fixes. No network, persistence or speech engine.
import { meters, bearing, angle, project } from "./router.mjs";
const asPoint = (coordinate) => ({ lon: coordinate[0], lat: coordinate[1] });
const finite = Number.isFinite;
export function startGuidance() {
  return {
    progressMeters: 0,
    fixAt: null,
    badFixes: 0,
    status: "waiting-for-gps",
  };
}
export function advanceGuidance(
  route,
  fix,
  previous = startGuidance(),
  now = Date.now(),
) {
  if (
    route?.status !== "ready" ||
    !Array.isArray(route.geometry?.coordinates) ||
    !Array.isArray(route.segments) ||
    !Array.isArray(route.steps) ||
    (route.geometry.coordinates.length !== route.segments.length + 1 &&
      route.segments.length !== 0)
  )
    throw Error("A valid local route is required");
  const old = previous || startGuidance(),
    progress = finite(old.progressMeters) ? Math.max(0, old.progressMeters) : 0;
  const unavailable = (reason) => ({
    ...old,
    progressMeters: progress,
    status: "gps-unavailable",
    reason,
    badFixes: 0,
    arrivalCandidate: null,
    next: null,
    distanceToTurnMeters: null,
    remainingMeters: null,
    remainingSeconds: null,
    matchedLocation: null,
    rerouteRequired: false,
  });
  if (
    !fix ||
    !finite(fix.lat) ||
    !finite(fix.lon) ||
    Math.abs(fix.lat) > 90 ||
    Math.abs(fix.lon) > 180 ||
    !finite(fix.accuracy) ||
    fix.accuracy <= 0 ||
    fix.accuracy > 35 ||
    !finite(fix.timestamp) ||
    fix.timestamp > now + 5000 ||
    fix.timestamp < now - 20000 ||
    (old.fixAt !== null && fix.timestamp <= old.fixAt)
  )
    return unavailable("weak-stale-or-duplicate-fix");
  const speed =
    finite(fix.speed) && fix.speed >= 0 && fix.speed <= 65 ? fix.speed : null;
  const heading =
    speed !== null &&
    speed >= 2 &&
    finite(fix.heading) &&
    fix.heading >= 0 &&
    fix.heading < 360
      ? fix.heading
      : null;
  const elapsed =
    old.fixAt === null ? 0 : Math.max(0, (fix.timestamp - old.fixAt) / 1000);
  const lower = Math.max(0, progress - 20),
    upper = Math.min(
      route.distanceMeters + 2,
      progress +
        (old.fixAt === null
          ? 150
          : Math.min(
              650,
              Math.max(
                100,
                Math.max(
                  speed ?? 0,
                  finite(old.motionSpeed) ? old.motionSpeed : 0,
                  4,
                ) *
                  elapsed *
                  2 +
                  60,
              ),
            )),
    );
  let best = null,
    offset = 0,
    remainingDuration = 0;
  const coords = route.geometry.coordinates;
  for (let i = 0; i < route.segments.length; i++) {
    const segment = route.segments[i],
      a = asPoint(coords[i]),
      b = asPoint(coords[i + 1]);
    if (
      !finite(segment.meters) ||
      segment.meters <= 0 ||
      !finite(segment.seconds) ||
      segment.seconds < 0
    )
      throw Error("Invalid route segment");
    if (offset + segment.meters >= lower && offset <= upper) {
      const q = project(fix, a, b),
        position = offset + q.t * segment.meters;
      if (position >= lower && position <= upper) {
        const direction = bearing(a, b),
          headingDelta =
            heading === null ? 0 : Math.abs(angle(heading, direction));
        const score =
          q.distance +
          (heading === null ? 0 : headingDelta * 0.28) +
          Math.abs(position - progress) * 0.025;
        if (!best || score < best.score)
          best = { q, position, score, headingDelta, index: i };
      }
    }
    offset += segment.meters;
  }
  const end = route.snap?.destination?.location;
  if (route.segments.length === 0) {
    if (end && meters(fix, end) <= 12 && fix.accuracy <= 15)
      return {
        progressMeters: 0,
        fixAt: fix.timestamp,
        badFixes: 0,
        status: "arrived",
        reason: null,
        next: null,
        remainingMeters: 0,
        remainingSeconds: 0,
        rerouteRequired: false,
      };
    return { ...unavailable("no-route-distance"), fixAt: fix.timestamp };
  }
  const threshold = Math.max(25, Math.min(65, fix.accuracy * 2));
  if (
    !best ||
    best.q.distance > threshold ||
    (heading !== null && best.headingDelta > 110)
  ) {
    const badFixes = Math.min(3, (old.badFixes || 0) + 1);
    return {
      progressMeters: progress,
      fixAt: fix.timestamp,
      badFixes,
      status: badFixes >= 2 ? "off-route" : "checking-position",
      reason: "position-not-on-expected-road",
      next: null,
      distanceToTurnMeters: null,
      rerouteRequired: badFixes >= 2,
    };
  }
  const progressed = Math.min(offset, Math.max(progress, best.position)),
    remaining = Math.max(0, offset - progressed);
  const nearEnd =
    end &&
    remaining <= 15 &&
    meters(fix, end) <= 12 &&
    fix.accuracy <= 15;
  // Mobile browsers can return null for speed, especially when stationary.
  // Require a consistent, independent near-end observation rather than treating
  // unknown speed as zero or declaring arrival on a single GPS sample.
  let arrivalCandidate = null;
  let stoppedNearEnd =
    nearEnd &&
    ((speed !== null && speed <= 2) ||
      (fix.speed == null && old.status === "arrived"));
  if (nearEnd && fix.speed == null && !stoppedNearEnd) {
    const candidate = old.arrivalCandidate;
    const elapsed = candidate ? (fix.timestamp - candidate.timestamp) / 1000 : 0;
    const movement = candidate ? meters(fix, candidate) : Infinity;
    if (
      candidate &&
      elapsed > 0 &&
      elapsed <= 20 &&
      movement <= 8 &&
      movement <= Math.max(2, 2 * elapsed)
    ) {
      arrivalCandidate = candidate;
      stoppedNearEnd = elapsed >= 2 && movement / elapsed <= 2;
    } else {
      arrivalCandidate = { lat: fix.lat, lon: fix.lon, timestamp: fix.timestamp };
    }
  }
  if (stoppedNearEnd)
    return {
      progressMeters: progressed,
      fixAt: fix.timestamp,
      badFixes: 0,
      status: "arrived",
      next: null,
      remainingMeters: 0,
      remainingSeconds: 0,
      rerouteRequired: false,
    };
  let cursor = 0;
  for (const segment of route.segments) {
    const consumed = Math.max(0, Math.min(segment.meters, progressed - cursor));
    remainingDuration += segment.seconds * (1 - consumed / segment.meters);
    cursor += segment.meters;
  }
  const next =
    route.steps.find(
      (step) => step.type !== "depart" && step.offsetMeters > progressed + 3,
    ) ||
    route.steps.at(-1) ||
    null;
  return {
    progressMeters: progressed,
    fixAt: fix.timestamp,
    badFixes: 0,
    arrivalCandidate,
    status: "guiding",
    motionSpeed: speed,
    reason: null,
    next,
    distanceToTurnMeters: next
      ? Math.max(0, Math.round(next.offsetMeters - progressed))
      : null,
    remainingMeters: Math.round(remaining),
    remainingSeconds: Math.ceil(remainingDuration),
    matchedLocation: best.q.location,
    rerouteRequired: false,
  };
}
