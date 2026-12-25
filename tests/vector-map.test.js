import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {validateStyleMin} from '@maplibre/maplibre-gl-style-spec'

const source=readFileSync(new URL('../web/vector-map.js',import.meta.url),'utf8')
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const trip={drive:true,position:[6.95,126.21],start:[6.95,126.21],end:[6.96,126.22],
 points:[[6.95,126.21],[6.96,126.22]],angle:30,heading:30,speed:20,distance:1000}
const streetStyle={version:8,sources:{basemap:{type:'vector',tiles:['https://example.test/{z}/{x}/{y}.pbf']},
 annotations:{type:'geojson',data:{type:'FeatureCollection',features:[]}}},
 layers:[{id:'roads',type:'line',source:'basemap','source-layer':'transportation'},
 {id:'annotations',type:'line',source:'annotations'}]}

// Exercise the public MapLibre event lifecycle without a network provider or a
// GPU. In 5.24.2 successful tile events have tile.state='loaded'; source metadata
// and sourceDataType='content' alone do not prove that any tile was decoded.
function harness({autoLoad=true,update=true,provider='openfreemap',archive,request,missingRenderer=false,trafficOverlay=false,trafficEnabled=true,onTrafficState,clock}={}){
 const maps=[],observers=[],markers=[],timeouts=new Map(),intervals=new Map(),frames=new Map(),protocols=new Map(),visibilityListeners=new Set()
 let serial=0
 class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.clientHeight=500;this.isConnected=false
   this.classList={toggle(){}}}
  append(...nodes){for(const node of nodes){node.parent=this;node.isConnected=true;this.children.push(node)}}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);this.parent=null;this.isConnected=false}
  setAttribute(key,value){this.attributes[key]=value}
 }
 const head=new Element('head'),stage=new Element('section')
 const document={createElement:tag=>new Element(tag),head,hidden:false,
  addEventListener(event,handler){if(event==='visibilitychange')visibilityListeners.add(handler)},
  removeEventListener(event,handler){if(event==='visibilitychange')visibilityListeners.delete(handler)}}
 const append=head.append.bind(head)
 head.append=(...nodes)=>{append(...nodes);if(autoLoad)nodes.find(node=>node.tagName==='script')?.onload()}
 class FakeMap{
  constructor(options){
   this.options=options;this.style=structuredClone(typeof options.style==='string'?streetStyle:options.style)
   this.listeners=new Map();this.sources=new Map();this.removeCalls=0;this.resizeCalls=0;this.cameras=[]
   this.renderedFeatures=[{layer:{id:'roads',source:'basemap'}}]
   for(const [id,spec] of Object.entries(this.style.sources))this.sources.set(id,this.source(spec))
   maps.push(this)
  }
  source(spec){return {...spec,reloads:0,setData(data){this.data=data},setTiles(tiles){this.tiles=tiles;this.reloads++},setUrl(url){this.url=url;this.reloads++}}}
  on(event,handler){const list=this.listeners.get(event)||[];list.push({handler});this.listeners.set(event,list);return this}
  once(event,handler){this.on(event,handler);this.listeners.get(event).at(-1).once=true;return this}
  off(event,handler){this.listeners.set(event,(this.listeners.get(event)||[]).filter(item=>item.handler!==handler));return this}
  emit(event,value={}){for(const item of [...(this.listeners.get(event)||[])]){
   if(item.once)this.off(event,item.handler)
   item.handler(value)
  }}
  listenerCount(){return [...this.listeners.values()].reduce((sum,list)=>sum+list.length,0)}
  getStyle(){return this.style}
  queryRenderedFeatures({layers}){return this.renderedFeatures.filter(feature=>layers.includes(feature.layer.id))}
  getSource(id){return this.sources.get(id)}
  getLayer(id){return this.style.layers.find(layer=>layer.id===id)}
  addSource(id,spec){assert.ok(!this.sources.has(id),'a source is installed once');this.sources.set(id,this.source(spec));this.style.sources[id]=spec}
  addLayer(layer,beforeId){assert.ok(!this.getLayer(layer.id),'a layer is installed once');const idx=beforeId?this.style.layers.findIndex(l=>l.id===beforeId):-1;if(idx>=0)this.style.layers.splice(idx,0,layer);else this.style.layers.push(layer)}
  removeLayer(id){assert.ok(this.getLayer(id),'only an existing layer can be removed');this.style.layers=this.style.layers.filter(layer=>layer.id!==id)}
  removeSource(id){assert.ok(this.sources.has(id),'only an existing source can be removed');assert.ok(!this.style.layers.some(layer=>layer.source===id),'dependent layers must be removed first');this.sources.delete(id);delete this.style.sources[id]}
  getPaintProperty(id,key){return this.getLayer(id)?.paint?.[key]}
  setPaintProperty(id,key,value){const layer=this.getLayer(id);layer.paint||={};layer.paint[key]=value}
  jumpTo(camera){assert.equal(this.removeCalls,0);this.cameras.push(camera)}
  easeTo(camera){this.jumpTo(camera)}
  resize(){assert.equal(this.removeCalls,0);this.resizeCalls++}
  remove(){this.removeCalls++}
 }
 class Marker{
  constructor({element}){this.element=element;this.removeCalls=0;markers.push(this)}
  remove(){this.removeCalls++;this.element.isConnected=false;return this}
  setLngLat(position){this.position=position;return this}
  getElement(){return this.element}
  addTo(){this.element.isConnected=true;return this}
  setRotation(angle){this.rotation=angle;return this}
 }
 const library={Map:FakeMap,Marker,setWorkerUrl(url){this.workerUrl=url},
  addProtocol(name,handler){protocols.set(name,handler)},removeProtocol(name){protocols.delete(name)}}
 const window={devicePixelRatio:3,location:{origin:'https://mati.example'},maplibregl:missingRenderer?undefined:library}
 const layers=new Set(),leafletListeners=new Set()
 const leaflet={getCenter:()=>({lng:126.21,lat:6.95}),getZoom:()=>17,hasLayer:layer=>layers.has(layer),
  removeLayer(layer){layers.delete(layer);this.removals++},removals:0,
  on(event,handler){leafletListeners.add(handler)},off(event,handler){leafletListeners.delete(handler)}}
 const tiles={additions:0,addTo(){layers.add(this);this.additions++;return this}}
 layers.add(tiles)
 runInNewContext(source,{window,document,AbortController,ArrayBuffer,URL,queueMicrotask,
  Date:clock?class extends Date{static now(){return clock.now}}:Date,
  performance:clock?{now:()=>clock.tick}:performance,
  navigator:{onLine:true},matchMedia:()=>({matches:false}),
  ResizeObserver:class{constructor(callback){this.callback=callback;observers.push(this)}observe(){this.observed=true}disconnect(){this.disconnected=true}},
  setTimeout(callback,delay){const id=++serial;timeouts.set(id,{callback,delay});return id},clearTimeout:id=>timeouts.delete(id),
  setInterval(callback,delay){const id=++serial;intervals.set(id,{callback,delay});return id},clearInterval:id=>intervals.delete(id),
  requestAnimationFrame(callback){const id=++serial;frames.set(id,callback);return id},cancelAnimationFrame:id=>frames.delete(id)})
 const mount=window.mwVectorMap(stage,leaflet,tiles,request,{provider,archive,trafficOverlay,trafficEnabled,onTrafficState})
 if(update)mount.update(trip)
 return {mount,maps,observers,markers,timeouts,intervals,frames,protocols,head,stage,leaflet,tiles,window,library,leafletListeners,visibilityListeners,
  status:()=>stage.children.find(node=>node.className==='mw-map-health'),
  script:()=>head.children.findLast(node=>node.tagName==='script'),
  runTimeout(delay){for(const [id,item] of [...timeouts])if(item.delay===delay){timeouts.delete(id);item.callback()}},
  visibility(hidden){document.hidden=hidden;for(const handler of visibilityListeners)handler()},
  draw(){for(const [id,callback] of [...frames]){frames.delete(id);callback()}},
  tile(map=maps.at(-1),sourceId='basemap'){map.emit('sourcedata',{dataType:'source',sourceId,tile:{state:'loaded'}})},
  ready(map=maps.at(-1)){this.tile(map);map.emit('load');this.draw()}}
}

