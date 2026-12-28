import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const streets=readFileSync('web/streets.js','utf8'),pilot=readFileSync('web/pilot.js','utf8')
const helper=streets.slice(streets.indexOf('const mwNearbyVehicles='),streets.indexOf('function streets('))
const normalize=value=>JSON.parse(JSON.stringify(value))
function vehicles(clock){
 return runInNewContext(helper+'\nmwNearbyVehicles',{Date:clock?class extends Date{static now(){return clock.now}}:Date})
}
const now=1800000000000,point=[6.95,126.21]
const row=(ref,vehicle=0,changes={})=>({ref,vehicle,point:point.slice(),locationAt:now,availableUntil:now+3600000,stationary:false,own:false,status:'available',...changes})

test('nearby map accepts every vehicle type and removes expired or malformed positions',()=>{
 const ui=vehicles(),rows=ui.normalize([
  row('car',0),row('motorcycle',1),row('pedicab',2),row('busy',0,{status:'busy'}),
  row('expired',0,{availableUntil:now}),row('invalid',0,{point:[NaN,126.21]}),
  row('other',4),row('no-time',0,{locationAt:null}),row('duplicate',1),row('duplicate',2)
 ],now)
 assert.deepEqual(normalize(rows.map(item=>item.ref)),['busy','car','duplicate','motorcycle','pedicab'])
 assert.deepEqual(normalize([...new Set(rows.map(item=>item.vehicle))].sort()),[0,1,2])
 assert.equal(rows.find(item=>item.ref==='busy').status,'busy')
 assert.equal(ui.normalize([row('car')],now+3600000).length,0)
})

test('stale location labels preserve their real timestamp and fixed positions never claim live GPS',()=>{
 const ui=vehicles(),entry=ui.normalize([row('car',0,{locationAt:now-59*60000,own:true})],now)[0]
 assert.equal(entry.locationAt,now-59*60000)
 assert.equal(entry.stationary,true)
 assert.match(ui.label(entry,now),/^You · Car · Online · Last confirmed location, 59 min ago$/)
 assert.doesNotMatch(ui.label(entry,now),/live/i)
 assert.match(ui.label(ui.normalize([row('fixed',2,{stationary:true})],now)[0],now),/Pedicab.*Last confirmed location/)
 assert.match(ui.label(ui.normalize([row('busy',1,{status:'busy'})],now)[0],now),/Motorcycle · Busy/)
})

test('collocated vehicle badges stay distinct without moving the confirmed coordinates',()=>{
 const ui=vehicles(),rows=ui.normalize([row('b',1),row('a',0),row('c',2)],now)
 assert.equal(new Set(rows.map(item=>JSON.stringify(item.offset))).size,3)
 for(const item of rows)assert.deepEqual(normalize(item.point),point)
 assert.equal(new Set(rows.map(item=>ui.icon(item.vehicle))).size,3)
 const unsafe=ui.normalize([row('<img src=x onerror=alert(1)>',1)],now)[0]
 assert.doesNotMatch(ui.html(unsafe),/onerror|alert|img src/)
 assert.match(ui.html(unsafe),/mw-nearby-v1/)
})

test('one vehicle remains centered and shared points keep the owner centered with linked labels',()=>{
 const ui=vehicles()
 for(const own of [true,false]){
  const single=ui.normalize([row('only',0,{own})],now)[0]
  assert.deepEqual(normalize(single.offset),[0,0])
  assert.doesNotMatch(ui.html(single),/mw-nearby-link/)
 }
 for(const count of [2,3,5,10]){
  const rows=ui.normalize(Array.from({length:count},(_,i)=>row('driver-'+i,i%3,{own:i===count-1})),now)
  for(const [i,item] of rows.entries()){
   assert.deepEqual(normalize(item.point),point)
   if(item.own)assert.deepEqual(normalize(item.offset),[0,0])
   else {
    assert.match(ui.html(item),/mw-nearby-link/)
    assert.ok(item.offset[1]<=0)
    assert.ok(Math.abs(item.offset[0])>=31||Math.abs(item.offset[1]+34)>=31)
   }
   for(const other of rows.slice(i+1))
    assert.ok(item.offset.some((v,j)=>Math.abs(v-other.offset[j])>=30))
  }
 }
})

