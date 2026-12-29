import { check, id, integer, cleanPhoto } from "./security.js";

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
const active = "coalesce(json_extract(a.profile,'$.disabled'),0)=0";
// Both dates are inclusive. The availability check and each reservation
// transition run in the same SQLite statement, including under concurrent writes.
const approved = "EXISTS (SELECT 1 FROM rental_hosts h WHERE h.owner=c.owner AND h.state='approved')";
const available = `${approved} AND c.published=1 AND EXISTS (SELECT 1 FROM json_each(c.windows) w
 WHERE json_extract(w.value,'$[0]')<=d.start AND json_extract(w.value,'$[1]')>=d.end)
 AND NOT EXISTS (SELECT 1 FROM rental_requests b WHERE b.car=c.id AND b.state='confirmed'
 AND b.start<=d.end AND b.end>=d.start)`;
export async function rentals(p, user, q) {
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
      if (!q.revision) return write(
        "INSERT INTO rental_hosts(kind,name,area,description,updated,owner) VALUES(?,?,?,?,?,?) ON CONFLICT(owner) DO NOTHING",
        ...values,me);
      return write(`UPDATE rental_hosts SET kind=?,name=?,area=?,description=?,updated=?,state='pending',revision=revision+1
        WHERE owner=? AND revision=? AND state!='suspended'`,...values,me,q.revision);
    }
    case "gallery": {
      const row = await p.sql(`SELECT x.photos FROM rental_catalog x JOIN rental_cars c ON x.car=c.id
        JOIN rental_hosts h ON h.owner=c.owner JOIN accounts a ON a.id=c.owner
        WHERE c.id=? AND (c.owner=? OR (c.published=1 AND h.state='approved' AND ${active}
        AND json_extract(c.windows,'$[#-1][1]')>=?))`, key(),me,today).first();
      check(row,"This gallery is unavailable.");
      return {photos: JSON.parse(row.photos)};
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
      if (q.catalog != null) {
        const d=q.catalog;
        const car=q.id ? key() : id();
        check(integer(q.rate,1,100000) && integer(q.seats,2,15) && ['Automatic','Manual'].includes(q.gearbox));
        const model=label(q.model,60), area=label(q.area,60);
        const optional=(v,max)=>v ? label(v,max) : '';
        check(integer(d.weekly,0,q.rate*7) && integer(d.deposit,0,1000000),"Check the weekly rate and deposit.");
        check(Array.isArray(d.features) && d.features.length<=16 && Array.isArray(d.photos) && d.photos.length<=3);
        const photos=d.photos.map(v=>btoa(cleanPhoto(v)));
        check(photos.join('').length<=90000,"Choose smaller photos.");
        const details=JSON.stringify({body:optional(d.body,30),fuel:optional(d.fuel,24),
          doors:optional(d.doors,12),service:optional(d.service,40),terms:optional(d.terms,300),
          features:[...new Set(d.features.map(v=>label(v,36)))],weekly:d.weekly,deposit:d.deposit,count:photos.length});
        p.guard("SELECT 1 FROM rental_hosts WHERE owner=? AND state='approved'",me);
        if(q.id){
          check(integer(q.revision,1,1e9));
          // Keep all accepted and pending terms intact, including historical rates.
          p.guard(`SELECT 1 FROM rental_cars c WHERE c.id=? AND owner=? AND revision=?
            AND NOT EXISTS (SELECT 1 FROM rental_requests WHERE car=c.id)`,car,me,q.revision);
          p.add("UPDATE rental_cars SET model=?,area=?,seats=?,gearbox=?,rate=?,windows=?,revision=revision+1 WHERE id=? AND owner=?",model,area,q.seats,q.gearbox,q.rate,windows,car,me);
        } else {
          p.guard("SELECT 1 WHERE (SELECT count(*) FROM rental_cars WHERE owner=?)<20",me);
          p.add("INSERT INTO rental_cars(id,owner,model,area,seats,gearbox,rate,windows) VALUES(?,?,?,?,?,?,?,?)",car,me,model,area,q.seats,q.gearbox,q.rate,windows);
        }
        p.add("INSERT INTO rental_catalog(car,details,photos) VALUES(?,?,?) ON CONFLICT(car) DO UPDATE SET details=excluded.details,photos=excluded.photos",car,details,JSON.stringify(photos));
        await p.commit();
        return {ok:true};
      }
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
      return write(
        `INSERT INTO rental_cars(id,owner,model,area,seats,gearbox,rate,windows)
    SELECT ?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM rental_cars WHERE owner=?)<20 AND EXISTS (SELECT 1 FROM rental_hosts WHERE owner=? AND state='approved')`,
        id(),
        me,
        label(q.model, 60),
        label(q.area, 60),
        q.seats,
        q.gearbox,
        q.rate,
        windows,
        me,
        me,
      );
    }
    case "visibility":
      check(typeof q.publish === "boolean" && integer(q.revision, 1, 1e9));
      return write(
        "UPDATE rental_cars SET published=?,revision=revision+1 WHERE id=? AND owner=? AND revision=? AND (?=0 OR EXISTS (SELECT 1 FROM rental_hosts h WHERE h.owner=rental_cars.owner AND h.state='approved'))",
        Number(q.publish),
        key(),
        me,
        q.revision,
        Number(q.publish),
      );
    case "request":
      check(
        valid([q.start, q.end], today) && integer(q.revision, 1, 1e9),
        "Check the rental dates.",
      );
      return write(
        `INSERT INTO rental_requests(id,car,renter,start,end,created)
   SELECT ?,c.id,?,d.start,d.end,? FROM rental_cars c JOIN accounts a ON a.id=c.owner
    CROSS JOIN (SELECT ? start,? end) d WHERE c.id=? AND c.revision=? AND ${active}
    AND a.phone<>(SELECT phone FROM accounts WHERE id=?) AND ${available}
    AND NOT EXISTS(SELECT 1 FROM rental_requests r WHERE r.car=c.id AND r.renter=? AND r.state='pending' AND r.start=d.start AND r.end=d.end)
    AND (SELECT count(*) FROM rental_requests WHERE renter=? AND state='pending' AND start>=?)<20`,
        id(),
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
    case "confirm":
      return write(
        `UPDATE rental_requests AS d SET state='confirmed',meeting=? WHERE d.id=? AND d.state='pending'
    AND d.start>=? AND EXISTS(SELECT 1 FROM rental_cars c JOIN accounts a ON a.id=d.renter
    WHERE c.id=d.car AND c.owner=? AND ${active} AND ${available})`,
        label(q.meeting, 160),
        key(),
        today,
        me,
      );
    case "decline":
      return write(
        "UPDATE rental_requests SET state='declined' WHERE id=? AND state='pending' AND car IN (SELECT id FROM rental_cars WHERE owner=?)",
        key(),
        me,
      );
    case "cancel":
      return write(
        "UPDATE rental_requests SET state='cancelled',meeting=NULL WHERE id=? AND renter=? AND state IN ('pending','confirmed') AND start>=?",
        key(),
        me,
        today,
      );
    case "list": {
      // Read schedules and booking states in one transaction so changes made
      // on another device cannot land between the two queries.
      const carQuery = p.sql(
        `SELECT h.name hostName,h.kind hostKind,h.description hostDescription,c.id,c.model,c.area,c.seats,c.gearbox,c.rate,c.windows,c.published,c.revision,
    (SELECT details FROM rental_catalog WHERE car=c.id) catalog,
    CASE WHEN c.owner=? THEN NOT EXISTS(SELECT 1 FROM rental_requests WHERE car=c.id) ELSE 0 END editable,
    c.owner=? mine,(SELECT json_group_array(json_array(start,end)) FROM rental_requests WHERE car=c.id AND state='confirmed' AND end>=?) busy
    FROM rental_cars c JOIN accounts a ON a.id=c.owner LEFT JOIN rental_hosts h ON h.owner=c.owner WHERE ${active} AND
    (c.owner=? OR (h.state='approved' AND c.published=1 AND a.phone<>(SELECT phone FROM accounts WHERE id=?) AND json_extract(c.windows,'$[#-1][1]')>=?))
    ORDER BY mine DESC,c.rowid DESC LIMIT 200`,
        me,
        me,
        today,
        me,
        me,
        today,
      );
      const bookingQuery = p.sql(
        `SELECT d.id,d.start,d.end,CASE WHEN d.state='pending' AND NOT (${available}) THEN 'unavailable' ELSE d.state END state,c.model,c.area,c.rate,(SELECT details FROM rental_catalog WHERE car=c.id) catalog,c.owner=? hosting,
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
      const bookings = reservations.results.map(b=>({...b,catalog:JSON.parse(b.catalog||"{}")}));
      return {
        today,
        host: profile.results[0] || null,
        cars: cars.map((c) => ({
          ...c,
          catalog: JSON.parse(c.catalog||"{}"),
          windows: JSON.parse(c.windows),
          busy: JSON.parse(c.busy),
        })),
        bookings,
      };
    }
    default:
      check(false);
  }
}

// Called exclusively from the authenticated owner console.
export async function rentalReview(p,q) {
  if (q.op === "rentalHosts") {
    const hosts=await p.all(`SELECT h.*,json_extract(a.profile,'$.name') accountName,
      (SELECT count(*) FROM rental_cars WHERE owner=h.owner) cars
      FROM rental_hosts h JOIN accounts a ON h.owner=a.id
      ORDER BY (h.state='pending') DESC,h.updated DESC`);
    return {hosts};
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
  p.audit("rentalReview",q.owner,{from:q.from,state:q.state,revision:q.revision});
  await p.commit();
  return {ok:true};
}
