import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {navigationResource,navigationReady} from '../cloud/navigation-map.js'
import {sign} from '../cloud/security.js'
import worker from '../out/pages/_worker.js'

const root='https://api.tomtom.com/maps/orbis/'
const tile=root+'display/vector/tile/14/13936/7874?apiVersion=2'
test('map gateway confines provider, query, service area and opt-in',()=>{
 assert.equal(navigationResource(tile).kind,'map')
 assert.equal(navigationResource(tile.replace('display','traffic/flow')).kind,'flow')
 for(const raw of [tile.replace('api.tomtom.com','example.org'),tile.replace('13936','1'),tile+'&redirect=bad',root+'other'])
  assert.throws(()=>navigationResource(raw))
 assert.equal(navigationReady({TOMTOM_API_KEY:'x'.repeat(20)}),false)
 assert.equal(navigationReady({TOMTOM_API_KEY:'x'.repeat(20),MW_NAVIGATION_MAP_READY:'true',MW_NAVIGATION_DISABLED:'true'}),false)
})

test('Worker authenticates both roles, strips keys and enforces ride and quota before provider access',async t=>{
 const db=new DatabaseSync(':memory:')
 t.after(()=>db.close())
 for(const name of ['0001','0002-routing','0003-production-hardening'])db.exec(readFileSync('cloud/migrations/'+name+'.sql','utf8'))
 const env={MW_PEPPER:'a'.repeat(32),MW_ADMIN_KEY:'b'.repeat(32),MW_MEDIA:'c'.repeat(32),
  TOMTOM_API_KEY:'test-only-credential',MW_NAVIGATION_MAP_READY:'true',DB:{
   prepare:q=>({bind:(...args)=>({first:()=>db.prepare(q).get(...args),run:()=>db.prepare(q).run(...args)})}),
   batch:jobs=>{db.exec('BEGIN');try{jobs.forEach(j=>j.run());db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}
  }}
 for(const role of ['passenger','driver']){
  db.prepare("INSERT INTO accounts(id,role,phone,salt,verifier,profile) VALUES(?,?,?,'s','v','{}')").run(role,role,role)
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await sign(env.MW_PEPPER,'session:'+role[0].repeat(64)),role,Date.now()+60000)
 }
 db.exec("INSERT INTO rides(id,p,d,stage,stamp,data) VALUES('ride','passenger','driver',4,0,'{}')")
 const provider=t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(opts.redirect,'manual')
  assert.equal(opts.headers['TomTom-Api-Key'],env.TOMTOM_API_KEY)
  assert.ok(!url.includes(env.TOMTOM_API_KEY))
  if(url.includes('/raster/'))return new Response(new Uint8Array([137,80,78,71]),{headers:{'Content-Type':'image/png',
   'Cache-Control':'public, max-age=90',Date:new Date().toUTCString(),Age:'0'}})
  if(url.includes('/styles/'))return Response.json({version:8,sources:{map:{tiles:[tile+'&key='+env.TOMTOM_API_KEY]}},layers:[]})
  return new Response(new Uint8Array([8,1]),{headers:{'Content-Type':'application/x-protobuf'}})
 })
 const call=(role,resource,id='ride')=>worker.fetch(new Request('https://matiwheels-pilot.pages.dev/api/pilot',{
  method:'POST',headers:{Authorization:'Bearer '+role[0].repeat(64),'Content-Type':'application/json'},
  body:JSON.stringify({op:'navigationMap',role,id,resource})}),env)
 assert.equal((await call('driver',tile,'other')).status,403)
 const style=await call('passenger','style')
 assert.equal(style.status,200)
 assert.equal(style.headers.get('Cache-Control'),'private, no-store','missing provider permission is not invented by the Worker')
 assert.equal((await style.json()).sources.map.tiles[0],tile)
 const result=await call('driver',tile)
 assert.equal(result.headers.get('X-MW-Map-Resource'),'map')
 assert.equal(result.headers.get('Cache-Control'),'private, no-store')
 assert.deepEqual([...new Uint8Array(await result.arrayBuffer())],[8,1])
 db.exec("UPDATE attempts SET hits=600 WHERE bucket LIKE 'mw-map:map:u:%'")
 assert.equal((await call('driver',tile)).status,429)
 db.exec('UPDATE rides SET stage=5')
 assert.equal((await call('passenger','style')).status,403)
 assert.equal(provider.mock.callCount(),2)
 const preview=resource=>worker.fetch(new Request('https://matiwheels-pilot.pages.dev/api/pilot',{
  method:'POST',headers:{Authorization:'Bearer '+'p'.repeat(64),'Content-Type':'application/json'},
  body:JSON.stringify({op:'previewMap',role:'passenger',resource})}),env)
 const street=root+'display/raster/tile/14/13936/7874?apiVersion=2&tileSize=512&style=street-light'
 assert.equal((await preview(street)).status,403)
 db.exec('UPDATE rides SET stage=6')
 assert.equal((await preview(tile)).status,403)
 assert.equal((await preview(street)).status,200)
 const traffic=street.replace('display','traffic/flow').replace('street-light','light')
 const trafficResponse=await preview(traffic)
 assert.equal(trafficResponse.headers.get('X-MW-Map-Resource'),'flow')
 assert.equal(trafficResponse.headers.get('Cache-Control'),'private, max-age=45, must-revalidate')
 assert.equal(trafficResponse.headers.get('Age'),'0')
 assert.ok(Number.isFinite(Date.parse(trafficResponse.headers.get('Date'))))
 db.exec("UPDATE attempts SET hits=200 WHERE bucket LIKE 'mw-map:map:u:passenger:%'")
 assert.equal((await preview(street)).status,429)
 db.exec('DELETE FROM sessions')
 assert.equal((await preview(street)).status,401)
 assert.equal(provider.mock.callCount(),4)
})

test('style failure switches once to metered TomTom street and flow sources, then cleans up',async()=>{
 const {runInNewContext}=await import('node:vm')
 const nodes=new Set()
 const createElement=()=>({setAttribute(){},remove(){nodes.delete(this)}})
 const stage={dataset:{},append(...items){items.forEach(item=>nodes.add(item))}}
 const leaflet={getCenter:()=>({lng:126.21,lat:6.95}),getZoom:()=>15,hasLayer:()=>true,on(){},off(){}}
 let style,removed=0,calls=0
 const window={maplibregl:{setWorkerUrl(){},addProtocol(){},removeProtocol(){},
  Map:class{constructor(options){style=options.style}on(){}once(){}remove(){removed++}}}}
 const document={createElement,head:{append(css,script){script.onload()}}}
 runInNewContext(readFileSync('web/vector-map.js','utf8'),{window,document,AbortController,
  setTimeout,clearTimeout,clearInterval,cancelAnimationFrame(){},ResizeObserver:class{observe(){}disconnect(){}}})
 const mount=window.mwVectorMap(stage,leaflet,{},async resource=>{
  assert.equal(resource,'style');calls++;throw Error('Map unavailable 502')
 })
 try{
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(calls,1)
  for(const [id,kind] of [['streets','map'],['traffic','flow']]){
   const raw=style.sources[id].tiles[0].replace('{z}/{x}/{y}','14/13936/7874')
   const resource=navigationResource(raw)
   assert.equal(resource.kind,kind)
   assert.equal(resource.type,'png')
   assert.equal(resource.url.searchParams.has('key'),false)
  }
 }finally{mount.remove()}
 assert.equal(removed,1)
 assert.equal(nodes.size,0)
})
