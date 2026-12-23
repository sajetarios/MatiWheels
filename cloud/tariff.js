
import "../web/tariff-preview.js";
import { check, integer, sign, equal } from "./security.js";
const matrix = globalThis.MWTariffPreview;
export const activeSQL = "SELECT target FROM audit WHERE action='tariffApprove' AND json_extract(detail,'$.vehicle')=? AND json_extract(detail,'$.effectiveAt')<=? ORDER BY json_extract(detail,'$.effectiveAt') DESC,seq DESC LIMIT 1";
export async function activeTariff(db, vehicle, now=Date.now()) {
  const row = await db.prepare(activeSQL.replace("SELECT target", "SELECT target,detail")).bind(vehicle,now).first();
  return row ? {...JSON.parse(row.detail), version:row.target} : null;
}
export function validateDraft(q, now=Date.now()) {
  const {vehicle,fuelCents,basis,rounding,effectiveAt,authority,fuelSource}=q;
  if(q.model==="road"){
    const {baseCents,includedMeters,perKmCents,thresholdMeters,laterKmCents,minuteCents}=q;
    check(matrix.roadQuote(q,1000,1) && effectiveAt===0 &&
      typeof authority==="string" && authority.trim().length>=5 && authority.length<=240,
      "Complete the road rates and verified fare reference.");
    return {model:"road",vehicle,baseCents,includedMeters,perKmCents,thresholdMeters,
      laterKmCents,minuteCents,authority:authority.trim(),basis:"trip",effectiveAt};
  }
  check(q.model==null,"Unknown pricing model.");
  const rows=q.matrix??matrix.tiers;
  check(integer(vehicle,0,2) && matrix.validMatrix(rows) && matrix.quote(fuelCents,3000,{matrix:rows}) &&
    ["trip","passenger"].includes(basis) && ["prorate","started-km","completed-km"].includes(rounding) &&
    (effectiveAt===0 || Number.isSafeInteger(effectiveAt) && effectiveAt>=now && effectiveAt<=now+366*86400000) &&
    typeof authority==="string" && authority.trim().length>=5 && authority.length<=240 &&
    typeof fuelSource==="string" && fuelSource.trim().length>=5 && fuelSource.length<=240,
    "Choose the vehicle, verified fuel price, charging rules, official reference and effective date.");
  return {vehicle,fuelCents,basis,rounding,effectiveAt,authority:authority.trim(),fuelSource:fuelSource.trim(),matrix:rows.map(r=>r.slice())};
}
export async function tariffReport(db,now=Date.now(),usePilot=false) {
  const active=await Promise.all([0,1,2].map(v=>activeTariff(db,v,now)));
  const rows=(await db.prepare("SELECT target,action,at,detail FROM audit WHERE action IN ('tariffDraft','tariffApprove') ORDER BY seq DESC LIMIT 100").all()).results;
  const approved=new Set(rows.filter(r=>r.action==="tariffApprove").map(r=>r.target));
  const entries=rows.map(r=>({...JSON.parse(r.detail),version:r.target,at:r.at,status:r.action==="tariffDraft"?"draft":(JSON.parse(r.detail).effectiveAt>now?"scheduled":"approved")}));
  return {usePilot,active:usePilot?active.map((row,i)=>pilotPolicy(i,row)):active.filter(Boolean),drafts:entries.filter(r=>r.status==="draft"&&!approved.has(r.version)),history:entries.filter(r=>r.status!=="draft")};
}
// Apply once to the complete car trip, independent of the payment mode.
export function carClassPolicy(policy,q) {
  if(policy?.vehicle!==0 || policy.model!=="road" ||
     (q.n<=4 && q.carSeats!==6)) return policy;
  const premiumPercent=20;
  return {...policy,premiumPercent,version:policy.version+"-6seat-"+premiumPercent};
}
export function priceFor(policy, meters, riders, rate, minutes) {
  const breakdown=policy.model==="road" ? matrix.roadQuote(policy,meters,minutes) : matrix.quote(policy.fuelCents,meters,{basis:policy.basis,rounding:policy.rounding,riders,matrix:policy.matrix});
  check(breakdown,"The approved tariff does not cover this trip.");
  if(policy.premiumPercent){
    breakdown.premiumPercent=policy.premiumPercent;
    breakdown.sizeCents=Math.round(breakdown.fareCents*policy.premiumPercent/100);
    breakdown.fareCents+=breakdown.sizeCents;
  }
  return {fare:breakdown.fareCents/100,minutes,feeCents:Math.round(breakdown.fareCents*rate/100),
    tariff:{...breakdown,version:policy.version,vehicle:policy.vehicle,fuelCents:policy.fuelCents,basis:policy.basis,rounding:policy.rounding,meters,effectiveAt:policy.effectiveAt}};
}
// Standard bookings retain the existing signed format. Bind non-default
// choices to the quote so it cannot be reused for a different booking.
function payload(session,q,offer) {
  const fields=["mw-fare-v1",session,q.a,q.b,q.v,q.n,q.pin||null,offer.version,offer.rev,offer.meters,offer.minutes,offer.expires];
  if(q.carSeats===6 || q.payMode==="each") fields.push(q.carSeats??null,q.payMode??null);
  if(q.pedicab) fields.push("pedicab",q.pedicab);
  if(q.groupPlan) fields.push("cars",q.groupPlan);
  if(q.pickupPos) fields.push("pickupPos",q.pickupPos);
  if(q.destPos) fields.push("destPos",q.destPos);
  if(q.destPin) fields.push("destPin",q.destPin);
  return JSON.stringify(fields);
}
export async function makeFareOffer(secret,session,q,policy,rev,meters,minutes,now=Date.now()) {
  const offer={version:policy.version,rev,meters,minutes,expires:now+180000};
  offer.sig=await sign(secret,payload(session,q,offer));
  return offer;
}
export async function verifyFareOffer(secret,session,q,policy,rev,rate,now=Date.now()) {
  const o=q.priceQuote;
  check(o && o.version===policy.version && o.rev===rev && integer(o.meters,1,200000) &&
    integer(o.minutes,1,1440) && Number.isSafeInteger(o.expires) && o.expires>now && o.expires<=now+180000 &&
    typeof o.sig==="string" && /^[a-f0-9]{64}$/.test(o.sig) &&
    equal(o.sig,await sign(secret,payload(session,q,o))),
    "Check the current fare before booking. The price may have changed; update the app if needed.");
  return priceFor(policy,o.meters,q.pedicab==="exclusive"?5:q.n,rate,o.minutes);
}
export const feeFor=t=>Number.isSafeInteger(t.feeCents)?t.feeCents:Math.round(t.rate*t.fare);

