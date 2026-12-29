import { check, id, integer } from "./security.js";

const date = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const valid = ([a, b], today) => date(a) && date(b) && a >= today && b >= a;
function label(value, max) {
  check(
    typeof value === "string" &&
      value.trim().length >= 2 &&
      value.length <= max &&
      !/[<>\x00-\x1f]/.test(value),
    "Check your car or pickup details.",
  );
  return value.trim();
}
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

function optionalPrices(q) {
  const info = {};
  for (const field of ["weekly","monthly","deposit","extra","driverFee"]) {
    check(integer(q[field],0,3000000),"Enter whole peso amounts from 0 to 3,000,000.");
    info[field]=q[field];
  }
  return info;
}

function vehicle(q) {
  const plate = String(q.plate || "").toUpperCase().replace(/[ -]/g,"");
  check(/^[A-Z0-9]{4,10}$/.test(plate),"Enter a valid plate number.");
  check(integer(q.year,1950,new Date().getFullYear()+1),"Check the model year.");
  check(["Self-drive","With driver","Both"].includes(q.mode),"Choose a rental option.");
  const info = {brand:label(q.brand,30),year:q.year,color:label(q.color,30),fuel:label(q.fuel,24),
    features:label(q.features,180),description:label(q.description,300),policy:label(q.policy,300),mode:q.mode};
  Object.assign(info, optionalPrices(q));
  check(Array.isArray(q.photos) && integer(q.photos.length,1,5),"Choose one to five vehicle photos.");
  for (const photo of q.photos) {
    check(typeof photo==="string" && integer(photo.length,200,80000) &&
      /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo) && photo.length%4===0 &&
      atob(photo).endsWith("\xff\xd9"),"Select valid JPEG photos under 60 KB after compression.");
  }
  info.images=q.photos.length;
  return {info,plate};
}
const active = "coalesce(json_extract(a.profile,'$.disabled'),0)=0";
// Both dates are inclusive. The availability check and each reservation
// transition run in the same SQLite statement, including under concurrent writes.
const approved = "EXISTS (SELECT 1 FROM rental_hosts h WHERE h.owner=c.owner AND h.state='approved')";
const available = `${approved} AND c.published=1
 AND NOT EXISTS (SELECT 1 FROM rental_details v WHERE v.car=c.id AND v.review!='approved') AND EXISTS (SELECT 1 FROM json_each(c.windows) w
 WHERE json_extract(w.value,'$[0]')<=d.start AND json_extract(w.value,'$[1]')>=d.end)
 AND NOT EXISTS (SELECT 1 FROM rental_requests b WHERE b.car=c.id AND b.state='confirmed'
 AND b.start<=d.end AND b.end>=d.start)`;
