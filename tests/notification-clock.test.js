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
  await clock(false).scheduled(null,{MW_OFFICIAL_ALERT_CLOCK:secret, MW_ALERT_CLOCK:"different-pilot-credential-not-for-official", MW_ALERT_TARGET:"official"});
  assert.equal(request.url,"https://app.matiwheels.com/api/app");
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
  await assert.rejects(clock(false).scheduled(null,{MW_ALERT_CLOCK:secret,MW_ALERT_TARGET:"official"}),/Missing clock credential/);
  assert.equal(requests,0);
  await assert.rejects(clock(false).scheduled(null,{MW_OFFICIAL_ALERT_CLOCK:secret,MW_ALERT_TARGET:"official"}),/302/);
  assert.equal(requests,1);
});

test("dashboard scheduler preserves disabled/pilot behavior; official target uses only its own credential",async t=>{
  const {default:dashboard}=await import("../cloud/alert-clock-dashboard.js");
  const requests=[];
  t.mock.method(globalThis,"fetch",async(url,options)=>{requests.push({url,options});return Response.json({queued:0})});
  t.mock.method(console,"log",()=>{});
  const pilot="different-pilot-credential-not-for-official";
  await dashboard.scheduled(null,{MW_ALERTS_ENABLED:"false",MW_ALERT_CLOCK:pilot});
  await dashboard.scheduled(null,{MW_ALERTS_ENABLED:"true",MW_ALERT_CLOCK:pilot,MW_OFFICIAL_ALERT_CLOCK:secret});
  await dashboard.scheduled(null,{MW_ALERTS_ENABLED:"true",MW_ALERT_CLOCK:pilot,MW_OFFICIAL_ALERT_CLOCK:secret,MW_ALERT_TARGET:"official"});
  assert.equal(requests.length,2);
  for (let i=0;i<2;i++){
    const {url,options}=requests[i];
    assert.equal(url,i?"https://app.matiwheels.com/api/app":"https://matiwheels-pilot.pages.dev/api/pilot");
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers.Authorization,"Bearer "+await sign(i?secret:pilot,"clock:"+JSON.parse(options.body).time));
  }
  await assert.rejects(dashboard.scheduled(null,{MW_ALERTS_ENABLED:"true",MW_ALERT_CLOCK:pilot,MW_ALERT_TARGET:"official"}),/Missing clock credential/);
  assert.equal(requests.length,2);
});
