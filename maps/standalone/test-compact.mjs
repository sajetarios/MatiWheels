import test from "node:test";
import assert from "node:assert/strict";
import {loadMatiDataset} from "../road-routing/load.mjs";
import {buildGraph,calculateRoute} from "../road-routing/router.mjs";
import {applyOverlay,segmentKey} from "../traffic-management/overlay.mjs";
import {packGraph,openCompactGraph} from "./compact-graph.mjs";
import {ACCESS_WAYPOINTS} from "../navigation-lab/access-waypoints.mjs";
const source=loadMatiDataset().dataset;
const terminal={lat:6.95744,lon:126.20773},bay={lat:6.95012,lon:126.21707},campus={lat:6.93227,lon:126.25522},market={lat:6.9568,lon:126.20755};
const journeys=[[bay,campus],[terminal,market],[campus,bay],[terminal,ACCESS_WAYPOINTS["wp:dahican-amihan-turnoff"].point],[terminal,{lat:6.92443,lon:126.28302}],[terminal,{lat:6.51887,lon:126.216153}],[terminal,ACCESS_WAYPOINTS["wp:cabuaya"].point]];
for(const profile of ["car","motorcycle"])test("compiled graph parity: "+profile,()=>{
 const g=buildGraph(source,profile),p=packGraph(g),cg=openCompactGraph(p.buffer,p.meta);
 for(const [from,to] of journeys){
  const direct=calculateRoute(g,from,to),compact=calculateRoute(cg,from,to,{heuristic:true});
  assert.equal(compact.status,direct.status);if(direct.status==="ready"){assert.ok(Math.abs(compact.durationSeconds-direct.durationSeconds)<=1);assert.ok(Math.abs(compact.distanceMeters-direct.distanceMeters)<=1);}else assert.equal(compact.reason,direct.reason);
 }
 const before=calculateRoute(g,bay,campus),mid=before.segments[Math.floor(before.segments.length/2)],key=segmentKey(mid.wayId,mid.fromNodeId,mid.toNodeId);
 const closures=[{segmentKey:key}],reference=calculateRoute(applyOverlay(g,closures,[]).graph,bay,campus),compact=calculateRoute(openCompactGraph(p.buffer,p.meta,closures,[]),bay,campus,{heuristic:true});
 assert.equal(compact.status,reference.status);
 if(compact.status==="ready"){assert.ok(!compact.segments.some(s=>segmentKey(s.wayId,s.fromNodeId,s.toNodeId)===key));assert.ok(Math.abs(compact.durationSeconds-reference.durationSeconds)<=1);}
});
