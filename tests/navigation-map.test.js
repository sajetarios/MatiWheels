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
 for(const name of ['0001','0002-routing'])db.exec(readFileSync('cloud/migrations/'+name+'.sql','utf8'))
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
  assert.equal(opts.headers['TomTom-Api-Key'],env.TOMTOM_API_KEY)
  assert.ok(!url.includes(env.TOMTOM_API_KEY))
  if(url.includes('/styles/'))return Response.json({version:8,sources:{map:{tiles:[tile+'&key='+env.TOMTOM_API_KEY]}},layers:[]})
  return new Response(new Uint8Array([8,1]),{headers:{'Content-Type':'application/x-protobuf'}})
 })
 const call=(role,resource,id='ride')=>worker.fetch(new Request('https://matiwheels-pilot.pages.dev/api/pilot',{
  method:'POST',headers:{Authorization:'Bearer '+role[0].repeat(64),'Content-Type':'application/json'},
  body:JSON.stringify({op:'navigationMap',role,id,resource})}),env)
 assert.equal((await call('driver',tile,'other')).status,403)
 const style=await call('passenger','style')
 assert.equal(style.status,200)
 assert.equal((await style.json()).sources.map.tiles[0],tile)
 const result=await call('driver',tile)
 assert.equal(result.headers.get('X-MW-Map-Resource'),'map')
 assert.deepEqual([...new Uint8Array(await result.arrayBuffer())],[8,1])
 db.exec("UPDATE attempts SET hits=600 WHERE bucket LIKE 'mw-map:map:u:%'")
 assert.equal((await call('driver',tile)).status,429)
 db.exec('UPDATE rides SET stage=5')
 assert.equal((await call('passenger','style')).status,403)
 assert.equal(provider.mock.callCount(),2)
})
