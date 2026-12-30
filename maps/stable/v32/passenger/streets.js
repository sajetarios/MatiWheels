// Label anchors derived from the app's NAMRIA/PSA via OCHA COD-AB data, CC BY-IGO 3.0.
function mwCityView(m,mask){
 const node=m.getContainer(), pane=m.getPane('matiBoundary')
 // Fit the city in the unobstructed part of the map at minimum zoom.
 const normal=m.options.maxBounds
 const bounds=L.latLngBounds(mask.slice(1).flat())
 let adjusting=false,adjusted=false
 function overview(){
  if(adjusting||!normal||!m.getZoom())return
  adjusting=true
  try{
   const box=node.getBoundingClientRect()
   if(!box.width||!box.height)return
   let top=document.documentElement.dataset.role==='driver'?100:20,bottom=box.height
   for(const el of document.querySelectorAll('#rideGrip,#driverGrip,#tools')){
    const r=el.getBoundingClientRect()
    if(r.height&&r.top>box.top+top+120&&r.width>box.width*.5)bottom=Math.min(bottom,r.top-box.top)
   }
   const span=m.project(bounds.getNorthEast(),8).subtract(m.project(bounds.getSouthWest(),8))
   const ratio=Math.min((box.width-40)/span.x,(bottom-top-50)/-span.y)
   const floor=Math.max(5,Math.min(11,8+Math.floor(Math.log2(Math.max(.125,ratio))*4)/4))
   const wasOverview=adjusted&&m.getZoom()===m.getMinZoom()
   if(m.getMinZoom()!==floor)m.setMinZoom(floor)
   if(wasOverview||m.getZoom()<=floor){
    const center=m.unproject(m.project(bounds.getNorthEast(),floor).add(m.project(bounds.getSouthWest(),floor)).divideBy(2).add([0,(box.height-bottom-top)/2]),floor)
    const lock=String(center)+floor
    if(adjusted!==lock||m.options.maxBounds===normal){
     adjusted=lock
     const mid=m.project(center,floor),sw=m.project(normal.getSouthWest(),floor),ne=m.project(normal.getNorthEast(),floor)
     const halfX=Math.max(mid.x-sw.x,ne.x-mid.x),halfY=Math.max(sw.y-mid.y,mid.y-ne.y)
     // The existing Leaflet bounds handler reads options on every moveend.
     // Change the constraint and camera atomically to avoid a second animated pan.
     m.options.maxBounds=L.latLngBounds(m.unproject(mid.subtract([halfX,halfY]),floor),m.unproject(mid.add([halfX,halfY]),floor))
     m.setView(center,floor,{animate:false,reset:true})
    }
   }else if(adjusted){adjusted=false;m.setMaxBounds(normal)}
  }finally{adjusting=false}
 }
 m.on('zoomend resize load',overview)
 const mode=new MutationObserver(overview)
 mode.observe(node,{attributes:true,attributeFilter:['class']})
 m.on('unload',()=>mode.disconnect())
 const outer=L.polygon(mask,{pane:'matiBoundary',interactive:false,stroke:false,fill:true,fillRule:'evenodd',fillColor:'#102431',fillOpacity:1,smoothFactor:.35}).addTo(m)
 const coast=L.polyline(mask.slice(1),{pane:'matiBoundary',interactive:false,weight:1.4,color:'#6ea199',smoothFactor:.35}).addTo(m)
 const layer=document.createElement('div')
 layer.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:410;overflow:hidden'
 node.append(layer)
 const places=mwCityPlaces()
 const labels=places.map(([name,y,x],i)=>{
  const el=document.createElement('span')
  el.textContent=name
  el.style.cssText='position:absolute;top:0;left:0;white-space:nowrap;color:#edf5f6;text-shadow:0 1px 3px #071218,0 0 4px #071218,0 0 2px #071218;font:600 12px/18px system-ui;letter-spacing:.15px'
  if(!i)el.style.font='bold 16px/21px system-ui'
  layer.append(el)
  return {el,p:[y,x],w:0}
 })
 let pending=0
 function paint(){
  pending=0
  layer.hidden=!!node.querySelector(".mw-whole-names")
  if(layer.hidden)return
  const box=node.getBoundingClientRect(),z=m.getZoom(),occupied=[]
  const controls=document.querySelectorAll('#rideGrip,#driverGrip,#nearbyDrivers,#tools,#safetyShield,#bookingRoad,.leaflet-control-zoom,.leaflet-marker-icon,.credit,.mw-navhead')
  let bottom=box.height-12
  for(const c of controls){
   const r=c.getBoundingClientRect()
   if(!r.height||r.right<box.left||r.left>box.right)continue
   if(c.matches('#rideGrip,#driverGrip')&&r.width>box.width*.65)bottom=Math.min(bottom,r.top-box.top-6)
   occupied.push([r.left-box.left-5,r.top-box.top-5,r.right-box.left+5,r.bottom-box.top+5])
  }
  labels.forEach((l,i)=>{
   const p=m.latLngToContainerPoint(l.p)
   const w=l.w ||= l.el.offsetWidth+8
   const x=p.x-w/2,y=p.y-12
   const show=(i?z<=16:z<=12.75)&&x>5&&y>6&&x+w<box.width-5&&y+25<bottom&&!occupied.some(([a,b,c,d])=>x<c&&x+w>a&&y<d&&y+25>b)
   l.el.style.visibility=show?'visible':'hidden'
   if(show){
    l.el.style.transform='translate('+Math.round(x+4)+'px,'+Math.round(y+2)+'px)'
    occupied.push([x-4,y-3,x+w+4,y+28])
   }
  })
 }
 function schedule(){if(!pending)pending=requestAnimationFrame(paint)}
 const watch=new ResizeObserver(()=>{overview();schedule()})
 watch.observe(node)
 m.whenReady(()=>{for(const el of document.querySelectorAll('#rideScroll,#driverPanel'))watch.observe(el);schedule()})
 m.on('move',paint);m.on('resize layeradd',schedule)
 const labelsChanged=new MutationObserver(schedule);labelsChanged.observe(node,{childList:true})
 m.on('unload',()=>{labelsChanged.disconnect();watch.disconnect();cancelAnimationFrame(pending);layer.remove()})
}
function mwCityPlaces(){
 const places=[['Mati City',6.954,126.218],...[["Badas",6.92463,126.179],["Cabuaya",6.55132,126.20453],["Dahican",6.93652,126.27375],["Central",6.96756,126.20368],["Bobon",6.87921,126.3034],["Buso",7.01574,126.2412],["Culian",6.97123,126.17098],["Danao",6.92183,126.1262],["Dawan",6.90925,126.14902],["Don Enrique Lopez",6.98766,126.30975],["Don Martin Marundan",6.97237,126.27089],["Don Salvador Lopez, Sr.",7.0586,126.27181],["Langka",6.32888,126.19914],["Lawigan",6.8205,126.31939],["Libudon",6.94281,126.14245],["Luban",6.44272,126.20282],["Macambol",6.75598,126.22226],["Mamali",6.87751,126.15453],["Matiao",6.95596,126.24002],["Mayo",7.01268,126.31784],["Sainz",7.00228,126.1951],["Sanghay",6.99802,126.1469],["Tagabakid",7.01303,126.35522],["Tagbinonga",7.06157,126.23393],["Taguibo",7.0416,126.19918],["Tamisan",6.84278,126.30277]]]
 return places
}
function mwCityVector(map,leaflet){
 const rings=matiMapMask().map(r=>r.map(([lat,lng])=>[lng,lat]))

 const style=map.getStyle()
 map.addSource('mw-exterior',{type:'geojson',tolerance:.15,data:{type:'Polygon',coordinates:rings}})
 map.addLayer({id:'mw-exterior',type:'fill',source:'mw-exterior',paint:{'fill-color':'#102431','fill-opacity':1,'fill-outline-color':'#6ea199'}})
 if(!style.sources.openmaptiles)return
 for(const l of style.layers){
  if(l.type==='symbol'&&['place','water_name','transportation_name','poi'].includes(l['source-layer']))map.setLayoutProperty(l.id,'visibility','none')
 }
 const features=[],seen=new Set()
 function add(name,point,type){
  if(!name||!globalThis.matiArea.contains(point)||/^(Street|Neighbourhood|Village|Hamlet|Quarter|Suburb|Purok|Sitio|Bridge)/i.test(type))return
  const label=name.split(' · ')[0].replace(/\s*\([\d., ]+\)$/,'').trim()
  const key=label.toLowerCase()+point.map(v=>v.toFixed(4)).join(',')
  if(!label||seen.has(key))return
  seen.add(key)
  features.push({type:'Feature',geometry:{type:'Point',coordinates:[point[1],point[0]]},properties:{name:label}})
 }
 for(const [name,y,x,type] of globalThis.matiLocations||[])add(name,[y,x],type)
 for(const row of globalThis.matiDirectory?.search('')||[])add(row.name,row.point,row.type)
 mwFitNames(map,leaflet,features,mwCityPlaces())
}
// Persist geographic anchors across tile changes. Only reproject on camera frames.
function mwFitNames(map,leaflet,features,places){
 const host=map.getContainer(),root=leaflet?leaflet.getContainer():host
 const wrap=document.createElement('div')
 wrap.className='mw-whole-names'
 wrap.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:'+(leaflet?405:1)
 wrap.setAttribute('aria-hidden','true')
 root.appendChild(wrap)
 const measure=document.createElement('canvas').getContext('2d')
 const font='500 12px system-ui,sans-serif'
 measure.font=font
 const pool=[],anchors=new Map(),local=new Set(),roads=new Map()
 let dead=false,dirty=true,timer=0,frame=0
 const nearby=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<240
 const project=leaflet?([x,y])=>leaflet.latLngToContainerPoint([y,x]):ll=>map.project(ll)
 function keep(name,ll,segment=null,kind='poi'){
  if(typeof name!=='string'||!name.trim()||!ll)return
  const key=kind+'|'+name+'|'+ll.map(v=>v.toFixed(6)).join(',')
  if(anchors.size>=6000||anchors.has(key)||!matiArea.contains([ll[1],ll[0]]))return
  if(segment){
   let same=roads.get(name)
   if(!same)roads.set(name,same=new Set())
   for(const other of same)if(Math.hypot(other.ll[0]-ll[0],other.ll[1]-ll[1])<.0012)return
  }
  anchors.set(key,{name,ll,segment,kind,w:Math.ceil(measure.measureText(name).width)+12})
  if(segment)roads.get(name).add(anchors.get(key))
 }
 for(const f of features){
  local.add(f.properties.name.toLowerCase())
  keep(f.properties.name,f.geometry.coordinates,null,'local')
 }
 for(const [name,y,x] of places)keep(name,[x,y],null,'place')
 function road(name,line){
  // Midpoints are independent of the viewport. Keep the endpoints to
  // recompute the screen angle with bearing and pitch.
  for(let j=1;j<line.length;j++){
   const a=line[j-1],b=line[j]
   const count=Math.min(32,Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.003)))
   for(let k=0;k<count;k++){
    const t=(k+.5)/count
    keep(name,[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],[a,b],'road')
   }
  }
 }
 function refresh(){
  timer=0
  if(dead||!map.getSource('openmaptiles')||map.getZoom()<11)return
  // Avoid querying every frame or waiting for all network activity to stop.
  const bounds=map.getBounds()
  for(const [key,a] of anchors)if((a.kind==='road'||a.kind==='poi')&&!bounds.contains(a.ll)){
   anchors.delete(key)
   if(a.segment){const same=roads.get(a.name);same.delete(a);if(!same.size)roads.delete(a.name)}
  }
  for(const sourceLayer of ['transportation_name','poi']){
   if(sourceLayer==='poi'&&map.getZoom()<14)continue
   for(const f of map.querySourceFeatures('openmaptiles',{sourceLayer})){
    if(anchors.size>=6000)break
    const name=f.properties.name_en||f.properties.name||f.properties.ref
    if(!name||typeof name!=='string')continue
    const g=f.geometry
    if(g.type==='Point'&&!local.has(name.toLowerCase()))keep(name,g.coordinates)
    else if(g.type==='LineString')road(name,g.coordinates)
    else if(g.type==='MultiLineString')for(const line of g.coordinates)road(name,line)
   }
  }
  dirty=true
  draw()
 }
 function queue(e){
  if(e?.type==='moveend'&&leaflet&&e.target===map)return
  if(dead||timer||e?.sourceId&&e.sourceId!=='openmaptiles')return
  timer=setTimeout(refresh,65)
 }
 function draw(){
  if(dead)return
  dirty=false
  const box=root.getBoundingClientRect(),W=root.clientWidth,H=root.clientHeight
  const z=leaflet?leaflet.getZoom()-1:map.getZoom()
  const visible=leaflet?.getBounds()
  let used=0,limit=H-8
  const blocks=[],done=new Set()
  for(const el of document.querySelectorAll('#driverGrip,#rideGrip,#driverTop,#tools,#safetyShield,#nearbyDrivers,.leaflet-control-zoom,.leaflet-marker-icon,.mw-vector-pin,.mw-navhead,.mw-navfooter,.credit,.mw-vector-credit')){
   const r=el.getBoundingClientRect()
   if(!r.height||r.right<=box.left||r.left>=box.right||r.bottom<=box.top||r.top>=box.bottom)continue
   if(el.matches('#driverGrip,#rideGrip')&&r.width>W*.6)limit=Math.min(limit,r.top-box.top-6)
   blocks.push([r.left-box.left-4,r.top-box.top-4,r.right-box.left+4,r.bottom-box.top+4])
  }
  function fit(item){
   const {name,ll,segment,kind,w}=item
   const road=!!segment,place=kind==='place'
   if(used>=65||done.has(item)||z<(place?0:road?11:14))return
   if(place&&(z>15||name==='Mati City'&&z>11.75))return
   if(leaflet&&!visible.contains([ll[1],ll[0]]))return
   const p=project(ll)
   if(!p||p.x<6||p.x>W-6||p.y<6||p.y>limit-4)return
   let angle=0
   if(road){
    const [a,b]=segment.map(project),dx=b.x-a.x,dy=b.y-a.y
    angle=Math.atan2(dx<0?-dy:dy,Math.abs(dx))
   }
   if(road&&[...roads.get(name)].some(other=>done.has(other)&&nearby(p,project(other.ll))))return
   const x=p.x,y=p.y-(road||place?0:15)
   const c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle))
   const a=(w*c+23*s)/2,b=(w*s+23*c)/2
   const bottom=Math.max(y+b,p.y+5)
   if(x-a<6||x+a>W-6||y-b<6||bottom>limit||blocks.some(r=>x+a>r[0]&&x-a<r[2]&&bottom>r[1]&&y-b<r[3]))return
   const el=pool[used]||(pool[used]=document.createElement('span'))
   if(!el.parentNode){
    el.style.cssText='position:absolute;top:0;left:0;display:block;white-space:nowrap;letter-spacing:0;text-shadow:0 0 3px #091824,0 1px 3px #091824,0 -1px 3px #091824;-webkit-text-size-adjust:100%'
    el.style.font=font
    el.style.lineHeight='18px'
    wrap.appendChild(el)
   }
   if(el.textContent!==name)el.textContent=name
   el.style.display='block'
   el.style.color=road||place?'#f2f6fa':'#ffe6ad'
   el.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%) rotate('+angle+'rad)'
   el.style.setProperty('--dot',road||place?'none':'block')
   if(road){
    for(let t=-w/2;t<=w/2;t+=10){
     const u=x+t*Math.cos(angle),v=y+t*Math.sin(angle)
     blocks.push([u-10,v-10,u+10,v+10])
    }
   }else blocks.push([x-a,y-b,x+a,bottom])
   used++;done.add(item)
  }
  // Directory points and streets share the same collision grid.
  for(const a of anchors.values())if(a.kind==='place')fit(a)
  for(const a of anchors.values())if(a.segment)fit(a)
  for(const a of anchors.values())if(!a.segment&&a.kind!=='place')fit(a)
  for(let i=used;i<pool.length;i++)pool[i].style.display='none'
 }
 const css=document.createElement('style')
 css.textContent='.mw-whole-names>span::after{content:"";display:var(--dot);position:absolute;top:20px;left:calc(50% - 4px);width:8px;height:8px;box-sizing:border-box;background:#ffd27a;border:1px solid #12212b;border-radius:50%}'
 wrap.append(css)
 function move(){dirty=true;if(leaflet)draw()}
 function render(){if(dirty)draw()}
 function resize(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw()})}
 const camera=leaflet||map
 camera.on('move',move);camera.on('resize',move)
 map.on('render',render);map.on('sourcedata',queue);map.on('moveend',queue);leaflet?.on('moveend',queue)
 const ro=new ResizeObserver(resize)
 for(const e of document.querySelectorAll('#driverPanel,#rideScroll'))ro.observe(e)
 map.once('remove',()=>{
  dead=true;clearTimeout(timer);cancelAnimationFrame(frame);ro.disconnect()
  camera.off('move',move);camera.off('resize',move);map.off('render',render);map.off('sourcedata',queue);map.off('moveend',queue);leaflet?.off('moveend',queue);wrap.remove()
 })
 refresh();draw()
}

const stops=globalThis.matiLocations?.map(([,lat,lon])=>[lat,lon])??[[6.95012,126.21707],[6.9568,126.20755],[6.95196,126.21626],[6.95744,126.20773],[6.92443,126.28302],[6.93227,126.25522]]
function inside(p){return globalThis.matiArea.contains(p)}
function rounded(p){return p.map(z=>Math.round(z*10000)/10000)}
function customFare(pin,b,v,n){
 const to=Array.isArray(b)?b:stops[b]
 const km=Math.hypot((pin[0]-to[0])*111,(pin[1]-to[1])*110.4)*1.25
 return {fare:Math.round(([55,26,23][v]+km*[14,9,7][v])/5)*5*(v===2?n:v===0&&(n>4||typeof carSeats!=="undefined"&&carSeats===6)?1.2:1),minutes:Math.ceil(3+km*[2.6,2.8,3.2][v])}
}

