import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const streets=readFileSync('web/streets.js','utf8')
const rides=readFileSync('web/rides.js','utf8')
test('booking uses provider turns, clears bad data and never joins pins directly',()=>{
 const lines=[],credits=[]
 const ctx={passenger:true,edit:true,tripInfo:null,m:{},link:null,fitTrip(){},
  stage:{append(node){credits.push(node)}},
  document:{createElement(){return {style:{},remove(){credits.length=0}}}},
  L:{polyline:(path,opts)=>lines.push({path,opts}),layerGroup:()=>({addTo(){return this},remove(){lines.length=0}})}}
 vm.runInNewContext(streets.slice(streets.indexOf(' let bookingPath='),streets.indexOf(' function show(a,b,pin'))+
  "bookingStops='[[6.95,126.2],[6.96,126.21]]'",ctx)
 assert.equal(ctx.bookingRoad([[126.2,6.95],[126.2,6.96],[126.21,6.96]],'Routing © TomTom'),true)
 assert.equal(JSON.stringify(lines[1].path),'[[6.95,126.2],[6.96,126.2],[6.96,126.21]]')
 assert.equal(lines[1].opts.smoothFactor,0)
 assert.equal(credits[0].textContent,'Routing © TomTom')
 assert.equal(credits[0].className,'mw-booking-route-credit')
 assert.ok(!('innerHTML' in credits[0]))
 assert.equal(ctx.bookingRoad([[126,6],[null,7]]),false)
 assert.equal(lines.length,0)
 assert.equal(credits.length,0)
 const label='<img src=x onerror=alert(1)> '+'x'.repeat(200)
 assert.equal(ctx.bookingRoad([[126.2,6.95],[126.21,6.96]],label),true)
 assert.equal(credits[0].textContent,label.slice(0,160))
 assert.ok(!('innerHTML' in credits[0]))
 assert.equal(ctx.bookingRoad(null),false)
 assert.equal(credits.length,0)
 assert.equal(ctx.bookingRoad([[126.2,6.95],[126.21,6.96]]),false)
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
