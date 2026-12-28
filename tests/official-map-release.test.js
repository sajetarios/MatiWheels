import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

// Exercise the actual archive inputs before the release ZIP is uploaded.
const root=new URL('../out/official/',import.meta.url)
const read=path=>readFileSync(new URL(path,root))
for(const page of ['index.html','driver/index.html','passenger/index.html']){
 test('official map assets on '+page,()=>{
  const html=read(page).toString()
  for(const file of ['leaf.js','coverage.js','streets.js','vector-map.js','map.css','leaf.css']){
   const bytes=read(file)
   const hash=createHash('sha256').update(bytes).digest('hex').slice(0,24)
   const path='static/'+hash+'/'+file
   assert.ok(html.includes('"/'+path+'"'),'stale or missing '+path)
   assert.deepEqual(read(path),bytes,path)
  }
 })
}
test('official map retains direct tile loading and unfilled service outlines',()=>{
 const streets=read('streets.js').toString(),vector=read('vector-map.js').toString()
 assert.match(streets,/L\.polyline\(mask\.slice\(1\),\{pane:'matiBoundary'/)
 assert.doesNotMatch(streets,/L\.polygon\(mask\b/)
 assert.match(vector,/id:'mw-city-mask',type:'line'/)
 assert.doesNotMatch(vector,/type:'fill',source:'mw-city-mask'/)
 assert.doesNotMatch(vector,/mwstreets|recoverStreetTile/)
 for(const name of ['maplibre-gl-csp.js','maplibre-gl-csp-worker.js','maplibre-gl.css']){
  assert.ok(read('maplibre-5.24.2/'+name).length>0,name)
 }
})
test('every packaged Mati tile has both vector and fallback street data',()=>{
 // Project the published coverage independently of the build loop.
 for(let z=10;z<=14;z++){
  const n=2**z
  const col=lon=>Math.floor((lon+180)*n/360)
  const row=lat=>Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*n/2)
  for(let x=col(126.09);x<=col(126.39);x++){
   for(let y=row(7.05);y<=row(6.84);y++){
    const tile='mati/'+z+'/'+x+'/'+y
    const bytes=read(tile+'.pbf')
    assert.ok(bytes.length>=3&&bytes[0]===26,tile)
    const svg=read(tile+'.svg').toString()
    assert.ok(svg.startsWith('<svg ')&&svg.trimEnd().endsWith('</svg>'),tile)
   }
  }
 }
})
