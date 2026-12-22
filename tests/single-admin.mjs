import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import worker from "../out/single-admin/_worker.js";
import {adminOrigin, ownerOrigin} from "../cloud/official-owner.js";
const app="https://app.matiwheels.com";
const env={ASSETS:{fetch(){return new Response("public app")}}};
const check=(url,method="GET",headers={})=>worker.fetch(new Request(url,{method,headers}),env,{});
assert(!existsSync("out/single-admin/admin"));
for(const path of ["/admin","/admin/","/admin?next=ignored"]){
  for(const method of ["GET","HEAD"]){
    const r=await check(ownerOrigin+path,method,{"Sec-Fetch-Mode":"navigate"});
    assert.equal(r.status,302);
    assert.equal(r.headers.get("Location"),adminOrigin+"/#");
    assert.equal(r.headers.get("Referrer-Policy"),"no-referrer");
    assert.match(r.headers.get("Cache-Control"),/no-store/);
  }
  for(const [m,h] of [["POST",{}],["OPTIONS",{}],["GET",{Authorization:"Bearer test"}],
      ["GET",{"Proxy-Authorization":"test"}],["GET",{"Sec-Fetch-Mode":"cors"}]]){
    const r=await check(ownerOrigin+path,m,h);
    assert.equal(r.status,404);
    assert(!r.headers.has("Location"));
  }
}
for(const origin of [ownerOrigin,app])
  for(const path of ["/admin/admin.js","/admin/placements","/admin/readiness","/api/owner/placements","/api/owner/"])
    for(const method of ["GET","POST"])
      assert.equal((await check(origin+path,method,{"X-MW-Console":"apex"})).status,404);
assert.equal((await check(adminOrigin)).status,403);
assert.equal(await (await check(app)).text(),"public app");
console.log("Single-host redirect and route isolation checks passed");
