import {requestJson,ENVIRONMENT} from "/assets/service-client.mjs";
const $=id=>document.getElementById(id),SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
const presets={dahican:[{lat:6.95744,lon:126.20773},{lat:6.9239651,lon:126.2788535}],
 market:[{lat:6.95012,lon:126.21707},{lat:6.9568,lon:126.20755}],
 campus:[{lat:6.95012,lon:126.21707},{lat:6.93227,lon:126.25522}],
 cabuaya:[{lat:6.95744,lon:126.20773},{lat:6.51887,lon:126.216153}]};
let advisories=null,reports=[],roads=[],route=null,ready=false,inFlight=false,seq=0,selection=[],segmentCache=new Map(),reviewAction=null,zoom=1,center=[126.245,6.944],lastFetch=0,advisoryReceivedAt=0;
const fmt=t=>t?new Intl.DateTimeFormat("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"}).format(new Date(t)):"—";
const human=s=>s.replaceAll("-"," ").replace(/^./,c=>c.toUpperCase());
const safeFeedback=(s,bad=false)=>{$("feedback").textContent=s;$("feedback").classList.toggle("error",bad)};
async function api(path,data){return requestJson(path,data,{timeout:20000,retries:data===undefined?1:0})}
let refreshRun=0;
function controls(){
 $("route").disabled=!ready||!advisories||inFlight;
 $("segment").disabled=!selection.length||!advisories;
 $("report-form").querySelector("button").disabled=!advisories||!$("segment").value;
 $("traffic-submit").disabled=!advisories||!$("segment").value||!$("direction").value;
}
function option(value,label){const el=document.createElement("option");el.value=value;el.textContent=label;return el;}
function cell(tr,value,cls){let td=document.createElement("td");if(cls){const span=document.createElement("span");span.className=cls;span.textContent=value;td.append(span)}else td.textContent=value;tr.append(td);return td}
function tbutton(label,fn){let b=document.createElement("button");b.type="button";b.className="quiet";b.textContent=label;b.onclick=fn;return b;}
function empty(tbody,message){const tr=document.createElement("tr"),td=cell(tr,message);td.colSpan=5;tbody.replaceChildren(tr)}
function remember(s){if(s?.key)segmentCache.set(s.key,s)}
function nameFor(k){return segmentCache.get(k)?.roadName||("OSM way "+k.split(":")[0])}
function showRecords(){
 const rbody=$("reports"),tbody=$("traffic");rbody.replaceChildren();tbody.replaceChildren();
 const closed=new Map(advisories.closures.map(c=>[c.segmentKey,c]));
 $("closed").textContent=advisories.closedSegments;$("due").textContent=advisories.reviewRequired;$("observed").textContent=advisories.observedDirectedSegments;
 $("pending").textContent=reports.filter(r=>r.status==="pending").length;$("revision").textContent="Revision "+advisories.revision;
 for(const r of reports){
  remember(r.segment);
  const tr=document.createElement("tr"),td=cell(tr,nameFor(r.segmentKey));const sub=document.createElement("span");sub.className="sub";sub.textContent=(r.source==="driver"?"Driver report":"Operator report")+" · "+r.segmentKey;td.append(sub);
  cell(tr,human(r.reason));const closure=closed.get(r.segmentKey),isActive=closure?.reportId===r.id;
  const status=isActive?closure.state:r.reopenedAt?"reopened":r.status;
  cell(tr,human(status),"status "+status);cell(tr,isActive?fmt(closure.reviewAt):"—");const actions=cell(tr,"");const group=document.createElement("div");group.className="rowactions";
  if(r.status==="pending"){group.append(tbutton("Confirm",()=>openReview("confirm",r)),tbutton("Dismiss",()=>openReview("dismiss",r)));}
  if(isActive){group.append(tbutton("Renew",()=>openReview("renew",r)),tbutton("Reopen",()=>openReview("reopen",r)));}
  actions.append(group);rbody.append(tr);
 }
 if(!reports.length)empty(rbody,"No reports yet. Calculate a route, select a segment, and submit a report.");
 for(const t of advisories.traffic){
   const tr=document.createElement("tr");const td=cell(tr,t.segment.roadName||("OSM way "+t.wayId));const sub=document.createElement("span");sub.className="sub";sub.textContent=t.fromNodeId+" → "+t.toNodeId;td.append(sub);
   cell(tr,human(t.profile));cell(tr,t.speedKph+" km/h · "+t.sampleCount+" samples");cell(tr,t.closed?"Closed":human(t.level),"status "+(t.closed?"closed":t.level));cell(tr,fmt(t.expiresAt));tbody.append(tr);
 }
 if(!advisories.traffic.length)empty(tbody,"No fresh traffic observations. Unobserved roads remain unknown.");
}
async function refresh({reroute=false}={}){
 const generation=++refreshRun;try{
  const [a,r]=await Promise.all([api("/v1/advisories"),api("/v1/admin/reports")]);
  if(generation!==refreshRun)return;
  if(a.snapshotSha256!==SHA||a.environment!==ENVIRONMENT)throw Error("Unexpected API or snapshot");
  const changed=advisories&&a.revision!==advisories.revision;
  const expired=advisories&&a.traffic.length!==advisories.traffic.length;
  advisories=a;reports=r.reports;lastFetch=Date.now();advisoryReceivedAt=performance.now();a.closures.forEach(c=>remember(c.segment));a.traffic.forEach(t=>remember(t.segment));
  $("connection").textContent="Connected · road operations";$("connection").classList.remove("error");
  showRecords();draw();controls();
  if((reroute||changed||expired)&&ready)calculate();
 }catch(e){if(generation!==refreshRun)return;advisories=null;route=null;seq++;inFlight=false;$("connection").textContent="API unavailable · routing disabled";$("connection").classList.add("error");for(const key of ["closed","pending","due","observed"])$(key).textContent="—";$("revision").textContent="Revision unavailable";empty($("reports"),"Report data unavailable.");empty($("traffic"),"Traffic data unavailable.");$("route-result").textContent="No route: management data unavailable. "+e.message;draw();controls();safeFeedback(e.message,true);}
}
const worker=new Worker("/assets/route-client.mjs",{type:"module"});
worker.onmessage=({data:d})=>{
 if(d.type==="ready"){roads=d.roads;ready=true;draw();controls();if(advisories)calculate();else $("route-result").textContent="Road data verified. Waiting for management API."}
 if(d.type==="fatal"){ready=false;$("route-result").textContent=d.reason;controls();}
 if(d.type==="route"&&d.id===seq){
   inFlight=false;route=d.result.status==="ready"?d.result:null;
   if(route){const km=(route.distanceMeters/1000).toFixed(2),min=Math.ceil(route.durationSeconds/60),cov=route.trafficCoverage;
     $("route-result").textContent=km+" km · "+min+" min estimate · "+cov.observedSegments+"/"+cov.totalSegments+" segments with measured observations"+(route.caution.previewOnly?" · PREVIEW ONLY: "+route.caution.notes.join(" "):" · Known closures excluded");
     const items=route.segments.map((s,i)=>({key:s.segmentKey,roadName:s.roadName,wayId:s.wayId,fromNodeId:s.fromNodeId,toNodeId:s.toNodeId,profile:$("profile").value,
       coordinates:[route.geometry.coordinates[i],route.geometry.coordinates[i+1]]}));
     setSegments(items);fitRoute();
   }else{$("route-result").textContent="No permitted route · "+(d.result.reason||"unavailable");setSegments([]);draw();}
   controls();
 }
};
worker.onerror=()=>{ready=false;inFlight=false;route=null;$("route-result").textContent="Routing worker unavailable. No substitute route.";controls();draw()};
function calculate(){
 if(!ready||!advisories)return;
 const [from,to]=presets[$("preset").value];inFlight=true;route=null;setSegments([]);draw();controls();
 $("route-result").textContent="Recalculating with current closures and traffic…";
 worker.postMessage({type:"route",id:++seq,from,to,profile:$("profile").value,advisories});
}
function setSegments(items){
 selection=items;const select=$("segment"),prior=select.value;select.replaceChildren(option("","Choose a segment"));
 for(let i=0;i<items.length;i++){
   const s=items[i];select.append(option(String(i),(s.roadName||("Way "+s.wayId))+" · "+s.key));
   remember(s);
 }
 select.value="";chooseSegment();
}
async function chooseSegment(){
 const select=$("segment"),s=select.value===""?null:selection[Number(select.value)],direction=$("direction");
 direction.replaceChildren(option("","Select direction"));direction.disabled=true;
 $("segmentinfo").textContent=s?s.key:"Select a segment from the route or look up a known OSM way ID.";
 if(s){
  try{
   const r=await api("/v1/segments?wayId="+s.wayId);
   if(selection[Number(select.value)]!==s||select.value==="")return;
   const exact=r.segments.find(x=>x.key===s.key);if(!exact)throw Error("Permitted segment unavailable");
   remember(exact);s.full=exact;
   ["car","motorcycle"].forEach((p,i)=>{[0,1].forEach(k=>{const base=exact.speeds[i*2+k];if(base>0){const a=k?exact.nodeB:exact.nodeA,b=k?exact.nodeA:exact.nodeB;direction.append(option([p,a,b].join(":"),human(p)+" · "+a+" → "+b));}})});
   if(s.fromNodeId&&s.profile)direction.value=[s.profile,s.fromNodeId,s.toNodeId].join(":");
   else if(direction.options.length>1)direction.selectedIndex=1;
   direction.disabled=false;
  }catch(e){safeFeedback(e.message,true)}
 }
 controls();draw();
}
$("segment").onchange=chooseSegment;$("direction").onchange=controls;
$("lookup").onclick=async()=>{try{const w=$("way").value.trim();if(!/^\d+$/.test(w))throw Error("Enter an OSM way ID");const r=await api("/v1/segments?wayId="+w);setSegments(r.segments);safeFeedback("Found "+r.segments.length+" permitted segments.");}catch(e){safeFeedback(e.message,true)}};
$("report-form").onsubmit=async e=>{e.preventDefault();const s=selection[Number($("segment").value)];if(!s||$("segment").value==="")return;
 const reason=$("reason").value;if(!reason)return;try{await api("/v1/reports",{segmentKey:s.key,kind:reason==="congestion"?"congestion":"closure",reason});safeFeedback("Report submitted; pending review.");await refresh();}catch(e){safeFeedback(e.message,true)}};
