import {buildGraph,calculateRoute,profiles} from "/assets/router.mjs";
import {applyOverlay,segmentKey,directedKey} from "/assets/overlay.mjs";
import {routeCaution} from "/assets/access-waypoints.mjs";
import "/assets/coverage.js";
const SHA="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
let dataset,graph,profile;
const loading=(async()=>{
  const res=await fetch("/assets/mati-osm.json.gz",{cache:"no-store"});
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
    if(!dataset||!profiles.includes(d.profile)||d.advisories?.snapshotSha256!==SHA||d.advisories.environment!=="isolated-testing")throw Error("Verified management snapshot unavailable");
    if(![d.from,d.to].every(p=>matiArea.contains([p.lat,p.lon])))throw Error("Outside Mati coverage");
    if(profile!==d.profile){graph=null;profile=null;graph=buildGraph(dataset,d.profile);profile=d.profile;}
    const now=Date.now(),a=d.advisories;
    const overlay=applyOverlay(graph,a.closures,a.traffic.filter(t=>t.expiresAt>now));
    const r=calculateRoute(overlay.graph,d.from,d.to);
    if(r.status==="ready"){
      r.coverage={leavesMati:r.geometry.coordinates.some(([lon,lat])=>!matiArea.contains([lat,lon]))};
      r.caution=routeCaution(r,[{point:d.from},{point:d.to}]);
      for(const s of r.segments){
        s.segmentKey=segmentKey(s.wayId,s.fromNodeId,s.toNodeId);
        s.traffic=overlay.trafficByEdge.get(directedKey(d.profile,s.wayId,s.fromNodeId,s.toNodeId))||null;
      }
      r.segmentKeys=[...new Set(r.segments.map(s=>s.segmentKey))];
      r.trafficCoverage={observedSegments:r.segments.filter(s=>s.traffic).length,totalSegments:r.segments.length};
      r.managementRevision=a.revision;
    }
    postMessage({type:"route",id:d.id,result:r});
  }catch(e){postMessage({type:"route",id:d.id,result:{status:"unavailable",reason:e.message}})}
};
