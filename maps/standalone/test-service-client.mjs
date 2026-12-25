import test from "node:test";
import assert from "node:assert/strict";
import {requestJson,ServiceError} from "./service-client.mjs";
const original=globalThis.fetch;
test("transient read-only service failure retries and recovers; mutation never auto-retries",async()=>{
 try{
  let calls=0;globalThis.fetch=async()=>{calls++;return calls===1?Response.json({reason:"busy"},{status:503}):Response.json({status:"ready"})};
  assert.deepEqual(await requestJson("/v1/route",{from:{},to:{}},{retries:1}),{status:"ready"});assert.equal(calls,2);
  calls=0;globalThis.fetch=async()=>{calls++;return Response.json({reason:"busy"},{status:503})};
  await assert.rejects(requestJson("/v1/driver/reports",{requestId:"x"},{retries:3}),e=>e instanceof ServiceError&&e.status===503);assert.equal(calls,1);
  calls=0;globalThis.fetch=async()=>{calls++;return Response.json({reason:"invalid-parameters"},{status:400})};
  await assert.rejects(requestJson("/v1/route",{}, {retries:2}),e=>e.status===400);assert.equal(calls,1);
 }finally{globalThis.fetch=original}
});
test("lost connection is bounded and classified; abort is respected",async()=>{
 try{
  globalThis.fetch=async(_,o)=>new Promise((resolve,reject)=>o.signal.addEventListener("abort",()=>reject(new DOMException("aborted","AbortError")),{once:true}));
  await assert.rejects(requestJson("/v1/health",undefined,{timeout:20}),e=>e.reason==="request-timeout");
  const c=new AbortController();c.abort();await assert.rejects(requestJson("/v1/health",undefined,{signal:c.signal}),e=>e.reason==="request-cancelled");
 }finally{globalThis.fetch=original}
});