$("traffic-submit").onclick=async()=>{const s=selection[Number($("segment").value)],v=$("direction").value;if(!s||!v)return;
 if(!$("traffic-verified").checked||!$("traffic-evidence").value||!$("speed").value||!$("samples").value||!$("age-minutes").value||!Number.isInteger(Number($("age-minutes").value))||Number($("age-minutes").value)<0||Number($("age-minutes").value)>14){safeFeedback("Enter actual speed, sample count, measurement age, source and confirm measurements.",true);return;}const [profile,a,b]=v.split(":");
 try{await api("/v1/admin/traffic",{profile,wayId:s.wayId,fromNodeId:Number(a),toNodeId:Number(b),speedKph:Number($("speed").value),sampleCount:Number($("samples").value),observedAt:Math.floor(advisories.asOf+Math.max(0,performance.now()-advisoryReceivedAt)-Number($("age-minutes").value)*60000-1000),evidence:$("traffic-evidence").value});$("traffic-verified").checked=false;$("speed").value="";$("samples").value="";$("traffic-evidence").value="";$("age-minutes").value="";safeFeedback("Observation saved for 15 minutes.");await refresh({reroute:true});}catch(e){safeFeedback(e.message,true)}};
function openReview(action,r){
 reviewAction={action,r};$("dialog-title").textContent=human(action)+" "+(action==="confirm"||action==="dismiss"?"report":"closure");
 $("dialog-message").textContent=nameFor(r.segmentKey)+" · "+r.segmentKey+" · Confirm only independently verified conditions.";
 $("review-time").hidden=!(action==="renew"||action==="confirm"&&r.kind==="closure");
 $("evidence").disabled=action==="dismiss";$("evidence").value="";$("verified").checked=false;$("verified").disabled=action==="dismiss";$("evidence-check").hidden=action==="dismiss";$("review-dialog").showModal();
}
$("cancel").onclick=()=>$("review-dialog").close();
$("review-form").onsubmit=async e=>{e.preventDefault();if(!reviewAction)return;const {action,r}=reviewAction;
 if(action!=="dismiss"&&(!$("verified").checked||!$("evidence").value)){safeFeedback("Verify actual road conditions and select the source first.",true);return;}
 const evidence=$("evidence").value,reviewAt=Math.floor((advisories?.asOf??Date.now())+Math.max(0,performance.now()-advisoryReceivedAt)+Number($("hours").value)*3600000-1000);
 let path,data;if(action==="confirm"||action==="dismiss"){path="/v1/admin/reports/"+r.id+"/review";data={decision:action};if(action==="confirm"){data.evidence=evidence;if(r.kind==="closure")data.reviewAt=reviewAt;}}
 else{path="/v1/admin/closures/"+r.segmentKey+"/"+action;data={evidence};if(action==="renew")data.reviewAt=reviewAt;}
 try{await api(path,data);$("review-dialog").close();safeFeedback("Decision saved: "+action+".");await refresh({reroute:true});}catch(err){$("review-dialog").close();safeFeedback(err.message,true)}};
