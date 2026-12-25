import {requestJson,ENVIRONMENT,SNAPSHOT} from "./service-client.mjs";
import {rolePromise} from "./portal-shell.js";
const $=id=>document.getElementById(id);
rolePromise.then(role=>{$("role-status").textContent=role==="operator"?"Operator access · private road operations":"Driver access · private road operations"}).catch(()=>{$("role-status").textContent="Access could not be checked. Refresh or sign in again."});
(async()=>{
 try{
 const h=await requestJson("/v1/health",undefined,{timeout:12000,retries:1});if(h.environment!==ENVIRONMENT)throw Error("unexpected service");
 $("service-status").textContent="Mati Maps connected";$("service-dot").classList.add("connected");
 $("closure-count").textContent=String(h.closedSegments);$("traffic-count").textContent=String(h.observedDirectedSegments);$("api-version").textContent=h.version;
 }catch{$("service-status").textContent="API unavailable";$("service-dot").classList.add("failed")}
})();
(async()=>{
 // Use actual same-origin OSM geometry, not a decorative mock map.
 const canvas=$("overview-map");try{
 const r=await fetch("/assets/mati-osm.json.gz?snapshot="+SNAPSHOT,{cache:"default",signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error();
 const bytes=await r.arrayBuffer(),sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(sha!=="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35")throw Error();
 const data=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
 $("snapshot-label").textContent=data.source.snapshot.slice(0,10);const nodes=new Map(data.nodes.map(n=>[n[0],n]));
 function draw(){
 const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(devicePixelRatio||1,2);if(!w||!h)return;canvas.width=w*d;canvas.height=h*d;
 const c=canvas.getContext("2d");c.scale(d,d);c.fillStyle="#122d39";c.fillRect(0,0,w,h);
 const sx=w/.185,sy=h/.125,scale=Math.min(sx,sy);const project=(lon,lat)=>[w/2+(lon-126.235)*scale,h/2-(lat-6.947)*scale];
 c.lineCap="round";c.lineJoin="round";for(const [major,stroke,lw] of [[false,"#3b6671",.65],[true,"#91c6c1",1.5]]){
 c.strokeStyle=stroke;c.lineWidth=lw;c.beginPath();for(const [,refs,tags] of data.ways){if(/^(primary|secondary|trunk|motorway)/.test(tags.highway)!==major)continue;
 let started=false;for(const id of refs){const n=nodes.get(id);if(!n)continue;const [x,y]=project(n[2],n[1]);if(!started){c.moveTo(x,y);started=true}else c.lineTo(x,y)}}c.stroke()}
 const [x,y]=project(126.21707,6.95012);c.beginPath();c.arc(x,y,5,0,Math.PI*2);c.fillStyle="#57e0b5";c.fill();c.font="bold 12px system-ui";c.fillStyle="#e3f6ef";c.fillText("Mati City",x+10,y-9);
 }
 draw();new ResizeObserver(draw).observe(canvas);
 }catch{$("snapshot-label").textContent="Map preview unavailable"}
})();
