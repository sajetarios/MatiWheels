import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createHash} from 'node:crypto'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
// e4165f87 before ride sync, with #142 outline and a Mati-only waiting camera.
// Review map changes separately from polling, auth and ride actions.
for(const [file,hash] of Object.entries({
 'web/streets.js':'dd0c8d5667c8bf5b6ecd7359ea10d00c314164307879c5c6fc0effbcf8a984c6',
 'web/vector-map.js':'398815949c4411912f146549402003bb35a5ed74a453a24c92ae1bbd8c2da063'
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
