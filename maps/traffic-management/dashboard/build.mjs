// Deterministic single-module Sites Worker build; no Node dependencies at runtime.
// Run from repo root, or provide --out and optional --manifest.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from "node:fs";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {gzipSync,gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {useShell} from "../../standalone/ui-shell.mjs";
import {packGraph} from "../../standalone/compact-graph.mjs";
import {buildGraph} from "../../road-routing/router.mjs";
import "../../../web/coverage.js";
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,"../../..");
const arg=flag=>{const i=process.argv.indexOf(flag);return i<0?null:process.argv[i+1]};
const out=resolve(arg("--out")||"dist"),manifest=arg("--manifest")||resolve(root,".openai/hosting.json");
const roadPath=resolve(root,"maps/road-routing/mati-osm.json.gz"),bytes=readFileSync(roadPath);
const SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
if(createHash("sha256").update(bytes).digest("hex")!==SHA)throw Error("Wrong road snapshot");
const dataset=JSON.parse(gunzipSync(bytes)),catalog=Object.create(null),index=new Map(),compiled={};
for(const [i,profile] of ["car","motorcycle"].entries()){
 const graph=buildGraph(dataset,profile);
 const {buffer,meta}=packGraph(graph);
 const compact=gzipSync(Buffer.from(buffer),{level:9});
 compiled[profile]={meta,data:compact.toString("base64"),sha:createHash("sha256").update(compact).digest("hex")};
 for(const e of graph.edges){
  const a=Math.min(e.from,e.to),b=Math.max(e.from,e.to),k=e.way+":"+a+":"+b;
  let r=index.get(k);
  if(!r){const p=graph.nodes.get(a),q=graph.nodes.get(b);r=[a,b,p.lon,p.lat,q.lon,q.lat,0,0,0,0,globalThis.matiArea.name([(p.lat+q.lat)/2,(p.lon+q.lon)/2])||null];index.set(k,r);
   if(!catalog[e.way])catalog[e.way]=[e.name||null,[]];catalog[e.way][1].push(r);}
  r[6+i*2+(e.from===a?0:1)]=Math.round(e.length/e.seconds*36)/10;
 }
}
const assetMap={
 "/": ["text/html; charset=utf-8",resolve(root,"maps/standalone/portal.html")],
 "/traffic": ["text/html; charset=utf-8",resolve(here,"index.html")],
 "/driver-report": ["text/html; charset=utf-8",resolve(here,"driver-report.html")],
 "/assets/driver-report.css":["text/css; charset=utf-8",resolve(here,"driver-report.css")],
 "/assets/driver-report.js":["text/javascript; charset=utf-8",resolve(here,"driver-report.js")],
 "/assets/report-location.mjs":["text/javascript; charset=utf-8",resolve(here,"report-location.mjs")],
 "/assets/dashboard.css":["text/css; charset=utf-8",resolve(here,"dashboard.css")],
 "/assets/dashboard.js":["text/javascript; charset=utf-8",resolve(here,"dashboard.js")],
 "/assets/route-client.mjs":["text/javascript; charset=utf-8",resolve(here,"route-client.mjs")],
 "/assets/router.mjs":["text/javascript; charset=utf-8",resolve(root,"maps/road-routing/router.mjs")],
 "/assets/overlay.mjs":["text/javascript; charset=utf-8",resolve(root,"maps/traffic-management/overlay.mjs")],
 "/assets/access-waypoints.mjs":["text/javascript; charset=utf-8",resolve(root,"maps/navigation-lab/access-waypoints.mjs")],
 "/assets/coverage.js":["text/javascript; charset=utf-8",resolve(root,"web/coverage.js")],
 "/assets/mati-osm.json.gz":["application/gzip",roadPath]
};
for(const file of ["index.html","lab.css","lab.mjs","road-map.mjs","route-worker.mjs","simulation.mjs","access-waypoints.mjs","gps-quality.mjs","field-report.mjs","place-picker.mjs"]){
 assetMap["/maps/navigation-lab/"+file]=[file.endsWith(".html")?"text/html; charset=utf-8":file.endsWith(".css")?"text/css; charset=utf-8":"text/javascript; charset=utf-8",resolve(root,"maps/navigation-lab",file)];
}
assetMap["/maps/road-routing/guidance.mjs"]=["text/javascript; charset=utf-8",resolve(root,"maps/road-routing/guidance.mjs")];
assetMap["/web/locations.js"]=["text/javascript; charset=utf-8",resolve(root,"web/locations.js")];
assetMap["/verification"]=["text/html; charset=utf-8",resolve(root,"maps/standalone/verification.html")];
assetMap["/docs"]=["text/html; charset=utf-8",resolve(root,"maps/standalone/api-docs.html")];
for(const file of ["portal.css","portal.js","portal-shell.js","api-guide.js","service-client.mjs","verification.js","release-readiness.mjs","integration-client.mjs"]) assetMap["/assets/"+file]=[file.endsWith(".css")?"text/css; charset=utf-8":"text/javascript; charset=utf-8",resolve(root,"maps/standalone",file)];
const assets=Object.fromEntries(Object.entries(assetMap).map(([u,[mime,f]])=>[u,[mime,readFileSync(f).toString("base64")]]));
const withShell=(path,source,active,extra="")=>{assets[path]=["text/html; charset=utf-8",Buffer.from(useShell(source,active,extra)).toString("base64")]};
for(const [path,active,extra] of [["/","home",""],["/traffic","traffic",'<button id="refresh" class="quiet">Refresh</button>'],["/driver-report","report",""],["/docs","docs",""],["/verification","verification",""]])withShell(path,readFileSync(assetMap[path][1],"utf8"),active,extra);
const nav=readFileSync(resolve(root,"maps/navigation-lab/index.html"),"utf8").replace('src="./lab.mjs"','src="./lab.mjs?managed=1"').replace("Static ETA","Estimated time").replace("No live traffic or verified driveway access.","Estimates use available road information. Unreported conditions are unknown.").replace("Location is off. Positions stay in this tab.","Location is off. Live GPS remains on your device. Selected route endpoints are sent only when you calculate.").replace("Mati Maps · Navigation Lab","Mati Maps · Navigation").replace("Test journey","Suggested journeys").replace("Custom journey","Choose start and destination").replace("Dahican Beach — original pin check","Dahican Beach — original pin, access unverified").replace("Cabuaya — original school pin check","Cabuaya — school, connected access unverified").replaceAll("(simulation only)","(preview only)").replace("Navigation test","Directions").replace("Live GPS test","Live navigation").replace("Enable GPS","Start navigation").replace("Stop GPS","Stop navigation").replace("Use GPS fix","Use my location").replace(/Development only · No production navigation, dispatch, fares or\s+tracking/,"Independent Mati Maps · Follow signs and verify actual road access").replace('<div class="test-controls">','<div class="test-controls" hidden>').replace('class="field-section test-controls"','class="field-section test-controls" hidden').replace('<button class="secondary" id="gps-start"','<button class="primary" id="gps-start"');
withShell("/maps/navigation-lab/index.html",nav,"navigation",'<span id="data-status" class="data-status" role="status">Loading local roads…</span>');
withShell("/maps/navigation-lab/field.html",nav.replace('src="./lab.mjs?managed=1"','src="./lab.mjs?managed=1&field=1"').replace('class="field-section test-controls" hidden','class="field-section test-controls"').replace('<details id="field-details">','<details id="field-details" open>').replace("Mati Maps · Navigation","Mati Maps · Device verification"),"verification",'<span id="data-status" class="data-status" role="status">Loading local roads…</span>');
const require=createRequire(import.meta.url),{buildSync}=require(process.env.MATI_ESBUILD_PATH||"esbuild");
const packedBytes=gzipSync(Buffer.from(JSON.stringify(catalog)),{level:9});
const packed=packedBytes.toString("base64"),catalogSha=createHash("sha256").update(packedBytes).digest("hex");
const entry='import {createHostedApi} from "./maps/traffic-management/dashboard/hosted-api.mjs";\nimport {createRouteService} from "./maps/standalone/route-service.mjs";\nimport {resolveAccess,operatorPath} from "./maps/standalone/access.mjs";\nimport "./web/coverage.js";\nimport "./web/locations.js";\nconst SHA='+JSON.stringify(SHA)+';\nconst COMPILED='+JSON.stringify(compiled)+';\nconst ASSETS='+JSON.stringify(assets)+";\nconst CATALOG="+JSON.stringify(packed)+";\nconst CATALOG_SHA="+JSON.stringify(catalogSha)+`; 
const decode=value=>{if(Uint8Array.fromBase64)return Uint8Array.fromBase64(value);const s=atob(value),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a;};
let cachedProfile,cachedGraph;const graphLoading=new Map();
async function loadCompiled(profile){
 if(cachedProfile===profile&&cachedGraph)return cachedGraph;
 if(graphLoading.has(profile))return graphLoading.get(profile);
 const loading=(async()=>{const p=COMPILED[profile],bytes=decode(p.data);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
 if(hash!==p.sha)throw Error("Compiled graph checksum mismatch");
 const buffer=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
 cachedProfile=profile;cachedGraph={buffer,meta:p.meta};return cachedGraph;})();
 graphLoading.set(profile,loading);try{return await loading}finally{graphLoading.delete(profile)}
}
const routeService=createRouteService(loadCompiled,globalThis.matiArea);
let places;const placeSearch=()=>places??=globalThis.matiPlaceSearch.create();
let catalogPromise;
async function getCatalog(){
 if(!catalogPromise)catalogPromise=(async()=>JSON.parse(await new Response(new Blob([decode(CATALOG)]).stream().pipeThrough(new DecompressionStream("gzip"))).text()))().catch(error=>{catalogPromise=null;throw error});
 return catalogPromise;
}
const api=createHostedApi(getCatalog,{routeService,placeSearch});
export default {async fetch(request,env){
 const url=new URL(request.url);let path=url.pathname;
 if(path==="/field-navigation"){const destination=new URL("/maps/navigation-lab/field.html",request.url);destination.search=url.search;return Response.redirect(destination,302);}
 if(path==="/navigation"||path==="/maps/navigation-lab"){const destination=new URL("/maps/navigation-lab/",request.url);destination.search=url.search;return Response.redirect(destination,302);}
 if(path==="/maps/navigation-lab/")path="/maps/navigation-lab/index.html";
 const aliases={"/index.html":"/","/verification/":"/verification","/traffic/":"/traffic","/maps/road-routing/router.mjs":"/assets/router.mjs","/maps/road-routing/mati-osm.json.gz":"/assets/mati-osm.json.gz","/maps/traffic-management/overlay.mjs":"/assets/overlay.mjs","/web/coverage.js":"/assets/coverage.js"};
 path=aliases[path]||path;
 const access=await resolveAccess(request,env);
 if(access.role==="unconfigured"||access.role==="denied")return new Response("Access unavailable",{status:403});
 if(access.role!=="operator"&&operatorPath(path))return new Response(path.startsWith("/v1/")?JSON.stringify({status:"unavailable",reason:"operator-required"}):"Operator access required. Open /driver-report or /navigation.",{status:403,headers:{"Content-Type":path.startsWith("/v1/")?"application/json":"text/plain; charset=utf-8","Cache-Control":"no-store"}});
 if(path.startsWith("/v1/"))return api(request,env,access);
 if(path==="/assets/report-catalog.json.gz"&&request.method==="GET")
   return new Response(decode(CATALOG),{headers:{"Content-Type":"application/gzip","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Mati-Road-Snapshot":SHA,"X-Mati-Catalog-SHA256":CATALOG_SHA}});
 if(path==="/driver-report/"&&request.method==="GET")return Response.redirect(new URL("/driver-report",request.url),302);
 const asset=Object.hasOwn(ASSETS,path)?ASSETS[path]:null;
 if(!asset||request.method!=="GET")return new Response("Not found",{status:404});
 return new Response(decode(asset[1]),{headers:{"Content-Type":asset[0],"Cache-Control":path==="/assets/mati-osm.json.gz"&&url.searchParams.get("snapshot")===SHA?"private, max-age=86400":"no-store","X-Content-Type-Options":"nosniff",
  "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'","Permissions-Policy":(path==="/driver-report"||path==="/maps/navigation-lab/index.html"||path==="/maps/navigation-lab/field.html")?"geolocation=(self), camera=(), microphone=()":"geolocation=(), camera=(), microphone=()"}});
}};
`;
const server=buildSync({stdin:{contents:entry,resolveDir:root,sourcefile:"mati-standalone-entry.mjs"},bundle:true,format:"esm",platform:"browser",target:"es2022",write:false,minify:true}).outputFiles[0].text;
mkdirSync(resolve(out,"server"),{recursive:true});mkdirSync(resolve(out,".openai"),{recursive:true});mkdirSync(resolve(out,"drizzle"),{recursive:true});
writeFileSync(resolve(out,"server/index.js"),server);
const m=JSON.parse(readFileSync(manifest,"utf8"));if(!m.project_id||m.d1!=="DB"||m.static)throw Error("Expected separate Worker project manifest with DB binding");
copyFileSync(manifest,resolve(out,".openai/hosting.json"));copyFileSync(resolve(here,"schema.sql"),resolve(out,"drizzle/0000_traffic_dashboard.sql"));
copyFileSync(resolve(here,"driver-schema.sql"),resolve(out,"drizzle/0001_driver_reporting.sql"));
copyFileSync(resolve(here,"role-schema.sql"),resolve(out,"drizzle/0002_reporter_access.sql"));
copyFileSync(resolve(here,"operations-schema.sql"),resolve(out,"drizzle/0003_operational_records.sql"));
console.log(JSON.stringify({workerBytes:Buffer.byteLength(server),permittedSegments:index.size,catalogWays:Object.keys(catalog).length,snapshot:SHA}));