function controller(fetch){
 const clock={now},ui=vehicles(clock),requests=[],renders=[],timers=new Map(),events={}
 const status={textContent:''},legend={hidden:true,dataset:{},querySelector:()=>status},map={hidden:false,parentElement:{}}
 const elements={nearbyDrivers:legend,map,mapStage:map.parentElement,a:{value:'0'},zone:{value:'0'}}
 let serial=0
 const ctx={token:'passenger-token',t:{role:'passenger',approved:true},driver:false,draft:point.slice(),pickup:{mode:'manual'},stops:[point],
  document:{hidden:false,addEventListener:(event,callback)=>events[event]=callback},
  window:{addEventListener:(event,callback)=>events[event]=callback},navigator:{onLine:true},
  $:id=>elements[id],view:{nearby:rows=>renders.push(normalize(rows))},mwNearbyVehicles:ui,
  mwNavigation:{distance:(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])*111000},inside:p=>Array.isArray(p)&&p.every(Number.isFinite),
  forApp:body=>({...body,role:ctx.t.role}),AbortController,
  Date:class extends Date{static now(){return clock.now}},
  setTimeout:(callback,delay)=>{const id=++serial;timers.set(id,{callback,delay});return id},clearTimeout:id=>timers.delete(id),
  fetch:async(url,options)=>{requests.push({url,...options,body:JSON.parse(options.body)});return fetch(requests.at(-1))}}
 runInNewContext(pilot.slice(pilot.indexOf('let nearbyRequest='),pilot.indexOf('function pickupActive()')),ctx)
 return {ctx,clock,ui,requests,renders,timers,events,status,legend}
}
const response=drivers=>({ok:true,json:async()=>({drivers,radiusKm:5,updatedAt:now})})
const flush=()=>new Promise(resolve=>setImmediate(resolve))

test('both portals browse all vehicles independently of booking filters',async()=>{
 const h=controller(async()=>response([row('a',0),row('b',1),row('c',2)]))
 await h.ctx.syncNearbyDrivers()
 assert.equal(h.requests.length,1)
 assert.deepEqual(normalize(h.requests[0].body),{op:'nearby',point,role:'passenger'})
 assert.equal(h.requests[0].cache,'no-store')
 assert.equal(h.renders.at(-1).length,3)
 h.ctx.v=2;h.ctx.carSeats=6
 await h.ctx.syncNearbyDrivers()
 assert.equal(h.requests.length,1)
 assert.equal(h.renders.at(-1).length,3)
 h.ctx.driver=true;h.ctx.t={role:'driver',approved:true,online:true,matchingPoint:point}
 await h.ctx.syncNearbyDrivers(true)
 assert.equal(h.requests[1].body.role,'driver')
 assert.equal(h.renders.at(-1).length,3)
 assert.match(h.status.textContent,/3 nearby drivers · All vehicles/)
})

test('local expiry keeps running while an earlier refresh is still in flight',async()=>{
 let resolveRefresh,count=0
 const h=controller(()=>++count===1?response([row('a',0,{availableUntil:now+20000})]):new Promise(resolve=>{resolveRefresh=resolve}))
 await h.ctx.syncNearbyDrivers()
 const refresh=[...h.timers.values()].find(timer=>timer.delay===15000)
 assert.ok(refresh)
 h.clock.now=now+15000;refresh.callback()
 assert.equal(count,2)
 assert.equal(h.renders.at(-1).length,1)
 const expiry=[...h.timers.values()].find(timer=>timer.delay===5000)
 assert.ok(expiry,'a separate expiry timer survives the in-flight refresh')
 h.clock.now=now+20000;expiry.callback()
 assert.equal(h.renders.at(-1).length,0)
 resolveRefresh(response([]));await flush()
 assert.equal(h.renders.at(-1).length,0)
})

test('account changes, hidden pages, and offline viewers discard outstanding nearby responses',async()=>{
 for(const event of ['visibilitychange','offline','pagehide']){
  let resolve
  const h=controller(()=>new Promise(done=>{resolve=done}))
  const pending=h.ctx.syncNearbyDrivers()
  if(event==='visibilitychange')h.ctx.document.hidden=true
  if(event==='offline')h.ctx.navigator.onLine=false
  h.events[event]()
  assert.equal(h.requests[0].signal.aborted,true)
  resolve(response([row('late')]))
  await pending
  assert.equal(h.renders.at(-1).length,0)
  assert.equal(h.legend.hidden,true)
  assert.equal(h.timers.size,0)
 }
 const h=controller(async()=>response([row('a')]))
 await h.ctx.syncNearbyDrivers()
 h.ctx.token='';h.ctx.t=null
 await h.ctx.syncNearbyDrivers()
 assert.equal(h.renders.at(-1).length,0)
})

