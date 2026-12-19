// Leaflet keeps the gestures and fallback. MapLibre owns the visible camera,
// road geometry and markers while the authenticated vector layer is healthy.
window.mwVectorMap = (() => {
 const base='/maplibre-5.24.2/'
 let loader,serial=0
 function renderer(){
  if(!loader)loader=new Promise((resolve,reject)=>{
   const css=document.createElement('link'),script=document.createElement('script')
   css.rel='stylesheet';css.href=base+'maplibre-gl.css'
   script.src=base+'maplibre-gl-csp.js'
   script.onload=()=>{window.maplibregl.setWorkerUrl(base+'maplibre-gl-csp-worker.js');resolve(window.maplibregl)}
   script.onerror=reject
   document.head.append(css,script)
  }).catch(error=>{loader=null;throw error})
  return loader
 }
 const lngLat=p=>[p[1],p[0]]
 const colors=['#687283','#ffca24','#ff8026','#f32b43','#a71031']
 function geometry(s){
  const features=[]
  function segment(points,color,kind){
   if(!points.length)return
   features.push({type:'Feature',properties:{color,kind},geometry:points.length===1?
    {type:'Point',coordinates:lngLat(points[0])}:{type:'LineString',coordinates:points.map(lngLat)}})
  }
  segment(s.points,s.weak?'#8492a2':s.state==='clear'?'#c0f635':'#219aff','route')
  for(const section of s.trafficSections)segment(section.points,colors[section.magnitude],'incident')
  return {type:'FeatureCollection',features}
 }
 return function mount(stage,leaflet,tiles,request){
  const host=document.createElement('div'),credit=document.createElement('span')
  host.className='mw-vector';host.setAttribute('aria-hidden','true')
  credit.className='mw-vector-credit'
  stage.append(host,credit)
  const protocol='mwtrip'+(++serial),controller=new AbortController(),flow=[]
  // POST resources cannot use browser HTTP caching. Only reuse in this mount.
  const recent=new Map()
  let gl,map,s,removed=false,ready=false,raf,timer,seenBase=false,seenFlow=false,failedFlow=false
  let markers=[],lastGeometry='',lastCamera=''
  const timeout=setTimeout(remove,18000)
  const resize=new ResizeObserver(()=>{map?.resize();schedule()})
  function remove(){
   if(removed)return
   removed=true;clearTimeout(timeout);clearInterval(timer);cancelAnimationFrame(raf)
   recent.clear();controller.abort();resize.disconnect();leaflet.off('move zoom resize',schedule)
   map?.remove();gl?.removeProtocol(protocol)
   host.remove();credit.remove();delete stage.dataset.vector
   if(!leaflet.hasLayer(tiles))tiles.addTo(leaflet)
  }
  function schedule(){
   if(!removed&&map&&s&&!raf)raf=requestAnimationFrame(draw)
  }
  function draw(){
   raf=0
   const c=leaflet.getCenter(),drive=s.drive&&s.position
   const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
   const near=s.distance!=null&&s.distance<100
   const camera={center:drive?lngLat(s.position):[c.lng,c.lat],
    zoom:drive?(near?17.5:s.speed>55?16.2:16.95):leaflet.getZoom()-1,
    pitch:drive&&!reduced?(near?43:56):0,bearing:drive?s.angle:0,
    padding:{top:drive?Math.round(host.clientHeight*.36):0,bottom:0,left:0,right:0}}
   const key=JSON.stringify(camera)
   if(key!==lastCamera){
    if(ready&&drive&&!reduced&&lastCamera)map.easeTo({...camera,duration:430})
    else map.jumpTo(camera)
    lastCamera=key
   }
   if(!ready)return
   const data=geometry(s),signature=JSON.stringify(data)
   if(signature!==lastGeometry){map.getSource('mw-path').setData(data);lastGeometry=signature}
   ;[s.start,s.end,s.position].forEach((p,i)=>{
    const marker=markers[i]
    if(!p){marker.remove();return}
    marker.setLngLat(lngLat(p))
    if(!marker.getElement().isConnected)marker.addTo(map)
    if(i===2){
     marker.setRotation(s.heading??(drive?s.angle:0))
     marker.getElement().classList.toggle('unknown',s.heading==null&&!drive)
    }
   })
  }
  const paints=new Map()
  function flowVisibility(visible){
   // Keep sources active during a refresh. Hiding all layers with layout
   // visibility would also stop MapLibre from requesting replacement tiles.
   for(const layer of map.getStyle().layers)
    if(flow.some(([id])=>id===layer.source)){
     const props=layer.type==='symbol'?['text-opacity','icon-opacity']:[layer.type+'-opacity']
     for(const prop of props){
      const key=layer.id+':'+prop
      if(!paints.has(key))paints.set(key,map.getPaintProperty(layer.id,prop)??1)
      map.setPaintProperty(layer.id,prop,visible?paints.get(key):0)
     }
    }
   credit.textContent='© TomTom · '+(visible?'Traffic flow':'Flow unavailable')
  }
  async function init(){
   const [lib,response]=await Promise.all([renderer(),request('style',controller.signal)])
   const style=await response.json()
   if(removed)return
   gl=lib
   for(const [id,source] of Object.entries(style.sources)){
    if(!source.tiles?.length)continue
    source.bounds=[126.09,6.84,126.39,7.05]
    if(source.tiles.some(url=>url.includes('/traffic/')))flow.push([id,source.tiles.slice()])
   }
   gl.addProtocol(protocol,async({url,type},abort)=>{
    const raw=decodeURIComponent(url.split('://')[1])
    const traffic=raw.includes('/traffic/')
    try{
     const key=type+'|'+raw,hit=recent.get(key)
     if(hit&&Date.now()<hit.until)return {data:hit.data.slice(0)}
     recent.delete(key)
     const res=await request(raw,AbortSignal.any([abort.signal,controller.signal]))
     const data=type==='json'?await res.json():await res.arrayBuffer()
     if(res.headers.get('X-MW-Map-Resource')==='map')seenBase=true
     const seconds=Number(res.headers.get('Cache-Control')?.match(/max-age=(\d+)/i)?.[1])
     if(!removed&&seconds>0&&data instanceof ArrayBuffer&&data.byteLength<=256*1024){
      if(recent.size>=32)recent.delete(recent.keys().next().value)
      recent.set(key,{data:data.slice(0),until:Date.now()+1000*Math.min(seconds,traffic?45:300)})
     }
     if(traffic)seenFlow=true
     return {data}
    }catch(error){
     if(!abort.signal.aborted&&!removed){
      if(traffic){failedFlow=true;if(ready)flowVisibility(false)}
      else if(!raw.includes('/assets/'))queueMicrotask(remove)
     }
     throw error
    }
   })
   map=new gl.Map({container:host,style,interactive:false,attributionControl:false,fadeDuration:0,
    center:[leaflet.getCenter().lng,leaflet.getCenter().lat],zoom:leaflet.getZoom()-1,
    renderWorldCopies:false,transformRequest:url=>({url:protocol+'://'+encodeURIComponent(url)})})
   map.on('webglcontextlost',remove)
   map.once('load',()=>{
    if(removed||!seenBase)return remove()
    clearTimeout(timeout)
    map.addSource('mw-path',{type:'geojson',data:geometry(s)})
    for(const [id,color,width] of [['outline','#142b49',13],['line',['get','color'],8]]){
     map.addLayer({id:'mw-'+id,type:'line',source:'mw-path',filter:['==','$type','LineString'],
      layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':color,'line-width':width}})
    }
    map.addLayer({id:'mw-incident',type:'circle',source:'mw-path',filter:['==','$type','Point'],
     paint:{'circle-color':['get','color'],'circle-radius':7,'circle-stroke-width':2,'circle-stroke-color':'white'}})
    markers=['A','B',''].map((label,i)=>{
     const element=document.createElement('div')
     element.className='mw-vector-pin pin-'+i;element.textContent=label
     return new gl.Marker({element,rotationAlignment:i===2?'map':'viewport',pitchAlignment:'viewport'})
    })
    ready=true;stage.dataset.vector='on';leaflet.removeLayer(tiles)
    flowVisibility(seenFlow&&!failedFlow)
    schedule()
    // Drop old traffic before refreshing. Never show expired colors offline.
    timer=setInterval(()=>{
     flowVisibility(false)
     if(document.hidden||!navigator.onLine||!flow.length||failedFlow)return
     seenFlow=false
     for(const [id,urls] of flow)map.getSource(id).setTiles(urls)
     map.once('idle',()=>{if(!removed&&seenFlow&&!failedFlow)flowVisibility(true)})
    },60000)
   })
   resize.observe(host);leaflet.on('move zoom resize',schedule);schedule()
  }
  init().catch(remove)
  return {remove,update(state){s=state;if(s.offline)remove();else schedule()}}
 }
})()
