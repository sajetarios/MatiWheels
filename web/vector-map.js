// Leaflet keeps gestures and offline fallback. MapLibre owns the native 3D WebGL
// camera, extruded buildings, road geometry and directional marker while healthy.
// Mati PMTiles (R2 or static extract), then OpenFreeMap Liberty, then local SVG streets.
// Optional provider: TomTom proxy when explicitly enabled via server config.
window.mwVectorMap = (() => {
 const base='/maplibre-5.24.2/'
 const defaultStyle='https://tiles.openfreemap.org/styles/liberty'
 let loader,serial=0
 function renderer(){
  if(!loader)loader=new Promise((resolve,reject)=>{
   const css=document.createElement('link'),script=document.createElement('script')
   css.rel='stylesheet';css.href=base+'maplibre-gl.css'
   script.src=base+'maplibre-gl-csp.js'
   const fail=error=>{css.remove();script.remove();reject(error)}
   script.onload=()=>{
    try{
     if(typeof window.maplibregl?.Map!=='function')throw Error('Map renderer unavailable')
     window.maplibregl.setWorkerUrl(base+'maplibre-gl-csp-worker.js');resolve(window.maplibregl)
    }catch(error){fail(error)}
   }
   script.onerror=()=>fail(Error('Map renderer could not load'))
   document.head.append(css,script)
  }).catch(error=>{loader=null;throw error})
  return loader
 }
 const lngLat=p=>[p[1],p[0]]
 // 0: unavailable (gray), 1: moderate (yellow), 2: slow (orange), 3: heavy (red), 4: severe/closure (dark red)
 const colors=['#64748b','#eab308','#f97316','#ff3048','#991b1b']
 const flowTileRoot='https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/'
 const flowTileQuery='?apiVersion=2&tileSize=512&style=light'
 const cacheClock=()=>typeof performance==='object'&&typeof performance.now==='function'?performance.now():NaN
 function tileCacheLifetime(headers,started,received,receivedAt,completed,traffic){
  // Accept only the gateway's explicit private-cache response format. An old
  // gateway or an unrecognized/malformed policy is usable once, without reuse.
  const match=headers?.get?.('Cache-Control')?.match(/^private, max-age=(\d+), must-revalidate(?:, no-transform)?$/i)
  if(!match)return 0
  const maxAge=Number(match[1]),rawAge=headers.get('Age'),age=rawAge===null?0:/^\d+$/.test(rawAge)?Number(rawAge):NaN
  const dateText=headers.get('Date'),date=Date.parse(dateText||'')
  const vary=(headers.get('Vary')||'').toLowerCase().split(',').map(value=>value.trim())
  if(!Number.isSafeInteger(maxAge)||maxAge<=0||maxAge>2147483647||!Number.isSafeInteger(age)||age<0||age>2147483647||
   !Number.isFinite(date)||new Date(date).toUTCString()!==dateText||date>receivedAt+1000||
   ![started,received,receivedAt,completed].every(Number.isFinite)||received<started||completed<received||
   headers.get('Set-Cookie')!==null||/(?:^|,)\s*no-cache\b/i.test(headers.get('Pragma')||'')||
   vary.some(value=>value&&!['accept-encoding','accept-language','authorization','cookie'].includes(value)))return 0
  const ageMs=Math.max(Math.max(0,receivedAt-date),age*1000+received-started)+completed-received
  return Math.max(0,Math.min(traffic?45000:300000,maxAge*1000-ageMs))
 }
 function shortestAngle(from,to){
  const a=((from%360)+360)%360,b=((to%360)+360)%360
  let d=b-a
  if(d>180)d-=360
  if(d<-180)d+=360
  return a+d
 }
 function approxDistM(a,b){
  return Math.hypot((b[0]-a[0])*111195,(b[1]-a[1])*111195*Math.cos(a[0]*Math.PI/180))
 }
 function geometry(s){
  const features=[]
  function segment(points,color,kind){
   if(!points||!points.length)return
   features.push({type:'Feature',properties:{color,kind},geometry:points.length===1?
    {type:'Point',coordinates:lngLat(points[0])}:{type:'LineString',coordinates:points.map(lngLat)}})
  }
  for(const alt of (s.alternatives||[])){
   if(alt?.points?.length>=2)segment(alt.points,'#94a3b8','alt')
  }
  if(s.passedPoints?.length>=2)segment(s.passedPoints,'#5b6675','passed')
  const showTraffic=s.trafficEnabled!==false
  // A route-wide clear/zero-delay summary does not establish road-level flow.
  // Keep the navigation path neutral; only provider road data colors traffic.
  segment(s.points,s.weak?'#8492a2':'#219aff','route')
  if(showTraffic){
   for(const section of (s.trafficSections||[]))segment(section.points,colors[section.magnitude]||colors[0],'incident')
  }
  return {type:'FeatureCollection',features}
 }
 // A failed TomTom style/sprite must not prevent TomTom road display.
 function streetStyle(){
  const root='https://api.tomtom.com/maps/orbis/'
  const source=(path,style,maxzoom)=>({type:'raster',tileSize:512,maxzoom,
   tiles:[root+path+'/raster/tile/{z}/{x}/{y}?apiVersion=2&tileSize=512&style='+style]})
  return {version:8,sources:{streets:source('display','street-light',18),traffic:source('traffic/flow','light',16)},
   layers:[{id:'streets',type:'raster',source:'streets'},{id:'traffic',type:'raster',source:'traffic'}]}
 }
 function add3DBuildings(map,reduced){
  if(reduced)return
  try{
   const style=map.getStyle()
   if(!style?.layers||map.getLayer('mw-3d-buildings'))return
   const sourceEntry=Object.entries(style.sources||{}).find(([,src])=>src?.type==='vector')
   if(!sourceEntry)return
   const [sourceId]=sourceEntry
   const labelLayer=style.layers.find(l=>l.type==='symbol'&&l.layout?.['text-field'])?.id
   const hasBuildingLayer=style.layers.some(l=>l['source-layer']==='building')
   if(!hasBuildingLayer)return
   map.addLayer({
    id:'mw-3d-buildings',source:sourceId,'source-layer':'building',type:'fill-extrusion',minzoom:14.5,
    filter:['!=',['get','hide_3d'],true],
    paint:{
     'fill-extrusion-color':['interpolate',['linear'],['zoom'],14.5,'#2c333d',17,'#3c4654'],
     'fill-extrusion-height':['coalesce',['get','render_height'],['get','height'],8],
     'fill-extrusion-base':['coalesce',['get','render_min_height'],['get','min_height'],0],
     'fill-extrusion-opacity':0.78
    }
   },labelLayer)
  }catch{}
 }
 function matiStyle(archive){
  const root=window.location.origin+(archive==='r2'?'/api/mati':'/mati')
  const layer=(id,type,sourceLayer,paint,layout={})=>({id,type,source:'mati','source-layer':sourceLayer,paint,layout})
  const labels={'text-color':'#233a52','text-halo-color':'#fff','text-halo-width':1.5}
  const name={'text-field':['get','name'],'text-font':['Noto Sans Regular'],'text-size':12}
  const width=['interpolate',['linear'],['zoom'],10,1,14,3,18,18]
  return {version:8,
   sources:{mati:{type:'vector',tiles:[root+'/{z}/{x}/{y}.pbf'],bounds:[126.09,6.84,126.39,7.05],minzoom:10,maxzoom:14}},
   layers:[
    {id:'land',type:'background',paint:{'background-color':'#f7f6f1'}},
    layer('green','fill','landcover',{'fill-color':'#d5e8cd'}),
    layer('water','fill','water',{'fill-color':'#a5d8ee'}),
    layer('river','line','waterway',{'line-color':'#91cbe4','line-width':2}),
    layer('buildings','fill','building',{'fill-color':'#e0dcd4'}),
    layer('casing','line','transportation',{'line-color':'#a1aebb','line-width':width,'line-gap-width':1}),
    layer('roads','line','transportation',{'line-width':width,'line-color':['match',['get','class'],
     ['primary','secondary','trunk','motorway'],'#ffcc76',['path','track'],'#c8bfa8','#ffffff']}),
    layer('streets','symbol','transportation_name',labels,{...name,'symbol-placement':'line'}),
    layer('places','symbol','place',labels,{...name,'text-size':14})
   ]}
 }
 function allowedDirectStyle(raw){
  if(typeof raw!=='string')return defaultStyle
  try{
   const u=new URL(raw)
   if(u.protocol==='https:'&&/^(?:tiles\.openfreemap\.org|[a-z0-9-]+\.r2\.dev|[a-z0-9.-]+\.matiwheels\.ph)$/i.test(u.hostname))
    return u.href
  }catch{}
  return defaultStyle
 }
 return function mount(stage,leaflet,tiles,request,options={}){
  const isTomTom=typeof request==='function'&&(!options?.provider||options.provider==='tomtom')
  const hybridTraffic=!isTomTom&&options?.trafficOverlay===true&&typeof request==='function'
  const styleUrl=allowedDirectStyle(options?.styleUrl||window.MW_MAP_STYLE_URL)
  const status=document.createElement('button')
  status.type='button';status.className='mw-map-health'
  const dimToggle=document.createElement('button')
  dimToggle.type='button';dimToggle.className='mw-dim-toggle'
  dimToggle.textContent='3D';dimToggle.setAttribute('aria-pressed','true')
  dimToggle.title='Toggle 3D driving tilt / 2D overview'
  let prefer3D=true,trafficVisible=options?.trafficEnabled!==false,themeMode=stage.dataset.navTheme||'day'
  if(!options.preview)stage.append(status,dimToggle)
  let attempt,state,disposed=false
  dimToggle.onclick=()=>{
   prefer3D=!prefer3D
   dimToggle.textContent=prefer3D?'3D':'2D'
   dimToggle.setAttribute('aria-pressed',String(prefer3D))
   attempt?.set3D?.(prefer3D)
  }
  function start(raster,archive=isTomTom?null:options.archive){
   if(disposed)return
   attempt?.remove()
   status.disabled=true;status.hidden=false
   status.textContent=isTomTom?(raster?'Loading TomTom streets…':'Loading TomTom…'):'Loading 3D map…'
   attempt=render(stage,leaflet,tiles,request,isTomTom,hybridTraffic,archive?matiStyle(archive):styleUrl,raster,prefer3D,trafficVisible,options.preview,options.onTrafficState,()=>{status.hidden=true},reason=>{
    if(disposed)return
    if(archive&&reason!=='device')return start(false,null)
    if(isTomTom&&!raster&&reason!=='limit'&&reason!=='device')return start(true)
    status.hidden=false;status.disabled=reason==='limit'
    status.textContent=reason==='limit'?'Street map · Limit reached':reason==='device'?'Street map · 3D unavailable · Retry':isTomTom?'Street map · Retry TomTom':'Street map · Retry 3D'
   })
   if(state)attempt.update(state)
  }
  status.onclick=()=>start(false)
  start(false)
  return {
   update(value){state=value;attempt.update(value)},
   setTraffic(next){trafficVisible=!!next;attempt?.setTraffic?.(trafficVisible)},
   setTheme(mode){themeMode=mode==='night'?'night':'day';stage.dataset.navTheme=themeMode},
   remove(){disposed=true;attempt.remove();status.remove();dimToggle.remove()}
  }
 }
 function render(stage,leaflet,tiles,request,isTomTom,hybridTraffic,styleUrl,raster,initial3D,initialTraffic,preview,onTrafficState,onReady,onFailure){
  const host=document.createElement('div'),credit=document.createElement('span')
  host.className='mw-vector';host.setAttribute('aria-hidden','true')
  credit.className='mw-vector-credit'
  if(preview){
   // Stay below Leaflet's interactive marker panes during pickup selection.
   host.className='mw-booking-map'
   preview.prepend(host)
  }else stage.append(host,credit)
  const protocol=(isTomTom?'mwtrip':'mwflow')+(++serial),controller=new AbortController(),flow=[]
  const recent=new Map(),baseTiles=new Set(),flowSources=new Map()
  let flowLayers=[],flowGeneration=0,flowController=new AbortController(),detachingFlow=false
  let gl,map,s,removed=false,ready=false,loaded=false,activating=false,raf,markerRaf,timer,contentTimeout,lastContentCheck=0,seenFlow=false,failedFlow=false,lastFlowAt=0
  const mapListeners=[]
  let renderedState,markers=[],lastGeometry='',lastCamera='',smoothBearing=0,use3D=initial3D,trafficVisible=initialTraffic,markerPos=null,markerAngle=0,lastMarkerAt=0
  let partial=false,limited=false
  const tileFailures=new WeakSet()
  function flowError(error){
   if(removed||!trafficVisible||limited||error?.name==='AbortError')return
   if(/429/.test(error?.message)){limited=true;suspendFlow();return}
   partial=seenFlow
   failedFlow=!seenFlow
   if(ready)flowVisibility(seenFlow)
   else notifyTraffic()
  }
  function notifyTraffic(){
   if(typeof onTrafficState!=='function')return
   onTrafficState({available:seenFlow&&!failedFlow,active:trafficVisible&&seenFlow&&!failedFlow,updatedAt:lastFlowAt||null,error:failedFlow,partial,limited,enabled:trafficVisible})
  }
  function fail(error){
   if(removed)return
   remove()
   onFailure(/429/.test(error?.message)?'limit':/webgl/i.test(error?.message)?'device':'unavailable')
  }
  const timeout=setTimeout(fail,raster?16000:11000)
  let resizeRaf=0
  const resize=new ResizeObserver(()=>{
   if(removed||resizeRaf)return
   resizeRaf=requestAnimationFrame(()=>{resizeRaf=0;if(!removed){map?.resize();schedule()}})
  })
  function remove(){
   if(removed)return
   removed=true;ready=false;clearTimeout(timeout);clearTimeout(contentTimeout);clearInterval(timer);cancelAnimationFrame(raf);cancelAnimationFrame(markerRaf);cancelAnimationFrame(resizeRaf)
   flowGeneration++;flowController.abort()
   recent.clear();baseTiles.clear();controller.abort();resize.disconnect();leaflet.off('move zoom resize',onViewChange)
   document.removeEventListener?.('visibilitychange',visibility)
   for(const [event,handler] of mapListeners)map?.off?.(event,handler)
   mapListeners.length=0
   for(const marker of markers)marker.remove()
   markers=[]
   try{map?.remove()}catch{}
   if(isTomTom||hybridTraffic)try{gl?.removeProtocol(protocol)}catch{}
   host.remove();credit.remove();delete stage.dataset.vector;delete stage.dataset.provider
   if(!leaflet.hasLayer(tiles))tiles.addTo(leaflet)
  }
  // A Leaflet gesture moves the pins immediately. MapLibre paints later,
  // sometimes several frames later on mobile. Keep the last painted canvas
  // registered to Leaflet until the next WebGL frame actually replaces it.
  let painted=null
  function alignPreview(){
   if(!painted||removed)return
   const {canvas,center,zoom,width,height}=painted
   const point=leaflet.latLngToContainerPoint(center)
   const scale=leaflet.getZoomScale(leaflet.getZoom(),zoom)
   const x=point.x-width*scale/2,y=point.y-height*scale/2
   canvas.style.transformOrigin='0 0'
   canvas.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+scale+')'
  }
  function onViewChange(){
   if(preview)alignPreview()
   schedule()
  }
  function schedule(){
   if(!removed&&map&&s&&!raf)raf=requestAnimationFrame(draw)
  }
  function animateVehicleMarker(marker,targetPos,targetRot,reduced){
   cancelAnimationFrame(markerRaf);markerRaf=0
   const hasPerf=typeof performance!=='undefined'&&typeof performance.now==='function'
   const nowTs=hasPerf?performance.now():Date.now()
   const cadence=lastMarkerAt>0?Math.max(220,Math.min(900,nowTs-lastMarkerAt)):260
   lastMarkerAt=nowTs
   if(!markerPos||reduced||!hasPerf){
    markerPos=targetPos.slice();markerAngle=targetRot
    marker.setLngLat(lngLat(targetPos));marker.setRotation(targetRot)
    return
   }
   const dist=approxDistM(markerPos,targetPos)
   if(dist>150||dist<.5){
    markerPos=targetPos.slice();markerAngle=targetRot
    marker.setLngLat(lngLat(targetPos));marker.setRotation(targetRot)
    return
   }
   const startPos=markerPos.slice(),startRot=markerAngle,endRot=shortestAngle(startRot,targetRot),startTime=nowTs,dur=Math.round(cadence*.85)
   function step(now){
    if(removed){markerRaf=0;return}
    const t=Math.max(0,Math.min(1,(now-startTime)/dur))
    const ease=1-(1-t)*(1-t)
    markerPos=[startPos[0]+(targetPos[0]-startPos[0])*ease,startPos[1]+(targetPos[1]-startPos[1])*ease]
    markerAngle=startRot+(endRot-startRot)*ease
    marker.setLngLat(lngLat(markerPos));marker.setRotation(markerAngle)
    if(t<1)markerRaf=requestAnimationFrame(step)
    else markerRaf=0
   }
   markerRaf=requestAnimationFrame(step)
  }
  function draw(){
   raf=0
   if(removed||!map||!s)return
   const c=leaflet.getCenter(),drive=!!(s.drive&&s.position)
   // Fall back to the existing OpenFreeMap style beyond the local archive.
   const focus=drive?s.position:[c.lat,c.lng]
   if(!isTomTom && typeof styleUrl==='object' && (leaflet.getZoom()<11 ||
      focus[0]<6.85 || focus[0]>7.04 || focus[1]<126.10 || focus[1]>126.38)) {
    fail(Error('Outside local archive'));return
   }
   const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
   const turnDist=Number.isFinite(s.distance)?s.distance:Infinity
   const turnFactor=turnDist<180?Math.max(0,Math.min(1,(180-turnDist)/140)):0
   const speedKmh=Number.isFinite(s.speed)?s.speed:0
   const speedFactor=Math.max(0,Math.min(1,(speedKmh-12)/53))
   const targetBearing=drive?((speedKmh<5.4&&smoothBearing!==0&&s.heading==null)?smoothBearing:s.angle):0
   smoothBearing=drive?shortestAngle(smoothBearing,targetBearing):0
   const speedZoom=17.6-speedFactor*1.55
   const driveZoom=Math.round(Math.max(speedZoom,16.95+turnFactor*.75)*100)/100
   const pitch=drive&&use3D&&!reduced?Math.round(60-turnFactor*16):0
   const camera={center:drive?lngLat(s.position):[c.lng,c.lat],
    zoom:drive?driveZoom:Math.max(7,leaflet.getZoom()-1),
    pitch,bearing:drive?smoothBearing:0,
    padding:{top:drive?Math.round(host.clientHeight*.36):0,bottom:0,left:0,right:0}}
   const key=JSON.stringify(camera)
   if(key!==lastCamera){
    if(ready&&drive&&!reduced&&lastCamera)map.easeTo({...camera,duration:180})
    else map.jumpTo(camera)
    lastCamera=key
   }
   if(!ready||preview||renderedState===s)return
   renderedState=s
   const data=geometry(s),signature=JSON.stringify(data)
   if(signature!==lastGeometry){map.getSource('mw-path').setData(data);lastGeometry=signature}
   ;[s.start,s.end,s.position].forEach((p,i)=>{
    const marker=markers[i]
    if(!p){if(i===2)markerPos=null;marker.remove();return}
    if(i===2){
     const rot=s.heading??(drive?smoothBearing:0)
     animateVehicleMarker(marker,p,rot,reduced)
     marker.getElement().classList.toggle('unknown',s.heading==null&&!drive)
    }else{
     marker.setLngLat(lngLat(p))
    }
    if(!marker.getElement().isConnected)marker.addTo(map)
   })
  }
  const paints=new Map()
  function baseSource(id){
   if(!id||id==='mw-path'||id==='mw-traffic-flow'||flow.some(([sourceId])=>sourceId===id))return false
   const source=map?.getStyle()?.sources?.[id]
   return source?.type==='vector'||source?.type==='raster'
  }
  function baseContent(){
   const style=map.getStyle()
   if([...baseTiles].some(id=>style.sources[id]?.type==='raster'))return true
   const layers=style.layers.filter(layer=>baseTiles.has(layer.source)&&style.sources[layer.source]?.type==='vector').map(layer=>layer.id)
   return layers.length>0&&map.queryRenderedFeatures({layers}).length>0
  }
  function checkContent(force=false){
   if(removed||!ready)return
   if(document.hidden){clearTimeout(contentTimeout);contentTimeout=undefined;return}
   // Missing vector tiles can settle without an error. Give new views time to
   // load, but do not postpone recovery on every GPS update or animation frame.
   if(!force&&Date.now()-lastContentCheck<1000)return
   lastContentCheck=Date.now()
   try{
    const healthy=baseContent()
    if(removed)return
    if(healthy){clearTimeout(contentTimeout);contentTimeout=undefined;return}
    if(contentTimeout!=null)return
    contentTimeout=setTimeout(()=>{
     contentTimeout=undefined
     if(removed||!ready||document.hidden)return
     try{if(!baseContent())fail(Error('Basemap content unavailable'))}catch(error){fail(error)}
    },11000)
   }catch(error){fail(error)}
  }
  function visibility(){checkContent(true)}
  function listen(event,handler){map.on(event,handler);mapListeners.push([event,handler])}
  const copyFlow=value=>JSON.parse(JSON.stringify(value))
  function rememberFlow(style){
   if(!style)return
   const ids=new Set(flow.map(([id])=>id))
   for(const id of ids)if(style.sources[id])flowSources.set(id,copyFlow(style.sources[id]))
   const layers=[]
   let before
   for(let i=style.layers.length-1;i>=0;i--){
    const layer=style.layers[i]
    if(ids.has(layer.source))layers.unshift({layer:copyFlow(layer),before})
    else before=layer.id
   }
   if(layers.length)flowLayers=layers
  }
  function detachFlow(){
   const style=map?.getStyle()
   if(!style||detachingFlow)return
   detachingFlow=true
   try{
    rememberFlow(style)
    // Removing the source unloads its decoded in-view and offscreen tiles.
    // Opacity alone leaves it active, so panning would still fetch traffic.
    for(const {layer} of flowLayers)if(map.getLayer(layer.id))map.removeLayer(layer.id)
    for(const [id] of flow)if(map.getSource(id))map.removeSource(id)
   }finally{detachingFlow=false}
  }
  function suspendFlow(){
   flowGeneration++;flowController.abort();flowController=new AbortController()
   seenFlow=false;partial=false;failedFlow=limited
   detachFlow()
   if(map?.getStyle())flowVisibility(false)
   else notifyTraffic()
  }
  function restoreFlow(){
   if(removed||!trafficVisible||limited||!map?.getStyle())return false
   let restored=false
   for(const [id,spec] of flowSources)if(!map.getSource(id)){map.addSource(id,copyFlow(spec));restored=true}
   for(const {layer,before} of flowLayers)if(!map.getLayer(layer.id)){
    const anchor=before&&map.getLayer(before)?before:['mw-city-mask','mw-alt','mw-passed'].find(id=>map.getLayer(id))
    map.addLayer(copyFlow(layer),anchor);restored=true
   }
   if(restored)failedFlow=false
   return restored
  }
  function refreshFlow(){
   for(const [id,urls] of flow){
    if(removed||!trafficVisible||limited)return
    const source=map.getSource(id)
    if(urls?.length)source?.setTiles?.(urls)
    else if(flowSources.get(id)?.url)source?.setUrl?.(flowSources.get(id).url)
   }
  }
  function flowVisibility(visible){
   if(removed)return
   const show=!!visible&&trafficVisible&&!limited
   for(const layer of map.getStyle().layers)
    if(flow.some(([id])=>id===layer.source)){
     const props=layer.type==='symbol'?['text-opacity','icon-opacity']:[layer.type+'-opacity']
     for(const prop of props){
      const key=layer.id+':'+prop
      if(!paints.has(key))paints.set(key,map.getPaintProperty(layer.id,prop)??(layer.id==='mw-traffic-flow-layer'?0.88:1))
      map.setPaintProperty(layer.id,prop,show?paints.get(key):0)
      if(removed)return
     }
    }
   credit.textContent=isTomTom?('© TomTom · '+(show?'Traffic flow':trafficVisible?'Flow unavailable':'Traffic off'))
    :'OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors'+(hybridTraffic&&show?' · Traffic © TomTom':'')
   notifyTraffic()
  }
  function installHybridFlow(){
   if(removed||limited||!hybridTraffic||!trafficVisible||map.getSource('mw-traffic-flow'))return
   const tileTemplate=protocol+'://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}'+flowTileQuery
   map.addSource('mw-traffic-flow',{type:'raster',tileSize:512,minzoom:10,maxzoom:16,
    bounds:[125.97,6.18,126.51,7.20],tiles:[tileTemplate]})
   if(removed)return
   const beforeLayer=map.getLayer('mw-city-mask')?'mw-city-mask':map.getLayer('mw-alt')?'mw-alt':map.getLayer('mw-passed')?'mw-passed':undefined
   paints.set('mw-traffic-flow-layer:raster-opacity',0.88)
   map.addLayer({id:'mw-traffic-flow-layer',type:'raster',source:'mw-traffic-flow',paint:{'raster-opacity':seenFlow&&!failedFlow?0.88:0}},beforeLayer)
   if(!flow.some(([id])=>id==='mw-traffic-flow'))flow.push(['mw-traffic-flow',[tileTemplate]])
   rememberFlow(map.getStyle())
  }
  async function fetchProxiedTile(raw,type,abort){
   const traffic=raw.includes('/traffic/')
   const generation=flowGeneration,trafficSignal=flowController.signal
   const cancelled=()=>removed||abort.signal.aborted||controller.signal.aborted||
    (traffic&&(!trafficVisible||limited||generation!==flowGeneration||trafficSignal.aborted))
   const cancellation=()=>Object.assign(Error('Cancelled'),{name:'AbortError'})
   if(cancelled())throw cancellation()
   const key=type+'|'+raw,hit=recent.get(key)
   if(hit&&cacheClock()<hit.until){
    if(traffic){
     partial=partial||failedFlow;seenFlow=true;failedFlow=false;lastFlowAt=Math.max(lastFlowAt,hit.at||Date.now())
     if(ready&&!removed)flowVisibility(trafficVisible)
     else notifyTraffic()
    }
    if(cancelled())throw cancellation()
    return {data:hit.data.slice(0)}
   }
   recent.delete(key)
   const combined=new AbortController()
   const cancel=()=>combined.abort()
   const signals=[abort.signal,controller.signal,...(traffic?[trafficSignal]:[])]
   for(const signal of signals)signal.addEventListener('abort',cancel,{once:true})
   const started=cacheClock()
   try{
    if(cancelled())throw cancellation()
    const res=await request(raw,combined.signal),received=cacheClock(),receivedAt=Date.now()
    if(cancelled())throw cancellation()
    const data=type==='json'?await res.json():await res.arrayBuffer()
    if(cancelled())throw cancellation()
    const completed=cacheClock(),now=Date.now()
    const remaining=tileCacheLifetime(res.headers,started,received,receivedAt,completed,traffic)
    // This governs only our per-map byte cache. MapLibre's own rendered/offscreen
    // tile retention is separate; do not interpret this as complete cache or license compliance.
    if(remaining>0&&data instanceof ArrayBuffer&&data.byteLength<=256*1024){
     if(recent.size>=32)recent.delete(recent.keys().next().value)
     recent.set(key,{data:data.slice(0),at:now,until:completed+remaining})
    }
    if(traffic){
     partial=partial||failedFlow;seenFlow=true;failedFlow=false;lastFlowAt=now
     if(ready&&!removed)flowVisibility(trafficVisible)
     else notifyTraffic()
    }
    if(cancelled())throw cancellation()
    return {data}
   }catch(error){
    // A provider may finish after cancellation, including with a late 429.
    // That old request has no authority over a newly enabled traffic source.
    if(cancelled())throw cancellation()
    throw error
   }finally{for(const signal of signals)signal.removeEventListener('abort',cancel)}
  }
  async function init(){
   const lib=await renderer()
   if(removed)return
   gl=lib
   let mapOptions
   if(isTomTom){
    const response=raster?null:await request('style',controller.signal)
    const style=raster?streetStyle():await response.json()
    if(removed)return
    for(const [id,source] of Object.entries(style.sources)){
     if(source.tiles?.length)source.bounds=[125.97,6.18,126.51,7.20]
     if(source.tiles?.some(url=>url.includes('/traffic/'))||source.url?.includes('/traffic/'))flow.push([id,source.tiles?.slice()||null])
    }
    rememberFlow(style)
    if(!trafficVisible||limited){
     const ids=new Set(flow.map(([id])=>id))
     style.layers=style.layers.filter(layer=>!ids.has(layer.source))
     for(const id of ids)delete style.sources[id]
    }
    gl.addProtocol(protocol,async({url,type},abort)=>{
     const raw=decodeURIComponent(url.split('://')[1])
     const traffic=raw.includes('/traffic/')
     try{
      return await fetchProxiedTile(raw,type,abort)
     }catch(error){
      if(!abort.signal.aborted&&!removed&&error?.name!=='AbortError'){
       if(traffic){if(error instanceof Object)tileFailures.add(error);flowError(error)}
       else if(!raw.includes('/assets/'))queueMicrotask(()=>fail(error))
      }
      throw error
     }
    })
    mapOptions={container:host,style,interactive:false,attributionControl:false,fadeDuration:0,
     center:[leaflet.getCenter().lng,leaflet.getCenter().lat],zoom:Math.max(7,leaflet.getZoom()-1),
     renderWorldCopies:false,transformRequest:url=>({url:protocol+'://'+encodeURIComponent(url)})}
   }else{
    if(hybridTraffic){
     gl.addProtocol(protocol,async({url,type},abort)=>{
      const raw='https://'+url.slice(protocol.length+3)
      try{
       return await fetchProxiedTile(raw,type,abort)
      }catch(error){
       if(!abort.signal.aborted&&!removed&&error?.name!=='AbortError'){
        if(error instanceof Object)tileFailures.add(error);flowError(error)
       }
       throw error
      }
     })
    }
    mapOptions={container:host,style:styleUrl,interactive:false,attributionControl:false,fadeDuration:0,
     center:[leaflet.getCenter().lng,leaflet.getCenter().lat],zoom:Math.max(7,leaflet.getZoom()-1),
     maxBounds:[[125.97,6.18],[126.51,7.20]],renderWorldCopies:false}
   }
   // Bound the cost of the high-DPI driving canvas while keeping labels sharp.
   if(!preview&&window.devicePixelRatio>2)mapOptions.pixelRatio=2
   // Leaflet already bounds gestures. A second bounds constraint changes
   // the GL center and minimum zoom independently on tall phone screens.
   if(preview)delete mapOptions.maxBounds
   map=new gl.Map(mapOptions)
   function activate(){
    // A style or GeoJSON route can load without a usable street tile. Keep
    // Leaflet until a basemap source has delivered tile data and the initial
    // MapLibre load has completed. Missing vector tiles can also be marked
    // loaded, so require visible basemap features before hiding street tiles.
    if(removed||ready||activating||!loaded||!baseTiles.size)return
    activating=true
    try{
     if(!baseContent()||removed)return
     if(isTomTom)restoreFlow()
     const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
     if(preview){
      if(hybridTraffic&&trafficVisible)installHybridFlow()
      if(hybridTraffic){
       const finishFlow=()=>{if(!removed&&seenFlow&&!failedFlow)flowVisibility(true)}
       mapListeners.push(['idle',finishFlow])
       timer=setInterval(()=>{
        if(removed||!trafficVisible||document.hidden||!navigator.onLine||!flow.length||failedFlow||limited)return
        seenFlow=false
        refreshFlow();if(removed)return
        map.off('idle',finishFlow);map.once('idle',finishFlow)
       },90000)
      }
      ready=true;host.style.visibility='visible'
      leaflet.removeLayer(tiles)
      clearTimeout(timeout);onReady();schedule()
      return
     }
     if(!isTomTom)add3DBuildings(map,reduced)
     if(removed)return
     // Active 3D guidance uses its own pitched camera. Let MapLibre
     // project the same boundary below the route and vehicle overlays.
     if(typeof matiMapMask==='function'){
      const coordinates=matiMapMask().map(ring=>ring.map(lngLat))
      map.addSource('mw-city-mask',{type:'geojson',data:{type:'Polygon',coordinates}})
      map.addLayer({id:'mw-city-mask',type:'fill',source:'mw-city-mask',paint:{'fill-color':'#cfdfeb'}})
     }
     map.addSource('mw-path',{type:'geojson',data:geometry(s||{})})
     if(removed)return
     map.addLayer({id:'mw-alt',type:'line',source:'mw-path',filter:['==',['get','kind'],'alt'],
      layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#94a3b8','line-width':6,'line-opacity':0.7,'line-dasharray':[2,1.5]}})
     if(removed)return
     for(const [id,color,width] of [['passed','#5b6675',6],['outline','#101d30',13],['line',['get','color'],8]]){
      const filter=id==='passed'?['==',['get','kind'],'passed']:['all',['==',['geometry-type'],'LineString'],['!=',['get','kind'],'passed'],['!=',['get','kind'],'alt']]
      map.addLayer({id:'mw-'+id,type:'line',source:'mw-path',filter,
       layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':color,'line-width':width}})
      if(removed)return
     }
     map.addLayer({id:'mw-incident',type:'circle',source:'mw-path',filter:['==',['geometry-type'],'Point'],
      paint:{'circle-color':['get','color'],'circle-radius':7,'circle-stroke-width':2,'circle-stroke-color':'white'}})
     if(removed)return
     if(hybridTraffic&&trafficVisible){
      installHybridFlow()
      if(removed)return
     }
     for(const [i,label] of ['A','B',''].entries()){
      const element=document.createElement('div')
      element.className='mw-vector-pin pin-'+i;element.textContent=label
      const marker=new gl.Marker({element,rotationAlignment:i===2?'map':'viewport',pitchAlignment:'viewport'})
      if(removed){marker.remove();return}
      markers.push(marker)
     }
     if(isTomTom||hybridTraffic){
      const finishFlow=()=>{if(!removed&&seenFlow&&!failedFlow)flowVisibility(true)}
      mapListeners.push(['idle',finishFlow])
      flowVisibility(seenFlow&&!failedFlow)
      if(removed)return
      const refreshMs=isTomTom?60000:90000
      timer=setInterval(()=>{
       if(removed)return
       if(!trafficVisible)return
       seenFlow=false;partial=false;failedFlow=limited
       flowVisibility(false)
       if(removed||document.hidden||!navigator.onLine||!flow.length||limited)return
       refreshFlow();if(removed)return
       map.off('idle',finishFlow);map.once('idle',finishFlow)
      },refreshMs)
     }else{
      credit.textContent='OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors'
     }
     if(removed)return
     ready=true;stage.dataset.vector='on';stage.dataset.provider=isTomTom?'tomtom':typeof styleUrl==='object'?'pmtiles':'openfreemap'
     leaflet.removeLayer(tiles)
     if(removed)return
     clearTimeout(timeout);onReady();schedule()
    }catch(error){fail(error)}finally{activating=false}
   }
   listen('webglcontextlost',()=>fail(Error('WebGL lost')))
   listen('styledata',()=>{if(!removed&&(!trafficVisible||limited))detachFlow()})
   listen('error',e=>{
    if(removed||e.error?.name==='AbortError')return
    if(e?.sourceId==='mw-traffic-flow'||flow.some(([id])=>id===e?.sourceId)){
     if(!trafficVisible||limited||e.error?.name==='AbortError')return
     // A source-wide failure invalidates all tiles. A failed request only affects its own tile.
     if(!e.tile&&!tileFailures.has(e.error))seenFlow=false
     flowError(e.error)
     return
    }
    if(!ready||baseSource(e?.sourceId)||/webgl/i.test(e?.error?.message))fail(e?.error||Error('Map load failed'))
   })
   listen('sourcedata',e=>{
    if(removed||ready||e?.tile?.state!=='loaded'||!baseSource(e.sourceId))return
    baseTiles.add(e.sourceId);activate()
   })
   listen('load',()=>{loaded=true;activate()})
   listen('render',()=>{
    if(preview&&!removed){
     const c=map.getCenter(),canvas=map.getCanvas()
     // MapLibre uses 512px tiles, Leaflet uses 256px.
     painted={canvas,center:[c.lat,c.lng],zoom:map.getZoom()+1,width:canvas.clientWidth,height:canvas.clientHeight}
     alignPreview()
    }
    activate();checkContent()
   })
   listen('idle',()=>checkContent(true))
   resize.observe(host);leaflet.on('move zoom resize',onViewChange);schedule()
  }
  document.addEventListener?.('visibilitychange',visibility)
  init().catch(fail)
  return {
   remove,
   set3D(next){use3D=!!next;schedule()},
   setTraffic(next){
    if(removed)return
    trafficVisible=!!next
    if(isTomTom||hybridTraffic){
     if(!trafficVisible||limited)suspendFlow()
     else if(map?.getStyle()){
      const restored=restoreFlow()
      if(ready&&hybridTraffic&&!map.getSource('mw-traffic-flow')){
      failedFlow=false
      try{installHybridFlow()}catch{failedFlow=true}
      }
      if(failedFlow&&!restored){failedFlow=false;refreshFlow()}
      flowVisibility(seenFlow&&!failedFlow)
     }
    }
    if(s){renderedState=null;schedule()}
   },
   update(state){s=state;if(s.offline)remove();else schedule()}
  }
 }
})()

// Use Leaflet's own grid for pickup selection. The map and all draggable
// markers share one projection, including during pinch zoom on iOS.
window.mwStreetPreview=function(stage,map,original,request,options={}){
 if(options?.provider!=='tomtom'){
  const preview=window.mwVectorMap(stage,map,original,options?.trafficOverlay?request:null,{...options,preview:map.getContainer()})
  preview.update({})
  return preview
 }
 const badge=document.createElement('button')
 badge.className='mw-preview-health';badge.type='button'
 stage.append(badge)
 let base,flow,timer,removed=false,running=false,controller,trafficVisible=options?.trafficEnabled!==false
 const root='https://api.tomtom.com/maps/orbis/'
 function status(text,retry=false){
  badge.textContent=text;badge.disabled=!retry
  stage.dataset.preview=retry?'fallback':'loading'
 }
 function stop(){
  running=false;controller?.abort();clearTimeout(timer)
  base?.remove();flow?.remove();base=flow=null
  if(!map.hasLayer(original))original.addTo(map)
 }
 function fail(error){
  if(!running)return
  stop()
  const limited=/429/.test(error.message)
  status(limited?'TomTom limit reached':'Street map · Retry TomTom',!limited)
 }
 function grid(traffic){
  const layer=L.gridLayer({tileSize:512,minZoom:traffic?11:9,maxZoom:19,maxNativeZoom:traffic?17:19,
   bounds:[[6.18,125.97],[7.20,126.51]],noWrap:true,updateWhenIdle:true,keepBuffer:1,zIndex:traffic?4:3})
  const path=traffic?'traffic/flow':'display',style=traffic?'light':'street-light'
  layer.createTile=function({z,x,y},done){
   const tile=document.createElement('img'),signal=controller.signal
   const raw=root+path+'/raster/tile/'+[z-1,x,y].join('/')+'?apiVersion=2&tileSize=512&style='+style
   tile.alt=''
   request(raw,signal).then(response=>response.blob()).then(blob=>{
    if(signal.aborted||tile.retired)return
    if(blob.type!=='image/png')throw Error('Invalid map tile')
    tile.onload=()=>done(null,tile)
    tile.onerror=()=>done(Error('Tile unreadable'),tile)
    tile.src=URL.createObjectURL(blob)
   }).catch(error=>{if(!signal.aborted&&!tile.retired)done(error,tile)})
   return tile
  }
  layer.on('tileunload',({tile})=>{
   tile.retired=true;tile.onload=tile.onerror=null
   if(tile.src.startsWith('blob:'))URL.revokeObjectURL(tile.src)
  })
  layer.on('tileerror',({error})=>queueMicrotask(()=>{
   if(!running||layer!==(traffic?flow:base))return
   if(!traffic)return fail(error)
   flow.remove();flow=null
   status('© TomTom · Flow unavailable')
   stage.dataset.preview='ready'
  }))
  return layer
 }
 function refresh(){
  if(!running||!base)return
  flow?.remove();flow=null
  if(document.hidden||!trafficVisible){
   if(!trafficVisible){status('© TomTom · Traffic off');stage.dataset.preview='ready'}
   return
  }
  status('© TomTom · Checking traffic')
  stage.dataset.preview='ready'
  flow=grid(true)
  flow.once('load',()=>{
   if(!running||!flow)return
   status('© TomTom · Traffic flow')
   stage.dataset.preview='ready'
   clearTimeout(timer);timer=setTimeout(refresh,60000)
  })
  flow.addTo(map)
 }
 function start(){
  if(removed||running||!navigator.onLine)return
  running=true;controller=new AbortController()
  status('Loading TomTom…')
  base=grid(false)
  base.once('load',()=>{
   if(!running||!base)return
   original.remove();refresh()
  })
  base.addTo(map)
 }
 function offline(){stop();status('Street map · Offline')}
 function visible(){
  if(document.hidden){flow?.remove();flow=null;clearTimeout(timer)}
  else if(running&&!map.hasLayer(original))refresh()
 }
 badge.onclick=start
 window.addEventListener('offline',offline);window.addEventListener('online',start)
 document.addEventListener('visibilitychange',visible)
 if(navigator.onLine)start();else offline()
 return {
  setTraffic(next){trafficVisible=!!next;if(running&&base)refresh()},
  remove(){
   removed=true;stop();badge.remove();delete stage.dataset.preview
   window.removeEventListener('offline',offline);window.removeEventListener('online',start)
   document.removeEventListener('visibilitychange',visible)
  }
 }
}
