// Deterministic single-module Sites Worker build; no Node dependencies at runtime.
// Run from repo root, or provide --out and optional --manifest.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from "node:fs";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {gzipSync,gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {buildGraph} from "../../road-routing/router.mjs";
import "../../../web/coverage.js";
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,"../../..");
const arg=flag=>{const i=process.argv.indexOf(flag);return i<0?null:process.argv[i+1]};
const out=resolve(arg("--out")||"dist"),manifest=arg("--manifest")||resolve(root,".openai/hosting.json");
const roadPath=resolve(root,"maps/road-routing/mati-osm.json.gz"),bytes=readFileSync(roadPath);
const SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
if(createHash("sha256").update(bytes).digest("hex")!==SHA)throw Error("Wrong road snapshot");
const dataset=JSON.parse(gunzipSync(bytes)),catalog=Object.create(null),index=new Map();
for(const [i,profile] of ["car","motorcycle"].entries()){
 const graph=buildGraph(dataset,profile);
 for(const e of graph.edges){
  const a=Math.min(e.from,e.to),b=Math.max(e.from,e.to),k=e.way+":"+a+":"+b;
  let r=index.get(k);
  if(!r){const p=graph.nodes.get(a),q=graph.nodes.get(b);r=[a,b,p.lon,p.lat,q.lon,q.lat,0,0,0,0,globalThis.matiArea.name([(p.lat+q.lat)/2,(p.lon+q.lon)/2])||null];index.set(k,r);
   if(!catalog[e.way])catalog[e.way]=[e.name||null,[]];catalog[e.way][1].push(r);}
  r[6+i*2+(e.from===a?0:1)]=Math.round(e.length/e.seconds*36)/10;
 }
}
const assetMap={
 "/": ["text/html; charset=utf-8",resolve(here,"index.html")],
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
const assets=Object.fromEntries(Object.entries(assetMap).map(([u,[mime,f]])=>[u,[mime,readFileSync(f).toString("base64")]]));
const hosted=readFileSync(resolve(here,"hosted-api.mjs"),"utf8");
const packedBytes=gzipSync(Buffer.from(JSON.stringify(catalog)),{level:9});
const packed=packedBytes.toString("base64"),catalogSha=createHash("sha256").update(packedBytes).digest("hex");
const server=hosted+"\nconst ASSETS="+JSON.stringify(assets)+";\nconst CATALOG="+JSON.stringify(packed)+";\nconst CATALOG_SHA="+JSON.stringify(catalogSha)+`; 
const decode=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
let catalogPromise;
async function getCatalog(){
 if(!catalogPromise)catalogPromise=(async()=>JSON.parse(await new Response(new Blob([decode(CATALOG)]).stream().pipeThrough(new DecompressionStream("gzip"))).text()))();
 return catalogPromise;
}
const api=createHostedApi(getCatalog);
export default {async fetch(request,env){
 const url=new URL(request.url),path=url.pathname;
 if(path.startsWith("/v1/"))return api(request,env);
 if(path==="/assets/report-catalog.json.gz"&&request.method==="GET")
   return new Response(decode(CATALOG),{headers:{"Content-Type":"application/gzip","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Mati-Road-Snapshot":SHA,"X-Mati-Catalog-SHA256":CATALOG_SHA}});
 if(path==="/driver-report/"&&request.method==="GET")return Response.redirect(new URL("/driver-report",request.url),302);
 const asset=Object.hasOwn(ASSETS,path)?ASSETS[path]:null;
 if(!asset||request.method!=="GET")return new Response("Not found",{status:404});
 return new Response(decode(asset[1]),{headers:{"Content-Type":asset[0],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
  "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'","Permissions-Policy":path==="/driver-report"?"geolocation=(self), camera=(), microphone=()":"geolocation=(), camera=(), microphone=()"}});
}};
`;
mkdirSync(resolve(out,"server"),{recursive:true});mkdirSync(resolve(out,".openai"),{recursive:true});mkdirSync(resolve(out,"drizzle"),{recursive:true});
writeFileSync(resolve(out,"server/index.js"),server);
const m=JSON.parse(readFileSync(manifest,"utf8"));if(!m.project_id||m.d1!=="DB"||m.static)throw Error("Expected separate Worker project manifest with DB binding");
copyFileSync(manifest,resolve(out,".openai/hosting.json"));copyFileSync(resolve(here,"schema.sql"),resolve(out,"drizzle/0000_traffic_dashboard.sql"));
copyFileSync(resolve(here,"driver-schema.sql"),resolve(out,"drizzle/0001_driver_reporting.sql"));
console.log(JSON.stringify({workerBytes:Buffer.byteLength(server),permittedSegments:index.size,catalogWays:Object.keys(catalog).length,snapshot:SHA}));
