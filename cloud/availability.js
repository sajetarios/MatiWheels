// Only a foreground driver session can extend the stationary deadline.
// Native GPS can update position during that window, never extend it.
export const HOUR = 3600000;
export function endParking(u) {
  for (const field of ["availableUntil","parkProof","parkPoint","automatic"]) delete u[field];
}
export function updateMotion(u,fix,km,now) {
  if (fix.moving || km > 0.15) {
    endParking(u);
    u.movingUntil = now + 45000;
  }
}
export function arm(u, device, expiry, point, now) {
  if (!device || u.movingUntil > now || !point ||
      (u.matchingSource === "gps" && !(u.matchingAt > now-30000))) return false;
  const until = Math.min(now + HOUR, device.until_ms, expiry);
  if (!(until > now)) return false;
  Object.assign(u,{availableUntil:until,parkProof:device.proof,parkPoint:point,automatic:true});
  return true;
}
export function needsFix(d,now=Date.now()){
  return !!d.automatic && (d.matchingSource!=="gps" || !(d.matchingAt>now-30000));
}
// Validate the actual push binding even when the 90-second heartbeat still qualifies.
export const validBinding = `EXISTS (
 SELECT 1 FROM alert_devices ad JOIN sessions s ON s.digest=ad.session AND s.owner=a.id
 WHERE ad.owner=a.id AND ad.role='driver' AND ad.proof=json_extract(a.profile,'$.parkProof')
 AND ad.until_ms>? AND s.expires>?)`;
export function checkedProfile(row){
  if (row.bound) return row;
  const d=JSON.parse(row.profile);
  if (!d.parkProof) return row;
  endParking(d);
  return {...row,profile:JSON.stringify(d)};
}
