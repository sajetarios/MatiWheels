import {test} from "node:test";
import assert from "node:assert/strict";
import {VERSION,SNAPSHOT,integrationStatus,inspectFieldReport} from "./release-readiness.mjs";
import {createIntegrationClient} from "./integration-client.mjs";
import {startFieldReport,observeFieldFix,setFieldCheck,fieldChecks} from "../navigation-lab/field-report.mjs";
test("integration never permits fleet dispatch",async()=>{
 const s=integrationStatus(); assert.equal(s.planningReady,true);assert.equal(s.fleetReady,false);
 const route={status:"ready",management:{snapshotSha256:SNAPSHOT},geometry:{coordinates:[[126.2,6.95]]},steps:[],segmentKeys:[],caution:{previewOnly:false,notes:[]}};
 const c=createIntegrationClient(async path=>path.endsWith("status")?s:route);
 assert.equal((await c.planRoute({})).dispatchAllowed,false);await assert.rejects(c.fleetRoute({}),/fleet-verification-required/);
 await assert.rejects(createIntegrationClient(async()=>({...s,snapshotSha256:"wrong"})).status(),/incompatible/);
 await assert.rejects(createIntegrationClient(async path=>path.endsWith("status")?s:{...route,caution:null}).planRoute({}),/invalid-or-unavailable/);
 await assert.rejects(createIntegrationClient(async()=>({...s,fleetReady:true,productionReady:true})).fleetRoute({}),/fleet-verification-required/);
});
test("only matching aggregate GPS reports qualify for review; no automatic readiness",()=>{
 const r={...startFieldReport("android-chrome","market","car"),release:VERSION,snapshotSha256:SNAPSHOT,capture:"operator-supervised-self-reported"};
 assert.equal(inspectFieldReport(r,"android-chrome").eligible,false);
 for(let i=0;i<10;i++)observeFieldFix(r,8,true,i===9?"arrived":"guiding");
 for(const k of fieldChecks.filter(k=>!["off-route-warning","manual-reroute"].includes(k)))setFieldCheck(r,k,"pass");
 assert.equal(inspectFieldReport(r,"android-chrome").eligible,true);
 for(const bad of [{...r,rawGps:[]},{...r,release:"3.1.0"},{...r,usableFixes:1},{...r,checks:{...r.checks,arrival:"fail"}},{...r,guidanceCounts:{guiding:10}}])assert.equal(inspectFieldReport(bad,"android-chrome").eligible,false);
 assert.equal(inspectFieldReport(r,"iphone-safari").eligible,false);
 assert.equal(integrationStatus().productionReady,false);
});