for(const order of ['tile before load','load before tile'])test('retains Leaflet until a real basemap tile and load: '+order,async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush()
 const map=h.maps[0]
 map.emit('sourcedata',{dataType:'source',sourceId:'basemap',sourceDataType:'metadata',isSourceLoaded:true})
 map.emit('sourcedata',{dataType:'source',sourceId:'basemap',sourceDataType:'content',isSourceLoaded:true})
 h.tile(map,'annotations')
 map.emit('sourcedata',{dataType:'source',sourceId:'basemap',tile:{state:'errored'}})
 if(order==='tile before load')h.tile(map);else map.emit('load')
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.status().hidden,false)
 if(order==='tile before load')map.emit('load');else h.tile(map)
 h.draw()
 assert.equal(h.leaflet.hasLayer(h.tiles),false)
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(h.stage.dataset.provider,'openfreemap')
 assert.equal(h.status().hidden,true)
 assert.equal(h.timeouts.size,0)
 assert.equal(map.getSource('mw-path').data.features[0].geometry.type,'LineString')
 assert.equal(map.cameras.at(-1).pitch,60)
 assert.equal(h.markers[2].element.isConnected,true)
 map.emit('load');h.tile(map)
 assert.equal(h.leaflet.removals,1)
 assert.equal(h.markers.length,3)
})

test('route layers pass the installed MapLibre style specification',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush();h.ready()
 const errors=validateStyleMin(h.maps[0].getStyle())
 assert.deepEqual(errors.map(error=>error.message),[])
})

test('empty styles time out to Leaflet; retry and removal detach each old attempt',async()=>{
 const h=harness();await flush()
 const first=h.maps[0]
 first.emit('load');h.runTimeout(11000)
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.leaflet.removals,0)
 assert.equal(h.status().disabled,false)
 assert.match(h.status().textContent,/Retry 3D/)
 assert.equal(first.removeCalls,1)
 assert.equal(first.listenerCount(),0)
 assert.equal(h.observers[0].disconnected,true)
 assert.equal(h.frames.size,0)
 assert.equal(h.leafletListeners.size,0)
 assert.equal(h.visibilityListeners.size,0)
 h.status().onclick();await flush()
 assert.equal(h.maps.length,2)
 h.tile(first);first.emit('load');h.observers[0].callback()
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(first.resizeCalls,0)
 h.ready()
 assert.equal(h.stage.dataset.vector,'on')
 h.mount.remove();h.mount.remove()
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.tiles.additions,1)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.stage.dataset.provider,undefined)
 assert.equal(h.stage.children.length,0)
 assert.equal(h.timeouts.size+h.intervals.size+h.frames.size,0)
 assert.equal(h.leafletListeners.size,0)
 for(const map of h.maps){assert.equal(map.removeCalls,1);assert.equal(map.listenerCount(),0)}
 for(const observer of h.observers)assert.equal(observer.disconnected,true)
 for(const marker of h.markers)assert.equal(marker.element.isConnected,false)
})

