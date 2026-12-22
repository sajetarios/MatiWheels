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
test('changing stops during a route request discards the response',async()=>{
 let resolve,stop=1,drawn=false
 const button={style:{},setAttribute(){}}
 const ctx={button:()=>button,$:()=>({append(){},value:1}),app:{hidden:false},v:0,
  t:{approved:true,tariffVehicles:[0]},pickupProblem:()=>false,token:'test',selection:()=>({b:stop}),draft:null,
  view:{bookingRoad(path){if(path)drawn=true;return true}},fleetAPI:()=>new Promise(r=>resolve=r)}
 vm.runInNewContext(rides.slice(rides.indexOf('let bookingPreview='),rides.indexOf('let previewSeq=0'))+
  rides.slice(rides.indexOf(' let step=0,roadKey'),rides.indexOf(' function setStep(i)'))+'step=2;syncRoad()',ctx)
 const pending=button.onclick()
 stop++
 resolve({roadPath:[[126,6],[126,7]],tariff:{meters:1000},minutes:5})
 await pending
 assert.equal(drawn,false)
 assert.equal(button.disabled,false)
 assert.equal(button.textContent,'Show road route')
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
