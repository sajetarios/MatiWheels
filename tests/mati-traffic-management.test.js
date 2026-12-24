import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { loadMatiDataset } from "../maps/road-routing/load.mjs";
import { buildGraph,calculateRoute } from "../maps/road-routing/router.mjs";
import { ACCESS_WAYPOINTS } from "../maps/navigation-lab/access-waypoints.mjs";
import { createTrafficServer } from "../maps/traffic-management/server.mjs";
import { applyOverlay,edgeIndex,directedKey } from "../maps/traffic-management/overlay.mjs";
import { openTrafficStore,TRAFFIC_TTL } from "../maps/traffic-management/store.mjs";
import "../web/locations.js";
const admin="a".repeat(48), reporter="r".repeat(48);
const now0=1800000000000, sha256="1".repeat(64);
const dataset={schema:1,source:{snapshot:"synthetic-test",bounds:[6.9,126.1,7.1,126.4]},
  nodes:[[1,6.95,126.2],[2,6.95,126.201],[3,6.951,126.201],[4,6.95,126.202],[5,6.951,126.202]],
  ways:[[100,[1,2],{highway:"residential"}],[200,[2,3],{highway:"residential"}],
    [300,[2,4,5,3],{highway:"residential"}],[400,[1,3],{highway:"residential",access:"private"}]],
  restrictions:[]};
