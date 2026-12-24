// Explicit alternatives, never automatic substitutions for existing catalog pins.
// All coordinates are exact nodes in the pinned, licensed OSM road dataset.
export const ACCESS_WAYPOINTS = Object.freeze({
  "wp:dahican-amihan-turnoff": Object.freeze({
    label: "Dahican Beach — Amihan-side paved road turn-off",
    point: Object.freeze({ lat: 6.9239651, lon: 126.2788535 }),
    nodeId: 12292973937,
    roadWayId: 159475229,
    originalName: "Dahican Beach",
    originalDistanceMeters: 463,
    note: "Mapped junction on concrete Dahican-Lawigan Road, before the Amihan-side access lane. Confirm current beach access, hours and legal parking locally; this junction is not a stopping place.",
    previewOnly: false,
  }),
  "wp:dahican-amihan-lane": Object.freeze({
    label: "Dahican Beach — closer Amihan-side lane (simulation only)",
    point: Object.freeze({ lat: 6.923888, lon: 126.2806246 }),
    nodeId: 2185525738,
    roadWayId: 208235207,
    originalName: "Dahican Beach",
    originalDistanceMeters: 271,
    note: "Closer mapped service-road end near Amihan, not a verified entrance or parking spot. Local access hours have been reported in the past; current permission and restrictions are unconfirmed. Simulation only until confirmed by local authorities.",
    previewOnly: true,
  }),
  "wp:dahican": Object.freeze({
    label: "Dahican Beach — north mapped road approach",
    point: Object.freeze({ lat: 6.9285949, lon: 126.2815353 }),
    nodeId: 1715914171,
    roadWayId: 1487051640,
    originalName: "Dahican Beach",
    originalDistanceMeters: 491,
    note: "Road waypoint adjoining a mapped sandy path, not a verified public entrance or parking spot. The original beach pin is unchanged. Confirm legal access and stop only where safe.",
    previewOnly: false,
  }),
  "wp:cabuaya": Object.freeze({
    label: "Cabuaya — approach before mapped ford",
    point: Object.freeze({ lat: 6.5181067, lon: 126.2145199 }),
    nodeId: 8865650883,
    roadWayId: 958165125,
    originalName: "Cabuaya Integrated School",
    originalDistanceMeters: 199,
    note: "Simulation-only road waypoint before a mapped ford, not the school or barangay destination. A long detour leaves Mati; do not attempt the water crossing or drive this experimental route to inspect it.",
    previewOnly: true,
  }),
});
export const FORD = Object.freeze({
  nodeId: 6133925487,
  nearWayId: 958165125,
  farWayId: 654627383,
});
// The named beach-side access corridor is under review. Do not enable live
// guidance through this OSM lane via a custom endpoint or a different preset.
export const REVIEW_ONLY_WAYS = Object.freeze({
  208235207:
    "The route uses the reviewed Amihan-side access lane. Current public access and hours are unconfirmed; simulation only. Use the paved Dahican-Lawigan Road turn-off instead for road testing.",
});
function matchedWaypoint(endpoint) {
  if (!endpoint) return null;
  if (Object.hasOwn(ACCESS_WAYPOINTS, endpoint.key))
    return ACCESS_WAYPOINTS[endpoint.key];
  const p = endpoint.point;
  return (
    Object.values(ACCESS_WAYPOINTS).find(
      (w) =>
        w.previewOnly &&
        p &&
        Math.abs(w.point.lat - p.lat) <= 0.000001 &&
        Math.abs(w.point.lon - p.lon) <= 0.000001,
    ) || null
  );
}
export function routeCaution(route, endpoints = []) {
  const snapped = [
    { point: route?.snap?.origin?.location },
    { point: route?.snap?.destination?.location },
  ];
  const waypoint = [
    ...new Set([...endpoints, ...snapped].map(matchedWaypoint).filter(Boolean)),
  ];
  const leavesMati = route?.coverage?.leavesMati === true;
  const reviewedWays = [
    ...new Set(
      (route?.segments || [])
        .map((s) => REVIEW_ONLY_WAYS[s.wayId])
        .filter(Boolean),
    ),
  ];
  const previewOnly =
    leavesMati || waypoint.some((p) => p.previewOnly) || reviewedWays.length > 0;
  const notes = waypoint.map((p) => p.note);
  if (!waypoint.includes(ACCESS_WAYPOINTS["wp:dahican-amihan-lane"]))
    notes.push(...reviewedWays);
  if (leavesMati && !waypoint.includes(ACCESS_WAYPOINTS["wp:cabuaya"]))
    notes.push(
      "This route leaves the Mati service area. Simulation only; live GPS navigation is disabled.",
    );
  return { previewOnly, notes };
}
export function originalPinWarning(reason, names) {
  if (reason === "no-nearby-permitted-road" && names.includes("Dahican Beach"))
    return "The original Dahican Beach pin is 271 m from the nearest road accepted by the OSM model, beyond the 60 m limit. Choose the Amihan-side paved road turn-off or north mapped approach. The closer access lane is simulation-only until local access and hours are confirmed.";
  if (
    reason === "no-permitted-connected-road" &&
    names.some((n) => n === "Cabuaya" || n === "Cabuaya Integrated School")
  )
    return "No permitted connected road to this Cabuaya pin. The southern mapped road reaches a ford; the northern Magum-Cabuaya corridor has a severely deteriorated mapped section and no continuous permitted link. Keep the ford blocked and use the separate simulation-only approach for review; await verified road or bridge connectivity.";
  return null;
}
