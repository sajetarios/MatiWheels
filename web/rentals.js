// Use the current portal session and keep rental requests separate from live rides.
function openRentals(tab = "browse") {
  // Keep the website selection inside the rental intent across portal switches.
  const pick = /^browse\.([a-f0-9]{32})\.(\d{4}-\d\d-\d\d)\.(\d{4}-\d\d-\d\d)$/.exec(
    typeof rentalIntent === "string" ? rentalIntent : ""
  );
  let selected = tab === "browse" && pick ? pick[1] : "";
  const body = sheet("Car rentals");
  $("sheet").dataset.page = "rentals";
  const root = part(body, "div", "rentals");
  let data,
    loading = false;
  const dialog = $("sheet");
  const session = token;
  let epoch = 0,
    polling = false,
    refreshResults;
  const active = () => root.isConnected && dialog.open && token === session;
  // Only poll an open rental sheet. Ignore late responses after a write,
  // account switch, navigation or close. Never overwrite a schedule draft.
  async function sync() {
    if (!active()) return stop();
    if (
      document.hidden ||
      loading ||
      polling ||
      !data ||
      root.querySelector("form")
    )
      return;
    const version = epoch;
    polling = true;
    try {
      const next = await fleetAPI("rentals", { action: "list" });
      if (!active() || version !== epoch) return;
      root.querySelector(".syncWarning")?.remove();
      const hostChanged = JSON.stringify(next.host)!==JSON.stringify(data.host);
      const changed = hostChanged || (tab==="owner" && JSON.stringify(next.bookings)!==JSON.stringify(data.bookings)) ||
        next.today !== data.today ||
        JSON.stringify(tab === "bookings" ? next.bookings : next.cars) !==
          JSON.stringify(tab === "bookings" ? data.bookings : data.cars);
      data = next;
      if (!changed) return;
      if (refreshResults) return refreshResults();
      const top = dialog.scrollTop;
      const drafts = new Map(
        Array.from(root.querySelectorAll("[data-request]"), (el) => [
          el.dataset.request,
          el.value,
        ]),
      );
      const focused = document.activeElement?.dataset.request;
      render();
      for (const el of root.querySelectorAll("[data-request]")) {
        el.value = drafts.get(el.dataset.request) || "";
        if (el.dataset.request === focused) el.focus({ preventScroll: true });
      }
      dialog.scrollTop = top;
    } catch {
      if (
        active() &&
        version === epoch &&
        !root.querySelector(".syncWarning")
      ) {
        const warning = part(
          root,
          "small",
          "syncWarning",
          "Connection interrupted. Dates may be outdated. Retrying…",
        );
        warning.setAttribute("role", "status");
        root.prepend(warning);
      }
    } finally {
      polling = false;
    }
  }
  const timer = setInterval(sync, 15000);
  function stop() {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", sync);
    dialog.removeEventListener("close", stop);
  }
  document.addEventListener("visibilitychange", sync);
  dialog.addEventListener("close", stop);
  const money = (n) => "₱" + n.toLocaleString("en-PH");
  const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000 + 1;
  const fmt = (s) =>
    new Date(s).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  const span = ([a, b]) => (a === b ? fmt(a) : fmt(a) + " – " + fmt(b));
  const quote = (a, b, rate) =>
    days(a, b) +
    " day" +
    (a === b ? "" : "s") +
    " · " +
    money(days(a, b) * rate);
  const button = (box, label, fn, primary = false) => {
    const el = add(box, label, () => {
      if (!loading) fn();
    });
    el.type = "button";
    if (primary) el.className = "primary";
    return el;
  };
  function input(box, name, type, value = "", props = {}) {
    const label = part(box, "label", "", name);
    const el = part(label, "input", "");
    Object.assign(el, { type, value, required: true, ...props });
    return el;
  }
  const note = (box, msg) => part(box, "small", "", msg);
  const card = () => part(root, "div", "journey");
  async function run(next, action = "list", fields = {}) {
    if (loading) return;
    if (!active()) return;
    epoch++;
    loading = true;
    root.querySelector("[role=alert]")?.remove();
    root.setAttribute("aria-busy", "true");
    try {
      if (action !== "list") await fleetAPI("rentals", { action, ...fields });
      if (!active()) return;
      tab = next;
      data = null;
      root.replaceChildren();
      note(root, "Checking availability…");
      data = await fleetAPI("rentals", { action: "list" });
      if (tab==="home") tab=data.host || data.cars.some(c=>c.mine) ? "owner" : "browse";
      if (active()) render();
    } catch (e) {
      if (!active()) return;
      const msg = part(root, "p", "", e.message);
      msg.setAttribute("role", "alert");
      button(msg, "Refresh", () => run(tab));
      msg.scrollIntoView({ block: "nearest" });
    } finally {
      loading = false;
      root.removeAttribute("aria-busy");
    }
  }
  function render() {
    refreshResults = null;
    root.replaceChildren();
    $("sheet").scrollTop = 0;
    const nav = part(root, "div", "rnav");
    for (const [key, title] of [
      ["browse", "Find a car"],
      ["bookings", "Bookings"],
      ["owner", "My fleet"],
    ])
      button(nav, title, () => run(key), tab === key);
    note(
      root,
      "Mati City · Both dates count toward the daily rate. No payment is collected.",
    );
    if (tab === "owner") {
      const h=data.host;
      const summary=card();
      part(summary,"small","eyebrow",h ? h.kind==="company" ? "COMPANY" : "INDIVIDUAL OWNER" : "RENTAL OWNER");
      part(summary,"h3","",h?.name || "List your car or fleet");
      const pending=data.bookings.filter(b=>b.hosting && b.state==="pending" && b.start>=data.today).length;
      if(h) note(summary,h.area+" · "+h.description);
      if(h?.state==="approved"){
        const cars=data.cars.filter(c=>c.mine);
        note(summary,"Approved · "+cars.filter(c=>c.published).length+" published · "+cars.filter(c=>!c.published).length+" paused");
        button(summary,"+ Add car",()=>edit(),true);
      } else {
        note(summary,({pending:"Pending Super Admin review. Your cars stay hidden until approved.",rejected:"Application declined. Check your details and resubmit.",suspended:"Listing access suspended. Contact MatiWheels support."})[h?.state] || "Companies and individual owners need Super Admin approval before listing cars.");
      }
      if(h) button(summary,"Booking requests ("+pending+")",()=>run("bookings"));
      if(h?.state!=="suspended")button(summary,h?"Edit public profile":"Apply as an owner",application,!h);
      for (const c of data.cars.filter((c) => c.mine)) {
        const box = describe(c);
        note(box, h?.state!=="approved" ? "Hidden until approval" : c.published ? "Published" : "Paused");
        button(box, "Edit availability", () => edit(c));
        if(h?.state==="approved" || c.published) button(box, c.published ? "Pause listing" : "Publish again", () =>
          run(tab, "visibility", {
            id: c.id,
            revision: c.revision,
            publish: !c.published,
          }),
        );
      }
      note(
        root,
        "Check Bookings to respond to requests. Pausing keeps confirmed reservations.",
      );
    } else if (tab === "bookings") {
      if (!data.bookings.length)
        add(
          card(),
          "No requests yet. Your rentals and requests for your cars will appear here.",
        );
      for (const b of data.bookings) {
        const box = card();
        const state =
          b.state === "pending" && b.start < data.today
            ? "expired"
            : b.state === "confirmed" && b.end < data.today
              ? "completed"
              : b.state;
        part(
          box,
          "small",
          "eyebrow",
          (b.hosting ? "Hosting" : "Renting") + " · " + state,
        );
        part(box, "h3", "", b.model);
        add(
          box,
          span([b.start, b.end]) + " · " + quote(b.start, b.end, b.rate),
        );
        note(
          box,
          b.area + " · " + (b.hosting ? "Renter" : "Owner") + " " + b.partner,
        );
        if (state === "unavailable")
          note(
            box,
            "This request is on hold until the dates are available again.",
          );
        if (b.meeting) add(box, "Pickup · " + b.meeting);
        if (b.hosting && state === "pending") {
          const meeting = input(
            box,
            "Public meeting point and pickup time",
            "text",
            "",
            {
              maxLength: 160,
              minLength: 2,
              placeholder: "e.g. Baywalk entrance, 9 AM",
            },
          );
          meeting.dataset.request = b.id;
          note(
            box,
            "Only the confirmed renter sees these instructions. Leave out private details.",
          );
          button(
            box,
            "Confirm reservation",
            () =>
              meeting.reportValidity() &&
              run(tab, "confirm", { id: b.id, meeting: meeting.value }),
            true,
          );
          button(box, "Decline", () => run(tab, "decline", { id: b.id }));
        } else if (
          !b.hosting &&
          ["pending", "unavailable", "confirmed"].includes(state) &&
          b.start >= data.today
        ) {
          button(
            box,
            "Cancel " + (state === "confirmed" ? "reservation" : "request"),
            () =>
              confirm("Cancel this booking?") &&
              run(tab, "cancel", { id: b.id }),
          );
        }
      }
    } else {
      if(!data.host) button(root,"List your car or company",()=>run("owner"));
      const filter = card(),
        dates = part(filter, "div", "rdates");
      const start = input(dates, "First day", "date", data.today, {
        min: data.today,
      });
      const end = input(dates, "Last day", "date", data.today, {
        min: data.today,
      });
      if (selected) {
        start.value = pick[2];
        end.value = pick[3];
        end.min = start.value;
      }
      const results = part(root, "div", "");
      const company=input(filter,"Company, car or area","search","",{required:false,placeholder:"Search rentals"});
      company.oninput=()=>{ selected=""; search(); };
      function search() {
        results.replaceChildren();
        const a = start.value,
          b = end.value;
        if (!a || !b || a < data.today || a > b)
          return note(results, "Choose valid rental dates.");
        const term=company.value.trim().toLowerCase();
        const matches=c=>!c.mine && [c.hostName,c.model,c.area,c.gearbox].join(" ").toLowerCase().includes(term);
        if (selected) {
          add(results, "Your website selection");
          button(results, "Show all cars", () => { selected=""; search(); });
        }
        const available = data.cars.filter(
          (c) =>
            (!selected || c.id===selected) && matches(c) &&
            c.windows.some(([x, y]) => x <= a && b <= y) &&
            !c.busy.some(([x, y]) => x <= b && y >= a),
        );
        if (selected && !available.length)
          return note(results, "This car is unavailable for these dates or this account. Choose other dates or show all cars.");
        for (const c of available) {
          const box = describe(c, results);
          add(box, quote(a, b, c.rate));
          button(
            box,
            "Request reservation",
            () =>
              run("bookings", "request", {
                id: c.id,
                revision: c.revision,
                start: a,
                end: b,
              }),
            true,
          );
          note(box, "The owner must confirm your request.");
        }
        if (!results.children.length) {
          add(results, "No cars available for these dates.");
          for (const c of data.cars.filter(matches))
            describe(c, results);
          button(results, "Manage rentals", () => run("owner"), true);
        }
      }
      start.onchange = () => {
        end.min = start.value;
        if (end.value < start.value) end.value = start.value;
        search();
      };
      refreshResults = () => {
        start.min = data.today;
        end.min = start.value > data.today ? start.value : data.today;
        search();
      };
      end.onchange = search;
      search();
    }
  }
  function describe(c, parent = root) {
    const box = part(parent, "div", "journey");
    part(box, "small", "eyebrow", money(c.rate) + " / day");
    part(box, "h3", "", c.model);
    if(c.hostName) part(box,"strong","rentalBrand",c.hostName);
    if(!c.mine && c.hostDescription) note(box,c.hostDescription);
    add(box, c.area + " · " + c.seats + " seats · " + c.gearbox);
    note(box, "Schedule · " + c.windows.map(span).join(", "));
    if (c.busy.length) note(box, "Reserved · " + c.busy.map(span).join(", "));
    return box;
  }
  function application(){
    epoch++;
    root.replaceChildren();
    dialog.scrollTop=0;
    button(root,"← My fleet",()=>run("owner"));
    const h=data.host, form=part(root,"form","journey");
    part(form,"h3","",h?"Edit public profile":"Rental owner application");
    const kind=part(part(form,"label","","Owner type"),"select","");
    kind.add(new Option("Company","company"));
    kind.add(new Option("Individual","individual"));
    kind.value=h?.kind || "company";
    const name=input(form,"Company or public owner name","text",h?.name||"",{minLength:2,maxLength:60});
    const area=input(form,"Service area","text",h?.area||"",{minLength:2,maxLength:60});
    const description=input(form,"Short description","text",h?.description||"",{minLength:2,maxLength:200});
    note(form,"Use a public name. Leave out private addresses, IDs and personal contact details. Changes require another review and hide your cars until approved.");
    const label=part(form,"label","publicConsent");
    const consent=part(label,"input","");
    consent.type="checkbox";consent.required=true;
    part(label,"span","","Show this profile and my published cars, pickup areas and daily rates on the public website and in the app after approval.");
    const send=part(form,"button","primary","Submit for review");
    send.type="submit";
    form.onsubmit=e=>{
      e.preventDefault();
      run("owner","apply",{kind:kind.value,name:name.value,area:area.value,description:description.value,publicConsent:consent.checked,revision:h?.revision||0});
    };
  }
  function edit(c) {
    epoch++;
    root.replaceChildren();
    $("sheet").scrollTop = 0;
    button(root, "← Back", () => run(tab));
    const form = part(root, "form", "journey");
    part(form, "h3", "", c ? c.model : "List your car");
    let model, area, seats, rate, gearbox;
    if (!c) {
      note(
        form,
        "Visible on the public website and in the app. List only cars you have permission to rent. Omit plate numbers and private addresses.",
      );
      model = input(form, "Make, model and year", "text", "", {
        placeholder: "Toyota Vios 2024",
        maxLength: 60,
        minLength: 2,
      });
      area = input(form, "Pickup area", "text", "", {
        placeholder: "Dahican, Mati",
        maxLength: 60,
        minLength: 2,
      });
      const label = part(form, "label", "", "Transmission");
      gearbox = part(label, "select", "");
      for (const name of ["Automatic", "Manual"])
        gearbox.add(new Option(name, name));
      seats = input(form, "Seats", "number", 5, { min: 2, max: 15 });
      rate = input(form, "Daily rate (₱)", "number", "", {
        min: 1,
        max: 100000,
      });
    }
    part(form, "h3", "", "Available dates");
    note(form, "Add ranges in order. Keep confirmed dates in your schedule.");
    const ranges = part(form, "div", "");
    function range([a, b]) {
      const row = part(ranges, "div", "");
      const pair = part(row, "div", "rdates");
      const first = input(pair, "From", "date", a);
      const last = input(pair, "Through", "date", b, { min: a });
      first.onchange = () => {
        last.min = first.value;
        if (last.value < first.value) last.value = first.value;
      };
      button(row, "Remove range", () => row.remove());
    }
    for (const r of c?.windows || [[data.today, data.today]]) range(r);
    button(form, "+ Add dates", () => {
      if (ranges.children.length < 12) range(["", ""]);
    });
    const submit = part(
      form,
      "button",
      "primary",
      c ? "Save schedule" : "Publish car",
    );
    submit.type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      const windows = Array.from(ranges.children, (row) =>
        Array.from(row.querySelectorAll("input"), (el) => el.value),
      );
      run("owner", "save", {
        windows,
        ...(c
          ? { id: c.id, revision: c.revision }
          : {
              model: model.value,
              area: area.value,
              seats: +seats.value,
              rate: +rate.value,
              gearbox: gearbox.value,
            }),
      });
    };
  }
  run(tab);
}
