const $ = (s) => document.querySelector(s),
  main = $("main"),
  form = $("form");
let key = "",
  tab = "Overview",
  busy = false,
  timer;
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
function lock() {
  if (key)
    fetch("/admin/placements", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ op: "lock" }),
      keepalive: true,
    }).catch(() => {});
  key = "";
  location.reload();
}
function refreshVisible() {
  if (!key || document.hidden || form.style.display !== "none") return;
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
async function run(op = "list", fields = {}, presenceOnly = false) {
  if (busy) return;
  busy = true;
  $("#notice").textContent = "";
  try {
    const res = await fetch("/admin/placements", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ op, ...fields }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 403) {
        key = "";
        main.replaceChildren();
        form.style.display = "flex";
        document.documentElement.classList.add("locked");
      }
      throw Error(data.error);
    }
    if (op === "unlock") {
      key = data.token;
      clearTimeout(timer);
      timer = setTimeout(lock, 595000);
      busy = false;
      return await run();
    }
    form.style.display = "none";
    document.documentElement.classList.remove("locked");
    if (presenceOnly) updatePresence(data);
    else draw(data);
  } catch (e) {
    $("#notice").textContent = e.message;
  } finally {
    busy = false;
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  key = $("#key").value;
  form.reset();
  run("unlock");
};
function draw(data) {
  main.replaceChildren();
  button(main, "Lock", lock).id = "lock";
  button(main, "Refresh", () => run());
  const stats = el(main, "div", "", "stats");
  for (const [label, value] of [
    ["Online drivers", data.drivers.filter((d) => d.online).length],
    ["Passengers", data.passengers],
    ["Active rides", data.active],
    ["Settled", data.totals[0]],
    ["Test commission", money(data.totals[2] / 100)],
  ]) {
    const item = el(stats, "div", "");
    el(item, "small", label);
    const number = el(item, "b", value);
    if (label === "Online drivers") number.dataset.onlineCount = "";
  }
  const nav = el(main, "nav", "");
  for (const title of [
    "Overview",
    "Accounts",
    "Drivers",
    "Rides",
    "Wallet",
    "Sponsored",
    "Activity",
  ])
    button(
      nav,
      title,
      () => {
        tab = title;
        draw(data);
      },
      tab === title,
    );
  if (tab === "Overview") {
    const pending = data.drivers.filter(
      (d) => d.check.state === "pending",
    ).length;
    const ads = data.drivers.filter((d) => d.ad?.state === "pending").length;
    el(main, "h2", "Review queue");
    const box = el(main, "section", "");
    button(
      box,
      pending + " driver applications",
      () => {
        tab = "Drivers";
        draw(data);
      },
      pending > 0,
    );
    button(
      box,
      ads + " sponsorship requests",
      () => {
        tab = "Sponsored";
        draw(data);
      },
      ads > 0,
    );
    el(main, "h2", "Test fares · " + money(data.totals[1]));
    el(
      main,
      "p",
      "Commission applies to new requests. Existing rides keep their booked rate. No money moves.",
    );
    button(main, "Change rate · " + data.rate + "%", () => {
      const x = prompt("Commission for new rides (0–100%)", data.rate);
      if (x !== null && /^\d{1,3}$/.test(x) && +x <= 100)
        run("rate", { rate: +x, rev: data.rev });
    });
    el(main, "h2", "Recent rides");
    if (!data.recent.length) el(main, "p", "No closed rides yet.");
    for (const [id, state, total, fee, method, extra, stars] of data.recent)
      el(
        main,
        "section",
        id +
          " · " +
          (state === 6
            ? "Settled · " +
              money(total) +
              " · Fee " +
              money(fee / 100) +
              " · " +
              method +
              (extra ? " · Includes pickup " + money(extra) : "") +
              (stars ? " · ★ " + stars : "")
            : "Cancelled"),
      );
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
          const position = capacity?.queuePosition;
          el(info, "small", position ? "Queue position " + position + " · No test credit deducted" : "Pending eligibility review · No test credit deducted");
          if (capacity?.capacityAvailable === false) el(info, "small", "Waiting for an advertising slot. Keep this request pending.");
          else if (position > 1) el(info, "small", "An earlier eligible request must be reviewed first.");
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
            control.disabled = !capacity?.capacityAvailable || capacity.queuePosition !== 1;
            control.title = control.disabled ? "A slot and the oldest eligible queue position are required. Refresh if availability changed." : "Approve and activate · ₱25 test credits";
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
