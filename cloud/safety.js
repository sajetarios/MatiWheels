import {notify} from "./alerts.js";
import {check,id} from "./security.js";

const grace = 60000;
const automatic = ["Long stop","Off route"];

// Only the current shared fix carries detector memory. Never retain a GPS trail.
export function detect(t,fix,distance) {
  if(t.s!==4 || fix.accuracy>35)return;
  const last=t.live;
  const prior=last && fix.time-last.time<30000 && !t.weakGps ? last.watch : null;
  const off=fix.routeProgress?.away>200;
  const watch=fix.watch={
    anchor:prior?.anchor || fix.pos,
    since:prior?.since ?? fix.time,
    off:off ? prior?.off ?? fix.time : null
  };
  if(distance(watch.anchor,fix.pos)>.06){
    watch.anchor=fix.pos;
    watch.since=fix.time;
  }
  if(off && fix.time-watch.off>=45000){
    watch.off=fix.time;
    return "Off route";
  }
  if(fix.time-watch.since>=300000){
    watch.since=fix.time;
    return "Long stop";
  }
}

export function record(p,ride,source,now=Date.now()){
  const auto=automatic.includes(source),caseId=id();
  p.add(`INSERT INTO safety_cases(id,ride,source,opened)
    SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM safety_cases WHERE ride=? AND source=?
    AND (closed IS NULL OR closed>?)) ON CONFLICT DO NOTHING`,caseId,ride,source,now,ride,source,auto?now-600000:now);
  notify(p,"admin","safety",caseId,auto?"Ride safety check":"SOS received","Open Safety & SOS to review this case.",null,now+3600000,"",auto?grace:0);
}

export async function raise(p,t,u,q){
  check(t && t.id===q.id && t.s>=2 && t.s<=5 && (u.role==="driver"?t.d:t.p)===u.id,"Ride unavailable.",403);
  p.guard("SELECT 1 FROM rides WHERE id=? AND p=? AND d=? AND stage BETWEEN 2 AND 5",t.id,t.p,t.d);
  if(q.op==="safe"){
    check(u.role==="passenger" && typeof q.caseId==="string","Passenger check-in only.",403);
    const now=Date.now();
    p.guard("SELECT 1 FROM safety_cases WHERE id=? AND ride=? AND source IN ('Long stop','Off route') AND closed IS NULL AND acknowledged IS NULL AND opened>?",q.caseId,t.id,now-grace);
    p.add("UPDATE safety_cases SET closed=?,outcome='Passenger confirmed safe' WHERE id=?",now,q.caseId);
  }else record(p,t.id,u.role);
  await p.commit();
  return {received:true};
}

export async function participant(p,t,role){
  const rows=await p.all("SELECT id,source,opened,acknowledged FROM safety_cases WHERE ride=? AND closed IS NULL",t.id);
  const own=rows.find(r=>r.source===role);
  const ask=role==="passenger" && rows.find(r=>automatic.includes(r.source) && !r.acknowledged && r.opened>Date.now()-grace);
  if(own)return {sos:own.acknowledged?"Acknowledged by staff":"Received by server"};
  if(ask)return {caseId:ask.id,reason:ask.source};
  if(role==="passenger" && rows.some(r=>automatic.includes(r.source)))return {review:true};
}

const due="closed IS NULL AND (source IN ('passenger','driver') OR opened<=?)";
export async function pending(p){
  return (await p.first("SELECT count(*) n FROM safety_cases WHERE "+due+" AND acknowledged IS NULL",Date.now()-grace)).n;
}

export async function consoleSafety(p,q,deadline){
  const now=Date.now();
  if(q.op==="respond"){
    check(typeof q.id==="string");
    const ack=q.action==="ack";
    check(ack||q.action==="resolve" && ["Verified safe","Referred to responders","False alarm","Lost contact"].includes(q.outcome));
    p.guard("SELECT 1 FROM safety_cases WHERE id=? AND "+due+" AND acknowledged IS "+(ack?"NULL":"NOT NULL"),q.id,now-grace);
    if(ack)p.add("UPDATE safety_cases SET acknowledged=? WHERE id=?",now,q.id);
    else p.add("UPDATE safety_cases SET closed=?,outcome=? WHERE id=?",now,q.outcome,q.id);
    p.audit("safetyResponse",q.id,{action:q.action,outcome:ack?null:q.outcome});
    await p.commit();
    return {saved:true};
  }
  if(q.op==="compliance"){
    const cases=await p.all("SELECT * FROM safety_cases ORDER BY opened DESC LIMIT 500");
    if(q.export===true){
      p.audit("safetyExport","console",{count:cases.length});
      await p.commit();
    }
    return {cases,now};
  }
  const cases=await p.all("SELECT * FROM safety_cases WHERE "+due+" ORDER BY acknowledged IS NOT NULL,source NOT IN ('passenger','driver'),opened",now-grace);
  const rows=await p.all(`SELECT r.id,r.stage,json_extract(r.data,'$.live') fix,json_extract(r.data,'$.weakGps') weak,
    json_extract(a.profile,'$.name') passenger,json_extract(b.profile,'$.name') driver,
    json_extract(b.profile,'$.check.vehicle.number') plate
    FROM rides r JOIN accounts a ON a.id=r.p JOIN accounts b ON b.id=r.d
    WHERE r.stage BETWEEN 2 AND 5 ORDER BY r.stamp DESC`);
  const rides=rows.map(({fix,weak,...r})=>{
    const live=fix && JSON.parse(fix);
    const remaining=deadline(live)-Date.now();
    if(!weak && remaining>0 && r.stage<=4){
      let nearest=Infinity,near="Mati";
      for(const [name,lat,lon] of globalThis.matiLocations){
        const meters=Math.hypot((lat-live.pos[0])*111000,(lon-live.pos[1])*110400);
        if(meters<nearest){nearest=meters;near=name+" ("+Math.round(meters)+" m)";}
      }
      r.gps={pos:live.pos,accuracy:live.accuracy,remaining,near};
    }
    return r;
  });
  return {cases,rides,now};
}
