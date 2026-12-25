import { startGuidance, advanceGuidance } from "../road-routing/guidance.mjs";
import { RoadMap } from "./road-map.mjs";
import { makeSimulation, simulatedFix, syntheticFault } from "./simulation.mjs";
import {
  ACCESS_WAYPOINTS,
  routeCaution,
  originalPinWarning,
} from "./access-waypoints.mjs";
import {
  startFieldReport,
  observeFieldFix,
  observeIgnoredFieldFix,
  setFieldCheck,
} from "./field-report.mjs";
import { classifyDeviceFix, isUsableDeviceFix, deviceFixExpired } from "./gps-quality.mjs";
const MANAGED=new URL(import.meta.url).searchParams.has("managed");
const FIELD_MODE=MANAGED&&new URL(import.meta.url).searchParams.has("field");
const release=FIELD_MODE?await import("/assets/release-readiness.mjs"):null;
const client=MANAGED?import("/assets/service-client.mjs"):null;
const $ = (id) => document.getElementById(id);
const rows = globalThis.matiLocations;
const presets = new Map([
  ["baywalk-campus", [0, 5]],
  ["market", [3, 1]],
  ["dahican", [3, 4]],
  ["dahican-amihan-turnoff", [3, "wp:dahican-amihan-turnoff"]],
  ["dahican-amihan-lane", [3, "wp:dahican-amihan-lane"]],
  ["dahican-approach", [3, "wp:dahican"]],
  ["cabuaya-approach", [3, "wp:cabuaya"]],
  [
    "cabuaya",
    [3, rows.findIndex((row) => row[0] === "Cabuaya Integrated School")],
  ],
]);
const turnIcon = (type) =>
  ({
    depart: "↑",
    arrive: "●",
    left: "←",
    right: "→",
    "slight-left": "↖",
    "slight-right": "↗",
    "sharp-left": "↰",
    "sharp-right": "↱",
    uturn: "↶",
    continue: "↑",
    "roundabout-enter": "⟳",
    "roundabout-exit": "↗",
  })[type] || "↑";
