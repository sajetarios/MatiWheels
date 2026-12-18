const stops=[[6.95012,126.21707],[6.9568,126.20755],[6.95196,126.21626],[6.95744,126.20773],[6.92443,126.28302],[6.93227,126.25522]]
function inside(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=6.9&&p[0]<=6.99&&p[1]>=126.17&&p[1]<=126.31}
function rounded(p){return p.map(z=>Math.round(z*10000)/10000)}
function customFare(pin,b,v,n){
 const km=Math.hypot((pin[0]-stops[b][0])*111,(pin[1]-stops[b][1])*110.4)*1.25
 return {fare:Math.round(([55,26,23][v]+km*[14,9,7][v]+(n-1)*5)/5)*5,minutes:Math.ceil(3+km*[2.6,2.8,3.2][v])}
}
function streets(node,onPin,onNote){
 const m=L.map(node,{boxZoom:false,preferCanvas:true,maxBounds:[[6.84,126.09],[7.05,126.39]],minZoom:11,maxZoom:19,attributionControl:false,scrollWheelZoom:false})
 const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:1,updateWhenIdle:true}).addTo(m)

 tiles.on('tileerror',()=>{onNote('Street tiles unavailable. You can still choose a landmark.')})
 let pickup,dest,link,last='',edit=false
 function choose(p){
   if(!inside(p)){onNote('Outside the Mati test area. Choose a nearby pickup manually.');return false}
   onPin(rounded(p));return true
 }
 const icon=(text,color)=>L.divIcon({className:'mw-dot',iconSize:[28,28],iconAnchor:[14,14],html:'<div style="background:'+color+'">'+text+'</div>'})
 function show(a,b,pin,editable,force){
   edit=editable
   const start=pin||stops[a],end=b===null?start:stops[b],k=JSON.stringify([start,end,edit])
   m.invalidateSize()
   if(k===last&&!force)return
   last=k
   if(pickup){pickup.remove();dest.remove();link.remove()}
   link=L.polyline([start,end],{color:'#edff64',weight:4,dashArray:'5 8',interactive:false,opacity:b===null?0:tripInfo?.s===2 ? 0.46 : tripInfo?0:1}).addTo(m)
   dest=L.marker(end,{title:'Destination',icon:icon('B','#ff947b'),interactive:false,opacity:b===null?0:1}).addTo(m)
   pickup=L.marker(start,{title:'Pickup',icon:icon('A','#edff64'),draggable:edit,zIndexOffset:200}).addTo(m)
   if(tripInfo){
     pickup.bindTooltip('Pickup',{permanent:true,direction:'bottom',offset:[0,14],className:'mw-label'})
     dest.bindTooltip('Drop-off',{permanent:true,direction:'top',offset:[0,-14],className:'mw-label'})
   }
   pickup.on('dragend',()=>{const q=pickup.getLatLng();if(!choose([q.lat,q.lng]))pickup.setLatLng(start)})
   if(tripInfo)updateGuide(true)
   else if(force!==false)m.fitBounds([start,end],{padding:tripInfo?[52,58]:[40,40],maxZoom:17,animate:false})
 }
 m.on('click',e=>{if(edit)choose([e.latlng.lat,e.latlng.lng])})
 let car=null,frame=0,expiry=0,fixAt=0
 function clearCar(){
  clearTimeout(expiry);cancelAnimationFrame(frame)
  if(car)car.remove()
  car=null;fixAt=0;moveGuide(null)
 }
 function focusCar(){
  if(car)m.setView(car.getLatLng(),Math.max(16,m.getZoom()),{animate:false})
 }
 function track(f,v){
  if(!f||!inside(f.pos)||!(f.remaining>0)){clearCar();return}
  if(fixAt===f.at)return
  fixAt=f.at;moveGuide(f.pos)
  clearTimeout(expiry);expiry=setTimeout(clearCar,Math.min(30000,f.remaining))
  const goal=L.latLng(f.pos),first=!car
  if(first){
   const name=['Car','Motorcycle','Pedicab'][v]||'Driver'
   const body=['<path d="M6 17l3-8h14l3 8v8h-3v-3H9v3H6zM9 16h14l-2-5H11z" fill-rule="evenodd"/><path stroke="#ebff68" d="M9 19h3m8 0h3"/>','<g stroke="currentColor" fill="none" stroke-width="2.5"><circle cx="8" cy="21" r="4"/><circle cx="24" cy="21" r="4"/><path d="M8 21l5-8 5 8H8m10 0 3-9 3 9m-5-12h3l-1 5H10"/></g>','<g stroke="currentColor" stroke-width="2" fill="none"><path d="M4 8h14v12H4zM4 12h14M11 9v11m7-1 4-6 3 8m-5-9h3"/><circle cx="9" cy="22" r="3"/><circle cx="25" cy="22" r="3"/></g>'][v]
   const svg='<svg width="32" height="32" viewBox="0 0 32 32" fill="currentColor">'+body+'</svg>'
   const icon=L.divIcon({className:'vehicle-dot',iconSize:[38,38],iconAnchor:[19,19],html:'<div style="display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#ebff68;color:#111;border:2px solid #101112;box-shadow:0 0 0 6px #ebff6833,0 3px 12px #0009">'+svg+'</div>'})
   car=L.marker(goal,{title:name+' · GPS',icon,zIndexOffset:900,interactive:false}).addTo(m)
   if(pickup&&dest)m.fitBounds([goal,pickup.getLatLng(),dest.getLatLng()],{padding:[38,38],maxZoom:17,animate:false})
   return
  }
  const origin=car.getLatLng(),dist=origin.distanceTo(goal)
  cancelAnimationFrame(frame)
  if(dist>350||dist<2){car.setLatLng(goal);return}
  const start=performance.now()
  function tick(ts){
   if(!car)return
   const a=Math.max(0,Math.min(1,(ts-start)/1700))
   car.setLatLng([origin.lat+(goal.lat-origin.lat)*a,origin.lng+(goal.lng-origin.lng)*a])
   if(a<1)frame=requestAnimationFrame(tick)
  }
  frame=requestAnimationFrame(tick)
 }
 // Guidance is scoped to the assigned ride and current leg.
 let leg='', tripInfo, gps, road, request, panel, routeLayer, departure, lastRequest=0
 function guide(r){
   const key=r?r.id+':'+r.s:''
   if(leg===key)return
   leg=key
   request?.abort();request=null;road=null
   panel?.remove();routeLayer?.remove();departure?.remove()
   if(!r||r.id!==tripInfo?.id)gps=null
   tripInfo=r
   last=''
   if(!r)return
   panel=document.createElement('div')
   panel.className='mw-guide'
   panel.innerHTML='<div class="mw-stage"></div><strong></strong><div class="mw-distance"></div><div class="mw-instruction"></div><button type="button">Road route</button><div class="mw-consent" hidden>Send this leg’s start and end coordinates to the public OSRM demo for driving directions?<br><button type="button">Load route</button> <button type="button">Cancel</button></div>'
   node.before(panel)
   const [open,load,cancel]=panel.querySelectorAll('button')
   const prompt=panel.querySelector('.mw-consent')
   open.onclick=()=>{prompt.hidden=false;open.hidden=true;m.invalidateSize()}
   cancel.onclick=()=>{prompt.hidden=true;open.hidden=false;m.invalidateSize()}
   load.onclick=()=>{cancel.click();loadRoad()}
   if(m.getZoom()==null)m.setView(r.pin||stops[r.a],15,{animate:false})
   routeLayer=L.layerGroup().addTo(m)
   updateGuide(true)
 }
 function endpoints(){
   const r=tripInfo, pickup=r.pin||stops[r.a], end=stops[r.b]
   const from=r.s===2?gps||r.origin:r.s===4&&gps?gps:pickup
   return [from,r.s===2?pickup:end,pickup,end]
 }
 function updateGuide(fit=false){
   if(!tripInfo)return
   const r=tripInfo,[from,to,pickup,end]=endpoints()
   const direct=inside(from)?m.distance(from,to):null
   const meters=road?road.distance:direct
   const minutes=road?road.duration/60:meters==null?null:meters/1000*1.25*[2.6,2.8,3.2][r.v]
   panel.firstChild.textContent=['','','01  /  To pickup','02  /  At pickup · Next stop','03  /  On trip'][r.s]
   panel.querySelector('strong').textContent=r.s===2?(r.pin?'Custom pickup pin':names[r.a]):names[r.b]
   const metric=meters<1000?Math.round(meters)+' m':(meters/1000).toFixed(1)+' km'
   panel.querySelector('.mw-distance').textContent=meters==null?'Share GPS for pickup distance':metric+'  ·  '+(meters<20?'Nearby':'~'+Math.ceil(minutes)+' min')+'  ·  '+(road?'Driving route':'Direct distance')
   panel.querySelector('.mw-instruction').textContent=road?road.hint:r.s===3?'Start trip when your passenger is ready.':(gps?'Live GPS':r.s===2?'Matching location':'From pickup')+' · Estimated time, no traffic'
   const open=panel.querySelector('button')
   open.disabled=!!request||!inside(from)
   open.textContent=request?'Routing…':road?'Refresh route':'Road route'
   routeLayer.clearLayers()
   if(departure)departure.remove()
   if(!inside(from))return
   const points=road?road.points:[from,to]
   if(!gps&&r.s===2)departure=L.circleMarker(from,{radius:7,color:'#fff',fillColor:'#338cff',fillOpacity:1}).addTo(m)
   for(const [color,weight] of [['#101517',9],['#ebff68',5]])
     L.polyline(points,{color,weight,interactive:false,dashArray:road?null:'7 9'}).addTo(routeLayer)
   if(fit)m.fitBounds([...points,pickup,end],{padding:tripInfo?[52,58]:[40,40],maxZoom:17,animate:false})
 }
 const names=['Mati Baywalk','Mati Public Market','City Hall','Bus Terminal','Dahican Beach','DOrSU']
 async function loadRoad(){
   const [from,to]=endpoints()
   if(!inside(from)||request)return
   if(Date.now()-lastRequest<1100){
     panel.querySelector('.mw-instruction').textContent='Please wait a moment before refreshing.'
     return
   }
   lastRequest=Date.now()
   const current=request=new AbortController()
   const timer=setTimeout(()=>current.abort(),9000)
   road=null;updateGuide()
   try{
     const pair=[from,to].map(([y,x])=>x+','+y).join(';')
     const res=await fetch('https://router.project-osrm.org/route/v1/driving/'+pair+'?overview=full&geometries=geojson&steps=true',{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:current.signal})
     if(!res.ok)throw Error()
     const data=await res.json(),row=data.routes[0]
     if(request!==current)return
     const points=row.geometry.coordinates.map(([x,y])=>[y,x])
     if(points.length<2||!points.every(p=>p.every(Number.isFinite))||!Number.isFinite(row.distance)||!Number.isFinite(row.duration))throw Error()
     const steps=row.legs[0].steps, step=steps[0]
     road={points,steps,distance:row.distance,duration:row.duration,hint:(step.name?'Start on '+step.name+' · ':'')+'OSRM · © OpenStreetMap contributors'}
     request=null;updateGuide(true)
   }catch{
     if(request!==current)return
     request=null;road=null;updateGuide()
     panel.querySelector('.mw-instruction').textContent='Road route unavailable · Direct estimate only'
   }finally{clearTimeout(timer)}
 }
 // Trim the active line to the nearest segment without sending additional fixes.
 function progressRoad(pos){
   const points=road.points
   let best=Infinity,index=0,feet,remaining=0,total=0
   for(let i=points.length-1;i>0;i--){
     const a=points[i-1],b=points[i],dy=b[0]-a[0],dx=b[1]-a[1]
     const scale=Math.min(1,Math.max(0,((pos[0]-a[0])*dy+(pos[1]-a[1])*dx)/(dy*dy+dx*dx||1)))
     const foot=[a[0]+dy*scale,a[1]+dx*scale]
     const distance=m.distance(pos,foot)
     if(distance<best){
       best=distance;feet=foot;index=i;remaining=total+m.distance(foot,b)
     }
     total+=m.distance(a,b)
   }
   if(best>80||!total){road=null;return}
   road.points=[feet,...points.slice(index)]
   const passed=road.distance*(1-remaining/total)
   road.distance*=remaining/total
   road.duration*=remaining/total
   road.offset=(road.offset||0)+passed
   while(road.steps.length>1&&road.offset>=road.steps[0].distance){
     road.offset-=road.steps.shift().distance
   }
   const next=road.steps[1],turn=next?.maneuver
   const hint=turn?[turn.type,turn.modifier,next.name].filter(Boolean).join(' '):''
   road.hint=(hint?'In '+Math.round(road.steps[0].distance-road.offset)+' m · '+hint+' · ':'')+'OSRM · © OpenStreetMap contributors'
 }
 function moveGuide(pos){
   if(!tripInfo||(!gps&&!pos))return
   if(tripInfo.s!==3){
     if(!pos){request?.abort();request=null;road=null}
     else if(road)progressRoad(pos)
   }
   gps=pos;updateGuide()
 }
 return {guide,show,choose,track,focusCar,focus:p=>m.setView(p,17,{animate:false}),resize:()=>m.invalidateSize()}
}
