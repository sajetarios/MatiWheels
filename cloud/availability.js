// A confirmed online location remains discoverable for one hour. Only a
// foreground confirmation can extend it; native/background fixes cannot.
export const HOUR = 3600000;
export function endParking(u) {
  for (const field of ["availableUntil","parkProof","parkPoint","automatic"]) delete u[field];
  // Prevent an intentionally ended lease from being restored by legacy support.
  u.availabilityVersion = 1;
}
export function updateMotion(u,fix,km,now) {
  if (fix.moving || km > 0.15) u.movingUntil = now + 45000;
}
export function arm(u, device, expiry, point, now) {
  if (!point || !u.shiftSession ||
      (u.matchingSource === "gps" && !(u.matchingAt > now-30000))) return false;
  const until = Math.min(now + HOUR, expiry, u.check?.expires ?? expiry);
  if (!(until > now)) return false;
  Object.assign(u,{availableUntil:until,parkPoint:[...point],automatic:true,availabilityVersion:1});
  // Push improves request delivery, but is not permission to be shown on a map.
  if (device?.proof) u.parkProof = device.proof;
  else delete u.parkProof;
  return true;
}
export function needsFix(d,now=Date.now()){
  const at=d.matchingSource==="gps" ? d.matchingAt : d.matchingConfirmedAt ?? d.seen;
  return !!d.automatic && !(at>now-30000);
}
// A revoked/expired online session ends discovery even if the last heartbeat
// is recent. Retain older push-bound clients during their original deadline.
export const validBinding = `EXISTS (
 SELECT 1 FROM sessions s WHERE s.owner=a.id AND s.expires>? AND
 (s.digest=json_extract(a.profile,'$.shiftSession') OR EXISTS (
   SELECT 1 FROM alert_devices ad WHERE ad.owner=a.id AND ad.role='driver'
   AND ad.session=s.digest AND ad.proof=json_extract(a.profile,'$.parkProof')
   AND ad.until_ms>?)))`;
export function checkedProfile(row,now=Date.now()){
  const d=JSON.parse(row.profile);
  if (!row.bound) {
    if (!d.shiftSession && !d.parkProof) return row;
    endParking(d);
    d.seen=0;
    d.shiftUntil=0;
  } else if (d.availabilityVersion!==1 && !d.availableUntil && d.shiftSession && d.shiftUntil>now) {
    // Existing drivers already explicitly went online. Honor only what remains
    // of that original hour; reading the map must never start another hour.
    const at=d.matchingSource==="gps" ? d.matchingAt : d.matchingConfirmedAt ?? d.seen;
    const until=Math.min(d.shiftUntil,at+HOUR,d.check?.expires ?? 0);
    if (Number.isFinite(at) && at<=now+2000 && until>now &&
        (d.matchingSource!=="gps" || (d.pin && d.matchingAccuracy>0 && d.matchingAccuracy<=50))) {
      Object.assign(d,{availableUntil:until,automatic:true});
      if(d.pin)d.parkPoint=d.pin;
    }
  }
  return {...row,profile:JSON.stringify(d)};
}
