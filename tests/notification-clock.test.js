import {test} from "node:test";
import assert from "node:assert/strict";
import {clock} from "../cloud/alert-clock.js";
import {sign} from "../cloud/security.js";
const secret = "synthetic-test-credential-for-clock-only";
test("the official scheduler targets production with a timestamp-bound HMAC and no redirects", async t => {
  let request;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    request = {url, options};
    return Response.json({queued:0, failed:0});
  });
  t.mock.method(console, "log", () => {});
  await clock(false).scheduled(null,{MW_ALERT_CLOCK:secret, MW_ALERT_TARGET:"official"});
  assert.equal(request.url,"https://app.matiwheels.com/api/pilot");
  assert.equal(request.options.redirect,"manual");
  const body=JSON.parse(request.options.body);
  assert.equal(body.op,"alertClock");
  assert.ok(Math.abs(Date.now()-body.time)<1000);
  assert.equal(request.options.headers.Authorization,"Bearer "+await sign(secret,"clock:"+body.time));
});
test("pilot and isolated device test keep separate endpoints",async t=>{
  const urls=[];
  t.mock.method(globalThis,"fetch", async url=>{urls.push(url);return Response.json({})});
  t.mock.method(console,"log",()=>{});
  await clock(false).scheduled(null,{MW_ALERT_CLOCK:secret});
  await clock(true).scheduled(null,{MW_ALERT_CLOCK:secret, MW_ALERT_TARGET:"official"});
  assert.deepEqual(urls,["https://matiwheels-pilot.pages.dev/api/pilot","https://matiwheels-alert-test.pages.dev/api/pilot"]);
});
test("invalid targets, insufficient credentials, and HTTP redirects fail closed",async t=>{
  let requests=0;
  t.mock.method(globalThis,"fetch",async()=>{requests++;return new Response(null,{status:302})});
  await assert.rejects(clock(false).scheduled(null,{MW_ALERT_CLOCK:secret,MW_ALERT_TARGET:"https://invalid.example"}),/Invalid alert dispatcher target/);
  await assert.rejects(clock(false).scheduled(null,{MW_ALERT_CLOCK:"short"}),/Missing clock credential/);
  assert.equal(requests,0);
  await assert.rejects(clock(false).scheduled(null,{MW_ALERT_CLOCK:secret,MW_ALERT_TARGET:"official"}),/302/);
  assert.equal(requests,1);
});
