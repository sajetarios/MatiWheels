const $ = (s) => document.querySelector(s),
  main = $("main"),
  form = $("form");
let key = "",
  tab = "Overview",
  busy = false,
  timer,
  focusNext = null,
  activeOperation = "",
  queuedApproval = null,
  latestData = null,
  routingDays = 14,
  routingReadAt = null,
  routingReadFailed = false,
  routingReadPending = false,
  overviewDays = 7,
  recentStatus = "all";
let tariffFuel = "65.00", tariffDistance = "5.00";
const eligibilityLabels = {
  accountEnabled: "Account enabled",
  verificationApproved: "Driver verification approved",
  verificationCurrent: "Verification is current",
  sufficientCredit: "At least ₱25 test credit",
  noUnfinishedRide: "No unfinished ride",
  capacityAvailable: "Advertising slot available",
  firstInQueue: "First eligible request in queue",
};
const eligibilityActions = {
  accountEnabled: ["Review account access", "Accounts"],
  verificationApproved: ["Review driver application", "Drivers"],
  verificationCurrent: ["Review driver verification", "Drivers"],
  sufficientCredit: ["Review driver credit", "Drivers"],
  noUnfinishedRide: ["Review unfinished ride", "Rides"],
  firstInQueue: ["Review sponsorship queue", "Sponsored"],
};
function focusAdmin(target, id) {
  focusNext = {target, id};
  tab = target;
  run();
}
function restoreFocus() {
  if (!focusNext || focusNext.target !== tab) return;
  const {id} = focusNext;
  focusNext = null;
  const row = Array.from(main.querySelectorAll("[data-admin-record]"))
    .find(node => node.dataset.adminRecord === id);
  if (row) {
    row.classList.add("focusedRecord");
    if (tab === "Drivers") {
      const review = row.querySelector("details");
      if (review) review.open = true;
    }
    row.scrollIntoView({block:"center"});
  }
}
const money = (x) =>
  "₱" + Number(x).toLocaleString("en-PH", { maximumFractionDigits: 2 });
const vehicleNames = ["Car", "Motorcycle", "Pedicab"];
const placementTime = (at) => new Date(at).toLocaleString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
}) + " PHT";
function el(host, tag, text, cls = "") {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  host.append(n);
  return n;
}
function button(host, label, click, on = false) {
  const b = el(host, "button", label, on ? "primary" : "");
  b.onclick = click;
  return b;
}
function clearRoutingReading() {
  routingReadAt = null;
  routingReadFailed = false;
  routingReadPending = false;
}
function updateRoutingFreshness() {
  if (!key || document.hidden || form.style.display !== "none") return;
  const host = main.querySelector(".routingDashboard"),
    label = host?.querySelector(".routingFreshness");
  if (!label) return;
  const stale = routingReadAt === null || performance.now() - routingReadAt > 45000,
    outdated = routingReadFailed || stale;
  const message = routingReadFailed
    ? "Update failed · Showing the last reading." + (routingReadPending ? " Retrying…" : " Use Refresh to check again.")
    : stale ? "Reading is out of date." + (routingReadPending ? " Checking for an update…" : " Use Refresh to check current usage.")
    : routingReadPending ? "Updating usage… Last confirmed reading shown."
    : "Usage is up to date · Checks every 15 seconds while this screen is open.";
  if (label.textContent !== message) label.textContent = message;
  label.classList.toggle("warning", outdated);
  label.classList.toggle("pending", routingReadPending);
  host.classList.toggle("outdated", outdated);
  for (const badge of host.querySelectorAll("[data-routing-status]")) {
    const value = (outdated ? "Last check: " : "") + badge.dataset.routingStatus;
    if (badge.textContent !== value) badge.textContent = value;
  }
}
setInterval(updateRoutingFreshness, 1000);
function closeConsole() {
  clearTimeout(timer);
  portalSessions.remove("admin",key);
  key = "";
  latestData = null;
  main.replaceChildren();
  document.documentElement.classList.add("locked");
  clearRoutingReading();
  location.reload();
}
async function lock() {
  const session = key;
  // Remove access locally immediately, even when offline.
  portalSessions.remove("admin",session);
  key = "";
  main.replaceChildren();
  document.documentElement.classList.add("locked");
  try { await portalSessions.end("admin",session); }
  catch { alert("Locked locally. Server sign-out could not be confirmed."); }
  closeConsole();
}
let deadline = 0, lastActivity = 0, trailing;
const activityChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("mw.admin.idle") : null;
function scheduleLock(until) {
  if (!key || !Number.isFinite(until) || until <= deadline) return;
  deadline = until;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (Date.now() >= deadline) closeConsole();
  }, Math.max(0,deadline-Date.now()));
}
activityChannel?.addEventListener("message",({data})=>{
  if (data?.selector === key) scheduleLock(data.until);
});
async function renew() {
  if (!key.startsWith("mwa.") || document.hidden || Date.now() >= deadline) return;
  const session = key, sent = lastActivity = Date.now();
  try {
    const res = await fetch("/admin/placements",{
      method:"POST",headers:{Authorization:"Bearer "+session,"Content-Type":"application/json"},
      body:JSON.stringify({op:"activity"}),signal:AbortSignal.timeout(8000)
    });
    const data = await res.json();
    if (session !== key) return;
    if (res.status === 403) return closeConsole();
    if (!res.ok) return;
    scheduleLock(sent+data.remaining);
    activityChannel?.postMessage({selector:session,until:deadline});
  } catch { /* Keep the previous server deadline. */ }
}
for (const type of ["pointerdown","keydown","wheel","touchstart"]) {
  addEventListener(type,event=>{
    if (!event.isTrusted || !key.startsWith("mwa.") || form.style.display !== "none") return;
    if (Date.now() >= deadline) return closeConsole();
    clearTimeout(trailing);
    if (Date.now()-lastActivity >= 30000) renew();
    else trailing=setTimeout(renew,1500);
  },{passive:true});
}
function refreshVisible() {
  if (key && deadline && Date.now() >= deadline) return closeConsole();
  updateRoutingFreshness();
  if (!key || document.hidden || form.style.display !== "none") return;
  // This local preview has no live account data and must not reset inputs during polling.
  if (tab === "Revenue" || tab === "Fares & tariffs" || tab === "Simulation") return;
  // Refresh presence even during driver review without replacing the open form.
  if (["Drivers", "Sponsored", "Accounts"].includes(tab)) {
    if (main.querySelector("details[open]") || main.contains(document.activeElement) && document.activeElement.matches("input,textarea,select"))
      run("list", {}, true);
    else run();
  } else run();
}
setInterval(refreshVisible, 15000);
document.addEventListener("visibilitychange", refreshVisible);
function updatePresence(data) {
  const total = main.querySelector("[data-online-count]");
  if (total) total.textContent = data.drivers.filter(d => d.online).length;
  for (const label of main.querySelectorAll("[data-driver-presence]")) {
    const driver = data.drivers.find(d => d.id === label.dataset.driverPresence);
    label.textContent = driver ? driver.name + " · " + (driver.online ? "Online" : "Offline") : "Driver unavailable";
  }
}
async function run(op = tab === "Routing & usage" && latestData ? "routingUsage" : "list", fields = {}, presenceOnly = false) {
  if (busy) {
    if (op === "approve" && activeOperation === "list" && !queuedApproval) {
      // The user already confirmed this approval. Submit after the current
      // read completes; the server revalidates all criteria atomically.
      queuedApproval = {fields, session: key};
      $("#notice").textContent = "Approval confirmed. Checking the latest queue…";
    } else if (!["list", "routingUsage"].includes(op)) {
      $("#notice").textContent = "Another operation is syncing. No new decision was sent. Please retry.";
    }
    return;
  }
  busy = true;
  activeOperation = op;
  const requestSession = key,
    requestStartedAt = performance.now(),
    requestWallTime = Date.now(),
    isRead = op === "list" || op === "routingUsage";
  if (isRead) {
    routingReadPending = true;
    updateRoutingFreshness();
  }
  let readSucceeded = false;
  const notice = $("#notice");
  notice.textContent = "";
  try {
    const res = await fetch("/admin/placements", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "X-MW-Browser": location.protocol === "https:" ? "1" : "0",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ op, ...fields }),
    });
    let data = await res.json();
    if (key !== requestSession) return;
    if (!res.ok) {
      if (res.status === 403) {
        portalSessions.remove("admin",key);
        deadline = 0;
        key = "";
        latestData = null;
        clearRoutingReading();
        clearTimeout(timer);
        main.replaceChildren();
        form.style.display = "flex";
        document.documentElement.classList.add("locked");
      }
      throw Error(data.error);
    }
    if (op === "unlock") {
      clearRoutingReading();
      key = data.token;
      portalSessions.put("admin",key);
      deadline = 0;
      scheduleLock(requestWallTime + 900000);
      busy = false;
      return await run();
    }
    if (isRead && Number.isFinite(data.remaining)) scheduleLock(requestWallTime + data.remaining);
    if (isRead) {
      const measured = data.routingUsage;
      if (measured && Number.isFinite(measured.generatedAt)) {
        // A slow response does not make an old measurement fresh. A monotonic
        // age also survives changes to the device's wall clock after the read.
        routingReadAt = requestStartedAt - Math.max(0, requestWallTime - measured.generatedAt);
        routingReadFailed = false;
      } else routingReadFailed = true;
    }
    if (op === "routingUsage") data = { ...latestData, ...data };
    latestData = data;
    form.style.display = "none";
    document.documentElement.classList.remove("locked");
    if (presenceOnly && !focusNext) updatePresence(data);
    else { draw(data); restoreFocus(); }
    readSucceeded = op === "list";
  } catch (e) {
    if (key && key === requestSession && isRead) routingReadFailed = true;
    notice.textContent = e.message;
    if (op === "approve") {
      const row = Array.from(main.querySelectorAll("[data-admin-record]")).find(node => node.dataset.adminRecord === fields.id);
      const message = row?.querySelector("[data-approval-message]");
      if (message) message.textContent = e.message + " Refresh eligibility before retrying.";
    }
  } finally {
    if (key === requestSession && isRead) routingReadPending = false;
    updateRoutingFreshness();
    busy = false;
    activeOperation = "";
    const pending = queuedApproval;
    queuedApproval = null;
    if (pending && readSucceeded && key && pending.session === key)
      await run("approve", pending.fields);
    else if (pending && key)
      $("#notice").textContent = "Approval was not sent because the refresh failed. Refresh and confirm again.";
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  key = $("#key").value;
  form.reset();
  run("unlock");
};
const shortDay = new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "UTC" });

