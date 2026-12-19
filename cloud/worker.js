import {sampleCapacity,capacity} from "./capacity.js";
import { navigationReady, navigationMapResource, navigationStyleURL } from "./navigation-map.js";
import { refreshFuel } from "./mati-fuel.js";
import qr from "qrcode-generator";
import { checkApplication } from "mw-validator";
import { check, id, sign, verify, integer, equal, photo } from "./security.js";
import { discoveryPolicy, monthlyPerformance, recordCompletedRating, organicChoices, sponsoredSelection } from "./discovery.js";
import { requestRoute, routingSnapshot, routingUsage, requestFareDistance } from "./routing.js";
import { pilotPolicy, validatePilotPolicy, activeSQL, activeTariff, tariffReport, validateDraft, priceFor, makeFareOffer, verifyFareOffer, feeFor } from "./tariff.js";

const DAY = 86400000;
// Browser clients send a random selector as Bearer. The other half stays
// in an HttpOnly, host-only cookie. Neither half authenticates on its own.
function browserCookie(selector, secret, lifetime) {
  return "__Host-mw-" + selector + "=" + secret +
    "; Path=/; HttpOnly; Secure; SameSite=Strict" +
    (lifetime == null ? "" : "; Max-Age=" + lifetime);
}
const PHT_OFFSET = 8 * 60 * 60 * 1000;
const OVERVIEW_DAYS = 14;
const FAVORITE_POLICY = Object.freeze({ maxFavorites: 10, pickupRadiusKm: 5, responseSeconds: 30 });
const points = [
  [6.95012, 126.21707],
  [6.9568, 126.20755],
  [6.95196, 126.21626],
  [6.95744, 126.20773],
  [6.92443, 126.28302],
  [6.93227, 126.25522],
];
const xy = [
  [40, 67],
  [20, 36],
  [37, 49],
  [13, 22],
  [90, 76],
  [68, 40],
];
const distance = ([a, b], [x, y]) => Math.hypot((a - x) * 111, (b - y) * 110.4);
const pin = (p) =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every(Number.isFinite) &&
  p[0] >= 6.9 &&
  p[0] <= 6.99 &&
  p[1] >= 126.17 &&
  p[1] <= 126.31;
function quote({ a, b, v, n, pin: loc }) {
  check(
    integer(a, 0, 5) &&
      integer(b, 0, 5) &&
      integer(v, 0, 2) &&
      integer(n, 1, [4, 1, 2][v]) &&
      (loc == null ? a !== b : pin(loc)),
  );
  const km = loc
    ? distance(loc, points[b]) * 1.25
    : Math.hypot(xy[a][0] - xy[b][0], xy[a][1] - xy[b][1]) / 12;
  return {
    fare:
      5 * Math.round(([55, 26, 23][v] + km * [14, 9, 7][v] + 5 * (n - 1)) / 5),
    minutes: Math.ceil(3 + km * [2.6, 2.8, 3.2][v]),
  };
}
function matrix(t) {
  const code = qr(4, "M");
  code.addData(
    "TEST ONLY " + t.method + " " + t.id.slice(0, 8) + " PHP " + t.fare,
  );
  code.make();
  return Array.from({ length: 33 }, (_, i) =>
    Array.from({ length: 33 }, (_, j) => (code.isDark(i, j) ? 1 : 0)).join(""),
  );
}
const json = JSON.stringify;
const unpack = (row) => ({
  ...JSON.parse(row.profile),
  id: row.id,
  rev: row.rev,
  role: row.role,
});
const trip = (row) =>
  row && {
    ...JSON.parse(row.data),
    id: row.id,
    s: row.stage,
    p: row.p,
    d: row.d,
    rev: row.rev,
  };
const approved = (d) =>
  !d.disabled && d.check.state === "approved" && d.check.expires > Date.now();
const online = (d) => approved(d) && d.online && d.seen > Date.now() - 90000;
const liveDeadline = (fix) => fix && [fix.at, fix.time].every(Number.isFinite)
  ? Math.min(fix.at, fix.time) + 30000 : 0;
const MATCH_FRESH = 60000;
const MATCH_WRITE = 15000;
// Heartbeats alone must never refresh a GPS location. Explicit fixed pins
// and legacy clients remain supported for controlled pilot tests.
const matchingReady = (d, now = Date.now()) =>
  online(d) && (d.matchingSource !== "gps" ||
    (Number.isFinite(d.matchingAt) && d.matchingAt > now - MATCH_FRESH &&
      pin(d.pin) && Number.isFinite(d.matchingAccuracy) && d.matchingAccuracy <= 100));
function matchingFix(value, now = Date.now()) {
  if (!value || !pin(value.pos) || !Number.isFinite(value.accuracy) ||
      value.accuracy < 0 || value.accuracy > 100 ||
      !Number.isFinite(value.time) || value.time < now - 30000 || value.time > now + 5000) return null;
  return { pos: value.pos.map(x => Math.round(x * 10000) / 10000),
    accuracy: Math.ceil(value.accuracy), time: value.time };
}
function clearMatching(u) {
  delete u.pin;
  delete u.matchingSource;
  delete u.matchingAt;
  delete u.matchingAccuracy;
  delete u.matchingWrittenAt;
}
function storeMatching(u, fix, now = Date.now()) {
  u.matchingSource = "gps";
  u.pin = fix.pos;
  u.matchingAt = fix.time;
  u.matchingAccuracy = fix.accuracy;
  u.matchingWrittenAt = now;
}
const ad = (d) =>
  d.ad?.state === "active" && d.ad.ends <= Date.now() ? null : d.ad;

// Use the same eligibility predicate for queue ordering, admin diagnostics
// and the pre-charge check. Offline status is deliberately not a blocker.
function sponsorshipChecks(row, now) {
  return {
    accountEnabled: !row.disabled,
    verificationApproved: row.checked === "approved",
    verificationCurrent: Number.isFinite(row.expires) && row.expires > now,
    sufficientCredit: Number.isFinite(row.balance) &&
      row.balance >= discoveryPolicy.sponsorshipTestCreditCost * 100,
    noUnfinishedRide: !row.busy,
  };
}
function sponsorshipBlockers(checks) {
  return Object.entries(checks).filter(([, ok]) => !ok).map(([code]) => code);
}
const sponsorshipMessages = {
  accountEnabled: "The driver account is disabled. Review account access first.",
  verificationApproved: "Driver verification is not approved. Review the application first.",
  verificationCurrent: "Driver verification is expired or missing. Renew and approve the application first.",
  sufficientCredit: "The driver needs at least ₱25 in test credit.",
  noUnfinishedRide: "The driver has an unfinished ride. Resolve it before approving sponsorship.",
  capacityAvailable: "All five sponsorship places for this vehicle type are reserved. Wait for an available slot.",
  firstInQueue: "Approve the earliest eligible sponsorship request first.",
  pendingRequest: "This pending sponsorship request is no longer available. Refresh the queue.",
};

