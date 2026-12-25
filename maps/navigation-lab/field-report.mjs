// Opt-in, ephemeral and aggregate-only GPS test report; no raw coordinates or timestamps.
export const fieldChecks = Object.freeze([
  "gps-permission",
  "position-on-road",
  "zoom-anchor",
  "turn-instruction",
  "off-route-warning",
  "manual-reroute",
  "arrival",
  "gps-stopped",
]);
const statuses = new Set([
  "guiding",
  "checking-position",
  "off-route",
  "gps-unavailable",
  "arrived",
  "waiting-for-gps",
]);
const devices = new Set(["android-chrome", "iphone-safari", "other"]);
const scenarios = new Set([
  "baywalk-campus",
  "market",
  "dahican-approach",
  "dahican-amihan-turnoff",
  "custom",
]);
export function startFieldReport(device, scenario, profile) {
  if (
    !devices.has(device) ||
    !scenarios.has(scenario) ||
    !["car", "motorcycle"].includes(profile)
  )
    throw Error("Select a test device and journey");
  return {
    schema: 2,
    type: "mati-navigation-lab-field-report",
    evidence:
      "self-reported browser test; physical device not independently verified",
    snapshot: "2026-12-23T00:24:18Z",
    device,
    scenario,
    profile,
    fixes: 0,
    usableFixes: 0,
    weakFixes: 0,
    ignoredFixes: 0,
    minAccuracyMeters: null,
    maxAccuracyMeters: null,
    guidanceCounts: {},
    permissionErrors: 0,
    checks: Object.fromEntries(fieldChecks.map((key) => [key, "not-tested"])),
  };
}
export function observeFieldFix(report, accuracy, usable, status) {
  if (!report) return;
  report.fixes++;
  if (usable) report.usableFixes++;
  else report.weakFixes++;
  if (Number.isFinite(accuracy) && accuracy >= 0) {
    const rounded = Math.min(100000, Math.round(accuracy));
    report.minAccuracyMeters =
      report.minAccuracyMeters === null
        ? rounded
        : Math.min(report.minAccuracyMeters, rounded);
    report.maxAccuracyMeters =
      report.maxAccuracyMeters === null
        ? rounded
        : Math.max(report.maxAccuracyMeters, rounded);
  }
  if (statuses.has(status))
    report.guidanceCounts[status] = (report.guidanceCounts[status] || 0) + 1;
}
// Ignored callbacks have no independent accuracy or guidance observation.
export function observeIgnoredFieldFix(report) {
  if (!report) return;
  report.fixes++;
  report.ignoredFixes++;
}
export function setFieldCheck(report, key, value) {
  if (
    !report ||
    !fieldChecks.includes(key) ||
    !["pass", "fail", "not-tested"].includes(value)
  )
    return;
  report.checks[key] = value;
}