const statusLabel = {
  "waiting-for-gps": "WAITING FOR GPS",
  guiding: "ON ROUTE",
  "checking-position": "CHECKING POSITION",
  "off-route": "OFF ROUTE",
  "gps-unavailable": "GPS UNAVAILABLE",
  arrived: "ARRIVED",
};
const reasons = {
  "outside-mati-service-area":
    "Start and destination must be within the Mati service area.",
  "no-permitted-connected-road":
    "No permitted connected road route was found. No artificial connector has been drawn.",
  "routing-unavailable": "The routing service could not calculate a route. Try again.",
  "request-timeout":"The network is slow. Try Calculate route again.",
  "connection-unavailable":"No connection to Mati Maps. Reconnect and try again.",
  "service-unavailable":"Mati Maps is temporarily unavailable. Try again.",
  "traffic-management-unavailable":"Road advisory data is temporarily unavailable. Please retry.",
  "sign-in-required":"Sign in to Mati Maps again and retry.",
  "invalid-service-response":"The service returned an unexpected response. Refresh and try again.",
  "invalid-parameters": "Enter valid latitude and longitude values.",
  "no-nearby-permitted-road":
    "A selected point is farther than 60 m from a permitted road. Choose a verified road access point.",
  "search-budget-exceeded":
    "The local routing search reached its safety budget. Try a shorter journey.",
  "outside-road-extract":
    "A selected point is outside the downloaded OSM road extract.",
  "invalid-coordinate": "Enter valid latitude and longitude values.",
  "no-road-near-origin":
    "No permitted road close enough to the starting point.",
  "no-road-near-destination":
    "No permitted road close enough to the destination.",
  "origin-too-far-from-road":
    "Start is farther than 60 m from a permitted road.",
  "destination-too-far-from-road":
    "Destination is farther than 60 m from a permitted road.",
};
const distance = (m) =>
  Number.isFinite(m)
    ? m >= 1000
      ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km`
      : `${Math.max(0, Math.round(m))} m`
    : "—";
const duration = (s) =>
  !Number.isFinite(s)
    ? "—"
    : s < 60
      ? `${Math.round(s)} sec`
      : s < 3600
        ? `${Math.ceil(s / 60)} min`
        : `${Math.floor(s / 3600)}h ${Math.ceil((s % 3600) / 60)}m`;
let ready = false,
  busy = false,
  route = null,
  requestId = 0,
  pickMode = null;
let guidance = startGuidance(),
  mode = "idle",
  sim = null,
  simTimer = null,
  simPaused = false,
  watchId = null,
  gpsError = null,
  liveFix = null,
  liveEpoch = 0,
  lastLiveTimestamp = null,
  liveStartedAt = null,
  lastFix = null;
const map = new RoadMap(
  $("map"),
  pickEndpoint,
  () => {
    $("follow").checked = false;
  },
  $("scale-label"),
  $("scale-bar"),
);
let worker;
let advisoryReady=false, originPending=false, lastAdvisoryCheck=0;
let fieldReport = null,
  fieldRecording = false;
function activeCaution() {
  return routeCaution(route, [endpoint("from"), endpoint("to")]);
}
function updateCaution() {
  const c = activeCaution();
  $("route-caution").hidden = !c.notes.length;
  $("route-caution").textContent = MANAGED?c.notes.join(" ").replaceAll("Simulation only","Preview only").replaceAll("simulation-only","preview-only"):c.notes.join(" ");
}
function fieldStatus() {
  $("field-device").disabled = fieldRecording;
  $("field-scenario").disabled = FIELD_MODE||fieldRecording;
  $("field-start").disabled = fieldRecording||(FIELD_MODE&&(mode==="live"||!route||!advisoryReady||busy||activeCaution().previewOnly||!["market","baywalk-campus"].includes($("preset").value)));
  $("field-stop").disabled = !fieldRecording;
  $("field-download").disabled = fieldRecording || !fieldReport;
  $("field-checks").hidden = !fieldReport;
  $("field-status").textContent = fieldReport
    ? `${fieldRecording ? "Recording live GPS quality" : "Report ready (self-reported)"} · ${fieldReport.fixes} fixes · ${fieldReport.usableFixes} usable · ${fieldReport.weakFixes} weak · ${fieldReport.ignoredFixes} ignored`
    : "Not recording. Only live GPS fixes count.";
}
function startField() {
  if(FIELD_MODE&&(!route||!advisoryReady||busy||mode==="live"||!["market","baywalk-campus"].includes($("preset").value)||!["android-chrome","iphone-safari"].includes($("field-device").value))){$("field-status").textContent="Select and calculate a familiar city journey. Stop navigation, then start the report before starting navigation.";return;}
  if (activeCaution().previewOnly) {
    $("field-status").textContent =
      "This route is simulation-only and cannot be a road test.";
    return;
  }
  fieldReport = startFieldReport(
    $("field-device").value,
    FIELD_MODE?$("preset").value:$("field-scenario").value,
    document.querySelector('input[name="profile"]:checked').value,
  );
  if(FIELD_MODE){const {VERSION,SNAPSHOT}=release;Object.assign(fieldReport,{release:VERSION,snapshotSha256:SNAPSHOT,capture:"operator-supervised-self-reported"});}
  fieldRecording = true;
  for (const select of $("field-checks").querySelectorAll("select"))
    select.value = "not-tested";
  fieldStatus();
}
function finishField() {
  fieldRecording = false;
  fieldStatus();
}
function downloadField() {
  if (!fieldReport || fieldRecording) return;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(fieldReport, null, 2)], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = FIELD_MODE?"mati-gps-"+fieldReport.device+".json":"mati-navigation-field-report.json";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
for (const select of $("field-checks").querySelectorAll("select")) {
  for (const [label, value] of [
    ["Not tested", "not-tested"],
    ["Pass", "pass"],
    ["Fail", "fail"],
  ])
    select.append(new Option(label, value));
  select.addEventListener("change", () =>
    setFieldCheck(fieldReport, select.dataset.check, select.value),
  );
}
$("field-start").addEventListener("click", startField);
$("field-stop").addEventListener("click", finishField);
$("field-download").addEventListener("click", downloadField);

function message(text, variant = "") {
  $("route-message").textContent = text;
  $("route-message").className = `message ${variant}`;
}
function reliable(fix) {
  return isUsableDeviceFix(fix);
}
function gpsBlockedReason() {
  if (!isSecureContext) return "GPS requires a secure HTTPS connection.";
  if (!navigator.geolocation)
    return "Device location is not supported by this browser.";
  try {
    const policy = document.permissionsPolicy || document.featurePolicy;
    if (policy?.allowsFeature && !policy.allowsFeature("geolocation"))
      return "Location is blocked by this embedded view. Open the HTTPS link directly in Safari or Chrome.";
  } catch {
    // Not all browsers implement permission-policy introspection.
  }
  return null;
}
function fillPlaces() {
  const indices = rows
    .map((row, index) => ({ name: row[0], index }))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const endpoint of ["from", "to"]) {
    const select = $(`${endpoint}-place`);
    select.append(new Option("Custom coordinates", "custom"));
    for (const [key, info] of Object.entries(ACCESS_WAYPOINTS))
      select.append(new Option(info.label, key));
    for (const { name, index } of indices)
      select.append(new Option(name, String(index)));
  }
}
function syncPlaceSearch(which) {
  const input = $(which + "-search");
  if (!input) return;
  const select = $(which + "-place");
  input.value = select.value === "custom"
    ? (endpoint(which) ? "Custom coordinates" : "")
    : select.selectedOptions[0]?.textContent || "";
  $(which + "-search-results").hidden = true;
}
function setupPlaceSearch() {
  if (!MANAGED) return;
  const options = [
    ...Object.entries(ACCESS_WAYPOINTS).map(([key, info]) => ({key, name:info.label, aliases:[]})),
    ...rows.map((row,key)=>({key,name:row[0],aliases:globalThis.matiLocationAliases?.[row[0]]||[]}))
  ];
  const normalize = value=>String(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  for (const which of ["from","to"]) {
    const select = $(which+"-place"), coordinates = select.nextElementSibling;
    const fieldset = select.closest("fieldset");
    const search = document.createElement("input");
    search.id = which+"-search";
    search.type = "search";
    search.className = "mm-place-search";
    search.setAttribute("aria-label",which==="from"?"Search starting place":"Search destination");
    search.placeholder = which==="from"?"Search starting place":"Search destination";
    search.autocomplete = "off";
    const results = document.createElement("div");
    results.id = which+"-search-results";
    results.className = "mm-place-results";
    results.hidden = true;
    const details = document.createElement("details");
    details.className = "mm-advanced";
    const summary = document.createElement("summary");
    summary.textContent = "Coordinates or full place list";
    select.before(search,results,details);
    details.append(summary,select,coordinates);
    const showResults = () => {
      const q=normalize(search.value.trim());
      results.replaceChildren();
      results.hidden=false;
      const matches=options.filter(x=>[x.name,...x.aliases].some(n=>normalize(n).includes(q))).slice(0,8);
      if(!matches.length){const msg=document.createElement("p");msg.textContent="No matching place. Try a different name or pick on the map.";results.append(msg);}
      for(const option of matches){
        const button=document.createElement("button");button.type="button";button.textContent=option.name;
        button.addEventListener("click",()=>{setEndpoint(which,option.key);$("preset").value="custom";invalidate();search.focus();});
        results.append(button);
      }
    };
    search.addEventListener("input",()=>{
      select.value="custom";$(which+"-lat").value="";$(which+"-lon").value="";
      $("preset").value="custom";invalidate();showResults();
    });
    search.addEventListener("keydown",event=>{
      if(event.key==="Enter"&&!results.hidden){event.preventDefault();results.querySelector("button")?.focus();}
      if(event.key==="Escape")results.hidden=true;
    });
    fieldset.addEventListener("focusout",event=>{if(!fieldset.contains(event.relatedTarget))results.hidden=true;});
    search.addEventListener("focus",()=>{if(!endpoint(which))showResults();});
  }
}
function setEndpoint(which, index, p = null) {
  if (Object.hasOwn(ACCESS_WAYPOINTS, index)) {
    $(`${which}-place`).value = index;
    p = ACCESS_WAYPOINTS[index].point;
  } else if (Number.isInteger(index) && index >= 0 && index < rows.length) {
    const [, lat, lon] = rows[index];
    $(`${which}-place`).value = String(index);
    p = { lat, lon };
  } else $(`${which}-place`).value = "custom";
  $(`${which}-lat`).value = p ? p.lat.toFixed(7) : "";
  $(`${which}-lon`).value = p ? p.lon.toFixed(7) : "";
  syncPlaceSearch(which);
}
function endpoint(which) {
  const latText = $(`${which}-lat`).value,
    lonText = $(`${which}-lon`).value;
  if (!latText || !lonText) return null;
  const point = { lat: Number(latText), lon: Number(lonText) };
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lon) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lon) > 180
  )
    return null;
  const i = $(`${which}-place`).value;
  return {
    point,
    key: i,
    name: Object.hasOwn(ACCESS_WAYPOINTS, i)
      ? ACCESS_WAYPOINTS[i].label
      : i === "custom"
        ? which === "from"
          ? "Custom start"
          : "Custom destination"
        : rows[Number(i)][0],
  };
}
function refreshPins() {
  map.setEndpoints({ from: endpoint("from"), to: endpoint("to") });
}
function choosePreset(key) {
  const pair = presets.get(key);
  if (pair && pair.every((x) => x >= 0 || Object.hasOwn(ACCESS_WAYPOINTS, x))) {
    setEndpoint("from", pair[0]);
    setEndpoint("to", pair[1]);
  }
  invalidate();
}
function setPick(which) {
  pickMode = pickMode === which ? null : which;
  map.select(pickMode);
  $("map-instruction").textContent = pickMode
    ? `Tap the map to select ${pickMode === "from" ? "a starting point" : "a destination"}. Use the pick button to cancel.`
    : "Drag to pan · scroll or use +/− to zoom";
  $("pick-from").textContent =
    pickMode === "from" ? "Cancel pick" : "Pick on map";
  $("pick-to").textContent = pickMode === "to" ? "Cancel pick" : "Pick on map";
  if (pickMode && innerWidth <= 680)
    $("map-wrap").scrollIntoView({ block: "center", behavior: "instant" });
}
function pickEndpoint(which, point) {
  setPick(which);
  setEndpoint(which, -1, point);
  $("preset").value = "custom";
  invalidate();
}
function resetGuidance(clearFix = true) {
  guidance = startGuidance();
  if (clearFix) {
    lastFix = null;
    map.setFix(null, null);
  }
}
function pauseSimulation() {
  if (simTimer !== null) {
    clearInterval(simTimer);
    simTimer = null;
  }
  if (sim) simPaused = true;
}
function clearSimulation() {
  pauseSimulation();
  sim = null;
  simPaused = false;
  if (mode === "simulation") {
    mode = "idle";
    resetGuidance();
  }
}
function stopGps() {
  liveEpoch++;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  liveFix = null;
  lastLiveTimestamp = null;
  liveStartedAt = null;
  gpsError = null;
  if (mode === "live") {
    mode = "idle";
    resetGuidance();
  }
  refreshControls();
  updateGuidance();
}
function markGpsUnavailable(reason) {
  liveFix = null;
  lastFix = null;
  map.setFix(null, null);
  guidance = {
    ...guidance,
    status: "gps-unavailable",
    badFixes: 0,
    arrivalCandidate: null,
    next: null,
    distanceToTurnMeters: null,
    rerouteRequired: false,
    remainingMeters: null,
    remainingSeconds: null,
    matchedLocation: null,
  };
  gpsError = reason;
  updateGuidance();
  refreshControls();
}
function invalidate(preserveReport = false) {
  if (fieldRecording && preserveReport !== true) finishField();
  requestId++;
  advisoryReady=false;
  busy = false;
  clearSimulation();
  route = null;
  resetGuidance(mode !== "live");
  map.setRoute(null);
  if (mode === "live" && liveFix) map.setFix(liveFix, null);
  refreshPins();
  if (activeCaution().previewOnly) {
    if (mode === "live") stopGps();
    if (fieldRecording) finishField();
  }
  updateCaution();
  renderRoute();
  updateGuidance();
  refreshControls();
  message(
    ready
      ? "Calculate a route for the selected endpoints."
      : "The road data is loading locally.",
  );
}
function refreshControls() {
  if(FIELD_MODE){$("field-scenario").value=$("preset").value;fieldStatus();}
  const hasRoute = !!route && !busy,
    running = mode === "simulation" && simTimer !== null,
    gps = mode === "live",
    gpsBlocked = gpsBlockedReason();
  $("calculate").disabled = !ready || busy || (MANAGED && (!endpoint("from") || !endpoint("to")));
  $("calculate").firstChild.textContent = busy
    ? "Calculating… "
    : "Calculate route ";
  $("simulate").disabled = !hasRoute;
  $("simulate").textContent = running
    ? "Pause simulation"
    : sim && simPaused && !sim.done
      ? "Resume simulation"
      : "Start simulation";
  $("stop").disabled = mode !== "simulation";
  $("weak-fix").disabled = mode !== "simulation" || !sim || sim.done;
  $("off-route").disabled = $("weak-fix").disabled;
  $("gps-start").disabled =
    !ready ||
    busy ||
    gps ||
    activeCaution().previewOnly ||
    (MANAGED&&(!hasRoute||!advisoryReady)) ||
    !!gpsBlocked;
  $("gps-stop").disabled = !gps;
  const canUse = gps && reliable(liveFix);
  $("use-fix").disabled = MANAGED ? (!!gpsBlocked||busy||originPending) : !canUse;
  $("reroute").disabled = !hasRoute || !canUse || !guidance.rerouteRequired;
  $("fit").disabled = !ready;
  $("fit").textContent = route ? "Fit route" : "Fit endpoints";
  $("mode-label").textContent =
    mode === "simulation"
      ? `SIMULATION · ${simPaused ? "paused" : sim?.done ? "finished" : "running"}`
      : gps
        ? "LIVE GPS · device only"
        : "Route preview · no GPS tracking";
  $("mobile-guide").hidden = !route || mode === "idle";
  $("mobile-guide-status").textContent =
    mode === "simulation"
      ? `SIMULATION · ${simPaused ? "PAUSED" : sim?.done ? "FINISHED" : "RUNNING"}`
      : MANAGED?"LIVE NAVIGATION":"LIVE GPS TEST";
  $("mobile-guide-action").textContent =
    mode === "simulation"
      ? running
        ? "Pause"
        : sim?.done
          ? "Restart"
          : "Resume"
      : MANAGED?"Stop navigation":"Stop GPS";
  $("gps-status").textContent = activeCaution().previewOnly
    ? (MANAGED?"Preview only; live navigation is disabled until road access is verified.":"Simulation only; live GPS is disabled for this route.")
    : gps
      ? gpsError ||
        (liveFix
          ? `Accuracy ±${Math.round(liveFix.accuracy)} m · ${reliable(liveFix) ? "usable fix" : "weak or stale fix"}`
          : "Waiting for a device location…")
      : gpsBlocked || gpsError || "Location is off. Live GPS stays on your device. Selected endpoints are sent when you calculate a route.";
}
function calculate() {
  const from = endpoint("from"),
    to = endpoint("to"),
    profile = document.querySelector('input[name="profile"]:checked').value;
  if (!ready || !from || !to || busy) return;
  clearSimulation();
  resetGuidance(mode !== "live");
  route = null;
  map.setRoute(null);
  if (mode === "live" && liveFix) map.setFix(liveFix, null);
  busy = true;
  advisoryReady=false;
  const id = ++requestId;
  renderRoute();
  updateGuidance();
  refreshControls();
  message(MANAGED?"Calculating route with current confirmed road closures…":"Calculating from the verified local road graph…");
  worker.postMessage({
    type: "route",
    requestId: id,
    from: from.point,
    to: to.point,
    profile,
  });
}
let managementCheck=false;
function pauseForAdvisories(text){
  if(!route)return;
  advisoryReady=false;
  if(mode==="live")stopGps();
  message(text,"error");
  refreshControls();
}
async function verifyManagement(){
  if(!MANAGED||!route?.management||managementCheck)return;
  managementCheck=true;const captured=route;
  try{
    const {requestJson,ENVIRONMENT,SNAPSHOT}=await client;
    const a=await requestJson("/v1/route/check",{snapshotSha256:SNAPSHOT,segmentKeys:captured.segmentKeys},{timeout:10000,retries:1});
    if(route!==captured)return;
    if(a.snapshotSha256!==SNAPSHOT||a.environment!==ENVIRONMENT||!Number.isFinite(a.asOf)||!Number.isSafeInteger(a.revision)||typeof a.rerouteRequired!=="boolean")throw Error("unexpected service");
    if(a.rerouteRequired){
      stopGps();invalidate();
      message("A confirmed road closure affects this route. Stop safely and calculate another route.","error");
      return;
    }
    // A report elsewhere or expired traffic observation is not a closure on this route.
    // Keep the current route and its original ETA rather than clearing guidance.
    const recovered=!advisoryReady;
    advisoryReady=true;lastAdvisoryCheck=performance.now();
    if(recovered)message("Connection restored. Route checked for confirmed closures. Start navigation when ready.","success");
    refreshControls();
  }catch{
    if(route===captured)pauseForAdvisories("Road status temporarily unavailable. Route preview retained; reconnect before starting navigation.");
  }finally{managementCheck=false}
}
if(MANAGED){
  setInterval(()=>{
    if(route&&advisoryReady&&performance.now()-lastAdvisoryCheck>60000)pauseForAdvisories("Road status needs refreshing. Reconnect before navigating.");
    verifyManagement();
  },20000);
  window.addEventListener("online",verifyManagement);
  window.addEventListener("offline",()=>pauseForAdvisories("Connection lost. Route preview retained; live guidance paused."));
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)verifyManagement()});
}
function routeResult(result) {
  busy = false;
  if (result.status !== "ready") {
    route = null;
    map.setRoute(null);
    renderRoute();
    updateGuidance();
    refreshControls();
    const reason = result.reason || "routing-unavailable";
    const fallback = /snap|road-near|too-far|off-road/.test(reason)
      ? "A selected point is not within 60 m of a permitted road. Choose a verified road access point."
      : "No valid road route could be calculated. Choose different endpoints.";
    message(
      originalPinWarning(reason, [
        endpoint("from")?.name,
        endpoint("to")?.name,
      ]) ||
        reasons[reason] ||
        fallback,
      "error",
    );
    updateCaution();
    return;
  }
  route = result;
  if(MANAGED){advisoryReady=true;lastAdvisoryCheck=performance.now();}
  if (activeCaution().previewOnly) {
    if (mode === "live") stopGps();
    if (fieldRecording) finishField();
  }
  updateCaution();
  resetGuidance(mode !== "live");
  map.setRoute(route);
  map.fit(false);
  renderRoute();
  message(
    activeCaution().previewOnly
      ? (MANAGED?"Route preview only. No crossing or destination access is implied.":"Route preview ready (simulation only). No crossing or destination access is implied.")
      : MANAGED ? "Route ready. Known confirmed closures excluded. Follow signs and verify access." : "Route ready. Snap offsets shown below; no road-access connector has been invented.",
    "success",
  );
  if (mode === "live" && reliable(liveFix)) processFix(liveFix, Date.now());
  else updateGuidance();
  refreshControls();
}
function renderRoute() {
  $("distance").textContent = distance(route?.distanceMeters);
  $("eta").textContent = duration(route?.durationSeconds);
  $("step-count").textContent = route?.steps.length ?? "—";
  $("snaps").textContent = route
    ? `${route.snap.origin.offsetMeters} m / ${route.snap.destination.offsetMeters} m`
    : "—";
  const ol = $("steps");
  ol.replaceChildren();
  $("steps-label").textContent = route?.steps.length || "0";
  if (!route) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Calculate a route to view maneuvers.";
    ol.append(li);
    return;
  }
  route.steps.forEach((step, i) => {
    const li = document.createElement("li");
    li.dataset.step = i;
    const icon = document.createElement("span");
    icon.className = "step-icon";
    icon.textContent = turnIcon(step.type);
    icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("div");
    text.className = "step-text";
    text.append(document.createTextNode(step.instruction));
    const offset = document.createElement("small");
    offset.textContent = `${distance(step.offsetMeters)} from start`;
    text.append(offset);
    li.append(icon, text);
    ol.append(li);
  });
}
function updateGuidance() {
  const step = guidance.next || null,
    preview = route && mode === "idle",
    active = route && mode !== "idle";
  const current = preview ? route.steps[0] : step;
  $("guidance-status").textContent = noRouteLabel();
  function noRouteLabel() {
    if (!route)
      return mode === "live" ? "GPS ON · PLAN A ROUTE" : "WAITING FOR ROUTE";
    if (preview) return "ROUTE PREVIEW";
    return statusLabel[guidance.status] || "WAITING FOR GPS";
  }
  $("turn-symbol").textContent =
    guidance.status === "arrived" && active
      ? "✓"
      : guidance.status === "off-route" && active
        ? "!"
        : turnIcon(current?.type);
  $("turn-distance").textContent =
    guidance.status === "arrived" && active
      ? "0 m"
      : preview
        ? "Start"
        : distance(guidance.distanceToTurnMeters);
  const inactive = !route
    ? "No active guidance"
    : "Waiting for a usable GPS fix";
  $("instruction").textContent =
    guidance.status === "arrived" && active
      ? "Reached the snapped destination"
      : guidance.status === "off-route" && active
        ? mode === "simulation"
          ? "Test fault: off-route detected"
          : "Off-route. Stop safely before recalculating."
        : guidance.status === "checking-position" && active
          ? "Checking position against expected road"
          : guidance.status === "gps-unavailable" && active
            ? "Waiting for a fresh and accurate position"
            : current?.instruction || inactive;
  $("remaining-distance").textContent = distance(
    preview || guidance.status === "waiting-for-gps"
      ? route?.distanceMeters
      : guidance.remainingMeters,
  );
  $("remaining-time").textContent = duration(
    preview || guidance.status === "waiting-for-gps"
      ? route?.durationSeconds
      : guidance.remainingSeconds,
  );
  $("mobile-guide-instruction").textContent = $("instruction").textContent;
  $("mobile-guide-metrics").textContent =
    guidance.status === "arrived"
      ? "Completed"
      : guidance.status === "guiding"
        ? `${$("turn-distance").textContent} to turn · ${$("remaining-distance").textContent} remaining`
        : "No reliable turn distance";
  $("progress").value = route?.distanceMeters
    ? Math.min(100, (guidance.progressMeters / route.distanceMeters) * 100)
    : guidance.status === "arrived"
      ? 100
      : 0;
  for (const li of $("steps").children) {
    const i = Number(li.dataset.step),
      highlighted = !!current && route?.steps[i] === current;
    li.classList.toggle("active", highlighted);
    if (highlighted) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  }
}
function processFix(fix, now) {
  lastFix = fix;
  if (route) {
    try {
      guidance = advanceGuidance(route, fix, guidance, now);
    } catch {
      guidance = { ...startGuidance(), status: "gps-unavailable" };
    }
  }
  // Raw fix and matched point are separate; zoom never modifies geographic position.
  map.setFix(
    fix,
    guidance.status === "guiding" ? guidance.matchedLocation : null,
    $("follow").checked &&
      (mode === "simulation" ? fix.accuracy <= 35 : reliable(fix)),
  );
  updateGuidance();
  refreshControls();
}
function tick() {
  if (!sim || mode !== "simulation") return;
  const fix = simulatedFix(sim, 1);
  processFix(fix, fix.timestamp);
  if (sim.done) {
    pauseSimulation();
    simPaused = false;
    refreshControls();
  }
}
function runTimer() {
  if (simTimer !== null) clearInterval(simTimer);
  simPaused = false;
  simTimer = setInterval(tick, 1000 / Number($("speed").value));
  refreshControls();
}
function toggleSimulation() {
  if (!route || busy) return;
  if (mode === "simulation" && simTimer !== null) {
    pauseSimulation();
    refreshControls();
    return;
  }
  if (mode === "simulation" && sim && simPaused && !sim.done) {
    runTimer();
    return;
  }
  stopGps();
  clearSimulation();
  mode = "simulation";
  sim = makeSimulation(route);
  resetGuidance();
  const fix = simulatedFix(sim, 1, false);
  processFix(fix, fix.timestamp);
  if (!sim.done) runTimer();
  if (innerWidth <= 680)
    $("mobile-guide").scrollIntoView({ block: "start", behavior: "instant" });
}
function inject(kind) {
  if (mode !== "simulation" || !sim || sim.done) return;
  pauseSimulation();
  for (let i = 0; i < (kind === "off-route" ? 2 : 1); i++) {
    const fix = syntheticFault(simulatedFix(sim, 1, false), kind);
    processFix(fix, fix.timestamp);
  }
  refreshControls();
}
function startGps() {
  if (
    !ready ||
    busy ||
    mode === "live" ||
    activeCaution().previewOnly ||
    (MANAGED&&(!route||!advisoryReady)) ||
    gpsBlockedReason()
  )
    return;
  clearSimulation();
  resetGuidance();
  mode = "live";
  gpsError = null;
  liveFix = null;
  lastLiveTimestamp = null;
  liveStartedAt = Date.now();
  const epoch = ++liveEpoch;
  try {
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (epoch !== liveEpoch || mode !== "live") return;
        const c = position.coords;
        const incoming = {
          lat: c.latitude,
          lon: c.longitude,
          accuracy: c.accuracy,
          speed: c.speed,
          heading: c.heading,
          timestamp: position.timestamp,
        };
        const now = Date.now();
        const quality = classifyDeviceFix(incoming, lastLiveTimestamp, now);
        if (quality === "ignored") {
          // Keep the latest independent fix; do not refresh its age or count
          // duplicate/out-of-order callbacks as new navigation evidence.
          if (fieldRecording) {
            observeIgnoredFieldFix(fieldReport);
            fieldStatus();
          }
          return;
        }
        lastLiveTimestamp = incoming.timestamp;
        liveFix = incoming;
        gpsError = null;
        processFix(liveFix, now);
        if (fieldRecording) {
          observeFieldFix(
            fieldReport,
            liveFix.accuracy,
            quality === "usable",
            guidance.status,
          );
          fieldStatus();
        }
      },
      (e) => {
        if (epoch !== liveEpoch || mode !== "live") return;
        if (fieldRecording && e.code === 1) {
          fieldReport.permissionErrors++;
          fieldStatus();
        }
        markGpsUnavailable(
          e.code === 1
            ? "Location permission denied. Stop GPS and check browser permissions."
            : e.code === 3
              ? "GPS timed out. Waiting for a fresh fix."
              : "Device location unavailable.",
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 },
    );
  } catch {
    mode = "idle";
    gpsError = "Location could not start. Open Mati Maps directly in your browser and check location permissions.";
  }
  refreshControls();
  updateGuidance();
}
function chooseGpsOrigin(){
  if(!MANAGED){fromGps(false);return}
  if(mode==="live"&&reliable(liveFix)){fromGps(false);return}
  if(originPending||gpsBlockedReason())return;
  originPending=true;refreshControls();message("Getting your current location…");
  const captured=requestId;
  const finish=()=>{originPending=false;refreshControls()};
  navigator.geolocation.getCurrentPosition(position=>{
    finish();if(requestId!==captured)return;
    const c=position.coords,fix={lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,timestamp:position.timestamp};
    if(!reliable(fix)){message("Location accuracy is too low. Move to a safe open area or choose a mapped starting place.","error");return}
    setEndpoint("from",-1,fix);$("preset").value="custom";invalidate();
    $("from-search").value="My current location";
    message("Current location selected. Choose a destination, then calculate the route.");
  },error=>{finish();if(requestId===captured)message(error.code===1?"Location permission denied. Choose a starting place or enable location in your browser.":"Could not get a fresh position. Try again or choose a starting place.","error")},{enableHighAccuracy:true,maximumAge:0,timeout:15000});
}
function fromGps(recalculate) {
  if (mode !== "live" || !reliable(liveFix)) return;
  setEndpoint("from", -1, liveFix);
  $("preset").value = "custom";
  invalidate(true);
  if (recalculate) calculate();
}
function fatal(messageText) {
  ready = false;
  busy = false;
  clearSimulation();
  stopGps();
  route = null;
  map.setRoute(null);
  renderRoute();
  resetGuidance();
  updateGuidance();
  refreshControls();
  $("data-status").textContent = "Road data unavailable";
  $("data-status").className = "data-status failed";
  $("map-loading").hidden = true;
  message(messageText, "error");
}
fillPlaces();
setupPlaceSearch();
if(FIELD_MODE){const d=new URLSearchParams(location.search).get("device");if(["android-chrome","iphone-safari"].includes(d))$("field-device").value=d;$("field-scenario").disabled=true;}
const requestedPreset=MANAGED?new URLSearchParams(location.search).get("preset"):null;
const firstPreset=presets.has(requestedPreset)?requestedPreset:MANAGED?"custom":"baywalk-campus";
$("preset").value=firstPreset;
choosePreset(firstPreset);
try {
  worker = new Worker(new URL(MANAGED?"./route-worker.mjs?managed=1":"./route-worker.mjs", import.meta.url), {
    type: "module",
  });
  worker.onmessage = ({ data }) => {
    if (data.type === "ready") {
      ready = true;
      $("data-status").textContent =
        `${data.counts.nodes.toLocaleString("en-US")} local road nodes`;
      $("data-status").className = "data-status ready";
      $("source-info").textContent =
        `OSM snapshot · ${data.source.snapshot.slice(0, 10)}`;
      $("map-loading").hidden = true;
      const labels = [0, 1, 2, 3, 4, 5].map((i) => ({
        name: rows[i][0],
        point: { lat: rows[i][1], lon: rows[i][2] },
      }));
      map.setData(data.roads, globalThis.matiArea.outlines(), labels);
      refreshPins();
      refreshControls();
      calculate();
    } else if (data.type === "route" && data.requestId === requestId)
      routeResult(data.result);
    else if (data.type === "fatal") fatal(data.message);
  };
  worker.onerror = () =>
    fatal(
      "The browser could not start the local road worker. Refresh or use a modern browser.",
    );
} catch {
  fatal("The browser could not start the local road worker.");
}
$("planner-form").addEventListener("submit", (e) => {
  e.preventDefault();
  calculate();
});
$("preset").addEventListener("change", () => choosePreset($("preset").value));
for (const end of ["from", "to"]) {
  $(`${end}-place`).addEventListener("change", () => {
    const value = $(`${end}-place`).value;
    if (value !== "custom")
      setEndpoint(
        end,
        Object.hasOwn(ACCESS_WAYPOINTS, value) ? value : Number(value),
      );
    syncPlaceSearch(end);
    $("preset").value = "custom";
    invalidate();
  });
  for (const field of ["lat", "lon"])
    $(`${end}-${field}`).addEventListener("input", () => {
      $(`${end}-place`).value = "custom";
      syncPlaceSearch(end);
      $("preset").value = "custom";
      invalidate();
    });
  $(`pick-${end}`).addEventListener("click", () => setPick(end));
}
for (const radio of document.querySelectorAll('input[name="profile"]'))
  radio.addEventListener("change", invalidate);
$("swap").addEventListener("click", () => {
  const a = endpoint("from"),
    b = endpoint("to"),
    ai = $("from-place").value,
    bi = $("to-place").value;
  setEndpoint(
    "from",
    bi === "custom"
      ? -1
      : Object.hasOwn(ACCESS_WAYPOINTS, bi)
        ? bi
        : Number(bi),
    b?.point,
  );
  setEndpoint(
    "to",
    ai === "custom"
      ? -1
      : Object.hasOwn(ACCESS_WAYPOINTS, ai)
        ? ai
        : Number(ai),
    a?.point,
  );
  $("preset").value = "custom";
  invalidate();
});
$("zoom-in").addEventListener("click", () => map.zoom(1.5));
$("zoom-out").addEventListener("click", () => map.zoom(1 / 1.5));
$("overview").addEventListener("click", () => {
  $("follow").checked = false;
  map.overview();
});
$("fit").addEventListener("click", () => map.fit());
$("follow").addEventListener("change", () => {
  if (
    $("follow").checked &&
    lastFix &&
    (mode === "live" ? reliable(lastFix) : lastFix.accuracy <= 35)
  )
    map.setFix(lastFix, guidance.matchedLocation || null, true);
});
$("simulate").addEventListener("click", toggleSimulation);
$("stop").addEventListener("click", () => {
  clearSimulation();
  updateGuidance();
  refreshControls();
});
$("speed").addEventListener("change", () => {
  if (simTimer !== null) runTimer();
});
$("weak-fix").addEventListener("click", () => inject("weak"));
$("off-route").addEventListener("click", () => inject("off-route"));
$("mobile-guide-action").addEventListener("click", () => {
  if (mode === "simulation") toggleSimulation();
  else if (mode === "live") stopGps();
});
$("gps-start").addEventListener("click", startGps);
$("gps-stop").addEventListener("click", stopGps);
$("use-fix").addEventListener("click", chooseGpsOrigin);
$("reroute").addEventListener("click", () => fromGps(true));
setInterval(() => {
  if (mode !== "live") return;
  const now = Date.now();
  if (
    (liveFix || !gpsError) && deviceFixExpired(liveFix, liveStartedAt, now)
  ) {
    markGpsUnavailable("No fresh GPS fix for 20 seconds. Waiting for a new device location.");
  } else {
    refreshControls();
  }
}, 1000);
// Location watchers are explicit and never continue when this tab is hidden.
function suspend() {
  if (fieldRecording) finishField();
  if (mode === "live") stopGps();
  if (mode === "simulation") {
    pauseSimulation();
    refreshControls();
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) suspend();
});
window.addEventListener("pagehide", suspend);