const from={lat:6.95,lon:126.2},to={lat:6.951,lon:126.201}, profile="car";
const closed="200:2:3";
const wayIds=r=>[...new Set(r.segments.map(s=>s.wayId))];
async function fixture(t,roadData={dataset,sha256},area={contains:()=>true}) {
  const directory=await mkdtemp(join(tmpdir(),"mati-traffic-"));
  let now=now0, service,url;
  const stop=async()=>{if(service?.listening){const done=once(service,"close");service.close();await done;}};
  const start=async()=>{service=createTrafficServer({directory,adminToken:admin,reporterToken:reporter,clock:()=>now,roadData,area});
    service.listen(0,"127.0.0.1");await once(service,"listening");url="http://127.0.0.1:"+service.address().port;};
  await start();t.after(async()=>{await stop();await rm(directory,{recursive:true,force:true});});
  const request=async(path,body,token=reporter,headers={})=>{
    const r=await fetch(url+path,{method:body===undefined?"GET":"POST",headers:{...(token?{Authorization:"Bearer "+token}:{}),
      ...(body===undefined?{}:{"Content-Type":"application/json"}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {code:r.status,body:await r.json()};
  };
  return {request,directory,setNow:n=>now=n,restart:async()=>{await stop();await start();}};
}
test("pending reports are inert, authorized confirmation diverts both directions, expiration requires review, reopening is explicit and durable",async t=>{
  const f=await fixture(t),q=f.request;
  assert.equal((await q("/v1/health",undefined,null)).code,401);
  assert.equal((await q("/v1/health",undefined,reporter,{Origin:"https://other.test"})).code,403);
  assert.equal((await q("/v1/admin/reports")).code,403);
  const base=(await q("/v1/route",{from,to,profile})).body;
  assert.deepEqual(wayIds(base),[100,200]);
  assert.equal(base.traffic,"unavailable");
  assert.equal(base.management.realtimeTrafficFeed,false);
  assert.equal((await q("/v1/reports",{segmentKey:"400:1:3",kind:"closure",reason:"flooding"})).code,400);
  const pending=await q("/v1/reports",{segmentKey:closed,kind:"closure",reason:"flooding"});
  assert.equal(pending.code,201);
  assert.equal((await q("/v1/route",{from,to,profile})).body.distanceMeters,base.distanceMeters);
  const review="/v1/admin/reports/"+pending.body.id+"/review";
  assert.equal((await q(review,{decision:"confirm",evidence:"field-verified",reviewAt:now0+1000})).code,403);
  assert.equal((await q(review,{decision:"confirm",evidence:"field-verified",reviewAt:now0-1},admin)).code,400);
  assert.equal((await q(review,{decision:"confirm",evidence:"field-verified",reviewAt:now0+1000},admin)).code,200);
  assert.equal((await q(review,{decision:"dismiss"},admin)).code,409);
  const check=(await q("/v1/route/check",{snapshotSha256:sha256,segmentKeys:base.segmentKeys})).body;
  assert.deepEqual(check.blockedSegments,[closed]);assert.equal(check.rerouteRequired,true);
  for(const vehicle of ["car","motorcycle"]) for(const [a,b] of [[from,to],[to,from]]) {
    const r=(await q("/v1/route",{from:a,to:b,profile:vehicle})).body;
    assert.equal(r.status,"ready");assert.equal(r.segmentKeys.includes(closed),false);
    assert.ok(r.distanceMeters>base.distanceMeters);
  }
  // A pin inside a blocked segment cannot be snapped away from the closure or routed through it.
  assert.equal((await q("/v1/route",{from,to:{lat:6.9505,lon:126.201},profile})).code,422);
  f.setNow(now0+2000);await f.restart();
  const advisories=(await q("/v1/advisories")).body;
  assert.equal(advisories.closures[0].state,"review-required");
  assert.equal(advisories.reviewRequired,1);
  assert.equal((await q("/v1/route",{from,to,profile})).body.segmentKeys.includes(closed),false);
  const renewal=await q("/v1/admin/closures/"+closed+"/renew",{evidence:"official-notice",reviewAt:now0+10000},admin);
  assert.equal(renewal.code,200);
  assert.equal((await q("/v1/advisories")).body.closures[0].state,"closed");
  assert.equal((await q("/v1/admin/closures/"+closed+"/reopen",{evidence:"official-notice"})).code,403);
  assert.equal((await q("/v1/admin/closures/"+closed+"/reopen",{evidence:"official-notice"},admin)).code,200);
  await f.restart();
  assert.deepEqual(wayIds((await q("/v1/route",{from,to,profile})).body),[100,200]);
  assert.equal((await q("/v1/advisories")).body.closedSegments,0);
  assert.equal((await stat(join(f.directory,"mati-maps-traffic.sqlite"))).mode & 0o777,0o600);
});
test("traffic uses only fresh operator aggregates, never increases baseline speed and never closes roads from a slowdown alone",async t=>{
  const f=await fixture(t),q=f.request;
  const base=(await q("/v1/route",{from,to,profile})).body;
  const observation={profile,wayId:200,fromNodeId:2,toNodeId:3,speedKph:0,sampleCount:5,observedAt:now0,evidence:"field-verified"};
  assert.equal((await q("/v1/admin/traffic",observation)).code,403);
  assert.equal((await q("/v1/admin/traffic",{...observation,sampleCount:4},admin)).code,400);
  assert.equal((await q("/v1/admin/traffic",{...observation,observedAt:now0-TRAFFIC_TTL},admin)).code,400);
  assert.equal((await q("/v1/admin/traffic",{...observation,lat:6.95},admin)).code,400);
  const congestion=await q("/v1/reports",{segmentKey:closed,kind:"congestion",reason:"congestion"});
  assert.equal((await q("/v1/admin/reports/"+congestion.body.id+"/review",{decision:"confirm",evidence:"field-verified"},admin)).code,200);
  assert.equal((await q("/v1/route",{from,to,profile})).body.traffic,"unavailable");
  assert.equal((await q("/v1/admin/traffic",observation,admin)).code,201);
  assert.equal((await q("/v1/admin/traffic",observation,admin)).code,409);
  const r=(await q("/v1/route",{from,to,profile})).body;
  assert.deepEqual(wayIds(r),[100,300]);
  assert.equal(r.management.closedSegments,0);
  const advisory=(await q("/v1/advisories")).body.traffic[0];
  assert.equal(advisory.level,"heavy");
  assert.equal(advisory.closed,false);
  assert.deepEqual(advisory.segment.coordinates,[[126.201,6.95],[126.201,6.951]]);
  assert.deepEqual(wayIds((await q("/v1/route",{from:to,to:from,profile})).body),[200,100]);
  assert.deepEqual(wayIds((await q("/v1/route",{from,to,profile:"motorcycle"})).body),[100,200]);
  // Fresh, moderate observation on the unavoidable first road yields an explicit partial ETA.
  assert.equal((await q("/v1/admin/traffic",{...observation,wayId:100,fromNodeId:1,toNodeId:2,speedKph:12},admin)).code,201);
  const partial=(await q("/v1/route",{from,to,profile})).body;
  assert.equal(partial.etaKind,"operator-observed-traffic-estimate");
  assert.equal(partial.segments[0].traffic.level,"moderate");
  assert.equal(partial.trafficCoverage.observedSegments,1);
  f.setNow(now0+1);
  assert.equal((await q("/v1/admin/traffic",{...observation,wayId:100,fromNodeId:1,toNodeId:2,speedKph:100,observedAt:now0+1},admin)).code,201);
  f.setNow(now0+TRAFFIC_TTL+1);
  const expired=(await q("/v1/route",{from,to,profile})).body;
  assert.equal(expired.etaKind,"static-estimate");assert.equal(expired.durationSeconds,base.durationSeconds);
  assert.equal((await q("/v1/advisories")).body.traffic.length,0);
});
test("overlay never relaxes original OSM access or turns; store refuses a changed snapshot",async t=>{
  const g=buildGraph(dataset,"car");
  const slow=applyOverlay(g,[],[{directedKey:directedKey("car",100,1,2),speedKph:130,sampleCount:5}]);
  assert.equal(calculateRoute(slow.graph,from,to).durationSeconds,calculateRoute(g,from,to).durationSeconds);
  assert.equal(slow.graph.edges.some(e=>e.way===400),false);
  const restricted=buildGraph({...dataset,restrictions:[[999,[["w",100,"from"],["n",2,"via"],["w",200,"to"]],{type:"restriction",restriction:"no_left_turn"}]]},"car");
  assert.deepEqual(wayIds(calculateRoute(applyOverlay(restricted,[],[]).graph,from,to)),[100,300]);
  const disconnected=buildGraph({...dataset,ways:dataset.ways.slice(0,2)},"car");
  assert.equal(calculateRoute(applyOverlay(disconnected,[{segmentKey:closed}],[]).graph,from,to).status,"unavailable");
  const directory=await mkdtemp(join(tmpdir(),"mati-traffic-schema-"));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const index=edgeIndex(new Map([["car",g]]));
  openTrafficStore(directory,sha256,index).close();
  assert.throws(()=>openTrafficStore(directory,"2".repeat(64),index),/snapshot mismatch/);
});
test("real pinned OSM: an operator closure on the Dahican route never appears in the recalculated route; Cabuaya restrictions remain",async t=>{
  const roadData=loadMatiDataset();
  const f=await fixture(t,roadData,globalThis.matiArea),q=f.request;
  const row=matiLocations.find(r=>r[0]==="Bus Terminal"),bus={lat:row[1],lon:row[2]};
  const dahican=ACCESS_WAYPOINTS["wp:dahican-amihan-turnoff"].point;
  const base=(await q("/v1/route",{from:bus,to:dahican,profile:"car"})).body;
  assert.equal(base.status,"ready");assert.equal(base.distanceMeters,12862);
  const key=base.segmentKeys[Math.floor(base.segmentKeys.length/2)];
  const report=(await q("/v1/reports",{segmentKey:key,kind:"closure",reason:"construction"})).body;
  assert.equal((await q("/v1/admin/reports/"+report.id+"/review",{decision:"confirm",evidence:"official-notice",reviewAt:now0+1000},admin)).code,200);
  const next=await q("/v1/route",{from:bus,to:dahican,profile:"car"});
  assert.ok([200,422].includes(next.code));
  if(next.code===200)assert.equal(next.body.segmentKeys.includes(key),false);
  const school=matiLocations.find(r=>r[0]==="Cabuaya Integrated School");
  const blocked=await q("/v1/route",{from:bus,to:{lat:school[1],lon:school[2]},profile:"car"});
  assert.equal(blocked.code,422);
});