function overviewTable(host, columns) {
  const table = el(host, "table", "", "overviewTable");
  const heading = table.createTHead().insertRow();
  for (const column of columns) el(heading, "th", column).scope = "col";
  return table.createTBody();
}

function overviewSelect(host, id, label, options, selected, onChange) {
  const field = el(host, "div", "", "overviewField");
  el(field, "label", label).htmlFor = id;
  const select = el(field, "select", "");
  select.id = id;
  for (const [value, text] of options) el(select, "option", text).value = value;
  select.value = selected;
  select.onchange = () => onChange(select.value);
}

function drawRideActivity(panel, data, dailyCountsOpen) {
  const heading = el(panel, "div", "", "overviewHeading");
  el(heading, "h2", "Ride activity");
  overviewSelect(heading, "ride-range", "Date range", [[7, "Last 7 days"], [14, "Last 14 days"]], overviewDays, (value) => {
    overviewDays = Number(value);
    draw(data);
  });
  el(panel, "p", "Rides by closing date · Philippine time", "overviewNote");
  const days = data.rideActivity?.slice(-overviewDays);
  if (!days?.length) {
    el(panel, "p", "Ride history is unavailable. Refresh to try again.", "overviewEmpty");
    return;
  }
  const settled = days.reduce((sum, day) => sum + day.settled, 0);
  const cancelled = days.reduce((sum, day) => sum + day.cancelled, 0);
  const legend = el(panel, "div", "", "rideLegend");
  el(legend, "span", settled + " settled", "settled");
  el(legend, "span", cancelled + " cancelled", "cancelled");
  if (!settled && !cancelled) {
    el(panel, "p", "No rides closed in this date range.", "overviewEmpty");
    return;
  }
  const step = Math.max(1, Math.ceil(Math.max(...days.map(day => day.settled + day.cancelled)) / 4));
  const ceiling = step * 4;
  const chart = el(panel, "div", "", "rideChart");
  chart.setAttribute("aria-hidden", "true");
  const axis = el(chart, "div", "", "rideAxis");
  for (let i = 4; i >= 0; i--) el(axis, "span", i * step);
  const plot = el(chart, "div", "", "ridePlot");
  const bars = el(plot, "div", "", "rideBars");
  const labels = el(plot, "div", "", "rideLabels");
  for (const [i, day] of days.entries()) {
    const date = shortDay.format(new Date(day.date));
    const bar = el(bars, "div", "", "rideBar");
    bar.title = date + " · " + day.settled + " settled · " + day.cancelled + " cancelled";
    el(bar, "span", "", "settled").style.height = (day.settled / ceiling * 100) + "%";
    el(bar, "span", "", "cancelled").style.height = (day.cancelled / ceiling * 100) + "%";
    const label = i === 0 || i === days.length - 1 ? date : "";
    el(labels, "span", label);
  }
  const details = el(panel, "details", "", "overviewDaily");
  details.open = dailyCountsOpen;
  el(details, "summary", "View daily counts").id = "daily-counts";
  const body = overviewTable(details, ["Date", "Settled", "Cancelled"]);
  for (const day of days) {
    const row = body.insertRow();
    el(row, "th", shortDay.format(new Date(day.date))).scope = "row";
    el(row, "td", day.settled);
    el(row, "td", day.cancelled);
  }
}

function drawOverview(data, dailyCountsOpen, tableScroll) {
  const dashboard = el(main, "div", "", "adminOverview");
  const trend = el(dashboard, "section", "", "overviewPanel overviewTrend");
  drawRideActivity(trend, data, dailyCountsOpen);

  const queue = el(dashboard, "section", "", "overviewPanel overviewQueue");
  el(queue, "h2", "Review queue");
  const queueBody = overviewTable(queue, ["Queue", "Pending", "Action"]);
  for (const [label, count, target] of [
    ["Driver applications", data.drivers.filter(d => d.check.state === "pending").length, "Drivers"],
    ["Sponsorship requests", data.drivers.filter(d => d.ad?.state === "pending").length, "Sponsored"],
  ]) {
    const row = queueBody.insertRow();
    el(row, "th", label).scope = "row";
    const cell = el(row, "td", "");
    el(cell, "span", count, "queueCount" + (count ? " needsReview" : ""));
    const action = button(el(row, "td", ""), count ? "Review" : "Open", () => selectTab(target));
    action.id = "queue-" + target.toLowerCase();
    action.setAttribute("aria-label", action.textContent + " " + label.toLowerCase());
  }

  const fares = el(dashboard, "section", "", "overviewPanel overviewFares");
  el(fares, "h2", "Test fares & commission");
  const values = el(fares, "dl", "", "fareValues");
  for (const [label, value] of [["Settled test fares", money(data.totals[1])], ["Rate for new rides", data.rate + "%"]]) {
    const item = el(values, "div", "");
    el(item, "dt", label);
    el(item, "dd", value);
  }
  el(fares, "p", data.monetization ? "Real commissions are active. See Revenue for paid transactions." : "All-time test fares. Existing rides keep their booked rate. No money moves.", "overviewNote");
  button(fares, "Change commission rate", () => {
    if(data.monetization)return selectTab("Revenue");
    const x = prompt("Commission for new rides (0–100%)", data.rate);
    if (x !== null && /^\d{1,3}$/.test(x) && +x <= 100)
      run("rate", { rate: +x, rev: data.rev });
  }).id = "commission-rate";

  const recent = el(dashboard, "section", "", "overviewPanel overviewRecent");
  const heading = el(recent, "div", "", "overviewHeading");
  el(heading, "h2", "Recent rides");
  overviewSelect(heading, "recent-status", "Status", [["all", "All statuses"], ["6", "Settled"], ["7", "Cancelled"]], recentStatus, (value) => {
    recentStatus = value;
    draw(data);
  });
  const rows = data.recent.filter(([, state]) => recentStatus === "all" || String(state) === recentStatus);
  el(recent, "p", "Showing " + rows.length + " of " + data.recent.length + " latest closed rides · Philippine time", "overviewNote");
  if (!rows.length) {
    el(recent, "p", data.recent.length ? "No rides match this status." : "No closed rides yet.", "overviewEmpty");
    return;
  }
  const scroll = el(recent, "div", "", "recentScroll");
  scroll.tabIndex = 0;
  scroll.id = "recent-scroll";
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Recent rides table");
  const body = overviewTable(scroll, ["Ride", "Closed", "Status", "Fare", "Fee", "Payment", "Rating"]);
  for (const [id, state, total, fee, method, extra, stars, closedAt] of rows) {
    const row = body.insertRow();
    const settled = state === 6;
    el(row, "th", id).scope = "row";
    el(row, "td", closedAt ? placementTime(closedAt) : "—");
    el(el(row, "td", ""), "span", settled ? "Settled" : "Cancelled", settled ? "rideStatus settled" : "rideStatus cancelled");
    const fare = el(row, "td", settled ? money(total) : "—");
    if (settled && extra) el(fare, "small", "Includes " + money(extra) + " pickup");
    el(row, "td", settled ? money(fee / 100) : "—");
    el(row, "td", settled ? method : "—");
    el(row, "td", settled && stars ? stars + " / 5" : "—");
  }
  scroll.scrollLeft = tableScroll;
}