test('loaded but empty vector tiles cannot hide streets; basemap rendering completes handoff',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush()
 const map=h.maps[0]
 map.renderedFeatures=[{layer:{id:'annotations',source:'annotations'}}]
 h.ready()
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.timeouts.size,1)
 // MapLibre can emit source data before its next paint. Only basemap layer
 // features qualify; unrelated GeoJSON overlays must not mask missing tiles.
 map.renderedFeatures.push({layer:{id:'roads',source:'basemap'}})
 map.emit('render');h.draw()
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(h.leaflet.hasLayer(h.tiles),false)
 assert.equal(h.timeouts.size,0)
})

test('a basemap source failure after readiness restores the working street fallback',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush();h.ready()
 const map=h.maps[0]
 map.emit('error',{error:Error('Optional glyph unavailable')})
 assert.equal(h.stage.dataset.vector,'on')
 map.emit('error',{sourceId:'basemap',error:Error('Tile request failed 503')})
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.stage.dataset.provider,undefined)
 assert.equal(h.status().hidden,false)
 assert.match(h.status().textContent,/Retry 3D/)
 assert.equal(map.removeCalls,1)
 assert.equal(map.listenerCount(),0)
 h.draw()
 for(const marker of h.markers)assert.equal(marker.element.isConnected,false)
})

test('persistent empty vector views recover after one grace period, while transient gaps recover natively',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush();h.ready()
 const map=h.maps[0]
 map.renderedFeatures=[];map.emit('idle')
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(h.timeouts.size,1)
 const deadline=[...h.timeouts.keys()][0]
 for(let index=0;index<3;index++){
  h.mount.update({...trip,angle:60+index});h.draw();map.emit('render');map.emit('idle')
 }
 assert.equal(h.timeouts.size,1)
 assert.equal([...h.timeouts.keys()][0],deadline,'GPS and paint events must not postpone the deadline')
 map.renderedFeatures=[{layer:{id:'roads',source:'basemap'}}];map.emit('idle')
 assert.equal(h.timeouts.size,0)
 assert.equal(h.stage.dataset.vector,'on')
 map.renderedFeatures=[];map.emit('idle');h.runTimeout(11000)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.match(h.status().textContent,/Retry 3D/)
 assert.equal(map.removeCalls,1)
 assert.equal(h.visibilityListeners.size,0)
})

test('backgrounding pauses the empty-basemap grace period and removal clears it',async()=>{
 const h=harness();await flush();h.ready()
 const map=h.maps[0]
 map.renderedFeatures=[];map.emit('idle')
 assert.equal(h.timeouts.size,1)
 h.visibility(true)
 assert.equal(h.timeouts.size,0)
 map.emit('idle');h.runTimeout(11000)
 assert.equal(h.stage.dataset.vector,'on')
 h.visibility(false)
 assert.equal(h.timeouts.size,1)
 h.mount.remove()
 assert.equal(h.timeouts.size,0)
 assert.equal(h.visibilityListeners.size,0)
 assert.equal(map.listenerCount(),0)
})

test('WebGL loss restores Leaflet and offers a renderer retry',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush();h.ready()
 h.maps[0].emit('webglcontextlost')
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.match(h.status().textContent,/3D unavailable.*Retry/)
 assert.equal(h.status().disabled,false)
 assert.equal(h.maps[0].listenerCount(),0)
})

test('renderer readiness can precede the first trip state',async t=>{
 const h=harness({update:false});t.after(()=>h.mount.remove());await flush();h.ready()
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(h.maps[0].getSource('mw-path').data.features.length,0)
 h.mount.update(trip);h.draw()
 assert.equal(h.maps[0].getSource('mw-path').data.features.length,1)
})

test('an activation failure preserves Leaflet and a visible retry',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush()
 h.maps[0].addSource=()=>{throw Error('Style became unavailable')}
 h.ready()
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.status().hidden,false)
 assert.match(h.status().textContent,/Retry 3D/)
 assert.equal(h.maps[0].removeCalls,1)
})

for(const operation of ['addSource','addLayer'])test('synchronous '+operation+' errors cannot reactivate a removed map',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush()
 const map=h.maps[0]
 map[operation]=()=>map.emit('error',{error:Error('Style validation failed')})
 h.ready()
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.leaflet.removals,0)
 assert.equal(h.stage.dataset.vector,undefined)
 assert.equal(h.stage.dataset.provider,undefined)
 assert.equal(h.stage.children.some(node=>node.className==='mw-vector'),false)
 assert.equal(h.status().hidden,false)
 assert.match(h.status().textContent,/Retry 3D/)
 assert.equal(map.removeCalls,1)
 assert.equal(map.listenerCount(),0)
 assert.equal(h.markers.length,0)
 assert.equal(h.frames.size+h.timeouts.size+h.intervals.size,0)
})

test('a render event during source installation cannot recursively activate',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush()
 const map=h.maps[0],addSource=map.addSource.bind(map)
 map.addSource=(...args)=>{addSource(...args);map.emit('render')}
 h.ready()
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(h.status().hidden,true)
 assert.equal(map.removeCalls,0)
 assert.equal(h.markers.length,3)
})

test('removal while the renderer is loading cannot create a late map',async()=>{
 const h=harness({autoLoad:false})
 const script=h.script()
 h.mount.remove();script.onload();await flush()
 assert.equal(h.maps.length,0)
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.children.length,0)
 assert.equal(h.timeouts.size+h.intervals.size+h.frames.size,0)
 assert.equal(h.observers[0].disconnected,true)
})

