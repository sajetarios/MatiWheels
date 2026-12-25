import { check, integer } from "./security.js";
import { monthlyPerformance, organicChoices } from "./discovery.js";
export {
  approved,
  online,
  reachable,
  matchingReady,
  points,
  pin,
  ad,
  FAVORITE_POLICY,
  unpack,
};
const FAVORITE_POLICY = Object.freeze({
  maxFavorites: 10,
  pickupRadiusKm: 5,
  responseSeconds: 30,
});
import "../web/locations.js";
const points = globalThis.matiLocations.map(([,lat,lon])=>[lat,lon]);
export const distance = ([a, b], [x, y]) =>
  Math.hypot((a - x) * 111, (b - y) * 110.4);
import "../web/coverage.js";
const pin = globalThis.matiArea.contains;
const unpack = (row) => ({
  ...JSON.parse(row.profile),
  id: row.id,
  rev: row.rev,
  role: row.role,
});
const approved = (d) =>
  !d.disabled && d.check.state === "approved" && d.check.expires > Date.now();
// A closed browser stops checking in. Keep the driver's shift preference
// separate from the short window in which we can deliver a ride offer.
const online = (d) => approved(d) && (d.online === true || d.online === 1);
const parked = (d, now) => Number.isFinite(d.availableUntil) && d.availableUntil > now && !!d.parkProof;
const reachable = (d, now = Date.now()) =>
  online(d) && (!d.shiftUntil || d.shiftUntil>now) && ((Number.isFinite(d.seen) && d.seen > now - 90000) ||
    parked(d, now));
const MATCH_FRESH = 30000;
// Heartbeats alone must never refresh a GPS location. Explicit fixed pins
// and legacy clients remain supported for controlled pilot tests.
const matchingReady = (d, now = Date.now()) =>
  reachable(d, now) &&
  (parked(d, now) || d.matchingSource !== "gps" ||
    (Number.isFinite(d.matchingAt) &&
      d.matchingAt > now - MATCH_FRESH &&
      pin(d.pin) &&
      Number.isFinite(d.matchingAccuracy) &&
      d.matchingAccuracy > 0 && d.matchingAccuracy <= 50));
const ad = (d) =>
  d.ad?.state === "active" && d.ad.ends <= Date.now() ? null : d.ad;

export function validateParty({v,n,carSeats,payMode,method,op,pedicab}) {
  check(integer(v,0,2) && integer(n,1,[6,1,5][v]), "Select a vehicle with enough seats.");
  check(carSeats === undefined || (v===0 && [4,6].includes(carSeats) && n<=carSeats),
    "Choose a 4- or 6-seater that fits your group.");
  check(payMode === undefined || (v===2 && ["each","group"].includes(payMode)),
    "Choose how to pay for the pedicab.");
  check(pedicab===undefined || v===2 && ["shared","exclusive"].includes(pedicab),"Choose shared or exclusive.");
  if(payMode==="each") check(n>1 && (op!=="request" || method==="Cash"),
    "Use cash for separate payments or choose one group payment.");
}

