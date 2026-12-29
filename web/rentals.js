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
  const total = (n,rate,weekly) => weekly ? Math.floor(n/7)*weekly + n%7*rate : n*rate;
  const quote = (a, b, rate, weekly) =>
    days(a, b) +
    " day" +
    (a === b ? "" : "s") +
    " · " +
    money(total(days(a,b),rate,weekly));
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
      if (action==="save" && fields.catalog) await saveListing(fields);
      else if (action !== "list") await fleetAPI("rentals", { action, ...fields });
      if (!active()) return;
      if (action==='confirm') view='confirmed';
      if (action==='apply' || action==='save') view='overview';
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
    const filtered=ownerMode && ['requests','confirmed','history'].includes(view);
    if ($('heading')) $('heading').textContent=ownerMode?'Rental owner dashboard':'Car rentals';
    const nav = part(root, "div", "rnav");
    for (const [key, title] of [
      ["browse", "Find a car"],
      ["bookings", "Bookings"],
      ["owner", "My fleet"],
    ])
      button(nav, title, () => {view='overview';run(key);}, tab === key);
    note(
      root,
      "Mati City · Both dates count toward the daily rate. No payment is collected.",
    );
    if(ownerMode) dashboard();
    if(ownerMode && view==='calendar') return;
    if (ownerMode && !filtered) {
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
      if(h) button(summary,"Booking requests ("+pending+")",()=>{view="requests";render();});
      if(h?.state!=="suspended")button(summary,h?"Edit public profile":"Apply as an owner",application,!h);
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
        note(box, h?.state!=="approved" ? "Hidden until approval" : c.published ? "Published" : "Paused");
        if(c.editable && h?.state==='approved')button(box,'Edit listing',()=>edit(c,true));
        if(!c.editable)note(box,'Listing terms stay fixed after a request. You can update dates or pause the listing.');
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
    } else if (tab === "bookings" || filtered) {
      const bookings=filtered ? data.bookings.filter(b=>b.hosting && group(b)===view) : data.bookings;
      if (!bookings.length)
        add(
          card(),
          filtered ? "No matching reservations." : "No requests yet. Your rentals and requests for your cars will appear here.",
        );
      for (const b of bookings) {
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
          span([b.start, b.end]) + " · " + quote(b.start, b.end, b.rate,b.catalog?.weekly),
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
        if(b.catalog?.deposit)note(box,"Separate deposit · "+money(b.catalog.deposit));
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
            !c.mine && c.published!==0 && (!selected || c.id===selected) && matches(c) &&
            c.windows.some(([x, y]) => x <= a && b <= y) &&
            !c.busy.some(([x, y]) => x <= b && y >= a),
        );
        if (selected && !available.length)
          return note(results, "This car is unavailable for these dates or this account. Choose other dates or show all cars.");
        for (const c of available) {
          const box = describe(c, results);
          add(box, quote(a, b, c.rate,c.catalog?.weekly));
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
          for (const c of data.cars.filter(c=>!c.mine && matches(c)))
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
    specs(box,c.catalog);
    if(c.catalog?.count){
      const gallery=part(box,'div','');
      const show=button(gallery,'View photos ('+c.catalog.count+')',async()=>{
        show.disabled=true;
        try{
          const result=await fleetAPI('rentals',{action:'gallery',id:c.id});
          if(active() && gallery.isConnected){gallery.replaceChildren();showGallery(gallery,result.photos,c.model);}
        }catch{show.textContent='Retry photos';show.disabled=false;}
      });
    }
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
      #sheet:has(.ownerApplication){padding-bottom:0;scroll-padding:78px 0 92px}
      #sheet:has(.ownerApplication)>.split{position:static!important;background:#17191c;padding:12px 0;border-bottom:1px solid #35393c}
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
      #sheet .ownerApplication .actions{position:static!important}

    `);
    part(form,'p','intro',h ? 'Submitting changes hides your cars until a Super Admin approves the updated profile.' : 'Set up your public profile. Once a Super Admin approves it, you can publish your cars.');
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
    const about = part(form,'label','','Short description');
    const description = part(about,'textarea','');
    Object.assign(description,{required:true,minLength:2,maxLength:200,rows:3,value:h?.description||'',placeholder:'Describe your cars, pickup areas or rental options.'});
    const counter = part(about,'small','hint');
    counter.setAttribute('aria-hidden','true');
    const count = () => {counter.textContent=description.value.length+' / 200 characters';};
    count();
    part(form,'small','hint','Leave out personal contact details, IDs and private addresses.');
    const label = part(form,'label','consent');
    const consent = part(label,'input','');
    Object.assign(consent,{type:'checkbox',required:true});
    part(label,'span','','After approval, show my profile, published cars, pickup areas and daily rates on the MatiWheels website and app.');
    const actions=part(form,'div','actions');
    button(actions,'Back',()=>run('owner'));
    const send=part(actions,'button','primary','Submit for review');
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
  async function saveListing(fields) {
    const res=await fetch('/api/pilot/photo',{method:'POST',headers:{Authorization:'Bearer '+session,'Content-Type':'application/json'},
      body:JSON.stringify(forApp({op:'rentals',action:'save',...fields})),signal:AbortSignal.timeout(45000)});
    if (session!==token) throw Error('Session changed.');
    if(res.status===401)expirePortalSession();
    if(!res.ok)throw Error((await res.json()).error||'Check the listing and try again.');
  }
  function showGallery(box,photos,model) {
    const gallery=part(box,'div','carGallery');
    gallery.style.cssText='display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:8px;min-width:0';
    photos.forEach((photo,i)=>{
      const img=part(gallery,'img','');
      img.style.cssText='flex:0 0 100%;width:100%;height:auto;aspect-ratio:16/10;object-fit:contain;border-radius:14px;background:#121514;scroll-snap-align:start';
      img.alt=model+' · '+(i+1)+' of '+photos.length;
      img.src='data:image/jpeg;base64,'+photo;
    });
    if(photos.length>1)note(box,'Swipe to see all '+photos.length+' photos.');
  }
  function specs(box,d) {
    if(!d)return;
    const info=[d.body,d.fuel,d.doors,d.service].filter(Boolean);
    if(info.length)note(box,info.join(' · '));
    if(d.features?.length)add(box,d.features.join('  ·  '));
    if(d.weekly)note(box,money(d.weekly)+' per full week');
    if(d.deposit)note(box,'Separate security deposit · '+money(d.deposit));
    if(d.terms)note(box,d.terms);
  }
  async function photoData(file) {
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>15000000)throw Error('Use a JPEG, PNG or WebP up to 15 MB.');
    const img=new Image(), url=URL.createObjectURL(file);
    try {
      img.src=url;
      await img.decode();
      if(img.naturalWidth*img.naturalHeight>52000000)throw Error('Choose a smaller image.');
      const canvas=document.createElement('canvas');
      for(const width of [960,800,640,480,360]){
        const scale=Math.min(1,width/Math.max(img.naturalWidth,img.naturalHeight));
        canvas.width=Math.round(img.naturalWidth*scale);
        canvas.height=Math.round(img.naturalHeight*scale);
        if(Math.min(canvas.width,canvas.height)<32)break;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        for(const q of [.84,.7,.55]){
          const jpg=canvas.toDataURL('image/jpeg',q).split(',')[1];
          if(jpg.length<=29800)return jpg;
        }
      }
      throw Error('Try a clearer, smaller landscape photo.');
    } finally {URL.revokeObjectURL(url);}
  }
  function listingFields(form,c) {
    const d=c?.catalog||{};
    const select=(text,key,values)=>{
      const el=part(part(form,'label','',text),'select','');
      el.add(new Option('Choose an option',''));
      for(const item of values)el.add(new Option(item,item));
      el.value=d[key]||'';
      return el;
    };
    const body=select('Vehicle type','body',['Sedan','SUV','MPV','Van','Hatchback','Pickup','Crossover','Other']);
    const fuel=select('Fuel','fuel',['Gasoline','Diesel','Hybrid','Electric']);
    const doors=select('Doors','doors',['2 doors','3 doors','4 doors','5 doors']);
    const service=select('Rental option','service',['Self-drive','With driver','Self-drive or with driver']);
    const weekly=input(form,'Weekly rate (₱, optional)','number',d.weekly||'',{required:false,min:1,max:700000});
    note(form,'Each full week uses this rate. Extra days use the daily rate.');
    const deposit=input(form,'Security deposit (₱, optional)','number',d.deposit||'',{required:false,min:0,max:1000000});
    note(form,'Shown separately. No payment is collected online.');
    part(form,'h3','','Features');
    const options=part(form,'div','');
    options.style.cssText='display:flex;gap:8px;flex-wrap:wrap';
    const features=new Set(d.features||[]);
    for(const title of ['Air conditioning','Bluetooth','GPS','USB charging','Apple CarPlay','Android Auto','4×4','Leather seats','Sunroof','Reverse camera','Child seat','ABS']){
      const chip=button(options,title,()=>{if(features.has(title))features.delete(title);else features.add(title);paint();});
      const paint=()=>{chip.className=features.has(title)?'primary':'';chip.setAttribute('aria-pressed',String(features.has(title)));};
      paint();
    }
    const terms=part(part(form,'label','','Rental terms (optional)'),'textarea','');
    terms.style.cssText='width:100%;padding:12px;font:inherit;font-size:16px;color:white;background:#141619;border:1px solid #555;border-radius:12px;margin-top:6px';
    Object.assign(terms,{maxLength:300,rows:4,value:d.terms||'',placeholder:'Mileage, delivery, insurance coverage and cancellation policy'});
    part(form,'h3','','Vehicle photos');
    note(form,'Add up to 3 photos you own. The first is the cover. Keep faces, IDs and license plates out of view. Photos appear publicly when published.');
    const picker=input(form,'Add photos','file','',{multiple:true,accept:'image/jpeg,image/png,image/webp',required:false});
    const message=part(form,'small','');
    message.setAttribute('role','status');
    const gallery=part(form,'div','');
    let photos=[],pending=false,failed=false;
    function draw(){
      gallery.replaceChildren();
      photos.forEach((photo,i)=>{
        const row=part(gallery,'div','');
        const image=part(row,'img','');
        image.style.cssText='width:100%;max-height:210px;object-fit:contain;border-radius:12px;margin:12px 0 4px';
        image.alt=i?'Photo '+(i+1):'Cover photo';
        image.src='data:image/jpeg;base64,'+photo;
        if(i)button(row,'Make cover',()=>{photos.unshift(...photos.splice(i,1));draw();});
        button(row,'Remove photo '+(i+1),()=>{photos.splice(i,1);draw();});
      });
      picker.disabled=pending||failed||photos.length>=3;
    }
    if(d.count){
      pending=picker.disabled=true;
      message.textContent='Loading photos…';
      fleetAPI('rentals',{action:'gallery',id:c.id}).then(result=>{
        photos=result.photos;message.textContent='';
      }).catch(()=>{failed=true;message.textContent='Could not load photos. Reopen the listing before editing.';}).finally(()=>{pending=false;draw();});
    }
    picker.onchange=async()=>{
      const files=Array.from(picker.files);picker.value='';
      if(files.length+photos.length>3){message.textContent='Choose up to 3 photos in total.';return;}
      pending=picker.disabled=true;message.textContent='Preparing photos…';
      try {
        for(const file of files)photos.push(await photoData(file));
        message.textContent='';
      }catch(e){message.textContent=e.message;}
      finally{pending=false;draw();}
    };
    return ()=>{
      if(pending||failed){message.scrollIntoView({block:'center'});return null;}
      return {body:body.value,fuel:fuel.value,doors:doors.value,service:service.value,features:[...features],weekly:+weekly.value,deposit:+deposit.value,terms:terms.value.trim().replace(/\s+/g,' '),photos};
    };
  }
  function edit(c,full=!c) {
    epoch++;
    root.replaceChildren();
    $("sheet").scrollTop = 0;
    button(root, "← Back", () => run(tab));
    const form = part(root, "form", "journey");
    part(form, "h3", "", c ? c.model : "List your car");
    let model, area, seats, rate, gearbox, readDetails;
    part(form,'style','',`#sheet:has(.rentals form)>.split{position:static!important}
      #sheet .rentals form button{min-height:44px;white-space:normal;height:auto}
      #sheet .rentals form .rdates{flex-wrap:wrap}
      #sheet .rentals form .rdates label{flex:1 1 130px}
      #sheet .rentals form .rdates input{appearance:none;min-height:46px}
      #sheet .rentals form input[type=file]{font-size:14px;overflow:hidden}`);
    if (full) {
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
      if(c){model.value=c.model;area.value=c.area;seats.value=c.seats;gearbox.value=c.gearbox;rate.value=c.rate;}
      readDetails=listingFields(form,c);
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
      full ? "Preview listing" : "Save schedule",
    );
    submit.type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      const windows = Array.from(ranges.children, (row) =>
        Array.from(row.querySelectorAll("input"), (el) => el.value),
      );
      if(!windows.length){range([data.today,data.today]);return;}
      const fields={windows,...(c?{id:c.id,revision:c.revision}:{})};
      if(!full)return run('owner','save',fields);
      const catalog=readDetails();
      if(!catalog)return;
      {
        const weekly=form.querySelectorAll('input[type=number]')[2];
        weekly.setCustomValidity(catalog.weekly>+rate.value*7?'Weekly rate must not exceed seven daily rates.':'');
        weekly.oninput=rate.oninput=()=>weekly.setCustomValidity('');
        if(!weekly.reportValidity())return;
      }
      Object.assign(fields,{model:model.value.trim(),area:area.value.trim(),seats:+seats.value,gearbox:gearbox.value,rate:+rate.value,catalog});
      const preview=card();
      form.style.display='none';
      part(preview,'small','eyebrow','LISTING PREVIEW');
      part(preview,'h3','',fields.model);
      if(catalog.photos.length)showGallery(preview,catalog.photos,fields.model);
      add(preview,data.host.name+' · '+fields.area);
      add(preview,fields.seats+' seats · '+fields.gearbox+' · '+money(fields.rate)+' / day');
      specs(preview,catalog);
      note(preview,windows.map(span).join(', '));
      button(preview,'Edit details',()=>{preview.remove();form.style.display='';dialog.scrollTop=0;});
      button(preview,c?'Save listing':'Publish car',()=>run('owner','save',fields),true);
      dialog.scrollTop=0;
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
