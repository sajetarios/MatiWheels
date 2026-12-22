import test from 'node:test';
import assert from 'node:assert/strict';
import {matchDrivers,validateParty,closedRide} from '../cloud/ride-rules.js';
import {carClassPolicy,pilotPolicy,priceFor,makeFareOffer,verifyFareOffer} from '../cloud/tariff.js';

const driver=(vehicle,seats)=>({id:String(seats),profile:JSON.stringify({
  vehicle,zone:0,ref:String(seats),online:true,seen:Date.now(),balance:50000,
  check:{state:'approved',expires:Date.now()+60000,vehicle:{seats}}
})});
const rows=[driver(0,4),driver(0,6),driver(2,2),driver(2,5)];
function matches(q){
  validateParty(q);
  return matchDrivers(rows,{...q,a:0,b:1},0,{}).map(c=>c.card.seats);
}
test('Only a six-seater can take five or six car passengers at one road fare',()=>{
  for(const n of [5,6])assert.deepEqual(matches({v:0,n}),[6]);
  for(const carSeats of [4,6])assert.deepEqual(matches({v:0,n:3,carSeats}),[carSeats]);
  const fare=(n,carSeats)=>priceFor(carClassPolicy(pilotPolicy(0),{n,carSeats}),5000,n,10,10);
  assert.equal(fare(4,4).fare,160);
  assert.deepEqual(fare(1,4),fare(4,4));
  assert.equal(fare(6).fare,192);
  assert.equal(fare(6).tariff.sizeCents,3200);
  assert.equal(fare(6).feeCents,1920);
  assert.deepEqual(fare(4,6),fare(6,6));
  assert.deepEqual(fare(5),fare(6));
  const standard=pilotPolicy(0);
  assert.equal(carClassPolicy(standard,{n:4,carSeats:4}),standard);
  const approved={...standard,version:'approved-1'};
  assert.equal(carClassPolicy(approved,{n:6}).premiumPercent,20);
  for(const [v,n,carSeats] of [[0,7],[0,5,4],[0,2,5],[1,2],[2,6],[2,0],[2,2.5]])
    assert.throws(()=>validateParty({v,n,...(carSeats?{carSeats}:{})}));
});
test('Pedicab collection mode preserves total and actual approved seat limits',()=>{
  const q={v:2,n:5,op:'request',method:'Cash'};
  for(const payMode of ['group','each'])assert.deepEqual(matches({...q,payMode}),[5]);
  assert.throws(()=>validateParty({...q,payMode:'each',method:'Maya'}));
  validateParty({...q,payMode:'group',method:'Maya'});
  assert.throws(()=>validateParty({...q,payMode:'invalid'}));
  const price=priceFor(pilotPolicy(2),3505,5,10,8);
  assert.equal(price.tariff.fareCents,2152*5);
  assert.equal(price.feeCents,1076);
});
test('Changing seat class or payment arrangement requires a fresh quote',async()=>{
  if(!crypto.subtle.timingSafeEqual)Object.defineProperty(crypto.subtle,'timingSafeEqual',{value:(a,b)=>Buffer.from(a).equals(Buffer.from(b))});
  for(const [choice,change] of [[{v:0,carSeats:4},{carSeats:6}],[{v:2,payMode:'each'},{payMode:'group'}]]){
    const q={a:0,b:1,n:3,...choice},policy=pilotPolicy(q.v);
    q.priceQuote=await makeFareOffer('test','p',q,policy,1,3000,8);
    await verifyFareOffer('test','p',q,policy,1,10);
    await assert.rejects(()=>verifyFareOffer('test','p',{...q,...change},policy,1,10));
  }
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const client=readFileSync(new URL('../web/pilot.js',import.meta.url),'utf8');
test('Driver applications allow four or six car seats and up to five pedicab seats',()=>{
  const validator=client.slice(client.indexOf('function appSpec('),client.indexOf('function startEnrollment('));
  const {demoApplication,checkApplication}=runInNewContext(validator+';({demoApplication,checkApplication})');
  for(const [type,seats,valid] of [['Car',4,true],['Car',6,true],['Car',5,false],['Pedicab',5,true],['Pedicab',6,false],['Motorcycle',2,false]]){
    const result=checkApplication({...demoApplication(type),seats:String(seats)},Date.now());
    assert.equal(!result.error,valid);
  }
});
test('Changing from motorcycle to six riders selects a car and preserves the party',()=>{
  const controls={a:{value:0},b:{value:1},n:{value:1,options:[],add(o){this.options.push(o)},setAttribute(){}}};
  const context={$:id=>controls[id],Option:class{},v:1,paint(){},money:value=>'₱'+value};
  const source=client.slice(client.indexOf('const seatLimit='),client.indexOf("\nsyncOfflineLocations()",client.indexOf('const seatLimit=')));
  runInNewContext(source,context);
  assert.equal(controls.n.options.length,24);
  controls.n.value='4';
  controls.n.onchange();
  assert.equal(context.selection().carSeats,4);
  assert.match(context.partySummary({...context.selection(),fare:160}),/4-seater.*₱40 each/);
  controls.n.value='6';
  controls.n.onchange();
  assert.equal(context.selection().carSeats,6);
  assert.equal(context.selection().v,0);
  assert.equal(context.selection().n,6);
  assert.match(context.partySummary({...context.selection(),fare:192}),/6-seater.*₱32 each/);
  assert.match(context.partySummary({v:2,n:3,payMode:'each',fare:100}),/1 × ₱33.34 \+ 2 × ₱33.33/);
  assert.match(context.partySummary({v:2,n:3,payMode:'group',fare:100}),/One payment of ₱100/);
});
test('Completed trips preserve exclusive car and pedicab payment details',()=>{
  const d={name:'Test',check:{vehicle:{seats:6}}};
  const car=closedRide({v:0,n:6,exclusive:true,carSeats:6},d,true,'Pat');
  assert.equal(car.exclusive,true);
  assert.equal(car.carSeats,6);
  assert.equal(closedRide({v:2,n:5,payMode:'each'},d,true,'Pat').payMode,'each');
});
test('Size premium is locked once from road quote to checkout',async()=>{
  const q={a:0,b:1,v:0,n:6,carSeats:6};
  const policy=carClassPolicy(pilotPolicy(0),q);
  q.priceQuote=await makeFareOffer('test','p',q,policy,1,5000,10);
  const confirmed=await verifyFareOffer('test','p',q,policy,1,10);
  assert.equal(confirmed.fare,192);
  await assert.rejects(()=>verifyFareOffer('test','p',q,pilotPolicy(0),1,10));
});
