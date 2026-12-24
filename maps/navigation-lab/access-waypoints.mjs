// Explicit alternatives, never automatic substitutions for existing catalog pins.
// All coordinates are exact nodes in the pinned, licensed OSM road dataset.
export const ACCESS_WAYPOINTS = Object.freeze({
  "wp:dahican": Object.freeze({
    label: "Dahican Beach — mapped road approach",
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
export function routeCaution(route, endpoints = []) {
  const waypoint = endpoints
    .map((e) => ACCESS_WAYPOINTS[e?.key])
    .filter(Boolean);
  const leavesMati = route?.coverage?.leavesMati === true;
  const previewOnly = leavesMati || waypoint.some((p) => p.previewOnly);
  const notes = waypoint.map((p) => p.note);
  if (leavesMati && !waypoint.some((p) => p.previewOnly))
    notes.push(
      "This route leaves the Mati service area. Simulation only; live GPS navigation is disabled.",
    );
  return { previewOnly, notes };
}
export function originalPinWarning(reason, names) {
  if (reason === "no-nearby-permitted-road" && names.includes("Dahican Beach"))
    return "The original Dahican Beach pin is 271 m from the nearest permitted road, beyond the 60 m limit. Choose the separate Dahican mapped road approach; no beach entrance or walking access has been verified.";
  if (
    reason === "no-permitted-connected-road" &&
    names.some((n) => n === "Cabuaya" || n === "Cabuaya Integrated School")
  )
    return "No permitted connected road to this Cabuaya pin. The OSM road into the local network contains a mapped ford; water crossings remain blocked. Use the separate simulation-only approach for review, not as a route across the ford.";
  return null;
}
