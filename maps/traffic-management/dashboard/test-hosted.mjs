import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const site=process.cwd(),mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:site+"/dist/server/index.js",compatibilityDate:"2026-12-01",d1Databases:{DB:"mati-traffic-private-test"}}));
try{
 const db=await mf.getD1Database("DB");
 for(const sql of readFileSync(site+"/dist/drizzle/0000_traffic_dashboard.sql","utf8").split("--> statement-breakpoint"))if(sql.trim())await db.prepare(sql.trim()).run();
 const base="https://test.invalid",req=async(path,data,origin=base)=>{const r=await mf.dispatchFetch(base+path,data===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(data)});return {status:r.status,data:await r.json()}};
 let h=await req("/v1/health");assert.equal(h.status,200);assert.equal(h.data.environment,"isolated-testing");
 let a=await req("/v1/advisories");assert.equal(a.status,200);assert.equal(a.data.closedSegments,0);
 const s=(await req("/v1/segments?wayId=159475229")).data.segments[0];assert.ok(s?.key);const reason={segmentKey:s.key,kind:"closure",reason:"construction"};
 assert.equal((await req("/v1/reports",reason,"https://malicious.invalid")).status,403);
 let p=await req("/v1/reports",reason);assert.equal(p.status,201);const path="/v1/admin/reports/"+p.data.id+"/review";
 assert.equal((await req("/v1/advisories")).data.closedSegments,0);
 assert.equal((await req(path,{decision:"confirm",evidence:"official-notice",reviewAt:Date.now()+3600000})).status,200);
 a=await req("/v1/advisories");assert.equal(a.data.closedSegments,1);assert.equal(a.data.closures[0].segmentKey,s.key);
 const check=await req("/v1/route/check",{snapshotSha256:h.data.snapshotSha256,segmentKeys:[s.key]});assert.equal(check.data.rerouteRequired,true);
 assert.equal((await req("/v1/admin/closures/"+s.key+"/renew",{evidence:"field-verified",reviewAt:Date.now()+7200000})).status,200);
 assert.equal((await req("/v1/admin/closures/"+s.key+"/reopen",{evidence:"field-verified"})).status,200);
 assert.equal((await req("/v1/advisories")).data.closedSegments,0);
 const i=s.speeds.findIndex(v=>v>0),o={profile:i<2?"car":"motorcycle",wayId:s.wayId,fromNodeId:i%2?s.nodeB:s.nodeA,toNodeId:i%2?s.nodeA:s.nodeB,speedKph:3,sampleCount:5,observedAt:Date.now()-1000,evidence:"field-verified"};
 assert.equal((await req("/v1/admin/traffic",{...o,sampleCount:4})).status,400);
 assert.equal((await req("/v1/admin/traffic",o)).status,201);assert.equal((await req("/v1/admin/traffic",o)).status,409);
 a=await req("/v1/advisories");assert.equal(a.data.traffic.length,1);assert.equal(a.data.traffic[0].level,"heavy");
 assert.equal((await req("/v1/route",{})).status,501);
 const page=await mf.dispatchFetch(base+"/");assert.equal(page.status,200);assert.match(await page.text(),/Road network control/);
 const gz=await mf.dispatchFetch(base+"/assets/mati-osm.json.gz");assert.equal(gz.status,200);assert.equal((await gz.arrayBuffer()).byteLength,890780);
 console.log("Hosted Worker & real local D1 integration passed: migrations, health, catalog, origin guard, report, confirmation, route check, renew, reopen, traffic validation, freshness metadata, HTML and pinned compressed dataset.");
}finally{await mf.dispose()}
