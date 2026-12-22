import test from 'node:test';
import assert from 'node:assert/strict';
import {arm,endParking,needsFix,updateMotion,checkedProfile,HOUR} from '../cloud/availability.js';
import {points,matchingReady,matchDrivers} from '../cloud/ride-rules.js';
const now=Date.now(),point=points[0],expiry=now+HOUR*2,device={proof:'bound',until_ms:expiry};
function driver(){
 return {online:true,matchingSource:'gps',pin:point,matchingAt:now,matchingAccuracy:8,seen:now,
   balance:1000,ref:'driver',vehicle:0,zone:0,check:{state:'approved',expires:expiry,vehicle:{seats:4}}};
}
test('one-hour stationary availability with live approval and verified device',()=>{
 const d=driver();
 assert.equal(arm(d,null,expiry,point,now),false);
 assert.equal(matchingReady(d,now+60000),false);
 assert.ok(arm(d,device,expiry,point,now));
 for(const minutes of [1,15,30,59])assert.ok(matchingReady(d,now+minutes*60000));
 assert.equal(matchingReady(d,now+HOUR),false);
 assert.equal(needsFix(d,now+59000),true);
 for(const change of [{online:false},{disabled:true},{parkProof:null},{shiftUntil:now+100}]){
  assert.equal(matchingReady({...d,...change},now+120000),false);
 }
});
test('movement suspends parking and a stale location never renews it',()=>{
 const d=driver();
 arm(d,device,expiry,point,now);
 updateMotion(d,{},0.16,now);
 assert.equal(arm(d,device,expiry,point,now),false);
 assert.equal(arm(d,device,expiry,point,now+50000),false);
 d.matchingAt=now+51000;
 assert.ok(arm(d,device,expiry,point,d.matchingAt));
 assert.equal(d.availableUntil,now+51000+HOUR);
 updateMotion(d,{moving:true},0,now+52000);
 assert.equal(d.availableUntil,undefined);
});
test('normal and favorite searches both require a live notification binding after GPS ages',()=>{
 const d=driver();
 d.matchingAt=d.seen=now-120000;
 arm(d,device,expiry,point,d.seen);
 for(const favorite of [true,false]){
  const select=bound=>matchDrivers([checkedProfile({profile:JSON.stringify(d),bound,preferred:1,link:'a'})],
    {a:0,b:1,v:0,n:1,target:d.ref,favorite},0,{} );
  assert.equal(select(1)[0].card.stationary,true);
  assert.equal(select(0).length,0);
 }
});
test('session and device expiry cap the window and offline clears it',()=>{
 const d=driver();
 arm(d,device,now+200000,point,now);
 assert.equal(d.availableUntil,now+200000);
 arm(d,{...device,until_ms:now+100000},expiry,point,now);
 assert.equal(d.availableUntil,now+100000);
 endParking(d);
 assert.equal(d.parkProof,undefined);
 assert.equal(d.availableUntil,undefined);
});

test('six-seat fixed driver reappears on check-in or a verified background channel',()=>{
 const d=driver()
 d.check.vehicle.seats=6
 Object.assign(d,{matchingSource:'manual',seen:now-206000,shiftUntil:now+3394000,locationCount:points.length})
 const select=(bound=0,carSeats=6)=>matchDrivers([checkedProfile({profile:JSON.stringify(d),bound})],
   {a:0,b:1,v:0,n:1,carSeats},0,{tariffPending:true})
 assert.equal(select().length,0)
 d.seen=now
 assert.equal(select()[0].card.seats,6)
 assert.equal(select(0,4).length,0)
 d.seen=now-206000
 assert.ok(arm(d,device,d.shiftUntil,point,now))
 assert.equal(select(1).length,1)
 assert.equal(select(0).length,0)
 d.online=false
 assert.equal(select(1).length,0)
})
