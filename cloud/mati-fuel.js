import {pilotPolicy} from "./tariff.js";

const feed="https://raw.githubusercontent.com/sajetarios/MatiWheels/main/fuel/mati-ron91.json";
const DAY=86400000, PHT=8*3600000;
export function observation(data,now){
  if(data?.city!=="Mati City"||data.province!=="Davao Oriental"||data.grade!=="RON 91"||
    data.metric!=="common"||!Number.isSafeInteger(data.cents)||data.cents<5000||data.cents>20000||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.week))return null;
  const start=Date.parse(data.week+"T00:00:00Z");
  if(!Number.isFinite(start)||new Date(start).toISOString().slice(0,10)!==data.week||
    start-PHT>now||now-(start-PHT)>=36*DAY)return null;
  return {week:data.week,cents:data.cents,start:start-PHT};
}
export async function applyObservation(db,data,now=Date.now()){
  const item=observation(data,now);
  if(!item)return false;
  const version="doe-ron91-"+item.week;
  const policy=pilotPolicy(2,{fuelCents:item.cents,version,effectiveAt:item.start,
    fuelSource:"DOE Mindanao · Mati City RON 91 common price · week of "+item.week});
  const detail={...policy,sourceWeek:item.week,automatic:true};
  delete detail.version;
  // A newer report or a manual rate entered since that week takes precedence.
  // One conditional insert keeps simultaneous requests idempotent. Existing
  // booking guards also reject unconfirmed offers from an earlier version.
  const result=await db.prepare(`INSERT INTO audit(at,actor,action,target,detail)
    SELECT ?, 'doe-mati', 'tariffApprove', ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM audit WHERE action='tariffApprove'
      AND json_extract(detail,'$.vehicle')=2
      AND json_extract(detail,'$.effectiveAt') BETWEEN ? AND ?)`)
    .bind(now,version,JSON.stringify(detail),item.start,now).run();
  return result.meta.changes===1;
}
let nextRead=0;
export async function refreshFuel(db){
  if(Date.now()<nextRead)return;
    try{
      const response=await fetch(feed,{redirect:"error",signal:AbortSignal.timeout(2200),
        cf:{cacheEverything:true,cacheTtl:1800}});
      if(!response.ok)throw Error("Unavailable");
      const raw=await response.text();
      if(raw.length>512)throw Error("Invalid size");
      const data=JSON.parse(raw);
      if(!observation(data,Date.now()))throw Error("Stale or invalid");
      await applyObservation(db,data);
      nextRead=Date.now()+3600000;
    }catch{
      nextRead=Date.now()+900000;
      console.warn("Mati RON 91 refresh unavailable. Keeping the last valid tariff.");
    }
}
