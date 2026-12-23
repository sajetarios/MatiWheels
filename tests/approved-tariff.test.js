
import {test} from "node:test";
import assert from "node:assert/strict";
import {priceFor,validateDraft,makeFareOffer,verifyFareOffer,feeFor} from "../cloud/tariff.js";

// Node's WebCrypto lacks Cloudflare's timingSafeEqual; verify success using
// the real HMAC and a constant-time comparison implementation for tests.
if(!crypto.subtle.timingSafeEqual)Object.defineProperty(crypto.subtle,"timingSafeEqual",{value:(a,b)=>Buffer.from(a).equals(Buffer.from(b))});
const secret="synthetic-only",session="session-1", now=Date.now(), route={a:0,b:1,v:2,n:2};
const policy={...validateDraft({vehicle:2,fuelCents:6500,basis:"passenger",rounding:"prorate",effectiveAt:0,authority:"Test ordinance",fuelSource:"Test fuel bulletin"},now),version:"version-1",effectiveAt:now};
test("Approved fare: category, passengers, fractional distance, centavo settlement and fare lock",async()=>{
 const offer=await makeFareOffer(secret,session,route,policy,2,3505,8,now);
 const price=await verifyFareOffer(secret,session,{...route,priceQuote:offer},policy,2,12,now);
 assert.equal(price.fare,43.04);assert.equal(price.feeCents,516);assert.equal(feeFor(price),516);
 assert.equal(priceFor({...policy,basis:"trip",rounding:"started-km"},3505,2,12,8).fare,23);
 assert.equal(priceFor({...policy,basis:"trip",rounding:"completed-km"},3505,2,12,8).fare,20);
 for(const [s,q,p,r,n] of [[session,{...route,n:1,priceQuote:offer},policy,2,now],["other", {...route,priceQuote:offer},policy,2,now],[session,{...route,priceQuote:{...offer,meters:9000}},policy,2,now],[session,{...route,priceQuote:offer},{...policy,version:"new"},2,now],[session,{...route,priceQuote:offer},policy,3,now],[session,{...route,priceQuote:offer},policy,2,now+180001]])await assert.rejects(()=>verifyFareOffer(secret,s,q,p,r,12,n));
 assert.throws(()=>validateDraft({...policy,fuelCents:4999,effectiveAt:0},now));
 const rows=policy.matrix.map(r=>r.slice());
 rows[1][2]=2500;
 const updated=validateDraft({...policy,matrix:rows,effectiveAt:0},now);
 assert.equal(priceFor({...updated,version:"v2",effectiveAt:now},3000,2,12,8).fare,50);
 assert.equal(priceFor(policy,3000,2,12,8).fare,40);
 const gap=rows.map(r=>r.slice());gap[1][0]++;
 assert.throws(()=>validateDraft({...updated,matrix:gap},now));
});
