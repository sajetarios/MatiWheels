import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const streets=readFileSync('web/streets.js','utf8')
const rides=readFileSync('web/rides.js','utf8')
test('booking uses provider turns, clears bad data and never joins pins directly',()=>{
 const lines=[]
 const ctx={passenger:true,edit:true,tripInfo:null,m:{},link:null,fitTrip(){},
  L:{polyline:(path,opts)=>lines.push({path,opts}),layerGroup:()=>({addTo(){return this},remove(){lines.length=0}})}}
 vm.runInNewContext(streets.slice(streets.indexOf(' let bookingPath='),streets.indexOf(' function show(a,b,pin'))+
  "bookingStops='[[6.95,126.2],[6.96,126.21]]'",ctx)
 assert.equal(ctx.bookingRoad([[126.2,6.95],[126.2,6.96],[126.21,6.96]]),true)
 assert.equal(JSON.stringify(lines[1].path),'[[6.95,126.2],[6.96,126.2],[6.96,126.21]]')
 assert.equal(lines[1].opts.smoothFactor,0)
 assert.equal(ctx.bookingRoad([[126,6],[null,7]]),false)
 assert.equal(lines.length,0)
 assert.doesNotMatch(streets,/link=L\.polyline\(\[start,end\]/)
})
function autoPreview(){
 const button={style:{},setAttribute(){}},requests=[],drawn=[]
 let next=null
 const ctx={button:()=>button,$:id=>({append(){},value:id==='a'?0:1}),app:{hidden:false},v:0,
  setTimeout:fn=>{next=fn},clearTimeout:()=>{next=null},
  t:{approved:true,tariffVehicles:[0,2]},pickupProblem:()=>false,token:'test',draft:null,destDraft:null,stop:1,
  selection:()=>({a:0,b:ctx.stop,v:ctx.v,n:1,pedicab:ctx.v===2?'shared':undefined,pickupNote:'private'}),
  view:{bookingRoad(path){if(path)drawn.push(path);return !!path}},
  fleetAPI:(op,input)=>new Promise((resolve,reject)=>requests.push({op,input,resolve,reject}))}
 vm.runInNewContext(rides.slice(rides.indexOf('let bookingPreview='),rides.indexOf('let previewSeq=0'))+
  rides.slice(rides.indexOf(' let step=0,roadKey'),rides.indexOf(' function setStep(i)')),ctx)
 return {ctx,button,requests,drawn,run:()=>{const f=next;next=null;return f?.()},
  select:()=>vm.runInNewContext('step=1;syncRoad()',ctx)}
}
test('destination selection schedules one preview without tapping, stale results cannot replace the new route',async()=>{
 const {ctx,button,requests,drawn,run,select}=autoPreview()
 ctx.syncRoad()
 assert.equal(run(),undefined)
 select();ctx.syncRoad()
 const old=run()
 assert.equal(requests.length,1)
 assert.equal(requests[0].input.includePath,true)
 assert.equal('pickupNote' in requests[0].input,false)
 ctx.stop++;select();ctx.stop++;select()
 const current=run()
 assert.equal(requests.length,2)
 assert.equal(requests[1].input.b,3)
 requests[0].resolve({roadPath:[1],tariff:{meters:400},minutes:2})
 await old
 assert.equal(drawn.length,0)
 requests[1].resolve({roadPath:[2],tariff:{meters:1000},minutes:5})
 await current
 assert.deepEqual(drawn,[[2]])
 assert.equal(button.textContent,'1.00 km · 5 min')
 ctx.syncRoad()
 assert.equal(run(),undefined)
})
test('GPS shared ride pin shows a preview without creating a fare and only retries on demand',async()=>{
 const {ctx,button,requests,run,drawn}=autoPreview()
 ctx.draft=[6.95,126.2];ctx.destDraft=[6.96,126.21];ctx.v=2;ctx.syncRoad()
 const pending=run()
 assert.equal(requests[0].input.previewOnly,true)
 requests[0].reject(Error('network'))
 await pending
 assert.equal(button.disabled,false)
 assert.match(button.textContent,/Retry/)
 const retry=button.onclick()
 requests[1].resolve({roadPath:[2],meters:1500,minutes:7})
 await retry
 assert.deepEqual(drawn,[[2]])
 assert.equal(button.textContent,'1.50 km · 7 min')
})

test('a passenger fare preview requests and draws the selected TomTom road, while normal quotes stay compact',async()=>{
 const source=readFileSync('cloud/routing.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'')
 const ctx={URL,URLSearchParams,AbortSignal,TextDecoder,stops:[],within:()=>true,sign:async()=>'',loadNavConfig:async()=>null,
  check:(ok,message)=>assert.ok(ok,message),recordNavTelemetry:async()=>{}}
 vm.runInNewContext(source+`
 routingConfig=()=>({enabled:true})
 providerOrder=()=>['tomtom']
 reserveProvider=async()=>null
 outcome=async()=>{}
 `,ctx)
 const from=[6.95,126.2],to=[6.96,126.21]
 const road=[[126.2,6.95],[126.2,6.96],[126.21,6.96]]
 const env={TOMTOM_API_KEY:'fixture'}
 const ask=(includePath,fetcher)=>ctx.requestFareDistance({},env,{from,to,vehicle:0,includePath},10000,fetcher)
 const row=(lengthInMeters,points)=>({summary:{lengthInMeters,travelTimeInSeconds:180},
  legs:[{points:points.map(([longitude,latitude])=>({longitude,latitude}))}]})
 let mode
 const result=await ask(true,async url=>{
  mode=new URL(url).searchParams.get('routeRepresentation')
  return Response.json({routes:[row(500,[[0,0],[1,1]]),row(3300,[road[0],road[2]]),row(2200,road)]})
 })
 assert.equal(mode,'polyline')
 assert.equal(result.meters,2200)
 assert.deepEqual(JSON.parse(JSON.stringify(result.roadPath)),road)
 const lines=[]
 const map={passenger:true,edit:true,tripInfo:null,m:{},link:null,fitTrip(){},
  L:{polyline:path=>lines.push(path),layerGroup:()=>({addTo(){return this}})}}
 vm.runInNewContext(streets.slice(streets.indexOf(' let bookingPath='),streets.indexOf(' function show(a,b,pin'))+
  "bookingStops='[[6.95,126.2],[6.96,126.21]]'",map)
 assert.equal(map.bookingRoad(result.roadPath),true)
 assert.equal(JSON.stringify(lines[1]),JSON.stringify([from,[6.96,126.2],to]))
 const compact=await ask(false,async url=>{
  mode=new URL(url).searchParams.get('routeRepresentation')
  return Response.json({routes:[{summary:row(2200,road).summary}]})
 })
 assert.equal(mode,'summaryOnly')
 assert.equal(compact.roadPath,undefined)
})