// Pure route calculations are shared by the PWA and native WebView.
const mwNavigation=(()=>{
 const providerNames={tomtom:'TomTom',ors:'OpenRouteService',geoapify:'Geoapify',valhalla:'Valhalla',osrm:'OSRM'}
 const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180
 const rad=n=>n*Math.PI/180
 function distance(a,b){
  const dy=rad(b[0]-a[0]),dx=rad(b[1]-a[1])
  const h=Math.sin(dy/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dx/2)**2
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)))
 }
 function angleDiff(a,b){
  if(!Number.isFinite(a)||!Number.isFinite(b))return null
  const d=Math.abs((((a-b)%360)+540)%360-180)
  return Math.min(180,d)
 }
 function smoothHeading(current,target,elapsed=1000){
  if(!Number.isFinite(target))return current
  const norm=((target%360)+360)%360
  if(!Number.isFinite(current))return norm
  const delta=(((norm-current+540)%360)+360)%360-180
  if(Math.abs(delta)>110||elapsed>4000)return norm
  const alpha=Math.abs(delta)>35?.72:.45
  return (((current+delta*alpha)%360)+360)%360
 }
 function metric(meters){
  return meters<1000?Math.round(Math.max(0,meters)/10)*10+' m':(meters/1000).toFixed(1)+' km'
 }
 function parse(data){
  const row=data?.routes?.[0]
  if(data?.code!=='Ok'||!row||!Number.isFinite(row.distance)||row.distance<0||!Number.isFinite(row.duration)||row.duration<0)throw Error('No road route')
  let points=row.geometry?.coordinates?.map(p=>Array.isArray(p)?[p[1],p[0]]:null)
  if(!points||points.length<2||!points.every(valid))throw Error('Invalid road geometry')
  // Prefer the full connected street geometry when the overview omits bends.
  const parts=row.legs?.flatMap?.(l=>l?.steps||[]).map(s=>s?.geometry?.coordinates)
  let stepGeometry=null
  if(parts?.length&&parts.every(part=>Array.isArray(part)&&part.length)){
   const street=[],starts=[]
   for(const part of parts){
    starts.push(Math.max(0,street.length-1))
    for(const [i,p] of part.entries()){
     const point=[p?.[1],p?.[0]]
     if(!valid(point)||(!i&&street.length&&distance(street.at(-1),point)>3))throw Error('Disconnected road geometry')
     if(!street.length||distance(street.at(-1),point)>.01)street.push(point)
    }
   }
   if(street.length>=2&&distance(points[0],street[0])<3&&distance(points.at(-1),street.at(-1))<3){points=street;stepGeometry=starts}
  }
  const cumulative=[0]
  for(let i=1;i<points.length;i++)cumulative.push(cumulative[i-1]+distance(points[i-1],points[i]))
  if(!cumulative.at(-1)&&row.distance>1)throw Error('Empty road geometry')
  if(!Array.isArray(row.legs)||!row.legs.length)throw Error('Missing route legs')
  let stepDistance=0
  const steps=[]
  for(const leg of row.legs){
   if(!Array.isArray(leg.steps)||!leg.steps.length)throw Error('Missing route instructions')
   for(const step of leg.steps){
    const turn=step.maneuver,position=turn?.location
    if(!turn||typeof turn.type!=='string'||!Array.isArray(position)||!valid([position[1],position[0]])||!Number.isFinite(step.distance)||step.distance<0||!Number.isFinite(step.duration)||step.duration<0)throw Error('Invalid route instructions')
    steps.push({at:stepDistance,geometryAt:stepGeometry?cumulative[stepGeometry[steps.length]]:null,distance:step.distance,duration:step.duration,name:String(step.name||step.ref||'').slice(0,140),instruction:typeof step.instruction==='string'?step.instruction.trim().slice(0,400):'',position:[position[1],position[0]],type:turn.type,modifier:turn.modifier||'',exit:turn.exit})
    stepDistance+=step.distance
   }
  }
  return {points,cumulative,length:cumulative.at(-1),distance:row.distance,duration:row.duration,steps,progress:0,offRoute:0}
 }
 function segmentBearing(points,i){
  let lo=i-1,hi=i
  while(distance(points[lo],points[hi])<3&&(lo>0||hi<points.length-1)){
   if(hi<points.length-1)hi++
   if(distance(points[lo],points[hi])<3&&lo>0)lo--
  }
  return bearing(points[lo],points[hi])
 }
 function project(route,pos,minimum=0,maximum=route.length,heading=null){
  let best=null
  const scale=Math.cos(rad(pos[0])),useHeading=Number.isFinite(heading)
  for(let i=1;i<route.points.length;i++){
   const start=route.cumulative[i-1],length=route.cumulative[i]-start
   if(!length||route.cumulative[i]<minimum||start>maximum)continue
   const a=route.points[i-1],b=route.points[i],dy=b[0]-a[0],dx=(b[1]-a[1])*scale
   let fraction=((pos[0]-a[0])*dy+(pos[1]-a[1])*scale*dx)/(dy*dy+dx*dx)
   fraction=Math.max(0,(minimum-start)/length,Math.min(1,(maximum-start)/length,fraction))
   fraction=Math.min(1,fraction)
   const point=[a[0]+(b[0]-a[0])*fraction,a[1]+(b[1]-a[1])*fraction]
   const away=distance(pos,point),along=start+fraction*length
   const segBearing=segmentBearing(route.points,i)
   const diff=useHeading&&segBearing!=null?angleDiff(heading,segBearing):null
   const score=away+(diff!=null&&diff>45?Math.min(55,(diff-45)*.45):0)
   // Keep the earlier segment at a crossing; a later GPS fix can advance it.
   if(!best||score<best.score-1)best={away,along,point,index:i,bearing:segBearing,score}
  }
  if(!best)return null
  return {away:best.away,along:best.along,point:best.point,index:best.index,bearing:best.bearing}
 }
 function maneuverInstruction(step){
  if(!step)return {text:'Continue to your stop',kind:'straight'}
  if(/^(?:unnamed(?: road| street)?|unknown|undefined|null|[-–—]+)$/i.test(step.name?.trim()))step={...step,name:''}
  const name=step.name?' onto '+step.name:'',modifier=String(step.modifier||'')
  const side=modifier.includes('left')?'left':modifier.includes('right')?'right':'straight'
  if(step.type==='arrive')return {text:'Your stop is ahead',kind:'arrive'}
  if(step.type==='depart'||step.type==='new name'||step.type==='notification')return {text:step.name?'Continue on '+step.name:'Continue on the road',kind:'straight'}
  if(modifier==='uturn')return {text:'Make a U-turn'+name,kind:'uturn'}
  if(step.type==='roundabout'||step.type==='rotary')return {text:'At the roundabout'+(Number.isInteger(step.exit)?', take exit '+step.exit:'')+name,kind:'roundabout'}
  if(step.type==='exit roundabout'||step.type==='exit rotary')return {text:'Exit the roundabout'+name,kind:'roundabout'}
  if(step.type==='merge')return {text:'Merge'+(side==='straight'?'':' '+side)+name,kind:side==='straight'?'straight':'slight-'+side}
  if(step.type==='fork')return {text:'Keep '+side+name,kind:side==='straight'?'straight':'slight-'+side}
  if(step.type==='on ramp'||step.type==='off ramp')return {text:'Take the '+(step.type==='on ramp'?'ramp':'exit')+(side==='straight'?'':' on the '+side)+name,kind:side==='straight'?'straight':'slight-'+side}
  if(side==='straight')return {text:step.name?'Continue on '+step.name:'Continue straight',kind:'straight'}
  if(modifier.startsWith('slight'))return {text:'Keep '+side+name,kind:'slight-'+side}
  if(modifier.startsWith('sharp'))return {text:'Turn sharply '+side+name,kind:'sharp-'+side}
  return {text:'Turn '+side+name,kind:side}
 }
 function instruction(step){
  const result=maneuverInstruction(step)
  return step?.instruction?{...result,text:step.instruction}:result
 }
 // Traffic indices use the exact provider geometry rather than the
 // deduplicated step geometry. Never infer unreported free-flow conditions.
 function trafficData(value){
  if(value.provider!=='tomtom'||!Array.isArray(value.trafficSections)||value.trafficSections.length>200)return null
  const raw=value.route.routes[0].geometry.coordinates,points=raw.map(p=>[p[1],p[0]]),offsets=[0]
  for(let i=1;i<points.length;i++)offsets.push(offsets[i-1]+distance(points[i-1],points[i]))
  let covered=0
  const sections=[]
  for(const item of value.trafficSections){
   const start=item?.startPointIndex,end=item?.endPointIndex,magnitude=item?.magnitudeOfDelay
   if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>=points.length||!Number.isInteger(magnitude)||magnitude<0||magnitude>4||(covered+=end-start+1)>48000)return null
   sections.push({start,end,magnitude})
  }
  return {points,offsets,sections}
 }
 function parseAlternatives(list){
  if(!Array.isArray(list)||list.length<=1)return []
  const out=[]
  for(const item of list.slice(0,3)){
   if(!item||!Number.isInteger(item.index)||!Number.isFinite(item.duration)||item.duration<0||!Number.isFinite(item.distance)||item.distance<0)continue
   const rawCoords=item.route?.routes?.[0]?.geometry?.coordinates||item.geometry?.coordinates
   const coords=Array.isArray(rawCoords)?rawCoords.map(p=>Array.isArray(p)?[p[1],p[0]]:null).filter(valid):[]
   out.push({
    index:item.index,
    duration:item.duration,
    distance:item.distance,
    trafficDelaySeconds:Number.isFinite(item.trafficDelaySeconds)&&item.trafficDelaySeconds>=0?item.trafficDelaySeconds:null,
    label:typeof item.label==='string'?item.label.slice(0,80):'',
    deltaSeconds:Number.isFinite(item.deltaSeconds)?item.deltaSeconds:0,
    deltaMeters:Number.isFinite(item.deltaDistance)?item.deltaDistance:Number.isFinite(item.deltaMeters)?item.deltaMeters:0,
    points:coords.length>=2?coords:[]
   })
  }
  return out
 }
 function remainingTraffic(route){
  if(!route?.traffic?.sections?.length)return []
  const {points,offsets,sections}=route.traffic
  const progress=route.length>0?Math.max(0,Math.min(1,route.progress/route.length))*offsets.at(-1):0
  const result=[]
  for(const section of sections){
   if(offsets[section.end]<progress||section.start!==section.end&&offsets[section.end]===progress)continue
   let start=section.start
   while(start<section.end&&offsets[start+1]<=progress)start++
   const geometry=points.slice(start,section.end+1)
   if(start<section.end&&progress>offsets[start]){
    const fraction=(progress-offsets[start])/(offsets[start+1]-offsets[start])
    geometry[0]=[points[start][0]+(points[start+1][0]-points[start][0])*fraction,points[start][1]+(points[start+1][1]-points[start][1])*fraction]
   }
   result.push({magnitude:section.magnitude,points:geometry})
  }
  return result.sort((a,b)=>a.magnitude-b.magnitude)
 }
 function trafficIndicator(road,now,offline,passenger,loading=false){
  if(!road)return {state:'pending',fresh:false,source:'unavailable',severe:false,updatedAt:null,text:offline?'Traffic unavailable offline':loading?'Checking route traffic':passenger?'Waiting for driver route · Traffic pending':'Start navigation for route traffic'}
  if(offline)return {state:'stale',fresh:false,source:road.trafficSource||'unavailable',severe:false,updatedAt:road.trafficUpdatedAt||null,label:'Offline',text:'Traffic unavailable offline'}
  // Leaving the loaded road invalidates its traffic estimate for this position;
  // it does not establish that the provider's traffic feed is stale.
  if(road.offRoute>=2)return {state:'pending',label:loading?'Updating route':'Route update pending',fresh:false,source:road.trafficSource||'unavailable',severe:false,updatedAt:road.trafficUpdatedAt||null,text:loading?'Finding a road route from your location':'Off route · Waiting for an updated road route'}
  if(road.provider!=='tomtom')return {state:'unknown',fresh:false,source:'unavailable',severe:false,updatedAt:null,text:(providerNames[road.provider]||'Road')+' road estimate · No live traffic'}
  if(road.trafficSource==='historical')return {state:'historical',label:'Historical estimate',fresh:false,source:'historical',severe:false,updatedAt:road.generatedAt||null,text:'TomTom historical estimate · No live traffic'}
  if(!road.trafficAware||now>=road.freshUntil)return {state:'stale',fresh:false,source:road.trafficSource||'live',severe:false,updatedAt:road.trafficUpdatedAt||road.generatedAt||null,text:'TomTom estimate · Traffic update pending'}
  const sections=remainingTraffic(road),severity=Math.max(0,...sections.map(s=>s.magnitude)),delay=road.trafficDelaySeconds
  const updatedAt=road.trafficUpdatedAt||road.generatedAt||null
  // Report an explicit zero even if no street sections were returned.
  // Keep the map neutral because street-level coverage is unknown.
  if(delay===0&&!road.traffic)return {state:'unknown',label:'No reported delay',fresh:true,source:'live',severe:false,updatedAt,text:'TomTom traffic ETA · Street data unavailable'}
  // The trip delay is a route-wide estimate. Never assign it to a street.
  const delayLevel=delay>=300||delay>=120&&delay>=road.duration*.3?3:delay>=120?2:delay>0?1:0
  const level=Math.max(severity,delayLevel)
  const state=level>=3?'major':level===2?'moderate':level===1?'minor':sections.length||delay===null||!road.traffic?'unknown':'clear'
  const note=delay>0?Math.max(1,Math.ceil(delay/60))+' min delay at last update':severity>0?'Reported road incident':sections.length?'Traffic severity unknown':delay===0&&road.traffic?'No reported delay':'Delay data unavailable'
  const label=severity===4?'Closure / indefinite delay':({major:'Heavy traffic',moderate:'Moderate traffic',minor:'Minor delay',clear:'No reported delay',unknown:'Traffic unavailable'})[state]
  return {state,label,fresh:true,source:'live',severe:severity===4,updatedAt,text:'TomTom traffic ETA · '+note}
 }
 function snapshot(value,now,trip){
  if(value?.status!=='ready'||!Object.keys(providerNames).includes(value.provider)||!['string','number'].includes(typeof value.revision))return null
  if(!Number.isFinite(now)||![value.generatedAt,value.freshUntil,value.expiresAt].every(Number.isFinite)||value.generatedAt>now+5000||value.generatedAt<=0||value.freshUntil<value.generatedAt||value.expiresAt<=now||value.expiresAt<value.freshUntil||value.expiresAt-value.generatedAt>600000)return null
  if(trip&&(value.tripId&&value.tripId!==trip.id||value.stage!=null&&value.stage!==trip.s))return null
  const route=parse(value.route)
  const rawSource=['live','historical','unavailable'].includes(value.trafficSource)?value.trafficSource:null
  const trafficSource=value.provider==='tomtom'?(rawSource||(value.trafficAware===true?'live':'unavailable')):'unavailable'
  const trafficAware=value.provider==='tomtom'&&value.trafficAware===true&&trafficSource==='live'
  const alternatives=parseAlternatives(value.alternatives)
  const selectedIndex=Number.isInteger(value.selectedIndex)&&value.selectedIndex>=0?value.selectedIndex:0
  return {...route,geometryOnly:value.geometryOnly===true,provider:value.provider,trafficAware,trafficSource,trafficOptimized:trafficAware&&value.trafficOptimized!==false,trafficUpdatedAt:Number.isFinite(value.trafficUpdatedAt)?value.trafficUpdatedAt:(trafficAware?value.generatedAt:null),historicDuration:Number.isFinite(value.historicDuration)?value.historicDuration:null,trafficDelaySeconds:Number.isFinite(value.trafficDelaySeconds)&&value.trafficDelaySeconds>=0?value.trafficDelaySeconds:null,traffic:trafficAware?trafficData(value):null,roadAccess:value.roadAccess&&typeof value.roadAccess==='object'?value.roadAccess:null,adaptiveRefreshMs:Number.isFinite(value.adaptiveRefreshMs)?value.adaptiveRefreshMs:90000,idleRefreshMs:Number.isFinite(value.idleRefreshMs)?value.idleRefreshMs:300000,alternatives,selectedIndex,generatedAt:value.generatedAt,freshUntil:value.freshUntil,expiresAt:value.expiresAt,revision:String(value.revision),attribution:typeof value.attribution==='string'?value.attribution.slice(0,240):''}
 }
 function guidance(route){
  let passed=route.distance*(route.length?Math.min(1,route.progress/route.length):1)
  const geometryIndex=route.steps[0].geometryAt==null||!route.length?-1:route.steps.findIndex((step,i)=>
   i===route.steps.length-1||route.steps[i+1].geometryAt>route.progress)
  if(geometryIndex>=0){
   const step=route.steps[geometryIndex],end=route.steps[geometryIndex+1]?.geometryAt??route.length
   const length=end-step.geometryAt
   passed=step.at+(length>0?step.distance*(route.progress-step.geometryAt)/length:0)
   passed=Math.min(route.distance,passed)
  }
  const index=Math.max(0,route.steps.findIndex((s,i)=>{
   if(i===route.steps.length-1)return true
   const nextStep=route.steps[i+1]
   if(passed<=2&&s.type==='depart'&&s.distance===0&&nextStep.type!=='arrive'&&nextStep.at<=2)return true
   return nextStep.at>passed+2
  }))
  const current=route.steps[index],next=route.steps[index+1],after=route.steps[index+2]
  const remaining=Math.max(0,route.distance-passed)
  const continuation=next?.type==='arrive'&&remaining>45
  const turn=continuation?{text:current.name?'Continue on '+current.name:'Continue to your stop',kind:'straight'}:instruction(next||current)
  const following=!continuation&&next&&after&&after.type!=='arrive'&&(after.at-next.at)<=250?{...instruction(after),distance:Math.max(0,after.at-next.at)}:null
  const currentFraction=current.distance?Math.max(0,Math.min(1,1-(passed-current.at)/current.distance)):0
  const duration=current.duration*currentFraction+route.steps.slice(index+1).reduce((sum,step)=>sum+step.duration,0)
  return {...turn,index,maneuverPosition:(next||current).position,nextDistance:Math.max(0,(next?.at??route.distance)-passed),remaining,duration,continuation,following}
 }
 function bearing(a,b){
  if(!valid(a)||!valid(b)||distance(a,b)<3)return null
  const y=Math.sin(rad(b[1]-a[1]))*Math.cos(rad(b[0]))
  const x=Math.cos(rad(a[0]))*Math.sin(rad(b[0]))-Math.sin(rad(a[0]))*Math.cos(rad(b[0]))*Math.cos(rad(b[1]-a[1]))
  return (Math.atan2(y,x)*180/Math.PI+360)%360
 }
 // Prefer measured heading. At rest, use the road ahead as a camera
 // reference only. This is never reported as the vehicle's direction.
 function roadBearing(route,pos){
  if(!route||!pos||route.offRoute||route.length-route.progress<5)return null
  const here=project(route,pos,route.progress,route.progress)
  if(!here||here.away>35)return null
  const at=Math.min(route.length,route.progress+22)
  const ahead=project(route,pos,at,at)
  return ahead?bearing(here.point,ahead.point):null
 }
 function voiceEligible(s){
  return s?.enabled===true&&[2,4].includes(s.stage)&&s.hasGps===true&&Number.isFinite(s.accuracy)&&s.accuracy<=35&&s.accuracy>=0&&Number.isFinite(s.fixExpiresAt)&&Number.isFinite(s.now)&&s.fixExpiresAt>s.now&&s.routeReady===true&&s.offRoute===0&&!s.routing&&!s.hidden&&!s.offline
 }
 const arrivalPhrases={en:{
  2:['You are approaching the passenger pickup location.','Your passenger pickup point is approximately 200 meters ahead.','You have arrived at the pickup location.'],
  4:['You are approaching your destination.','Your destination is approximately 200 meters ahead.','You have arrived at your destination.']
 }}
 function arrivalCue(stage,display,gap,accuracy,previous=0,locale='en'){
  if(![2,4].includes(stage)||!display||!Number.isFinite(gap)||!Number.isFinite(accuracy)||accuracy>30||gap>display.remaining+40)return null
  if(!['straight','arrive'].includes(display.kind)&&display.nextDistance<=100)return null
  const level=display.remaining<=30&&gap<=35&&accuracy<=20?3:display.remaining<=210?2:display.remaining<=500?1:0
  if(level<=previous||!level)return null
  const phrase=(arrivalPhrases[locale]||arrivalPhrases.en)[stage][level-1]
  return {level,text:level===2&&display.remaining<155?phrase.replace('200',String(Math.max(10,Math.round(display.remaining/10)*10))):phrase}
 }
 function voiceCue(display){
  if(!display||typeof display.text!=='string'||!display.text.trim()||!Number.isFinite(display.nextDistance)||display.nextDistance<0)return null
  const distance=display.nextDistance
  const band=distance<=25?'now':distance<=70?'near':distance<=250?'approach':distance<=600?'prepare':'far'
  const kilometres=Number((distance/1000).toFixed(1))
  const amount=distance<1000?Math.max(10,Math.round(distance/10)*10)+' metres':kilometres+(kilometres===1?' kilometre':' kilometres')
  const action=display.text.replace(/[.!?]+$/,'')
  const text=display.continuation?action+' for '+amount+'.':display.kind==='arrive'&&distance<=35?'Your stop is ahead.':band==='now'?action+'.':'In '+amount+', '+action.charAt(0).toLowerCase()+action.slice(1)+'.'
  return {key:String(display.index)+':'+band,band,text}
 }
 function waze(point){
  if(!valid(point))return ''
  return 'https://waze.com/ul?ll='+encodeURIComponent(point.join(','))+'&navigate=yes&utm_source=matiwheels'
 }
 const deviationGap=3000
 const deviationThreshold=accuracy=>Math.max(22,accuracy*1.6)
 function retryDelay({now,lastRequest,nextRequestAt,reason,failures=0,waiting=false}){
  const gap=reason==='refresh'?90000:reason==='off-route'||waiting?deviationGap:30000
  // Recover after transient failures throughout an active trip, with a capped
  // backoff rather than a permanent stop after the third failed request.
  const backoff=failures&&!waiting?Math.min(300000,30000*2**Math.min(failures,4)):0
  return Math.max(0,nextRequestAt-now,lastRequest+Math.max(gap,backoff)-now)
 }
 function requestOutcome(state,ready){
  const reason=state?.reason
  if(state?.status==='waiting'||['route-pending','request-throttled'].includes(reason))return 'waiting'
  // A retained route is drawable even when the latest provider request failed.
  if(ready&&(!reason||['traffic-aware','fallback-no-live-traffic'].includes(reason)))return 'ready'
  return ['provider-retry-compact','provider-timeout','provider-unavailable','provider-cooldown'].includes(reason)?'retry':'unavailable'
 }
 // Smooth small drift at rest without averaging a moving vehicle back
 // toward a stale fix. Speed is in m/s, accuracy and displacement in m.
 function filterPosition(previous,oldAccuracy,fix,accuracy,elapsed){
  const pos=fix.pos
  if(!previous||elapsed<=0||elapsed>4000||accuracy>35||oldAccuracy>35)return pos
  const step=distance(previous,pos)
  if(step>=Math.max(6,accuracy)||fix.speed>=1.5&&accuracy<=25)return pos
  const weight=(oldAccuracy**2+1)/(oldAccuracy**2+accuracy**2+2)
  const alpha=Math.max(.25,Math.min(.85,weight))
  return [previous[0]+(pos[0]-previous[0])*alpha,previous[1]+(pos[1]-previous[1])*alpha]
 }
 function course(anchor,pos,accuracy,fix,current){
  const moved=anchor&&distance(anchor,pos)>=Math.max(7,accuracy*1.25)
  const stopped=Number.isFinite(fix.speed)&&fix.speed<1.5
  const measured=Number.isFinite(fix.heading)&&fix.heading>=0&&fix.heading<360
  const reliable=fix.speed>=1.5||moved||current===null
  const angle=stopped?null:measured&&reliable?fix.heading:moved?bearing(anchor,pos):null
  return {anchor:!anchor||moved||stopped?pos:anchor,angle}
 }
 function canSnap(accuracy,away){
  return accuracy<=20&&away<=Math.min(15,Math.max(5,accuracy*1.2))
 }
 // Road-aware map matching that always preserves original raw GPS coordinates.
 function mapMatch(route,rawPos,accuracy=100,heading=null){
  if(!valid(rawPos))return null
  if(!route||!route.length||route.offRoute>0||!Number.isFinite(accuracy)||accuracy>35){
   return {raw:rawPos.slice(),matched:rawPos.slice(),snapped:false,awayMeters:null,alongMeters:route?.progress||0,bearing:null}
  }
  const minAlong=Math.max(0,(route.progress||0)-35)
  const maxAlong=Math.min(route.length,(route.progress||0)+150)
  const proj=project(route,rawPos,minAlong,maxAlong,heading)
  const snapLimit=Math.min(25,Math.max(8,accuracy*1.25))
  const ok=!!proj&&proj.away<=snapLimit
  return {
   raw:rawPos.slice(),
   matched:ok?proj.point.slice():rawPos.slice(),
   snapped:ok,
   awayMeters:proj?Math.round(proj.away):null,
   alongMeters:proj?proj.along:(route.progress||0),
   bearing:proj?.bearing??null,
  }
 }
 function routeProgress(route){
  if(!route||!Number.isFinite(route.distance)||route.distance<=0)return {percent:0,passedMeters:0,remainingMeters:0}
  const ratio=route.length>0?Math.max(0,Math.min(1,(route.progress||0)/route.length)):0
  const passedMeters=Math.round(route.distance*ratio)
  const remainingMeters=Math.max(0,Math.round(route.distance-passedMeters))
  return {percent:Math.round(ratio*100),passedMeters,remainingMeters}
 }
 function gpsSignal(accuracy,fresh){
  if(!fresh||!Number.isFinite(accuracy)||accuracy<0)return {level:'paused',label:'GPS paused'}
  const m=Math.round(accuracy)
  if(accuracy<=15)return {level:'strong',label:'Strong GPS · ±'+m+' m'}
  if(accuracy<=35)return {level:'good',label:'Good GPS · ±'+m+' m'}
  return {level:'weak',label:'Weak GPS · ±'+m+' m'}
 }
 return {deviationGap,deviationThreshold,filterPosition,course,canSnap,mapMatch,routeProgress,gpsSignal,distance,angleDiff,smoothHeading,metric,parse,snapshot,project,instruction,guidance,bearing,roadBearing,voiceEligible,voiceCue,arrivalCue,waze,remainingTraffic,trafficIndicator,retryDelay,requestOutcome}
})()