test('an invalid renderer response fails cleanly and reloads on retry',async t=>{
 const h=harness({missingRenderer:true});t.after(()=>h.mount.remove());await flush()
 assert.equal(h.maps.length,0)
 assert.equal(h.head.children.length,0)
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.match(h.status().textContent,/Retry 3D/)
 h.window.maplibregl=h.library
 h.status().onclick();await flush();h.ready()
 assert.equal(h.maps.length,1)
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(h.library.workerUrl,'/maplibre-5.24.2/maplibre-gl-csp-worker.js')
})

test('TomTom flow tiles cannot promote a blank basemap, and flow failure preserves streets',async t=>{
 const style={version:8,sources:{streets:{type:'raster',tiles:['https://api.tomtom.com/maps/orbis/display/raster/tile/{z}/{x}/{y}']},
  traffic:{type:'raster',tiles:['https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}']}},
  layers:[{id:'streets',type:'raster',source:'streets'},{id:'traffic',type:'raster',source:'traffic'}]}
 const h=harness({provider:'tomtom',request:async resource=>{
  assert.equal(resource,'style');return {json:async()=>structuredClone(style)}
 }});t.after(()=>h.mount.remove());await flush()
 const map=h.maps[0]
 map.emit('load');h.tile(map,'traffic')
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
 assert.equal(h.stage.dataset.vector,undefined)
 h.tile(map,'streets');h.draw()
 assert.equal(h.stage.dataset.provider,'tomtom')
 map.renderedFeatures=[];map.emit('idle')
 assert.equal(h.timeouts.size,0,'raster tiles do not expose vector features')
 map.emit('error',{sourceId:'traffic',error:Error('Traffic tile failed')})
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(map.getPaintProperty('traffic','raster-opacity'),0)
 assert.equal(h.protocols.size,1)
 h.mount.remove()
 assert.equal(h.protocols.size,0)
 assert.equal(h.intervals.size,0)
 assert.equal(map.listenerCount(),0)
})

for(const archive of ['local','r2'])test(archive+' Mati source validates and fails over once to OpenFreeMap',async t=>{
 const h=harness({archive});t.after(()=>h.mount.remove());await flush()
 const first=h.maps[0]
 assert.deepEqual(validateStyleMin(first.getStyle()).map(e=>e.message),[])
 assert.equal(first.getStyle().sources.mati.tiles[0],'https://mati.example'+(archive==='r2'?'/api':'')+'/mati/{z}/{x}/{y}.pbf')
 first.emit('error',{sourceId:'mati',error:Error('archive unavailable')})
 await flush()
 assert.equal(first.removeCalls,1)
 assert.equal(h.maps[1].options.style,'https://tiles.openfreemap.org/styles/liberty')
 h.ready()
 assert.equal(h.stage.dataset.provider,'openfreemap')
 h.maps[1].emit('error',{sourceId:'basemap',error:Error('offline')})
 assert.equal(h.maps.length,2)
 assert.equal(h.leaflet.hasLayer(h.tiles),true)
})

test('camera-only redraw skips marker work and the next driver fix moves promptly',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush();h.ready()
 const marker=h.markers[2],initial=marker.position
 assert.equal(h.maps[0].options.pixelRatio,2)
 h.observers[0].callback();h.draw()
 assert.equal(marker.position,initial)
 h.mount.update({...trip,position:[6.951,126.211]});h.draw()
 assert.deepEqual(Array.from(marker.position),[126.211,6.951])
 assert.equal(h.maps[0].cameras.at(-1).duration,180)
})

