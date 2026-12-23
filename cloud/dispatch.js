import {check,integer,id} from "./security.js";
import {carClassPolicy,priceFor} from "./tariff.js";

// Existing databases have two one-to-one partial indexes. Replace them in
// one transactional batch only when the first pooled booking is submitted.
// Triggers protect legacy inserts and reassignments as well as pooled rides.
export const dispatchSchema=[
  "CREATE INDEX IF NOT EXISTS group_settings ON audit(seq DESC) WHERE action='groupDiscount'",
  "CREATE INDEX IF NOT EXISTS active_by_passenger ON rides(p,stage) WHERE stage<6",
  "CREATE INDEX IF NOT EXISTS active_by_driver ON rides(d,stage) WHERE stage<6",
  "CREATE INDEX IF NOT EXISTS by_invoice ON rides(json_extract(data,'$.groupId')) WHERE json_extract(data,'$.groupId') IS NOT NULL",
  ...["INSERT","UPDATE OF d,p,stage,data"].map((event,i)=>`CREATE TRIGGER IF NOT EXISTS protect_assignment_${i}
    BEFORE ${event} ON rides WHEN NEW.stage<6 BEGIN
    SELECT RAISE(ABORT,'stale_revision') WHERE EXISTS(
      SELECT 1 FROM rides r WHERE r.p=NEW.p AND r.stage<6 AND r.id<>NEW.id AND
      (json_extract(NEW.data,'$.groupId') IS NULL OR json_extract(r.data,'$.groupId') IS NOT json_extract(NEW.data,'$.groupId')));
    SELECT RAISE(ABORT,'stale_revision') WHERE EXISTS(
      SELECT 1 FROM rides r WHERE r.d=NEW.d AND r.stage<6 AND r.id<>NEW.id AND
      (json_extract(NEW.data,'$.pool') IS NULL OR json_extract(r.data,'$.pool') IS NOT json_extract(NEW.data,'$.pool')));
    SELECT RAISE(ABORT,'stale_revision') WHERE json_extract(NEW.data,'$.pool') IS NOT NULL AND
      (SELECT coalesce(sum(json_extract(data,'$.n')),0) FROM rides WHERE stage<6 AND d=NEW.d AND id<>NEW.id)
       +json_extract(NEW.data,'$.n') > (SELECT json_extract(profile,'$.check.vehicle.seats') FROM accounts WHERE id=NEW.d);
    END`),
  "DROP INDEX IF EXISTS passenger_active",
  "DROP INDEX IF EXISTS driver_active"
];
export async function prepareDispatch(p){
  if(await p.first("SELECT 1 FROM sqlite_master WHERE type='index' AND name='passenger_active'")){
    await p.db.batch(dispatchSchema.map(sql=>p.db.prepare(sql)));
  }
}

// Lowest fare first. Break ties with fewer cars, then fewer empty seats.
export function allocate(n,available,prices,percent){
  check(integer(n,7,24)&&integer(percent,0,100));
  const plans=[];
  for(let small=0;small<=Math.min(6,available[4]);small++){
    const large=Math.max(0,Math.ceil((n-small*4)/6));
    if(large>available[6]||small*4>=n+4)continue;
    const seats=[...Array(small).fill(4),...Array(large).fill(6)];
    plans.push({seats,total:small*prices[4]+large*prices[6],empty:small*4+large*6-n});
  }
  const best=plans.sort((a,b)=>a.total-b.total||a.seats.length-b.seats.length||a.empty-b.empty)[0];
  check(best,"Not enough cars for the whole group. No cars reserved. Try again shortly.");
  let gross=0,discount=0,remaining=n;
  const cars=best.seats.map((size,i)=>{
    const passengers=Math.min(size,Math.ceil(remaining/(best.seats.length-i)));
    remaining-=passengers;
    gross+=prices[size];
    const subsidy=Math.round(gross*percent/100)-discount;
    discount+=subsidy;
    return {size,passengers,subsidy,cents:prices[size]-subsidy};
  });
  return {cars,gross,discount,percent,total:gross-discount};
}

export async function planGroup(p,u,q,policy,road){
  check(policy?.model==="road" && policy.vehicle===0,"Group rides require an active road tariff.");
  const offers={},prices={},available={},choices={};
  for(const size of [4,6]){
    const request={...q,n:1,carSeats:size};
    const offer=priceFor(carClassPolicy(policy,request),road.meters,1,p.rate,road.minutes);
    offers[size]=offer;
    prices[size]=offer.tariff.fareCents;
    choices[size]=await p.choices(u,request,offer);
    available[size]=choices[size].length;
  }
  const invoice=allocate(q.n,available,prices,p.groupPercent);
  const legs=invoice.cars.map(car=>({car,pick:choices[car.size].shift(),price:offers[car.size]}));
  return {invoice,legs};
}

export function invoiceSummary(items){
  const first=items[0];
  const lines=items.sort((a,b)=>a.carIndex-b.carIndex).map(x=>({
    id:x.id,driver:x.receipt?.driver||x.partner,carSeats:x.carSeats,n:x.n,s:x.s,
    cents:Math.round(x.fare*100),discount:x.discountCents,stars:x.stars
  }));
  const sum=k=>lines.reduce((v,l)=>v+l[k],0);
  return {id:first.groupId,lines,n:sum('n'),total:sum('cents'),discount:sum('discount'),
    percent:first.groupPercent,complete:lines.length===first.carCount&&lines.every(l=>l.s===6)};
}

export async function sharedAvailability(p,rows,q,fee){
  if(!rows.length)return rows;
  const occupied=await p.all(`SELECT d,data,stage FROM rides WHERE stage<6 AND json_extract(data,'$.pool') IS NOT NULL`);
  const byDriver=new Map();
  for(const r of occupied){
    if(!byDriver.has(r.d))byDriver.set(r.d,[]);
    byDriver.get(r.d).push({...JSON.parse(r.data),stage:r.stage});
  }
  return rows.filter(row=>{
    const trips=byDriver.get(row.id)||[];
    if(!trips.length)return !row.busy;
    const d=JSON.parse(row.profile);
    if(!trips.every(t=>t.stage<=2 && t.a===q.a && t.b===q.b && !t.pin &&
        !!t.testRide===!!p.controlled && !!t.monetized===!!p.enabled && (t.stage!==1||t.expires>Date.now())))return false;
    row.pool=trips[0].pool;
    row.reserved=trips.reduce((s,t)=>s+t.n,0);
    const held=trips.reduce((s,t)=>s+(t.waived?0:t.feeCents),0);
    const needed=p.enabled&&d.passUntil>Date.now()?0:fee;
    return row.reserved+q.n<=d.check.vehicle.seats &&
      (p.enabled?d.serviceCents||0:d.balance)>=held+needed;
  });
}
export function poolId(row){return row.pool||id()}
