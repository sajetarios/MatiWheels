import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../web/vector-map.js',import.meta.url),'utf8')
const origin='https://app.matiwheels.com'
const tile='/mati/14/13936/7874.pbf'
const remote='https://tiles.openfreemap.org/planet/20261220_080001_pt/14/13936/7874.pbf'
function setup(fetch){
 const helpers=source.slice(source.indexOf(' function streetTile('),source.indexOf(' function matiStyle('))
 return runInNewContext(helpers+';({streetTile,recoverStreetTile})',{window:{location:{origin}},URL,fetch})
}
const valid=()=>new Response(Uint8Array.of(26,2,10,0))
test('only street tiles within the packaged Mati area are intercepted',()=>{
 const {streetTile}=setup()
 for(const url of [remote,origin+tile,origin+'/api'+tile])assert.equal(streetTile(url),tile)
 for(const url of [origin+'/api/app',remote.replace('13936','13920'),remote.replace('/14/','/15/'),
  'https://example.com'+tile,'https://tiles.openfreemap.org/fonts/test.pbf','mwflow1://traffic'])assert.equal(streetTile(url),null)
})
for(const [name,bad] of Object.entries({
 missing:()=>new Response(null,{status:404}),empty:()=>new Response(null,{status:204}),
 invalid:()=>new Response('<html>'),offline:()=>{throw Error('Network error')}
}))test(name+' street tile uses the same packaged coordinates',async()=>{
 const calls=[]
 const {recoverStreetTile}=setup(async url=>{calls.push(url);return calls.length===1?bad():valid()})
 const result=await recoverStreetTile(remote,new AbortController().signal)
 assert.deepEqual(calls,[remote,tile])
 assert.equal(result.data.byteLength,4)
})
test('local retry bypasses a failed cached response and never loops',async()=>{
 const calls=[]
 const {recoverStreetTile}=setup(async(url,{cache})=>{calls.push(cache);return new Response(null,{status:404})})
 await assert.rejects(recoverStreetTile(origin+tile,new AbortController().signal),/unavailable/)
 assert.deepEqual(calls,['default','reload'])
})
test('retired tiles never request a second download',async()=>{
 const controller=new AbortController()
 let calls=0
 const {recoverStreetTile}=setup(async()=>{calls++;controller.abort();throw Error('cancelled')})
 await assert.rejects(recoverStreetTile(remote,controller.signal),/cancelled/)
 assert.equal(calls,1)
})
test('healthy street tile makes one request',async()=>{
 let calls=0
 const {recoverStreetTile}=setup(async()=>{calls++;return valid()})
 await recoverStreetTile(remote,new AbortController().signal)
 assert.equal(calls,1)
})
