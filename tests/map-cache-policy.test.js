import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {navigationMapResource,navigationStyleURL} from '../cloud/navigation-map.js'

const epoch=Date.UTC(2026,11,22,0,0,0)
const root='https://api.tomtom.com/maps/orbis/'
const flow=root+'traffic/flow/raster/tile/14/13936/7874?apiVersion=2&tileSize=512&style=light'
const street=flow.replace('traffic/flow','display').replace('style=light','style=street-light')
const png=new Uint8Array([137,80,78,71])

function fixture(t){
 const raw=new DatabaseSync(':memory:')
 t.after(()=>raw.close())
 for(const name of ['0001','0002-routing','0003-production-hardening'])raw.exec(readFileSync('cloud/migrations/'+name+'.sql','utf8'))
 for(const role of ['driver','passenger'])raw.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,'s','v','{}')").run(role,role,role)
 raw.prepare('INSERT INTO sessions VALUES(?,?,?)').run('session','driver',epoch+86400000)
 raw.exec("INSERT INTO rides(id,p,d,stage,stamp,data) VALUES('ride','passenger','driver',4,0,'{}')")
 const db={prepare:q=>({bind:(...args)=>({first:()=>raw.prepare(q).get(...args),run:()=>raw.prepare(q).run(...args)})}),
  batch:jobs=>{raw.exec('BEGIN');try{jobs.forEach(j=>j.run());raw.exec('COMMIT')}catch(e){raw.exec('ROLLBACK');throw e}}}
 const clock={now:epoch},env={TOMTOM_API_KEY:'test-only-map-credential',MW_NAVIGATION_MAP_READY:'true'}
 t.mock.method(Date,'now',()=>clock.now)
 let calls=0,cancelled=0
 return {clock,get calls(){return calls},get cancelled(){return cancelled},async call(extra={},options={}){
  const headers=new Headers({'Content-Type':options.style?'application/json':'image/png',Date:new Date(epoch).toUTCString(),...extra})
  for(const [key,value] of Object.entries(extra))if(value===null)headers.delete(key)
  const body=options.body??(options.style?JSON.stringify({version:8,sources:{map:{attribution:'Provider notice',tiles:[street+'&key='+env.TOMTOM_API_KEY]}},layers:[]}):png)
  const bytes=typeof body==='string'?new TextEncoder().encode(body):body
  return navigationMapResource(db,env,{owner:'driver',session:'session',ride:'ride'},options.style?navigationStyleURL:options.map?street:flow,
   async(url,init)=>{
    calls++
    assert.equal(init.headers['TomTom-Api-Key'],env.TOMTOM_API_KEY)
    assert.equal(init.redirect,'manual')
    assert.ok(!url.includes(env.TOMTOM_API_KEY))
    clock.now+=options.headerDelay||0
    const stream=new ReadableStream({pull(controller){clock.now+=options.bodyDelay||0;controller.enqueue(bytes);controller.close()},cancel(){cancelled++}},{highWaterMark:0})
    return new Response(stream,{status:options.status||200,headers})
   })
 }}
}

for(const [name,headers,options,ttl] of [
 ['explicit short lifetime',{'Cache-Control':'public, max-age=20'},{},20],
 ['flow lifetime cap',{'Cache-Control':'max-age=900'},{},45],
 ['map lifetime cap',{'Cache-Control':'max-age=900'},{map:true},300],
 ['quoted directive',{'Cache-Control':'PRIVATE, max-age="20", must-revalidate'},{},20],
 ['upstream Age',{'Cache-Control':'max-age=60',Age:'58'},{},2],
 ['older Date dominates Age',{'Cache-Control':'max-age=60',Age:'10',Date:new Date(epoch-50000).toUTCString()},{},10],
 ['fetch and body latency consume lifetime',{'Cache-Control':'max-age=20',Age:'5'},{headerDelay:7000,bodyDelay:3000},5],
 ['per-client max-age independent of shared-cache allowance',{'Cache-Control':'max-age=20, s-maxage=0'},{},20],
])test('gateway cache permission: '+name,async t=>{
 const f=fixture(t),response=await f.call(headers,options)
 assert.equal(response.headers.get('Cache-Control'),`private, max-age=${ttl}, must-revalidate`)
 assert.equal(response.headers.get('Age'),'0')
 assert.equal(response.headers.get('Date'),new Date(f.clock.now).toUTCString())
 assert.equal(response.headers.get('Vary'),'Authorization, Cookie')
 assert.deepEqual(new Uint8Array(await response.arrayBuffer()),png)
 assert.equal(f.calls,1)
})

