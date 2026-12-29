import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createHash} from 'node:crypto'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
// e4165f87 before ride sync, with #142 outline and a Mati-only waiting camera.
// Review map changes separately from polling, auth and ride actions.
for(const [file,hash] of Object.entries({
 'web/streets.js':'35121c5fe406f6027d9688fc09eae59688de17e500791e83826295c81aa69ee2',
 'web/vector-map.js':'a2a907edba385733bc113acf820cb39d4838e0a795bb6854c2367f9d52855377'
})){
 test('reviewed driver and passenger map baseline '+file,()=>{
  assert.equal(createHash('sha256').update(read(file)).digest('hex'),hash)
 })
}
test('Android uses the same camera as the web app',()=>{
 assert.equal(read('assets/streets.js'),read('web/streets.js'))
})
const source=read('web/vector-map.js')
const origin='https://app.matiwheels.com'
for(const [archive,path] of [['r2','/api/mati'],['local','/mati']]){
 test('direct '+archive+' tiles retain roads and street names',()=>{
  const code=source.slice(source.indexOf(' function matiStyle('),source.indexOf(' function allowedDirectStyle('))
  const style=runInNewContext(code+';matiStyle(archive)',{window:{location:{origin}},archive})
  assert.equal(style.sources.mati.tiles[0],origin+path+'/{z}/{x}/{y}.pbf')
  for(const [id,type,layer] of [['roads','line','transportation'],['streets','symbol','transportation_name']]){
   const item=style.layers.find(l=>l.id===id)
   assert.equal(item.type,type)
   assert.equal(item['source-layer'],layer)
  }
 })
}