test('hybrid OpenFreeMap basemap renders TomTom traffic flow tiles, respects ON/OFF toggle, and keeps streets on flow error',async t=>{
 const statuses=[],requested=[]
 const png=new Uint8Array([137,80,78,71,13,10,26,10]).buffer
 const h=harness({
  provider:'openfreemap',
  trafficOverlay:true,
  onTrafficState:s=>statuses.push(s),
  request:async raw=>{
   requested.push(raw)
   return {headers:new Headers({'Cache-Control':'private, max-age=45, must-revalidate',Date:new Date().toUTCString(),Age:'0'}),arrayBuffer:async()=>png.slice(0)}
  }
 })
 t.after(()=>h.mount.remove())
 await flush();h.ready()
 const map=h.maps[0]
 assert.equal(h.stage.dataset.provider,'openfreemap')
 assert.ok(map.getSource('mw-traffic-flow'),'Hybrid traffic flow source must be installed')
 assert.ok(map.getLayer('mw-traffic-flow-layer'),'Hybrid traffic flow layer must be installed')
 assert.ok(map.getLayer('mw-alt'),'Alternative route layer must be installed')
 assert.equal(map.getPaintProperty('mw-traffic-flow-layer','raster-opacity'),0,'Flow layer stays hidden until a verified tile arrives')
 const [protoName,handler]=[...h.protocols.entries()][0]
 await handler({url:protoName+'://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/14/13936/7874?apiVersion=2&tileSize=512&style=light',type:'image'},new AbortController())
 assert.equal(requested.length,1)
 assert.match(requested[0],/^https:\/\/api\.tomtom\.com\/maps\/orbis\/traffic\/flow\/raster\/tile\//)
 assert.equal(map.getPaintProperty('mw-traffic-flow-layer','raster-opacity'),0.88,'Verified traffic tile reveals road-aligned flow overlay')
 assert.equal(statuses.at(-1).active,true)
 assert.ok(statuses.at(-1).updatedAt>0)

 // OFF unloads traffic; ON waits for a newly accepted tile/cache response.
 h.mount.setTraffic(false);h.draw()
 assert.equal(map.getSource('mw-traffic-flow'),undefined)
 assert.equal(map.getLayer('mw-traffic-flow-layer'),undefined)
 assert.equal(statuses.at(-1).active,false)
 h.mount.setTraffic(true);h.draw()
 assert.equal(map.getPaintProperty('mw-traffic-flow-layer','raster-opacity'),0)
 await handler({url:protoName+'://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/14/13936/7874?apiVersion=2&tileSize=512&style=light',type:'image'},new AbortController())
 assert.equal(map.getPaintProperty('mw-traffic-flow-layer','raster-opacity'),0.88)

 // Traffic tile failure hides only flow overlay and keeps OpenFreeMap streets intact
 map.emit('error',{sourceId:'mw-traffic-flow',error:Error('Flow tile failed')})
 assert.equal(h.stage.dataset.vector,'on')
 assert.equal(map.getPaintProperty('mw-traffic-flow-layer','raster-opacity'),0)

 // A legacy route-wide clear state does not prove measured traffic on its roads.
 h.mount.update({...trip,state:'clear',trafficEnabled:true,alternatives:[{points:[[6.95,126.21],[6.953,126.214],[6.954,126.21]]}]})
 h.draw()
 const data=map.getSource('mw-path').data
 assert.ok(data.features.some(f=>f.properties.kind==='alt'))
 assert.ok(data.features.some(f=>f.properties.kind==='route'&&f.properties.color==='#219aff'))
})

test('route geometry stays neutral while only observed traffic sections receive severity colors',async t=>{
 const h=harness();t.after(()=>h.mount.remove());await flush();h.ready()
 const map=h.maps[0]
 const sections=[0,1,2,3,4].map(magnitude=>({magnitude,points:[[6.95,126.21],[6.951,126.211]]}))
 for(const state of ['clear','unknown','historical','stale','major']){
  h.mount.update({...trip,state,trafficEnabled:true,trafficSections:sections});h.draw()
  const features=map.getSource('mw-path').data.features
  assert.equal(features.find(f=>f.properties.kind==='route').properties.color,'#219aff')
  assert.deepEqual(Array.from(features.filter(f=>f.properties.kind==='incident'),f=>f.properties.color),
   ['#64748b','#eab308','#f97316','#ff3048','#991b1b'])
 }
 h.mount.update({...trip,state:'clear',trafficEnabled:false,trafficSections:sections});h.draw()
 const hidden=map.getSource('mw-path').data.features
 assert.equal(hidden.some(f=>f.properties.kind==='incident'),false)
 assert.equal(hidden.find(f=>f.properties.kind==='route').properties.color,'#219aff')
})

const cacheEpoch=Date.UTC(2026,11,22)
async function cacheHarness(t,{headers={},headerDelay=0,bodyDelay=0,byteLength=8,request}={}){
 const clock={now:cacheEpoch,tick:0,advance(ms){this.now+=ms;this.tick+=ms}},requested=[],statuses=[]
 const h=harness({provider:'openfreemap',trafficOverlay:true,clock,onTrafficState:s=>statuses.push(s),request:request||(async raw=>{
  requested.push(raw)
  const responseHeaders=new Headers({'Cache-Control':'private, max-age=20, must-revalidate',Date:new Date(clock.now).toUTCString(),Age:'0',...headers})
  for(const [key,value] of Object.entries(headers))if(value===null)responseHeaders.delete(key)
  clock.advance(headerDelay)
  return {headers:responseHeaders,arrayBuffer:async()=>{clock.advance(bodyDelay);return new Uint8Array(byteLength).buffer}}
 })})
 t.after(()=>h.mount.remove())
 await flush();h.ready()
 const [name,handler]=[...h.protocols][0]
 const load=(index=0,abort=new AbortController())=>handler({url:name+'://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/14/'+(13936+index%8)+'/'+(7874+Math.floor(index/8))+'?apiVersion=2&tileSize=512&style=light',type:'image'},abort)
 return {h,clock,requested,statuses,load}
}

test('explicit map memory cache reuses only before expiry, preserves observation time and returns copies',async t=>{
 const f=await cacheHarness(t)
 const first=await f.load(),observed=f.statuses.at(-1).updatedAt
 new Uint8Array(first.data)[0]=99
 f.clock.advance(19999)
 const hit=await f.load()
 assert.equal(f.requested.length,1)
 assert.equal(new Uint8Array(hit.data)[0],0)
 assert.equal(f.statuses.at(-1).updatedAt,observed,'a memory-cache hit is not a new provider observation')
 f.clock.advance(1);await f.load()
 assert.equal(f.requested.length,2,'the exact expiry boundary requires another authorized request')
})

for(const [name,headers] of [
 ['missing permission',{'Cache-Control':null}],
 ['no-store',{'Cache-Control':'private, no-store, max-age=20'}],
 ['no-cache',{'Cache-Control':'private, max-age=20, no-cache'}],
 ['duplicate lifetime',{'Cache-Control':'private, max-age=20, max-age=40, must-revalidate'}],
 ['suffix garbage',{'Cache-Control':'private, max-age=20oops, must-revalidate'}],
 ['shared-cache only',{'Cache-Control':'private, s-maxage=20'}],
 ['missing Date',{Date:null}],
 ['invalid Date',{Date:'not a date'}],
 ['future Date',{Date:new Date(cacheEpoch+3600000).toUTCString()}],
 ['invalid Age',{Age:'2, 3'}],
 ['expired Age',{Age:'20'}],
 ['expired Date',{Date:new Date(cacheEpoch-20000).toUTCString()}],
 ['zero lifetime',{'Cache-Control':'private, max-age=0, must-revalidate'}],
 ['huge lifetime',{'Cache-Control':'private, max-age=999999999999999999, must-revalidate'}],
 ['Vary star',{Vary:'*'}],
 ['legacy no-cache restriction',{Pragma:'no-cache'}],
 ['upstream cookie',{'Set-Cookie':'provider=session'}],
])test('explicit map memory cache refuses '+name,async t=>{
 const f=await cacheHarness(t,{headers})
 await f.load();await f.load()
 assert.equal(f.requested.length,2)
})

test('explicit map memory cache deducts Age and both request and body latency',async t=>{
 const f=await cacheHarness(t,{headers:{Age:'5'},headerDelay:7000,bodyDelay:3000})
 await f.load()
 f.clock.advance(4999);await f.load()
 assert.equal(f.requested.length,1)
 f.clock.advance(1);await f.load()
 assert.equal(f.requested.length,2)
})

test('explicit map memory cache caps traffic reuse and uses a monotonic expiry clock',async t=>{
 const f=await cacheHarness(t,{headers:{'Cache-Control':'private, max-age=300, must-revalidate'}})
 await f.load()
 f.clock.advance(44999)
 f.clock.now-=3600000
 await f.load();assert.equal(f.requested.length,1)
 f.clock.tick++
 await f.load();assert.equal(f.requested.length,2,'a wall-clock change must not extend the 45-second bound')
})

test('explicit map memory cache retains its entry and byte limits and stays per map',async t=>{
 const f=await cacheHarness(t)
 for(let index=0;index<33;index++)await f.load(index)
 await f.load(32);assert.equal(f.requested.length,33)
 await f.load(0);assert.equal(f.requested.length,34,'the oldest entry is evicted at 32 entries')
 const atLimit=await cacheHarness(t,{byteLength:256*1024})
 await atLimit.load();await atLimit.load();assert.equal(atLimit.requested.length,1)
 const over=await cacheHarness(t,{byteLength:256*1024+1})
 await over.load();await over.load();assert.equal(over.requested.length,2)
 const other=await cacheHarness(t)
 await other.load();assert.equal(other.requested.length,1,'another map instance never shares cached provider bytes')
})

test('cancelled cache hits and disposed maps never return cached provider bytes',async t=>{
 const f=await cacheHarness(t)
 await f.load()
 const aborted=new AbortController();aborted.abort()
 await assert.rejects(f.load(0,aborted),/Cancelled/)
 f.h.mount.remove()
 await assert.rejects(f.load(),/Cancelled/)
 assert.equal(f.requested.length,1)
})

test('cancellation during body reading rejects without repopulating the memory cache',async t=>{
 let finish,started=0
 const f=await cacheHarness(t,{request:async()=>({headers:new Headers({'Cache-Control':'private, max-age=20, must-revalidate',Date:new Date(cacheEpoch).toUTCString(),Age:'0'}),
  arrayBuffer:()=>new Promise(resolve=>{started++;finish=()=>resolve(new Uint8Array(8).buffer)})})})
 const controller=new AbortController(),pending=f.load(0,controller)
 await flush();assert.equal(started,1)
 controller.abort();finish()
 await assert.rejects(pending,/Cancelled/)
 const next=f.load();await flush();assert.equal(started,2)
 f.h.mount.remove();finish()
 await assert.rejects(next,/Cancelled/)
})

const trafficRoot='https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/'
const trafficStyle={version:8,sources:{
 streets:{type:'raster',tiles:['https://api.tomtom.com/maps/orbis/display/raster/tile/{z}/{x}/{y}']},
 observedFlow:{type:'raster',tiles:[trafficRoot+'{z}/{x}/{y}']},
 places:{type:'geojson',data:{type:'FeatureCollection',features:[]}},
 otherFlow:{type:'raster',tiles:[trafficRoot+'{z}/{x}/{y}?style=light']}
},layers:[{id:'streets',type:'raster',source:'streets'},
 {id:'flow-under-labels',type:'raster',source:'observedFlow',paint:{'raster-opacity':0.6}},
 {id:'places',type:'circle',source:'places'},
 {id:'flow-over-labels',type:'raster',source:'otherFlow',paint:{'raster-opacity':0.8}},
 {id:'flow-extra',type:'raster',source:'observedFlow',paint:{'raster-opacity':0.4}}]}
const trafficResponse=()=>({headers:new Headers({'Cache-Control':'private, max-age=20, must-revalidate',Date:new Date().toUTCString(),Age:'0'}),
 arrayBuffer:async()=>new Uint8Array(8).buffer})
async function trafficHarness(t,{provider='openfreemap',trafficEnabled=true,request,style=trafficStyle,ready=true}={}){
 const requests=[],statuses=[]
 const h=harness({provider,trafficEnabled,trafficOverlay:true,onTrafficState:status=>statuses.push(status),request:async(raw,signal)=>{
  if(raw==='style')return {json:async()=>structuredClone(style)}
  requests.push({raw,signal})
  return request?request(raw,signal,requests.length):trafficResponse()
 }})
 t.after(()=>h.mount.remove());await flush()
 const map=h.maps[0]
 if(ready){h.tile(map,provider==='tomtom'?'streets':'basemap');map.emit('load');h.draw()}
 const [name,handler]=[...h.protocols][0]
 const load=(index=0,abort=new AbortController())=>{
  const raw=trafficRoot+'14/'+(13936+index)+'/7874?apiVersion=2&tileSize=512&style=light'
  return handler({url:name+'://'+(provider==='tomtom'?encodeURIComponent(raw):raw.slice(8)),type:'image'},abort)
 }
 const flowIds=provider==='tomtom'?['observedFlow','otherFlow']:['mw-traffic-flow']
 return {h,map,requests,statuses,load,flowIds,handler,name}
}

for(const provider of ['openfreemap','tomtom'])test('traffic suspension: initial OFF omits traffic sources and rejects queued tiles for '+provider,async t=>{
 const f=await trafficHarness(t,{provider,trafficEnabled:false})
 assert.ok(f.map.getSource(provider==='tomtom'?'streets':'basemap'))
 for(const id of f.flowIds)assert.equal(f.map.getSource(id),undefined)
 await assert.rejects(f.load(),/Cancelled/)
 assert.equal(f.requests.length,0)
 f.h.mount.setTraffic(true)
 for(const id of f.flowIds)assert.ok(f.map.getSource(id))
 assert.equal(f.statuses.at(-1).active,false,'ON awaits a permitted response')
 await f.load();assert.equal(f.requests.length,1);assert.equal(f.statuses.at(-1).active,true)
 assert.equal(f.map.options.maxTileCacheSize,undefined,'this is not a global renderer cache change')
})

for(const provider of ['openfreemap','tomtom'])test('traffic suspension: OFF removes only traffic, blocks cache hits and queued pan loads, then restores ordering for '+provider,async t=>{
 const f=await trafficHarness(t,{provider})
 await f.load()
 const streetId=provider==='tomtom'?'streets':'basemap',streets=f.map.getSource(streetId),route=f.map.getSource('mw-path')
 const order=f.map.getStyle().layers.map(layer=>layer.id),observed=f.statuses.at(-1).updatedAt
 f.h.mount.setTraffic(false);f.h.draw()
 for(const id of f.flowIds)assert.equal(f.map.getSource(id),undefined)
 assert.ok(!f.map.getStyle().layers.some(layer=>f.flowIds.includes(layer.source)))
 assert.equal(f.map.getSource(streetId),streets);assert.equal(f.map.getSource('mw-path'),route)
 await assert.rejects(f.load(),/Cancelled/)
 await assert.rejects(f.load(1),/Cancelled/)
 f.map.emit('idle');f.map.emit('render')
 for(const interval of f.h.intervals.values())interval.callback()
 assert.equal(f.requests.length,1,'neither pan queues nor cache hits send work while OFF')
 assert.equal(f.statuses.at(-1).active,false)
 f.h.mount.setTraffic(true);f.h.mount.setTraffic(true)
 assert.deepEqual(f.map.getStyle().layers.map(layer=>layer.id),order)
 assert.equal(f.statuses.at(-1).active,false,'old decoded tiles do not restore live status')
 await f.load();assert.equal(f.requests.length,1,'an independently permitted byte-cache hit remains allowed after ON')
 assert.equal(f.statuses.at(-1).updatedAt,observed)
 assert.equal(f.statuses.at(-1).active,true)
 const intervals=[...f.h.intervals.values()]
 assert.equal(intervals.length,1);assert.equal(intervals[0].delay,provider==='tomtom'?60000:90000)
 for(const id of f.flowIds)assert.equal(f.map.getSource(id).reloads,0,'restoration does not immediately reload a newly added source twice')
 intervals[0].callback()
 for(const id of f.flowIds)assert.equal(f.map.getSource(id).reloads,1)
})

for(const phase of ['headers','body'])test('traffic suspension: OFF then ON aborts '+phase+' work and rejects late bytes before cache or live state',async t=>{
 let finish
 const f=await trafficHarness(t,{request:async(raw,signal,index)=>{
  if(index>1)return trafficResponse()
  if(phase==='headers')return new Promise(resolve=>{finish=()=>resolve(trafficResponse())})
  return {...trafficResponse(),arrayBuffer:()=>new Promise(resolve=>{finish=()=>resolve(new Uint8Array(8).buffer)})}
 }})
 const pending=f.load();await flush()
 f.h.mount.setTraffic(false)
 assert.equal(f.requests[0].signal.aborted,true)
 f.h.mount.setTraffic(true);finish()
 await assert.rejects(pending,error=>error.name==='AbortError'&&/Cancelled/.test(error.message))
 assert.equal(f.statuses.at(-1).active,false)
 await f.load();assert.equal(f.requests.length,2,'a late body did not refill the cache')
 assert.equal(f.statuses.at(-1).active,true)
})

test('traffic suspension: a late rejected request from the previous ON generation cannot impose a new limit',async t=>{
 let reject
 const f=await trafficHarness(t,{request:async(raw,signal,index)=>index===1?new Promise((_,no)=>{reject=no}):trafficResponse()})
 const pending=f.load();await flush()
 f.h.mount.setTraffic(false);f.h.mount.setTraffic(true)
 reject(Error('429 late response'))
 let cancelled
 await assert.rejects(pending,error=>{cancelled=error;return error.name==='AbortError'})
 f.map.emit('error',{sourceId:'mw-traffic-flow',error:cancelled})
 assert.equal(f.statuses.at(-1).limited,false)
 assert.equal(f.statuses.at(-1).active,false)
 await f.load();assert.equal(f.statuses.at(-1).active,true)
})

for(const provider of ['openfreemap','tomtom'])test('traffic suspension: terminal 429 removes sources, aborts peers and blocks ON, pan and refresh for '+provider,async t=>{
 let finish
 const f=await trafficHarness(t,{provider,request:async(raw,signal,index)=>{
  if(index===2)return new Promise(resolve=>{finish=()=>resolve(trafficResponse())})
  if(index===3)throw Error('429 allowance reached')
  return trafficResponse()
 }})
 await f.load()
 const pending=f.load(1);await flush()
 await assert.rejects(f.load(2),/429/)
 assert.equal(f.requests[1].signal.aborted,true)
 for(const id of f.flowIds)assert.equal(f.map.getSource(id),undefined)
 assert.equal(f.statuses.at(-1).limited,true);assert.equal(f.statuses.at(-1).active,false)
 f.h.mount.setTraffic(false);f.h.mount.setTraffic(true)
 for(const interval of f.h.intervals.values())interval.callback()
 await assert.rejects(f.load(),/Cancelled/)
 await assert.rejects(f.load(3),/Cancelled/)
 finish();await assert.rejects(pending,/Cancelled/)
 f.map.emit('error',{sourceId:f.flowIds[0],error:Error('429 repeated source event')})
 f.map.emit('idle')
 assert.equal(f.requests.length,3,'no follow-up provider calls after the terminal limit')
 assert.equal(f.statuses.at(-1).active,false);assert.equal(f.statuses.at(-1).limited,true)
 for(const id of f.flowIds)assert.equal(f.map.getSource(id),undefined)
 assert.ok(f.map.getSource('mw-path'))
})

test('traffic suspension: a source-wide 429 is terminal without a successful tile',async t=>{
 const f=await trafficHarness(t)
 f.map.emit('error',{sourceId:'mw-traffic-flow',error:Error('429 source allowance reached')})
 f.h.mount.setTraffic(true)
 await assert.rejects(f.load(),/Cancelled/)
 assert.equal(f.requests.length,0);assert.equal(f.map.getSource('mw-traffic-flow'),undefined)
 assert.equal(f.statuses.at(-1).limited,true)
})

test('traffic suspension: dispose aborts pending traffic and late results cannot emit state or restart requests',async t=>{
 let finish
 const f=await trafficHarness(t,{request:async()=>new Promise(resolve=>{finish=()=>resolve(trafficResponse())})})
 const pending=f.load();await flush()
 f.h.mount.remove()
 const count=f.statuses.length
 assert.equal(f.requests[0].signal.aborted,true)
 finish();await assert.rejects(pending,/Cancelled/)
 f.h.mount.setTraffic(true);f.map.emit('error',{sourceId:'mw-traffic-flow',error:Error('429 after disposal')})
 await assert.rejects(f.load(1),/Cancelled/)
 assert.equal(f.requests.length,1);assert.equal(f.statuses.length,count)
 assert.equal(f.h.intervals.size,0);assert.equal(f.h.protocols.size,0)
})

test('traffic suspension: traffic TileJSON source metadata is omitted while OFF and restored without adding URL permissions',async t=>{
 const style=structuredClone(trafficStyle)
 style.sources.otherFlow={type:'raster',url:'https://api.tomtom.com/maps/orbis/traffic/flow/tilejson.json',attribution:'Fixture notice'}
 const f=await trafficHarness(t,{provider:'tomtom',trafficEnabled:false,style})
 assert.equal(f.map.getSource('otherFlow'),undefined)
 assert.equal(f.map.options.style.sources.otherFlow,undefined,'initial source construction cannot request TileJSON while OFF')
 f.h.mount.setTraffic(true)
 assert.equal(f.map.getSource('otherFlow').url,style.sources.otherFlow.url)
 assert.equal(f.map.getSource('otherFlow').attribution,'Fixture notice')
 assert.equal(f.requests.length,0,'this source-lifecycle fixture never calls a provider or changes gateway URL allowlists')
})

test('traffic suspension: OFF before the initial style completes omits flow from the constructed renderer',async t=>{
 let finish
 const h=harness({provider:'tomtom',request:async resource=>{
  assert.equal(resource,'style')
  return new Promise(resolve=>{finish=()=>resolve({json:async()=>structuredClone(trafficStyle)})})
 }})
 t.after(()=>h.mount.remove());await flush()
 h.mount.setTraffic(false);finish();await flush()
 const map=h.maps[0]
 assert.ok(map.options.style.sources.streets)
 assert.equal(map.options.style.sources.observedFlow,undefined)
 assert.equal(map.options.style.sources.otherFlow,undefined)
 h.tile(map,'streets');map.emit('load');h.draw()
 assert.equal(h.stage.dataset.vector,'on')
 h.mount.setTraffic(true)
 assert.ok(map.getSource('observedFlow'));assert.ok(map.getSource('otherFlow'))
})

test('traffic suspension: a cancelled early request cannot fail the basemap through an unscoped renderer error',async t=>{
 let finish
 const f=await trafficHarness(t,{provider:'tomtom',ready:false,request:async()=>new Promise(resolve=>{finish=()=>resolve(trafficResponse())})})
 const pending=f.load();await flush()
 f.h.mount.setTraffic(false);f.h.mount.setTraffic(true);finish()
 let cancelled
 await assert.rejects(pending,error=>{cancelled=error;return error.name==='AbortError'})
 f.map.emit('error',{error:cancelled})
 assert.equal(f.map.removeCalls,0)
 f.h.tile(f.map,'streets');f.map.emit('load');f.h.draw()
 assert.equal(f.h.stage.dataset.vector,'on')
})