$("refresh").onclick=()=>refresh({reroute:true});$("route").onclick=async()=>{await refresh();if(advisories)calculate();};
$("preset").onchange=()=>{route=null;setSegments([]);draw();if(ready&&advisories)calculate()};$("profile").onchange=$("preset").onchange;
const canvas=$("map"),ctx=canvas.getContext("2d"),project=(lon,lat,W,H)=>[W/2+(lon-center[0])*zoom*W/.115,H/2-(lat-center[1])*zoom*W/.115];
function line(points,color,width,W,H){
 if(!points?.length)return;ctx.beginPath();let first=true;for(const [x,y] of points){const [px,py]=project(x,y,W,H);if(first){ctx.moveTo(px,py);first=false}else ctx.lineTo(px,py)}ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function draw(){
 const W=canvas.clientWidth,H=canvas.clientHeight;if(!W||!H)return;const d=Math.min(devicePixelRatio||1,2);if(canvas.width!==Math.round(W*d)||canvas.height!==Math.round(H*d)){canvas.width=Math.round(W*d);canvas.height=Math.round(H*d)}ctx.setTransform(d,0,0,d,0,0);ctx.fillStyle="#101d2a";ctx.fillRect(0,0,W,H);ctx.lineJoin="round";ctx.lineCap="round";
 // Background grid is only a visual map scale aid, not geography.
 ctx.strokeStyle="#172736";ctx.lineWidth=1;for(let x=0;x<W;x+=52){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke()}for(let y=0;y<H;y+=52){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke()}
 for(const r of roads)line(r.coords,r.major?"#466071":"#263d4c",r.major?1.75:.75,W,H);
 if(route)line(route.geometry.coordinates,"#58a8ff",4,W,H);
 if(advisories){for(const t of advisories.traffic)if(!t.closed)line(t.segment.coordinates,t.level==="heavy"?"#f86b77":t.level==="moderate"?"#f4b850":"#63dca4",5,W,H);
 for(const c of advisories.closures)line(c.segment.coordinates,"#f86b77",6,W,H);}
 const s=$("segment").value!==""?selection[Number($("segment").value)]:null;if(s)line(s.full?.coordinates||s.coordinates,"#eaeaff",5,W,H);
 const [a,b]=presets[$("preset").value];for(const [i,p] of [a,b].entries()){const [x,y]=project(p.lon,p.lat,W,H);ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fillStyle=i?"#54e7bb":"#fff";ctx.fill();ctx.strokeStyle="#101d2a";ctx.lineWidth=2;ctx.stroke();ctx.fillStyle="#dfeaf3";ctx.font="600 12px system-ui";ctx.fillText(i?"Destination":"Start",x+11,y-8);}
}
function fitRoute(){const coords=route?.geometry.coordinates;if(coords?.length){const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]);const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);center=[(x0+x1)/2,(y0+y1)/2];zoom=Math.max(.1,Math.min(20,.115/Math.max((x1-x0)*1.25,(y1-y0)*1.25*canvas.clientWidth/canvas.clientHeight,.005)))}else{center=[126.245,6.944];zoom=1}draw();}
$("zoomin").onclick=()=>{zoom=Math.min(40,zoom*1.4);draw()};$("zoomout").onclick=()=>{zoom=Math.max(.1,zoom/1.4);draw()};$("fit").onclick=fitRoute;
canvas.onclick=e=>{if(!selection.length)return;const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let best=-1,d=15;
 selection.forEach((s,i)=>{const ps=s.coordinates;if(!ps||ps.length<2)return;const a=project(...ps[0],r.width,r.height),b=project(...ps[1],r.width,r.height),dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));const dist=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);if(dist<d){best=i;d=dist}});if(best>=0){$("segment").value=String(best);chooseSegment()}};
new ResizeObserver(draw).observe(canvas);refresh().then(()=>{if(ready&&advisories)calculate()});setInterval(()=>{if(document.visibilityState==="visible")refresh()},30000);
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&Date.now()-lastFetch>30000)refresh({reroute:true})});
