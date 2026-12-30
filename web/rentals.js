function rentalPrice(days, rate, info = {}, mode = "Self-drive") {
  // Lowest price for an exact combination of 30, 7 and 1 day blocks.
  let base = days * rate;
  const week = Math.min(rate * 7, info.weekly || Infinity);
  for (let months = 0; months <= (info.monthly ? Math.floor(days / 30) : 0); months++) {
    const rest = days - months * 30;
    base = Math.min(base, months * (info.monthly || 0) + Math.floor(rest / 7) * week + (rest % 7) * rate);
  }
  const fees = (info.extra || 0) + (mode === "With driver" ? days * (info.driverFee || 0) : 0);
  const deposit = info.deposit || 0;
  return {days, base, fees, deposit, total:base + fees, due:base + fees + deposit};
}
// Use the current portal session and keep rental requests separate from live rides.
function openRentals(tab = "browse", alert = null) {
  // Keep the website selection inside the rental intent across portal switches.
  const pick = /^browse\.([a-f0-9]{32})\.(\d{4}-\d\d-\d\d)\.(\d{4}-\d\d-\d\d)(?:\.(\d\d:\d\d)\.(\d\d:\d\d)\.(driver|self))?$/.exec(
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
      document.hidden || navigator.onLine === false ||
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
  const timer = setInterval(sync, 8000);
  // iOS shrinks the visual viewport while leaving the dialog at full height.
  function fitKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport || viewport.scale !== 1 || !active()) return;
    const field = document.activeElement;
    const bottom = viewport.offsetTop + viewport.height;
    const overlap = Math.max(0, dialog.getBoundingClientRect().bottom - bottom);
    root.style.setProperty("--rental-keyboard", overlap+"px");
    if (!overlap || !root.contains(field) || !field.matches("form textarea,form input")) return;
    const rect = field.getBoundingClientRect();
    if (rect.bottom > bottom - 18)
      dialog.scrollTop += Math.min(rect.bottom - bottom + 18, Math.max(0,rect.top - viewport.offsetTop - 12));
  }
  window.visualViewport?.addEventListener("resize", fitKeyboard);
  root.addEventListener("focusin",fitKeyboard);
  function stop() {
    window.visualViewport?.removeEventListener("resize",fitKeyboard);
    root.removeEventListener("focusin",fitKeyboard);
    clearInterval(timer);
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("online", sync);
    window.removeEventListener("mwPushSync", sync);
    dialog.removeEventListener("close", stop);
  }
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("online", sync);
  window.addEventListener("mwPushSync", sync);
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
  // A visual range picker shares the native date inputs and the existing
  // availability search. Dates are calendar-day strings, never local instants.
  function rentalCalendar(box, start, end, today) {
    const calendar = part(box, "section", "mw-rental-calendar");
    calendar.setAttribute("aria-label", "Rental date range");
    part(calendar, "h3", "", "Select trip dates");
    const nav = part(calendar, "div", "mw-cal-nav");
    const prev = button(nav, "‹", () => shift(-1));
    prev.setAttribute("aria-label", "Previous month");
    const month = part(nav, "strong", "");
    month.setAttribute("aria-live", "polite");
    const next = button(nav, "›", () => shift(1));
    next.setAttribute("aria-label", "Next month");
    const grid = part(calendar, "div", "mw-cal-grid");
    const footer = part(calendar, "small", "", "");
    footer.setAttribute("aria-live", "polite");
    const formatter = new Intl.DateTimeFormat("en-PH", {month:"long",year:"numeric",timeZone:"UTC"});
    const dayLabel = new Intl.DateTimeFormat("en-PH", {dateStyle:"full",timeZone:"UTC"});
    const parse = s => new Date(s + "T00:00:00Z");
    let focus = parse(start.value || today);
    focus.setUTCDate(1);
    let choosingEnd = false, drawn = "";
    function shift(n) { focus.setUTCMonth(focus.getUTCMonth()+n); render(); }
    function render() {
      const key = [focus.toISOString(), today, start.value, end.value, choosingEnd].join("|");
      if(key===drawn)return;
      drawn=key;
      month.textContent = formatter.format(focus);
      const floor = today.slice(0,7);
      prev.disabled = focus.toISOString().slice(0,7) <= floor;
      grid.replaceChildren();
      for (const day of ["Su","Mo","Tu","We","Th","Fr","Sa"]) part(grid,"span","mw-cal-weekday",day);
      const offset = focus.getUTCDay(), year = focus.getUTCFullYear(), m = focus.getUTCMonth();
      for(let i=0;i<offset;i++) part(grid,"span","mw-cal-blank");
      const total = new Date(Date.UTC(year,m+1,0)).getUTCDate();
      for(let d=1;d<=total;d++) {
        const date = new Date(Date.UTC(year,m,d)), key = date.toISOString().slice(0,10);
        const cell = button(grid,String(d),() => {
          if(!choosingEnd || key<start.value) {
            start.value=key; end.value=key; choosingEnd=true;
            start.dispatchEvent(new Event("change",{bubbles:true}));
          } else {
            end.value=key; choosingEnd=false;
            end.dispatchEvent(new Event("change",{bubbles:true}));
          }
          render();
          grid.querySelector('[data-date="'+key+'"]')?.focus();
        });
        cell.dataset.date=key;
        cell.disabled=key<today;
        cell.setAttribute("aria-label",dayLabel.format(date));
        cell.setAttribute("aria-pressed",String(key===start.value||key===end.value));
        if(key>=start.value&&key<=end.value)cell.classList.add("mw-cal-range");
      }
      footer.textContent=choosingEnd ? "Choose your return date." : "Choose your pickup date, then return date.";
    }
    function sync(currentToday) {
      today=currentToday||today;
      if (start.value && !Number.isNaN(parse(start.value).getTime()) &&
          (focus.toISOString().slice(0,7) < today.slice(0,7))) focus=parse(today.slice(0,7)+"-01");
      render();
    }
    render();
    return sync;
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
      if (action==='confirm') view='confirmed';
      if (action==='apply' || action==='save') view='overview';
      tab = next;
      data = null;
      root.replaceChildren();
      note(root, "Checking availability…");
      data = await fleetAPI("rentals", { action: "list" });
      if (tab==="home") tab=data.host || data.cars.some(c=>c.mine) ? "owner" : "browse";
      if (active()) {
        if(alert?.kind==="rentalListing") view="fleet";
        render();
        if(alert){
          const target=Array.from(root.querySelectorAll("[data-rental-id]")).find(el=>el.dataset.rentalId===alert.target);
          if(target){
            target.tabIndex=-1;
            target.focus({preventScroll:true});
            target.scrollIntoView({block:"nearest"});
          } else if(alert.kind==="rental"){
            const message=part(root,"p","rentalBrand","This reservation is no longer in the current list.");
            root.prepend(message);
          }
          alert=null;
        }
        if (action === "pricing") {
          const status = part(root, "p", "rentalBrand", "Pricing saved for new requests.");
          status.setAttribute("role", "status");
          root.prepend(status);
        }
      }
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
  let view = 'overview', chosenDay = '';
  const group = b => {
    if (b.end < data.today || (b.state === 'pending' && b.start < data.today)) return 'history';
    if (b.state === 'confirmed') return 'confirmed';
    return ['pending','unavailable'].includes(b.state) ? 'requests' : 'history';
  };
  function dashboard() {
    const mine = data.cars.filter(c => c.mine);
    const hosted = data.bookings.filter(b => b.hosting);
    const count = key => hosted.filter(b => group(b) === key).length;
    if (!data.host && !mine.length) { view='overview'; return; }
    const head = card();
    part(head, 'small', 'eyebrow', 'RENTAL OWNER');
    part(head, 'h3', '', data.host?.name || 'Owner dashboard');
    note(head, mine.filter(c=>c.published && data.host?.state==='approved').length + ' public cars · ' + count('requests') + ' requests · ' + count('confirmed') + ' confirmed');
    const earned=hosted.filter(b=>b.state==="confirmed" && b.end<data.today).reduce((n,b)=>n+(b.terms?.total??days(b.start,b.end)*b.rate),0);
    note(head,"Completed rental value · "+money(earned)+" excluding deposits. Based on loaded bookings, not collected payments.");
    const tools = part(head, 'div', '');
    tools.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(126px,100%),1fr));gap:8px;margin-top:12px';
    for (const [key, title] of [['overview','Overview'],['fleet','Fleet listings'],['calendar','Availability'],['requests','Requests'],['confirmed','Confirmed'],['history','History'],['profile','Business profile']]) {
      const item = button(tools, title, () => {view=key;render();}, key===view);
      item.setAttribute('aria-pressed', String(key===view));
      item.style.cssText='min-width:0;white-space:normal;height:auto;min-height:44px;padding:8px';
    }
    if (view !== 'calendar') return;
    const box = card();
    if (!chosenDay || chosenDay<data.today) chosenDay=data.today;
    const day = input(box, 'Availability calendar', 'date', chosenDay, {min:data.today});
    day.onchange = () => {if(day.value && day.reportValidity()){chosenDay=day.value;render();}};
    if (!mine.length) note(box, 'Add a car to see its schedule.');
    for (const car of mine) {
      const row=card();
      const contains = ([a,b]) => a<=chosenDay && chosenDay<=b;
      const status = car.busy.some(contains) ? 'Reserved' : data.host?.state!=='approved' ? 'Hidden' : !car.published ? 'Paused' : car.windows.some(contains) ? 'Available' : 'Outside schedule';
      part(row,'h3','',car.model);
      add(row,fmt(chosenDay)+' · '+status);
      note(row,'Schedule · '+car.windows.map(span).join(', '));
      if(car.busy.length) note(row,'Reserved · '+car.busy.map(span).join(', '));
      if(data.host?.state==='approved') button(row,'Edit availability',()=>edit(car));
    }
  }
  function render() {
    refreshResults = null;
    root.replaceChildren();
    $("sheet").scrollTop = 0;
    const ownerMode=tab==='owner';
    const onboarding=ownerMode && !data.cars.some(c=>c.mine) && !data.bookings.some(b=>b.hosting);
    if(onboarding) view='overview';
    const filtered=ownerMode && ['requests','confirmed','history'].includes(view);
    if ($('heading')) $('heading').textContent=onboarding && !data.host ? 'Rental owner registration' : ownerMode?'Rental owner dashboard':'Car rentals';
    const nav = part(root, "div", "rnav");
    for (const [key, title] of [
      ["browse", "Find a car"],
      ["bookings", "Bookings"],
      ["owner", "My fleet"],
    ])
      button(nav, title, () => {view='overview';run(key);}, tab === key);
    if(!ownerMode) note(
      root,
      "Mati City · Both dates count toward the daily rate. No payment is collected.",
    );
    if(ownerMode && !onboarding) dashboard();
    if(ownerMode && view==='calendar') return;
    if (ownerMode && !filtered) {
      const h=data.host;
      const summary=card();
      part(summary,"small","eyebrow",h ? h.kind==="company" ? "COMPANY" : "INDIVIDUAL OWNER" : "RENTAL OWNER");
      part(summary,"h3","",h?.name || "List your car or fleet");
      const pending=data.bookings.filter(b=>b.hosting && b.state==="pending" && b.start>=data.today).length;
      if(h) note(summary,h.area+" · "+h.description);
      if(onboarding && h?.state!=='suspended') {
        const approved=h?.state==='approved';
        const step=part(summary,'strong','rentalBrand',approved?'3 of 3 · Add your first car':h?.state==='pending'?'2 of 3 · Under review':'1 of 3 · Public profile');
        step.setAttribute('role','status');
        if(approved) note(summary,'Your profile is approved. Prepare vehicle photos, pricing and available dates. Your car goes public after vehicle approval.');
      }
      if(h?.state==="approved"){
        const cars=data.cars.filter(c=>c.mine);
        if(!onboarding) note(summary,"Approved · "+cars.filter(c=>c.published).length+" published · "+cars.filter(c=>!c.published).length+" paused");
        button(summary,onboarding?"+ Add your first car":"+ Add car",()=>edit(),true);
      } else {
        note(summary,({pending:"Application received. Check back here for Super Admin approval before adding a car.",rejected:"Application declined. Check your details and resubmit.",suspended:"Listing access suspended. Contact MatiWheels support."})[h?.state] || "Companies and individual owners need Super Admin approval before listing cars.");
      }
      if(h && !onboarding) button(summary,"Booking requests ("+pending+")",()=>{view="requests";render();});
      if(h?.state!=="suspended")button(summary,h?"Edit public profile":"Apply as an owner",application,!h);
      if(onboarding) {
        if(h?.state==='pending') button(summary,'Check status',()=>run('owner'));
        return;
      }
      if(view==='profile') return;
      if(view==='overview' && h && data.cars.some(c=>c.mine)) {
        const upcoming=data.bookings.filter(b=>b.hosting && group(b)==='confirmed').sort((a,b)=>a.start.localeCompare(b.start));
        if(upcoming.length) {
          const next=card();
          part(next,'h3','','Next reservation');
          add(next,upcoming[0].model+' · '+span([upcoming[0].start,upcoming[0].end]));
          button(next,'View confirmed',()=>{view='confirmed';render();});
        }
      }
      for (const c of data.cars.filter((c) => c.mine)) {
        const box = describe(c);
        box.dataset.rentalId=c.id;
        note(box, c.review && c.review!=="approved" ? "Vehicle · "+c.review : h?.state!=="approved" ? "Hidden until approval" : c.published ? "Published" : "Paused");
        if (h?.state === "approved" && !["suspended", "rejected"].includes(c.review))
          button(box, "Edit pricing", () => editPricing(c));
        button(box, "Edit availability", () => edit(c));
        if((!c.review||c.review==="approved") && (h?.state==="approved" || c.published)) button(box, c.published ? "Pause listing" : "Publish again", () =>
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
    } else if (tab === "bookings" || filtered) {
      const bookings=filtered ? data.bookings.filter(b=>b.hosting && group(b)===view) : data.bookings;
      if (!bookings.length)
        add(
          card(),
          filtered ? "No matching reservations." : "No requests yet. Your rentals and requests for your cars will appear here.",
        );
      for (const b of bookings) {
        const box = card();
        box.dataset.rentalId=b.id;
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
          span([b.start, b.end]) + " · " + (b.terms ? money(b.terms.total)+" rental · "+money(b.terms.deposit)+" deposit" : quote(b.start, b.end, b.rate)),
        );
        note(
          box,
          b.area + " · " + (b.hosting ? "Renter" : "Owner") + " " + b.partner,
        );
        if(b.terms) note(box,b.terms.mode+" · Pickup "+b.terms.pickup+" · Return "+b.terms.drop+" PHT · Total "+money(b.terms.due));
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
      const calendarSync=rentalCalendar(filter,start,end,data.today);
      const times=part(filter,"div","rdates");
      const pickup=input(times,"Pickup · PHT","time",pick?.[4]||"09:00");
      const drop=input(times,"Return · PHT","time",pick?.[5]||"17:00");
      pickup.onchange=drop.onchange=search;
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
          const options=part(part(box,"label","","Rental option"),"select","");
          const v=c.info||{};
          for(const x of v.mode==="Both"?["Self-drive","With driver"]:[v.mode||"Self-drive"])options.add(new Option(x,x));
          if(selected && v.mode==="Both" && pick?.[6]==="driver")options.value="With driver";
          const cost=part(box,"div","");
          const review=part(box,"div","");
          options.onchange=()=>{
            review.replaceChildren();
            const t=rentalPrice(days(a,b),c.rate,v,options.value);
            cost.textContent=t.days+" day(s) · "+money(t.base)+" + "+money(t.fees)+" fees + "+money(t.deposit)+" deposit · Total "+money(t.due);
          };
          options.onchange();
          button(box,"Request reservation",()=>{
            review.replaceChildren();
            const from=pickup.value,to=drop.value;
            if(!from||!to||Date.parse(a+"T"+from+":00+08:00")<=Date.now()||(a===b&&from>=to)||days(a,b)>366)
              return note(review,"Choose a future pickup and later return within 366 days.");
            part(review,"h3","","Review reservation");
            add(review,c.model+" · "+options.value+" · "+c.area+" · "+a+" "+from+" → "+b+" "+to+" PHT");
            note(review,cost.textContent);
            button(review,"Send request",()=>run("bookings","request",{id:c.id,revision:c.revision,start:a,end:b,pickup:from,drop:to,mode:options.value}),true);
            review.scrollIntoView({block:"nearest"});
          },true);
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
        calendarSync(data.today);
        search();
      };
      refreshResults = () => {
        start.min = data.today;
        end.min = start.value > data.today ? start.value : data.today;
        calendarSync(data.today);
        search();
      };
      end.onchange = () => { calendarSync(data.today); search(); };
      search();
    }
  }
  // Keep selected and typed features in the same plain-text field used by
  // the directory, so older listings and custom equipment stay readable.
  const equipment = [
    ["Air conditioning", "M12 2v20M4 7l16 10M4 17L20 7M9 4l3 3 3-3M9 20l3-3 3 3"],
    ["Bluetooth", "M5 6l13 11-6 5V2l6 5L5 18"],
    ["Leather seats", "M5 3h4v10h10v4H5zM7 17v4m10-4v4"],
    ["Folding seats", "M3 4l6 11h11v4H7L2 7M14 3l6 6m-6 0h6V3"],
    ["Sunroof", "M2 17h20M4 13l4-4h8l4 4M12 2v3M4 4l2 2m14-2-2 2"],
    ["USB charging", "M9 2v6m6-6v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5"],
    ["Reverse camera", "M3 6h13v12H3zM16 10l5-3v10l-5-3"],
    ["4×4", "M5 5h14M5 19h14M12 5v14M4 2v6m16-6v6M4 16v6m16-6v6"],
    ["Power steering", "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 11h18M12 11v10"],
    ["Power seats", "M4 3v14h16M14 2l-4 7h5l-2 5 7-8h-6z"],
    ["220V outlet", "M4 3h16v18H4zM9 8v3m6-3v3m-3 4v1"],
    ["5 doors", "M4 20V9l6-6h10v17zM4 11h16M15 15h2"]
  ];
  function featureList(text) {
    const unique = new Map();
    for (const item of text.split(/[,;\n]/)) {
      const value = item.trim();
      if (value) unique.set(value.toLowerCase(), value);
    }
    return [...unique.values()];
  }
  function icon(parent, d) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    const path = document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",d || "M4 12l5 5L20 6");
    svg.append(path);
    parent.prepend(svg);
  }
  function showEquipment(box, text) {
    const list = part(box,"ul","equipmentList");
    for (const value of featureList(text)) {
      const match = equipment.find(([name])=>name.toLowerCase()===value.toLowerCase());
      icon(part(list,"li","",value),match?.[1]);
    }
  }
  function textArea(group, title, placeholder, limit, rows = 3) {
    const box = part(group,"div","listingText");
    const label = part(box,"label","",title);
    const field = part(label,"textarea","");
    Object.assign(field,{placeholder,rows,maxLength:limit,minLength:2,required:true});
    const count = part(box,"small","fieldCount");
    function update() {
      const value = field.value.trim();
      field.setCustomValidity(value.length<2 ? "Enter at least two characters." :
        /[<>]/.test(value) ? "Remove angle brackets." : "");
      count.textContent = field.value.length+" / "+limit+" characters";
    }
    field.addEventListener("input",update);
    update();
    return field;
  }
  function vehicleCopy(form, section, controls) {
    const group = section("Vehicle features");
    note(group,"Tap the equipment this car has. Add other features below, separated by commas.");
    const grid = part(group,"div","equipmentGrid");
    const features = controls.features = textArea(group,"Selected and custom features","e.g. Roof rack, child seat",180,2);
    const hint = part(group,"small","featureHint");
    hint.setAttribute("role","status");
    const choices = equipment.map(([name,path])=>{
      const choice = button(grid,name,()=>{
        const items = featureList(features.value);
        const found = items.findIndex(item=>item.toLowerCase()===name.toLowerCase());
        if(found<0) items.push(name);
        else items.splice(found,1);
        const text = items.join(", ");
        if(text.length>features.maxLength) {
          hint.textContent="Remove a feature or shorten the list to stay within 180 characters.";
          return;
        }
        features.value=text;
        features.dispatchEvent(new Event("input",{bubbles:true}));
      });
      choice.setAttribute("aria-label",name);
      icon(choice,path);
      return choice;
    });
    const copy = section("About this car");
    controls.description = textArea(copy,"Vehicle description","What makes this car a good fit? Mention luggage space, comfort or who it suits.",300,4);
    controls.policy = textArea(copy,"Rental policies and requirements","Explain driver requirements, mileage limits and fuel return rules.",300);
    const preview = part(copy,"div","listingPreview");
    function refresh() {
      const items=featureList(features.value);
      const names=items.map(value=>value.toLowerCase());
      choices.forEach((choice,i)=>choice.setAttribute("aria-pressed",String(names.includes(equipment[i][0].toLowerCase()))));
      hint.textContent=items.length ? items.length+" selected" : "Choose or enter at least one feature.";
      if(!items.length || items.join(", ").length<2) features.setCustomValidity("Choose or enter at least one feature.");
      preview.replaceChildren();
      const value=key=>controls[key].value.trim();
      part(preview,"small","eyebrow","CUSTOMER PREVIEW");
      part(preview,"h3","",[value("brand"),value("model"),value("year")].filter(Boolean).join(" ") || "Your vehicle");
      note(preview,[value("seats") && value("seats")+" seats",value("gearbox"),value("fuel"),value("color")].filter(Boolean).join(" · "));
      if(value("description")) add(preview,value("description"));
      if(items.length) showEquipment(preview,features.value);
      if(value("policy")) note(preview,"Rental policy · "+value("policy"));
    }
    form.addEventListener("input",refresh);
    refresh();
  }
  function describe(c, parent = root) {
    const box = part(parent, "div", "journey");
    part(box, "small", "eyebrow", money(c.rate) + " / day");
    const v=c.info||{};
    part(box,"h3","",[v.brand,c.model,v.year].filter(Boolean).join(" "));
    if(v.images){
      const photos=part(box,"div","previews");
      button(photos,"View photos",async()=>{
        try{
          const result=await fleetAPI("rentals",{action:"images",id:c.id});
          photos.replaceChildren();
          for(const jpeg of result.photos){
            const image=part(photos,"img","");
            image.alt=c.model;
            image.src="data:image/jpeg;base64,"+jpeg;
          }
        }catch(e){note(photos,e.message)}
      });
    }
    if(v.description) add(box,v.description);
    if(v.fuel) note(box,[v.color,v.fuel].filter(Boolean).join(" · "));
    if(v.features) showEquipment(box,v.features);
    if(v.policy) note(box,"Rental policy · "+v.policy);
    if(c.hostName) part(box,"strong","rentalBrand",c.hostName);
    if(!c.mine && c.hostDescription) note(box,c.hostDescription);
    add(box, c.area + " · " + c.seats + " seats · " + c.gearbox);
    note(box, "Schedule · " + c.windows.map(span).join(", "));
    if (c.busy.length) note(box, "Reserved · " + c.busy.map(span).join(", "));
    return box;
  }
  function application() {
    epoch++;
    root.replaceChildren();
    const h = data.host;
    const heading = $('heading');
    if (heading) heading.textContent = h ? 'Edit owner profile' : 'Owner application';
    const form = part(root, 'form', 'ownerApplication');
    // Scope these rules to this form. The ride sheets share the same dialog.
    part(form, 'style', '', `
      #sheet:has(.ownerApplication){padding-bottom:0;scroll-padding:12px}
      #sheet:has(.ownerApplication)>.split{position:static;background:#17191c;padding:12px 0;border-bottom:1px solid #35393c}
      #sheet:has(.ownerApplication) #heading{font-size:clamp(18px,5vw,22px);line-height:1.2;margin:0}
      #sheet:has(.ownerApplication) #close{min-height:44px;flex-shrink:0}
      #sheet .rentals .ownerApplication{display:grid;grid-template-columns:minmax(0,1fr);gap:15px;padding:4px 0 0;margin:0;color:#f7faf8;text-align:left}
      #sheet .ownerApplication .intro{font-size:14px;line-height:1.45;color:#c4cbcc;margin:0}
      #sheet .ownerApplication fieldset{border:0;min-width:0;margin:0;padding:0}
      #sheet .ownerApplication :is(legend,label){padding:0;font-size:14px;font-weight:600;color:#f3f5f5;line-height:1.4}
      #sheet .ownerApplication .choices{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:7px}
      #sheet .ownerApplication .choice{display:flex;align-items:center;justify-content:center;gap:7px;min-height:48px;background:#23272a;border:1px solid #51575a;border-radius:14px;cursor:pointer}
      #sheet .ownerApplication .choice:has(:checked){color:var(--l);border-color:var(--l);background:#293121}
      #sheet .ownerApplication input:is([type=checkbox],[type=radio]){appearance:auto;-webkit-appearance:auto;display:block;flex:none;width:20px;height:20px;min-height:20px;max-height:20px;padding:0;margin:0;accent-color:var(--l);box-shadow:none}
      #sheet .ownerApplication :is(input[type=text],textarea){display:block;box-sizing:border-box;min-height:48px;width:100%;margin:6px 0 0;padding:12px;border:1px solid #51575a;border-radius:12px;background:#222629;color:white;font-family:inherit;font-size:16px;font-weight:400;line-height:1.4;resize:vertical}
      #sheet .ownerApplication :is(input,textarea)::placeholder{color:#a6adaf;opacity:1}
      #sheet .ownerApplication :focus-visible{outline:2px solid var(--l);outline-offset:2px}
      #sheet .ownerApplication .hint{display:block;margin-top:5px;font-size:13px;font-weight:400;color:#b8c0c1}
      #sheet .ownerApplication .consent{display:flex;align-items:flex-start;gap:12px;border:1px solid #394145;border-radius:14px;background:#202527;padding:13px;color:#e4e9e9;font-weight:400;cursor:pointer}
      #sheet .ownerApplication .consent input[type=checkbox]{width:23px;height:23px;min-height:23px;max-height:23px}
      #sheet .ownerApplication .actions{display:grid;grid-template-columns:auto 1fr;gap:10px;padding:12px 0 calc(16px + env(safe-area-inset-bottom,0px));background:#17191c;border-top:1px solid #343a3d}
      #sheet .ownerApplication .actions button{font-size:15px;min-height:48px;height:auto;padding:10px 16px;line-height:1.3;white-space:normal;margin:0}

      #sheet .ownerApplication:focus-within:has(:is(input[type=text],textarea):focus) .actions{position:static}
    `);
    part(form,'p','intro',h ? 'Submitting changes hides your cars until a Super Admin approves the updated profile.' : 'Step 1 of 3 · Create your public profile. After Super Admin review, you can add your first car.');
    const types = part(form,'fieldset','');
    part(types,'legend','','Owner type');
    const choices = part(types,'div','choices');
    for (const [value, title] of [['individual','Individual'],['company','Company']]) {
      const label = part(choices,'label','choice');
      const option = part(label,'input','');
      Object.assign(option,{type:'radio',name:'kind',value,checked:value===(h?.kind || 'company')});
      part(label,'span','',title);
    }
    const kind = () => form.elements.namedItem('kind').value;
    const name = input(form,'Public name','text',h?.name||'',{minLength:2,maxLength:60});
    function updateName() {
      const company = kind()==='company';
      name.parentElement.firstChild.textContent=company?'Public company name':'Public display name';
      name.placeholder=company?'e.g. Mati Car Rentals':'e.g. Rhea’s Rentals';
    }
    choices.onchange=updateName;
    updateName();
    const area = input(form,'Service area','text',h?.area||'',{minLength:2,maxLength:60,placeholder:'e.g. Mati City and Dahican'});
    const introTools=part(form,"div","profileIdeas");
    part(introTools,"small","hint","Tap to add what you offer. You can edit the wording below.");
    const ideas=part(introTools,"div","rentalIdeas");
    const about = part(form,'label','','Short description');
    const description = part(about,'textarea','');
    Object.assign(description,{required:true,minLength:2,maxLength:200,rows:4,value:h?.description||'',placeholder:'Tell renters about your fleet and pickup options. Add each car’s features after approval.'});
    const feedback=part(form,"small","profileFeedback");
    feedback.setAttribute("role","status");
    description.addEventListener("input",()=>{feedback.textContent="";});
    for(const phrase of ["Sedans","SUVs","Vans","Self-drive","With driver","Airport pickup","Hotel delivery"]){
      const suggestion=button(ideas,phrase,()=>{
        const value=description.value.trim();
        if(featureList(value).some(x=>x.toLowerCase()===phrase.toLowerCase())) {
          feedback.textContent=phrase+" is already included.";
          return;
        }
        const next=value ? value+(/[.!?]$/.test(value)?" ":", ")+phrase : phrase;
        if(next.length>description.maxLength) {
          feedback.textContent="Shorten your description before adding more.";
          return;
        }
        description.value=next;
        description.dispatchEvent(new Event("input",{bubbles:true}));
      });
      suggestion.setAttribute("aria-label",phrase);
    }
    const counter = part(about,'small','hint');
    counter.setAttribute('aria-hidden','true');
    const count = () => {counter.textContent=description.value.length+' / 200 characters';};
    count();
    part(form,'small','hint','This profile is public. Leave out contact details, IDs and private addresses.');
    const label = part(form,'label','consent');
    const consent = part(label,'input','');
    Object.assign(consent,{type:'checkbox',required:true});
    part(label,'span','','After approval, show my profile, published cars, pickup areas and daily rates on the MatiWheels website and app.');
    const preview=part(form,'section','journey');
    preview.hidden=true;
    const actions=part(form,'div','actions');
    const back=button(actions,'Back',()=>{
      if(preview.hidden) return run('owner');
      review(false);
    });
    const send=part(actions,'button','primary','Review profile');
    function review(show) {
      for(const item of form.children) {
        if(item===preview || item===actions || item.tagName==='STYLE') continue;
        item.style.display=show?'none':'';
      }
      preview.hidden=!show;
      preview.style.display=show?'block':'none';
      back.textContent=show?'Edit':'Back';
      send.textContent=show?'Submit for review':'Review profile';
      if(show){
        preview.replaceChildren();
        preview.style.overflowWrap='anywhere';
        part(preview,'small','eyebrow',kind()==='company'?'COMPANY':'INDIVIDUAL OWNER');
        part(preview,'h3','',name.value.trim());
        part(preview,'p','',area.value.trim());
        part(preview,'p','',description.value.trim());
        note(preview,h?'Submitting hides your cars until your updated profile is approved.':'After approval, renters can see this profile alongside your published cars.');
      }
      dialog.scrollTop=0;
      (show?back:name).focus();
    }
    preview.style.display='none';
    send.type='submit';
    const fields = [name,area,description];
    for (const field of fields) field.oninput=()=>{field.setCustomValidity('');count();};
    form.onsubmit=async e=>{
      e.preventDefault();
      if (loading) return;
      for(const field of fields){
        if(field===description) field.value=field.value.replace(/\s*[\r\n]+\s*/g,' ');
        const value=field.value.trim();
        field.setCustomValidity(value.length<2?'Enter at least two characters.':/[<>\x00-\x1f]/.test(value)?'Remove angle brackets or special characters.':'');
        if(!field.reportValidity()) return;
      }
      if(preview.hidden) return review(true);
      send.disabled=true;
      send.textContent='Submitting…';
      try {
        await run('owner','apply',{kind:kind(),name:name.value.trim(),area:area.value.trim(),description:description.value.trim(),publicConsent:consent.checked,revision:h?.revision||0});
      } finally {
        send.disabled=false;
        send.textContent='Submit for review';
      }
    };
    dialog.scrollTop=0;
  }
  function priceFields(rates, amount) {
    amount(rates,"rate","Daily rate",1,100000);
    amount(rates,"weekly","7 days · optional");
    amount(rates,"monthly","30 days · optional");
    amount(rates,"deposit","Security deposit");
    amount(rates,"extra","One-time fee");
    amount(rates,"driverFee","Driver per day");
  }
  function editPricing(car) {
    epoch++;
    root.replaceChildren();
    dialog.scrollTop = 0;
    const info = car.info || {};
    const form = part(root, "form", "journey vehicleForm");
    part(form, "small", "eyebrow", "EDIT PRICING");
    part(form, "h3", "", [info.brand, car.model, info.year].filter(Boolean).join(" "));
    note(form, "Changes apply to new requests only. Pending and confirmed reservations keep their original prices.");
    const fields = {};
    const group = part(form, "fieldset", "");
    part(group, "legend", "", "Rates and fees · PHP");
    priceFields(group, (box, key, title, min = 0, max = 3000000) => {
      if (key === "driverFee" && !["Both", "With driver"].includes(info.mode)) return;
      const value = key === "rate" ? car.rate : info[key] || "";
      fields[key] = input(box, title, "number", value, {min, max, step:1, required:min>0});
    });
    note(form, "Clear an optional amount to remove it. The lowest combination of daily, weekly and monthly rates applies.");
    const save = part(form, "button", "primary", "Save pricing");
    save.type = "submit";
    button(form, "Cancel", () => run("owner"));
    form.onsubmit = async event => {
      event.preventDefault();
      const prices = {driverFee:0};
      for (const [key, field] of Object.entries(fields)) prices[key] = Number(field.value);
      save.disabled = true;
      try {
        await run("owner", "pricing", {id:car.id, revision:car.revision, ...prices});
      } finally {
        save.disabled = false;
      }
    };
  }
  function edit(c) {
    epoch++;
    root.replaceChildren();
    $("sheet").scrollTop = 0;
    button(root, "← Back", () => run(tab));
    const form = part(root, "form", "journey");
    part(form, "h3", "", c ? c.model : "List your car");
    form.classList.add("vehicleForm");
    const controls={}, photos=[];
    if (!c) {
      note(form,"New cars need Super Admin review. Use public pickup areas and photos you own. Cover visible plates and remove personal details.");
      const section=title=>{
        const group=part(form,"fieldset","");
        part(group,"legend","",title);
        return group;
      };
      const field=(group,key,title,max=30)=>controls[key]=input(group,title,"text","",{minLength:2,maxLength:max});
      const amount=(group,key,title,min=0,max=3000000,value="")=>controls[key]=input(group,title,"number",value,{min,max,required:min>0});
      const select=(group,key,title,items)=>{
        const control=controls[key]=part(part(group,"label","",title),"select","");
        items.forEach(x=>control.add(new Option(x,x)));
      };
      const spec=section("Vehicle");
      field(spec,"brand","Brand");
      field(spec,"model","Model",60);
      amount(spec,"year","Year",1950,new Date().getFullYear()+1);
      field(spec,"color","Color");
      field(spec,"plate","Plate number · private",14).pattern="[A-Za-z0-9 ]{4,14}|[A-Za-z0-9 ]+-[A-Za-z0-9 ]+";
      select(spec,"gearbox","Transmission",["Automatic","Manual"]);
      select(spec,"fuel","Fuel type",["Gasoline","Diesel","Hybrid","Electric","Other"]);
      amount(spec,"seats","Seats",2,15,5);
      const details=section("Rental details");
      field(details,"area","Pickup area",60);
      select(details,"mode","Rental option",["Self-drive","With driver","Both"]);
      vehicleCopy(form,section,controls);
      const rates=section("Pricing · PHP");
      priceFields(rates, amount);
      controls.mode.onchange=()=>{
        controls.driverFee.disabled=controls.mode.value==="Self-drive";
        if(controls.driverFee.disabled)controls.driverFee.value="";
      };
      controls.mode.onchange();
      note(form,"Leave optional prices blank to omit them. The lowest combination of daily, weekly and monthly rates applies.");
      const upload=input(form,"Vehicle photos · 1–5","file","",{accept:"image/*",multiple:true,required:false});
      const status=note(form,"First photo is the cover. Up to 12 MB per image.");
      status.setAttribute("aria-live","polite");
      const previews=part(form,"div","previews");
      function paint(){
        previews.replaceChildren();
        photos.forEach((jpeg,i)=>{
          const box=part(previews,"div","");
          const img=part(box,"img","");
          img.src="data:image/jpeg;base64,"+jpeg;
          img.alt="Vehicle "+(i+1);
          if(i)button(box,"Make cover",()=>{photos.unshift(...photos.splice(i,1));paint()});
          else part(box,"strong","","Cover photo");
          button(box,"Remove photo",()=>{photos.splice(i,1);paint()});
        });
        status.textContent=photos.length+" of 5 photos";
      }
      upload.onchange=async()=>{
        submit.disabled=upload.disabled=true;
        status.textContent="Preparing photos…";
        try{
          if(photos.length+upload.files.length>5)throw Error("Choose up to five photos.");
          for(const file of upload.files){
            if(file.size>12*1024*1024)throw Error("Choose a photo under 12 MB.");
            const img=await createImageBitmap(file).catch(()=>{throw Error("Choose a readable JPEG, PNG or WebP image.")});
            const canvas=document.createElement("canvas");
            let jpeg;
            for(const size of [1100,900,700,520,360]){
              const scale=Math.min(1,size/Math.max(img.width,img.height));
              canvas.width=Math.max(1,img.width*scale);
              canvas.height=Math.max(1,img.height*scale);
              canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
              jpeg=canvas.toDataURL("image/jpeg",.77).split(",")[1];
              if(jpeg.length<=80000)break;
            }
            img.close();
            if(jpeg.length>80000)throw Error("Choose a smaller image.");
            photos.push(jpeg);
            paint();
          }
        }catch(e){status.textContent=e.message}
        finally{upload.value="";submit.disabled=upload.disabled=false}
      };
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
      c ? "Save schedule" : "Submit car for review",
    );
    submit.type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      const windows = Array.from(ranges.children, (row) =>
        Array.from(row.querySelectorAll("input"), (el) => el.value),
      );
      if(!windows.length || windows.some(([a,b],i)=>a>b || (i && windows[i-1][1]>=a)) || windows.at(-1)[1]<data.today){
        const err=part(form,"p","","Enter upcoming date ranges in order without overlaps.");
        err.role="alert";
        return err.scrollIntoView({block:"center"});
      }
      if(!c && !photos.length){
        const upload=form.querySelector("input[type=file]");
        upload.setCustomValidity("Add at least one vehicle photo.");
        upload.reportValidity();
        upload.setCustomValidity("");
        return;
      }
      const details=Object.fromEntries(Object.entries(controls).map(([key,el])=>[key,el.type==="number"?+el.value:el.value.trim()]));
      if(!c) {
        for(const key of ["description","policy","features"])
          details[key]=details[key].replace(/\s+/g," ");
      }
      run("owner","save",{windows,...(c?{id:c.id,revision:c.revision}:{...details,photos})});
    };
  }
  run(tab);
}