// Build one exterior mask for the mainland and islands. Adjacent barangays
// share reversed edges, which must not become seams or invalid touching holes.
let cityMask
function matiMapMask(){
 if(cityMask)return cityMask
 const edges=new Map()
 for(const ring of globalThis.matiArea.outlines()){
  let a=ring[ring.length-1]
  for(const b of ring){
   const reverse=b+'|'+a
   if(!edges.delete(reverse))edges.set(a+'|'+b,[a,b])
   a=b
  }
 }
 const next=new Map(Array.from(edges.values(),([a,b])=>[String(a),b]))
 const rings=[[[-70,50],[75,50],[75,179],[-70,179],[-70,50]]]
 while(next.size){
  let key=next.keys().next().value
  const first=key,ring=[]
  while(next.has(key)){
   const point=next.get(key)
   ring.push(point);next.delete(key);key=String(point)
  }
  if(first===key&&ring.length>=3)rings.push([...ring,ring[0]])
 }
 cityMask=rings
 return rings
}

// Nearby vehicle markers use only the public map fields. The location remains
// anchored to its confirmed point even when collocated badges are spread apart.
const mwNearbyVehicles=(()=>{
 const names=['Car','Motorcycle','Pedicab']
 const paths=[
  '<path d="m5 10 2-5h10l2 5M4 10h16v8H4zM7 18v2m10-2v2M7 13h1m8 0h1M7 10h10"/>',
  '<circle cx="5" cy="17" r="3"/><circle cx="19" cy="17" r="3"/><path d="m5 17 4-8h5l5 8M8 11l5 6H5m9-8-1-4h3M8 8h3"/>',
  '<circle cx="5" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M5 18 9 9h4v9H5m8-12h8v9h-8M12 6V3h9M8 9H6m4 0 3 9"/>'
 ]
 const icon=vehicle=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[vehicle]+'</svg>'
 function normalize(rows,now=Date.now()){
  const found=new Map()
  for(const row of Array.isArray(rows)?rows:[]){
   if(!row||typeof row.ref!=='string'||!row.ref||row.ref.length>160||!Number.isInteger(row.vehicle)||!names[row.vehicle]||
      !Array.isArray(row.point)||row.point.length!==2||!row.point.every(Number.isFinite)||Math.abs(row.point[0])>90||Math.abs(row.point[1])>180||
      !Number.isFinite(row.availableUntil)||row.availableUntil<=now||!Number.isFinite(row.locationAt)||row.locationAt<=0)continue
   found.set(row.ref,{ref:row.ref,vehicle:row.vehicle,point:row.point.slice(),locationAt:row.locationAt,availableUntil:row.availableUntil,
    stationary:row.stationary===true||now-row.locationAt>=30000,own:row.own===true,status:row.status==='busy'?'busy':'available'})
  }
  const result=[...found.values()].sort((a,b)=>a.ref.localeCompare(b.ref)),groups=new Map()
  for(const row of result){
   const key=row.point.map(value=>value.toFixed(5)).join(',')
   const group=groups.get(key)||[];group.push(row);groups.set(key,group)
  }
  for(const group of groups.values()){
   // The GPS anchor never moves. Only fan out labels sharing one point.
   const center=group.find(row=>row.own)||group[0]
   center.offset=[0,0]
   const others=group.filter(row=>row!==center)
   others.forEach((row,i)=>{
    const angle=others.length===1?0:i*Math.PI/(others.length-1)
    const radius=Math.max(76,Math.ceil((others.length-1)*46/Math.PI))
    row.offset=[Math.round(Math.cos(angle)*radius),-Math.round(Math.sin(angle)*radius)]
   })
  }
  return result
 }
 function label(row,now=Date.now()){
  const minutes=Math.max(0,Math.floor((now-row.locationAt)/60000))
  const time=minutes?minutes+' min ago':'just now'
  return (row.own?'You · ':'')+names[row.vehicle]+' · '+(row.status==='busy'?'Busy':'Online')+' · '+
   (row.stationary?'Last confirmed location, ':'Location updated ')+time
 }
 function html(row){
  const offset=row.offset||[0,0]
  const [x,y]=offset
  const line=x||y?'<span aria-hidden="true" class="mw-nearby-link" style="width:'+Math.hypot(x,y)+'px;transform:rotate('+Math.atan2(y,x)+'rad)"></span>':''
  return line+'<span class="mw-nearby-pin mw-nearby-v'+row.vehicle+(row.stationary?' is-stationary':'')+(row.own?' is-own':'')+(row.status==='busy'?' is-busy':'')+'" style="--nearby-x:'+offset[0]+'px;--nearby-y:'+offset[1]+'px">'+icon(row.vehicle)+'</span>'
 }
 return {names,icon,normalize,label,html}
})()
globalThis.mwNearbyVehicles=mwNearbyVehicles

