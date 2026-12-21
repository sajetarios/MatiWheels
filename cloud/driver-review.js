import "../web/verification-fields.js";
import { check, cleanPhoto, sign, integer } from "./security.js";

const day = 86400000;
const types = ["Car", "Motorcycle", "Pedicab"];
const encode = value => new TextEncoder().encode(value);
const normalized = s => s.replace(/[ -]/g, "").toUpperCase();
const endOfDay = value => Date.parse(value + "T00:00:00+08:00") + day;
function text(value, label, max = 60, min = 2) {
  check(typeof value === "string" && value.trim().length >= min &&
    value.trim().length <= max && !/[\p{Cc}\p{Cf}<>]/u.test(value), "Check " + label + ".");
  return value.trim();
}
function number(value, label) {
  const s = text(value, label, 20, 1).toUpperCase();
  check(/^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/.test(s) && /[0-9]/.test(s), "Check " + label + ".");
  return s;
}
export function validateReview(a, now = Date.now()) {
  check(a && integer(a.v,0,2) && a.consent === true, "Confirm your details and consent to review.");
  const ped = a.v === 2;
  check(["Owned","Rented","Borrowed"].includes(a.ownership), "Choose vehicle ownership.");
  check(typeof a.motorized === "boolean" && typeof a.permit === "boolean");
  check(integer(a.seats,1,5) && (ped || a.v === 1 && a.seats === 1) ||
    a.v === 0 && [4,6].includes(a.seats), "Check passenger capacity.");
  check(integer(a.year,1900,new Date(now).getUTCFullYear()+1), "Check the vehicle year.");
  const plate = ped && !a.motorized && !a.plate ? "" : number(a.plate,"plate number");
  const body = ped ? number(a.body,"body number") : "";
  const vehicle = {type:types[a.v],make:text(a.make,"manufacturer",40,1),model:text(a.model,"model",40,1),
    color:text(a.color,"color",24),year:a.year,seats:a.seats,number:plate || body};
  const {docs,dates} = globalThis.driverRequirements(a.v,a);
  const fields = {"Legal name":text(a.name,"legal name",100),"Ownership":a.ownership,
    "Plate number":plate || "None declared", "Body number":body || "Not applicable",
    "Power":ped && !a.motorized ? "Pedal only" : "Motorized",
    "Permit":dates.permitUntil ? "Provided" : "Declared not applicable"};
  let expires = now + 365*day;
  for (const [k,label] of Object.entries(dates)) {
    const d = a[k];
    check(typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) &&
      endOfDay(d)>now && new Date(d+"T00:00:00Z").toISOString().slice(0,10)===d,
      "Check "+label+". The document must still be valid.");
    fields[label]=d;
    expires=Math.min(expires,endOfDay(d));
  }
  const images = {};
  for (const [k,label] of Object.entries(docs)) {
    try { images[label] = btoa(cleanPhoto(a.images?.[k])); }
    catch { check(false,"Provide a readable photo for "+label+"."); }
  }
  return {vehicle,plate,body,expires,fields,images};
}

// Use a separate key domain and bind each submission to its driver and revision.
async function envelope(secret, driver, revision, value, decrypt=false) {
  const key = await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",
    encode("mw:private-review:v1:"+secret)),"AES-GCM",false,["encrypt","decrypt"]);
  const bytes = decrypt ? Uint8Array.from(atob(value),c=>c.charCodeAt(0)) : encode(JSON.stringify(value));
  const iv = decrypt ? bytes.slice(0,12) : crypto.getRandomValues(new Uint8Array(12));
  const options={name:"AES-GCM",iv,additionalData:encode(driver+":"+revision)};
  if(decrypt) return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(options,key,bytes.slice(12))));
  const data=new Uint8Array(await crypto.subtle.encrypt(options,key,bytes));
  let raw=String.fromCharCode(...iv);
  for(let i=0;i<data.length;i+=8192)raw+=String.fromCharCode(...data.subarray(i,i+8192));
  return btoa(raw);
}
import {notify} from "./alerts.js";
// Keep private fields out of the account profile and ordinary status responses.
async function correctionRecord(db,u,revision,now){
  const c=u.check;
  check(u.role==="driver" && c.privateReview && c.state==="correction" &&
    revision===c.revision && c.savedRevision && c.deadline>now,"Correction changed or expired. Refresh your application.");
  const row=await db.first("SELECT sealed FROM driver_reviews WHERE driver=? AND revision=? AND deadline>?",u.id,c.savedRevision,now);
  check(row?.sealed,"Saved documents unavailable. Refresh and try again.");
  const prior=await envelope(db.env.MW_MEDIA,u.id,c.savedRevision,row.sealed,true);
  const {docs,dates}=globalThis.driverRequirements(u.vehicle,{...c,permit:c.hasPermit});
  const values={name:prior.fields["Legal name"]};
  // Older details-only requests did not specify individual fields.
  const editable=c.editFields ?? (c.savedKeys.length===Object.keys(docs).length
    ? ["Legal name","Vehicle details",...Object.values(dates)] : []);
  const unlocked=editable.includes("Legal name")?["name"]:[];
  const expired=[];
  for(const [key,label] of Object.entries(dates)){
    const value=prior.fields[label];
    if(value)values[key]=value;
    const expiredDate=value && !(endOfDay(value)>now);
    if(!value || editable.includes(label) || expiredDate)unlocked.push(key);
    if(expiredDate)expired.push(key.replace(/Until$/,""));
  }
  const saved=c.savedKeys.filter(key=>!expired.includes(key));
  const plan={values,unlocked,expired,saved,vehicleEditable:editable.includes("Vehicle details")};
  return {plan,prior,docs};
}