for(const [name,headers,options] of [
 ['missing permission',{},{}],
 ['empty permission',{'Cache-Control':''},{}],
 ['no-store overrides max-age',{'Cache-Control':'max-age=60, no-store'},{}],
 ['no-cache overrides max-age',{'Cache-Control':'max-age=60, no-cache'},{}],
 ['qualified no-cache',{'Cache-Control':'max-age=60, no-cache="Set-Cookie"'},{}],
 ['only a shared-cache allowance',{'Cache-Control':'s-maxage=60'},{}],
 ['only Expires',{'Expires':new Date(epoch+60000).toUTCString()},{}],
 ['zero lifetime',{'Cache-Control':'max-age=0'},{}],
 ['negative lifetime',{'Cache-Control':'max-age=-5'},{}],
 ['fractional lifetime',{'Cache-Control':'max-age=1.5'},{}],
 ['malformed suffix',{'Cache-Control':'max-age=60oops'},{}],
 ['overflow',{'Cache-Control':'max-age=999999999999999999999999'},{}],
 ['duplicate directives',{'Cache-Control':'max-age=60, max-age=120'},{}],
 ['lookalike directive',{'Cache-Control':'x-max-age=60'},{}],
 ['unsupported directive',{'Cache-Control':'max-age=60, must-understand'},{}],
 ['missing Date',{'Cache-Control':'max-age=60',Date:null},{}],
 ['invalid Date',{'Cache-Control':'max-age=60',Date:'yesterday'},{}],
 ['future Date',{'Cache-Control':'max-age=60',Date:new Date(epoch+3600000).toUTCString()},{}],
 ['invalid Age',{'Cache-Control':'max-age=60',Age:'1, 2'},{}],
 ['negative Age',{'Cache-Control':'max-age=60',Age:'-1'},{}],
 ['expired Age',{'Cache-Control':'max-age=60',Age:'60'},{}],
 ['expired during body read',{'Cache-Control':'max-age=2'},{bodyDelay:2000}],
 ['less than one whole second remains',{'Cache-Control':'max-age=1'},{bodyDelay:100}],
 ['Vary star',{'Cache-Control':'max-age=60',Vary:'*'},{}],
 ['unrepresented variation',{'Cache-Control':'max-age=60',Vary:'X-Custom-Client'},{}],
 ['legacy no-cache restriction',{'Cache-Control':'max-age=60',Pragma:'no-cache'},{}],
 ['upstream cookie',{'Cache-Control':'max-age=60','Set-Cookie':'provider=session'},{}],
 ['partial response',{'Cache-Control':'max-age=60'},{status:206}],
])test('gateway does not grant cache reuse: '+name,async t=>{
 const f=fixture(t),response=await f.call(headers,options)
 assert.equal(response.headers.get('Cache-Control'),'private, no-store')
 assert.equal(response.headers.get('Age'),null)
 assert.deepEqual(new Uint8Array(await response.arrayBuffer()),png,'a cache denial does not discard otherwise valid map content')
})

test('scrubbed, already decoded style keeps safe notices and does not inherit representation headers',async t=>{
 const f=fixture(t),response=await f.call({'Cache-Control':'max-age=60','Content-Encoding':'gzip','Content-Length':'12',
  ETag:'"upstream-representation"','Last-Modified':new Date(epoch-10000).toUTCString(),'Content-Digest':'original-bytes',
  'Content-Range':'bytes 0-11/12','Transfer-Encoding':'chunked','X-Provider-Internal':'private'}, {style:true})
 const body=await response.json()
 assert.equal(body.sources.map.tiles[0],street)
 assert.equal(body.sources.map.attribution,'Provider notice')
 assert.equal(response.headers.get('Cache-Control'),'private, max-age=60, must-revalidate')
 for(const header of ['Content-Encoding','Content-Length','ETag','Last-Modified','Content-Digest','Content-Range','Transfer-Encoding','X-Provider-Internal'])
  assert.equal(response.headers.get(header),null,header+' must not describe the rewritten body')
 assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff')
 assert.equal(response.headers.get('Cross-Origin-Resource-Policy'),'same-origin')
})

test('no-transform style fails safely instead of rewriting or disclosing provider credentials',async t=>{
 const f=fixture(t)
 await assert.rejects(f.call({'Cache-Control':'max-age=60, no-transform'},{style:true}),asyncError=>asyncError instanceof Response&&asyncError.status===502)
 assert.equal(f.calls,1)
 assert.equal(f.cancelled,1,'the refused style stream is released without reading its key-bearing body')
})

test('byte-preserving tile retains no-transform while bounding cache permission',async t=>{
 const f=fixture(t),response=await f.call({'Cache-Control':'max-age=60, no-transform'})
 assert.equal(response.headers.get('Cache-Control'),'private, max-age=45, must-revalidate, no-transform')
 assert.deepEqual(new Uint8Array(await response.arrayBuffer()),png)
})
