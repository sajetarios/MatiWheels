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
