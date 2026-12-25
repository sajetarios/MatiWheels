// A device callback is not necessarily a fresh, independent GPS observation.
// Ignore malformed, expired, future-dated or non-monotonic observations.
// A fresh approximate location is still useful as a raw marker, never guidance.
export function classifyDeviceFix(
  fix,
  previousTimestamp = null,
  now = Date.now(),
) {
  if (
    !fix ||
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lon) ||
    Math.abs(fix.lat) > 90 ||
    Math.abs(fix.lon) > 180 ||
    !Number.isFinite(fix.accuracy) ||
    fix.accuracy <= 0 ||
    !Number.isFinite(fix.timestamp) ||
    fix.timestamp < now - 20000 ||
    fix.timestamp > now + 5000 ||
    (previousTimestamp !== null && fix.timestamp <= previousTimestamp)
  )
    return "ignored";
  return fix.accuracy <= 35 ? "usable" : "weak";
}
export function isUsableDeviceFix(fix, now = Date.now()) {
  return classifyDeviceFix(fix, null, now) === "usable";
}
// Ignored callbacks must not postpone this deadline.
export function deviceFixExpired(fix, startedAt, now = Date.now()) {
  const since = fix?.timestamp ?? startedAt;
  return Number.isFinite(since) && now - since > 20000;
}

// A first callback can be coarse on devices with a cold GNSS start. Wait briefly
// for a better live fix, rather than rejecting it immediately or inventing one.
// Only a fresh, actual device observation can become the route origin.
export function acquireOriginFix(geolocation, {
  onSuccess, onError, onProgress = () => {},
  now = Date.now, schedule = setTimeout, unschedule = clearTimeout,
  maxWaitMs = 30000, refineMs = 4000
} = {}) {
  let watch = null, deadline = null, settleTimer = null, active = true;
  let previousTimestamp = null, latest = null, refineStarted = false;
  const stop = () => {
    if (!active) return;
    active = false;
    if (watch !== null) geolocation.clearWatch(watch);
    if (deadline !== null) unschedule(deadline);
    if (settleTimer !== null) unschedule(settleTimer);
  };
  const complete = (fix, reason) => {
    if (!active) return;
    stop();
    if (fix) onSuccess(fix);
    else onError(reason);
  };
  const fallback = () => {
    // Do not use a good older sample if the phone subsequently returned only
    // weak fixes or if the user might have moved since that earlier sample.
    if (latest && now() - latest.timestamp <= 5000 &&
        classifyDeviceFix(latest, null, now()) === "usable")
      complete(latest);
    else complete(null, "no-usable-fix");
  };
  deadline = schedule(fallback, maxWaitMs);
  try {
    const id = geolocation.watchPosition(position => {
      if (!active) return;
      const c = position.coords;
      const fix = {
        lat: c.latitude, lon: c.longitude, accuracy: c.accuracy,
        speed: c.speed, heading: c.heading, timestamp: position.timestamp
      };
      const quality = classifyDeviceFix(fix, previousTimestamp, now());
      if (quality === "ignored") return;
      previousTimestamp = fix.timestamp;
      latest = fix;
      if (quality === "usable" && fix.accuracy <= 15 && now() - fix.timestamp <= 5000) {
        complete(fix);
        return;
      }
      onProgress(fix);
      if (quality === "usable" && !refineStarted) {
        refineStarted = true;
        settleTimer = schedule(() => {
          settleTimer = null;
          if (latest && now() - latest.timestamp <= 5000 &&
              classifyDeviceFix(latest, null, now()) === "usable") complete(latest);
          else refineStarted = false; // Continue acquisition until its bounded deadline.
        }, refineMs);
      }
    }, error => {
      if (!active) return;
      if (error?.code === 1) complete(null, "permission-denied");
      // Timeouts and temporary device errors are recoverable until the deadline.
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs });
    if (active) watch = id;
    else geolocation.clearWatch(id);
  } catch {
    complete(null, "unavailable");
  }
  return stop;
}