// MatiWheels pilot benchmarks, per ride. No surge or pickup charge.
// The fuel reference is a dated starting point, superseded by newer DOE observations or manual corrections.
export function pilotPolicy(vehicle, saved) {
  if(vehicle===2){
    const fuelCents=saved?.fuelCents??6950;
    return {vehicle,fuelCents,sourceWeek:saved?.sourceWeek??(saved?null:"2026-12-01"),automatic:saved?.automatic??false,basis:"passenger",rounding:"prorate",matrix:matrix.tiers,
      authority:"Brigada Mati · October 22 · supplied eight-tier table",
      fuelSource:saved?.fuelSource??"DOE Mindanao · Mati City RON 91 common price · Dec 1–7, 2026",
      effectiveAt:saved?.effectiveAt??0,version:"ped40-"+(saved?.version??"6950")};
  }
  if(saved?.model==="road")return saved;
  const car=vehicle===0;
  return {vehicle,model:"road",basis:"trip",effectiveAt:0,version:car?"car40":"motor40",
    authority:car?"MatiWheels sedan benchmark":"MatiWheels motorcycle benchmark",
    baseCents:car?6500:5000,includedMeters:car?0:2000,perKmCents:car?1500:1000,
    thresholdMeters:car?200000:7000,laterKmCents:1500,minuteCents:car?200:0};
}

export function validatePilotPolicy(p) {
  if(p.vehicle===2){
    check(p.basis==="passenger" && p.rounding==="prorate" &&
      JSON.stringify(p.matrix)===JSON.stringify(matrix.tiers),
      "Use the posted eight tiers, per passenger and prorated by distance.");
  } else check(p.model==="road","Use road pricing for cars and motorcycles.");
}
