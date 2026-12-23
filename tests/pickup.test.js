import {timingSafeEqual} from 'node:crypto'
crypto.subtle.timingSafeEqual ??= timingSafeEqual
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {pilotPolicy, makeFareOffer, verifyFareOffer, priceFor} from '../cloud/tariff.js'
import '../web/coverage.js'

const now=Date.now()
const sample=(accuracy=12,timestamp=Date.now(),latitude=6.9512637,longitude=126.2110057)=>
 ({timestamp,coords:{accuracy,latitude,longitude}})
function setup({watch=false}={}){
 const pending=[], timers=[]
 let clock=Date.now(), watching=null, cleared=0, active=true
 const Controller=runInNewContext(readFileSync('web/pickup.js','utf8')+'\nPassengerPickup',{
   Date:{now:()=>clock},
   setTimeout(fn,ms){timers.push({fn,ms,active:true});return timers.length},
   clearTimeout(i){if(i)timers[i-1].active=false}
 })
 const pickup=new Controller()
 const geo={
   getCurrentPosition(ok,fail,opts){pending.push({ok,fail,opts})},
   ...(watch?{
     watchPosition(ok,fail){watching={ok,fail};return 1},
     clearWatch(){cleared++}
   }:{})
 }
 const start=()=>pickup.start(geo,()=>active,()=>{})
 const timer=ms=>{
   const entry=timers.find(t=>t.active&&t.ms===ms)
   assert.ok(entry,'Expected active '+ms+' ms timer')
   entry.active=false;clock+=ms;entry.fn()
 }
 start()
 return {pickup,timers,pending,start,Controller,timer,
   activeTimers:()=>timers.filter(t=>t.active),
   advance:ms=>{clock+=ms},now:()=>clock,
   watch:()=>watching,cleared:()=>cleared,setActive:v=>{active=v}}
}
test('fresh foreground GPS defaults to exact coordinates with a single high accuracy request',()=>{
 const {pickup,pending,start}=setup()
 start()
 assert.equal(pending.length,1)
 assert.equal(pending[0].opts.maximumAge,0)
 assert.equal(pending[0].opts.enableHighAccuracy,true)
 pending[0].ok(sample())
 assert.equal(pickup.mode,'gps')
 assert.deepEqual([...pickup.position.pos],[6.9512637,126.2110057])
 assert.equal(pickup.running,false)
})
test('stale, malformed, future and very coarse readings cannot become pickups',()=>{
 const {Controller}=setup()
 for(const p of [null,{},sample(0),sample(1001),sample(1,now-121000),sample(10,now+4000),
  sample(1,now,91),sample(5,now,0,0),sample(3,now,NaN),sample(4,now,1,181)])
   assert.equal(Controller.reading(p,now),null)
})
test('timeout and temporary failure back off, weak signal needs manual confirmation',()=>{
 const {pickup,timer,pending,activeTimers,now}=setup()
 pending[0].fail({code:3})
 timer(1500)
 pending[1].fail({code:2})
 timer(4500)
 pending[2].ok(sample(60,now()))
 assert.equal(pickup.mode,'weak')
 assert.equal(activeTimers().length,0)
})
test('a watch can supply a precise fix during retry and stops when the pickup is ready',()=>{
 const {Controller}=setup()
 const pickup=new Controller()
 let reading, oneShot, cleared=0
 pickup.start({
  watchPosition(ok){reading=ok;return 1},
  clearWatch(id){assert.equal(id,1);cleared++},
  getCurrentPosition(ok,fail){oneShot=ok;fail({code:3})}
 },()=>true,()=>{})
 reading(sample(60))
 assert.equal(pickup.mode,'finding')
 reading(sample(8))
 assert.equal(pickup.mode,'gps')
 assert.equal(cleared,1)
 oneShot(sample(16))
 assert.equal(pickup.position.accuracy,8)
})
test('WebKit microsecond timestamps use the same freshness window',()=>{
 const {Controller}=setup()
 assert.equal(Controller.reading(sample(15,now*1000),now).time,now)
 assert.equal(Controller.precise(Controller.reading(sample(15,(now-31000)*1000),now),now),false)
})
test('an older precise location can guide the map but cannot select a pickup',()=>{
 const {pickup,pending,timer,watch,now}=setup({watch:true})
 pending[0].ok(sample(12,now()-45000))
 assert.equal(pickup.mode,'finding')
 assert.match(pickup.message,/Last known location/)
 timer(18000)
 assert.equal(pickup.mode,'weak')
 assert.match(pickup.message,/exact pickup/)
 watch().ok(sample(12,now()))
 assert.equal(pickup.mode,'weak')
})
test('denial does not repeatedly prompt, retry can obtain a fresh reading',()=>{
 const {pickup,pending,start,activeTimers}=setup()
 pending[0].fail({code:1})
 assert.equal(activeTimers().length,0)
 assert.match(pickup.message,/settings/)
 start()
 pending[1].ok(sample())
 assert.equal(pickup.mode,'gps')
})
test('manual selection and consecutive bookings isolate late callbacks and retries',()=>{
 const {pickup,pending,start,activeTimers}=setup()
 pickup.manual()
 pending[0].ok(sample())
 assert.equal(pickup.mode,'manual')
 pickup.reset();start()
 pending[1].fail({code:2})
 const lateRetry=activeTimers().find(t=>t.ms===1500).fn
 pickup.manual();lateRetry()
 assert.equal(activeTimers().length,0)
 assert.equal(pending.length,2)
 pickup.reset();start()
 pending[2].ok(sample(7,Date.now(),7.07,125.61))
 assert.equal(matiArea.contains(pickup.position.pos),false)
})
test('an unresponsive browser reaches a usable fallback and stops its GPS watch',()=>{
 const {pickup,pending,timer,activeTimers,watch,cleared}=setup({watch:true})
 timer(18000)
 assert.equal(pickup.mode,'error')
 assert.equal(pickup.running,false)
 assert.match(pickup.message,/tap the map/)
 assert.match(pickup.message,/My location/)
 assert.equal(cleared(),1)
 assert.equal(activeTimers().length,0)
 pending[0].ok(sample())
 watch().ok(sample())
 assert.equal(pickup.mode,'error')
})
test('an earlier usable weak reading survives later failures and stays unconfirmed',()=>{
 const {pickup,pending,timer,watch,cleared,now}=setup({watch:true})
 watch().ok(sample(70,now()))
 assert.equal(pickup.mode,'finding')
 assert.equal(pickup.position.accuracy,70)
 assert.match(pickup.message,/Approximate location/)
 pending[0].ok(sample(90,now()))
 timer(1500)
 pending[1].ok(sample(55,now()))
 timer(4500)
 pending[2].fail({code:3})
 assert.equal(pickup.mode,'weak')
 assert.equal(pickup.position.accuracy,55)
 assert.match(pickup.message,/exact pickup/)
 assert.equal(pickup.running,false)
 assert.equal(cleared(),1)
})
test('weak preview remains usable at the hard deadline, but an expired reading is removed',()=>{
 const first=setup({watch:true})
 first.watch().ok(sample(70,first.now()))
 first.timer(18000)
 assert.equal(first.pickup.mode,'weak')
 assert.equal(first.pickup.position.accuracy,70)
 const second=setup({watch:true})
 second.watch().ok(sample(70,second.now()-110000))
 second.timer(18000)
 assert.equal(second.pickup.mode,'error')
 assert.equal(second.pickup.position,null)
})
test('permission denial from the watch stops all retries and drops the provisional location',()=>{
 const {pickup,pending,watch,activeTimers,cleared,now}=setup({watch:true})
 watch().ok(sample(75,now()))
 pending[0].fail({code:3})
 watch().fail({code:1})
 assert.equal(pickup.mode,'error')
 assert.match(pickup.message,/settings/)
 assert.equal(pickup.position,null)
 assert.equal(activeTimers().length,0)
 assert.equal(cleared(),1)
})
test('choosing a manual pin during weak GPS acquisition cancels the deadline and all callbacks',()=>{
 const {pickup,pending,watch,activeTimers,now,cleared}=setup({watch:true})
 pending[0].ok(sample(80,now()))
 const callbacks=activeTimers().map(t=>t.fn)
 pickup.manual()
 callbacks.forEach(fn=>fn())
 watch().ok(sample(8,now()))
 assert.equal(pickup.mode,'manual')
 assert.equal(activeTimers().length,0)
 assert.equal(cleared(),1)
})
test('a hidden or inactive draft releases the watch when the deadline fires',()=>{
 const {pickup,timer,cleared,setActive}=setup({watch:true})
 setActive(false)
 timer(18000)
 assert.equal(pickup.running,false)
 assert.equal(cleared(),1)
})
test('after the deadline My location can retry and only the new generation can select a pickup',()=>{
 const {pickup,pending,start,timer,now}=setup()
 timer(18000)
 start()
 assert.equal(pending.length,2)
 pending[0].ok(sample(5,now()))
 assert.equal(pickup.mode,'finding')
 pending[1].ok(sample(20,now()))
 assert.equal(pickup.mode,'gps')
})
test('passenger booking keeps the destination and never books an unconfirmed weak reading',()=>{
 const {pickup,now}=setup()
 pickup.reset()
 const requests=[], destination=[6.95,126.22], manualPin=[6.951,126.22]
 const ctx={
   pickup, pickupActive:()=>true, bookingPending:false,
   navigator:{geolocation:{getCurrentPosition(ok,fail){requests.push({ok,fail})}}},
   draft:null,gpsPin:null,gpsMeters:0,destDraft:destination,pickupNotice:'',
   gpsQualityLabel:()=>'',readablePinAddress:()=>'',paint(){},view:{focus(){}},
   stops:[[6.95,126.21],[6.95,126.22]],$:(id)=>({value:id==='a'?0:1}),
   globalThis:{matiArea:{locate:()=>0}},t:{pausedBarangays:[]}
 }
 const pilot=readFileSync('web/pilot.js','utf8')
 runInNewContext(pilot.slice(pilot.indexOf('function pickupProblem(){'),pilot.indexOf('if(pickup){',pilot.indexOf('function refreshPickup(){'))),ctx)
 ctx.refreshPickup()
 requests[0].ok(sample(650,now()))
 assert.equal(ctx.draft,null)
 assert.equal(ctx.gpsMeters,650)
 assert.equal(ctx.destDraft,destination)
 assert.match(ctx.pickupProblem(),/Approximate location/)
 ctx.manualPickup(manualPin)
 requests[0].ok(sample(8,now()))
 assert.equal(ctx.draft,manualPin)
 assert.equal(ctx.destDraft,destination)
 assert.equal(ctx.pickupProblem(),'')
})
test('signed road price uses provider distance and duration and binds both exact endpoints',async()=>{
 const policy=pilotPolicy(0),secret='synthetic',session='test'
 const route={a:0,b:1,v:0,n:1,pin:[6.9512637,126.2110057],destPin:[6.9568,126.20755]}
 const priceQuote=await makeFareOffer(secret,session,route,policy,1,3712,12)
 const verify=change=>verifyFareOffer(secret,session,{...route,priceQuote,...change},policy,1,10)
 assert.deepEqual(await verify({}),priceFor(policy,3712,1,10,12))
 for(const key of ['pin','destPin','pickupPos','destPos'])await assert.rejects(verify({[key]:[6.95,126.21]}))
})
