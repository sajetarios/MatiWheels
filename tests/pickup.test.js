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
function setup(){
 const pending=[], timers=[]
 const Controller=runInNewContext(readFileSync('web/pickup.js','utf8')+'\nPassengerPickup',{
   setTimeout(fn,ms){timers.push({fn,ms});return timers.length},
   clearTimeout(i){if(i)timers[i-1].fn=()=>{}}
 })
 const pickup=new Controller()
 const start=()=>pickup.start({getCurrentPosition(ok,fail,opts){pending.push({ok,fail,opts})}},()=>true,()=>{})
 start()
 return {pickup,timers,pending,start,Controller}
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
 for(const p of [null,{},sample(0),sample(101),sample(1,now-31000),sample(10,now+4000),
  sample(1,now,91),sample(5,now,0,0),sample(3,now,NaN),sample(4,now,1,181)])
   assert.equal(Controller.reading(p,now),null)
})
test('timeout and temporary failure back off, weak signal needs manual confirmation',()=>{
 const {pickup,timers,pending}=setup()
 pending[0].fail({code:3})
 assert.equal(timers[0].ms,1500)
 timers[0].fn()
 pending[1].fail({code:2})
 assert.equal(timers[1].ms,4500)
 timers[1].fn()
 pending[2].ok(sample(60))
 assert.equal(pickup.mode,'weak')
 assert.equal(timers.length,2)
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
 assert.equal(Controller.reading(sample(15,(now-31000)*1000),now),null)
})
test('denial does not repeatedly prompt, retry can obtain a fresh reading',()=>{
 const {pickup,pending,start,timers}=setup()
 pending[0].fail({code:1})
 assert.equal(timers.length,0)
 assert.match(pickup.message,/settings/)
 start()
 pending[1].ok(sample())
 assert.equal(pickup.mode,'gps')
})
test('manual selection and consecutive bookings isolate late callbacks and retries',()=>{
 const {pickup,pending,start,timers}=setup()
 pickup.manual()
 pending[0].ok(sample())
 assert.equal(pickup.mode,'manual')
 pickup.reset();start()
 pending[1].fail({code:2})
 pickup.manual();timers[0].fn()
 assert.equal(pending.length,2)
 pickup.reset();start()
 pending[2].ok(sample(7,Date.now(),7.07,125.61))
 assert.equal(matiArea.contains(pickup.position.pos),false)
})
test('signed road price uses provider distance and duration and binds both exact endpoints',async()=>{
 const policy=pilotPolicy(0),secret='synthetic',session='test'
 const route={a:0,b:1,v:0,n:1,pin:[6.9512637,126.2110057],destPin:[6.9568,126.20755]}
 const priceQuote=await makeFareOffer(secret,session,route,policy,1,3712,12)
 const verify=change=>verifyFareOffer(secret,session,{...route,priceQuote,...change},policy,1,10)
 assert.deepEqual(await verify({}),priceFor(policy,3712,1,10,12))
 for(const key of ['pin','destPin','pickupPos','destPos'])await assert.rejects(verify({[key]:[6.95,126.21]}))
})
