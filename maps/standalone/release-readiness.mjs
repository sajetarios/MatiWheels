// Release decisions are explicit, reviewed evidence, not inferred from health or GPS simulation.
export const VERSION="3.2.0";
export const SNAPSHOT="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
export function integrationStatus(){
 return {schema:1,version:VERSION,snapshotSha256:SNAPSHOT,serviceStatus:"operational",planningReady:true,fleetReady:false,productionReady:false,
  gates:[
   {id:"android-chrome",status:"pending",reason:"Physical Android Chrome GPS evidence not received."},
   {id:"iphone-safari",status:"pending",reason:"Physical iPhone Safari GPS evidence not received."},
   {id:"dahican-access",status:"pending",reason:"Mapped paved approaches available; legal entrance, hours and parking not confirmed."},
   {id:"cabuaya-access",status:"blocked",reason:"No continuous permitted road to destination in pinned OSM graph; current road/bridge access unconfirmed."},
   {id:"integration-auth",status:"pending",reason:"Private service operational; dedicated least-privilege MatiWheels service identity not provisioned."},
   {id:"operations",status:"pending",reason:"Production incident staffing, road-data refresh and operational monitoring not approved."}
  ],traffic:{realtimeFeed:false,unknownWhenUnreported:true},routePolicy:"Reject missing road connections, preview-only access and unverified fleet dispatch; never fabricate a connector."};
}
const CORE=["gps-permission","position-on-road","zoom-anchor","turn-instruction","arrival","gps-stopped"];
const CHECKS=[...CORE,"off-route-warning","manual-reroute"];
const FIELDS=["schema","type","evidence","snapshot","device","scenario","profile","fixes","usableFixes","weakFixes","ignoredFixes","minAccuracyMeters","maxAccuracyMeters","guidanceCounts","permissionErrors","checks","release","snapshotSha256","capture"];
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const exactObject=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function inspectFieldReport(r,device){
 const errors=[];
 if(!exactObject(r,FIELDS))return {eligible:false,errors:["Unexpected or missing report fields. Export a new aggregate-only report."]};
 if(r.schema!==2||r.type!=="mati-navigation-lab-field-report"||r.release!==VERSION||r.snapshotSha256!==SNAPSHOT||r.snapshot!=="2026-12-23T00:24:18Z"||r.capture!=="operator-supervised-self-reported"||r.evidence!=="self-reported browser test; physical device not independently verified")errors.push("Report must come from this release and road snapshot.");
 if(!["android-chrome","iphone-safari"].includes(device)||r.device!==device)errors.push("Incorrect device.");
 if(!["market","baywalk-campus"].includes(r.scenario)||!["car","motorcycle"].includes(r.profile))errors.push("Use a familiar city journey; no beach or remote-road testing required.");
 if(![r.fixes,r.usableFixes,r.weakFixes,r.ignoredFixes,r.permissionErrors].every(integer)||r.fixes!==r.usableFixes+r.weakFixes+r.ignoredFixes||r.usableFixes<10||r.permissionErrors!==0)errors.push("Need at least ten usable GPS fixes, consistent counts and no permission errors.");
 if(!integer(r.minAccuracyMeters)||!integer(r.maxAccuracyMeters)||r.minAccuracyMeters>r.maxAccuracyMeters||r.maxAccuracyMeters>100000)errors.push("Invalid GPS accuracy summary.");
 const counts=r.guidanceCounts;
 if(!counts||typeof counts!=="object"||Array.isArray(counts)||Object.entries(counts).some(([k,v])=>!["guiding","checking-position","off-route","gps-unavailable","arrived","waiting-for-gps"].includes(k)||!integer(v))||Object.values(counts).reduce((a,b)=>a+b,0)>r.fixes-r.ignoredFixes||!(counts.guiding>0)||!(counts.arrived>0))errors.push("Need recorded on-route guidance and arrival.");
 if(!exactObject(r.checks,CHECKS)||CORE.some(k=>r.checks[k]!=="pass")||Object.values(r.checks||{}).some(v=>!["pass","not-tested"].includes(v)))errors.push("All six core checks must pass, and no observed check may fail.");
 return {eligible:errors.length===0,errors};
}
