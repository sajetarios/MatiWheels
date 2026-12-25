import {rolePromise} from "./portal-shell.js";
const $=id=>document.getElementById(id);
const defaultRoute={from:{lat:6.95012,lon:126.21707},to:{lat:6.93227,lon:126.25522},profile:"car"};
const sampleSegment="267211002:7574898810:10801212150";
const SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
const endpoints=[
 {id:"integration",name:"Integration readiness",method:"GET",path:"/v1/integration/status",ex:"Check the release gates before connecting any client.",notes:"Planning is available; fleet dispatch is blocked until reviewed physical GPS, road access, scoped authentication and operations evidence. POST /v1/fleet/route returns 409."},
 {id:"waypoints",name:"Reviewed road approaches",method:"GET",path:"/v1/access/waypoints",ex:"Get explicit mapped approaches and restricted preview points.",notes:"No access or stopping place is verified. Keep original destination separate; preview-only points must never be used for dispatch."},
 {id:"route",name:"Calculate a route",method:"POST",path:"/v1/route",body:defaultRoute,ex:"Find a permitted road route between two coordinates.",notes:"200 = route with distance, estimated duration, map geometry, steps and a caution. 422 = no permitted route. Coordinates use latitude and longitude; profiles are car and motorcycle."},
 {id:"search",name:"Search for a place",method:"GET",path:"/v1/places/search",param:{name:"Place name",value:"Dahican",query:"q"},ex:"Find local places, barangays and landmarks by name.",notes:"Returns approximate place labels and coordinates; a result is not proof of accessible driveway or entrance."},
 {id:"reverse",name:"Find nearby address",method:"POST",path:"/v1/places/reverse",body:{lat:6.95012,lon:126.21707},ex:"Identify an approximate barangay and nearby landmark from coordinates.",notes:"200 = approximate location; 422 = outside the service area. Do not send continuous GPS fixes."},
 {id:"health",name:"Service health",method:"GET",path:"/v1/health",ex:"Check service availability and the current road advisory revision.",notes:"200 = API is responding. Service availability is separate from field-certified navigation."},
 {id:"manifest",name:"Map data and coverage",method:"GET",path:"/v1/map/manifest",ex:"Inspect the pinned map snapshot, license, coverage and data download.",notes:"The road snapshot is OpenStreetMap data licensed under ODbL. Keep attribution. The road dataset is not a complete global map."},
 {id:"advisories",name:"Road and traffic advisories",method:"GET",path:"/v1/advisories",ex:"Read confirmed closures and fresh directional speed observations.",notes:"Unknown traffic does not mean free-flowing traffic. Pending reports are not closures; stale speed data is excluded."},
 {id:"check",name:"Check route for closures",method:"POST",path:"/v1/route/check",body:{snapshotSha256:SHA,segmentKeys:[sampleSegment]},ex:"Check whether selected route segments are currently blocked.",notes:"If rerouteRequired is true, stop safely and request a new route. Use segmentKeys from a route response."},
 {id:"segments",name:"Find mapped road segments",method:"GET",path:"/v1/segments",param:{name:"OpenStreetMap way ID",value:"159475229",query:"wayId"},ex:"List permitted segments on an exact OpenStreetMap road.",notes:"Use segment keys from this endpoint or a verified route, not invented coordinates."},
 {id:"receipt",name:"Check incident receipt",method:"GET",path:"/v1/driver/reports/:id",param:{name:"Report receipt UUID",value:"",receipt:true},ex:"Read the review status of a driver incident.",notes:"Only the reporting account or operator may read its receipt (404 if inaccessible)."},
 {id:"report",name:"Submit an incident",method:"POST",path:"/v1/driver/reports",body:{requestId:"00000000-0000-4000-8000-000000000001",segmentKey:sampleSegment,kind:"closure",reason:"construction"},ex:"Submit a road issue for operator review.",notes:"201 = pending; use a new UUID v4 per incident. Retrying the same UUID and payload is idempotent. The example is illustrative and won't be submitted here.",write:true,link:["/driver-report","Open incident reporting"]},
 {id:"queue",name:"Operator review queue",method:"GET",path:"/v1/admin/reports",ex:"List current incident reports for operator review.",notes:"Operator only. Driver requests receive 403.",operator:true},
 {id:"review",name:"Review an incident",method:"POST",path:"/v1/admin/reports/:id/review",body:{decision:"dismiss"},ex:"Confirm a verified closure or dismiss a pending report.",notes:"Confirm requires evidence and, for closures, a future reviewAt timestamp. The dashboard validates review, renewal, reopening and traffic recording.",write:true,operator:true,link:["/traffic","Open traffic management"]},
 {id:"reopen",name:"Reopen or renew closure",method:"POST",path:"/v1/admin/closures/:segmentKey/reopen",body:{evidence:"field-verified"},ex:"Reopen a confirmed closure; use /renew with evidence and reviewAt to extend it.",notes:"Operator-only; an overdue closure remains blocked until explicitly reopened. Reopen only after an official notice or actual field verification.",write:true,operator:true,link:["/traffic","Open traffic management"]},
 {id:"traffic",name:"Record traffic observation",method:"POST",path:"/v1/admin/traffic",body:{profile:"car",wayId:267211002,fromNodeId:7574898810,toNodeId:10801212150,speedKph:10,sampleCount:5,observedAt:"<current Unix milliseconds>",evidence:"field-verified"},ex:"Record a measured aggregate directional speed observation.",notes:"Operator only. Requires a permitted direction, at least five samples and a recent timestamp. Observations expire after 15 minutes; never fabricate actual traffic data.",write:true,operator:true,link:["/traffic","Open traffic management"]}
];
let role=null,selected=endpoints[0],requestGeneration=0,controller=null;
const pretty=o=>JSON.stringify(o,null,2);
function pathFor(e,strict=false){
 if(!e.param)return e.path;
 const value=$("parameter").value.trim();
 if(e.param.receipt){if(!/^[a-f0-9-]{36}$/i.test(value)){if(strict)throw Error("Enter a valid report receipt UUID.");return e.path}return e.path.replace(":id",encodeURIComponent(value))}
 if(strict&&!value)throw Error("Enter "+e.param.name.toLowerCase()+".");
 return e.path+"?"+new URLSearchParams({[e.param.query]:value}).toString();
}
function updateExample(){
 const path=pathFor(selected),body=selected.body?$("request-body").value:null;
 $("request-example").textContent=selected.method+" "+path+" HTTP/1.1\nHost: "+location.host+(body?"\nContent-Type: application/json\nOrigin: "+location.origin+"\n\n"+body:"");
}
function renderList(){
 const q=$("endpoint-filter").value.toLowerCase().trim(),list=$("endpoint-list");list.replaceChildren();
 for(const e of endpoints){if(e.operator&&role!=="operator"||q&&!([e.name,e.id,e.path,e.ex].join(" ").toLowerCase().includes(q)))continue;
 const button=document.createElement("button"),tag=document.createElement("span"),text=document.createElement("div"),name=document.createElement("strong"),path=document.createElement("small");
 button.type="button";button.setAttribute("aria-pressed",String(e.id===selected.id));tag.className="mm-method "+(e.method==="POST"?"post":"");tag.textContent=e.method;name.textContent=e.name;path.textContent=e.path;text.append(name,path);button.append(tag,text);button.addEventListener("click",()=>select(e));list.append(button)}
 if(!list.children.length){const p=document.createElement("p");p.textContent="No matching services.";list.append(p)}
}
function select(e){
 controller?.abort();requestGeneration++;selected=e;$("method").textContent=e.method;$("method").className="mm-method "+(e.method==="POST"?"post":"");
 $("endpoint-path").textContent=e.path;$("endpoint-title").textContent=e.name;$("endpoint-description").textContent=e.ex;$("endpoint-notes").textContent=e.notes;
 $("parameters").hidden=!e.param;$("parameter-label").textContent=e.param?.name||"Parameter";$("parameter").value=e.param?.value||"";
 $("body-wrap").hidden=!e.body;$("request-body").value=e.body?pretty(e.body):"";$("request-body").readOnly=!!e.write;
 $("run-request").disabled=!!e.write;$("run-request").textContent=e.write?"Documentation only":"Try request";$("response").hidden=true;$("response-details").open=false;
 $("request-feedback").textContent=e.write?"Use the appropriate interface to perform this protected write.":"Ready to try this read-only request.";
 $("endpoint-link").replaceChildren();if(e.link){const a=document.createElement("a");a.href=e.link[0];a.textContent=e.link[1];$("endpoint-link").append(a)}
 renderList();updateExample();
}
function summary(e,data,status){
 if(status>=400)return "Request not completed: "+(data?.reason||"HTTP "+status);
 if(e.id==="route"&&data.status==="ready"){const km=(data.distanceMeters/1000).toFixed(2),mins=Math.ceil(data.durationSeconds/60);return km+" km · estimated "+mins+" min · "+data.steps.length+" directions"+(data.caution?.previewOnly?" · Preview only":"");}
 if(e.id==="search")return data.places.length+" approximate place results"+(data.places[0]?" · First: "+data.places[0].label:"");
 if(e.id==="reverse")return data.label||"Approximate location found";
 if(e.id==="health")return "API "+data.version+" responding · "+data.closedSegments+" confirmed closures";
 if(e.id==="advisories")return data.closures.length+" confirmed closures · "+data.traffic.length+" traffic observations";
 if(e.id==="check")return data.rerouteRequired?"Route has a known closure. Recalculate before proceeding.":"No known closure on these segments. This does not verify road access.";
 if(e.id==="segments")return data.segments.length+" mapped eligible segments";
 if(e.id==="manifest")return "Map snapshot: "+data.snapshot+" · "+data.license;
 if(e.id==="receipt")return "Review status: "+data.status;
 if(e.id==="queue")return data.reports.length+" incident reports";
 return "Request completed.";
}
async function run(){
 if(selected.write||selected.operator&&role!=="operator")return;
 const e=selected,id=++requestGeneration;controller?.abort();controller=new AbortController();const captured=controller,timer=setTimeout(()=>captured.abort(),45000);
 $("run-request").disabled=true;$("request-feedback").textContent="Sending request…";$("response").hidden=true;
 try{
 const path=pathFor(e,true),options={method:e.method,credentials:"same-origin",cache:"no-store",signal:controller.signal};
 if(e.method==="POST"){const body=JSON.parse($("request-body").value);options.headers={"Content-Type":"application/json"};options.body=JSON.stringify(body)}
 const start=performance.now(),r=await fetch(path,options),text=await r.text();let json;try{json=JSON.parse(text)}catch{throw Error("The API returned a non-JSON response. Sign in again or refresh.")}
 if(id!==requestGeneration)return;
 $("response").hidden=false;$("response-summary").textContent="HTTP "+r.status+" · "+summary(e,json,r.status)+ " ("+((performance.now()-start)/1000).toFixed(1)+" s)";
 $("response-json").textContent=pretty(json);$("request-feedback").textContent=r.ok?"Response received.":"See the response for the reason.";
 }catch(err){if(id===requestGeneration)$("request-feedback").textContent=err.name==="SyntaxError"?"Correct the JSON request body.":err.name==="AbortError"?"Request timed out. Try again.":err.message||"Request failed."}
 finally{clearTimeout(timer);if(id===requestGeneration)$("run-request").disabled=false}
}
async function copy(text){try{await navigator.clipboard.writeText(text);$("request-feedback").textContent="Copied to clipboard."}catch{$("request-feedback").textContent="Clipboard unavailable. Select and copy the displayed text."}}
$("endpoint-filter").addEventListener("input",renderList);$("parameter").addEventListener("input",updateExample);$("request-body").addEventListener("input",updateExample);$("run-request").addEventListener("click",run);$("reset-example").addEventListener("click",()=>select(selected));$("copy-request").addEventListener("click",()=>copy($("request-example").textContent));$("copy-response").addEventListener("click",()=>copy($("response-json").textContent));select(selected);
rolePromise.then(r=>{role=r;renderList()}).catch(()=>{});