export async function rentals(p, user, q, notify) {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const me = user.id;
  const write = async (...args) => {
    const result = await p.sql(...args).run();
    check(
      result.meta.changes === 1,
      "This listing or request has changed. Refresh and check the dates.",
    );
    return { ok: true };
  };
  const key = () => {
    check(typeof q.id === "string" && q.id.length === 32);
    return q.id;
  };
  switch (q.action) {
    case "apply": {
      check(["company","individual"].includes(q.kind) && q.publicConsent===true && integer(q.revision,0,1e9));
      const values=[q.kind,label(q.name,60),label(q.area,60),label(q.description,200),Date.now()];
      if (!q.revision) p.add(
        "INSERT INTO rental_hosts(kind,name,area,description,updated,owner) VALUES(?,?,?,?,?,?) ON CONFLICT(owner) DO NOTHING",
        ...values,me);
      else p.add(`UPDATE rental_hosts SET kind=?,name=?,area=?,description=?,updated=?,state='pending',revision=revision+1
        WHERE owner=? AND revision=? AND state!='suspended'`,...values,me,q.revision);
      p.guard("SELECT 1 WHERE changes()=1");
      notify(p,"admin","rentalApplication",me,q.revision?"Rental profile updated":"New rental owner application",
        "Review the profile in Rental owners.",null,undefined,q.revision+1);
      await p.commit();
      return {ok:true};
    }
    case "save": {
      check(
        Array.isArray(q.windows) && integer(q.windows.length, 1, 12),
        "Add up to 12 date ranges.",
      );
      let last = "";
      for (const range of q.windows) {
        check(
          Array.isArray(range) &&
            range.length === 2 &&
            valid(range, "0001-01-01") &&
            range[0] > last,
          "Enter dates in order without overlaps.",
        );
        last = range[1];
      }
      check(last >= today, "Add upcoming availability.");
      const windows = JSON.stringify(q.windows);
      if (q.id) {
        check(integer(q.revision, 1, 1e9));
        return write(
          `UPDATE rental_cars SET windows=?,revision=revision+1
     WHERE id=? AND owner=? AND revision=? AND NOT EXISTS
     (SELECT 1 FROM rental_requests r WHERE r.car=rental_cars.id AND r.state='confirmed' AND r.end>=?
      AND NOT EXISTS (SELECT 1 FROM json_each(?) w WHERE json_extract(w.value,'$[0]')<=r.start
       AND json_extract(w.value,'$[1]')>=r.end))`,
          windows,
          key(),
          me,
          q.revision,
          today,
          windows,
        );
      }
      check(
        integer(q.seats, 2, 15) &&
          integer(q.rate, 1, 100000) &&
          ["Automatic", "Manual"].includes(q.gearbox),
        "Check seats, transmission and daily rate.",
      );
      const {info,plate}=vehicle(q);
      const car=id();
      check(!await p.first("SELECT 1 FROM rental_details WHERE plate=?",plate),"This plate is already registered.");
      p.guard("SELECT 1 FROM rental_hosts WHERE owner=? AND state='approved' AND (SELECT count(*) FROM rental_cars WHERE owner=?)<20",me,me);
      p.add("INSERT INTO rental_cars(id,owner,model,area,seats,gearbox,rate,windows,published) VALUES(?,?,?,?,?,?,?,?,0)",
        car,me,label(q.model,60),label(q.area,60),q.seats,q.gearbox,q.rate,windows);
      p.add("INSERT INTO rental_details(car,plate,info,review) VALUES(?,?,?,'pending')",car,plate,JSON.stringify(info));
      q.photos.forEach((jpeg,i)=>p.add("INSERT INTO rental_images VALUES(?,?,?)",car,i,jpeg));
      notify(p,"admin","rentalVehicle",car,"New rental vehicle","Review vehicle details and photos in Rental owners.");
      await p.commit();
      return {ok:true};
    }
    case "images": {
      const rows=await p.all(`SELECT jpeg FROM rental_images i JOIN rental_cars c ON c.id=i.car
        JOIN rental_hosts h ON h.owner=c.owner JOIN rental_details v ON v.car=c.id JOIN accounts a ON a.id=h.owner
        WHERE i.car=? AND (c.owner=? OR (h.state='approved' AND v.review='approved' AND c.published=1 AND ${active})) ORDER BY position`,key(),me);
      return {photos:rows.map(r=>r.jpeg)};
    }
    case "pricing": {
      const car = key();
      check(integer(q.revision, 1, 1e9));
      check(integer(q.rate, 1, 100000), "Enter a daily rate of ₱1 to ₱100,000 in whole pesos.");
      const prices = optionalPrices(q);
      // Authorize the owner and lock the quoted revision in the same D1 batch.
      p.guard(`SELECT 1 FROM rental_cars c JOIN rental_hosts h ON h.owner=c.owner
        LEFT JOIN rental_details v ON v.car=c.id
        WHERE c.id=? AND c.owner=? AND c.revision=? AND h.state='approved'
        AND coalesce(v.review,'approved') NOT IN ('suspended','rejected')
        AND (?=0 OR json_extract(v.info,'$.mode') IN ('Both','With driver'))`,
        car, me, q.revision, prices.driverFee);
      // Pre-marketplace bookings used the listing's live daily rate. Freeze it
      // once, before changing the car. Never replace an existing quote.
      p.add(`INSERT INTO rental_terms(booking,terms)
        SELECT r.id,json_object('legacyRate',c.rate,'total',c.rate*(1+julianday(r.end)-julianday(r.start)))
        FROM rental_requests r JOIN rental_cars c ON c.id=r.car
        WHERE r.car=? AND NOT EXISTS (SELECT 1 FROM rental_terms t WHERE t.booking=r.id)`, car);
      p.add(`INSERT INTO rental_details(car,info,review) VALUES(?,?,'approved')
        ON CONFLICT(car) DO UPDATE SET info=json_patch(rental_details.info,excluded.info)`,
        car, JSON.stringify(prices));
      p.add("UPDATE rental_cars SET rate=?,revision=revision+1 WHERE id=? AND owner=? AND revision=?",
        q.rate, car, me, q.revision);
      await p.commit();
      return {ok:true};
    }
    case "visibility":
      check(typeof q.publish === "boolean" && integer(q.revision, 1, 1e9));
      return write(
        "UPDATE rental_cars SET published=?,revision=revision+1 WHERE id=? AND owner=? AND revision=? AND (?=0 OR EXISTS (SELECT 1 FROM rental_hosts h WHERE NOT EXISTS(SELECT 1 FROM rental_details v WHERE v.car=rental_cars.id AND v.review!='approved') AND h.owner=rental_cars.owner AND h.state='approved'))",
        Number(q.publish),
        key(),
        me,
        q.revision,
        Number(q.publish),
      );
    case "request": {
      check(
        valid([q.start, q.end], today) && integer(q.revision, 1, 1e9),
        "Check the rental dates.",
      );
      const booking=id();
      const car=await p.first("SELECT c.owner,c.rate,c.area,v.info FROM rental_cars c LEFT JOIN rental_details v ON v.car=c.id WHERE c.id=? AND c.revision=?",key(),q.revision);
      check(car,"Listing changed. Refresh and review the price.");
      const info=JSON.parse(car.info||"{}");
      const mode=q.mode || (info.mode ? "" : "Self-drive");
      check(["Self-drive","With driver"].includes(mode) && (!info.mode ? mode==="Self-drive" : info.mode==="Both" || info.mode===mode),"Choose a supported rental option.");
      const pickup=q.pickup ?? (info.mode ? "" : "09:00"), drop=q.drop ?? (info.mode ? "" : "17:00");
      const time=v=>typeof v==="string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
      check(time(pickup)&&time(drop)&&(q.start<q.end||pickup<drop)&&Date.parse(q.start+"T"+pickup+":00+08:00")>Date.now(),"Choose a future pickup and a later return in Philippine time.");
      const days=1+(Date.parse(q.end)-Date.parse(q.start))/86400000;
      check(days<=366,"Choose up to 366 days.");
      const terms={...rentalPrice(days,car.rate,info,mode),pickup,drop,mode,location:car.area};
      p.add(
        `INSERT INTO rental_requests(id,car,renter,start,end,created)
   SELECT ?,c.id,?,d.start,d.end,? FROM rental_cars c JOIN accounts a ON a.id=c.owner
    CROSS JOIN (SELECT ? start,? end) d WHERE c.id=? AND c.revision=? AND ${active}
    AND a.phone<>(SELECT phone FROM accounts WHERE id=?) AND ${available}
    AND NOT EXISTS(SELECT 1 FROM rental_requests r WHERE r.car=c.id AND r.renter=? AND r.state='pending' AND r.start=d.start AND r.end=d.end)
    AND (SELECT count(*) FROM rental_requests WHERE renter=? AND state='pending' AND start>=?)<20`,
        booking,
        me,
        Date.now(),
        q.start,
        q.end,
        key(),
        q.revision,
        me,
        me,
        me,
        today,
      );
      p.guard("SELECT 1 FROM rental_requests WHERE id=?",booking);
      p.add("INSERT INTO rental_terms VALUES(?,?)",booking,JSON.stringify(terms));
      notify(p,car.owner,"rental",booking,"New rental request","Open My fleet to review the dates.");
      await p.commit();
      return {ok:true};
    }
    case "confirm":
    case "cancel":
    case "decline": {
      const id=key();
      const row=await p.first("SELECT c.owner,d.renter FROM rental_requests d JOIN rental_cars c ON c.id=d.car WHERE d.id=?",id);
      check(row);
      if (q.action==="confirm") {
      p.add(
        `UPDATE rental_requests AS d SET state='confirmed',meeting=? WHERE d.id=? AND d.state='pending'
    AND d.start>=? AND EXISTS(SELECT 1 FROM rental_cars c JOIN accounts a ON a.id=d.renter
    WHERE c.id=d.car AND c.owner=? AND ${active} AND ${available})`,
        label(q.meeting, 160),
        key(),
        today,
        me,
      );
    } else if (q.action==="decline") {
      p.add(
        "UPDATE rental_requests SET state='declined' WHERE id=? AND state='pending' AND car IN (SELECT id FROM rental_cars WHERE owner=?)",
        key(),
        me,
      );
    } else {
      p.add(
        "UPDATE rental_requests SET state='cancelled',meeting=NULL WHERE id=? AND renter=? AND state IN ('pending','confirmed') AND start>=?",
        key(),
        me,
        today,
      );
      }
      p.guard("SELECT 1 WHERE changes()=1");
      const status={confirm:"confirmed",cancel:"cancelled",decline:"declined"}[q.action];
      notify(p,q.action==="cancel"?row.owner:row.renter,"rental",id,"Rental "+status,"Check Car rentals for details.",null,undefined,status);
      await p.commit();
      return {ok:true};
    }
    case "list": {
      // Read schedules and booking states in one transaction so changes made
      // on another device cannot land between the two queries.
      const carQuery = p.sql(
        `SELECT v.info,coalesce(v.review,'approved') review,h.name hostName,h.kind hostKind,h.description hostDescription,c.id,c.model,c.area,c.seats,c.gearbox,c.rate,c.windows,c.published,c.revision,
    c.owner=? mine,(SELECT json_group_array(json_array(start,end)) FROM rental_requests WHERE car=c.id AND state='confirmed' AND end>=?) busy
    FROM rental_cars c JOIN accounts a ON a.id=c.owner LEFT JOIN rental_hosts h ON h.owner=c.owner LEFT JOIN rental_details v ON v.car=c.id WHERE ${active} AND
    (c.owner=? OR (h.state='approved' AND coalesce(v.review,'approved')='approved' AND c.published=1 AND a.phone<>(SELECT phone FROM accounts WHERE id=?) AND json_extract(c.windows,'$[#-1][1]')>=?))
    ORDER BY mine DESC,c.rowid DESC LIMIT 200`,
        me,
        today,
        me,
        me,
        today,
      );
      const bookingQuery = p.sql(
        `SELECT (SELECT terms FROM rental_terms WHERE booking=d.id) terms,d.id,d.start,d.end,CASE WHEN d.state='pending' AND NOT (${available}) THEN 'unavailable' ELSE d.state END state,c.model,c.area,c.rate,c.owner=? hosting,
    coalesce((SELECT name FROM rental_hosts WHERE owner=a.id AND a.id=c.owner AND state='approved'),json_extract(a.profile,'$.name')) partner,CASE WHEN d.state='confirmed' AND d.end>=? THEN d.meeting END meeting
    FROM rental_requests d JOIN rental_cars c ON c.id=d.car JOIN accounts a ON a.id=CASE WHEN c.owner=? THEN d.renter ELSE c.owner END
    WHERE (c.owner=? OR d.renter=?) AND ${active}
    ORDER BY (d.end>=? AND d.state IN ('pending','confirmed')) DESC,d.created DESC LIMIT 200`,
        me,
        today,
        me,
        me,
        me,
        today,
      );
      const [inventory, reservations, profile] = await p.db.batch([
        carQuery,
        bookingQuery,
        p.sql("SELECT kind,name,area,description,state,revision FROM rental_hosts WHERE owner=?",me),
      ]);
      p.sample?.add(profile);
      p.sample?.add(inventory);
      p.sample?.add(reservations);
      const cars = inventory.results;
      const bookings = reservations.results;
      return {
        today,
        host: profile.results[0] || null,
        cars: cars.map((c) => ({
          ...c,
          info: JSON.parse(c.info||"{}"),
          windows: JSON.parse(c.windows),
          busy: JSON.parse(c.busy),
        })),
        bookings: bookings.map(b => {
          const terms = JSON.parse(b.terms);
          return terms?.legacyRate
            ? {...b, rate:terms.legacyRate, terms:null}
            : {...b, terms};
        }),
      };
    }
    default:
      check(false);
  }
}