function streets(node,onPin,onNote,options={}){
 const stage=node.parentElement,creditNode=node.querySelector('.credit')
 // SVG keeps these few route paths crisp and avoids a queued canvas redraw
 // touching a destroyed context when a mobile WebView changes trip screens.
 // Keep pinch gestures live, but avoid independent CSS zoom transitions
 // on the marker pane after Leaflet has already changed its projection.
 const mask=matiMapMask()
 const city=L.latLngBounds(mask.slice(1).flat()).pad(.025)
 const m=L.map(node,{zoomSnap:0.25,zoomAnimation:false,markerZoomAnimation:false,boxZoom:false,preferCanvas:false,maxBounds:city,maxBoundsViscosity:1,bounceAtZoomLimits:false,minZoom:5,maxZoom:19,attributionControl:false,scrollWheelZoom:false})
 const tiles=L.tileLayer('/mw-map-hotfix-f6de26b/coast7/tiles/{z}/{x}/{y}.svg?passengerDark=18',{minZoom:10,maxNativeZoom:14,bounds:[[6.84,126.09],[7.05,126.39]],maxZoom:19,keepBuffer:3,updateWhenIdle:false,updateInterval:120,referrerPolicy:'origin'}).addTo(m)
 // Show the service limit without covering roads or labels beyond it.
 // The first ring is the old mask's outer rectangle, not a city outline.
 const pane=m.createPane('matiBoundary')
 pane.style.zIndex='350';pane.style.pointerEvents='none'
 mwCityView(m,mask)
 function fitTrip(points,options){
  const handle=passenger&&document.getElementById('rideGrip')
  if(handle?.offsetHeight&&node.clientHeight){
   const panel=handle.getBoundingClientRect()
   const side=getComputedStyle(handle).getPropertyValue('--mapLeft')
   const topCard=stage.parentElement.querySelector('.routeFields')
   const pill=document.getElementById('routePill')
   const upper=Math.max(0,...[topCard,pill].filter(c=>c&&!c.closest("#rideScroll")).map(c=>c.getBoundingClientRect().bottom))
   const top=side?40:Math.max(upper+26,options.paddingTopLeft?.[1]||32)
   const bottom=side?60:Math.max(38,node.clientHeight-panel.top+(document.getElementById('bookingRoad')?.offsetHeight?66:30))
   const available=node.clientHeight-top-bottom
   if(available<20)return
   options={...options,padding:[0,0],paddingTopLeft:[side?panel.right+36:48,top],paddingBottomRight:[46,bottom]}
  }
  
  if(passenger&&Array.isArray(points)&&points.length>2&&node.clientWidth<700&&document.getElementById('rideGrip')?.offsetHeight){
 const rect=node.getBoundingClientRect(),panelY=document.getElementById('rideGrip').getBoundingClientRect().top;
 const free=Math.min(rect.height,panelY-rect.top);
 if(free>305&&rect.width>260){const topPad=Math.max(68,...['routePill','nearbyDrivers','safetyShield'].map(id=>{const r=document.getElementById(id)?.getBoundingClientRect();return r?.height&&r.bottom<rect.top+free*.42?r.bottom-rect.top+30:0}));
 const basePad=document.getElementById('bookingRoad')?.offsetHeight?86:58;
 if(free-topPad-basePad>155)options={...options,padding:[0,0],paddingTopLeft:[42,topPad],paddingBottomRight:[42,rect.height-free+basePad]};}
 }
 const holdRoute=passenger&&!tripInfo&&Array.isArray(points)&&points.length>2&&bookingPath?.length&&bookingStops;
 if(holdRoute&&m._mwFittedPair===bookingStops&&m.getZoom()>=8){
 const bounds=L.latLngBounds(points),a=m.latLngToContainerPoint(bounds.getNorthWest()),b=m.latLngToContainerPoint(bounds.getSouthEast());
 const tl=L.point(options.paddingTopLeft||options.padding||[42,42]),br=L.point(options.paddingBottomRight||options.padding||[42,42]);
 const size=m.getSize(),right=size.x-br.x,bottom=size.y-br.y;
 if(b.x-a.x<=right-tl.x&&b.y-a.y<=bottom-tl.y){
 const dx=Math.min(0,a.x-tl.x)||Math.max(0,b.x-right),dy=Math.min(0,a.y-tl.y)||Math.max(0,b.y-bottom);
 if(Math.abs(dx)>1||Math.abs(dy)>1)m.panBy([dx,dy],{animate:false});
 return;
 }
 }
 m.fitBounds(points,options);if(passenger)m._mwFittedPair=holdRoute?bookingStops:null
  
 }
 const passenger=options.passenger===true
 const canRoute=passenger||typeof options.requestRoute==='function'
 const names=globalThis.matiLocations?.map(row=>row[0])??['Mati Baywalk','Mati Public Market','City Hall','Bus Terminal','Dahican Beach','DOrSU']
 let pickup,dest,link,last='',edit=false,car=null,frame=0,expiry=0,fixAt=0,fixExpiresAt=0,accuracyRing,carHeading=null
 let leg='',tripInfo,gps=null,lastGps=null,gpsAccuracy=Infinity,road=null,request=null,panel=null,routeLayer=null,departure=null
 let lastRequest=-Infinity,nextRequestAt=0,retryTimer=0,retryReason=null,cooldownTimer=0,consentLeg='',consentRide='',following=false,failures=0,message='',offline=navigator.onLine===false,routingState=null
 let previewMoved=false,departureFix=null,departed=false,driving=false
 let cueTimer=0,speechTimer=0,manualView=false,headingAnchor=null
 let cameraAngle=0,localSpeed=null,cameraViewport=null,drivePreference=false,cameraSize=0,cameraHandlers=[],trafficTimer=0,headingAt=0
 let voiceEnabled=false,voiceFault='',speechVersion=0,currentUtterance=null,speechDirection=false,activeSpeechCue='',lastSpeechAt=-Infinity,routeSerial=0,starting=false,startVersion=0
 let vector=null,lastVectorProvider='',lastVectorTraffic=false
 let nearbyRows=[]
 const nearbyMarkers=new Map()
 function nearby(rows){
  nearbyRows=mwNearbyVehicles.normalize(rows).filter(row=>inside(row.point))
  const refs=new Set(nearbyRows.map(row=>row.ref))
  for(const [ref,marker] of nearbyMarkers)if(!refs.has(ref)){marker.remove();nearbyMarkers.delete(ref)}
  for(const row of nearbyRows){
   const title=mwNearbyVehicles.label(row),html=mwNearbyVehicles.html(row)
   const badge=L.divIcon({className:'mw-nearby-driver',iconSize:[32,32],iconAnchor:[16,16],html})
   let marker=nearbyMarkers.get(row.ref)
   if(!marker){
    marker=L.marker(row.point,{title,alt:title,icon:badge,zIndexOffset:row.own?350:100,keyboard:true,bubblingMouseEvents:false}).addTo(m)
    nearbyMarkers.set(row.ref,marker)
   }else{marker.setLatLng(row.point);marker.setIcon(badge);marker.setZIndexOffset(row.own?350:100)}
   const element=marker.getElement()
   if(element){element.title=title;element.setAttribute('aria-label',title);element.dataset.vehicle=String(row.vehicle);element.dataset.stationary=String(row.stationary);element.dataset.own=String(row.own)}
   const tip=document.createElement('span');tip.textContent=title
   marker.unbindTooltip().bindTooltip(tip,{direction:'top',offset:[row.offset[0],row.offset[1]-18],className:'mw-label mw-nearby-label'})
  }
  if(tripInfo)updateGuide()
 }
 let trafficEnabled=true,legendOpen=false,selectingRoute=false,routeInitialized=false,wrongWayCount=0
 let trafficOverlayState={available:false,active:false,updatedAt:null,error:false,enabled:true}
 let navFlowLayer=null,navFlowTimer=0,navFlowCtrl=null,navFlowRide=null,previewTrafficBox=null
 const flowTileRoot='https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/'
 const flowTileQuery='?apiVersion=2&tileSize=512&style=light'
 function formatClock(ms){
  if(!Number.isFinite(ms)||ms<=0)return ''
  return new Date(ms).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit'})
 }
 function updateTrafficStamp(){
  const stamp=panel?.querySelector('.mw-traffic-updated')
  if(!stamp||!tripInfo)return
  const offlineNow=offline||navigator.onLine===false
  const liveAt=road&&road.provider==='tomtom'&&road.trafficAware&&road.trafficSource==='live'?road.trafficUpdatedAt||road.generatedAt:null
  const tileAt=trafficEnabled&&trafficOverlayState.active?trafficOverlayState.updatedAt:null
  const latest=Math.max(liveAt||0,tileAt||0)
  const text=!offlineNow&&latest>0?'Updated '+formatClock(latest):''
  stamp.hidden=!text
  if(stamp.textContent!==text)stamp.textContent=text
 }
 function updatePreviewTrafficStatus(){
  const status=previewTrafficBox?.querySelector('.mw-preview-flow-status')
  if(!status)return
  const state=!trafficEnabled?'off':offline||navigator.onLine===false?'offline':trafficOverlayState.active?(trafficOverlayState.partial?'partial':'live'):trafficOverlayState.error?'unavailable':'pending'
  const label={off:'Traffic off',offline:'Traffic unavailable offline',live:'Live · TomTom',partial:'Partial coverage',unavailable:trafficOverlayState.limited?'Limit reached':'No data · Retry',pending:'Checking…'}[state]
  status.disabled=state!=='unavailable'||!!trafficOverlayState.limited
  status.dataset.state=state
  if(status.textContent!==label)status.textContent=label
 }
 function clearNavFlow(){
  clearTimeout(navFlowTimer);navFlowTimer=0
  navFlowCtrl?.abort();navFlowCtrl=null
  const old=navFlowLayer;navFlowLayer=null;navFlowRide=null;old?.remove()
 }
 function syncNavFlow(rideId,allowed){
  const need=!!allowed&&!trafficOverlayState.limited&&trafficEnabled&&!offline&&navigator.onLine!==false&&!document.hidden&&typeof options.mapResource==='function'&&stage.dataset.vector!=='on'&&m.hasLayer(tiles)
  if(!need){clearNavFlow();return}
  if(navFlowLayer&&navFlowRide===rideId)return
  clearNavFlow()
  navFlowRide=rideId
  const ctrl=navFlowCtrl=new AbortController()
  const layer=L.gridLayer({tileSize:512,minZoom:11,maxZoom:19,maxNativeZoom:17,bounds:[[6.18,125.97],[7.20,126.51]],noWrap:true,updateWhenIdle:true,keepBuffer:1,zIndex:4,opacity:0.88})
  const loaded=new Map(),failed=new Set()
  let limited=false
  function report(){
   if(navFlowLayer!==layer)return
   const active=loaded.size>0
   trafficOverlayState={available:active,active,partial:active&&failed.size>0,limited,
    updatedAt:active?Math.max(...loaded.values()):null,error:!active&&failed.size>0,enabled:trafficEnabled}
   updateTrafficStamp();updatePreviewTrafficStatus()
  }
  layer.createTile=function({z,x,y},done){
   const tile=document.createElement('img'),signal=ctrl.signal
   const raw=flowTileRoot+[z-1,x,y].join('/')+flowTileQuery
   tile.alt=''
   options.mapResource(rideId,raw,signal).then(res=>res.blob()).then(blob=>{
    if(signal.aborted||tile.retired)return
    if(blob.type!=='image/png')throw Error('Invalid traffic tile')
    tile.onload=()=>{
     if(signal.aborted||tile.retired||navFlowLayer!==layer)return
     loaded.set(tile,Date.now());report()
     done(null,tile)
    }
    tile.onerror=()=>done(Error('Traffic tile unreadable'),tile)
    tile.src=URL.createObjectURL(blob)
   }).catch(err=>{if(!signal.aborted&&!tile.retired)done(err,tile)})
   return tile
  }
  layer.on('tileunload',({tile})=>{tile.retired=true;tile.onload=tile.onerror=null;if(tile.src.startsWith('blob:'))URL.revokeObjectURL(tile.src)})
  layer.on('tileunload',({tile})=>{loaded.delete(tile);failed.delete(tile);report()})
  layer.on('tileerror',({tile,error})=>{
   if(navFlowLayer!==layer||tile.retired)return
   failed.add(tile)
   if(/429/.test(error?.message))limited=true
   report()
  })
  layer.once('load',()=>{
   if(navFlowLayer!==layer||ctrl.signal.aborted)return
   navFlowTimer=setTimeout(()=>{if(navFlowLayer===layer){clearNavFlow();trafficOverlayState={active:false,error:limited,limited,enabled:trafficEnabled};updateTrafficStamp();updatePreviewTrafficStatus();if(!limited)syncNavFlow(rideId,allowed)}},90000)
  })
  navFlowLayer=layer
  layer.addTo(m)
 }
 function syncVector(r){
  const provider=r.mapProvider||options.mapProvider||'openfreemap'
  const wantOverlay=r.trafficOverlay===true||options.trafficOverlay===true
  if(!r.vectorMap||offline||navigator.onLine===false){vector?.remove();vector=null;lastVectorProvider='';lastVectorTraffic=false;return}
  if(vector&&(lastVectorProvider!==provider||lastVectorTraffic!==wantOverlay)){vector.remove();vector=null}
  if(!vector&&window.mwVectorMap&&(provider==='openfreemap'||options.mapResource)){
   lastVectorProvider=provider;lastVectorTraffic=wantOverlay
   vector=window.mwVectorMap(stage,m,tiles,options.mapResource?(resource,signal)=>options.mapResource(r.id,resource,signal):null,{
    provider,archive:options.mapArchive||"local",styleUrl:r.mapStyleUrl||options.mapStyleUrl,
    trafficOverlay:wantOverlay,trafficEnabled,
    onTrafficState:st=>{trafficOverlayState=st;if(st.active)clearNavFlow();updateTrafficStamp()}
   })
  }
 }
 const spokenCues=new Set(),arrivalLevels=new Map()
 let voiceVolume=1
 function syncVoice(){
  window.Mati?.configureVoice?.(voiceEnabled,voiceVolume,tripInfo?.id||'')
 }
 tiles.on('tileerror',e=>{const img=e.tile;if(img?.src.includes('/mw-map-hotfix-f6de26b/coast7/tiles/'))img.src=img.src.replace('/mw-map-hotfix-f6de26b/coast7/tiles/','/mati/')});
 tiles.on('tileerror',()=>onNote('Street tiles unavailable. You can still choose a landmark.'))

 const stopNames=globalThis.matiLocations?.map(row=>row[0])??['Mati Baywalk','Mati Public Market','City Hall','Bus Terminal','Dahican Beach','DOrSU']
 let userDot=null,pinRing=null,pinAccuracy=0,activePinMode='a'
 function nearestLandmark(p){
  let best=0,bestD=Infinity
  for(let i=0;i<stops.length;i++){const d=mwNavigation.distance(p,stops[i]);if(d<bestD){bestD=d;best=i}}
  return {name:stopNames[best],meters:Math.round(bestD)}
 }
 function choose(p,acc){
  if(!inside(p)){onNote('Outside Mati City. Choose a point inside Mati.');return false}
  pinAccuracy=Number.isFinite(acc)&&acc>0?Math.min(500,acc):0
  const near=nearestLandmark(p)
  onNote((pinAccuracy?'GPS ±'+Math.round(pinAccuracy)+' m · ':'')+(near.meters>1000?globalThis.matiArea.name(p)+', Mati City':'Near '+near.name+' (~'+mwNavigation.metric(near.meters)+')'))
  onPin(passenger?p.slice():rounded(p));return true
 }
 function chooseDest(p){
  if(!inside(p)){onNote('Outside Mati City. Choose a destination inside Mati.');return false}
  const near=nearestLandmark(p)
  onNote('Destination · '+(near.meters>1000?globalThis.matiArea.name(p)+', Mati City':'Near '+near.name+' (~'+mwNavigation.metric(near.meters)+')'))
  activePinMode='a'
  options.onDestPin?.(p.slice());return true
 }
 function pinMode(mode){activePinMode=mode==='b'?'b':'a'}
 const icon=(text,color)=>tripInfo?L.divIcon({
  className:'mw-dot mw-stop',iconSize:[34,34],iconAnchor:[17,17],
  html:'<div style="background:'+color+'"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true">'+
   (text==='A'?'<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor"/>':'<path d="M6 22V3h14l-4 5 4 5H6"/>')+'</svg></div>'
 }):L.divIcon({className:'mw-dot',iconSize:[28,28],iconAnchor:[14,14],html:'<div style="background:'+color+'">'+text+'</div>'})
 let bookingPath=null,bookingStops=''
 function drawBookingPath(){
  const style={interactive:false,smoothFactor:0,lineJoin:'round',lineCap:'round'}
  link=L.layerGroup([
   L.polyline(bookingPath,{...style,color:'#030c16',weight:7,opacity:0.55,className:'mw-soft-shadow'}),
   L.polyline(bookingPath,{...style,color:'#e2ff38',weight:5})
  ]).addTo(m)
 }
 function bookingRoad(coords){
  link?.remove();link=null;bookingPath=null
  if(!passenger||tripInfo||!edit||!bookingStops||!Array.isArray(coords)||coords.length<2||
    !coords.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90))return false
  bookingPath=coords.map(([lng,lat])=>[lat,lng])
  drawBookingPath()
  fitTrip([...JSON.parse(bookingStops),...bookingPath],{padding:[42,54],maxZoom:17,animate:false})
  return true
 }
 // Waiting only has one point. A provider change can lower the overview
 // minimum to regional scale, so keep a separate floor for this mode.
 const waitingZoom=13,waitingMinZoom=5
 let waitingPoint=null,waitingControl=null
 if(!passenger){
  const providerMin=m.getMinZoom.bind(m)
  m.getMinZoom=()=>waitingPoint&&!tripInfo?Math.max(waitingMinZoom,providerMin()):providerMin()
 }
 function centerWaiting(){
  if(!waitingPoint||tripInfo)return
  previewMoved=false
  m.setView(waitingPoint,waitingZoom,{animate:false})
 }
 function setWaitingPoint(point){
  waitingPoint=point
  if(!point){waitingControl?.remove();waitingControl=null;return}
  const controls=m.zoomControl?.getContainer()
  if(!controls||waitingControl)return
  const button=document.createElement('a')
  button.href='#'
  button.setAttribute('role','button')
  button.title='Recenter on your waiting point'
  button.setAttribute('aria-label',button.title)
  button.className='mw-waiting-recenter'
  button.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 0v4m0 16v4M0 12h4m16 0h4"/></svg>'
  button.onclick=e=>{e.preventDefault();e.stopPropagation();centerWaiting()}
  button.onkeydown=e=>{if(e.key===' '){e.preventDefault();button.click()}}
  controls.prepend(button)
  waitingControl=button
 }
 function show(a,b,pin,editable,force,destPin=null,location=null){
  edit=editable
  const fix=location?.fix
  const missing=location&&!location.selected
  const outside=!!fix&&!inside(fix.pos)&&(!location.selected||pin===fix.pos)
  
  const start=missing?null:pin||stops[a],end=b===null?start:(destPin||stops[b])
  const nextWaiting=!passenger&&!edit&&!tripInfo&&b===null&&!missing&&!outside&&inside(start)
  const enteringWaiting=nextWaiting&&!waitingPoint
  if(nextWaiting||waitingPoint)setWaitingPoint(nextWaiting?start:null)
  const pair=passenger&&edit&&!tripInfo&&!outside&&b!==null&&start&&inside(start)&&inside(end)?JSON.stringify([start,end]):''
  if(pair!==bookingStops){bookingRoad(null);bookingStops=pair}
  const k=JSON.stringify([start,end,edit,pin?pinAccuracy:0,!!destPin,fix])
  if(k===last&&!force&&!enteringWaiting&&(!waitingPoint||m.getZoom()>=waitingMinZoom)){
   if(m.getSize().x!==node.clientWidth||m.getSize().y!==node.clientHeight)m.invalidateSize()
   return
  }
  userDot?.remove();userDot=null
  pinRing?.remove();pinRing=null
  if(fix){
   pinRing=L.circle(fix.pos,{radius:fix.accuracy,color:'#4085cf',weight:1.5,fillOpacity:.13,interactive:false}).addTo(m)
   userDot=L.circleMarker(fix.pos,{className:'mw-current-position',radius:9,color:'#fff',weight:3,fillColor:'#0069dc',fillOpacity:1,interactive:false}).addTo(m)
  }
  if(missing||outside){
   last=k
   pickup?.remove();dest?.remove();link?.remove()
   m.invalidateSize()
   if(fix&&!outside&&!previewMoved){
    if(passenger&&missing&&fix.accuracy>100){
     fitTrip(pinRing.getBounds(),{padding:[26,26],maxZoom:17,animate:false})
    }else m.setView(fix.pos,17,{animate:false})
   }else if((!fix||outside)&&(m.getZoom()==null||force||m.getZoom()<waitingMinZoom)){
    // City Hall is only a camera anchor. Never invent a pickup or a GPS fix.
    
    m.setView(stops[2],waitingZoom,{animate:false})
   }
   if(inside(end))dest=L.marker(end,{title:'Destination',icon:icon('B','#ff947b')}).addTo(m)
   return
  }
  if(!inside(start)||!inside(end))return
  // Even a no-op invalidateSize discards Leaflet's exact zoom center
  // and reconstructs it from rounded pixels on the next GPS refresh.
  const size=m.getSize()
  if(size.x!==node.clientWidth||size.y!==node.clientHeight)m.invalidateSize()
  if(force||!last||tripInfo)previewMoved=false
  last=k
  pickup?.remove();dest?.remove();link?.remove()
  if(bookingPath)drawBookingPath()
  if(!location&&pin&&edit&&pinAccuracy>0){
   pinRing=L.circle(start,{radius:pinAccuracy,color:'#b5d94c',weight:1.5,fillColor:'#b5d94c',fillOpacity:.14,interactive:false}).addTo(m)
  }
  const destDraggable=edit&&b!==null&&typeof options.onDestPin==='function'
  dest=L.marker(end,{title:'Destination',icon:icon('B','#ff947b'),interactive:destDraggable,draggable:destDraggable,opacity:b===null?0:1,zIndexOffset:destDraggable?190:0}).addTo(m)
  // An online driver waiting for a request has no passenger pickup yet.
  const waiting=!passenger&&!edit&&!tripInfo&&b===null
  const waitingIcon=L.divIcon({className:'mw-waiting-point',iconSize:[18,18],iconAnchor:[9,9],html:''})
  pickup=L.marker(start,{title:waiting?'Your waiting point':'Pickup',icon:waiting?waitingIcon:location?L.divIcon({className:'mw-dot mw-pickup-anchor',iconSize:[30,30],iconAnchor:[15,15],html:'<div style="background:#b3d79c">A</div>'}):icon('A','#b5d94c'),draggable:edit,zIndexOffset:waiting?0:200}).addTo(m)
  if(tripInfo){
   pickup.getElement()?.classList.add('mw-pickup-pin')
   pickup.bindTooltip('Pickup',{permanent:true,direction:'bottom',offset:[0,14],className:'mw-label mw-pickup-label'})
   dest.bindTooltip('Drop-off',{permanent:true,direction:'top',offset:[0,-14],className:'mw-label'})
  }
  if(!tripInfo&&dest&&pickup){
 if(pickup.options.title!=='Your waiting point')pickup.setIcon(L.divIcon({className:'mw-ref-point',iconSize:[32,32],iconAnchor:[16,16],html:'<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#091522"/><circle cx="16" cy="16" r="8.5" stroke="white" stroke-width="4" fill="#142333"/></svg>'}));
 dest.setIcon(L.divIcon({className:'mw-ref-point',iconSize:[34,40],iconAnchor:[17,39],html:'<svg width="34" height="40" viewBox="0 0 34 40" aria-hidden="true"><path fill="#e2ff38" stroke="#0c1926" stroke-width="2" d="M17 39C13 34 2 24 2 16a15 15 0 0 1 30 0C32 24 21 34 17 39Z"/><circle cx="17" cy="16" r="7" fill="#0b1722"/></svg>'}));
}
if(!tripInfo&&dest&&passenger&&b!==null){try{const names=document.getElementById('routePill')?.textContent?.split('→');if(names?.length===2&&m.latLngToContainerPoint(start).distanceTo(m.latLngToContainerPoint(end))>115){for(const [i,pin] of [pickup,dest].entries()){const title=names[i].trim();if(!title||title.length>55||pin.getTooltip())continue;const label=document.createElement('span');label.textContent=title;const x=m.latLngToContainerPoint(pin.getLatLng()).x;const dx=Math.max(76-x,Math.min(0,m.getSize().x-76-x));pin.bindTooltip(label,{permanent:true,direction:'bottom',offset:[dx,i?6:12],className:'mw-coast-name',opacity:1})}}}catch{}}
  pickup.on('dragend',()=>{const q=pickup.getLatLng();if(!choose([q.lat,q.lng]))pickup.setLatLng(start)})
  if(destDraggable)dest.on('dragend',()=>{const q=dest.getLatLng();if(!chooseDest([q.lat,q.lng]))dest.setLatLng(end)})
  if(force&&gps&&!tripInfo)setFollowing(false)
  if(tripInfo)updateGuide(force!==false)
  else if(waitingPoint){
   if(enteringWaiting||force===true||!(m.getZoom()>=waitingMinZoom))centerWaiting()
   else if(!previewMoved)m.panTo(waitingPoint,{animate:false})
  }
  else if(fix&&pin===fix.pos&&!previewMoved&&force!==true)m.setView(start,17,{animate:false})
  else if(force!==false&&!previewMoved)fitTrip([start,end,...(bookingPath||[])],{padding:[40,40],maxZoom:17,animate:false})
  spaceStops()
 }
 // Move only the letter badges. The location, drag anchor and fare stay exact.
 function spaceStops(){
  if(!passenger||!edit||tripInfo||!pickup||!dest||!m.getZoom())return
  const a=pickup.getElement(),b=dest.getElement()
  if(!a||!b)return
  const d=m.latLngToLayerPoint(dest.getLatLng()).subtract(m.latLngToLayerPoint(pickup.getLatLng()))
  const close=dest.options.opacity!==0&&Math.abs(d.x)<40&&Math.abs(d.y+(0))<40
  const side=d.x<0?-1:1
  for(const [el,sign] of [[a,-side],[b,side]]){
   el.classList.toggle('mw-offset-stop',close)
   el.style.setProperty('--stop-shift',sign*21+'px')
  }
 }
 if(passenger)m.on('zoomend',spaceStops)
 m.on('click',e=>{
  if(!edit)return
  if(activePinMode==='b'&&typeof options.onDestPin==='function')chooseDest([e.latlng.lat,e.latlng.lng])
  else choose([e.latlng.lat,e.latlng.lng])
 })
 // Background matching-point refreshes must not undo a manual pan or zoom.
 // Programmatic fitBounds also emits zoomstart, so record user input only.
 m.on('dragstart',()=>{if(!tripInfo)previewMoved=true;setFollowing(false)})
 function manualZoom(e){
  if(e.type==='touchstart'&&e.touches.length<2)return
  if(e.type==='click'&&!e.target.closest?.('.leaflet-control-zoom'))return
  if(e.type==='keydown'&&!['+','=','-','_'].includes(e.key))return
  if(!tripInfo)previewMoved=true
  if(following)setFollowing(false)
 }
 const zoomEvents=['touchstart','click','dblclick','wheel','keydown']
 for(const event of zoomEvents)node.addEventListener(event,manualZoom,true)
 // The driving camera rotates a clipped square large enough to fill the
 // original viewport. Leave screen-space controls and attribution upright.
 function syncDriveCamera(){
  if(!cameraViewport)return
  const ready=following&&gps&&gpsAccuracy<=35&&fixExpiresAt>Date.now()&&Number.isFinite(carHeading)&&Date.now()-headingAt<=30000
  const along=!ready&&following&&canCenterDrive()?mwNavigation.roadBearing(road,gps):null
  const angle=ready?Math.round(carHeading*10)/10:along===null?0:Math.round(along*10)/10
  const h=cameraViewport.clientHeight,w=cameraViewport.clientWidth
  const tilt=(ready||along!==null)&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const size=Math.ceil(Math.hypot(w,h)*(tilt?1.32:1))+8
  cameraViewport.dataset.driveView=ready?'heading':along!==null?'route':'waiting'
  cameraViewport.dataset.pitch=tilt?'on':'off'
  cameraViewport.style.setProperty('--mw-depth',Math.max(800,3*h)+'px')
  cameraViewport.style.setProperty('--mw-turn-ms',tilt&&Math.abs(cameraAngle-angle)<80?'260ms':'0ms')
  cameraAngle=angle
  cameraViewport.style.setProperty('--mw-drive-size',size+'px')
  cameraViewport.style.setProperty('--mw-drive-angle',(-angle)+'deg')
  cameraViewport.style.setProperty('--mw-counter-angle',angle+'deg')
  const label=panel?.querySelector('.mw-drive-status')
  if(label)label.textContent=ready?'Heading up':along!==null?'Route up · GPS heading pending':'North up · Heading pending'
  if(size!==cameraSize){cameraSize=size;m.invalidateSize({pan:false,animate:false})}
 }
 // Expanding Leaflet into the rotation square changes the visible bounds.
 // Keep the fitted overview until there is a reliable point to center it on.
 function canCenterDrive(){
  return !!gps&&gpsAccuracy<=35&&fixExpiresAt>Date.now()
 }
 function setDriveView(value){
  const next=!!value&&canCenterDrive()&&!passenger&&[2,4].includes(tripInfo?.s)
  if(next&&!cameraViewport){
   cameraViewport=document.createElement('div')
   cameraViewport.className='mw-drive-window'
   node.before(cameraViewport);cameraViewport.append(node)
   if(creditNode)cameraViewport.append(creditNode)
   cameraHandlers=['dragging','touchZoom','doubleClickZoom','boxZoom','keyboard','scrollWheelZoom']
     .map(name=>m[name]).filter(handler=>handler?.enabled())
   for(const handler of cameraHandlers)handler.disable()
   node.inert=true
   setFollowing(true)
   resizeObserver.observe(cameraViewport)
  }else if(!next&&cameraViewport){
   const previous=cameraViewport
   resizeObserver.unobserve(previous)
   cameraViewport=null;cameraSize=0;node.inert=false
   if(creditNode)node.append(creditNode)
   previous.replaceWith(node)
   for(const handler of cameraHandlers)handler.enable()
   cameraHandlers=[]
   m.invalidateSize({pan:false,animate:false})
  }
  const button=panel?.querySelector('.mw-drive')
  if(button){
   button.setAttribute('aria-pressed',String(!!cameraViewport))
   button.querySelector('span').textContent=cameraViewport?'Map view':'Drive view'
   button.setAttribute('aria-label',cameraViewport?'Map view':'Drive view')
   panel.querySelector('.mw-drive-status').hidden=!cameraViewport
  }
  syncDriveCamera()
 }
 function matchedGps(){
  if(!gps)return null
  const activeHeading=Number.isFinite(carHeading)&&Date.now()-headingAt<=15000?carHeading:null
  if(road&&tripInfo&&tripInfo.s!==3&&gpsAccuracy<=35&&road.offRoute===0){
   const matched=mwNavigation.mapMatch(road,gps,gpsAccuracy,activeHeading)
   if(matched?.snapped)return matched
  }
  return {raw:gps,matched:gps,snapped:false,bearing:null}
 }
 function followPosition(force=false){
  syncDriveCamera()
  if(!following||!gps||gpsAccuracy>60||fixExpiresAt<=Date.now())return
  const nearTurn=road&&road.offRoute===0?mwNavigation.guidance(road).nextDistance<140:false
  const zoom=tripInfo&&gpsAccuracy<=35?(nearTurn||localSpeed===null||localSpeed<25?18:localSpeed>55?16:17):17
  const focusPos=matchedGps()?.matched||gps
  const center=m.project(focusPos,zoom)
  // Look ahead for the driver; keep the shared vehicle centered for passengers.
  if(panel&&!passenger&&(cameraViewport||carHeading!==null)){
   const cameraReady=cameraViewport&&cameraViewport.dataset.driveView!=='waiting'
   const angle=(cameraViewport?cameraAngle:carHeading)*Math.PI/180,offset=cameraViewport?(cameraReady?Math.min(122,cameraViewport.clientHeight*.19):0):Math.min(44,node.clientHeight*.12)
   center.x+=offset*Math.sin(angle);center.y-=offset*Math.cos(angle)
  }
  if(!force&&!cameraViewport&&m.getZoom()===zoom&&m.project(m.getCenter(),zoom).distanceTo(center)<12)return
  m.setView(m.unproject(center,zoom),zoom,{animate:false})
 }
 function setFollowing(value){
  manualView=!value
  following=!!value
  if(!following){drivePreference=false;if(cameraViewport)setDriveView(false)}
  if(panel){
   const button=panel.querySelector('.mw-recenter')
   const label=following?'Following':'Recenter'
   button.querySelector('span').textContent=label
   button.setAttribute('aria-label',label)
   button.setAttribute('aria-pressed',String(following))
  }
 }
 function clearCar(){
  clearTimeout(expiry);cancelAnimationFrame(frame);accuracyRing?.remove();accuracyRing=null
  headingAnchor=null;carHeading=null;headingAt=0
  if(!tripInfo){following=false;manualView=false}
  departureFix=null;driving=false
  const hadFix=!!gps
  localSpeed=null;gps=null;gpsAccuracy=Infinity;fixAt=0;fixExpiresAt=0
  stopSpeech();spokenCues.clear()
  // Driver guidance retains a clearly labelled last-known marker and loaded route.
  if(car&&tripInfo&&!passenger){car.setOpacity(.4);car.getElement()?.setAttribute('title','Last known driver position · GPS paused')}
  else{car?.remove();car=null}
  if(hadFix&&tripInfo){
   if(cameraViewport){
    setDriveView(false)
    following=false
    updateGuide(true)
   }
   request?.abort();request=null;clearTimeout(retryTimer);retryTimer=0
   message=passenger?'Waiting for a fresh driver location.':'GPS paused. Share live GPS to resume guidance.'
   updateGuide()
  }
 }
 function focusCar(){
  if(!car||!gps||fixExpiresAt<=Date.now()){onNote('Waiting for a fresh driver location.');return}
  setFollowing(true)
  followPosition(true)
 }
 function updateDeparture(f,accuracy){
  if(passenger||tripInfo?.s!==4)return
  if(accuracy>35){departureFix=null;driving=false;return}
  const hasSpeed=Number.isFinite(f.speed)&&f.speed>=0&&f.speed<=85
  const displacement=departureFix?mwNavigation.distance(departureFix.pos,f.pos):0
  const moving=hasSpeed?f.speed>=1.5&&(departed||displacement>=Math.max(5,accuracy*.5)):
    departureFix&&displacement>=Math.max(12,departureFix.accuracy+accuracy)
  if(moving||!departureFix||hasSpeed&&f.speed<1.5)departureFix={pos:f.pos,accuracy,at:f.at}
  driving=!!moving||(!hasSpeed&&driving&&f.at-departureFix.at<=5000)
  if(driving)departed=true
 }
 function track(f,v){
  if(f&&Number.isFinite(f.at)&&fixAt&&f.at<fixAt)return
  if(!f||!inside(f.pos)||!Number.isFinite(f.at)||f.at<=0||!Number.isFinite(f.remaining)||!(f.remaining>0)){clearCar();return}
  if(fixAt===f.at)return
  const prevAt=fixAt
  const previous=gps||lastGps
  const rawAcc=Number.isFinite(f.accuracy)&&f.accuracy>=0?f.accuracy:100
  const pos=mwNavigation.filterPosition(gps,gpsAccuracy,f,rawAcc,f.at-prevAt)
  fixAt=f.at
  fixExpiresAt=Date.now()+Math.min(30000,f.remaining)
  clearTimeout(expiry);expiry=setTimeout(clearCar,Math.min(30000,f.remaining))
  gps=pos;lastGps=pos;gpsAccuracy=rawAcc
  updateDeparture(f,rawAcc)
  localSpeed=!passenger&&gpsAccuracy<=35&&Number.isFinite(f.speed)&&f.speed>=0&&f.speed<=85?Math.round(f.speed*3.6):null
  if(drivePreference&&tripInfo&&tripInfo.s!==3){
   if(canCenterDrive()){
    if(!cameraViewport)setDriveView(true)
   }else if(cameraViewport){
    setDriveView(false)
    following=false
    updateGuide(true)
   }
  }else if(!manualView&&tripInfo?.s!==3&&!following&&gpsAccuracy<=60)setFollowing(true)
  if(gpsAccuracy<=35){
   const result=mwNavigation.course(headingAnchor,gps,gpsAccuracy,f,carHeading)
   headingAnchor=result.anchor
   const heading=result.angle
   if(heading===null&&Date.now()-headingAt>30000)carHeading=null
   if(heading!==null){carHeading=mwNavigation.smoothHeading(carHeading,heading,Math.max(0,f.at-prevAt));headingAt=Date.now()}
  }else{carHeading=headingAnchor=null;headingAt=0}
  if(tripInfo){
   if(road&&tripInfo.s!==3&&gpsAccuracy<=35){
    if(passenger||tripInfo.s!==4||driving)progressRoad(previous)
    else if(dropoffReachedOnFirstFix())progressRoad(previous,true)
    else if(road.offRoute<2){road.offRoute=0;wrongWayCount=0}
    if(trafficRefreshDue())scheduleReroute('refresh')
   }else if(!road&&tripInfo.s!==3&&gpsAccuracy<=35)scheduleReroute()
  }
  const snappedMatch=matchedGps()
  const goal=L.latLng(snappedMatch?.matched||gps),first=!car
  if(first){
   const name=['Car','Motorcycle','Pedicab'][v]||'Driver'
   const body=['<path d="M6 17l3-8h14l3 8v8h-3v-3H9v3H6zM9 16h14l-2-5H11z" fill-rule="evenodd"/><path stroke="#b5d94c" d="M9 19h3m8 0h3"/>','<g stroke="currentColor" fill="none" stroke-width="2.5"><circle cx="8" cy="21" r="4"/><circle cx="24" cy="21" r="4"/><path d="M8 21l5-8 5 8H8m10 0 3-9 3 9m-5-12h3l-1 5H10"/></g>','<g stroke="currentColor" stroke-width="2" fill="none"><path d="M4 8h14v12H4zM4 12h14M11 9v11m7-1 4-6 3 8m-5-9h3"/><circle cx="9" cy="22" r="3"/><circle cx="25" cy="22" r="3"/></g>'][v]||''
   const svg=tripInfo?'<svg class="mw-heading-arrow" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3 29 28 16 22 3 28Z" fill="currentColor" stroke="white" stroke-width="2.5" stroke-linejoin="round"/><circle cx="16" cy="16" r="9" fill="currentColor" stroke="white" stroke-width="3"/></svg>':'<svg width="32" height="32" viewBox="0 0 32 32" fill="currentColor">'+body+'</svg>'
   const size=tripInfo?48:40
   const carIcon=L.divIcon({className:'vehicle-dot',iconSize:[size,size],iconAnchor:[size/2,size/2],html:'<div class="mw-vehicle'+(tripInfo?' mw-position-arrow':'')+'">'+svg+'</div>'})
   car=L.marker(goal,{title:name+' · GPS',icon:carIcon,zIndexOffset:900,interactive:false}).addTo(m)
   if(!following&&!manualView&&!tripInfo&&pickup&&dest)fitTrip([goal,pickup.getLatLng(),dest.getLatLng()],{padding:[38,38],maxZoom:17,animate:false})
  }else{
   car.setOpacity(1);car.getElement()?.setAttribute('title','Driver · Live GPS')
   const origin=car.getLatLng(),dist=origin.distanceTo(goal)
   cancelAnimationFrame(frame)
   if(dist>150||dist<1||window.matchMedia('(prefers-reduced-motion: reduce)').matches)car.setLatLng(goal)
   else{
    const dt=prevAt>0?Math.max(220,Math.min(900,f.at-prevAt)):260
    const start=performance.now(),dur=tripInfo?Math.round(dt*.85):600
    function tick(ts){
     if(!car)return
     const a=Math.max(0,Math.min(1,(ts-start)/dur)),e=1-(1-a)*(1-a)
     car.setLatLng([origin.lat+(goal.lat-origin.lat)*e,origin.lng+(goal.lng-origin.lng)*e])
     if(a<1)frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
   }
  }
  if(!tripInfo){
   bookingRoad(null)
   followPosition()
  }
  const arrow=car?.getElement()?.querySelector('.mw-heading-arrow')
  const arrowHeading=carHeading??(snappedMatch?.snapped?snappedMatch.bearing:null)
  if(arrow){
   arrow.style.transform='rotate('+(arrowHeading??0)+'deg)'
   arrow.querySelector('path').style.display=arrowHeading===null?'none':''
   arrow.querySelector('circle').style.display=arrowHeading===null?'':'none'
  }
  if(tripInfo){
   accuracyRing?.remove()
   accuracyRing=L.circle(gps,{radius:Math.min(120,Math.max(5,gpsAccuracy)),color:'#84c6ff',weight:1,fillOpacity:.06,interactive:false}).addTo(m)
   if(gpsAccuracy<=60&&message.startsWith('GPS'))message=''
   updateGuide()
   if(following)followPosition()
  }
 }
 function endpoints(){
  const r=tripInfo,start=r.pin||r.pickupPos||stops[r.a],end=r.destPin||r.destPos||stops[r.b]
  const fresh=gpsAccuracy<=35&&fixExpiresAt>Date.now()?gps:null
  const from=r.s===2?fresh||(passenger?null:r.origin):r.s===4?fresh||start:start
  return [from,r.s===2?start:end,start,end]
 }
 function turnIcon(kind){
  const paths={
   straight:'M16 27V6m-7 7 7-7 7 7',
   left:'M23 27V15H7m7-7-7 7 7 7',
   right:'M9 27V15h16m-7-7 7 7-7 7',
   'slight-left':'M20 27v-9L10 8m0 8V8h8',
   'slight-right':'M12 27v-9L22 8m0 8V8h-8',
   'sharp-left':'M22 27V11L8 23m0-8v8h8',
   'sharp-right':'M10 27V11l14 12m0-8v8h-8',
   uturn:'M24 27V12a8 8 0 0 0-16 0v11m-5-6 5 6 5-6',
   roundabout:'M16 28v-7a8 8 0 1 1 8-8m-5-5 5 5 5-5',
   arrive:'M9 28V5h15l-3 5 3 5H9'
  }
  return '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[kind]||paths.straight)+'"/></svg>'
 }
 function nativeVoice(){
  return typeof window.Mati?.speak==='function'&&typeof window.Mati?.stopSpeaking==='function'
 }
 function voiceAvailable(){
  if(nativeVoice()){
   try{return typeof window.Mati.voiceAvailable!=='function'||window.Mati.voiceAvailable()===true}catch{return false}
  }
  return typeof window.SpeechSynthesisUtterance==='function'&&typeof window.speechSynthesis?.speak==='function'
 }
 function stopSpeech(){
  clearTimeout(cueTimer);clearTimeout(speechTimer)
  speechVersion++
  currentUtterance=null;speechDirection=false;activeSpeechCue=''
  try{if(nativeVoice())window.Mati.stopSpeaking();else window.speechSynthesis?.cancel()}catch{}
 }
 function canSpeak(){
  return (tripInfo?.s!==4||driving)&&mwNavigation.voiceEligible({enabled:voiceEnabled,stage:tripInfo?.s,hasGps:!!gps,accuracy:gpsAccuracy,fixExpiresAt,now:Date.now(),routeReady:!!road&&!road.geometryOnly&&road.leg===leg&&road.expiresAt>Date.now(),offRoute:road?.offRoute,routing:!!request,hidden:document.hidden,offline:offline||navigator.onLine===false})
 }
 function say(text,direction=false){
  if(!voiceAvailable())return false
  stopSpeech()
  const version=speechVersion
  speechDirection=direction
  try{
   if(nativeVoice())return window.Mati.speak(text,tripInfo?.id||'',tripInfo?.s||0)!==false
   const utterance=new window.SpeechSynthesisUtterance(text)
   currentUtterance=utterance
   utterance.lang='en-PH';utterance.rate=.96;utterance.pitch=1;utterance.volume=voiceVolume
   const voices=window.speechSynthesis.getVoices?.()||[]
   const english=voices.filter(voice=>/^en(?:-|_)/i.test(voice.lang||''))
   const chosen=english.find(voice=>voice.localService&&/^en[-_]PH$/i.test(voice.lang))||english.find(voice=>voice.localService)||english.find(voice=>/^en[-_]PH$/i.test(voice.lang))||english[0]
   if(chosen){utterance.voice=chosen;utterance.lang=chosen.lang||'en-PH'}
   utterance.onend=()=>{if(speechVersion===version){currentUtterance=null;speechDirection=false;activeSpeechCue=''}}
   utterance.onerror=event=>{
    if(speechVersion!==version||['canceled','interrupted'].includes(event.error))return
    currentUtterance=null;speechDirection=false;activeSpeechCue='';voiceEnabled=false;voiceFault='Voice could not play. Check sound, then tap Voice to retry.'
    updateGuide()
   }
   // Some mobile engines accept the request but never start audio.
   utterance.onstart=()=>{if(version===speechVersion)clearTimeout(speechTimer)}
   speechTimer=setTimeout(()=>{
    if(version!==speechVersion||currentUtterance!==utterance)return
    stopSpeech();voiceEnabled=false
    voiceFault='Voice did not start. Check sound, then tap Voice to retry.'
    updateGuide()
   },5000)
   window.speechSynthesis.resume?.()
   window.speechSynthesis.speak(utterance)
   return true
  }catch{stopSpeech();return false}
 }
 function speakDirection(repeat=false){
  if(!canSpeak()){if(speechDirection)stopSpeech();return false}
  const display=mwNavigation.guidance(road)
  const arrivalKey=tripInfo.id+':'+tripInfo.s
  const arrival=!repeat&&mwNavigation.arrivalCue(tripInfo.s,display,mwNavigation.distance(gps,endpoints()[1]),gpsAccuracy,arrivalLevels.get(arrivalKey))
  if(arrival&&(!speechDirection||nativeVoice()&&window.Mati.speaking?.()===false)&&Date.now()-lastSpeechAt>=2500&&say(arrival.text,true)){
   arrivalLevels.set(arrivalKey,arrival.level);lastSpeechAt=Date.now();activeSpeechCue='arrival'
   window.Mati?.arrivalSpoken?.(arrivalKey,arrival.level)
   return true
  }
  if(!repeat&&(display.kind==='arrive'||display.continuation)&&arrivalLevels.has(arrivalKey))return false
  if(!repeat&&arrival&&speechDirection)return false
  const cue=mwNavigation.voiceCue(display)
  if(!cue)return false
  const key=leg+':'+road.loadedAt+':'+cue.key
  if(speechDirection&&activeSpeechCue&&activeSpeechCue!==key)stopSpeech()
  clearTimeout(cueTimer)
  if(!repeat&&spokenCues.has(key))return false
  const wait=2000-(Date.now()-lastSpeechAt)
  if(!repeat&&wait>0){
   // Recheck eligibility and distance when the cooldown ends, even between fixes.
   cueTimer=setTimeout(()=>{if(panel&&canSpeak())updateGuide()},wait+10)
   return false
  }
  if(!say(cue.text,true)){
   stopSpeech()
   voiceEnabled=false;voiceFault='Voice is unavailable. Tap Voice to try again.'
   return false
  }
  spokenCues.add(key);activeSpeechCue=key;lastSpeechAt=Date.now()
  return true
 }
 function enableVoice(){
  voiceFault=''
  if(!voiceAvailable()){voiceEnabled=false;voiceFault='Voice is not ready on this device. Tap Voice to retry.';return}
  voiceEnabled=true
  // A short confirmation is spoken during this explicit user gesture. Turn
  // instructions are still gated on a fresh fix and the current loaded route.
  if(!speakDirection(true)&&!say('Voice guidance on.')){
   voiceEnabled=false;voiceFault='Voice could not start. Check device sound and try again.'
  }
 }
 function showConsent(){
  if(!panel)return
  panel.querySelector('.mw-options').open=false
  panel.querySelector('.mw-consent').hidden=false
  panel.querySelector('.mw-load').focus({preventScroll:true})
 }
 async function startNavigation(){
  if(starting||!tripInfo||!canRoute||passenger)return false
  if(tripInfo.s===3)return false
  const startLeg=leg,operation=++startVersion
  if(!voiceEnabled)enableVoice()
  starting=true;updateGuide()
  try{
   if(options.startIncludesRoutingConsent===true||!gps||fixExpiresAt<=Date.now()){
    const start=options.onStartNavigation||options.onStartGps
    const accepted=typeof start==='function'?await start():typeof window.Mati?.startNavigation==='function'?window.Mati.startNavigation():false
    if(leg!==startLeg||operation!==startVersion||!tripInfo||tripInfo.s===3)return false
    if(accepted!==true){message='Enable live GPS to begin turn-by-turn guidance.';return false}
    // The PWA start prompt already explains sharing with the passenger and
    // routing provider. Its acceptance covers both legs of this ride.
    if(options.startIncludesRoutingConsent===true){consentLeg=leg;consentRide=tripInfo.id}
   }
   drivePreference=true
   manualView=false
   if(canCenterDrive()){
    setDriveView(true)
    focusCar()
   }else{
    following=false
    updateGuide(true)
   }
   if(canRoute&&consentLeg!==leg)showConsent()
   else if(canRoute&&!road)loadRoad(false)
   return true
  }catch{if(leg===startLeg&&operation===startVersion)message='Could not start location sharing. Try again.';return false}
  finally{if(operation===startVersion){starting=false;if(leg===startLeg)updateGuide()}}
 }
 function clearGuidance(keepVector=false){
  if(!keepVector){vector?.remove();vector=null;lastVectorProvider='';lastVectorTraffic=false}
  clearNavFlow()
  stopSpeech();spokenCues.clear();lastSpeechAt=-Infinity
  manualView=false
  startVersion++;starting=false;selectingRoute=false;legendOpen=false;routeInitialized=false;wrongWayCount=0
  departureFix=null;departed=false;driving=false
  request?.abort();request=null
  clearTimeout(retryTimer);clearTimeout(cooldownTimer);retryTimer=0;cooldownTimer=0
  clearTimeout(trafficTimer);trafficTimer=0;setDriveView(false);drivePreference=false
  panel?.remove();routeLayer?.remove();departure?.remove()
  delete stage.dataset.flow
  delete stage.dataset.severe
  delete stage.dataset.tracking
  delete stage.dataset.navigation
  delete stage.dataset.arrived
  panel=null;routeLayer=null;departure=null;road=null;routingState=null;consentLeg='';following=false;message='';failures=0;lastRequest=-Infinity;nextRequestAt=0
  stage.querySelector('.mw-route-credit')?.remove()
 }
 const trafficLegendMarkup='<strong class="mw-legend-title">Road traffic conditions</strong><div class="mw-legend-items"><span data-level="clear">Free-flowing</span><span data-level="1">Moderate</span><span data-level="2">Slow</span><span data-level="3">Heavy</span><span data-level="4">Severe congestion</span><span data-level="0">Traffic data unavailable</span></div><small class="mw-legend-note">Live traffic comes from TomTom when available. Historical or neutral blue routes do not show live congestion.</small>'
 let navTheme=(()=>{try{return localStorage.getItem('mwNavTheme')||'auto'}catch{return 'auto'}})()
 let arrivalSpokenLeg=''
 function resolvedTheme(){
  if(navTheme==='day'||navTheme==='night')return navTheme
  const hour=new Date().getHours()
  return (hour>=18||hour<6)?'night':'day'
 }
 function applyNavTheme(){
  const mode=resolvedTheme()
  stage.dataset.navTheme=mode
  vector?.setTheme?.(mode)
  const btn=panel?.querySelector('.mw-theme-toggle')
  if(btn){
   const full=navTheme==='auto'?(mode==='night'?'Auto (Night)':'Auto (Day)'):navTheme==='night'?'Night':'Day'
   btn.textContent='Display: '+full
   btn.setAttribute('aria-label','Navigation theme: '+full)
   btn.title='Switch Day / Night navigation mode'
  }
 }
 let preview=null,previewShowing=false,previewOverlayEnabled=false
 function clearPreviewTraffic(){
  if(previewTrafficBox)trafficOverlayState={available:false,active:false,updatedAt:null,error:false,enabled:trafficEnabled}
  previewTrafficBox?.remove();previewTrafficBox=null
  if(!tripInfo)clearNavFlow()
 }
 function syncPreviewTraffic(show){
  previewShowing=!!show
  const enabled=!!show&&previewOverlayEnabled&&typeof options.mapResource==='function'
  if(!enabled){clearPreviewTraffic();return}
  if(!previewTrafficBox){
   previewTrafficBox=document.createElement('div')
   previewTrafficBox.className='mw-preview-traffic'
   previewTrafficBox.innerHTML=`<button class="mw-traffic-toggle" type="button" aria-pressed="${trafficEnabled}">${trafficEnabled?'Traffic on':'Traffic off'}</button><button class="mw-traffic-legend-btn" type="button" aria-expanded="false" aria-label="Traffic legend">Legend</button><button type="button" class="mw-preview-flow-status" disabled aria-live="polite">Checking…</button><div class="mw-traffic-legend mw-preview-legend" hidden>${trafficLegendMarkup}</div>`
   const toggleBtn=previewTrafficBox.querySelector('.mw-traffic-toggle')
   const legBtn=previewTrafficBox.querySelector('.mw-traffic-legend-btn')
   const legBox=previewTrafficBox.querySelector('.mw-preview-legend')
   toggleBtn.onclick=()=>{
    trafficEnabled=!trafficEnabled
    toggleBtn.textContent=trafficEnabled?'Traffic on':'Traffic off'
    toggleBtn.setAttribute('aria-pressed',String(trafficEnabled))
    preview?.setTraffic?.(trafficEnabled)
    if(!trafficEnabled)trafficOverlayState={...trafficOverlayState,active:false,enabled:false}
    syncNavFlow(null,true);updatePreviewTrafficStatus()
   }
   legBtn.onclick=()=>{
    const open=legBox.hidden
    legBox.hidden=!open
    legBtn.setAttribute('aria-expanded',String(open))
   }
   previewTrafficBox.querySelector('.mw-preview-flow-status').onclick=()=>{
    if(!trafficEnabled||trafficOverlayState.limited)return
    clearNavFlow()
    trafficOverlayState={active:false,error:false,enabled:true}
    preview?.setTraffic?.(true)
    syncNavFlow(null,true);updatePreviewTrafficStatus()
   }
   stage.after(previewTrafficBox)
  }else{
   const toggleBtn=previewTrafficBox.querySelector('.mw-traffic-toggle')
   toggleBtn.textContent=trafficEnabled?'Traffic on':'Traffic off'
   toggleBtn.setAttribute('aria-pressed',String(trafficEnabled))
  }
  syncNavFlow(null,true);updatePreviewTrafficStatus()
 }
 function guide(r,showPreview=false,previewOptions={}){
  if(previewOptions&&typeof previewOptions.trafficOverlay==='boolean')previewOverlayEnabled=previewOptions.trafficOverlay
  else if(typeof options.trafficOverlay==='boolean')previewOverlayEnabled=options.trafficOverlay
  if(!showPreview){preview?.remove();preview=null;clearPreviewTraffic()}
  const pickupPt=r&&(r.pin||r.pickupPos||stops[r.a]),destPt=r&&(r.destPin||r.destPos||stops[r.b])
  if(!r||typeof r.id!=='string'||!r.id||![2,3,4].includes(r.s)||!inside(pickupPt)||!inside(destPt)){
   if(tripInfo){clearGuidance();tripInfo=null;leg='';lastGps=null;last='';voiceEnabled=false;voiceFault='';clearCar()}
   if(showPreview&&!preview&&options.mapResource&&window.mwStreetPreview){
    preview=window.mwStreetPreview(stage,m,tiles,(raw,signal)=>options.mapResource(null,raw,signal),{
     provider:options.mapProvider,archive:options.mapArchive||"local",styleUrl:options.mapStyleUrl,
     trafficOverlay:previewOverlayEnabled,trafficEnabled,
     onTrafficState:st=>{if(!st.active&&navFlowLayer&&trafficOverlayState.active)return;trafficOverlayState=st;if(st.active)clearNavFlow();updatePreviewTrafficStatus()}
    })
   }
   syncPreviewTraffic(showPreview)
   return
  }
  if(waitingPoint)setWaitingPoint(null)
  const key=r.id+':'+r.s+':'+JSON.stringify([pickupPt,destPt])
  if(key===leg){
   tripInfo=r
   syncVector(r)
   acceptRouting(r.routing)
   updateGuide();return
  }
  const changedRide=r.id!==tripInfo?.id,keepDrive=!changedRide&&drivePreference
  clearGuidance(!passenger&&!changedRide);drivePreference=keepDrive
  if(changedRide){tripInfo=null;lastGps=null;voiceEnabled=false;voiceFault='';carHeading=null;consentRide='';arrivalSpokenLeg='';clearCar()}
  tripInfo=r;leg=key;last=''
  if(!passenger&&r.s===4&&gps&&gpsAccuracy<=35&&fixExpiresAt>Date.now()){
   departureFix={pos:gps,accuracy:gpsAccuracy,at:fixAt}
  }
  if(consentRide===r.id)consentLeg=leg
  panel=document.createElement('section')
  panel.className='mw-guide mw-navigation'
  panel.setAttribute('aria-label',passenger?'Passenger trip tracking':'Driver navigation')
  panel.innerHTML=`<div class="mw-navhead">
   <div class="mw-maneuver"><span class="mw-turn" aria-hidden="true"></span><div>
    <span class="mw-stage"></span><span class="mw-turn-distance"></span>
    <strong class="mw-instruction"></strong><span class="mw-target"></span><span class="mw-next-after" hidden></span>
   </div><button class="mw-repeat" type="button" aria-label="Repeat direction" title="Repeat direction"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Zm4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg></button></div>
   <div class="mw-speed" hidden><b></b>km/h</div>
  </div>
  <div class="mw-map-actions">
   <button class="mw-recenter" type="button" aria-label="Recenter" aria-pressed="false" title="Recenter"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg><span>Recenter</span></button>
   <button class="mw-overview" type="button" aria-label="Overview" title="Overview"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/></svg><span>Overview</span></button>
  </div>
  ${passenger?'':'<div class="mw-camera-control"><span class="mw-drive-status" hidden></span><button class="mw-drive" type="button" aria-pressed="false" aria-label="Drive view"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2 22 21 12 16 2 21z"/></svg><span>Drive view</span></button></div>'}
  <div class="mw-navfooter">
   <div class="mw-progress" hidden aria-hidden="true"><div class="mw-progress-fill"></div></div>
   <div class="mw-trip-summary"><strong class="mw-distance"></strong><div class="mw-status-row"><span class="mw-navstatus"></span><span class="mw-gps-quality" data-level="paused" hidden></span></div></div>
   <div class="mw-traffic-status" role="status" aria-label="Route traffic" aria-atomic="true">
    <div class="mw-traffic-copy"><span class="mw-signal" hidden></span><span class="mw-flow-detail"></span><span class="mw-traffic-updated" hidden></span></div>
    <div class="mw-traffic-controls" hidden><button class="mw-traffic-toggle" type="button" aria-pressed="true" title="Toggle traffic overlay">Traffic on</button><button class="mw-traffic-legend-btn" type="button" aria-expanded="false" aria-label="Traffic legend" title="Traffic legend">Legend</button></div>
   </div>
   <div class="mw-alternatives" role="group" aria-label="Route alternatives" hidden></div>
   <div class="mw-primary-actions"><button class="mw-start" type="button"></button></div>
   ${passenger?'':'<button class="mw-voice" type="button" aria-pressed="false">Voice off</button>'}
   <details class="mw-options"><summary>Route details</summary><div class="mw-options-content">
    ${passenger?'':'<label>Voice volume <input class="mw-volume" type="range" min="0.1" max="1" step="0.1" value="1"></label>'}
    <button class="mw-road" type="button">Road route</button> <button class="mw-theme-toggle" type="button" title="Switch Day / Night navigation mode">Display: Auto</button><p class="mw-navnotice" role="status"></p>
    <div class="mw-traffic-legend">${trafficLegendMarkup}</div>
    <details class="mw-steps" hidden><summary>Route steps</summary><ol></ol></details>
   </div></details>
   <div class="mw-traffic-legend-popover mw-traffic-legend" role="region" aria-label="Traffic legend" hidden>${trafficLegendMarkup}</div>
   <p class="mw-voice-status" role="status" hidden></p>
   <div class="mw-consent" hidden><strong>Show route, traffic and ETA?</strong><p></p>
    <button class="mw-load" type="button">Load route</button> <button class="mw-dismiss" type="button">Not now</button>
   </div>
  </div>`
  panel.querySelector('.mw-consent p').textContent='Share your location and stop with TomTom or the configured routing service. Your current position is sent again for traffic and rerouting. Your passenger sees the route and ETA.'
  panel.querySelector('.mw-repeat').hidden=passenger
  stage.dataset.navigation=passenger?'passenger':'driver'
  node.after(panel)
  applyNavTheme()
  panel.querySelector('.mw-theme-toggle').onclick=()=>{
   navTheme=navTheme==='auto'?'night':navTheme==='night'?'day':'auto'
   try{localStorage.setItem('mwNavTheme',navTheme)}catch{}
   applyNavTheme()
  }
  panel.querySelector('.mw-road').hidden=!canRoute||passenger
  panel.querySelector('.mw-road').onclick=()=>{
   if(consentLeg===leg)loadRoad(false)
   else showConsent()
   m.invalidateSize()
  }
  panel.querySelector('.mw-dismiss').onclick=()=>{
   panel.querySelector('.mw-consent').hidden=true
   const start=panel.querySelector('.mw-start')
   const control=start.closest('[hidden]')?panel.querySelector('.mw-options>summary'):start
   control.focus({preventScroll:true})
  }
  panel.querySelector('.mw-load').onclick=()=>{consentLeg=leg;consentRide=tripInfo.id;panel.querySelector('.mw-consent').hidden=true;loadRoad(false);updateGuide()}
  panel.querySelector('.mw-recenter').onclick=focusCar
  panel.querySelector('.mw-overview').onclick=()=>{setFollowing(false);updateGuide(true)}
  panel.querySelector('.mw-traffic-toggle').onclick=()=>{
   trafficEnabled=!trafficEnabled
   vector?.setTraffic?.(trafficEnabled)
   if(!trafficEnabled)clearNavFlow()
   updateGuide()
  }
  panel.querySelector('.mw-traffic-legend-btn').onclick=()=>{
   legendOpen=!legendOpen
   panel.querySelector('.mw-options').open=false
   updateGuide()
  }
  if(!passenger){
   const camera=panel.querySelector('.mw-camera-control')
   camera.hidden=r.s===3
   camera.querySelector('.mw-drive').onclick=()=>{
    if(!cameraViewport&&!canCenterDrive()){
     if(!offline&&navigator.onLine!==false)startNavigation()
     return
    }
    drivePreference=!cameraViewport;setDriveView(drivePreference)
    if(!cameraViewport)setFollowing(true)
    followPosition();updateGuide()
   }
  }
  panel.querySelector('.mw-start').onclick=startNavigation
  if(!passenger){
   const volume=panel.querySelector('.mw-volume')
   volume.value=String(voiceVolume)
   volume.oninput=()=>{voiceVolume=Number(volume.value);syncVoice()}
  }
  if(!passenger)panel.querySelector('.mw-voice').onclick=()=>{if(voiceEnabled){voiceEnabled=false;voiceFault='';stopSpeech()}else enableVoice();updateGuide()}
  panel.querySelector('.mw-repeat').onclick=()=>{speakDirection(true);updateGuide()}
  panel.addEventListener('keydown',event=>{
   if(event.key!=='Escape')return
   const details=panel.querySelector('.mw-options')
   if(!panel.querySelector('.mw-consent').hidden)panel.querySelector('.mw-dismiss').click()
   else if(legendOpen){legendOpen=false;updateGuide();panel.querySelector('.mw-traffic-legend-btn')?.focus()}
   else if(details.open){details.open=false;details.querySelector('summary').focus()}
  })
  if(m.getZoom()==null)m.setView(r.pin||r.pickupPos||stops[r.a],15,{animate:false})
  syncVector(r)
  routeLayer=L.layerGroup().addTo(m)
  acceptRouting(r.routing)
  // A consented pickup session continues into the drop-off leg without a
  // second start gesture. The route still waits for a precise, fresh fix.
  if(consentLeg===leg&&r.s!==3&&gps&&gpsAccuracy<=35&&fixExpiresAt>Date.now()&&!road)scheduleReroute('start')
  if(r.s!==3&&gps)setFollowing(true)
  if(drivePreference&&r.s!==3)setDriveView(true)
  updateGuide(true);followPosition()
 }
 function updateGuide(fit=false){
  if(!tripInfo||!panel)return
  syncDriveCamera()
  clearTimeout(trafficTimer);trafficTimer=0
  if(road&&road.expiresAt<=Date.now()){
   stopSpeech();road=null;spokenCues.clear();stage.querySelector('.mw-route-credit')?.remove()
   message=passenger?'Waiting for your driver to update the route.':'The previous route expired. Share precise GPS to load a new route.'
  }
  const r=tripInfo,[from,to,start,end]=endpoints(),hasGps=!!gps&&fixExpiresAt>Date.now(),goodGps=hasGps&&gpsAccuracy<=35
  const display=road?mwNavigation.guidance(road):null
  const direct=inside(from)?m.distance(from,to):null
  const offlineNow=offline||navigator.onLine===false
  if(offlineNow&&vector){vector.remove();vector=null;lastVectorProvider='';lastVectorTraffic=false}
  const offRoute=road?.offRoute>=2
  const waitingToDepart=!passenger&&r.s===4&&!!road&&goodGps&&!departed
  const liveEta=!!display&&goodGps&&!offlineNow&&r.s!==3&&!request&&road.offRoute===0
  const status=offlineNow?'Offline':request?(road?'Rerouting':'Loading route'):offRoute?'Off route':hasGps&&!goodGps?'Weak GPS':road&&!hasGps?'GPS paused':liveEta?(passenger?'Tracking driver':road.geometryOnly?'Road ETA only':'Guidance ready'):passenger&&!road?(hasGps?'GPS only':'No live GPS'):'Route preview'
  const target=r.s===2?(r.pickupLabel||(r.pin?'Custom pickup pin':names[r.a])):(r.destLabel||(r.destPin?'Custom destination':names[r.b]))
  panel.dataset.state=status.toLowerCase().replaceAll(' ','-')
  panel.querySelector('.mw-stage').textContent=r.s===2?'To pickup':r.s===3?'At pickup · Next stop':'On trip · Drop-off'
  panel.querySelector('.mw-navstatus').textContent=status
  const gpsBadge=panel.querySelector('.mw-gps-quality')
  if(gpsBadge){
   const sig=mwNavigation.gpsSignal(gpsAccuracy,hasGps)
   gpsBadge.dataset.level=sig.level
   gpsBadge.textContent=sig.label
   gpsBadge.hidden=!hasGps&&!road
  }
  const progBar=panel.querySelector('.mw-progress')
  if(progBar){
   const prog=mwNavigation.routeProgress(road)
   progBar.hidden=!road||r.s===3
   if(!progBar.hidden)progBar.querySelector('.mw-progress-fill').style.width=prog.percent+'%'
  }
  let instruction=target,turnDistance='',kind='arrive'
  const routeEnd=road?.points?.at(-1)
  const nearStop=hasGps&&(m.distance(gps,to)<50||(routeEnd&&m.distance(gps,routeEnd)<45))
  const arrivedNow=!!(display&&liveEta&&display.remaining<35&&nearStop&&[2,4].includes(r.s))
  if(arrivedNow)stage.dataset.arrived='yes'
  else delete stage.dataset.arrived
  if(!passenger){
   if(r.s===3)instruction='Start trip when your passenger is ready'
   else if(offlineNow)instruction='Reconnect to resume guidance'
   else if(offRoute)instruction=request?'Finding an updated road route':'You are off the loaded route'
   else if(road&&!hasGps)instruction='Resume live GPS'
   else if(road&&!goodGps)instruction='Waiting for precise GPS'
   else if(arrivedNow){
    instruction=r.s===2?'You are near the pickup':'You are near the drop-off'
   }
   else if(road?.geometryOnly)instruction='Turn directions unavailable'
   else if(waitingToDepart)instruction='Route ready · Guidance starts when you move'
   else if(display&&liveEta){instruction=display.text;turnDistance=mwNavigation.metric(display.nextDistance);kind=display.kind}
  }
  panel.dataset.turn=turnDistance?'next':'overview'
  const speed=panel.querySelector('.mw-speed')
  speed.hidden=passenger||!goodGps||localSpeed===null||r.s===3
  speed.querySelector('b').textContent=speed.hidden?'':String(localSpeed)
  stage.dataset.tracking=hasGps&&following&&r.s===4?'yes':'no'
  panel.querySelector('.mw-turn').innerHTML=turnIcon(kind)
  panel.querySelector('.mw-turn-distance').textContent=turnDistance
  panel.querySelector('.mw-instruction').textContent=instruction
  panel.querySelector('.mw-target').textContent=passenger||instruction===target?'':target
  const nextAfter=panel.querySelector('.mw-next-after')
  if(!passenger&&!waitingToDepart&&liveEta&&display?.following&&!road.geometryOnly){
   nextAfter.textContent='Then '+display.following.text+(display.following.distance>=20?' ('+mwNavigation.metric(display.following.distance)+')':'')
   nextAfter.hidden=false
  }else{nextAfter.textContent='';nextAfter.hidden=true}
  const stats=panel.querySelector('.mw-distance')
  if(display){
   const minutes=Math.max(1,Math.ceil(Math.round(display.duration)/60))
   const arrival=new Date((road.progressAt??Date.now())+display.duration*1000).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit'})
   const timing=liveEta?(r.s===2?'Pickup ETA ':'Drop-off ETA ')+arrival:r.s===3?'Road estimate':'Last route estimate'
   stats.textContent=(liveEta&&display.remaining<20?'Nearby':minutes+' min')+' · '+mwNavigation.metric(display.remaining)+' · '+timing
  }else stats.textContent=direct===null?(passenger?'Waiting for driver GPS':'Share live GPS for pickup ETA'):mwNavigation.metric(direct)+' straight-line · No road ETA'
  const traffic=mwNavigation.trafficIndicator(road,Date.now(),offlineNow,passenger,!!request)
  const indicator=panel.querySelector('.mw-traffic-status')
  // Keep setup prompts by the turn card. Once routed, put traffic next
  // to the ETA even if the top of the map has scrolled out of sight.
  const container=panel.querySelector(road?'.mw-navfooter':'.mw-navhead')
  if(indicator.parentElement!==container){
   if(road)container.querySelector('.mw-trip-summary').after(indicator)
   else container.append(indicator)
  }
  indicator.dataset.traffic=traffic.state
  let detail=traffic.text
  if(!road&&!offlineNow&&!request){
   const reason=routingState?.reason||''
   if(/disabled|configuration|not-configured/.test(reason))detail='Road routing is unavailable · Setup required'
   else if(/budget|quota|limit/.test(reason))detail='Route updates paused · Free limit reached'
   else if(!hasGps&&drivePreference)detail='Waiting for precise GPS · Check location access'
   else if(!hasGps)detail=passenger?'Waiting for a fresh driver location':'Start navigation to share GPS and get directions'
   else if(!goodGps)detail='Precise GPS needed · Accuracy within 35 m'
   else if(reason==='route-pending'||reason==='request-throttled')detail='Waiting for a road route update'
   else if(['provider-retry-compact','provider-invalid-route','provider-timeout','provider-unavailable','provider-request-rejected','provider-cooldown','usage-storage-unavailable','fresh-gps-required','ride-changed'].includes(reason))detail=routingMessage(routingState)
   else if(failures&&message)detail=message
   else if(passenger)detail='Driver location live · Road route unavailable'
   else detail=consentLeg!==leg?'Enable road guidance for turns and ETA':'Waiting for road directions'
  }
  if(!road&&goodGps&&!offlineNow&&!request&&failures&&consentLeg===leg){
   panel.querySelector('.mw-navstatus').textContent='Route unavailable'
  }
  if(!road&&!request&&goodGps&&consentLeg===leg&&nextRequestAt>Date.now()){
   const seconds=Math.ceil((nextRequestAt-Date.now())/1000)
   detail+=seconds>=120?' · Retry in '+Math.ceil(seconds/60)+' min':' · Retry in '+seconds+' s'
   cooldownTimer ||= setTimeout(()=>{cooldownTimer=0;updateGuide()},seconds>=120?30000:1000)
  }
  stage.dataset.flow=traffic.state
  if(traffic.severe)stage.dataset.severe='yes'
  else delete stage.dataset.severe
  const signal=indicator.querySelector('.mw-signal'),caption=indicator.querySelector('.mw-flow-detail')
  // Always show an honest traffic status, including when there is no road route.
  signal.hidden=false
  const label=traffic.label||(traffic.state==='stale'?'Traffic stale':traffic.state==='pending'?(request?'Checking traffic':'Traffic pending'):'Traffic unavailable')
  if(signal.textContent!==label)signal.textContent=label
  const shownDetail=!trafficEnabled&&road?detail+' · Overlay hidden':detail
  if(caption.textContent!==shownDetail)caption.textContent=shownDetail
  const controls=indicator.querySelector('.mw-traffic-controls')
  const wantOverlay=r.trafficOverlay===true||options.trafficOverlay===true
  controls.hidden=!road&&!wantOverlay
  const toggleBtn=controls.querySelector('.mw-traffic-toggle')
  toggleBtn.textContent=trafficEnabled?'Traffic on':'Traffic off'
  toggleBtn.setAttribute('aria-pressed',String(trafficEnabled))
  const legendBtn=controls.querySelector('.mw-traffic-legend-btn')
  legendBtn.setAttribute('aria-expanded',String(legendOpen))
  panel.querySelector('.mw-traffic-legend-popover').hidden=!legendOpen
  updateTrafficStamp()
  syncNavFlow(r.id,wantOverlay)
  const rawTrafficSections=traffic.fresh?mwNavigation.remainingTraffic(road):[]
  const trafficSections=trafficEnabled?rawTrafficSections:[]
  // Invalidate the visual report even without a new poll or GPS sample.
  if(road){
   const now=Date.now(),deadline=road.freshUntil>now?road.freshUntil:road.expiresAt
   trafficTimer=setTimeout(()=>{trafficTimer=0;updateGuide()},Math.max(20,deadline-now+5))
  }
  const altBar=panel.querySelector('.mw-alternatives')
  const showAlts=!passenger&&r.s!==3&&typeof options.selectRoute==='function'&&road?.alternatives?.length>1
  altBar.hidden=!showAlts
  if(showAlts){
   const altKey=road.loadedAt+':'+road.selectedIndex+':'+selectingRoute
   if(altBar.dataset.key!==altKey){
    altBar.replaceChildren()
    for(const alt of road.alternatives){
     const btn=document.createElement('button')
     btn.type='button'
     btn.className='mw-alt-pill'
     const selected=alt.index===road.selectedIndex
     btn.setAttribute('aria-pressed',String(selected))
     btn.disabled=selectingRoute||offlineNow
     const mins=Math.max(1,Math.ceil(Math.round(alt.duration)/60))
     const deltaMin=Math.round((alt.deltaSeconds||0)/60)
     const deltaText=selected?'':deltaMin>0?' (+'+deltaMin+' min)':deltaMin<0?' ('+deltaMin+' min)':' (same)'
     const prefix=alt.index===0?(road.trafficOptimized?'Best · ':''):''
     const via=alt.label?alt.label+' · ':''
     btn.textContent=prefix+via+mins+' min'+deltaText+' · '+mwNavigation.metric(alt.distance)
     btn.onclick=()=>switchRoute(alt.index)
     altBar.append(btn)
    }
    altBar.dataset.key=altKey
   }
  }else altBar.dataset.key=''
  let notice=message||(road?.roadAccess?.warning)||(road?(passenger?'The route is shared with your driver.':'Route updates adaptively while moving, or every '+Math.round((road.idleRefreshMs||300000)/60000)+' minutes when stopped. Rerouting starts after confirmed deviation.'):(passenger?'Waiting for your driver to start navigation.':'Start navigation for an arrival estimate.'))
  if(!canRoute)notice='Road guidance is unavailable in this build.'
  if(offlineNow)notice=road?'Offline · Loaded route kept. Road tiles and rerouting need a connection.':'Offline · Road guidance needs a connection.'
  panel.querySelector('.mw-navnotice').textContent=notice
  const open=panel.querySelector('.mw-road')
  open.textContent=request?'Routing…':road?'Refresh route':'Road route'
  const cooldown=Math.max(nextRequestAt,road?lastRequest+90000:0)-Date.now()
  const canLoad=inside(from)&&goodGps&&r.s!==3&&!passenger&&!document.hidden
  open.disabled=!!request||!canLoad||offlineNow||cooldown>0
  if(cooldown>0&&!cooldownTimer)cooldownTimer=setTimeout(()=>{cooldownTimer=0;updateGuide()},Math.min(3600000,cooldown+50))
  panel.querySelector('.mw-recenter').disabled=!hasGps
  const driveButton=panel.querySelector('.mw-drive')
  if(driveButton)driveButton.disabled=!cameraViewport&&!goodGps&&(starting||offlineNow||!canRoute)
  const startButton=panel.querySelector('.mw-start')
  startButton.textContent=request?'Routing…':starting?'Starting…':road&&!hasGps?'Resume GPS':!road?(r.s===2?'Navigate to pickup':'Navigate to destination'):'Resume navigation'
  if(!request&&!starting&&!road&&goodGps&&consentLeg===leg)startButton.textContent='Retry route'
  startButton.disabled=!!request||starting||offlineNow||(!road&&goodGps&&consentLeg===leg&&cooldown>0)
  panel.querySelector('.mw-primary-actions').hidden=!canRoute||passenger||r.s===3||!!road&&hasGps&&!voiceFault
  if(!passenger){
   syncVoice();speakDirection()
   const voiceButton=panel.querySelector('.mw-voice')
   voiceButton.textContent=voiceEnabled?'Voice on':'Voice off'
   voiceButton.setAttribute('aria-pressed',String(voiceEnabled))
   voiceButton.setAttribute('aria-label',voiceEnabled?'Mute voice guidance':'Enable voice guidance')
   voiceButton.title=voiceEnabled?'Spoken directions use the device voice':'Turn on spoken turn-by-turn directions'
   const repeat=panel.querySelector('.mw-repeat')
   repeat.hidden=!road||road.geometryOnly
   repeat.disabled=!canSpeak()
   panel.querySelector('.mw-voice-status').hidden=!voiceFault
   panel.querySelector('.mw-voice-status').textContent=voiceFault
  }
  panel.querySelector('.mw-steps').hidden=!road||road.geometryOnly
  if(road){
   const list=panel.querySelector('.mw-steps ol')
   if(list.dataset.route!==road.loadedAt){
    list.replaceChildren()
    road.steps.slice(0,60).forEach(step=>{
     const item=document.createElement('li')
     item.textContent=mwNavigation.instruction(step).text+(step.distance?' · '+mwNavigation.metric(step.distance):'')
     list.append(item)
    })
    list.dataset.route=road.loadedAt
   }
   Array.from(list.children).forEach((item,i)=>{if(i===display.index)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current')})
  }
  routeLayer.clearLayers();departure?.remove();departure=null
  const projection=road?mwNavigation.project(road,inside(from)?from:road.start,road.progress,road.progress):null
  const matched=hasGps&&goodGps?matchedGps():null
  const snapped=!!matched?.snapped
  const displayPos=snapped?matched.matched:(hasGps?gps:null)
  let displayHeading=carHeading??(snapped?matched.bearing:null)
  if(snapped&&displayHeading==null&&projection&&road.points[projection.index]&&road.points[projection.index-1]){
   const pa=road.points[projection.index-1],pb=road.points[projection.index]
   displayHeading=(Math.atan2((pb[1]-pa[1])*Math.cos(pa[0]*Math.PI/180),pb[0]-pa[0])*180/Math.PI+360)%360
  }
  const passedPoints=road&&projection&&road.progress>0?[...road.points.slice(0,projection.index),projection.point]:[]
  const unselectedAlts=road?.alternatives?.filter(alt=>alt.index!==road.selectedIndex&&alt.points.length>=2)||[]
  const renderVector=points=>vector?.update({start,end,points,passedPoints,alternatives:unselectedAlts,trafficSections,trafficEnabled,state:traffic.state,nearby:nearbyRows,
   weak:!!road?.offRoute,position:displayPos,heading:displayHeading,offline:offlineNow,
   drive:!!cameraViewport&&goodGps&&cameraViewport.dataset.driveView!=='waiting',
   angle:cameraAngle,speed:localSpeed,distance:display?.nextDistance,theme:resolvedTheme()})
  if(!inside(from)&&!road){renderVector([]);if(fit&&!following)fitTrip([start,end],{padding:[48,50],maxZoom:17,animate:false});return}
  const points=road?(projection&&road.progress>0?[projection.point,...road.points.slice(projection.index)]:road.points):[from,to]
  renderVector(road?points:[])
  if(!hasGps&&r.s===2&&!car&&inside(from))departure=L.circleMarker(from,{radius:7,color:'#fff',fillColor:'#84c6ff',fillOpacity:.7}).addTo(m)
  for(const alt of unselectedAlts){
   L.polyline(alt.points,{color:'#94a3b8',weight:6,dashArray:'8 8',interactive:false,smoothFactor:0,className:'mw-alt-route',opacity:offlineNow?.4:.72}).addTo(routeLayer)
  }
  // Green only for verified live free-flowing traffic when traffic display is ON; neutral blue otherwise.
  if(road)for(const [color,weight] of [['#06101a',11],[trafficEnabled&&traffic.state==='clear'?'#22c55e':'#e2ff38',9]])L.polyline(points,{color,weight,className:color==='#06101a'?'mw-soft-shadow':'mw-road-active',interactive:false,smoothFactor:0,opacity:road.offRoute ? .32 : offlineNow ? .65 : 1}).addTo(routeLayer)
  for(const section of trafficSections){
   const color=['#64748b','#eab308','#f97316','#ff3048','#991b1b'][section.magnitude]
   const opts={color,weight:10,interactive:false,smoothFactor:0,className:'mw-traffic-segment',opacity:1}
   if(section.points.length===1)L.circleMarker(section.points[0],{...opts,radius:5,color:'#fff',weight:1,fillColor:color,fillOpacity:1}).addTo(routeLayer)
   else L.polyline(section.points,opts).addTo(routeLayer)
  }
  if(!passenger&&!waitingToDepart&&liveEta&&!road.geometryOnly&&display.nextDistance>35&&display.nextDistance<350&&['left','right','slight-left','slight-right','sharp-left','sharp-right','uturn','roundabout'].includes(display.kind)){
   const icon=L.divIcon({className:'mw-road-turn',iconSize:[32,32],iconAnchor:[16,16],html:'<span>'+turnIcon(display.kind)+'</span>'})
   L.marker(display.maneuverPosition,{icon,interactive:false,keyboard:false,zIndexOffset:250}).addTo(routeLayer)
  }
  // Mark one actual reported location, never manufacture a traffic queue.
  const worst=trafficSections.at(-1)
  if(worst?.magnitude>=2){
   const point=worst.points[Math.floor((worst.points.length-1)/2)]
   const icon=L.divIcon({className:'mw-incident',iconSize:[30,30],iconAnchor:[15,15],
    html:'<span data-level="'+worst.magnitude+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 16v-5l3-6h12l3 6v5H3Zm2 0v3m14-3v3M4 11h16m-13 2h1m8 0h1" stroke="white" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg></span>'})
   L.marker(point,{icon,interactive:false,keyboard:false,zIndexOffset:-500,title:'Reported traffic incident'}).addTo(routeLayer)
  }
  if(fit&&!following){
   const clearance=Math.min(Math.round(node.clientHeight*.31),panel.querySelector('.mw-navhead').offsetHeight+58)
   fitTrip([...points,start,end],{paddingTopLeft:[48,clearance],paddingBottomRight:[68,70],maxZoom:17,animate:false})
  }
 }
 function routingMessage(state){
  const reason=state?.reason
  if(reason==='provider-retry-compact')return 'Request rejected · Trying coded guidance next'
  if(reason==='provider-unavailable')return 'Routing service unavailable'
  if(reason==='provider-request-rejected')return 'Provider could not route this trip'
  if(reason==='provider-timeout')return 'Road request timed out'
  if(reason==='provider-invalid-route')return 'Provider returned an unusable route'
  if(reason==='usage-storage-unavailable')return 'Route storage unavailable'
  if(reason==='provider-cooldown')return 'Routing service paused'
  if(reason==='ride-changed')return 'Ride changed · Syncing the current trip'
  if(state?.reason==='fresh-gps-required')return 'Waiting for a fresh, precise driver location to update the route.'
  if(['route-pending','request-throttled'].includes(state?.reason))return 'A route update is waiting. Loaded directions remain available until they expire.'
  if(['routing-disabled','provider-not-configured','provider-configuration-required'].includes(state?.reason))return 'Routing setup is not ready yet.'
  if(['start-navigation','waiting-for-driver'].includes(state?.reason))return passenger?'Waiting for your driver to start navigation.':'Start navigation to share precise GPS and load a route.'
  if(state?.reason?.includes('budget')||state?.reason?.includes('limit')||state?.reason?.includes('quota'))return 'Routing allowance protected.'+(road?' The last route remains available until it expires.':' Route updates are paused at the free-plan safety limit.')
  return road?'Could not refresh the route. Loaded directions are kept until they expire.':'Road route is unavailable. Try again when connected.'
 }
 function acceptRouting(state){
  if(!state||!tripInfo||state.tripId&&state.tripId!==tripInfo.id||state.stage!=null&&state.stage!==tripInfo.s)return false
  if(state.status!=='ready'){
   routingState=state
   if(!request)message=routingMessage(state)
   return false
  }
  if(road&&state.generatedAt<road.generatedAt)return true
  if(road&&String(state.revision)===road.revision){
   routingState=state
   if(state.reason&&!['traffic-aware','fallback-no-live-traffic'].includes(state.reason)){
    message=routingMessage(state)
    if(Number.isFinite(state.retryAfterMs))nextRequestAt=Math.max(nextRequestAt,Date.now()+Math.min(86400000,Math.max(0,state.retryAfterMs)))
   }
   return true
  }
  try{
   const parsed=mwNavigation.snapshot(state,Date.now(),tripInfo)
   if(!parsed)return false
   const previous=road?.offRoute===0?mwNavigation.guidance(road):null,previousCue=mwNavigation.voiceCue(previous)
   const alreadySpoken=previousCue&&spokenCues.has(leg+':'+road.loadedAt+':'+previousCue.key),previousSpeechAt=lastSpeechAt
   parsed.loadedAt=String(state.revision)+':'+(++routeSerial);parsed.start=parsed.points[0];parsed.leg=leg
   stopSpeech();spokenCues.clear();lastSpeechAt=-Infinity
   road=parsed;routingState=state;failures=0;message='';routeInitialized=false;wrongWayCount=0
   lastRequest=Math.max(lastRequest,parsed.generatedAt)
   nextRequestAt=Math.max(nextRequestAt,parsed.generatedAt+mwNavigation.deviationGap)
   let credit=stage.querySelector('.mw-route-credit')
   if(!credit){credit=document.createElement('span');credit.className='mw-route-credit';stage.querySelector('.credit')?.append(credit)}
   credit.textContent=parsed.provider==='tomtom'?' · © TomTom':parsed.provider==='ors'?' · OpenRouteService':parsed.provider==='geoapify'?' · Geoapify':parsed.provider==='valhalla'?' · Valhalla':' · OSRM'
   if(gps&&fixExpiresAt>Date.now()&&gpsAccuracy<=35&&tripInfo.s!==3&&
     (passenger||tripInfo.s!==4||departed||dropoffReachedOnFirstFix()))progressRoad(parsed.start,true)
   if(alreadySpoken&&road.offRoute===0){
    const current=mwNavigation.guidance(road),cue=mwNavigation.voiceCue(current)
    // A traffic-only revision must not repeat the same upcoming turn. A new
    // maneuver, distance band or confirmed reroute still gets a fresh cue.
    if(cue&&cue.band===previousCue.band&&current.text===previous.text&&current.kind===previous.kind&&mwNavigation.distance(current.maneuverPosition,previous.maneuverPosition)<10){
     spokenCues.add(leg+':'+road.loadedAt+':'+cue.key);lastSpeechAt=previousSpeechAt
    }
   }
   if(cameraViewport&&following)followPosition()
   return true
  }catch{message='The route could not be displayed. Waiting for a valid update.';return false}
 }
 async function switchRoute(index){
  if(selectingRoute||!tripInfo||passenger||typeof options.selectRoute!=='function'||!road||road.selectedIndex===index||offline||navigator.onLine===false)return
  selectingRoute=true
  request?.abort();request=null
  const reqLeg=leg,reqStage=tripInfo.s,ctrl=new AbortController()
  const timer=setTimeout(()=>ctrl.abort(),10000)
  updateGuide()
  try{
   const result=await options.selectRoute({op:'selectRoute',role:'driver',id:tripInfo.id,s:reqStage,index},{signal:ctrl.signal})
   if(ctrl.signal.aborted||leg!==reqLeg||tripInfo?.s!==reqStage)return
   const state=result?.routing??result
   if(acceptRouting(state))updateGuide(false)
   else{message=routingMessage(state);updateGuide()}
  }catch{
   if(leg===reqLeg&&tripInfo?.s===reqStage){message='Could not switch route. Keeping current route.';updateGuide()}
  }finally{
   clearTimeout(timer);selectingRoute=false
   if(leg===reqLeg&&tripInfo?.s===reqStage)updateGuide()
  }
 }
 async function loadRoad(automatic=false,reason=road?'refresh':'start'){
  if(!tripInfo||!canRoute||passenger||typeof options.requestRoute!=='function'||consentLeg!==leg||request||offline||navigator.onLine===false||document.hidden)return
  const goodGps=!!gps&&gpsAccuracy<=35&&fixExpiresAt>Date.now()
  if(!goodGps||tripInfo.s===3){message='Share a fresh, precise GPS location to load the road route.';updateGuide();return}
  const now=Date.now(),minNext=Math.max(nextRequestAt,reason==='refresh'?lastRequest+90000:0)
  if(now<minNext){if(automatic)scheduleReroute(reason);return}
  clearTimeout(retryTimer);retryTimer=0
  if(!automatic)failures=0
  lastRequest=now;nextRequestAt=now+mwNavigation.deviationGap
  const current=request=new AbortController(),requestLeg=leg,requestStage=tripInfo.s
  const timer=setTimeout(()=>current.abort(),14000)
  message='';updateGuide()
  try{
   const payload={op:'route',role:'driver',id:tripInfo.id,s:requestStage,consent:true,reason}
   // Only send vehicle heading when actively moving so parked/stopped starts
   // never force an opposite-direction U-turn loop.
   const movingHeading=(tripInfo.s!==4||driving)&&Number.isFinite(carHeading)&&Date.now()-headingAt<=15000&&(localSpeed===null?Date.now()-headingAt<=8000&&reason!=='start':localSpeed>=8)
   if(movingHeading)payload.heading=Math.round(((carHeading%360)+360)%360)%360
   const result=await options.requestRoute(payload,{signal:current.signal})
   if(current.signal.aborted||request!==current||leg!==requestLeg||tripInfo?.s!==requestStage)return
   request=null
   const state=result?.routing??result
   const ready=acceptRouting(state)
   const outcome=mwNavigation.requestOutcome(state,ready)
   if(outcome!=='ready'){
    routingState=state
    if(outcome!=='waiting')failures=Math.min(failures+1,4)
    const delay=Number.isFinite(state?.retryAfterMs)?Math.max(2000,state.retryAfterMs):30000
    nextRequestAt=Math.max(nextRequestAt,Date.now()+Math.min(86400000,delay))
    if(state?.reason==='provider-retry-compact')nextRequestAt=Math.max(nextRequestAt,lastRequest+60000)
    message=routingMessage(state)
    if(outcome==='waiting'||outcome==='retry')scheduleReroute(reason)
   }else if(automatic&&road?.offRoute>=2){
    scheduleReroute('off-route')
   }
   if(!automatic&&ready&&gps)setFollowing(true)
   updateGuide(!automatic&&ready)
   if(following)followPosition()
  }catch{
   if(request!==current||leg!==requestLeg||tripInfo?.s!==requestStage)return
   request=null;routingState=null;failures=Math.min(failures+1,4)
   scheduleReroute(reason)
   message=road?'Could not refresh the route. Loaded directions are kept until they expire.':'Road route unavailable. Check your connection and try again.'
   updateGuide()
  }finally{
   clearTimeout(timer)
   if(request===current){request=null;updateGuide()}
  }
 }
 function trafficRefreshDue(){
  const idleMs=road?.idleRefreshMs||300000
  return !!road&&road.offRoute===0&&Date.now()>=road.freshUntil&&(mwNavigation.distance(road.start,gps||road.start)>=25||Date.now()-road.generatedAt>=idleMs)
 }
 function scheduleReroute(reason=road?'off-route':'start'){
  // A scheduled traffic refresh must never hold up a confirmed turn.
  if(retryTimer&&retryReason==='refresh'&&reason==='off-route'){
   clearTimeout(retryTimer);retryTimer=0
  }
  if(retryTimer||request||!canRoute||passenger||consentLeg!==leg||![2,4].includes(tripInfo?.s)||offline||navigator.onLine===false||document.hidden)return
  if(!road&&['provider-configuration-required','provider-not-configured','routing-disabled','free-limit-protected','provider-request-rejected','provider-invalid-route','provider-cooldown','usage-storage-unavailable'].includes(routingState?.reason))return
  const now=Date.now()
  const wait=mwNavigation.retryDelay({now,lastRequest,nextRequestAt,reason,failures,waiting:mwNavigation.requestOutcome(routingState,false)==='waiting'})
  retryReason=reason
  retryTimer=setTimeout(()=>{
   retryTimer=0
   const eligible=!road||reason==='refresh'&&trafficRefreshDue()||road.offRoute>=2
   if(eligible&&gps&&gpsAccuracy<=35&&fixExpiresAt>Date.now())loadRoad(true,reason)
  },Math.min(3600000,wait))
 }
 function dropoffReachedOnFirstFix(){
  return !routeInitialized&&gpsAccuracy<=20&&road.length>=60&&
    mwNavigation.distance(gps,road.points.at(-1))<=20&&mwNavigation.distance(gps,road.start)>=50
 }
 function progressRoad(previous,initial=false){
  if(!road.length){
   road.offRoute=!initial&&mwNavigation.distance(gps,endpoints()[1])>mwNavigation.deviationThreshold(gpsAccuracy)?road.offRoute+1:0
   if(!road.offRoute)road.progressAt=Math.min(fixAt,Date.now())
   if(road.offRoute>=2)scheduleReroute()
   return
  }
  const activeHeading=Number.isFinite(carHeading)&&Date.now()-headingAt<=15000?carHeading:null
  const movement=previous?mwNavigation.distance(previous,gps):0
  const bootstrap=!routeInitialized
  const threshold=mwNavigation.deviationThreshold(gpsAccuracy)
  const nearStart=bootstrap&&mwNavigation.distance(gps,road.start)<=60
  const minAlong=bootstrap?0:Math.max(0,road.progress-40)
  const maxAlong=nearStart?Math.min(road.length,150):bootstrap?road.length:Math.min(road.length,road.progress+Math.max(250,movement*2.2+gpsAccuracy*2))
  let projected=mwNavigation.project(road,gps,minAlong,maxAlong,activeHeading)
  routeInitialized=true
  if(!projected)return
  // Recover seamlessly after brief GPS signal freezes on fast corridors before
  // declaring a missed turn, requiring tight road alignment and matching course.
  if(!bootstrap&&projected.away>threshold&&maxAlong<road.length){
   const recovered=mwNavigation.project(road,gps,maxAlong,road.length,activeHeading)
   const aligned=activeHeading==null||recovered?.bearing==null||mwNavigation.angleDiff(activeHeading,recovered.bearing)<=65
   if(recovered&&recovered.away<=Math.min(20,threshold)&&aligned)projected=recovered
  }
  if(projected.away>threshold){
   if(initial&&(!passenger||nearStart))return
   wrongWayCount=0
   road.offRoute+=passenger&&gpsAccuracy<=20&&projected.away>65?2:1
   if(road.offRoute>=2)scheduleReroute('off-route')
   return
  }
  const nearPlannedUturn=road.steps.some(s=>s.modifier==='uturn'&&Math.abs(s.at-projected.along)<45)
  const movingBack=!bootstrap&&previous&&movement>=12&&projected.along<road.progress-18
  const headingOpposite=!bootstrap&&!passenger&&!nearPlannedUturn&&activeHeading!=null&&projected.bearing!=null&&(movement>=8||(localSpeed!=null&&localSpeed>=8))&&mwNavigation.angleDiff(activeHeading,projected.bearing)>130
  if(movingBack||headingOpposite){
   wrongWayCount++
   if(wrongWayCount>=2){road.offRoute=2;scheduleReroute('off-route');return}
  }else wrongWayCount=0
  road.offRoute=0
  clearTimeout(retryTimer);retryTimer=0
  road.progress=Math.max(road.progress,projected.along)
  road.progressAt=Math.min(fixAt,Date.now())
 }
 function resumeRouting(){
  if(!gps||gpsAccuracy>35||fixExpiresAt<=Date.now())return
  if(!road||road.offRoute>=2)scheduleReroute()
  else if(trafficRefreshDue())scheduleReroute('refresh')
 }
 function connectivity(){
  offline=navigator.onLine===false
  if(offline){stopSpeech();request?.abort();request=null;clearTimeout(retryTimer);retryTimer=0;clearNavFlow();trafficOverlayState={...trafficOverlayState,active:false};updatePreviewTrafficStatus()}
  else{resumeRouting();if(!tripInfo&&previewShowing)syncPreviewTraffic(true)}
  updateGuide()
 }
 function visibility(){
  if(document.hidden){stopSpeech();spokenCues.clear();request?.abort();request=null;clearTimeout(retryTimer);retryTimer=0;clearNavFlow()}
  else{resumeRouting();if(!tripInfo&&previewShowing)syncPreviewTraffic(true)}
  updateGuide()
 }
 m.on('resize',followPosition)
 if(passenger)m.on('resize',()=>{
  if(!edit||tripInfo||previewMoved||!pickup?.getElement()||!dest?.getElement()||!node.clientHeight||!node.clientWidth)return
  const bounds=m.getBounds().pad(-.08)
  const points=[pickup.getLatLng(),dest.getLatLng()]
  if(points.some(p=>!bounds.contains(p)))fitTrip(points,{padding:[42,42],maxZoom:17,animate:false})
 })
 let resizeRaf=0
 const resizeObserver=new ResizeObserver(()=>{
  if(resizeRaf)return
  resizeRaf=requestAnimationFrame(()=>{resizeRaf=0;if(!cameraViewport)m.invalidateSize({pan:false});followPosition()})
 })
 resizeObserver.observe(node);resizeObserver.observe(stage)
 window.addEventListener('online',connectivity);window.addEventListener('offline',connectivity)
 document.addEventListener('visibilitychange',visibility)
 function fitPassengerSheet(){
  if(!passenger||following||manualView||previewMoved||!pickup?.getElement()||!dest?.getElement())return
  const points=[pickup.getLatLng(),dest.getLatLng(),...(bookingPath||[])]
  if(tripInfo&&car?.getElement())points.push(car.getLatLng())
  fitTrip(points,{padding:[42,42],maxZoom:17,animate:false})
 }
 return {fitPassengerSheet,bookingRoad,guide,show,choose,chooseDest,pinMode,track,nearby,focusCar,startNavigation,setTheme:mode=>{if(['auto','day','night'].includes(mode)){navTheme=mode;applyNavTheme()}},focus:p=>{setFollowing(false);m.setView(p,17,{animate:false})},resize:()=>{m.invalidateSize();followPosition()},destroy:()=>{
  for(const marker of nearbyMarkers.values())marker.remove()
  nearbyMarkers.clear()
  for(const event of zoomEvents)node.removeEventListener(event,manualZoom,true)
  cancelAnimationFrame(resizeRaf);preview?.remove();clearPreviewTraffic();resizeObserver.disconnect();clearGuidance();tripInfo=null;clearCar();window.removeEventListener('online',connectivity);window.removeEventListener('offline',connectivity);document.removeEventListener('visibilitychange',visibility);m.remove()
 }}
}

;document.documentElement.classList.add('mw-coast-streets','mw-coast7');
