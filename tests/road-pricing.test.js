import {timingSafeEqual} from "node:crypto";
crypto.subtle.timingSafeEqual ??= timingSafeEqual;
import assert from 'node:assert/strict';
import {validateDraft,priceFor,makeFareOffer,verifyFareOffer} from '../cloud/tariff.js';
// Synthetic test data only. Never used as default prices.
const car=validateDraft({model:'road',vehicle:0,baseCents:4000,perKmCents:1200,
  includedMeters:0,thresholdMeters:200000,laterKmCents:1200,minuteCents:150,
  effectiveAt:0,authority:'Test fixture'});
const bike=validateDraft({...car,vehicle:1,includedMeters:2000,thresholdMeters:7000,
  perKmCents:1000,laterKmCents:2000,minuteCents:0});
const cab=validateDraft({vehicle:2,fuelCents:6500,basis:'passenger',rounding:'started-km',
  authority:'Test fixture',fuelSource:'Test fixture',effectiveAt:0});
assert.equal(priceFor(car,5000,1,10,15).fare,122.5);
assert.equal(priceFor(car,5000,4,10,15).feeCents,1225);
for(const [m,f] of [[1,40],[2000,40],[2001,40.01],[7000,90],[7001,90.02],[8000,110]])
  assert.equal(priceFor(bike,m,1,10,5).fare,f);
assert.equal(priceFor(cab,3000,2,10,5).fare,40);
assert.equal(priceFor(cab,3001,2,10,5).fare,46);
for(const change of [{vehicle:2},{perKmCents:-1},{thresholdMeters:1000},{minuteCents:1.2}])
  assert.throws(()=>validateDraft({...bike,...change}));
const policy={...car,version:'a'},q={a:0,b:2,v:0,n:1};
q.priceQuote=await makeFareOffer('test','session',q,policy,3,5000,15,1000);
const verify=(request,now=1001)=>verifyFareOffer('test','session',request,policy,3,10,now);
assert.equal((await verify(q)).fare,122.5);
await assert.rejects(verify(q,181000));
await assert.rejects(verify({...q,v:1}));
await assert.rejects(verify({...q,priceQuote:{...q.priceQuote,minutes:1}}));
console.log('Road pricing checks passed');

import {pilotPolicy,validatePilotPolicy} from '../cloud/tariff.js';
const fare=(v,m,n=1,min=15)=>priceFor(pilotPolicy(v),m,n,10,min).fare;
assert.equal(fare(0,5000,4),170);
assert.equal(fare(1,2000),50);
assert.equal(fare(1,7000),100);
assert.equal(fare(1,8000),115);
assert.equal(fare(2,3000),20);
assert.equal(fare(2,4500,2),49);
assert.equal(fare(2,4500),24.5);
assert.equal(pilotPolicy(2).fuelCents,6950);
assert.throws(()=>validatePilotPolicy({...cab,basis:'trip'}));
assert.throws(()=>validatePilotPolicy({...cab,vehicle:0}));
for(const [i,[lo,hi,base,extra]] of globalThis.MWTariffPreview.tiers.entries()){
  for(const fuelCents of [lo,hi]){
    const p=pilotPolicy(2,{fuelCents,version:'test'});
    validatePilotPolicy(p);
    assert.equal(priceFor(p,3000,1,10,15).tariff.tier,i+1);
    assert.equal(priceFor(p,4500,2,10,15).fare,(base+extra*1.5)*2/100);
  }
}