// Called exclusively from the authenticated owner console.
export async function rentalReview(p,q,notify) {
  if (q.op === "rentalHosts") {
    const hosts=await p.all(`SELECT h.*,json_extract(a.profile,'$.name') accountName,
      (SELECT count(*) FROM rental_cars WHERE owner=h.owner) cars
      FROM rental_hosts h JOIN accounts a ON h.owner=a.id
      ORDER BY (h.state='pending') DESC,h.updated DESC`);
    const cars=await p.all(`SELECT c.id,c.model,c.revision,c.rate,c.area,c.gearbox,c.seats,h.name,v.plate,v.info,coalesce(v.review,'approved') review
      FROM rental_cars c JOIN rental_hosts h ON h.owner=c.owner LEFT JOIN rental_details v ON v.car=c.id
      ORDER BY (v.review='pending') DESC,c.rowid DESC`);
    const bookings=await p.all(`SELECT c.model,h.name,d.start,d.end,d.state,
      coalesce(json_extract(t.terms,'$.total'),c.rate*(1+julianday(d.end)-julianday(d.start))) total
      FROM rental_requests d JOIN rental_cars c ON c.id=d.car JOIN rental_hosts h ON h.owner=c.owner
      LEFT JOIN rental_terms t ON t.booking=d.id ORDER BY d.created DESC LIMIT 200`);
    return {hosts,cars,bookings};
  }
  if(q.car && q.images===true) {
    return {photos:await p.all("SELECT jpeg FROM rental_images WHERE car=? ORDER BY position",q.car)};
  }
  if(q.car) {
    check(typeof q.car==="string" && integer(q.revision,1,1e9) &&
      ({pending:["approved","rejected"],approved:["suspended"],suspended:["approved"]})[q.from]?.includes?.(q.state));
    p.guard("SELECT 1 FROM rental_cars c LEFT JOIN rental_details v ON v.car=c.id WHERE c.id=? AND c.revision=? AND coalesce(v.review,'approved')=?",q.car,q.revision,q.from);
    p.add("INSERT INTO rental_details(car,info,review) VALUES(?,'{}',?) ON CONFLICT(car) DO UPDATE SET review=excluded.review",q.car,q.state);
    p.add("UPDATE rental_cars SET published=?,revision=revision+1 WHERE id=?",Number(q.state==="approved"),q.car);
    const vehicleOwner=await p.first("SELECT owner FROM rental_cars WHERE id=?",q.car);
    check(vehicleOwner);
    notify(p,vehicleOwner.owner,"rentalListing",q.car,"Rental vehicle "+q.state,
      "Open My fleet to check the listing.",null,undefined,q.revision+1);
    p.audit("rentalReview",q.car,{from:q.from,state:q.state});
    await p.commit();
    return {ok:true};
  }
  const changes = {
    approved:["pending","suspended"],
    rejected:["pending"],
    suspended:["approved"]
  };
  check(typeof q.owner==="string" && integer(q.revision,1,1e9) &&
    Object.hasOwn(changes,q.state) && changes[q.state].includes(q.from));
  p.guard("SELECT 1 FROM rental_hosts WHERE owner=? AND revision=? AND state=?",q.owner,q.revision,q.from);
  p.add("UPDATE rental_hosts SET state=?,revision=revision+1,updated=? WHERE owner=?",q.state,Date.now(),q.owner);
  notify(p,q.owner,"rentalProfile",q.owner,"Rental profile "+q.state,
    q.state==="approved"?"Manage your cars in My fleet.":"Open My fleet to review your status.",null,undefined,q.revision+1);
  p.audit("rentalReview",q.owner,{from:q.from,state:q.state,revision:q.revision});
  await p.commit();
  return {ok:true};
}
