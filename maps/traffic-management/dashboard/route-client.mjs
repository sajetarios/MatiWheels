import {profiles} from "/assets/router.mjs";
import "/assets/coverage.js";
const SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
let dataset;
const loading=(async()=>{
  const res=await fetch("/assets/mati-osm.json.gz?snapshot="+SHA,{cache:"default"});
  if(!res.ok)throw Error("Road snapshot unavailable");
  const bytes=await res.arrayBuffer(),hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
  if(hash!==SHA)throw Error("Road snapshot mismatch");
  dataset=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
  const nodes=new Map(dataset.nodes.map(n=>[n[0],n])),roads=[];
  // Use original OSM geometries, not a decorative or invented map.
  for(const [,refs,tags] of dataset.ways){
    const coords=refs.map(id=>{const n=nodes.get(id);return [n[2],n[1]]});
    roads.push({coords,major:/^(primary|secondary|trunk|motorway)/.test(tags.highway)});
  }
  postMessage({type:"ready",roads,source:dataset.source});
})().catch(e=>postMessage({type:"fatal",reason:e.message}));
self.onmessage=async({data:d})=>{
  if(d?.type!=="route")return;
  await loading;
  try {
    const {requestJson,ENVIRONMENT}=await import("/assets/service-client.mjs");
    if(!dataset||!profiles.includes(d.profile)||d.advisories?.snapshotSha256!==SHA||d.advisories.environment!==ENVIRONMENT)throw Error("Verified management snapshot unavailable");
    const r=await requestJson("/v1/route",{from:d.from,to:d.to,profile:d.profile},{timeout:25000,retries:1});
    if(r.status!=="ready"||r.management?.snapshotSha256!==SHA||r.management?.environment!==ENVIRONMENT)throw Error("Unexpected route response");
    postMessage({type:"route",id:d.id,result:r});
  }catch(e){postMessage({type:"route",id:d.id,result:{status:"unavailable",reason:e.message}})}
};