export function matchDrivers(rows, q, fee, price, paid=false, radius=5) {
  const choices = [];
  for (const r of rows) {
    const d = unpack(r);
    const waived = paid && d.passUntil > Date.now();
    const maxStatic = Math.max(q.a < 10000 ? q.a : -1, q.b < 10000 ? q.b : -1);
    const needsDynamic = q.a >= 10000 || q.b >= 10000;
    if (
      (maxStatic >= (d.locationCount || 6)) ||
      (needsDynamic && (d.locationCount || 6) < points.length) ||
      !matchingReady(d) ||
      d.vehicle !== q.v ||
      !integer(d.check.vehicle.seats, q.n, [6,1,5][q.v]) ||
      (q.carSeats != null && d.check.vehicle.seats !== q.carSeats) ||
      (paid ? !waived && (d.serviceCents||0)<fee : d.balance < fee)
    )
      continue;
    const km = distance(q.pin || q.pickupPos || points[q.a], d.pin || points[d.zone]);
    // Favorite requests never silently become an ordinary or distant pickup.
    if (
      q.favorite === true &&
      (!r.preferred ||
        q.target !== d.ref ||
        d.favoriteRequests === false ||
        km > FAVORITE_POLICY.pickupRadiusKm)
    )
      continue;
    if (
      km > radius &&
      (price.tariff || price.tariffPending || !(r.link && q.target === d.ref))
    )
      continue;
    const { ref, votes, vehicle: v, name: driver, photoTag: tag } = d,
      { make, model, year, color, seats } = d.check.vehicle;
    const rating = votes ? Math.round((d.sum * 100) / votes) / 100 : 0,
      sponsored = ad(d)?.state === "active",
      performance = monthlyPerformance(d);
    const badge = performance.monthlyTopRated ? "Top rated · 30 days" : "";
    choices.push({
      waived,
      pool:r.pool,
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
        ...(q.pedicab==="shared"?{remaining:seats-(r.reserved||0)}:{}),
        rating,
        sponsored,
        badge,
        ...performance,
        status: "Online",
        ...(d.automatic && (d.matchingSource!=="gps" || !(d.matchingAt>Date.now()-60000)) ? {stationary:true} : {}),
        previous: !!r.link,
        preferred: !!r.preferred,
        far: km > 5,
      },
    });
  }
  return organicChoices(choices);
}
export function sendMessage(t, u, q, now = Date.now()) {
  check(integer(t.s, 2, 5) && typeof q.text === "string");
  const text = q.text.trim(),
    at = now;
  check(
    text.length && text.length <= 400 && !/[\x00-\x08\x0b-\x1f\x7f]/.test(text),
    "Enter a message up to 400 characters.",
  );
  const messages = t.messages || [];
  const last = messages.findLast((m) => m.from === u.role);
  check(
    !last || at - last.at >= 1000,
    "Please wait a moment before sending again.",
  );
  t.messages = [...messages.slice(-39), { from: u.role, text, at }];
}
export function transition(t, d, driver, q, now = Date.now()) {
  const { s } = t,
    { op } = q;
  if (op === "confirmPayment" && driver && s === 5 && t.offered)
    return "settle";
  else if (op === "cancel" && s <= 3 && (!driver || s >= 2) && q.s === s)
    return "cancel";
  else if (op === "skip" && s === 1 && driver) return "skip";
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
        integer(q.amount, 1, 100) && (t.waived || (t.monetized ? d.serviceCents||0 : d.balance) >= (t.fare + q.amount) * t.rate),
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
      t.offered = now;
    else check(false);

    return "store";
  }
}
export function closedRide(t, d, paid, passenger) {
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
  return {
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
    ...(t.groupId ? {groupId:t.groupId,carIndex:t.carIndex,carCount:t.carCount,
      groupPercent:t.groupPercent,discountCents:t.discountCents,fullCents:t.fullCents} : {}),
    ...(t.pedicab ? {pedicab:t.pedicab} : {}),
    ...(t.exclusive ? {exclusive:true,carSeats:t.carSeats} : {}),
    ...(t.payMode ? {payMode:t.payMode} : {}),
    ...(favorite === true ? { favorite: true } : {}),
    ...(tariff ? { tariff, feeCents } : {}),
    // Freeze display fields at settlement. Never retain pins, GPS or documents.
    receipt: paid
      ? {
          passenger,
          ...(t.pin ? {pickupLabel:"Custom pickup · "+globalThis.matiArea.name(t.pin)} : t.pickupLabel ? {pickupLabel:t.pickupLabel} : {}),
          ...(t.destPin ? {destLabel:"Custom destination · "+globalThis.matiArea.name(t.destPin)} : t.destLabel ? {destLabel:t.destLabel} : {}),
          driver: d.name,
          vehicle: d.check.vehicle,
        }
      : undefined,
    s: paid ? 6 : 7,
    extra: paid ? t.extra || 0 : 0,
  };
}
