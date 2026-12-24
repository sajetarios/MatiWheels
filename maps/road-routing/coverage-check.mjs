// Reproducible source-catalog smoke test; not physical road or entrance validation.
import {loadMatiDataset} from './load.mjs';
import {buildGraph,calculateRoute} from './router.mjs';
import '../../web/coverage.js';
import '../../web/locations.js';
const {dataset}=loadMatiDataset();
const profile=process.argv[2]||'car',graph=buildGraph(dataset,profile),rows=globalThis.matiLocations;
const point=([,lat,lon])=>({lat,lon}),from=point(rows[3]);
let ready=0;const results=[];
for(const barangay of globalThis.matiArea.barangays()){
 const candidates=rows.map((r,i)=>({r,i})).filter(({r})=>globalThis.matiArea.locate([r[1],r[2]])===barangay.id);
 const priority=r=>/^(Government|School|University|Transport|Market|Church|Christian)$/.test(r[3])?1:0;
 candidates.sort((a,b)=>priority(b.r)-priority(a.r)||a.i-b.i);
 let result=null,checked=0,failures=[];
 for(const item of candidates.slice(0,6)){
  const route=calculateRoute(graph,from,point(item.r));checked++;
  if(route.status==='ready'){result={id:item.i,name:item.r[0],distanceMeters:route.distanceMeters,estimatedSeconds:route.durationSeconds,snapMeters:route.snap.destination.offsetMeters};break;}
  failures.push({id:item.i,name:item.r[0],reason:route.reason});
 }
 if(result)ready++;
 results.push({barangay:barangay.name,candidates:candidates.length,checked,result,failures});
}
console.log(JSON.stringify({profile,origin:rows[3][0],snapshot:dataset.source.snapshot,roadGraph:graph.stats,barangaysWithRoute:ready,barangaysTested:results.length,results},null,2));
