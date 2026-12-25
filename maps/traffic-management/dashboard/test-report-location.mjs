import test from "node:test";
import assert from "node:assert/strict";
import {flattenCatalog,nearbySegments,gpsCandidates,roadSearch,segmentDistance} from "./report-location.mjs";
const catalog={"100":["Main Road",[[1,2,126.21,6.95,126.211,6.95,20,20,20,20,"Central"],[2,3,126.211,6.95,126.212,6.95,20,20,20,20,null]]],
 "200":["Parallel Road",[[4,5,126.21,6.9502,126.211,6.9502,20,0,20,0,"Central"]]]};
const segments=flattenCatalog(catalog),now=Date.now();
test("only reportable, permitted Mati segments from the catalog",()=>{assert.deepEqual(segments.map(s=>s.key),["100:1:2","200:4:5"]);assert.equal(roadSearch(segments,"Main").length,1);assert.equal(roadSearch(segments,"Central").length,2);assert.equal(roadSearch(segments,"100")[0].segments.length,1)});
test("local location yields candidates for explicit selection, not automatic certainty",()=>{let r=gpsCandidates(segments,{lat:6.95001,lon:126.2105,accuracy:5,timestamp:now},now);assert.equal(r.status,"choose-segment");assert.equal(r.candidates.length,2);assert.equal(r.candidates[0].segment.key,"100:1:2");assert.ok(segmentDistance({lat:6.95,lon:126.2105},segments[0])<1);});
test("weak, stale, malformed and outside-road observations do not yield suggestions",()=>{for(const fix of [{lat:6.95,lon:126.21,accuracy:36,timestamp:now},{lat:6.95,lon:126.21,accuracy:5,timestamp:now-20001},{lat:NaN,lon:126.21,accuracy:5,timestamp:now}])assert.equal(gpsCandidates(segments,fix,now).status,"weak-or-stale");assert.equal(gpsCandidates(segments,{lat:6.9,lon:126.3,accuracy:5,timestamp:now},now).status,"no-nearby-road");assert.deepEqual(nearbySegments(segments,{lat:6.9,lon:126.3}),[])});