export async function correctionDetails(db,u,q){
  const {plan}=await correctionRecord(db,u,q.revision,Date.now());
  return plan;
}

function mergeCorrection(u,a,{plan,prior,docs}){
  const c=u.check, v=c.vehicle;
  const locked={v:u.vehicle,ownership:c.ownership,motorized:c.motorized,permit:c.hasPermit};
  if(!plan.vehicleEditable)Object.assign(locked,{plate:c.plateNumber,body:c.bodyNumber,
    make:v.make,model:v.model,color:v.color,year:v.year,seats:v.seats});
  for(const [key,value] of Object.entries(plan.values)){
    if(!plan.unlocked.includes(key))locked[key]=value;
  }
  for(const [key,value] of Object.entries(locked)){
    check(!Object.hasOwn(a,key) || a[key]===value,"Saved details are locked. Reopen the correction form.");
  }
  const images={...a.images};
  for(const key of Object.keys(images)){
    check(Object.hasOwn(docs,key) && !plan.saved.includes(key),"Only upload the requested replacements.");
  }
  for(const key of plan.saved)images[key]=prior.images[c.savedLabels[key]];
  return {...a,...locked,images};
}

export async function submitReview(db,u,q) {
  const c=u.check, now=Date.now();
  check(u.role==="driver" && q.revision===c.revision && (!u.online || c.expires<=now) && !(u.ad?.state==="pending" || u.ad?.state==="active" && u.ad.ends>now) &&
    (["registered","new","approved","correction","rejected","expired"].includes(c.state) ||
      c.state==="pending" && (c.privateReview ? c.deadline<=now : db.publicReview)), "Go offline and resolve any active review or sponsorship first.");
  db.noTrip(u.id,u.id);
  const a=q.application;
  const resume=c.state==="correction" && c.savedRevision && c.deadline>now;
  if(resume){
    check(a && typeof a==="object","Open your application again.");
    q.application=mergeCorrection(u,a,await correctionRecord(db,u,q.revision,now));
  }
  const {vehicle,plate,body,expires,fields,images}=validateReview(q.application,now);
  const revision=c.revision+1, deadline=resume ? c.deadline : now+30*day;
  const hash = (kind,num)=>num ? sign(db.env.MW_PEPPER,kind+":"+normalized(num)) : null;
  const plateKey=await hash("plate",plate),bodyKey=await hash("body",body);
  const duplicate=await db.first("SELECT 1 AS found FROM driver_reviews WHERE driver<>? AND (plate_key=? OR body_key=?) AND deadline>?",u.id,plateKey,bodyKey,now);
  check(!duplicate,"This plate or body number is already on file. Contact the administrator.");
  const legacy=await db.first(`SELECT 1 AS found FROM accounts
    WHERE role='driver' AND id<>? AND json_extract(profile,'$.check.privateReview') IS NULL
    AND json_extract(profile,'$.check.state') IN ('pending','approved')
    AND upper(replace(replace(json_extract(profile,'$.check.vehicle.number'),' ',''),'-','')) IN (?,?)`,
    u.id,plate ? normalized(plate) : null,body ? normalized(body) : null);
  check(!legacy,"This vehicle number is already on file. Contact the administrator.");
  const sealed=await envelope(db.env.MW_MEDIA,u.id,revision,{fields,images});
  db.add("DELETE FROM driver_reviews WHERE deadline<=?",now);
  db.add("INSERT INTO driver_reviews(driver,revision,plate_key,body_key,sealed,deadline) VALUES(?,?,?,?,?,?) ON CONFLICT(driver) DO UPDATE SET revision=excluded.revision,plate_key=excluded.plate_key,body_key=excluded.body_key,sealed=excluded.sealed,deadline=excluded.deadline",
    u.id,revision,plateKey,bodyKey,sealed,deadline);
  u.check={privateReview:true,state:"pending",allowReuse:q.application.allowReuse===true,vehicle,revision,submitted:now,deadline,validUntil:expires,
    plateNumber:plate,bodyNumber:body,motorized:q.application.v!==2 || q.application.motorized,
    ownership:q.application.ownership,hasPermit:q.application.v===2 || q.application.permit};
  u.vehicle=q.application.v;
  u.online=false;
  delete u.pin;delete u.matchingAt;delete u.matchingSource;delete u.matchingAccuracy;delete u.matchingWrittenAt;
  delete u.photoTag;
  db.add("DELETE FROM media WHERE driver=?",u.id);
  db.save(u);
  db.audit("driverSubmitted",u.id,{revision});
  notify(db,"admin","application",u.id,"Driver application","Review the submitted documents.",null,deadline,revision);
  await db.commit();
  return {saved:true};
}
export async function readReview(db,d,q) {
  const c=d.check;
  check(c.privateReview && c.state==="pending" && q.revision===c.revision && c.deadline>Date.now(),"Application changed or expired.");
  const row=await db.first("SELECT sealed FROM driver_reviews WHERE driver=? AND revision=? AND deadline>?",d.id,c.revision,Date.now());
  check(row?.sealed,"Application unavailable.");
  const data=await envelope(db.env.MW_MEDIA,d.id,c.revision,row.sealed,true);
  db.guard("SELECT 1 FROM driver_reviews WHERE driver=? AND revision=? AND sealed IS NOT NULL AND deadline>?",d.id,c.revision,Date.now());
  db.audit("driverReviewOpened",d.id,{revision:c.revision});
  await db.commit();
  return {...data,proof:await sign(db.env.MW_PEPPER,"review:"+d.id+":"+c.revision+":"+db.adminDigest)};
}
export async function decideReview(db,d,q) {
  const c=d.check, now=Date.now();
  check(c.revision===q.revision && c.state==="pending" && !d.disabled && c.deadline>now,"Application changed or expired.");
  db.noTrip(d.id,d.id);
  db.guard("SELECT 1 FROM driver_reviews WHERE driver=? AND revision=? AND sealed IS NOT NULL AND deadline>?",d.id,c.revision,now);
  if(q.op==="verify"){
    check(q.attest===true && q.proof===await sign(db.env.MW_PEPPER,"review:"+d.id+":"+c.revision+":"+db.adminDigest),"Open and check the documents first.");
    check(c.validUntil>now,"Documents expired. Return for corrections.");
    c.state="approved";
    c.expires=c.validUntil;
    db.add("UPDATE driver_reviews SET sealed=NULL,deadline=? WHERE driver=?",c.expires,d.id);
  }else{
    c.note=text(q.note,"feedback",160,3);
    c.state=q.op==="correction"?"correction":"rejected";
    if(c.state==="correction" && c.allowReuse){
      const {docs:labels,dates}=globalThis.driverRequirements(d.vehicle,{...c,permit:c.hasPermit});
      const allowed=["Legal name","Vehicle details",...Object.values(dates)];
      if(q.editFields!==undefined){
        check(Array.isArray(q.editFields) && q.editFields.every(label=>allowed.includes(label)) &&
          (q.editFields.length || q.replace?.length),"Select a field or document to correct.");
        c.editFields=q.editFields;
      }
      check(Array.isArray(q.replace) && q.replace.every(label=>Object.values(labels).includes(label)),
        "Select the documents to replace or confirm a details-only correction.");
      const row=await db.first("SELECT sealed FROM driver_reviews WHERE driver=? AND revision=? AND deadline>?",d.id,c.revision,now);
      check(row?.sealed,"Application unavailable.");
      const data=await envelope(db.env.MW_MEDIA,d.id,c.revision,row.sealed,true);
      for(const label of q.replace)delete data.images[label];
      c.savedKeys=Object.keys(labels).filter(k=>Object.hasOwn(data.images,labels[k]));
      c.savedLabels=labels;
      c.savedRevision=c.revision+1;
      const sealed=await envelope(db.env.MW_MEDIA,d.id,c.savedRevision,{fields:data.fields,images:data.images});
      db.add("UPDATE driver_reviews SET sealed=?,revision=? WHERE driver=?",sealed,c.savedRevision,d.id);
    }else db.add("DELETE FROM driver_reviews WHERE driver=?",d.id);
  }
  c.decided=now;
  c.revision++;
}