test('a newer map center wins when older network responses arrive late',async()=>{
 const pending=[]
 const h=controller(()=>new Promise(resolve=>pending.push(resolve)))
 const first=h.ctx.syncNearbyDrivers()
 h.ctx.draft=[6.955,126.212]
 const second=h.ctx.syncNearbyDrivers()
 assert.equal(h.requests[0].signal.aborted,true)
 pending[1](response([row('new',1,{point:h.ctx.draft})]));await second
 pending[0](response([row('old')]));await first
 assert.deepEqual(h.renders.at(-1).map(item=>item.ref),['new'])
})

test('a fixed waiting point requires explicit reconfirmation when GPS cannot verify acceptance',async()=>{
 const start=pilot.indexOf(" if(driver&&op==='accept'&&t?.trip?.confirmLocation){")
 const end=pilot.indexOf(" if(driver&&!document.hidden",start)
 assert.ok(start>0&&end>start)
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
 const accept=new AsyncFunction('context',`let {driver,op,extra,busy,callInFlight,document,token,t,navigator,matchingSampleFrom,inside,readablePinAddress,confirm,$}=context;${pilot.slice(start,end)};return extra`)
 const alert={textContent:''},context={driver:true,op:'accept',extra:{id:'ride',s:1},busy:false,callInFlight:null,document:{hidden:false},token:'session',
  t:{matchingSource:'manual',matchingPoint:point,trip:{id:'ride',s:1,confirmLocation:true}},navigator:{},
  matchingSampleFrom:value=>value,inside:value=>Array.isArray(value),readablePinAddress:()=>'',confirm:()=>true,$:()=>alert}
 const confirmed=await accept(context)
 assert.deepEqual(confirmed,{id:'ride',s:1,confirmWaitingPoint:point})
 assert.equal(confirmed.matchingFix,undefined)
 assert.equal(await accept({...context,confirm:()=>false}),undefined)
 assert.match(alert.textContent,/decline/)
 assert.equal(await accept({...context,t:{...context.t,matchingSource:'gps'}}),undefined)
 assert.match(alert.textContent,/precise location/)
 const fix={pos:point,accuracy:8,time:now}
 const fresh=await accept({...context,navigator:{geolocation:{getCurrentPosition:success=>success(fix)}},confirm:()=>{throw Error('No manual confirmation for fresh GPS')}})
 assert.deepEqual(fresh,{id:'ride',s:1,matchingFix:fix})
})

test('compact legend keeps the count on refresh and dismisses outside or on Escape',async()=>{
 for(const role of ['passenger','driver']){
  const {ctx}=controller(async()=>response([row('a'),row('b',1,{own:role==='driver'})]))
  ctx.driver=role==='driver'
  ctx.t={role,approved:true,online:true,matchingPoint:point}
  const status={},short={},doc=new EventTarget(),lookup=ctx.$
  let legend,focused=false
  ctx.$=id=>id==='nearbyDrivers'?legend:lookup(id)
  lookup('mapStage').append=node=>{legend=node}
  ctx.document=doc
  doc.createElement=tag=>{
   assert.equal(tag,'details')
   return Object.assign(new EventTarget(),{dataset:{},setAttribute(){},open:false,contains:node=>node===legend,
    querySelector:q=>q==='summary'?{focus:()=>{focused=true}}:q==='[data-nearby-short]'?short:status})
  }
  await ctx.syncNearbyDrivers()
  assert.equal(legend.open,false)
  assert.equal(short.textContent,ctx.driver?'1 driver':'2 drivers')
  assert.match(status.textContent,/All vehicles · 5 km/)
  const expand=()=>{legend.open=true;legend.dispatchEvent(new Event('toggle'))}
  expand()
  ctx.renderNearbyDrivers()
  assert.equal(legend.open,true)
  doc.dispatchEvent(new Event('pointerdown'))
  assert.equal(legend.open,false)
  expand()
  doc.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}))
  assert.ok(focused&&!legend.open)
  expand()
  ctx.clearNearbyDrivers()
  assert.ok(legend.hidden&&!legend.open)
 }
})

test('a fresher online driver point is shown between polls without moving other drivers',async()=>{
 const h=controller(async()=>response([row('self',0,{own:true}),row('other')]))
 h.ctx.driver=true
 h.ctx.t={role:'driver',approved:true,online:true,matchingPoint:point,matchingSource:'gps',matchingAt:now}
 await h.ctx.syncNearbyDrivers()
 const next=[point[0]+.0001,point[1]]
 h.ctx.t.matchingPoint=next
 h.ctx.t.matchingAt=++h.clock.now
 await h.ctx.syncNearbyDrivers()
 assert.equal(h.requests.length,1)
 assert.deepEqual(h.renders.at(-1).find(r=>r.own).point,next)
 assert.deepEqual(h.renders.at(-1).find(r=>!r.own).point,point)
})
