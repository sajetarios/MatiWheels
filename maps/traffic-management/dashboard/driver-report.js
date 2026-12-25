import {flattenCatalog,nearbySegments,gpsCandidates,roadSearch,midpoint} from "/assets/report-location.mjs";
const $=id=>document.getElementById(id);
const SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
const places={terminal:{lat:6.95744,lon:126.20773},dahican:{lat:6.9239651,lon:126.2788535},baywalk:{lat:6.95012,lon:126.21707}};
const reasons=["construction","flooding","accident","landslide","event","other","congestion"];
let segments=[],selected=null,candidates=[],focusRoad=null,gpsPoint=null,connected=false,loaded=false,sending=false,epoch=0,gpsBusy=false;
let center={lat:6.949,lon:126.234},scale=29,frame=0,drag=null;
const canvas=$("map"),ctx=canvas.getContext("2d");
const store={get:k=>{try{return JSON.parse(sessionStorage.getItem(k)||"null")}catch{return null}},set:(k,v)=>{try{if(v===null)sessionStorage.removeItem(k);else sessionStorage.setItem(k,JSON.stringify(v))}catch{}}};
const pendingKey="mati-driver-pending-v1",receiptKey="mati-driver-receipt-v1",uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
let pending=store.get(pendingKey),lastReceipt=store.get(receiptKey);
if(!pending||!uuid(pending.requestId)||typeof pending.segmentKey!=="string"||!reasons.includes(pending.reason))pending=null;
if(!uuid(lastReceipt))lastReceipt=null;
const status=(id,text,error=false)=>{$(id).textContent=text;$(id).classList.toggle("error",error)};
const getReason=()=>document.querySelector('input[name="reason"]:checked')?.value||"";
function controls(){
 const available=loaded&&connected&&!sending&&!pending;
 $("gps").disabled=!loaded||sending||gpsBusy||!navigator.geolocation;
 $("search-button").disabled=!loaded||sending;
 document.querySelectorAll("[data-place]").forEach(b=>b.disabled=!loaded||sending);
 $("submit").disabled=!available||!selected||!getReason()||!$("confirm").checked;
 $("retry").disabled=!connected||sending;
 $("check-status").disabled=!connected||sending;
}
async function api(path,data){
 const res=await fetch(path,{cache:"no-store",credentials:"same-origin",...(data===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})});
 let j;try{j=await res.json()}catch{throw Error("Could not read the test service response. Sign in and try again.");}
 if(!res.ok){const e=Error(j.reason||"HTTP "+res.status);e.status=res.status;throw e;}
 return j;
}
async function health(){
 try{
  const h=await api("/v1/driver/health");
  if(h.environment!=="isolated-testing"||h.snapshotSha256!==SHA||h.access!=="owner-private")throw Error("Unexpected test service");
  connected=true;status("connection","Connected · private test service");
 }catch(e){connected=false;status("connection","Test service unavailable · submissions disabled",true);}
 controls();
}
function optionButton(title,detail,click,pressed){
 const b=document.createElement("button");b.type="button";
 const main=document.createElement("strong"),small=document.createElement("small");main.textContent=title;small.textContent=detail;b.append(main,small);
 if(pressed!==undefined)b.setAttribute("aria-pressed",String(pressed));b.onclick=click;return b;
}
function setChosen(segment){
 selected=segment;$("confirm").checked=false;
 $("chosen").hidden=!selected;
 if(selected){const p=midpoint(selected);$("chosen-name").textContent=selected.roadName+" · "+selected.barangay;$("chosen-detail").textContent="OSM "+selected.key+" · map center "+p.lat.toFixed(5)+", "+p.lon.toFixed(5);}
 renderCandidates();controls();queueDraw();
}
function renderCandidates(){
 const node=$("candidates");node.replaceChildren();for(const {segment:s,distance} of candidates){
  const p=midpoint(s),desc=s.barangay+" · "+p.lat.toFixed(5)+", "+p.lon.toFixed(5)+(Number.isFinite(distance)?" · "+Math.round(distance)+" m from selected point":"");
  node.append(optionButton(s.roadName+" · way "+s.wayId,desc,()=>setChosen(s),selected?.key===s.key));
 }
}
function chooseAt(point,source,radius=60){
 epoch++;focusRoad=null;gpsPoint=null;setChosen(null);
 center={...point};scale=Math.min(scale,2.5);
 candidates=nearbySegments(segments,point,radius);
 renderCandidates();queueDraw();
 status("location-message",candidates.length?source+" — choose the exact affected road segment below or tap the map.":"No eligible mapped road close to that location. Search for a road or zoom and tap a nearby eligible segment.",!candidates.length);
}
function groupBounds(group){
 const points=group.segments.flatMap(s=>s.coordinates);
 const x0=Math.min(...points.map(p=>p[0])),x1=Math.max(...points.map(p=>p[0])),y0=Math.min(...points.map(p=>p[1])),y1=Math.max(...points.map(p=>p[1]));
 center={lon:(x0+x1)/2,lat:(y0+y1)/2};
 scale=Math.max(.6,Math.min(200,Math.max((x1-x0)*111195*Math.cos(center.lat*Math.PI/180)/Math.max(100,canvas.clientWidth*.78),(y1-y0)*111195/Math.max(100,canvas.clientHeight*.78))));
}
$("search-form").onsubmit=e=>{
 e.preventDefault();if(!loaded)return;epoch++;gpsPoint=null;setChosen(null);candidates=[];focusRoad=null;
 const results=roadSearch(segments,$("search").value),node=$("search-results");node.replaceChildren();node.hidden=!results.length;
 for(const group of results)node.append(optionButton(group.roadName,group.barangay+" · OSM way "+group.wayId+" · "+group.segments.length+" segments",()=>{
   epoch++;focusRoad=group;gpsPoint=null;setChosen(null);groupBounds(group);
   candidates=group.segments.length<=6?group.segments.map(segment=>({segment})):nearbySegments(group.segments,center,250);
   if(!candidates.length)candidates=group.segments.slice(0,6).map(segment=>({segment}));
   renderCandidates();queueDraw();node.hidden=true;
   status("location-message","Road found. Zoom and tap the affected section, or select an exact candidate. Road name alone is not enough.");
 }));
 status("location-message",results.length?"Choose a matching road.":"No matching eligible road. Try another name, barangay, or map selection.",!results.length);renderCandidates();queueDraw();
};
document.querySelectorAll("[data-place]").forEach(b=>b.onclick=()=>chooseAt(places[b.dataset.place],"Simulated location: "+b.textContent,120));
$("gps").onclick=()=>{
 if(!loaded||!navigator.geolocation)return;
 if(!isSecureContext){status("location-message","GPS requires an HTTPS page. Use road search instead.",true);return;}
 const attempt=++epoch;gpsBusy=true;controls();status("location-message","Requesting one precise location fix…");
 navigator.geolocation.getCurrentPosition(pos=>{
   gpsBusy=false;if(attempt!==epoch||document.hidden){controls();return;}
   const point={lat:pos.coords.latitude,lon:pos.coords.longitude,accuracy:pos.coords.accuracy,timestamp:pos.timestamp};
   const result=gpsCandidates(segments,point);
   candidates=[];setChosen(null);focusRoad=null;gpsPoint=null;
   if(result.status!=="choose-segment"){
    status("location-message",result.status==="weak-or-stale"?"GPS is too weak or stale. Enable precise location or use road search.":"No eligible Mati road within 60 m. Use road search instead.",true);
   }else{
    center={lat:point.lat,lon:point.lon};scale=1.8;gpsPoint=center;candidates=result.candidates;
    status("location-message","GPS accuracy ±"+Math.round(point.accuracy)+" m. Confirm the affected road from the candidates; GPS is not proof of a closure.");
   }
   renderCandidates();queueDraw();controls();
 },err=>{gpsBusy=false;if(attempt===epoch)status("location-message",err.code===1?"Location permission denied. Open directly in Safari or Chrome, or use road search.":"Could not obtain a precise GPS fix. Use road search.",true);controls();},{enableHighAccuracy:true,maximumAge:0,timeout:15000});
};
function updateImpact(){
 const r=getReason();$("impact").hidden=!r;
 $("impact").textContent=r==="congestion"?"This creates a congestion report for review, not a closure or measured speed.":"Potential blockage report. The operator must verify that the road is actually blocked before excluding it.";
 $("confirm").checked=false;controls();
}
document.querySelectorAll('input[name="reason"]').forEach(x=>x.onchange=updateImpact);$("confirm").onchange=controls;
function showReceipt(r,scroll=false){
 const hadPending=!!pending;lastReceipt=r.id;store.set(receiptKey,lastReceipt);pending=null;store.set(pendingKey,null);
 $("receipt").hidden=false;$("retry").hidden=true;$("new-report").hidden=false;
 $("receipt-heading").textContent=({pending:"Pending review",confirmed:"Report confirmed",dismissed:"Report dismissed",reopened:"Road reopened"})[r.status]||"Report received";
 $("receipt-description").textContent=r.status==="pending"?"The test report is saved and visible in the operator review queue. It does not change any route until verified.":r.status==="confirmed"?(r.kind==="closure"?"Operator confirmed the test closure. Only this test routing service excludes the road.":"Operator confirmed the test congestion report. It does not create a measured traffic speed."):r.status==="reopened"?"Operator reopened the test segment.":"Operator dismissed the test report; no routing restriction was created.";
 $("receipt-id").textContent="Receipt: "+r.id;status("receipt-message","");
 if(hadPending||scroll)$("confirm").checked=false;controls();if(scroll)$("receipt").scrollIntoView({block:"start",behavior:"smooth"});
}
function unknownReceipt(message){
 $("receipt").hidden=false;$("receipt-heading").textContent="Submission not yet confirmed";$("receipt-description").textContent="The test service may have received the report. Check its status or retry the same receipt without creating a duplicate.";
 $("receipt-id").textContent="Receipt: "+pending.requestId;$("retry").hidden=false;$("new-report").hidden=true;
 status("receipt-message",message,true);controls();
}
async function submitPending(){
 if(!pending||sending||!connected)return;
 sending=true;controls();status("submit-message","Sending test report…");
 try{
  const r=await api("/v1/driver/reports",pending);
  if(r.id!==pending.requestId||r.environment!=="isolated-testing")throw Error("Unexpected receipt");
  status("submit-message","Test report saved. No road is blocked automatically.");showReceipt(r,true);
 }catch(e){
  status("submit-message","Not confirmed. "+e.message,true);
  if(e.status===400||e.status===409){pending=null;store.set(pendingKey,null);$("receipt").hidden=true;status("submit-message","Report rejected: "+e.message+". Review the selection and try again.",true);}
  else{unknownReceipt(e.message);$("receipt").scrollIntoView({block:"start",behavior:"smooth"});}
 }finally{sending=false;controls();}
}
$("incident-form").onsubmit=e=>{
 e.preventDefault();if(pending||!selected||!getReason()||!$("confirm").checked||!connected||sending)return;
 pending={requestId:crypto.randomUUID(),segmentKey:selected.key,kind:getReason()==="congestion"?"congestion":"closure",reason:getReason()};
 store.set(pendingKey,pending);submitPending();
};
async function checkReceipt(){
 const id=pending?.requestId||lastReceipt;if(!id||!connected||sending)return;
 try{const r=await api("/v1/driver/reports/"+id);if(r.id!==id||r.environment!=="isolated-testing")throw Error("Unexpected receipt");if(id!==(pending?.requestId||lastReceipt))return;showReceipt(r);}
 catch(e){if(id!==(pending?.requestId||lastReceipt))return;if(pending)unknownReceipt(e.status===404?"No saved receipt found yet. Retry with the same ID.":e.message);else status("receipt-message","Could not refresh status. "+e.message,true);}
}
$("retry").onclick=submitPending;$("check-status").onclick=async()=>{await health();await checkReceipt()};
$("new-report").onclick=()=>{lastReceipt=null;store.set(receiptKey,null);$("receipt").hidden=true;document.querySelectorAll('input[name="reason"]').forEach(x=>x.checked=false);$("confirm").checked=false;$("impact").hidden=true;setChosen(null);status("submit-message","");window.scrollTo({top:0,behavior:"smooth"});};
function project(lon,lat,W,H){return [W/2+(lon-center.lon)*111195*Math.cos(center.lat*Math.PI/180)/scale,H/2-(lat-center.lat)*111195/scale]}
function unproject(x,y,W,H){return {lon:center.lon+(x-W/2)*scale/(111195*Math.cos(center.lat*Math.PI/180)),lat:center.lat-(y-H/2)*scale/111195}}
function queueDraw(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw()})}
function draw(){
 const W=canvas.clientWidth,H=canvas.clientHeight;if(!W||!H)return;const d=Math.min(devicePixelRatio||1,2);
 if(canvas.width!==Math.round(W*d)||canvas.height!==Math.round(H*d)){canvas.width=Math.round(W*d);canvas.height=Math.round(H*d)}
 ctx.setTransform(d,0,0,d,0,0);ctx.fillStyle="#0d1b29";ctx.fillRect(0,0,W,H);ctx.lineCap="round";
 ctx.strokeStyle="#172c3a";ctx.lineWidth=1;ctx.beginPath();
 for(let x=0;x<W;x+=52){ctx.moveTo(x,0);ctx.lineTo(x,H)}for(let y=0;y<H;y+=52){ctx.moveTo(0,y);ctx.lineTo(W,y)}ctx.stroke();
 function stroke(list,color,width){
  ctx.beginPath();for(const s of list){const [a,b]=s.coordinates,p=project(...a,W,H),q=project(...b,W,H);
   if(Math.max(p[0],q[0])<0||Math.min(p[0],q[0])>W||Math.max(p[1],q[1])<0||Math.min(p[1],q[1])>H)continue;
   ctx.moveTo(...p);ctx.lineTo(...q);
  }ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
 }
 stroke(segments,"#385262",scale<3?2:1);if(focusRoad)stroke(focusRoad.segments,"#79a8c1",3);
 stroke(candidates.map(c=>c.segment),"#a2c8db",3);if(selected)stroke([selected],"#54e7bb",6);
 if(gpsPoint){const [x,y]=project(gpsPoint.lon,gpsPoint.lat,W,H);ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fillStyle="#58a8ff";ctx.fill();ctx.strokeStyle="#e9f3ff";ctx.lineWidth=2;ctx.stroke()}
}
$("zoom-in").onclick=()=>{scale=Math.max(.35,scale/1.6);queueDraw()};$("zoom-out").onclick=()=>{scale=Math.min(300,scale*1.6);queueDraw()};
$("reset-map").onclick=()=>{if(selected){center=midpoint(selected);scale=1.8}else if(focusRoad)groupBounds(focusRoad);else{center={lat:6.949,lon:126.234};scale=29}queueDraw()};
canvas.addEventListener("pointerdown",e=>{if(!loaded||e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,center:{...center},id:e.pointerId,moved:false}});
canvas.addEventListener("pointermove",e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.hypot(dx,dy)>5)drag.moved=true;if(drag.moved){center={lon:drag.center.lon-dx*scale/(111195*Math.cos(drag.center.lat*Math.PI/180)),lat:drag.center.lat+dy*scale/111195};queueDraw()}});
canvas.addEventListener("pointerup",e=>{if(!drag||drag.id!==e.pointerId)return;const moved=drag.moved;drag=null;if(moved)return;
 if(scale>12){status("location-message","Zoom in further before choosing an exact road segment.",true);return;}
 const r=canvas.getBoundingClientRect(),p=unproject(e.clientX-r.left,e.clientY-r.top,r.width,r.height);
 chooseAt(p,"Map selection",Math.min(120,Math.max(20,scale*14)));
});
canvas.addEventListener("pointercancel",()=>{drag=null});
new ResizeObserver(queueDraw).observe(canvas);
(async()=>{
 await health();
 try{
  const response=await fetch("/assets/report-catalog.json.gz",{cache:"no-store",credentials:"same-origin"});
  if(!response.ok||response.headers.get("X-Mati-Road-Snapshot")!==SHA)throw Error("Road snapshot unavailable");
  const bytes=await response.arrayBuffer(),digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
  if(digest!==response.headers.get("X-Mati-Catalog-SHA256"))throw Error("Road catalog checksum mismatch");
  const data=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
  segments=flattenCatalog(data);loaded=true;status("location-message","Road catalog verified. Search, choose a test area, or use one-time GPS.");queueDraw();
 }catch(e){status("location-message","Road data unavailable: "+e.message,true)}
 controls();
 if(pending){unknownReceipt("Checking for the previously submitted receipt…");await checkReceipt()}
 else if(lastReceipt){$("receipt").hidden=false;$("receipt-heading").textContent="Checking saved receipt";$("receipt-description").textContent="Status is not confirmed until the test API responds.";$("receipt-id").textContent="Receipt: "+lastReceipt;await checkReceipt()}
})();
setInterval(async()=>{if(document.visibilityState==="visible"){await health();if(pending||lastReceipt)await checkReceipt()}},20000);
document.addEventListener("visibilitychange",()=>{if(document.hidden){epoch++;gpsPoint=null;queueDraw()}else{health().then(checkReceipt);}});
