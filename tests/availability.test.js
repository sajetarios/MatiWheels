import test from 'node:test';
import assert from 'node:assert/strict';
import {arm,endParking,needsFix,updateMotion,checkedProfile,HOUR} from '../cloud/availability.js';
import {points,matchingReady,matchDrivers} from '../cloud/ride-rules.js';
const now=Date.now(),point=points[0],expiry=now+HOUR*2;
function driver(){
 return {online:true,matchingSource:'gps',pin:point,matchingAt:now,matchingAccuracy:8,seen:now,
   shiftSession:'online-session',shiftUntil:now+HOUR,
   balance:1000,ref:'driver',vehicle:0,zone:0,check:{state:'approved',expires:expiry,vehicle:{seats:4}}};
}
test('online driver remains discoverable for exactly one hour without push or heartbeats',()=>{
 const d=driver();
 assert.equal(matchingReady(d,now+60000),false);
 assert.ok(arm(d,null,expiry,point,now));
 assert.equal(d.parkProof,undefined);
 for(const minutes of [1,15,30,59])assert.ok(matchingReady(d,now+minutes*60000));
 assert.equal(matchingReady(d,now+HOUR),false);
 assert.equal(needsFix(d,now+59000),true);
 for(const change of [{online:false},{disabled:true},{shiftSession:null},{shiftUntil:now+100},
  {check:{...d.check,state:'suspended'}}]){
  assert.equal(matchingReady({...d,...change},now+120000),false);
 }
});
test('real movement updates location without cancelling the hour; stale GPS never renews it',()=>{
 const d=driver();
 arm(d,null,expiry,point,now);
 updateMotion(d,{moving:true},0.16,now+10000);
 assert.equal(d.availableUntil,now+HOUR);
 assert.equal(arm(d,null,expiry,point,now+50000),false);
 d.matchingAt=now+51000;
 assert.ok(arm(d,null,expiry,point,d.matchingAt));
 assert.equal(d.availableUntil,now+51000+HOUR);
});
test('normal and favorite searches require the live issuing session, not notification permission',()=>{
 const d=driver();
 d.matchingAt=d.seen=now-120000;
 arm(d,null,expiry,point,d.seen);
 for(const favorite of [true,false]){
  const select=bound=>matchDrivers([checkedProfile({profile:JSON.stringify(d),bound,preferred:1,link:'a'})],
    {a:0,b:1,v:0,n:1,target:d.ref,favorite},0,{} );
  assert.equal(select(1)[0].card.stationary,true);
  assert.equal(select(0).length,0);
 }
 // Revocation takes effect even when a heartbeat has only just arrived.
 const revoked=JSON.parse(checkedProfile({profile:JSON.stringify({...d,seen:now}),bound:0}).profile);
 assert.equal(matchingReady(revoked),false);
});
test('session caps the window even when legacy approval and push dates are ignored',()=>{
 const d=driver();
 arm(d,null,now+200000,point,now);
 assert.equal(d.availableUntil,now+200000);
 d.check.expires=now-1;
 arm(d,{proof:'optional',until_ms:now+5000},expiry,point,now);
 assert.equal(d.availableUntil,now+HOUR);
 assert.ok(matchingReady(d,now+120000));
 endParking(d);
 assert.equal(d.parkProof,undefined);
 assert.equal(d.availableUntil,undefined);
 const ended=JSON.parse(checkedProfile({profile:JSON.stringify({...d,seen:now-120000}),bound:1}).profile);
 assert.equal(ended.availableUntil,undefined);
 assert.equal(matchingReady(ended),false);
});
test('already-online six-seat fixed driver keeps the remaining original hour immediately after upgrade',()=>{
 const d=driver();
 d.check.vehicle.seats=6;
 Object.assign(d,{matchingSource:'manual',seen:now-206000,shiftUntil:now+3394000,locationCount:points.length});
 const select=(bound=1,carSeats=6)=>matchDrivers([checkedProfile({profile:JSON.stringify(d),bound},now)],
   {a:0,b:1,v:0,n:1,carSeats},0,{tariffPending:true});
 assert.equal(select().length,1);
 assert.equal(select(1,4).length,0);
 assert.equal(select(0).length,0);
 const retained=JSON.parse(checkedProfile({profile:JSON.stringify(d),bound:1},now).profile);
 assert.equal(retained.availableUntil,now+3394000);
 const again=JSON.parse(checkedProfile({profile:JSON.stringify(d),bound:1},now+1000000).profile);
 assert.equal(again.availableUntil,retained.availableUntil);
 assert.equal(matchingReady(retained,retained.availableUntil),false);
 d.online=false;
 assert.equal(select().length,0);
});
test('legacy GPS lease is capped by its real location timestamp and never fabricates freshness',()=>{
 const d=driver();
 d.matchingAt=now-900000;d.seen=now-120000;
 const restored=JSON.parse(checkedProfile({profile:JSON.stringify(d),bound:1},now).profile);
 assert.equal(restored.availableUntil,d.matchingAt+HOUR);
 assert.equal(restored.matchingAt,d.matchingAt);
 assert.equal(needsFix(restored),true);
 d.matchingAt=now-HOUR;
 assert.equal(matchingReady(JSON.parse(checkedProfile({profile:JSON.stringify(d),bound:1},now).profile),now),false);
});