class Pilot {
  constructor(env) {
    this.env = env;
    this.db = env.DB;
    this.jobs = [];
    this.actor = "admin";
  }
  sql(statement, ...values) {
    return this.db.prepare(statement).bind(...values);
  }
  async usage() {
    const result = await routingUsage(this.db,this.env);
    result.capacity = await capacity(this.db,result.day).catch(()=>null);
    return result;
  }
  first(...args) {
    if(this.sample)return this.all(...args).then(rows=>rows[0]||null);
    return this.sql(...args).first();
  }
  async all(...args) {
    const result=await this.sql(...args).all();
    this.sample?.add(result);
    return result.results;
  }
  add(...args) {
    this.jobs.push(this.sql(...args));
  }
  guard(query, ...args) {
    this.add(
      "INSERT INTO stale SELECT 1 WHERE NOT EXISTS (" + query + ")",
      ...args,
    );
  }
  async commit() {
    if (!this.jobs.length) return;
    if (this.session)
      this.guard(
        "SELECT 1 FROM sessions WHERE digest=? AND expires>?",
        this.session,
        Date.now(),
      );
    try {
      const results=await this.db.batch(this.jobs);
      if(this.sample)results.forEach(this.sample.add);
    } catch (e) {
      if (/stale_revision|UNIQUE constraint/.test(e.message)) check(false);
      throw e;
    }
    this.jobs = [];
  }
  audit(action, target, detail = {}) {
    this.add(
      "INSERT INTO audit(at,actor,action,target,detail) VALUES(?,?,?,?,?)",
      Date.now(),
      this.actor,
      action,
      target,
      json(detail),
    );
  }
  save(u) {
    const { id, rev, role, ...profile } = u;
    this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?", id, rev);
    this.add(
      "UPDATE accounts SET profile=?,rev=rev+1 WHERE id=?",
      json(profile),
      id,
    );
  }
  store(t) {
    const { id, p, d, rev, s, ...data } = t;
    this.guard("SELECT 1 FROM rides WHERE id=? AND rev=?", id, rev);
    this.add(
      "UPDATE rides SET stage=?,d=?,stamp=?,data=?,rev=rev+1 WHERE id=?",
      s,
      d,
      Date.now(),
      json(data),
      id,
    );
    // Route snapshots belong to exactly one active leg and GPS-sharing session.
    // Closing a ride or stopping sharing physically removes its route geometry.
    this.add("DELETE FROM routing_routes WHERE ride=? AND (stage<>? OR sharing<>? OR ? NOT IN (2,4) OR ?='')",
      id, s, t.sid || "", s, t.sid || "");
    this.add("DELETE FROM routing_jobs WHERE ride=? AND (stage<>? OR sharing<>? OR ? NOT IN (2,4) OR ?='')",
      id, s, t.sid || "", s, t.sid || "");
  }
  money(d, amount, reason, event = id()) {
    d.balance += amount;
    check(integer(d.balance, 0, 100000000));
    this.add(
      "INSERT INTO wallet VALUES(?,?,?,?,?,?)",
      event,
      d.id,
      Date.now(),
      reason,
      amount,
      d.balance,
    );
  }
  async throttle(ip) {
    const now = Date.now(),
      bucket = await sign(this.env.MW_PEPPER, "ip:" + ip);
    const row = await this.first(
      "INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END RETURNING hits",
      bucket,
      now + 60000,
      now,
      now,
    );
    check(row.hits <= 12, "Try again in a minute.", 429);
    this.add("DELETE FROM attempts WHERE until_ms<=?", now);
    this.add("DELETE FROM sessions WHERE expires<=?", now);
  }
  async auth(q, ip) {
    const { role, password, op, v } = q;
    check(
      typeof q.phone === "string" && (["driver", "passenger"].includes(role) || (op === "signin" && role === "auto")),
    );
    const number = q.phone.replace(/[ ()-]/g, "").replace(/^\+?63/, "0");
    check(/^09\d{9}$/.test(number), "Use a Philippine mobile number.");
    check(
      typeof password === "string" &&
        password.length >= 15 &&
        password.length <= 128,
      "Use 15–128 characters.",
    );
    await this.throttle(ip);
    const pepper = this.env.MW_PEPPER,
      phone = await sign(pepper, "phone:" + number);
    if (role === "auto") {
      const rows = await this.all(
        "SELECT id,role,salt,verifier,rev,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE phone=? AND role IN ('driver','passenger')", phone);
      const matches = [];
      // Always do both derivations, even for an unknown phone.
      for (let i=0; i<2; i++) {
        const row = rows[i];
        const candidate = await verify(password, row?.salt || id(), pepper);
        if (row && equal(candidate, row.verifier)) matches.push(row);
      }
      check(matches.length, "Check your sign-in details.", 401);
      const usable = matches.filter(r => !r.disabled);
      check(usable.length, "Account suspended. Contact the pilot coordinator.", 403);
      // A fresh sign-in authenticates a profile independently. Only switchMode
      // rotates an existing session and requires both profiles to be idle.
      if (usable.length === 2 && !q.choice) return { chooseMode: true };
      const selected = q.choice == null ? usable[0] : usable.find(r => r.role === q.choice);
      check(selected, "Check your sign-in details and selected profile.", 401);
      this.actor = selected.id;
      for (const r of usable) this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",r.id,r.rev);
      return this.issueMode(selected,usable.find(r => r !== selected),Date.now()+DAY,op);
    }
    const row = await this.first(
      "SELECT id,salt,verifier,rev,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE role=? AND phone=?",
      role,
      phone,
    );
    const salt = row?.salt || id(),
      verifier = await verify(password, salt, pepper);
    this.actor = row?.id || id();
    if (op === "signup") {
      check(
        !row &&
          typeof q.name === "string" &&
          /^[\p{L}\p{M}0-9 .,’'-]{2,28}$/u.test(q.name.trim()),
        "Check account details or sign in.",
      );
      const u = { name: q.name.trim() };
      if (role === "driver") {
        check(integer(v, 0, 2));
        Object.assign(u, {
          vehicle: v,
          balance: 50000,
          votes: 0,
          sum: 0,
          ref: id(),
          online: false,
          check: { state: "new", revision: 1 },
        });
      }
      this.add(
        "INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,?,?,?)",
        this.actor,
        role,
        phone,
        salt,
        verifier,
        json(u),
      );
      if (role === "driver")
        this.money(
          { balance: 0, id: this.actor },
          50000,
          "Opening test credits",
        );
    } else {
      check(
        row && !row.disabled && equal(verifier, row.verifier),
        "Check your sign-in details.",
        401,
      );
      this.guard(
        "SELECT 1 FROM accounts WHERE id=? AND rev=?",
        row.id,
        row.rev,
      );
    }
    const token = id() + id();
    this.add(
      "INSERT INTO sessions VALUES(?,?,?)",
      await sign(pepper, "session:" + token),
      this.actor,
      Date.now() + DAY,
    );
    this.audit(op, this.actor);
    await this.commit();
    return { token, role };
  }
  noTrip(a,b) {
    this.guard("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM rides WHERE stage<6 AND (p IN (?,?) OR d IN (?,?)))",a,b,a,b);
  }
  async issueMode(target,other,expires,op) {
    const token = id()+id();
    const digest = await sign(this.env.MW_PEPPER,"session:"+token);
    this.add("INSERT INTO sessions VALUES(?,?,?)",digest,target.id,expires);
    this.audit(op,target.id);
    const proof = other ? await sign(this.env.MW_PEPPER,"mode:"+digest+":"+other.id) : undefined;
    await this.commit();
    return {token,role:target.role,proof};
  }
  async switchMode(u,q,ip,expires) {
    const pepper = this.env.MW_PEPPER;
    const role = u.role === "driver" ? "passenger" : "driver";
    const other = await this.first(
      "SELECT id,role,rev,salt,verifier,json_extract(profile,'$.disabled') AS disabled FROM accounts WHERE role=? AND phone=(SELECT phone FROM accounts WHERE id=?)",role,u.id);
    const expected = await sign(pepper,"mode:"+this.session+":"+(other?.id || ""));
    if (!other || !equal(q.proof,expected)) {
      await this.throttle(ip);
      check(typeof q.password === "string" && q.password.length >= 15 && q.password.length <= 128,"Enter the other profile’s password.");
      const candidate = await verify(q.password,other?.salt || id(),pepper);
      check(other && equal(candidate,other.verifier),"Check the other profile’s password and mobile number.",403);
    }
    check(!other.disabled,"This profile is suspended.",403);
    check(!await this.active(u) && !await this.active(other),"Finish the current ride before switching.");
    this.noTrip(u.id,other.id);
    this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",other.id,other.rev);
    if (u.role === "driver") {
      u.online = false;
      clearMatching(u);
      this.save(u);
    } else this.guard("SELECT 1 FROM accounts WHERE id=? AND rev=?",u.id,u.rev);
    // Rotate the session atomically. Never extend its original lifetime.
    this.guard("SELECT 1 FROM sessions WHERE digest=? AND expires>?",this.session,Date.now());
    this.add("DELETE FROM sessions WHERE digest=?",this.session);
    this.session = null;
    return this.issueMode(other,u,expires,"switchMode");
  }
  async user(k) {
    return unpack(
      await this.first(
        "SELECT id,rev,role,profile FROM accounts WHERE id=?",
        k,
      ),
    );
  }
  async active(u) {
    const key = u.role === "driver" ? "d" : "p";
    return trip(
      await this.first(
        "SELECT * FROM rides WHERE " + key + "=? AND stage<6",
        u.id,
      ),
    );
  }
  async readPhoto(d) {
    if (!d.photoTag) return null;
    const data = await this.first(
      "SELECT ciphertext FROM media WHERE driver=? AND tag=?",
      d.id,
      d.photoTag,
    );
    return data
      ? photo(this.env.MW_MEDIA, d.photoTag, data.ciphertext, true)
      : null;
  }
  async sponsorshipRows(vehicle = null) {
    const rows = await this.all(
      `SELECT a.id,json_extract(a.profile,'$.vehicle') AS vehicle,
       json_extract(a.profile,'$.ad') AS placement,
       json_extract(a.profile,'$.check.state') AS checked,
       json_extract(a.profile,'$.check.expires') AS expires,
       coalesce(json_extract(a.profile,'$.disabled'),0) AS disabled,
       json_extract(a.profile,'$.balance') AS balance,
       EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6) AS busy
       FROM accounts a WHERE a.role='driver'
       AND json_extract(a.profile,'$.ad.state') IN ('active','pending')
       AND (? IS NULL OR json_extract(a.profile,'$.vehicle')=?)`,
      vehicle, vehicle,
    );
    return rows.map((row) => ({ ...row, placement: JSON.parse(row.placement) }));
  }
  sponsorshipSummary(vehicle, driverId, rows, now = Date.now()) {
    const sameVehicle = rows.filter((row) => row.vehicle === vehicle);
    // Active campaigns keep their reserved place even while a driver is busy
    // or offline. Existing campaigns above the new limit are not revoked.
    const active = sameVehicle.filter((row) => row.placement.state === "active" && row.placement.ends > now);
    const pending = sameVehicle.filter((row) => row.placement.state === "pending");
    const eligible = pending.filter((row) => sponsorshipBlockers(sponsorshipChecks(row, now)).length === 0)
      .sort((a, b) => (a.placement.requestedAt || 0) - (b.placement.requestedAt || 0) || a.id.localeCompare(b.id));
    const position = eligible.findIndex((row) => row.id === driverId);
    const capacityAvailable = active.length < discoveryPolicy.maxActivePerVehicle;
    const request = pending.find((row) => row.id === driverId);
    const checks = request ? sponsorshipChecks(request, now) : null;
    const blockers = checks ? sponsorshipBlockers(checks) : [];
    if (checks && !capacityAvailable) blockers.push("capacityAvailable");
    if (checks && position > 0) blockers.push("firstInQueue");
    // A pending record with no queue position must never become approvable
    // merely because a UI or snapshot is stale.
    if (checks && position < 0 && !blockers.length) blockers.push("pendingRequest");
    return {
      vehicle,
      activeCount: active.length,
      pendingCount: pending.length,
      maxActive: discoveryPolicy.maxActivePerVehicle,
      queuePosition: position < 0 ? null : position + 1,
      capacityAvailable,
      nextSlotAt: active.length ? Math.min(...active.map((row) => row.placement.ends)) : null,
      ...(checks ? {
        eligibility: {
          checks, blockers,
          canApprove: capacityAvailable && position === 0 && blockers.length === 0,
          verificationExpires: Number.isFinite(request.expires) ? request.expires : null,
        },
      } : {}),
    };
  }
  async state(u, knownTrip = undefined) {
    const driver = u.role === "driver",
      key = driver ? "d" : "p",
      t = knownTrip === undefined ? await this.active(u) : knownTrip;
    const out = { name: u.name, role: u.role, approved: 1, discoveryPolicy };
    if(navigationReady(this.env))out.previewMap=true;
    if (!driver && !t) out.tariffVehicles=this.roadFares?[0,1,2]:(await this.all("SELECT DISTINCT json_extract(detail,'$.vehicle') AS vehicle FROM audit WHERE action='tariffApprove' AND json_extract(detail,'$.effectiveAt')<=?",Date.now())).map(row=>row.vehicle).sort();
    if (driver) {
      const { balance, vehicle, photoTag } = u;
      const valid = approved(u) || !!t;
      Object.assign(out, {
        balance,
        vehicle,
        photoTag,
        online: online(u),
        // Only this driver's own stationary matching location, never a passenger pin.
        ...(!t && online(u) ? {
          matchingPoint: u.pin || points[u.zone],
          matchingSource: u.matchingSource === "gps" ? "gps" : "manual",
          matchingReady: matchingReady(u),
          ...(u.matchingSource === "gps" ? {
            matchingAt: u.matchingAt, matchingAccuracy: u.matchingAccuracy,
          } : {}),
        } : {}),
        ad: ad(u),
        sponsorship: this.sponsorshipSummary(vehicle, u.id, await this.sponsorshipRows(vehicle)),
        currentRate: this.rate,
        favoriteRequests: u.favoriteRequests !== false,
        approved: +valid,
        check:
          !valid && u.check.state === "approved"
            ? { ...u.check, state: "expired" }
            : u.check,
      });
    }
    const history = await this.all(
      "SELECT id,stamp,stage,data FROM rides WHERE " +
        key +
        "=? AND stage>=6 ORDER BY stamp DESC LIMIT 10",
      u.id,
    );
    out.history = history.map((r) => ({
      ...JSON.parse(r.data),
      s: r.stage,
      id: r.id,
      updated: r.stamp,
      ref: r.id.slice(0, 8),
    }));
    if (driver) for (const row of out.history) delete row.receipt;
    if (t) {
      const {
        p,
        d,
        rev,
        sid,
        lastFix,
        weakGps,
        expires,
        rotate,
        skipped,
        live,
        contacts,
        ...view
      } = t;
      if (driver && t.s >= 2 && t.s <= 4) view.origin = u.pin || points[u.zone];
      const car = driver ? u : await this.user(d);
      if (t.s === 1) {
        view.canQuote = driver && t.direct && !t.favorite && !t.tariff && t.km > 5 && !t.extra;
        if (driver) {
          delete view.a;
          delete view.pin;
          view.km = Math.round(t.km * 10) / 10;
        } else {
          const { number, ...details } = car.check.vehicle;
          view.pendingCar = details;
        }
      } else
        view.vehicleCard = { ...car.check.vehicle, photoTag: car.photoTag };
      if (!driver || t.s > 1)
        view.partner = driver ? (await this.user(p)).name : car.name;
      if (!driver && sid && t.s >= 2 && t.s <= 4) {
        // Never expose the sharing session key or an expired location.
        view.gpsState = weakGps ? "weak" : lastFix ? "delayed" : "acquiring";
      }
      // A delayed upload must not restart the freshness of an old observation.
      // Keep the existing response fields; clients already honor remaining.
      const remaining = liveDeadline(live) - Date.now();
      if (remaining > 0 && t.s >= 2 && t.s <= 4) {
        view.live = { ...live, remaining };
        if (!driver) view.gpsState = "live";
      }
      if (t.s === 5 && t.method !== "Cash") view.qr = matrix(t);
      if (t.s >= 2 && t.s <= 5) {
        view.sharingNumber = !!contacts?.[u.role];
        view.contact = contacts?.[driver ? "passenger" : "driver"] || "";
      }
      if ([2, 4].includes(t.s)) view.routing = await routingSnapshot(this.db, this.env, t);
      if ([2,3,4].includes(t.s) && navigationReady(this.env)) view.vectorMap = true;
      out.trip = view;
    }
    return out;
  }
  async choices(u, q, price = quote(q), rate = this.rate) {
    const fee = feeFor({...price,rate}),
      rows = await this.all(
        `SELECT a.id,a.profile,a.rev,a.role,l.link,l.preferred FROM accounts a
   LEFT JOIN links l ON l.d=a.id AND l.p=?
   WHERE a.role='driver' AND json_extract(a.profile,'$.online')=1
   AND NOT EXISTS (SELECT 1 FROM rides WHERE d=a.id AND stage<6)`,
        u.id,
      );
    const choices = [];
    for (const r of rows) {
      const d = unpack(r);
      if (
        !matchingReady(d) ||
        d.vehicle !== q.v ||
        d.check.vehicle.seats < q.n ||
        d.balance < fee
      )
        continue;
      const km = distance(q.pin || points[q.a], d.pin || points[d.zone]);
      // Favorite requests never silently become an ordinary or distant pickup.
      if (q.favorite === true && (!r.preferred || q.target !== d.ref || d.favoriteRequests === false || km > FAVORITE_POLICY.pickupRadiusKm)) continue;
      if (km > 5 && (price.tariff || price.tariffPending || !(r.link && q.target === d.ref))) continue;
      const { ref, votes, vehicle: v, name: driver, photoTag: tag } = d,
        { make, model, year, color, seats } = d.check.vehicle;
      const rating = votes ? Math.round((d.sum * 100) / votes) / 100 : 0,
        sponsored = ad(d)?.state === "active",
        performance = monthlyPerformance(d);
      const badge = performance.monthlyTopRated ? "Top rated · 30 days" : "";
      choices.push({
        d,
        km,
        card: {
          ref,
          votes,
          v,
          driver,
          tag,
          make,
          model,
          year,
          color,
          seats,
          rating,
          sponsored,
          badge,
          ...performance,
          status: "Online",
          previous: !!r.link,
          preferred: !!r.preferred,
          far: km > 5,
        },
      });
    }
    return organicChoices(choices);
  }
  async book(u, q) {
    check(q.favorite == null || typeof q.favorite === "boolean");
    check(q.favorite !== true || typeof q.target === "string", "Choose a saved favorite driver first.");
    const legacy = quote(q);
    if(this.roadFares && q.v===2 && ["preview","discover","fareQuote"].includes(q.op)) await refreshFuel(this.db);
    const saved = await activeTariff(this.db,q.v);
    const policy=this.roadFares?pilotPolicy(q.v,saved):saved;
    if (q.op === "fareQuote") {
      check(policy,"No approved tariff is active for this vehicle.");
      check(q.consent===true,"Confirm road-distance calculation first.");
      const road=await requestFareDistance(this.db,this.env,{owner:u.id,session:this.session,from:q.pin||points[q.a],to:points[q.b],vehicle:q.v});
      const offer=await makeFareOffer(this.env.MW_PEPPER,this.session,q,policy,this.settingRev,road.meters,road.minutes);
      return {...priceFor(policy,road.meters,q.n,this.rate,road.minutes),priceQuote:offer};
    }
    const reading=q.op==="preview"||q.op==="discover";
    const price=policy ? reading ? {...legacy,feeCents:0,tariffPending:true} :
      await verifyFareOffer(this.env.MW_PEPPER,this.session,q,policy,this.settingRev,this.rate) : legacy;
    check(reading || policy || q.priceQuote==null,"Fare rules changed. Check the fare again.");
    const choices = await this.choices(u, q, price),
      pick = choices.find((x) => q.target == null || x.card.ref === q.target);
    if (q.op === "preview" || q.op === "discover") {
      const card = pick?.card;
      if (card?.tag && card.tag !== q.known)
        card.jpeg = await this.readPhoto(pick.d);
      // Include the selected exterior once; each shelf reuses its public card.
      const cards = choices.map(({ card: { jpeg, ...card } }) => card);
      return {
        available: card || null,
        choices: cards,
        sponsored: sponsoredSelection(cards, u.id),
        monthlyTopRated: cards.filter((c) => c.monthlyTopRated).sort((a, b) =>
          b.monthlyRating - a.monthlyRating || b.monthlyVotes - a.monthlyVotes),
        discoveryPolicy,
        ...(policy ? { tariffVersion:policy.version,tariffRev:this.settingRev } : {}),
      };
    }
    check(
      pick && ["Cash", "GCash", "Maya"].includes(q.method),
      q.favorite === true ? "Your favorite driver is unavailable. Choose another driver or find a nearby ride." : "Driver unavailable. Select again.",
    );
    const { a, b, v, n, method } = q,
      tid = id();
    const data = {
      a,
      b,
      v,
      n,
      method,
      pin: q.pin || null,
      custom: !!q.pin,
      ...price,
      rate: this.rate,
      direct: !!q.target,
      ...(q.favorite === true ? { favorite: true } : {}),
      km: pick.km,
      expires: Date.now() + (q.favorite === true ? FAVORITE_POLICY.responseSeconds * 1000 : 600000),
      rotate: Date.now() + 45000,
    };
    pick.d.lastOfferedAt = Date.now();
    this.save(pick.d);
    this.guard("SELECT 1 FROM settings WHERE rev=?", this.settingRev);
    // The database clock also protects a scheduled activation between preview and insert.
    this.guard("SELECT 1 WHERE coalesce(("+activeSQL.replace("<=?","<=CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)") +"),'')=?",q.v,saved?.version||"");
    if (policy) this.guard("SELECT 1 WHERE ? > CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)",q.priceQuote.expires);
    if (q.favorite === true) this.guard("SELECT 1 FROM links WHERE p=? AND d=? AND preferred=1", u.id, pick.d.id);
    this.add(
      "INSERT INTO rides(id,p,d,stage,stamp,data) VALUES(?,?,?,1,?,?)",
      tid,
      u.id,
      pick.d.id,
      Date.now(),
      json(data),
    );
    this.audit("request", tid, { fare: data.fare, rate: data.rate, favorite: data.favorite === true, tariffVersion:data.tariff?.version||null });
    await this.commit();
    return this.state(u);
  }
  close(t, d, paid, passenger) {
    if (paid) {
      this.money(d, -feeFor(t), "Ride commission", t.id);
      this.save(d);
      this.add(
        "INSERT INTO links(p,d,link) VALUES(?,?,?) ON CONFLICT(p,d) DO NOTHING",
        t.p,
        t.d,
        id(),
      );
    }
    const {
      id: ride,
      p,
      d: driver,
      rev,
      a,
      b,
      v,
      n,
      method,
      fare,
      rate,
      custom,
      offered,
      favorite,
      tariff,
      feeCents,
    } = t;
    this.store({
      id: ride,
      p,
      d: driver,
      rev,
      a,
      b,
      v,
      n,
      method,
      fare,
      rate,
      custom,
      offered,
      ...(favorite === true ? { favorite: true } : {}),
      ...(tariff ? {tariff,feeCents} : {}),
      // Freeze display fields at settlement. Never retain pins, GPS or documents.
      receipt: paid ? {
        passenger, driver: d.name, vehicle: d.check.vehicle,
      } : undefined,
      s: paid ? 6 : 7,
      extra: paid ? t.extra || 0 : 0,
    });
  }
  async rotate(t, d) {
    if (!t.direct && t.expires > Date.now() && !t.extra) {
      const skipped = [...(t.skipped || []), t.d];
      const candidate = (await this.choices({ id: t.p }, t, t, t.rate)).find(
        (r) => !skipped.includes(r.d.id) && r.d.balance >= feeFor(t),
      );
      if (candidate) {
        candidate.d.lastOfferedAt = Date.now();
        this.save(candidate.d);
        this.store({
          ...t,
          d: candidate.d.id,
          skipped,
          km: candidate.km,
          rotate: Date.now() + 45000,
        });
        this.audit("reassign", t.id);
        return;
      }
    }
    this.close(t, d, false);
    this.audit("release", t.id);
  }
  async application(u, q) {
    const c = u.check,
      draft = q.op === "saveApplication";
    check(
      !online(u) &&
        c.state !== "pending" &&
        q.revision === c.revision &&
        integer(q.step, 0, 4),
    );
    const {
      clean: f,
      v,
      error,
    } = checkApplication(q.application, Date.now(), 4, draft);
    check(!error, error);
    if (draft) c.draft = { fields: f, step: q.step };
    else {
      check(q.attest === true);
      const categoryChanged = v !== u.vehicle, placement = ad(u);
      check(!categoryChanged || placement?.state !== "active",
        "Your active sponsorship reserves a place in the current vehicle category. Wait until it expires or ask Super Admin to end it before changing categories. You can still update details within the same category.");
      // Moving an uncharged request to another category joins that category's
      // queue now; it cannot keep an earlier place earned in a different pool.
      if (categoryChanged && placement?.state === "pending")
        placement.requestedAt = Date.now();
      const { color, make, model, type, number, year, seats } = f;
      u.check = {
        state: "pending",
        fields: f,
        revision: c.revision + 1,
        vehicle: {
          color,
          make,
          model,
          type,
          number,
          year: +year,
          seats: +seats,
        },
        documents: [
          "license",
          "receipt",
          "registration",
          "insurance",
          "permit",
          "authority",
        ]
          .filter((k) => f[k])
          .map((k) => ({ label: k, code: "TEST-" + f[k] })),
      };
      u.vehicle = v;
      u.online = false;
      clearMatching(u);
      delete u.photoTag;
      this.add("DELETE FROM media WHERE driver=?", u.id);
    }
  }
  async act(token, q, ip) {
    this.session = await sign(this.env.MW_PEPPER, "session:" + token);
    const row = await this.first(
      "SELECT a.id,a.profile,a.rev,a.role,s.expires AS sessionExpiry FROM sessions s JOIN accounts a ON a.id=s.owner WHERE s.digest=? AND s.expires>?",
      this.session,
      Date.now(),
    );
    check(row, "Sign in again.", 401);
    const u = unpack(row),
      driver = u.role === "driver",
      { op } = q;
    this.actor = u.id;
    check(!u.disabled, "Sign in again.", 401);
    check(
      q.role === u.role || (op.startsWith("live") && q.role == null && driver),
    );
    if (op === "switchMode") {
      const result = await this.switchMode(u,q,ip,row.sessionExpiry);
      if (!this.browser) return result;
      this.cookies.push(browserCookie(this.browser.selector, "", 0));
      return this.bindBrowser(result, this.browser.persistent, row.sessionExpiry - Date.now());
    }
    let t = await this.active(u);
    if (op === "previewMap") {
      check((!t || t.s===1) && (!driver || approved(u)), "Map preview unavailable.",403);
      return navigationMapResource(this.db,this.env,{owner:u.id,session:this.session,ride:null},q.resource);
    }
    if (op === "navigationMap") {
      check(t && t.id === q.id && [2,3,4].includes(t.s), "Active ride required.", 403);
      return navigationMapResource(this.db, this.env,
        { owner: u.id, session: this.session, ride: t.id },
        q.resource === "style" ? navigationStyleURL : q.resource);
    }
    if (op === "route") {
      check(driver && t && q.id === t.id && q.s === t.s && [2, 4].includes(t.s),
        "Routing is available only to the assigned driver on the current ride leg.", 403);
      return requestRoute(this.db, this.env, { trip: t, driver: u, session: this.session,
        consent: q.consent, reason: q.reason || "start" });
    }
    if (t?.s === 1) {
      const d = driver ? u : await this.user(t.d);
      if (
        !online(d) ||
        t.expires <= Date.now() ||
        (!t.direct && t.rotate <= Date.now())
      ) {
        await this.rotate(t, d);
        await this.commit();
        t = await this.active(u);
      }
    }
    if (op === "get") {
      if (t?.live && liveDeadline(t.live) <= Date.now()) {
        // Keep the timestamp for replay rejection, discard the stale coordinates.
        this.add(
          "UPDATE rides SET data=json_remove(data,'$.live') WHERE id=? AND rev=?",
          t.id,
          t.rev,
        );
        await this.commit();
      }
      if (driver && u.online) {
        const now = Date.now();
        let changed = false;
        if (!online(u)) {
          u.online = false;
          clearMatching(u);
          changed = true;
        } else {
          if (now - u.seen >= 30000) {
            u.seen = now;
            changed = true;
          }
          // Use existing polls and limit writes to one per 15 seconds.
          // No passenger location is collected by this operation.
          const fix = !t && u.matchingSource === "gps" ? matchingFix(q.matchingFix, now) : null;
          if (fix && fix.time > (u.matchingAt || 0) &&
              now - (u.matchingWrittenAt || 0) >= MATCH_WRITE) {
            storeMatching(u, fix, now);
            changed = true;
          }
        }
        if (changed) {
          this.save(u);
          await this.commit();
        }
      }
      return this.state(u,t);
    }
    if (op === "logout") {
      if (this.browser) this.cookies.push(browserCookie(this.browser.selector, "", 0));
      if (driver) {
        u.online = false;
        clearMatching(u);
        this.save(u);
        if (t) {
          delete t.weakGps;
          delete t.sid;
          delete t.lastFix;
          delete t.live;
          this.store(t);
        }
      }
      this.add("DELETE FROM sessions WHERE digest=?", this.session);
      this.session = null;
      this.audit(op, u.id);
      await this.commit();
      return {};
    }
    if (driver && ["submitCheck", "saveApplication"].includes(op)) {
      check(!t);
      this.guard(
        "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
        u.id,
      );
      await this.application(u, q);
      this.save(u);
    } else if (
      driver &&
      [
        "online",
        "offline",
        "vehiclePhoto",
        "ownPhoto",
        "promote",
        "withdrawAd",
      ].includes(op)
    ) {
      check(approved(u));
      if (op === "ownPhoto") return { jpeg: await this.readPhoto(u) };
      if (op === "promote") {
        check(!ad(u) && q.amount === 25 && u.balance >= 2500);
        u.ad = { id: id(), state: "pending", requestedAt: Date.now() };
      } else if (op === "withdrawAd") {
        check(u.ad?.state === "pending");
        delete u.ad;
      } else {
        check(!t);
        this.guard(
          "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
          u.id,
        );
        if (op === "online") {
          check(integer(q.zone, 0, 5) && (q.pin == null || pin(q.pin)));
          const now = Date.now();
          const fix = q.matchingFix == null ? null : matchingFix(q.matchingFix, now);
          check(q.matchingFix == null || fix, "Fresh, accurate GPS is required. Retry or explicitly use a selected landmark.");
          clearMatching(u);
          Object.assign(u, { online: true, zone: q.zone, pin: q.pin || null,
            matchingSource: "manual", seen: now });
          if (fix) storeMatching(u, fix, now);
        } else if (op === "offline") {
          u.online = false;
          clearMatching(u);
        } else {
          check(!online(u) && q.revision === u.check.revision);
          if (q.remove === true) {
            delete u.photoTag;
            this.add("DELETE FROM media WHERE driver=?", u.id);
          } else {
            check(q.share === true);
            u.photoTag = id();
            const ciphertext = await photo(
              this.env.MW_MEDIA,
              u.photoTag,
              q.jpeg,
            );
            this.add(
              "INSERT INTO media VALUES(?,?,?) ON CONFLICT(driver) DO UPDATE SET tag=excluded.tag,ciphertext=excluded.ciphertext",
              u.id,
              u.photoTag,
              ciphertext,
            );
          }
        }
      }
      this.save(u);
    } else if (driver && op === "favoriteRequests") {
      check(typeof q.enabled === "boolean" && !t);
      this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)", u.id);
      u.favoriteRequests = q.enabled;
      this.save(u);
    } else if (!driver && op === "previous") {
      const rows = await this.all(
        "SELECT a.id,a.role,a.rev,a.profile,l.link,l.preferred,EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6) AS busy FROM links l JOIN accounts a ON l.d=a.id WHERE l.p=?",
        u.id,
      );
      return {
        drivers: rows.map((r) => {
          const d = unpack(r),
            { color, model } = d.check.vehicle;
          return {
            driver: d.name,
            ref: d.ref,
            link: r.link,
            preferred: !!r.preferred,
            favoriteRequests: d.favoriteRequests !== false,
            color,
            model,
            v: d.vehicle,
            status: r.busy ? "Busy" : matchingReady(d) ? "Online" : online(d) ? "Location paused" : "Offline",
          };
        }),
        favoritePolicy: FAVORITE_POLICY,
      };
    } else if (!driver && op === "prefer") {
      check(typeof q.on === "boolean");
      this.guard("SELECT 1 FROM links WHERE p=? AND link=?", u.id, q.id);
      if (q.on) {
        const count = await this.first("SELECT count(*) AS n FROM links WHERE p=? AND preferred=1 AND link<>?", u.id, q.id);
        check(count.n < FAVORITE_POLICY.maxFavorites, "You can save up to 10 favorite drivers. Remove one first.");
        this.guard("SELECT 1 WHERE (SELECT count(*) FROM links WHERE p=? AND preferred=1 AND link<>?)<?", u.id, q.id, FAVORITE_POLICY.maxFavorites);
      }
      this.add(
        "UPDATE links SET preferred=? WHERE p=? AND link=?",
        +q.on,
        u.id,
        q.id,
      );
    } else if (!driver && op === "reviewRide") {
      const r = trip(
        await this.first(
          "SELECT * FROM rides WHERE id=? AND p=? AND stage=6",
          q.id,
          u.id,
        ),
      );
      check(r && !r.stars && integer(q.stars, 1, 5));
      const d = await this.user(r.d);
      const ratedAt = Date.now();
      d.votes++;
      d.sum += q.stars;
      recordCompletedRating(d, q.stars, ratedAt);
      this.save(d);
      this.guard("SELECT 1 FROM rides WHERE id=? AND rev=?", r.id, r.rev);
      this.add(
        "UPDATE rides SET data=json_set(data,'$.stars',?,'$.ratedAt',?),rev=rev+1 WHERE id=?",
        q.stars,
        ratedAt,
        r.id,
      );
    } else if (!driver && !t && ["preview", "discover", "request", "fareQuote"].includes(op))
      return this.book(u, q);
    else {
      check(t && q.id === t.id);
      const d = driver ? u : await this.user(t.d),
        { s } = t;
      if (op === "message" || op === "shareNumber") {
        check(integer(s, 2, 5), "Chat requires an accepted ride.");
        check(typeof q.text === "string");
        if (op === "message") {
          const text = q.text.trim(),
            at = Date.now();
          check(
            text.length &&
              text.length <= 400 &&
              !/[\x00-\x08\x0b-\x1f\x7f]/.test(text),
            "Enter a message up to 400 characters.",
          );
          const messages = t.messages || [];
          const last = messages.findLast((m) => m.from === u.role);
          check(
            !last || at - last.at >= 1000,
            "Please wait a moment before sending again.",
          );
          t.messages = [...messages.slice(-39), { from: u.role, text, at }];
        } else {
          t.contacts ||= {};
          if (q.text === "") delete t.contacts[u.role];
          else {
            const number = q.text.replace(/[ ()-]/g, "").replace(/^\+?63/, "0");
            check(
              /^09\d{9}$/.test(number) &&
                (await this.first(
                  "SELECT 1 FROM accounts WHERE id=? AND phone=?",
                  u.id,
                  await sign(this.env.MW_PEPPER, "phone:" + number),
                )),
              "Enter your sign-in mobile number.",
            );
            t.contacts[u.role] = "+63" + number.slice(1);
          }
        }
        this.store(t);
        await this.commit();
        return this.state(await this.user(u.id));
      }
      if (op === "tripPhoto" && !driver && s >= 2)
        return { jpeg: await this.readPhoto(d) };
      if (op.startsWith("live")) {
        check(
          driver &&
            integer(s, 2, 4) &&
            typeof q.sid === "string" &&
            /^[0-9a-f]{32}$/.test(q.sid),
        );
        if (op === "liveStart") {
          delete t.live;
          delete t.weakGps;
          t.sid = q.sid;
          t.lastFix = 0;
        } else {
          check(q.sid === t.sid);
          if (op === "liveStop") {
            delete t.live;
            delete t.weakGps;
            delete t.sid;
            delete t.lastFix;
          } else if (op === "liveFix") {
            check(
              pin(q.pos) &&
                Number.isFinite(q.accuracy) &&
                q.accuracy >= 0 &&
                q.accuracy <= 100 &&
                Number.isFinite(q.time) &&
                Math.abs(Date.now() - q.time) <= 30000 &&
                q.time > t.lastFix,
            );
            t.live = {
              pos: q.pos,
              accuracy: q.accuracy,
              time: q.time,
              at: Date.now(),
            };
            delete t.weakGps;
            t.lastFix = q.time;
          } else {
            check(op === "liveCheck");
            if (q.weak !== true || t.weakGps) return {};
            // Only a quality flag. No inaccurate coordinates are uploaded.
            t.weakGps = true;
            this.store(t);
            await this.commit();
            return {};
          }
        }
        this.store(t);
        if (op !== "liveFix") this.audit(op, t.id);
        await this.commit();
        return {};
      }
      if (op === "confirmPayment" && driver && s === 5 && t.offered)
        this.close(t, d, true, (await this.user(t.p)).name);
      else if (op === "cancel" && s <= 3 && (!driver || s >= 2) && q.s === s)
        this.close(t, d, false);
      else if (op === "skip" && s === 1 && driver) await this.rotate(t, d);
      else {
        if (
          op === "proposePickup" &&
          driver &&
          s === 1 &&
          t.direct &&
          !t.favorite &&
          !t.tariff &&
          t.km > 5 &&
          !t.extra
        ) {
          check(
            integer(q.amount, 1, 100) &&
              d.balance >= (t.fare + q.amount) * t.rate,
          );
          t.extra = q.amount;
        } else if (
          op === "approvePickup" &&
          !driver &&
          s === 1 &&
          t.extra &&
          t.extra === q.amount
        ) {
          t.fare += t.extra;
          t.s = 2;
        } else if (op === "accept" && driver && s === 1 && !t.extra) t.s = 2;
        else if (op === "advance" && driver && integer(s, 2, 4) && s === q.s) {
          t.s++;
          if (t.s === 5) {
            delete t.live;
            delete t.weakGps;
            delete t.sid;
            delete t.lastFix;
          }
        } else if (op === "offerPayment" && !driver && s === 5 && !t.offered)
          t.offered = Date.now();
        else check(false);
        this.store(t);
      }
    }
    this.audit(op, /^[a-f0-9]{32}$/.test(q.id) ? q.id : u.id, {
      amount: q.amount,
      stars: q.stars,
      stage: q.s,
    });
    await this.commit();
    return this.state(await this.user(u.id));
  }
  async report() {
    if(this.roadFares) await refreshFuel(this.db);
    const rows = await this.all(
      "SELECT id,rev,role,profile FROM accounts WHERE role='driver'",
    );
    const sponsorshipRows = await this.sponsorshipRows();
    const drivers = rows.map((r) => {
      const u = unpack(r),
        { id, name, balance, check, votes, sum, rev } = u;
      delete check.draft;
      if (check.state === "approved" && check.expires <= Date.now())
        check.state = "expired";
      return {
        id,
        name,
        balance,
        check,
        votes,
        rating: votes ? +(sum / votes).toFixed(2) : 0,
        rev,
        ad: ad(u),
        vehicle: u.vehicle,
        sponsorship: this.sponsorshipSummary(u.vehicle, u.id, sponsorshipRows),
        online: online(u),
      };
    });
    const rides = (await this.all("SELECT * FROM rides WHERE stage<6")).map(
      (row) => {
        const { id, p, d, s, fare, extra, method, offered, rev, expires } = trip(row);
        // Expose only the unaccepted offer's expiry, never location or chat.
        return { id, p, d, s, fare, extra, method, offered, rev,
          ...(s === 1 && Number.isFinite(expires) ? { expires } : {}) };
      },
    );
    const totals = await this.first(
      "SELECT count(*) AS n, coalesce(sum(json_extract(data,'$.fare')),0) AS gross,coalesce(sum(coalesce(json_extract(data,'$.feeCents'),round(json_extract(data,'$.fare')*json_extract(data,'$.rate')))),0) AS fees FROM rides WHERE stage=6",
    );
    const generatedAt = Date.now();
    const today = Math.floor((generatedAt + PHT_OFFSET) / DAY);
    const firstDay = today - OVERVIEW_DAYS + 1;
    const counts = await this.all(
      `SELECT CAST((stamp + ?) / ? AS INTEGER) AS day,
              sum(stage=6) AS settled, sum(stage=7) AS cancelled
       FROM rides
       WHERE stage>=6 AND stamp>=? AND stamp<=?
       GROUP BY day`,
      PHT_OFFSET, DAY, firstDay * DAY - PHT_OFFSET, generatedAt,
    );
    const countsByDay = new Map(counts.map((row) => [row.day, row]));
    const rideActivity = Array.from({ length: OVERVIEW_DAYS }, (_, i) => {
      const day = firstDay + i;
      const { settled = 0, cancelled = 0 } = countsByDay.get(day) ?? {};
      return { date: new Date(day * DAY).toISOString().slice(0, 10), settled, cancelled };
    });
    const recent = (
      await this.all(
        "SELECT * FROM rides WHERE stage>=6 ORDER BY stamp DESC, id DESC LIMIT 30",
      )
    ).map((r) => {
      const t = trip(r);
      return [
        r.id.slice(0, 8),
        t.s,
        t.fare,
        t.s === 6 ? feeFor(t) : 0,
        t.method,
        t.extra,
        t.stars,
        r.stamp,
      ];
    });
    const events = await this.all(
      "SELECT * FROM audit ORDER BY seq DESC LIMIT 60",
    );
    const wallet = await this.all(
      "SELECT * FROM wallet ORDER BY at DESC LIMIT 60",
    );
    const accounts = await this.all(
      "SELECT id,role,rev,json_extract(profile,'$.name') AS name,coalesce(json_extract(profile,'$.disabled'),0) AS disabled FROM accounts ORDER BY role,name",
    );
    const passengers = accounts.length - drivers.length;
    return {
      drivers,
      discoveryPolicy,
      favoritePolicy: FAVORITE_POLICY,
      tariffPolicies: await tariffReport(this.db,Date.now(),this.roadFares),
      sponsorshipCapacity: [0, 1, 2].map((vehicle) => {
        const { queuePosition, ...capacity } = this.sponsorshipSummary(vehicle, null, sponsorshipRows);
        return capacity;
      }),
      accounts,
      rides,
      wallet,
      events,
      passengers,
      active: rides.length,
      rate: this.rate,
      rev: this.settingRev,
      totals: [totals.n, totals.gross, totals.fees],
      recent,
      rideActivity,
      generatedAt,
      routingUsage: await this.usage(),
    };
  }
  async admin(q) {
    const { op, id: k } = q;
    if (op === "routingUsage") return { routingUsage: await this.usage() };
    let detail = {};
    if (op === "tariffDraft" || op === "tariffApprove") {
      check(q.rev===this.settingRev,"Settings changed. Refresh and review again.");
      this.guard("SELECT 1 FROM settings WHERE rev=?",q.rev);
      if (op==="tariffDraft") {
        detail=validateDraft(q);
        if(this.roadFares)validatePilotPolicy(detail);
        this.audit("tariffDraft",id(),detail);
      } else {
        check(q.attest===true && typeof k==="string","Confirm the official authority and charging rules before approval.");
        const row=await this.first("SELECT detail FROM audit WHERE action='tariffDraft' AND target=?",k);
        check(row,"Tariff draft not found.");
        this.guard("SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM audit WHERE action='tariffApprove' AND target=?)",k);
        detail=validateDraft(JSON.parse(row.detail));
        if(this.roadFares)validatePilotPolicy(detail);
        if (!detail.effectiveAt) detail.effectiveAt=Math.floor(Date.now()/1000)*1000;
        this.audit("tariffApprove",k,detail);
      }
      this.add("UPDATE settings SET rev=rev+1 WHERE id=1");
      this.settingRev++;
      await this.commit();
      return this.report();
    } else if (op === "rate") {
      check(integer(q.rate, 0, 100) && q.rev === this.settingRev);
      this.guard("SELECT 1 FROM settings WHERE rev=?", q.rev);
      this.add("UPDATE settings SET rate=?,rev=rev+1 WHERE id=1", q.rate);
      detail = { from: this.rate, to: q.rate };
      this.rate = q.rate;
      this.settingRev++;
    } else if (["disable", "enable", "signOut"].includes(op)) {
      check(typeof q.note === "string" && q.note.trim().length >= 3);
      const u = await this.user(k);
      check(u.rev === q.rev);
      this.guard(
        "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE (p=? OR d=?) AND stage<6)",
        k,
        k,
      );
      if (op !== "signOut") {
        check(!!u.disabled === (op === "enable"));
        u.disabled = op === "disable";
      }
      if (u.role === "driver") {
        u.online = false;
        clearMatching(u);
      }
      this.save(u);
      this.add("DELETE FROM sessions WHERE owner=?", k);
      detail = { note: q.note.slice(0, 160) };
    } else if (op === "releaseExpiredOffer") {
      const t = trip(await this.first("SELECT * FROM rides WHERE id=?", k));
      check(t && t.rev === q.rev && t.s === 1 &&
        Number.isFinite(t.expires) && t.expires <= Date.now(),
        "Only expired, unaccepted offers may be released here. Refresh the ride.");
      detail = { stage: 1, reason: "Expired unaccepted offer" };
      this.close(t, null, false);
    } else if (op === "cancelRide") {
      const t = trip(await this.first("SELECT * FROM rides WHERE id=?", k));
      check(
        t &&
          t.rev === q.rev &&
          t.s < 4 &&
          typeof q.note === "string" &&
          q.note.trim().length >= 3,
      );
      detail = { note: q.note.slice(0, 160), stage: t.s };
      this.close(t, null, false);
    } else if (op !== "list") {
      const row = await this.first(
        "SELECT id,rev,role,profile FROM accounts WHERE id=? AND role='driver'",
        k,
      );
      check(row);
      const d = unpack(row),
        c = d.check;
      if (["verify", "correction", "rejectDriver"].includes(op)) {
        check(c.state === "pending" && c.revision === q.revision);
        if (op === "verify") {
          c.expires = Math.min(
            Date.now() + 90 * DAY,
            ...[c.fields.expiry, c.fields.insuredUntil, c.fields.permitUntil]
              .filter(Boolean)
              .map((x) => Date.parse(x + "T00:00:00+08:00") + DAY),
          );
          check(c.expires > Date.now());
          c.state = "approved";
        } else {
          c.state = op === "correction" ? "correction" : "rejected";
          c.note = String(q.note || "").slice(0, 160);
        }
        detail = { revision: c.revision, note: c.note };
      } else if (op === "credit") {
        check(
          q.rev === d.rev &&
            q.balance === d.balance &&
            integer(q.amount, 1, 10000),
        );
        this.money(d, q.amount * 100, "Admin test credit");
        detail = { amount: q.amount };
      } else if (op === "suspend") {
        check(
          d.rev === q.rev &&
            approved(d) &&
            typeof q.note === "string" &&
            q.note.trim().length >= 3,
        );
        this.guard(
          "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
          k,
        );
        c.state = "suspended";
        c.note = q.note.slice(0, 160);
        d.online = false;
        clearMatching(d);
        delete d.ad;
        detail = { note: c.note };
      } else {
        const placement = ad(d);
        check(placement && placement.id === q.placement);
        if (op === "approve" && placement.state === "pending") {
          const activatedAt = Date.now();
          const capacity = this.sponsorshipSummary(d.vehicle, d.id,
            await this.sponsorshipRows(d.vehicle), activatedAt);
          const eligibility = capacity.eligibility;
          check(eligibility?.canApprove === true && approved(d) &&
            d.balance >= discoveryPolicy.sponsorshipTestCreditCost * 100,
            (sponsorshipMessages[eligibility?.blockers[0]] || "Eligibility changed. Refresh the sponsorship request.") +
              " The request stays pending and no test credits were charged.");
          this.guard(
            "SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM rides WHERE d=? AND stage<6)",
            k,
          );
          // These checks run inside the same atomic D1 batch as the charge
          // and activation. Parallel admin approvals cannot overbook a slot.
          this.guard(
            `SELECT 1 WHERE (SELECT count(*) FROM accounts WHERE role='driver'
             AND json_extract(profile,'$.vehicle')=?
             AND json_extract(profile,'$.ad.state')='active'
             AND json_extract(profile,'$.ad.ends')>?) < ?`,
            d.vehicle, activatedAt, discoveryPolicy.maxActivePerVehicle,
          );
          this.guard(
            `SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM accounts a WHERE a.role='driver'
             AND json_extract(a.profile,'$.vehicle')=?
             AND json_extract(a.profile,'$.ad.state')='pending'
             AND coalesce(json_extract(a.profile,'$.disabled'),0)=0
             AND json_extract(a.profile,'$.check.state')='approved'
             AND json_extract(a.profile,'$.check.expires')>?
             AND json_extract(a.profile,'$.balance')>=?
             AND NOT EXISTS(SELECT 1 FROM rides WHERE d=a.id AND stage<6)
             AND (coalesce(json_extract(a.profile,'$.ad.requestedAt'),0)<?
               OR (coalesce(json_extract(a.profile,'$.ad.requestedAt'),0)=? AND a.id<?)))`,
            d.vehicle, activatedAt, discoveryPolicy.sponsorshipTestCreditCost * 100,
            placement.requestedAt || 0, placement.requestedAt || 0, d.id,
          );
          this.money(d, -2500, "Sponsored placement", placement.id);
          placement.state = "active";
          placement.startedAt = activatedAt;
          placement.ends = activatedAt + DAY;
        } else if (
          (op === "reject" && placement.state === "pending") ||
          (op === "revoke" && placement.state === "active")
        )
          delete d.ad;
        else check(false);
        detail = { placement: q.placement };
      }
      this.save(d);
    }
    if (op !== "list") {
      this.audit(op, k || "commission", detail);
      await this.commit();
    }
    return this.report();
  }
  bindBrowser(result, persistent, remaining) {
    const selector = result.token.slice(0, 32);
    this.cookies.push(browserCookie(selector, result.token.slice(32),
      persistent ? Math.max(0, Math.floor(remaining / 1000)) : null));
    return {...result, token: (persistent ? "mwp." : "mwt.") + selector};
  }
  async route(request, path) {
    this.cookies = [];
    check(
      request.method === "POST" &&
        request.headers.get("Content-Type")?.split(";")[0] ===
          "application/json",
      "Use JSON POST.",
      405,
    );
    // HTTP/2 uploads can omit Content-Length. Apply the same cap while streaming.
    const limit = path.endsWith("/photo") ? 100000 : 8192;
    check(
      request.body && Number(request.headers.get("Content-Length")) <= limit,
      "Check request size.",
      413,
    );
    const reader = request.body.getReader();
    let length = 0,
      text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      check(length <= limit, "Check request size.", 413);
      text += decoder.decode(value, { stream: true });
    }
    const q = JSON.parse(text + decoder.decode());
    check(q?.id == null || (typeof q.id === "string" && q.id.length <= 64));
    check(q?.amount == null || Number.isSafeInteger(q.amount));
    check(q?.s == null || Number.isSafeInteger(q.s));
    check(q?.stars == null || Number.isSafeInteger(q.stars));
    check(q && typeof q.op === "string" && q.op.length < 32);
    let token =
      request.headers
        .get("Authorization")
        ?.match(/^Bearer ([a-zA-Z0-9._-]+)$/)?.[1] || "";
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const { MW_ADMIN_KEY: key, MW_PEPPER: pepper, MW_MEDIA: media } = this.env;
    check(
      [key, pepper, media].every(
        (v) => typeof v === "string" && v.length >= 32,
      ) && new Set([key, pepper, media]).size === 3,
      "Service not configured.",
      503,
    );
    if (path === "/admin/placements") {
      if (q.op === "unlock") {
        await this.throttle(ip);
        check(equal(key, token), "Check your admin key.", 403);
        const session = id() + id();
        this.add(
          "INSERT INTO owners VALUES(?,?)",
          await sign(key, session),
          Date.now() + 900000,
        );
        this.add("DELETE FROM owners WHERE expires<=?", Date.now());
        this.audit("unlock", "console");
        await this.commit();
        if (request.headers.get("X-MW-Browser") === "1") {
          const selector = session.slice(0,32);
          this.cookies.push(browserCookie("admin-" + selector,session.slice(32),null));
          return {token:"mwa." + selector};
        }
        return { token: session };
      }
      let selector;
      if (/^mwa\.[a-f0-9]{32}$/.test(token)) {
        selector = "admin-" + token.slice(4);
        const prefix = "__Host-mw-" + selector + "=";
        const secret = (request.headers.get("Cookie") || "").split(";")
          .map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
        check(/^[a-f0-9]{32}$/.test(secret || ""), "Unlock the console again.", 403);
        token = token.slice(4) + secret;
      }
      const digest = await sign(key, token);
      // Only a deliberate interaction renews access. Dashboard reads never do.
      if (selector && q.op === "activity") {
        const now = Date.now();
        const renewed = await this.first(
          "UPDATE owners SET expires=MAX(expires,?) WHERE digest=? AND expires>? RETURNING expires",
          now + 900000,digest,now);
        check(renewed,"Unlock the console again.",403);
        return {remaining:renewed.expires-now};
      }
      const owner = token.length === 64 && await this.first(
        "SELECT expires FROM owners WHERE digest=? AND expires>?",digest,Date.now());
      this.adminExpiry = owner?.expires;
      check(
        owner,
        "Unlock the console again.",
        403,
      );
      if (q.op === "lock") {
        if (selector) this.cookies.push(browserCookie(selector,"",0));
        this.add("DELETE FROM owners WHERE digest=?", digest);
        this.audit("lock", "console");
        await this.commit();
        return {};
      }
      if (q.op !== "list")
        this.guard(
          "SELECT 1 FROM owners WHERE digest=? AND expires>?",
          digest,
          Date.now(),
        );
    } else {
      if (q.op === "link")
        check(false, "Legacy accounts remain on the original pilot.");
      if (["signup", "signin"].includes(q.op)) {
        const result = await this.auth(q, ip);
        if (q.browserSession === true && result.token)
          return this.bindBrowser(result, q.remember === true, DAY);
        return result;
      }
      if (/^mw[pt]\.[a-f0-9]{32}$/.test(token)) {
        const selector = token.slice(4);
        const prefix = "__Host-mw-" + selector + "=";
        const secret = (request.headers.get("Cookie") || "").split(";")
          .map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
        check(/^[a-f0-9]{32}$/.test(secret || ""), "Sign in again.", 401);
        this.browser = {selector, persistent: token.startsWith("mwp.")};
        token = selector + secret;
      }
      check(token.length === 64, "Sign in again.", 401);
    }
    if (path === "/api/pilot" && ["previewMap","navigationMap","liveFix","liveCheck","liveStop","liveStart","route"].includes(q.op))
      return this.act(token,q,ip);
    const settings = await this.first(
      "SELECT rate,rev FROM settings WHERE id=1",
    );
    this.rate = settings.rate;
    this.settingRev = settings.rev;
    if (path !== "/admin/placements") return this.act(token, q, ip);
    const result = await this.admin(q);
    return {...result, remaining:Math.max(0,this.adminExpiry-Date.now())};
  }
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url),
      path = url.pathname;
    if (!["/api/pilot", "/api/pilot/photo", "/admin/placements"].includes(path))
      return env.ASSETS.fetch(request);
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    };
    try {
      if (url.hostname.endsWith(".pages.dev"))
        check(url.origin === "https://matiwheels-pilot.pages.dev", "Preview access disabled.", 403);
      const origin = request.headers.get("Origin");
      check(!origin || origin === url.origin, "Origin denied.", 403);
      const pilot = new Pilot(env);
      pilot.roadFares = url.origin === "https://matiwheels-pilot.pages.dev" || env.MW_ROAD_FARES === "true";
      const started=Date.now();
      pilot.sample = ctx?.waitUntil && sampleCapacity();
      let result;
      try { result=await pilot.route(request,path); }
      finally {
        if(pilot.sample)ctx.waitUntil(pilot.sample.save(env.DB,started).catch(()=>{}));
      }
      if (result instanceof Response) return result;
      const response = Response.json(result, { headers });
      for (const cookie of pilot.cookies) response.headers.append("Set-Cookie", cookie);
      return response;
    } catch (e) {
      if (e instanceof Response)
        return new Response(e.body, { status: e.status, headers });
      const invalid =
        e instanceof TypeError ||
        e instanceof SyntaxError ||
        e.name === "InvalidCharacterError";
      return Response.json(
        {
          error: invalid
            ? "Invalid input."
            : "Service unavailable. Please refresh.",
        },
        { status: invalid ? 409 : 503, headers },
      );
    }
  },
};
