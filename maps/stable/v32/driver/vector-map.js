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
  // Green only for verified free-flowing live traffic; blue when traffic is unavailable or toggled off.
  segment(s.points,s.weak?'#8492a2':showTraffic&&s.state==='clear'?'#22c55e':'#e2ff38','route')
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
 function add3DBuildings(map){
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
  const labels={'text-color':'#99afc2','text-halo-color':'#0b1421','text-halo-width':1.5}
  const name={'text-field':['get','name'],'text-font':['Noto Sans Regular'],'text-size':10}
  const width=['interpolate',['linear'],['zoom'],10,0.6,14,1.8,16,3.3,18,6.2]
  return {version:8,
   sources:{mati:{type:'vector',tiles:[root+'/{z}/{x}/{y}.pbf'],bounds:[126.09,6.84,126.39,7.05],minzoom:10,maxzoom:14}},
   layers:[
    {id:'land',type:'background',paint:{'background-color':'#101b29'}},
    layer('green','fill','landcover',{'fill-color':'#294532'}),
    layer('water','fill','water',{'fill-color':'#002e37','fill-outline-color':'#13717a'}),
    layer('river','line','waterway',{'line-color':'#146070','line-width':2}),
    layer('buildings','fill','building',{'fill-color':'#2b3c50','fill-outline-color':'#192a39'}),
    layer('casing','line','transportation',{'line-color':'#101925','line-width':0.85,'line-gap-width':width}),
    layer('roads','line','transportation',{'line-width':width,'line-color':['match',['get','class'],
     ['primary','secondary','trunk','motorway'],'#8597a7',['path','track'],'#495b6a','#526374']}),
    layer('streets','symbol','transportation_name',labels,{...name,'symbol-placement':'line','symbol-spacing':420}),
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
  const mwDriverStyle=allowedDirectStyle(options?.styleUrl||window.MW_MAP_STYLE_URL),styleUrl=/^https:\/\/tiles\.openfreemap\.org\/styles\/(?:liberty|bright|positron)\/?(?:[?#].*)?$/.test(mwDriverStyle)?'https://tiles.openfreemap.org/styles/dark':mwDriverStyle
  const status=document.createElement('button')
  status.type='button';status.className='mw-map-health'
  const dimToggle=document.createElement('button')
  dimToggle.type='button';dimToggle.className='mw-dim-toggle'
  dimToggle.hidden=true
  dimToggle.setAttribute('aria-label','3D map')
  dimToggle.title='Switch between a flat and tilted map'
  let prefer3D=null,visible3D=false,trafficVisible=options?.trafficEnabled!==false,themeMode=stage.dataset.navTheme||'day'
  if(!options.preview)stage.append(status,dimToggle)
  let attempt,state,disposed=false
  const mwFullDriverPreview=!!options.preview&&!isTomTom&&document.documentElement.dataset.role==='driver'&&/^https:\/\/tiles\.openfreemap\.org\/styles\/(?:dark|liberty|bright|positron|fiord)\/?(?:[?#].*)?$/.test(styleUrl);
  let mwDriverLocalTried=false;
  dimToggle.onclick=()=>{
   prefer3D=!visible3D
   attempt?.set3D?.(prefer3D)
  }
  function showMapMode(tilted){
   visible3D=tilted
   dimToggle.textContent=tilted?'3D':'2D'
   dimToggle.setAttribute('aria-pressed',String(tilted))
   dimToggle.hidden=false
  }
  function start(raster,archive=isTomTom?null:options.archive){
   if(disposed)return
   attempt?.remove()
   if(mwFullDriverPreview){const c=leaflet.getContainer().classList;c.toggle('mw-driver-local-map',!!archive);c.toggle('mw-driver-loading-map',!archive)}
   dimToggle.hidden=true
   status.disabled=true;status.hidden=false
   status.textContent=isTomTom?(raster?'Loading TomTom streets…':'Loading TomTom…'):'Loading 3D map…'
   attempt=render(stage,leaflet,tiles,request,isTomTom,hybridTraffic,archive?matiStyle(archive):styleUrl,raster,prefer3D,trafficVisible,options.preview,options.onTrafficState,showMapMode,()=>{status.hidden=true},reason=>{
    if(disposed)return
    dimToggle.hidden=true
    if(mwFullDriverPreview){leaflet.getContainer().classList.add('mw-driver-local-map');leaflet.getContainer().classList.remove('mw-driver-loading-map');if(!archive&&!mwDriverLocalTried&&reason!=='device'&&options.archive){mwDriverLocalTried=true;return start(false,options.archive)}}else if(archive&&reason!=='device')return start(false,null)
    if(isTomTom&&!raster&&reason!=='limit'&&reason!=='device')return start(true)
    status.hidden=false;status.disabled=reason==='limit'
    status.textContent=reason==='limit'?'Street map · Limit reached':reason==='device'?'Street map · 3D unavailable · Retry':isTomTom?'Street map · Retry TomTom':'Street map · Retry 3D'
   })
   if(state)attempt.update(state)
  }
  status.onclick=()=>{mwDriverLocalTried=false;start(false,mwFullDriverPreview?null:undefined)}
  start(false,mwFullDriverPreview?null:undefined)
  return {
   update(value){state=value;attempt.update(value)},
   setTraffic(next){trafficVisible=!!next;attempt?.setTraffic?.(trafficVisible)},
   setTheme(mode){themeMode=mode==='night'?'night':'day';stage.dataset.navTheme=themeMode},
   remove(){disposed=true;attempt.remove();if(mwFullDriverPreview)leaflet.getContainer().classList.remove('mw-driver-local-map','mw-driver-loading-map','mw-driver-context-ready');status.remove();dimToggle.remove()}
  }
 }
 function render(stage,leaflet,tiles,request,isTomTom,hybridTraffic,styleUrl,raster,initial3D,initialTraffic,preview,onTrafficState,onMapMode,onReady,onFailure){
  const host=document.createElement('div'),credit=document.createElement('span')
  host.className='mw-vector';host.setAttribute('aria-hidden','true')
  credit.className='mw-vector-credit'
  if(preview){
   // Stay below Leaflet's interactive marker panes during pickup selection.
   host.className='mw-booking-map'
   preview.prepend(host)
  }else stage.append(host,credit)
  const protocol=(isTomTom?'mwtrip':'mwflow')+(++serial),controller=new AbortController(),flow=[]
  const recent=new Map(),baseTiles=new Set()
  let gl,map,s,removed=false,ready=false,loaded=false,activating=false,raf,markerRaf,timer,contentTimeout,lastContentCheck=0,seenFlow=false,failedFlow=false,lastFlowAt=0
  const mapListeners=[]
  let renderedState,markers=[],lastGeometry='',lastCamera='',smoothBearing=0,use3D=initial3D,shownMode,trafficVisible=initialTraffic,markerPos=null,markerAngle=0,lastMarkerAt=0
  const nearbyMarkers=new Map()
  let partial=false,limited=false
  const tileFailures=new WeakSet()
  function flowError(error){
   if(removed)return
   if(/429/.test(error?.message))limited=true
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
   recent.clear();baseTiles.clear();controller.abort();resize.disconnect();leaflet.off('move zoom resize',onViewChange)
   document.removeEventListener?.('visibilitychange',visibility)
   for(const [event,handler] of mapListeners)map?.off?.(event,handler)
   mapListeners.length=0
   for(const marker of markers)marker.remove()
   markers=[]
   for(const marker of nearbyMarkers.values())marker.remove()
   nearbyMarkers.clear()
   try{map?.remove()}catch{}
   if(isTomTom||hybridTraffic)try{gl?.removeProtocol(protocol)}catch{}
   if(preview&&host.classList.contains('mw-driver-context-12'))leaflet.getContainer().classList.remove('mw-driver-context-ready');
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
   const x=point.x-width*scale/2-host.offsetLeft,y=point.y-height*scale/2-host.offsetTop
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
   // A valid center tile alone can leave streets cut off at the archive edge.
   // Check the whole flat viewport before handing the preview to WebGL.
   const bounds=preview&&typeof styleUrl==='object'&&leaflet.getBounds()
   const clipped=bounds&&(bounds.getSouth()<6.84||bounds.getNorth()>7.05||
      bounds.getWest()<126.09||bounds.getEast()>126.39)
   if(!isTomTom && typeof styleUrl==='object' && (clipped || leaflet.getZoom()<11 ||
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
   // Booking pins are projected by Leaflet, so their basemap must stay flat.
   const tilted=!preview&&(use3D??(drive&&!reduced))
   const pitch=tilted?(drive&&!reduced?Math.round(60-turnFactor*16):42):0
   if(ready&&!preview&&shownMode!==tilted){
    if(map.getLayer('mw-3d-buildings'))map.setLayoutProperty('mw-3d-buildings','visibility',tilted?'visible':'none')
    shownMode=tilted
    onMapMode(tilted)
   }
   const camera={center:drive?lngLat(s.position):[c.lng,c.lat],
    zoom:drive?driveZoom:Math.max(0,leaflet.getZoom()-1),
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
   const nearby=window.mwNearbyVehicles
   const rows=nearby?.normalize(s.nearby)||[],refs=new Set(rows.map(row=>row.ref))
   for(const [ref,marker] of nearbyMarkers)if(!refs.has(ref)){marker.remove();nearbyMarkers.delete(ref)}
   for(const row of rows){
    let marker=nearbyMarkers.get(row.ref)
    if(!marker){
     const element=document.createElement('div');element.className='mw-nearby-driver'
     marker=new gl.Marker({element,rotationAlignment:'viewport',pitchAlignment:'viewport'})
     nearbyMarkers.set(row.ref,marker)
    }
    const element=marker.getElement(),title=nearby.label(row)
    element.innerHTML=nearby.html(row);element.title=title;element.setAttribute('role','img');element.setAttribute('aria-label',title)
    element.dataset.vehicle=String(row.vehicle);element.dataset.stationary=String(row.stationary);element.dataset.own=String(row.own)
    marker.setLngLat(lngLat(row.point))
    if(!element.isConnected)marker.addTo(map)
   }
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
  function flowVisibility(visible){
   if(removed)return
   const show=!!visible&&trafficVisible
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
   if(!hybridTraffic||!trafficVisible||map.getSource('mw-traffic-flow'))return
   const tileTemplate=protocol+'://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}'+flowTileQuery
   map.addSource('mw-traffic-flow',{type:'raster',tileSize:512,minzoom:10,maxzoom:16,
    bounds:[125.97,6.18,126.51,7.20],tiles:[tileTemplate]})
   if(removed)return
   const beforeLayer=map.getLayer('mw-city-mask')?'mw-city-mask':map.getLayer('mw-alt')?'mw-alt':map.getLayer('mw-passed')?'mw-passed':undefined
   paints.set('mw-traffic-flow-layer:raster-opacity',0.88)
   map.addLayer({id:'mw-traffic-flow-layer',type:'raster',source:'mw-traffic-flow',paint:{'raster-opacity':seenFlow&&!failedFlow?0.88:0}},beforeLayer)
   flow.push(['mw-traffic-flow',[tileTemplate]])
  }
  async function fetchProxiedTile(raw,type,abort){
   const traffic=raw.includes('/traffic/')
   const key=type+'|'+raw,hit=recent.get(key)
   if(hit&&Date.now()<hit.until){
    if(traffic){
     partial=partial||failedFlow;seenFlow=true;failedFlow=false;lastFlowAt=Math.max(lastFlowAt,hit.at||Date.now())
     if(ready&&!removed)flowVisibility(trafficVisible)
     else notifyTraffic()
    }
    return {data:hit.data.slice(0)}
   }
   recent.delete(key)
   const combined=new AbortController()
   const cancel=()=>combined.abort()
   const signals=[abort.signal,controller.signal]
   for(const signal of signals)signal.addEventListener('abort',cancel,{once:true})
   let res
   try{
    if(signals.some(signal=>signal.aborted))throw Error('Cancelled')
    res=await request(raw,combined.signal)
   }finally{for(const signal of signals)signal.removeEventListener('abort',cancel)}
   const data=type==='json'?await res.json():await res.arrayBuffer()
   const seconds=Number(res.headers?.get?.('Cache-Control')?.match(/max-age=(\d+)/i)?.[1])
   const now=Date.now()
   if(!removed&&seconds>0&&data instanceof ArrayBuffer&&data.byteLength<=256*1024){
    if(recent.size>=32)recent.delete(recent.keys().next().value)
    recent.set(key,{data:data.slice(0),at:now,until:now+1000*Math.min(seconds,traffic?45:300)})
   }
   if(traffic){
    partial=partial||failedFlow;seenFlow=true;failedFlow=false;lastFlowAt=now
    if(ready&&!removed)flowVisibility(trafficVisible)
    else notifyTraffic()
   }
   return {data}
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
     if(!source.tiles?.length)continue
     source.bounds=[125.97,6.18,126.51,7.20]
     if(source.tiles.some(url=>url.includes('/traffic/')))flow.push([id,source.tiles.slice()])
    }
    gl.addProtocol(protocol,async({url,type},abort)=>{
     const raw=decodeURIComponent(url.split('://')[1])
     const traffic=raw.includes('/traffic/')
     try{
      return await fetchProxiedTile(raw,type,abort)
     }catch(error){
      if(!abort.signal.aborted&&!removed){
       if(traffic){if(error instanceof Object)tileFailures.add(error);flowError(error)}
       else if(!raw.includes('/assets/'))queueMicrotask(()=>fail(error))
      }
      throw error
     }
    })
    mapOptions={container:host,style,interactive:false,attributionControl:false,fadeDuration:0,
     center:[leaflet.getCenter().lng,leaflet.getCenter().lat],zoom:Math.max(0,leaflet.getZoom()-1),
     renderWorldCopies:false,transformRequest:url=>({url:protocol+'://'+encodeURIComponent(url)})}
   }else{
    if(hybridTraffic){
     gl.addProtocol(protocol,async({url,type},abort)=>{
      const raw='https://'+url.slice(protocol.length+3)
      try{
       return await fetchProxiedTile(raw,type,abort)
      }catch(error){
       if(!abort.signal.aborted&&!removed){
        if(error instanceof Object)tileFailures.add(error);flowError(error)
       }
       throw error
      }
     })
    }
    mapOptions={container:host,style:styleUrl,interactive:false,attributionControl:false,fadeDuration:0,
     center:[leaflet.getCenter().lng,leaflet.getCenter().lat],zoom:Math.max(0,leaflet.getZoom()-1),
     maxBounds:[[125.97,6.18],[126.51,7.20]],renderWorldCopies:false}
   }
   // Bound the cost of the high-DPI driving canvas while keeping labels sharp.
   if(window.devicePixelRatio>2)mapOptions.pixelRatio=2
   // Leaflet already bounds gestures. A second bounds constraint changes
   // the GL center and minimum zoom independently on tall phone screens.
   if(preview){delete mapOptions.maxBounds;mapOptions.maxTileCacheSize=96;mapOptions.cancelPendingTileRequestsWhileZooming=false}
   map=new gl.Map(mapOptions)
   function activate(){
    // A style or GeoJSON route can load without a usable street tile. Keep
    // Leaflet until a basemap source has delivered tile data and the initial
    // MapLibre load has completed. Missing vector tiles can also be marked
    // loaded, so require visible basemap features before hiding street tiles.
    if(removed||ready||activating||!loaded||!baseTiles.size)return
    activating=true
    try{
     if(!baseContent()||removed)return; if(typeof mwCityVector==="function")mwCityVector(map,preview?leaflet:null)
     if(preview&&!isTomTom&&styleUrl==='https://tiles.openfreemap.org/styles/dark'){host.classList.add('mw-driver-full-context');try{for(const l of map.getStyle()?.layers||[]){const s=l['source-layer']||'',id=l.id||'',type=l.type;if(id.startsWith('mw-'))continue;const set=(p,v)=>{try{map.setPaintProperty(id,p,v)}catch{}};if(type==='background')set('background-color','#202e3b');else if(type==='fill'&&s==='water')set('fill-color','#154555');else if(type==='line'&&s==='waterway')set('line-color','#367587');else if(type==='fill'&&s==='landcover'&&/wood|forest|grass|park|green|nature/i.test(id))set('fill-color','#304a3f');else if(type==='fill'&&s==='building'){set('fill-color','#394a57');set('fill-outline-color','#273745')}else if(type==='symbol'&&l.layout?.['text-field']&&/^(place|transportation_name|water_name)$/.test(s)){set('text-color',s==='water_name'?'#a6d2df':'#dce8ef');set('text-halo-color','#16232e');set('text-halo-width',1.2)}}}catch{}}
     if(!preview&&!isTomTom&&styleUrl==='https://tiles.openfreemap.org/styles/dark'){try{(function mwApplyDriverPalette(map){for(const l of map.getStyle()?.layers||[]){const s=l['source-layer']||'',id=l.id||'',type=l.type;if(id.startsWith('mw-'))continue;const set=(p,v)=>{try{map.setPaintProperty(id,p,v)}catch{}};if(type==='background')set('background-color','#101b29');else if(type==='fill'&&s==='water')set('fill-color','#00303c');else if(type==='line'&&s==='waterway')set('line-color','#216174');else if(type==='fill'&&s==='building'){set('fill-color','#263849');set('fill-outline-color','#263849')}else if(type==='fill'&&(s==='landcover'||s==='landuse'))set('fill-color',/park|wood|forest|grass|green|nature/i.test(id)?'#263e35':'#182837');else if(type==='line'&&s==='transportation')set('line-color',/casing|outline|stroke/i.test(id)?'#283b4b':/motorway|trunk|primary|major/i.test(id)?'#90a5b7':/rail|path|track|foot|cycle/i.test(id)?'#465c70':'#61778b');else if(type==='symbol'&&/^(place|transportation_name|water_name|poi|housenumber)$/.test(s)&&l.layout?.['text-field']){set('text-color',s==='place'?'#d4e2ed':'#aec1d1');set('text-halo-color','#101b29');set('text-halo-width',1.2)}}})(map);document.documentElement.classList.add('mw-driver-palette-rendered')}catch{}}
     if(preview){
      if(hybridTraffic&&trafficVisible)installHybridFlow()
      if(hybridTraffic){
       const finishFlow=()=>{if(!removed&&seenFlow&&!failedFlow)flowVisibility(true)}
       mapListeners.push(['idle',finishFlow])
       timer=setInterval(()=>{
        if(removed||!trafficVisible||document.hidden||!navigator.onLine||!flow.length||failedFlow)return
        seenFlow=false
        for(const [id,urls] of flow){map.getSource(id)?.setTiles?.(urls);if(removed)return}
        map.off('idle',finishFlow);map.once('idle',finishFlow)
       },90000)
      }
      ready=true;host.style.visibility='visible'
      if(!isTomTom&&document.documentElement.dataset.role==='driver'&&typeof styleUrl==='string'&&/^https:\/\/tiles\.openfreemap\.org\/styles\/(?:dark|liberty|bright|positron|fiord)\/?(?:[?#].*)?$/.test(styleUrl)){
       const context=leaflet.getContainer();
       for(const l of map.getStyle()?.layers||[]){const s=l['source-layer']||'',id=l.id||'',type=l.type;if(id.startsWith('mw-'))continue;const set=(p,v)=>{try{map.setPaintProperty(id,p,v)}catch{}};if(type==='background')set('background-color','#1b2630');else if(type==='fill'&&s==='water')set('fill-color','#173a4b');else if(type==='fill'&&s==='building'){set('fill-color','#334352');set('fill-outline-color','#2b3946')}else if(type==='fill'&&(s==='landcover'||s==='landuse'))set('fill-color',/park|wood|forest|grass|green|nature/i.test(id)?'#2f443b':'#23303a');else if(type==='line'&&s==='waterway')set('line-color','#40788d');else if(type==='line'&&s==='transportation')set('line-color',/casing|outline|stroke/i.test(id)?'#304252':/motorway|trunk|primary|secondary/i.test(id)?'#c4d0dc':/path|track|foot|cycle|rail/i.test(id)?'#5d7183':'#91a5b7');else if(type==='symbol'&&l.layout?.['text-field']&&/^(place|transportation_name|water_name)$/.test(s)){set('text-color',s==='water_name'?'#a6d2df':'#f0f4f8');set('text-halo-color','#18232d');set('text-halo-width',1.3)}}
       host.classList.add('mw-driver-context-12');context.classList.remove('mw-driver-local-map','mw-driver-loading-map');context.classList.add('mw-driver-context-ready');
      }
      leaflet.removeLayer(tiles)
      clearTimeout(timeout);onReady();schedule()
      return
     }
     if(!isTomTom)add3DBuildings(map)
     if(removed)return
     // Active 3D guidance uses its own pitched camera. Let MapLibre
     // project the same boundary below the route and vehicle overlays.
     if(typeof matiMapMask==='function'){
      const coordinates=matiMapMask().slice(1).map(ring=>ring.map(lngLat))
      map.addSource('mw-city-mask',{type:'geojson',data:{type:'MultiLineString',coordinates}})
      map.addLayer({id:'mw-city-mask',type:'line',source:'mw-city-mask',paint:{'line-color':'#497f69','line-width':1,'line-opacity':0.45}})
     }
     map.addSource('mw-path',{type:'geojson',data:geometry(s||{})})
     if(removed)return
     map.addLayer({id:'mw-alt',type:'line',source:'mw-path',filter:['==',['get','kind'],'alt'],
      layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#94a3b8','line-width':6,'line-opacity':0.7,'line-dasharray':[2,1.5]}})
     if(removed)return
     for(const [id,color,width] of [['passed','#5b6675',6],['outline','#030d17',11],['line',['get','color'],8]]){
      const filter=id==='passed'?['==',['get','kind'],'passed']:['all',['==',['geometry-type'],'LineString'],['!=',['get','kind'],'passed'],['!=',['get','kind'],'alt']]
      map.addLayer({id:'mw-'+id,type:'line',source:'mw-path',filter,
       layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':color,'line-width':width,...(id==='outline'?{'line-blur':5,'line-opacity':0.67}:{})}})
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
       for(const [id,urls] of flow){map.getSource(id)?.setTiles?.(urls);if(removed)return}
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
   listen('error',e=>{
    if(removed)return
    if(e?.sourceId==='mw-traffic-flow'||flow.some(([id])=>id===e?.sourceId)){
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
    trafficVisible=!!next
    if(ready&&(isTomTom||hybridTraffic)){
     if(trafficVisible&&hybridTraffic&&!map.getSource('mw-traffic-flow')){
      failedFlow=false
      try{installHybridFlow()}catch{failedFlow=true}
     }
     if(trafficVisible&&failedFlow&&!limited){
      failedFlow=false
      for(const [id,urls] of flow)map.getSource(id)?.setTiles?.(urls)
     }
     flowVisibility(trafficVisible&&seenFlow&&!failedFlow)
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

;document.documentElement.classList.add('mw-driver-dark-fallback');

;document.documentElement.classList.add('mw-driver-map-10');

;(()=>{
 if(document.documentElement.dataset.role!=='driver'||typeof window.mwStreetPreview!=='function')return;
 const original=window.mwStreetPreview;
 window.mwStreetPreview=function(stage,map,tiles,request,options={}){
  if(options.provider==='tomtom')return original.apply(this,arguments);
  const node=map.getContainer(),bounds=map.options.maxBounds,minimum=map.getMinZoom();
  const previousURL=tiles._url;
  if(typeof previousURL==='string'&&previousURL.includes('/coast7/tiles/'))tiles.setUrl(previousURL+'?driverDark=15');
  const view=original.apply(this,arguments);
  const sync=()=>{
    const full=node.classList.contains('mw-driver-context-ready');
    node.dataset.driverRange=full?'online':'local';
  };
  let last=null;
  const update=()=>{const next=node.classList.contains('mw-driver-context-ready')?'online':node.classList.contains('mw-driver-local-map')?'local':'loading';if(last!==next){last=next;sync()}};
  const observer=new MutationObserver(update);observer.observe(node,{attributes:true,attributeFilter:['class']});update();
  const remove=view.remove.bind(view);view.remove=()=>{observer.disconnect();delete node.dataset.driverRange;remove();if(previousURL&&previousURL!==tiles._url)tiles.setUrl(previousURL)};
  return view;
 };
 document.documentElement.classList.add('mw-driver-range-16');
})();
;document.documentElement.classList.add('mw-native-night');