function selectTab(title) {
  tab = title;
  focusNext = null;
  draw(latestData);
  if (title === "Sponsored" || title === "Routing & usage") run();
  main.querySelector("[aria-current=page]")?.focus({ preventScroll: true });
}

function draw(data) {
  const routingCountsOpen = main.querySelector(".routingBreakdown")?.open === true;
  const routingBudgetOpen = main.querySelector(".routingBudgetDetail")?.open === true,
    routingFocus = main.contains(document.activeElement) ? document.activeElement.dataset.routingFocus : "";
  const dailyCountsOpen = main.querySelector(".overviewDaily")?.open === true;
  const tableScroll = main.querySelector(".recentScroll")?.scrollLeft ?? 0;
  const focusId = document.activeElement?.id;
  const restoreOverviewFocus = tab === "Overview" && focusId && main.contains(document.activeElement);
  main.replaceChildren();
  const toolbar = el(main, "div", "", "adminToolbar");
  if (tab === "Overview") {
    const time = data.generatedAt ? "Updated " + placementTime(data.generatedAt) : "Awaiting report timestamp";
    const status = el(toolbar, "p", "", "adminSync");
    el(status, "span", time);
    el(status, "small", "Refreshes every 15 seconds while open");
  }
  const actions = el(toolbar, "div", "", "adminActions");
  const refresh = button(actions, "Refresh", () => run());
  refresh.id = "refresh";
  refresh.dataset.routingFocus = "refresh";
  button(actions, "Lock", lock).id = "lock";
  button(actions, "Sign out of all portals", () => portalSessions.endAll("admin",key,closeConsole));
  const nav = el(main, "nav", "");
  nav.setAttribute("aria-label", "Admin sections");
  for (const title of [
    "Overview",
    "Accounts",
    "Drivers",
    "Rides",
    "Wallet",
    "Revenue",
    "Sponsored",
    "Routing & usage",
    "Fares & tariffs",
    "Activity",
    "Simulation",
  ]) {
    const item = button(nav, title, () => selectTab(title), tab === title);
    if (tab === title) item.setAttribute("aria-current", "page");
    if (title === "Overview") item.id = "overview-tab";
  }
  if (tab === "Revenue") {
    const host=el(main,"div","","revPanel"), session=key;
    async function request(fields){
      if (!session || session!==key || !host.isConnected) throw Error("Session changed.");
      const res=await fetch("/admin/placements",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session,"X-MW-Browser":"1"},body:JSON.stringify({op:"finance",...fields})});
      const result=await res.json();
      if (key!==session || !host.isConnected) throw Error("Session changed.");
      if(res.status===403)closeConsole();
      if(!res.ok)throw Error(result.error||"Refresh and try again.");
      if(fields.action==="settings") await run("list",{},true);
      return result;
    }
    import("./revenue-ui.js").then(({mount})=>mount(host,request,el,button)).catch(()=>host.textContent="Could not open revenue. Refresh to retry.");
    return;
  }
  if (tab === "Simulation") {
    refresh.hidden = true;
    const host = el(main, "div", "Loading simulation…");
    import("./simulation.js").then(({mount}) => {
      if (host.isConnected && key) mount(host, data.rate, data.tariffPolicies?.active || []);
    }).catch(() => {host.textContent = "Simulation could not load. Reopen this tab to retry.";});
    return;
  }
  const stats = el(main, "div", "", "stats");
  stats.classList.toggle("routingFleetStats", tab === "Routing & usage");
  for (const [label, value, context] of [
    ["Online drivers", data.drivers.filter((d) => d.online).length, data.drivers.length + " driver accounts"],
    ["Active rides", data.active, "Open requests and trips"],
    ["Passengers", data.passengers, "Passenger accounts"],
    ["Settled rides", data.totals[0], "All time"],
    ["Test commission", money(data.totals[2] / 100), "All-time test credits"],
  ]) {
    const item = el(stats, "div", "");
    el(item, "small", label);
    const number = el(item, "b", value);
    el(item, "small", context, "metricContext");
    if (label === "Online drivers") number.dataset.onlineCount = "";
  }
  if (tab === "Overview") {
    drawOverview(data, dailyCountsOpen, tableScroll);
    if (restoreOverviewFocus) document.getElementById(focusId)?.focus({ preventScroll: true });
  } else if (tab === "Fares & tariffs") {
    drawTariff(data);
  } else if (tab === "Routing & usage") {
    drawRouting(data.routingUsage, routingCountsOpen, routingBudgetOpen);
    if (routingFocus) Array.from(main.querySelectorAll("[data-routing-focus]"))
      .find(node => node.dataset.routingFocus === routingFocus)?.focus({preventScroll: true});
  } else if (tab === "Accounts") {
    el(main, "h2", "Account access");
    el(
      main,
      "p",
      "These actions end all sessions for the account. Resolve active rides first.",
    );
    const filter = el(main, "input", "");
    filter.placeholder = "Search name or ID";
    filter.setAttribute("aria-label", "Search accounts");
    const list = el(main, "div", "");
    function render() {
      list.replaceChildren();
      for (const u of data.accounts) {
        if (
          !(u.id + " " + u.name)
            .toLowerCase()
            .includes(filter.value.toLowerCase())
        )
          continue;
        const row = el(list, "section", ""),
          info = el(row, "div", "");
        row.dataset.adminRecord = u.id;
        el(info, "b", u.name + " · " + u.role);
        el(
          info,
          "small",
          u.id.slice(0, 8) + " · " + (u.disabled ? "Disabled" : "Enabled"),
        );
        const actions = u.disabled
          ? [["Enable", "enable"]]
          : [
              ["End sessions", "signOut"],
              ["Disable", "disable"],
            ];
        for (const [label, op] of actions)
          button(row, label, () => {
            const note = prompt("Reason (at least 3 characters)");
            if (note && confirm(label + " · " + u.name + "?"))
              run(op, { id: u.id, rev: u.rev, note });
          });
      }
      if (!list.childElementCount) el(list, "p", "No matching accounts.");
    }
    filter.oninput = render;
    render();
  } else if (tab === "Rides") {
    el(main, "h2", "In progress");
    el(
      main,
      "p",
      "Refreshes every 15 seconds. GPS is visible only to the matched pair.",
    );
    if (!data.rides.length) el(main, "p", "No active rides.");
    for (const t of data.rides) {
      const row = el(main, "section", ""),
        info = el(row, "div", "");
      row.dataset.adminRecord = t.id;
      el(
        info,
        "b",
        t.id.slice(0, 8) +
          " · " +
          [
            "",
            "Requested",
            "Accepted",
            "At pickup",
            "On trip",
            t.offered ? "Receipt pending" : "Payment pending",
          ][t.s],
      );
      el(
        info,
        "small",
        "Passenger " +
          t.p.slice(0, 8) +
          " · Driver " +
          data.drivers.find((d) => d.id === t.d)?.name,
      );
      el(
        info,
        "p",
        money(t.fare) +
          " · " +
          t.method +
          (t.extra
            ? (t.s === 1
                ? " · Awaiting approval for +"
                : " · Includes pickup ") + money(t.extra)
            : ""),
      );
      if (t.s === 1 && Number.isFinite(t.expires)) {
        el(info, "small", t.expires <= Date.now() ? "Expired unaccepted offer · May be cancelled without charge" : "Offer expires · " + placementTime(t.expires));
      }
      if (t.s < 4)
        button(row, "Cancel ride", () => {
          const note = prompt(
            "Reason for cancellation (at least 3 characters)",
          );
          if (note && confirm("Cancel this ride without charge?"))
            run("cancelRide", { id: t.id, rev: t.rev, note });
        });
    }
  } else if (tab === "Wallet") {
    el(main, "h2", "Test credit ledger");
    el(main, "p", "Latest 60 entries · No real money moves.");
    const exportBtn = el(main, "button", "Export fare ledger (CSV)");
    exportBtn.type = "button";
    const exportStatus = el(main, "p", "");
    exportBtn.onclick = async () => {
      exportBtn.disabled = true;
      exportStatus.textContent = "Preparing CSV…";
      try {
        const res = await fetch("/admin/placements", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
          body: JSON.stringify({ op: "ledgerExport" }),
        });
        const payload = await res.json();
        if (!res.ok) throw Error(payload.error || "Export failed.");
        const blob = new Blob([payload.csv || ""], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = "matiwheels-fare-ledger.csv"; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        const s = payload.summary || {};
        exportStatus.textContent = `Exported ${s.total || 0} intent(s) · Settled ${( (s.settledAmountCents || 0) / 100 ).toFixed(2)} PHP · Commission ${( (s.settledCommissionCents || 0) / 100 ).toFixed(2)} PHP`;
      } catch (e) { exportStatus.textContent = e.message; }
      finally { exportBtn.disabled = false; }
    };
    if (!data.wallet.length) el(main, "p", "No test credits recorded.");
    for (const w of data.wallet) {
      const row = el(main, "section", ""),
        info = el(row, "div", "");
      el(
        info,
        "b",
        data.drivers.find((d) => d.id === w.driver)?.name + " · " + w.reason,
      );
      el(
        info,
        "small",
        new Date(w.at).toLocaleString() + " · " + w.event.slice(0, 8),
      );
      el(
        row,
        "aside",
        money(w.delta / 100) + " · Balance " + money(w.balance / 100),
      );
    }
  } else if (tab === "Activity") {
    el(main, "h2", "Latest 60 actions");
    for (const e of data.events) {
      const row = el(main, "section", ""),
        info = el(row, "div", "");
      el(info, "b", e.action + " · " + e.target.slice(0, 8));
      el(
        info,
        "small",
        new Date(e.at).toLocaleString() + " · " + e.actor.slice(0, 8),
      );
      for (const [field, value] of Object.entries(JSON.parse(e.detail)))
        el(info, "small", field + " · " + value);
    }
    if (!data.events.length) el(main, "p", "No admin changes yet.");
  } else {
    if (tab === "Sponsored") {
      const policy = data.discoveryPolicy || {}, limit = policy.maxActivePerVehicle || 5;
      const rules = el(main, "section", "", "sponsorshipPolicy");
      el(rules, "h2", "Fair advertising · Test credits only");
      el(rules, "p", "One Sponsored · Ad card appears below earned recommendations. Eligible sponsors share that space; ratings, earned badges and automatic ride assignment are independent of payment. Exposure and bookings are not guaranteed.");
      el(rules, "p", "At most " + limit + " active placements per vehicle type across Mati City. Review the oldest eligible pending request first. Approval activates 24 hours of shared advertising and deducts ₱25 in test credit; a full queue is never charged. Revoking ends visibility without a refund.");
      const capacities = el(rules, "div", "", "sponsorshipCapacity");
      for (const capacity of data.sponsorshipCapacity || []) {
        const card = el(capacities, "article", "");
        card.dataset.vehicleCapacity = capacity.vehicle;
        el(card, "b", vehicleNames[capacity.vehicle] || "Vehicle");
        el(card, "strong", capacity.activeCount + " / " + capacity.maxActive + " active");
        el(card, "small", capacity.pendingCount + " pending requests");
        el(card, "small", capacity.capacityAvailable ? "Slot available for review" : "New activation paused · Capacity full");
        if (capacity.nextSlotAt) el(card, "small", "Next active expiry · " + placementTime(capacity.nextSlotAt));
      }
      if (!data.sponsorshipCapacity) el(rules, "p", "Refresh to check current advertising capacity before activating a request.");
    }
    if (!data.drivers.length) el(main, "p", "No driver accounts yet.");
    const drivers = tab === "Sponsored" ? data.drivers.slice().sort((a, b) =>
      (a.vehicle || 0) - (b.vehicle || 0) ||
      (a.sponsorship?.queuePosition || Infinity) - (b.sponsorship?.queuePosition || Infinity) ||
      a.name.localeCompare(b.name)) : data.drivers;
    for (const d of drivers) {
      const row = el(main, "section", ""),
        info = el(row, "div", ""),
        c = d.check,
        id = d.id;
      row.dataset.adminRecord = id;
      el(info, "b", d.name + " · " + (d.online ? "Online" : "Offline")).dataset.driverPresence = d.id;
      el(
        info,
        "small",
        id.slice(0, 8) + " · " + money(d.balance / 100) + " credit",
      );
      if (tab === "Sponsored") {
        const ad = d.ad, capacity = d.sponsorship;
        el(info, "small", vehicleNames[d.vehicle] || "Vehicle type unavailable");
        if (ad?.state === "pending") {
          row.classList.add("sponsorshipReview");
          const position = capacity?.queuePosition, eligibility = capacity?.eligibility;
          el(info, "small", position ? "Eligible queue position " + position + " · No test credit deducted" : "Pending eligibility review · No test credit deducted");
          const review = el(info, "div", "", "eligibilityReview");
          review.dataset.eligibilityReview = id;
          el(review, "b", eligibility?.canApprove ? "Ready to approve" : "Resolve before approval");
          if (eligibility) {
            const checks = {
              ...eligibility.checks,
              capacityAvailable: capacity.capacityAvailable,
              firstInQueue: position === 1 ? true : position > 1 ? false : null,
            };
            for (const [code, ok] of Object.entries(checks)) {
              const line = el(review, "p", (ok === true ? "✓ " : ok === false ? "⚠ " : "— ") + eligibilityLabels[code] +
                (ok === null ? " · Not yet eligible" : ok ? " · Passed" : " · Action required"),
                ok === true ? "checkPassed" : ok === false ? "checkBlocked" : "checkWaiting");
              line.dataset.eligibilityCheck = code;
              line.dataset.passed = String(ok);
            }
            if (eligibility.verificationExpires)
              el(review, "small", "Verification expiry · " + placementTime(eligibility.verificationExpires));
            if (eligibility.blockers.includes("verificationCurrent"))
              el(review, "small", "Ask the driver to renew their application if expired. Do not approve invalid verification.");
            if (eligibility.blockers.includes("capacityAvailable"))
              el(review, "small", "Wait for a reserved advertising slot to expire. No test credits deducted.");
            if (eligibility.blockers.includes("noUnfinishedRide")) {
              const ride = data.rides.find(r => r.d === id);
              if (ride) {
                const expired = ride.s === 1 && Number.isFinite(ride.expires) && ride.expires <= Date.now();
                el(review, "small", "Unfinished ride " + ride.id.slice(0,8) + (expired
                  ? " · Expired unaccepted offer" : " · Review its current stage in Rides."));
                if (expired) button(review, "Release expired offer", () => {
                  if (confirm("Release this expired, unaccepted offer? No ride or sponsorship credit will be charged."))
                    run("releaseExpiredOffer", {id:ride.id, rev:ride.rev});
                });
              }
            }
            const seenActions = new Set();
            for (const code of eligibility.blockers) {
              const action = eligibilityActions[code];
              if (!action || seenActions.has(action[1])) continue;
              seenActions.add(action[1]);
              const target = action[1] === "Rides" ? data.rides.find(r => r.d === id)?.id :
                action[1] === "Sponsored" ? drivers.find(r => r.vehicle === d.vehicle && r.sponsorship?.queuePosition === 1)?.id : id;
              button(review, action[0], () => focusAdmin(action[1], target || id));
            }
          } else {
            el(review, "p", "Eligibility details are unavailable. Refresh before approving.");
          }
          el(review, "small", "Offline status does not prevent approval.");
          el(review, "p", "", "approvalMessage").dataset.approvalMessage = "";
          button(review, "Refresh eligibility", () => focusAdmin("Sponsored", id));
        }
        el(
          row,
          "aside",
          !ad
            ? "No placement"
            : ad.state === "active"
              ? "Until " + placementTime(ad.ends)
              : "Pending",
        );
        for (const op of !ad
          ? []
          : ad.state === "active"
            ? ["revoke"]
            : ["approve", "reject"]) {
          const control = button(
            row,
            op,
            () => {
              const question = op === "approve"
                ? "Activate 24 hours of shared advertising for " + d.name + " and deduct ₱25 in test credits? This provides no rating or booking priority."
                : op === "revoke" ? "End the placement for " + d.name + "? Already spent test credits are not refunded."
                : "Reject the pending sponsorship request for " + d.name + "? No test credits will be deducted.";
              if (confirm(question))
                run(op, { id, placement: ad.id });
            },
            op === "approve",
          );
          if (op === "approve") {
            control.dataset.approvePlacement = id;
            control.disabled = capacity?.eligibility?.canApprove !== true;
            control.title = control.disabled ? "Resolve the eligibility checks above, then refresh." : "Approve and activate · ₱25 test credits";
            control.setAttribute("aria-label", control.disabled ? "approve (eligibility blocked)" : "approve");
            if (control.disabled) control.setAttribute("aria-describedby", "eligibility-" + id);
            const review = info.querySelector("[data-eligibility-review]");
            if (review) review.id = "eligibility-" + id;
          }
        }
        continue;
      }
      el(row, "aside", c.state);
      el(
        info,
        "small",
        d.votes
          ? "★ " + d.rating + " · " + d.votes + " reviews"
          : "No ratings yet",
      );
      if (c.state === "approved")
        button(row, "Suspend", () => {
          const note = prompt("Reason for suspension (at least 3 characters)");
          if (note && confirm("Suspend this driver and end any placements?"))
            run("suspend", { id, rev: d.rev, note });
        });
      button(row, "Add test credit", () => {
        const x = prompt("Whole test pesos to add (1–10000)");
        if (
          x &&
          /^\d+$/.test(x) &&
          confirm("Add " + money(x) + " to " + d.name + "?")
        )
          run("credit", { id, rev: d.rev, balance: d.balance, amount: +x });
      });
      if (c.fields) {
        const review = el(row, "details", "");
        el(review, "summary", "Review application · " + c.vehicle.model);
        for (const [name, value] of Object.entries(c.fields))
          el(review, "p", name + " · " + value);
        if (c.state === "pending")
          for (const [label, op] of [
            ["Approve driver", "verify"],
            ["Return for corrections", "correction"],
            ["Reject", "rejectDriver"],
          ]) {
            button(
              review,
              label,
              () => {
                const note =
                  op === "verify" ? "" : prompt("Feedback for the driver");
                if (note !== null && confirm(label + " · " + d.name + "?"))
                  run(op, { id, revision: c.revision, note });
              },
              op === "verify",
            );
          }
      }
    }
  }
}