// Rental ownership is an approved profile on the existing account. Keep
// authentication, verification and active-trip handling in the shared portal.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('DOMContentLoaded', () => {
    const role = document.getElementById('accountRole');
    const intro = document.getElementById('signupIntro');
    if (!role || !intro || document.documentElement.dataset.role === 'driver') return;
    const owner = typeof rentalIntent === 'string' && rentalIntent === 'owner';
    const link = document.createElement('a');
    link.href = owner ? '/?signup=1' : '/?signup=1&rentals=owner';
    link.textContent = owner ? 'Register for rides instead' : 'Register as a rental owner';
    link.style.cssText = 'display:block;padding:10px 0;font-weight:600;color:inherit;text-decoration:underline';
    if (!owner) {
      if (typeof rentalIntent === 'undefined' || !rentalIntent) $('roleBox').after(link);
      const syncLink = () => { link.style.display = mode === 'signup' ? 'block' : 'none'; };
      new MutationObserver(syncLink).observe($('newFields'), {attributes:true, attributeFilter:['hidden']});
      syncLink();
      return;
    }
    // Keep the owner's entry point on refresh, even after signup clears the query.
    if (!location.search && !location.hash) history.replaceState(null, '', location.pathname + '?rentals=owner' + (mode==='signup'?'&signup=1':''));
    const title = $('accountTitle'), submit = $('enter');
    const label = $('auth').querySelector('.loginRole');
    const set = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
    function paintOwner() {
      if (mode === 'link') return;
      const signup = mode === 'signup';
      set(label, 'Rental owner');
      if (!signup) {
        if (title.textContent === 'Sign in' || title.textContent === 'Sign in for car rentals') set(title, 'Rental owner sign in');
        return;
      }
      $('roleBox').hidden = true;
      // Preserve the standard privacy and account disclosures.
      set(title, 'Register as a rental owner');
      set(intro, 'Create your MatiWheels account, then apply as an individual or company. Already a member? Sign in below.');
      set(submit, 'Create rental owner account');
      const display = $('display');
      if (display) display.placeholder = 'Your name';
    }
    $('newFields').append(link);
    const updates = new MutationObserver(paintOwner);
    for (const el of [title, submit, intro]) updates.observe(el, {childList:true});
    updates.observe($('newFields'), {attributes:true, attributeFilter:['hidden']});
    paintOwner();
  }, {once:true});
}
