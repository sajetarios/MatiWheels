import {checkedProfile} from "./availability.js";
import {unpack,matchingReady,points,pin,distance} from "./ride-rules.js";

export const NEARBY_RADIUS_KM=5;
// Public online locations only: never read a ride's live fix, passenger,
// destination, route, phone, plate, or private account identifier.
export function nearbyDrivers(rows,center,owner,now=Date.now()) {
  const drivers=[];
  for(const row of rows){
    const d=unpack(checkedProfile(row,now));
    const point=d.pin || points[d.zone];
    if(!matchingReady(d,now) || !pin(point) || ![0,1,2].includes(d.vehicle) ||
       distance(center,point)>NEARBY_RADIUS_KM || typeof d.ref!=="string")continue;
    const locationAt=d.matchingSource==="gps" ? d.matchingAt : d.matchingConfirmedAt ?? d.seen;
    const availableUntil=Math.min(d.availableUntil || (d.seen+90000),d.shiftUntil || Infinity,d.check.expires);
    if(!Number.isFinite(locationAt) || !(availableUntil>now))continue;
    drivers.push({ref:d.ref,vehicle:d.vehicle,point,locationAt,availableUntil,
      stationary:d.matchingSource!=="gps" || locationAt<=now-30000,
      own:d.id===owner,status:row.busy?"busy":"available"});
  }
  return drivers.sort((a,b)=>distance(center,a.point)-distance(center,b.point) || a.ref.localeCompare(b.ref));
}