function completeRoutingRecord(record) {
  return !!record && ["dailyUsed", "dailyLimit", "dailyRemaining", "monthlyUsed", "rollingUsed",
    "externalReserve", "monthlyLimit", "monthlyRemaining", "success", "failures", "cooldownUntil"]
    .every(field => Number.isFinite(record[field]) && record[field] >= 0) && Array.isArray(record.daily);
}
function routingProviderStatus(usage, provider, record) {
  const configured = provider === "tomtom" ? usage.primaryConfigured : usage.fallbackConfigured;
  if (provider === "osrm" && !configured) return {label: "Backup off", tone: "neutral"};
  if (!usage.storageReady) return {label: "Usage storage unavailable", tone: "paused"};
  if (!usage.enabled) return {label: "Paused by operator", tone: "paused"};
  if (!configured) return {label: "Key not configured", tone: "paused"};
  if (!Number.isFinite(usage.generatedAt) || !completeRoutingRecord(record))
    return {label: "Usage unavailable", tone: "neutral"};
  if (!record.dailyRemaining) return {label: "Daily limit reached", tone: "paused"};
  if (!record.monthlyRemaining) return {label: "Monthly safety limit reached", tone: "paused"};
  if (record.cooldownUntil > usage.generatedAt) return {
    label: record.reason === "provider-configuration-required" ?
      (provider === "tomtom" ? "Key needs attention" : "Endpoint needs attention") :
      record.reason === "provider-unavailable" ? "Provider temporarily unavailable" : "Provider cooldown",
    tone: "paused",
  };
  return {label: "Requests allowed", tone: "ready"};
}
function drawRouting(usage, countsOpen = false, budgetOpen = false) {
  const host = el(main, "div", "", "routingDashboard");
  el(host, "h2", "Routing & API usage");
  el(host, "p", "Track route requests and the limits that protect your free allowance.");
  const freshness = el(host, "p", "", "routingFreshness");
  freshness.setAttribute("role", "status");
  if (!usage) {
    el(host, "section", "Usage information is unavailable. Refresh to check routing protection.", "routingAlert");
    updateRoutingFreshness();
    return;
  }
  const measuredAt = Number.isFinite(usage.generatedAt) ? new Date(usage.generatedAt).toLocaleString("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  }) + " PHT" : "Unknown";
  el(host, "small", "Last measured · " + measuredAt, "routingMeasured");
  el(host, "span", usage.fallbackConfigured ? "TomTom primary · OSRM backup configured" :
    "TomTom-only pilot · Backup off", "routingMode");
  if(usage.capacity){
    const panel=el(host,"section","","routingSummary neutral");
    el(panel,"h3","Daily server and map usage");
    el(panel,"small","Resets at 8 AM Philippine time. Estimates sample 1 in 64 requests since rollout. D1 covers core queries only and excludes map and routing work. Check Cloudflare for account totals.");
    for(const {name,used,limit,warning,estimated} of usage.capacity){
      const row=el(panel,"p","",warning?"routingAlert":"");
      const prefix=estimated?"≈ ":"";
      el(row,"strong",name+(warning?" · "+warning+"% threshold reached":""));
      el(row,"span",used==null?" · Awaiting samples":" · "+prefix+used.toLocaleString()+" of "+limit.toLocaleString()+" used · "+prefix+Math.max(0,limit-used).toLocaleString()+" remaining");
    }
  }else if(usage.capacity===null)el(host,"p","Server counters unavailable. Refresh to retry.");
  const primary = usage.providers?.find(item => item.provider === "tomtom"),
    primaryStatus = routingProviderStatus(usage, "tomtom", primary),
    summary = el(host, "section", "", "routingSummary " + primaryStatus.tone);
  const headline = el(summary, "h3", "TomTom · " + primaryStatus.label);
  headline.dataset.routingStatus = "TomTom · " + primaryStatus.label;
  el(summary, "p", !usage.storageReady ? "Usage storage is unavailable. New provider requests stop until accounting is restored." :
    !usage.enabled ? "Routing has been paused by the operator." :
      "Automatic budget protection is on. New requests stop at the daily, monthly or rolling 31-day limit.");
  el(summary, "small", "Requests allowed means the key is configured and no app limit or cooldown is blocking it. Each new route still depends on TomTom and a fresh driver GPS reading.");
  el(host, "p", "Requests are route calculations, traffic refreshes and reroutes — one ride can use several. Driver and passenger maps share each route.", "routingBudgetNote");
  for (const alert of usage.alerts || []) {
    const notice = el(host, "div", (alert.provider === "tomtom" ? "TomTom" : "OSRM") + " · " + alert.message,
      "routingAlert " + (alert.level === "notice" ? "notice" : "warning"));
    notice.setAttribute("role", "status");
  }
  const cards = el(host, "div", "", "routingProviders");
  const providerList = ["tomtom", "osrm"];
  if (usage.orsConfigured) providerList.push("ors");
  if (usage.geoapifyConfigured) providerList.push("geoapify");
  if (usage.valhallaConfigured) providerList.push("valhalla");
  for (const provider of providerList) {
    const record = usage.providers?.find(item => item.provider === provider);
    const configured = provider === "tomtom" ? usage.primaryConfigured : provider === "osrm" ? usage.fallbackConfigured : usage[provider + "Configured"];
    const name = { tomtom: "TomTom", osrm: "OSRM", ors: "OpenRouteService", geoapify: "Geoapify", valhalla: "Valhalla" }[provider] || provider;
    const card = el(cards, "section", "", "routingProvider");
    card.dataset.routingProvider = provider;
    const heading = el(card, "div", "", "routingProviderHeading");
    el(heading, "h3", name);
    el(heading, "small", provider === "tomtom" ? "Primary · Traffic-aware routes" : provider === "osrm" ? "Backup · No live traffic" : "Free commercial · No live traffic");
    const state = routingProviderStatus(usage, provider, record),
      badge = el(card, "span", state.label, "routingBadge " + state.tone);
    badge.dataset.routingStatus = state.label;
    if (!configured) el(card, "p", provider === "tomtom" ?
      "Routing activates after the private API key is configured and verified in production." :
      "OSRM is not active in this pilot. If TomTom is paused, new routes wait; an existing route is used only while it remains valid.");
    if (provider === "osrm" && !configured) {
      el(card, "small", "A free endpoint with confirmed commercial permission is required before a backup can be enabled.");
      if (completeRoutingRecord(record) && (record.monthlyUsed || record.rollingUsed))
        el(card, "small", record.monthlyUsed.toLocaleString("en-PH") + " previous requests this month. No new OSRM requests are enabled.");
      continue;
    }
    if (!completeRoutingRecord(record)) continue;
    const number = value => Math.max(0, Number(value) || 0).toLocaleString("en-PH");
    function meter(label, used, limit, remainder, className, explanation) {
      const group = el(card, "div", "", "routingMeter " + className);
      el(group, "small", label);
      el(group, "b", number(remainder) + " requests");
      el(group, "small", explanation || "remaining in this allowance");
      const progress = el(group, "progress", "");
      progress.max = Math.max(1, limit || 0);
      progress.value = Math.max(0, Math.min(used || 0, progress.max));
      progress.setAttribute("aria-label", name + " " + label);
      el(group, "small", number(used) + " / " + number(limit) + " reserved");
    }
    const availableToday = Math.min(record.dailyRemaining, record.monthlyRemaining);
    meter("Available today", record.dailyUsed, record.dailyLimit, availableToday, "routingToday",
      "within both the daily and monthly safety allowances");
    const dayAt = Date.parse(usage.day + "T00:00:00Z");
    if (Number.isFinite(dayAt)) el(card, "small", "Daily count resets " + placementTime(dayAt + 86400000) +
      ". Other limits still apply.", "routingBudgetNote");
    if (record.dailyLimit > 0 && record.dailyUsed / record.dailyLimit >= .75 && record.dailyRemaining > 0)
      el(card, "p", "Today's daily limit is nearly reached. New requests pause when the remaining allowance runs out.", "routingBudgetNote");
    meter("Monthly & 31-day safety", Math.max(record.monthlyUsed, record.rollingUsed) + record.externalReserve,
      record.monthlyLimit, record.monthlyRemaining, "routingMonth");
    const budget = el(card, "details", "", "routingBudgetDetail");
    budget.open = budgetOpen;
    const budgetChoice = el(budget, "summary", "How this allowance is counted");
    budgetChoice.dataset.routingFocus = "budget-" + provider;
    el(budget, "p", "Uses the larger of this calendar month's requests or the last 31 days, plus any reserve for other apps. The monthly reset does not clear the 31-day limit.");
    const detail = el(budget, "div", "", "routingNumbers");
    el(detail, "span", number(record.monthlyUsed) + " this calendar month");
    el(detail, "span", number(record.rollingUsed) + " in the last 31 days");
    if (record.externalReserve) el(detail, "span", number(record.externalReserve) + " reserved for other apps");
    el(detail, "span", number(record.success) + " successful · " + number(record.failures) + " failed this month");
    if (record.cooldownUntil > usage.generatedAt)
      el(card, "small", "Next provider attempt after " + placementTime(record.cooldownUntil), "routingCooldown");
    if (provider === "tomtom" && record.reason === "provider-configuration-required")
      el(card, "p", "TomTom rejected the key or its API access. Check the account and encrypted key settings before the next attempt.", "routingBudgetNote");
  }
  if (usage.storageReady) {
    const history = el(host, "section", "", "routingHistory");
    const heading = el(history, "div", "", "routingHistoryHeading");
    el(heading, "h3", "TomTom daily requests");
    const label = el(heading, "label", "Show ");
    const choice = el(label, "select", "");
    choice.setAttribute("aria-label", "Usage history range");
    choice.dataset.routingFocus = "history-range";
    for (const days of [7, 14, 31]) {
      const option = el(choice, "option", days + " days");
      option.value = String(days);
    }
    choice.value = String(routingDays);
    const chartHost = el(history, "div", "", "routingChart");
    const breakdown = el(history, "details", "", "routingBreakdown");
    breakdown.open = countsOpen;
    el(breakdown, "summary", "View daily counts").dataset.routingFocus = "daily-counts";
    const table = el(breakdown, "table", "");
    const plot = () => {
      chartHost.replaceChildren();
      table.replaceChildren();
      const record = usage.providers?.find(item => item.provider === "tomtom");
      const dayAt = Date.parse(usage.day + "T00:00:00Z");
      if (!completeRoutingRecord(record) || !Number.isFinite(dayAt)) { el(chartHost, "p", "History unavailable."); return; }
      const points = Array.from({length: routingDays}, (_, index) => {
        const date = new Date(dayAt - (routingDays - index - 1) * 86400000).toISOString().slice(0, 10);
        return { date, used: 0, failures: 0, ...record.daily.find(item => item.date === date) };
      });
      const ceiling = Math.max(1, record.dailyLimit, ...points.map(point => point.used));
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 700 160");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "TomTom requests for the last " + routingDays + " days. Dates are UTC; the dotted line is the daily safety limit.");
      const shape = (tag, attrs, text) => {
        const node = document.createElementNS(svg.namespaceURI, tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        if (text !== undefined) node.textContent = text;
        svg.append(node);
        return node;
      };
      const scale = el(chartHost, "div", "", "routingChartScale");
      el(scale, "span", "0–" + ceiling.toLocaleString("en-PH") + " requests");
      el(scale, "span", "Daily limit · " + record.dailyLimit.toLocaleString("en-PH"));
      const left = 6, width = 688, top = 8, height = 144, gap = width / routingDays;
      const limitY = top + height * (1 - record.dailyLimit / ceiling);
      shape("line", {x1:left, x2:left + width, y1:limitY, y2:limitY, class:"routingChartLimit", "vector-effect":"non-scaling-stroke"});
      shape("line", {x1:left, x2:left + width, y1:top + height, y2:top + height, class:"routingChartAxis", "vector-effect":"non-scaling-stroke"});
      points.forEach((point, index) => {
        const barHeight = height * point.used / ceiling;
        const attrs = {x:left + index * gap + 3, y:top + height - barHeight,
          width:Math.max(2, gap - 6), height:barHeight, rx:3};
        const bar = shape("rect", {...attrs, class:"routingChartBar"});
        const title = document.createElementNS(svg.namespaceURI, "title");
        title.textContent = point.date + " · " + point.used + " requests · " + point.failures + " failed";
        bar.append(title);
        if (point.failures) shape("rect", {...attrs, height:height * point.failures / ceiling,
          y:top + height - height * point.failures / ceiling, class:"routingChartFailure"});
      });
      chartHost.append(svg);
      const dates = el(chartHost, "div", "", "routingChartDates");
      for (const point of [points[0], points[Math.floor(points.length / 2)], points.at(-1)]) {
        const label = el(dates, "time", new Date(point.date + "T00:00:00Z").toLocaleDateString("en-PH", {
          timeZone:"UTC", month:"short", day:"numeric",
        }));
        label.dateTime = point.date;
      }
      if (!points.some(point => point.used)) el(chartHost, "p", "No TomTom requests recorded in this period.", "routingEmpty");
      const head = el(table, "thead", ""), row = el(head, "tr", "");
      for (const text of ["Date · UTC", "Requests", "Failed"]) el(row, "th", text).scope = "col";
      const body = el(table, "tbody", "");
      for (const point of points.slice().reverse()) {
        const tr = el(body, "tr", "");
        for (const value of [point.date, point.used, point.failures]) el(tr, "td", value);
      }
    };
    choice.onchange = () => { routingDays = Number(choice.value); plot(); };
    plot();
    el(history, "small", "Dates use UTC. Green: reserved requests · Orange: failed attempts · Dotted line: daily safety limit. Failures are included in the total.");
  }
  const notes = el(host, "section", "", "routingNotes");
  el(notes, "h3", "How the allowance is protected");
  el(notes, "p", "Alerts appear at 50%, 75% and 90% of the protected monthly budget. Requests stop when any daily, monthly or rolling limit is reached. Driver movement and route freshness control refreshes; passenger map updates reuse the same route.");
  el(notes, "p", "These are MatiWheels-measured requests, including uncertain attempts. Other applications and TomTom keys may use the same account allowance. TomTom account analytics update daily and can differ from these counters.");
  el(notes, "p", "Keep the TomTom account on Freemium and Cloudflare on Free. Their account limits remain authoritative. Budget changes and provider setup are managed in the deployment settings.");
  el(notes, "p", "Failed attempts and timeouts count toward the safety limit. MatiWheels does not buy credits or upgrade a plan automatically.");
  for (const [label, href] of [["TomTom account & analytics", "https://my.tomtom.com/"],
    ["TomTom free allowances", "https://docs.tomtom.com/pricing"]]) {
    const link = el(notes, "a", label);
    link.href = href; link.target = "_blank"; link.rel = "noopener noreferrer";
  }
  updateRoutingFreshness();
}

function drawTariff(data) {
  const workspace = el(main, "div", "", "tariffWorkspace");
  el(workspace, "h2", "Fares & tariffs");
  el(workspace, "p", "Approved tariffs apply to new bookings for the selected vehicle.", "tariffHelp");
  if (data.tariffPolicies) drawTariffManagement(workspace, data);
  const reference = el(workspace, "details", "", "tariffReference");
  el(reference, "summary", "Reference calculator & pilot policy");
  reference.open = !data.tariffPolicies;
  const panel = el(reference, "section", "", "tariffSimulator");
  const fields = el(panel, "div", "", "tariffFields");
  function field(id, label, value, step, min, max, change) {
    const wrap = el(fields, "div", "", "tariffField");
    const caption = el(wrap, "label", label);
    caption.htmlFor = id;
    const input = el(wrap, "input", "");
    Object.assign(input, {id, type:"number", inputMode:"decimal", min, max, step, value});
    input.addEventListener("input", () => {change(input.value); render();});
    return input;
  }
  const fuel = field("tariffFuel", "Fuel price (₱ per liter)", tariffFuel, "0.01", "50", "200", value => tariffFuel = value);
  const km = field("tariffDistance", "Trip distance (km)", tariffDistance, "0.001", "0.001", "500", value => tariffDistance = value);
  const result = el(panel, "div", "", "tariffResult");
  result.setAttribute("role", "status");
  result.setAttribute("aria-live", "polite");
  function render() {
    result.replaceChildren();
    const cents = /^\d+(?:\.\d{1,2})?$/.test(fuel.value) ? Math.round(Number(fuel.value)*100) : NaN;
    const meters = /^\d+(?:\.\d{1,3})?$/.test(km.value) ? Math.round(Number(km.value)*1000) : NaN;
    const q = globalThis.MWTariffPreview.quote(cents, meters);
    if (!q) {
      el(result, "p", "Enter a fuel price from ₱50 to ₱200 and a valid trip distance. Outside these tiers, review the official tariff before quoting.");
      return;
    }
    el(result, "small", "Tier " + q.tier + " · Estimated fare");
    el(result, "strong", "₱" + (q.fareCents/100).toFixed(2), "tariffTotal");
    for (const [label, amount] of [
      ["First 3 km", q.baseCents],
      ["Additional " + (q.extraMeters/1000).toLocaleString("en-PH") + " km", q.extraCents],
      ["Rate per additional km", q.perKmCents],
    ]) {
      const row = el(result, "div", "", "tariffLine");
      el(row, "span", label);
      el(row, "b", "₱" + (amount/100).toFixed(2));
    }
  }
  render();
  el(reference, "p", "Fractional kilometers are prorated for this simulation only. No pickup fee, surge, commission, or discounts are added.");
  el(reference, "h3", "Fuel price matrix");
  const table = el(reference, "table", "", "tariffMatrix");
  const thead = el(table, "thead", "");
  const hr = el(thead, "tr", "");
  for (const label of ["Tier", "Fuel per liter", "First 3 km", "Extra / km"]) el(hr, "th", label).scope = "col";
  const tbody = el(table, "tbody", "");
  globalThis.MWTariffPreview.tiers.forEach(([lo, hi, base, extra], index) => {
    const row = el(tbody, "tr", "");
    for (const value of [String(index+1), (lo/100).toFixed(2)+"–"+(hi/100).toFixed(2), money(base/100), money(extra/100)]) el(row, "td", value);
  });
  el(reference, "h3", "Favorite-driver pilot policy");
  const policy = data.favoritePolicy;
  if (policy) {
    const summary = el(reference, "section", "", "tariffPolicy");
    for (const [label, value] of [["Favorites per passenger", policy.maxFavorites], ["Nearby pickup radius (approx.)", policy.pickupRadiusKm+" km"], ["Time to accept", policy.responseSeconds+" seconds"], ["Favorite fee", "None"]]) {
      const cell = el(summary, "div", "");
      el(cell, "small", label); el(cell, "b", value);
    }
  }
  el(reference, "p", "This example preview uses per-trip, prorated distance. Approved rules apply to new pilot bookings only; existing rides keep their confirmed fares. No live payments or unauthorized surcharges are enabled.");
}

function drawTariffManagement(workspace, data) {
  const names = vehicleNames, policies = data.tariffPolicies;
  function rates(p){
    return "Base "+money(p.baseCents/100)+" including "+p.includedMeters/1000+" km · "+
      money(p.perKmCents/100)+"/km"+(p.thresholdMeters<200000?" up to "+p.thresholdMeters/1000+" km, then "+money(p.laterKmCents/100)+"/km":"")+
      " · "+money(p.minuteCents/100)+"/min · Per ride";
  }
  const status=el(workspace,"div","","tariffCurrent");
  status.setAttribute("aria-label", "Current fares by vehicle");
  for(const [vehicle,name] of names.entries()){
    const item=el(status,"article","","tariffVehicle");
    el(item,"h3",name);
    const active=policies.active.find(x=>x.vehicle===vehicle);
    el(item,"b",active?.model==="road"?rates(active):active?"Approved tariff · ₱"+(active.fuelCents/100).toFixed(2)+"/L":"Existing test fare");
    if(active?.model==="road") el(item,"small",active.authority);
    else if (active) {
      const distanceRule = { prorate: "Exact distance", "started-km": "Started km", "completed-km": "Completed km" };
      el(item, "small", (active.basis === "passenger" ? "Per passenger" : "Per ride") + " · " + distanceRule[active.rounding]);
      el(item, "small", active.authority);
      el(item,"small",active.fuelSource);
      if(vehicle===2 && policies.usePilot){
        const q=globalThis.MWTariffPreview.quote(active.fuelCents,3000);
        if(q)el(item,"small","Tier "+q.tier+" · "+money(q.baseCents/100)+" first 3 km · "+money(q.perKmCents/100)+"/km after");
        el(item,"small",active.automatic?"Automatic · DOE weekly reports":active.sourceWeek?"Initial reference · Automatic updates enabled":"Manual correction · Automatic updates resume with a newer report");
        if(active.sourceWeek && Date.now()-Date.parse(active.sourceWeek+"T00:00:00+08:00")>=14*86400000)
          el(item,"small","Reference is at least two weeks old. Keeping the last verified price.");
      }
    }
  }
  const panel = el(workspace, "section", "", "tariffManagement");
  const heading = el(panel, "div", "", "tariffManagementHeading");
  el(heading, "h3", "Prepare a tariff update");
  el(heading, "p", "Save a draft for review before changing booking prices.", "tariffHelp");

  function field(host, label, id, tag, options) {
    const wrap = el(host, "div", "", "tariffField");
    el(wrap, "label", label).htmlFor = id;
    const input = el(wrap, tag, "");
    input.id = id;
    if (options) for (const [value, text] of options) el(input, "option", text).value = value;
    return input;
  }
  const road=el(workspace,"section","","tariffManagement");
  workspace.insertBefore(road,panel);
  el(road,"h3","Car and motorcycle rates");
  el(road,"p","Billed once per ride using road distance and estimated minutes. Approval applies immediately to new quotes.", "tariffHelp");
  const grid=el(road,"div","","tariffFieldGrid");
  const kind=field(grid,"Vehicle","roadVehicle","select",[["","Choose vehicle"],["0","Car"],["1","Motorcycle"]]);
  function number(label,id,value=""){
    const input=field(grid,label,id,"input");
    Object.assign(input,{type:"number",min:"0",step:"0.01",value});
    return input;
  }
  const base=number("Base (₱)","roadBase"), included=number("Included km","roadIncluded","0"),
    km=number("Additional ₱/km","roadKm"), minute=number("₱/minute","roadMinute","0"),
    limit=number("Optional rate change at total km","roadLimit"), later=number("₱/km after change","roadLater"),
    source=field(grid,"Verified rate reference and date","roadSource","input"),
    distance=number("Preview km","roadDistance","5"), duration=number("Preview minutes","roadMinutes","15");
  const total=el(road,"p","","tariffDraftTotal");
  function roadConfig(){
    return {model:"road",vehicle:kind.value===""?null:Number(kind.value),baseCents:cents(base.value),
      includedMeters:included.value===""?null:Math.round(Number(included.value)*1000),perKmCents:cents(km.value),
      thresholdMeters:limit.value?Math.round(Number(limit.value)*1000):200000,
      laterKmCents:limit.value?cents(later.value):cents(km.value),minuteCents:cents(minute.value),
      authority:source.value.trim(),effectiveAt:0,rev:data.rev};
  }
  function previewRoad(){
    later.disabled=!limit.value;
    const p=roadConfig(), q=globalThis.MWTariffPreview.roadQuote(p,Math.round(Number(distance.value)*1000),Number(duration.value));
    total.textContent=q?money(q.fareCents/100)+" · "+rates(p):"Enter complete rates and a valid sample trip.";
    return q;
  }
  kind.addEventListener("change",()=>{
    const p=policies.active.find(x=>x.model==="road"&&String(x.vehicle)===kind.value);
    base.value=p?p.baseCents/100:""; included.value=p?p.includedMeters/1000:0;
    km.value=p?p.perKmCents/100:""; minute.value=p?p.minuteCents/100:0;
    limit.value=p&&p.thresholdMeters<200000?p.thresholdMeters/1000:"";
    later.value=limit.value?p.laterKmCents/100:""; source.value=p?.authority||"";
    previewRoad();
  });
  grid.addEventListener("input",previewRoad);
  previewRoad();
  button(road,"Save road rates for review",()=>{
    const p=roadConfig();
    if(!previewRoad()||p.authority.length<5)return alert("Check rates and enter the verified source.");
    run("tariffDraft",p);
  },true);
  const rules = el(panel, "div", "", "tariffRules");
  el(rules, "h4", "Fare rules");
  const ruleFields = el(rules, "div", "", "tariffFieldGrid");
  const vehicle = field(ruleFields, "Authorized vehicle", "policyVehicle", "select",
    [["", "Choose vehicle"], ...(policies.usePilot?[["2",names[2]]]:names.map((name,i)=>[String(i),name]))]);
  const fuel = field(ruleFields, "Verified fuel price (₱/L)", "policyFuel", "input");
  Object.assign(fuel, { type: "number", min: "0.01", max: "1000", step: "0.01", inputMode: "decimal" });
  const basis = field(ruleFields, "Charge per", "policyBasis", "select",
    [["", "Choose charging basis"], ["trip", "Entire ride"], ["passenger", "Each passenger"]]);
  const rounding = field(ruleFields, "Additional distance", "policyRounding", "select",
    [["", "Choose official rule"], ["prorate", "Exact distance (prorated)"], ["started-km", "Each started kilometer"], ["completed-km", "Each completed kilometer"]]);

  const preview = el(panel, "div", "", "tariffPreview");
  el(preview, "h4", "Draft fare preview");
  const result = el(preview, "div", "", "tariffDraftResult");
  result.setAttribute("aria-live", "polite");
  result.setAttribute("aria-atomic", "true");
  const sampleFields = el(preview, "div", "", "tariffFieldGrid tariffSampleFields");
  const sample = field(sampleFields, "Preview distance (km)", "policyDistance", "input");
  Object.assign(sample, { type: "number", value: "5", min: "0.001", step: "0.001", inputMode: "decimal" });
  const riders = field(sampleFields, "Preview passengers", "policyRiders", "input");
  Object.assign(riders, { type: "number", value: "1", min: "1", max: "4", step: "1", inputMode: "numeric" });

  const references = el(panel, "div", "", "tariffReferences");
  el(references, "h4", "Approval details");
  const referenceFields = el(references, "div", "", "tariffFieldGrid");
  const authority = field(referenceFields, "Official ordinance / tariff reference", "policyAuthority", "input");
  authority.maxLength = 240;
  const fuelSource = field(referenceFields, "Verified fuel-price reference and date", "policySource", "input");
  fuelSource.maxLength = 240;
  const effective = field(referenceFields, "Effective date & time (Philippines)", "policyEffective", "input");
  effective.type = "datetime-local";
  const effectiveHelp = el(effective.parentElement, "small", "Leave blank to apply immediately after approval.");
  effectiveHelp.id = "policyEffectiveHelp";
  effective.setAttribute("aria-describedby", effectiveHelp.id);

  const editor = el(panel, "details", "", "tariffEditor");
  el(editor, "summary", "Edit official rate table");
  el(editor, "p", "Use eight consecutive fuel-price tiers from the official tariff. The base fare covers the first 3 km.", "tariffHelp");
  const rateTable=el(editor,"div","","tariffEditorGrid"), inputs=[];
  for(const [index,row] of globalThis.MWTariffPreview.tiers.entries()){
    const card=el(rateTable,"div","","tariffTier");
    el(card,"b","Tier "+(index+1));
    inputs.push(row.map((value,i)=>{
      const wrap=el(card,"div","","tariffField"), lab=el(wrap,"label",["Fuel from (₱/L)","Fuel to (₱/L)","First 3 km (₱)","Extra per km (₱)"][i]);
      const input=el(wrap,"input","");input.id="policyTier"+index+"-"+i;lab.htmlFor=input.id;
      Object.assign(input,{type:"number",step:"0.01",min:"0",max:"1000",value:(value/100).toFixed(2),inputMode:"decimal"});
      input.addEventListener("input",()=>update());
      return input;
    }));
  }
  vehicle.addEventListener("change",()=>{
    const active=policies.active.find(p=>String(p.vehicle)===vehicle.value);
    const rows=active?.matrix??globalThis.MWTariffPreview.tiers;
    rows.forEach((r,i)=>r.forEach((x,j)=>inputs[i][j].value=(x/100).toFixed(2)));
    if(policies.usePilot){
      basis.disabled=rounding.disabled=true;
      for(const input of inputs.flat())input.readOnly=true;
    }
    if(active&&active.model!=="road"){fuel.value=(active.fuelCents/100).toFixed(2);basis.value=active.basis;rounding.value=active.rounding;authority.value=active.authority;fuelSource.value=active.fuelSource}
    update();
  });
  function cents(value){return /^\d+(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):null}
  function config(){return {vehicle:vehicle.value===""?null:Number(vehicle.value),fuelCents:cents(fuel.value),basis:basis.value,rounding:rounding.value,authority:authority.value.trim(),fuelSource:fuelSource.value.trim(),effectiveAt:effective.value?Date.parse(effective.value+":00+08:00"):0,matrix:inputs.map(row=>row.map(input=>cents(input.value))),rev:data.rev}}
  function update(){
    const c=config(),q=globalThis.MWTariffPreview.quote(c.fuelCents,Math.round(Number(sample.value)*1000),{basis:c.basis||"trip",rounding:c.rounding||"prorate",riders:Number(riders.value),matrix:c.matrix});
    result.replaceChildren();
    if (!q) {
      const guidance = globalThis.MWTariffPreview.validMatrix(c.matrix)
        ? "Enter a fuel price within the rate table and a valid trip distance and passenger count."
        : "Check the rate table for invalid prices, gaps, or overlapping tiers.";
      el(result, "p", guidance, "tariffHelp");
      return;
    }
    el(result, "strong", "₱" + (q.fareCents / 100).toFixed(2), "tariffDraftTotal");
    el(result, "small", "Fuel tier " + q.tier + " · " + (c.basis === "passenger" ? riders.value + " passenger(s)" : "Entire ride"));
    const amounts = el(result, "dl", "", "tariffBreakdown");
    const multiplier = c.basis === "passenger" ? Number(riders.value) : 1;
    for (const [label, amount] of [["First 3 km", q.baseCents * multiplier], ["Additional distance", q.extraCents * multiplier]]) {
      const line = el(amounts, "div", "");
      el(line, "dt", label);
      el(line, "dd", "₱" + (amount / 100).toFixed(2));
    }
  }
  for(const input of [vehicle,fuel,basis,rounding,sample,riders])input.addEventListener("input",update);
  update();
  const actions = el(panel, "div", "", "tariffDraftActions");
  button(actions,"Save draft for review",()=>{
    const c=config();
    if(c.vehicle===null||!c.basis||!c.rounding||!c.authority||!c.fuelSource||!globalThis.MWTariffPreview.quote(c.fuelCents,3000,{matrix:c.matrix}))return alert("Complete the official details and check the eight fuel tiers for gaps or overlaps.");
    run("tariffDraft",c);
  },true);
  const queue = el(workspace, "section", "", "tariffRecords");
  const queueHeading = el(queue, "div", "", "tariffRecordHeading");
  el(queueHeading, "h3", "Awaiting approval");
  el(queueHeading, "span", policies.drafts.length, "tariffCount");
  if(!policies.drafts.length)el(queue,"p","No tariff drafts.", "tariffHelp");
  for(const draft of policies.drafts){
    const row=el(queue,"article","","tariffRecord");
    const desc=el(row,"div","");
    if(policies.usePilot&&draft.vehicle!==2&&draft.model!=="road"){
      el(desc,"p",names[draft.vehicle]+" · Old fuel draft. Prepare road rates instead.");continue;
    }
    if(draft.model==="road"){
      el(desc,"b",names[draft.vehicle]+" · "+rates(draft));
      el(desc,"p",draft.authority);
      button(row,"Approve road rates",()=>{
        if(confirm("Apply authorized rates to new "+names[draft.vehicle]+" rides? "+rates(draft)))
          run("tariffApprove",{id:draft.version,rev:data.rev,attest:true});
      },true);
      continue;
    }
    el(desc,"b",names[draft.vehicle]+" · ₱"+(draft.fuelCents/100).toFixed(2)+"/L");
    el(desc,"p",draft.authority+" · "+draft.fuelSource+" · "+draft.basis+" · "+draft.rounding);
    el(desc,"small",draft.effectiveAt?new Date(draft.effectiveAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})+" PHT":"Immediate upon approval");
    const review=el(desc,"details","","tariffReview");el(review,"summary","Review full rate table");
    for(const [i,[lo,hi,base,extra]] of (draft.matrix??globalThis.MWTariffPreview.tiers).entries())
      el(review,"p","Tier "+(i+1)+" · ₱"+(lo/100).toFixed(2)+"–₱"+(hi/100).toFixed(2)+"/L · First 3 km "+money(base/100)+" · Extra "+money(extra/100)+"/km");
    button(row,"Approve tariff",()=>{
      if(confirm("I confirm that this tariff, fuel reference, vehicle category, charging basis, rounding and effective date are authorized. Apply it to new pilot bookings?"))run("tariffApprove",{id:draft.version,rev:data.rev,attest:true});
    },true);
  }
  const history = el(workspace, "details", "", "tariffHistory");
  el(history, "summary", "Approved & scheduled versions (" + policies.history.length + ")");
  if(!policies.history.length)el(history,"p","No approved tariffs yet. Existing pilot fares remain unchanged.", "tariffHelp");
  for(const item of policies.history){
    const row=el(history,"article","","tariffRecord");
    el(row,"b",names[item.vehicle]+" · "+(item.status==="scheduled"?"Scheduled":"Approved"));
    if(item.model==="road"){
      el(row,"small",rates(item)+" · "+item.authority+" · "+new Date(item.effectiveAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})+" PHT");
      continue;
    }
    el(row,"small","₱"+(item.fuelCents/100).toFixed(2)+"/L · "+new Date(item.effectiveAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})+" PHT");
    el(row,"small",item.authority);
    const review=el(row,"details","","tariffReview");el(review,"summary","View approved rate table");
    for(const [i,[lo,hi,base,extra]] of (item.matrix??globalThis.MWTariffPreview.tiers).entries())
      el(review,"p","Tier "+(i+1)+" · ₱"+(lo/100).toFixed(2)+"–₱"+(hi/100).toFixed(2)+"/L · First 3 km "+money(base/100)+" · Extra "+money(extra/100)+"/km");
  }
}

portalSessions.watch("admin",()=>key,()=>{
  key="";
  main.replaceChildren();
  location.reload();
});
key=portalSessions.read("admin");
if (key) run();
addEventListener("pageshow",event=>{if(event.persisted)refreshVisible()});
