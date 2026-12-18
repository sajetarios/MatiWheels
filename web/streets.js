const stops=[[6.95012,126.21707],[6.9568,126.20755],[6.95196,126.21626],[6.95744,126.20773],[6.92443,126.28302],[6.93227,126.25522]]
function inside(p){return Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=6.9&&p[0]<=6.99&&p[1]>=126.17&&p[1]<=126.31}
function rounded(p){return p.map(z=>Math.round(z*10000)/10000)}
function customFare(pin,b,v,n){
 const km=Math.hypot((pin[0]-stops[b][0])*111,(pin[1]-stops[b][1])*110.4)*1.25
 return {fare:Math.round(([55,26,23][v]+km*[14,9,7][v]+(n-1)*5)/5)*5,minutes:Math.ceil(3+km*[2.6,2.8,3.2][v])}
}

// Pure route calculations are shared by the PWA and native WebView.
const mwNavigation=(()=>{
 const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180
 const rad=n=>n*Math.PI/180
 function distance(a,b){
  const dy=rad(b[0]-a[0]),dx=rad(b[1]-a[1])
  const h=Math.sin(dy/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dx/2)**2
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)))
 }
 function metric(meters){
  return meters<1000?Math.round(Math.max(0,meters)/10)*10+' m':(meters/1000).toFixed(1)+' km'
 }
 function parse(data){
  const row=data?.routes?.[0]
  if(data?.code!=='Ok'||!row||!Number.isFinite(row.distance)||row.distance<0||!Number.isFinite(row.duration)||row.duration<0)throw Error('No road route')
  const points=row.geometry?.coordinates?.map(p=>Array.isArray(p)?[p[1],p[0]]:null)
  if(!points||points.length<2||!points.every(valid))throw Error('Invalid road geometry')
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
    steps.push({at:stepDistance,distance:step.distance,duration:step.duration,name:String(step.name||step.ref||'').slice(0,140),type:turn.type,modifier:turn.modifier||'',exit:turn.exit})
    stepDistance+=step.distance
   }
  }
  return {points,cumulative,length:cumulative.at(-1),distance:row.distance,duration:row.duration,steps,progress:0,offRoute:0}
 }
 function project(route,pos,minimum=0,maximum=route.length){
  let best=null
  const scale=Math.cos(rad(pos[0]))
  for(let i=1;i<route.points.length;i++){
   const start=route.cumulative[i-1],length=route.cumulative[i]-start
   if(!length||route.cumulative[i]<minimum||start>maximum)continue
   const a=route.points[i-1],b=route.points[i],dy=b[0]-a[0],dx=(b[1]-a[1])*scale
   let fraction=((pos[0]-a[0])*dy+(pos[1]-a[1])*scale*dx)/(dy*dy+dx*dx)
   fraction=Math.max(0,(minimum-start)/length,Math.min(1,(maximum-start)/length,fraction))
   fraction=Math.min(1,fraction)
   const point=[a[0]+(b[0]-a[0])*fraction,a[1]+(b[1]-a[1])*fraction]
   const away=distance(pos,point),along=start+fraction*length
   // Keep the earlier segment at a crossing; a later GPS fix can advance it.
   if(!best||away<best.away-1)best={away,along,point,index:i}
  }
  return best
 }
 function instruction(step){
  if(!step)return {text:'Continue to your stop',kind:'straight'}
  const name=step.name?' onto '+step.name:'',modifier=String(step.modifier||'')
  const side=modifier.includes('left')?'left':modifier.includes('right')?'right':'straight'
  if(step.type==='arrive')return {text:'Your stop is ahead',kind:'arrive'}
  if(step.type==='depart'||step.type==='new name'||step.type==='notification')return {text:step.name?'Continue on '+step.name:'Continue on the road',kind:'straight'}
  if(modifier==='uturn')return {text:'Make a U-turn'+name,kind:'uturn'}
  if(step.type==='roundabout'||step.type==='rotary')return {text:'At the roundabout'+(Number.isInteger(step.exit)?', take exit '+step.exit:'')+name,kind:'roundabout'}
  if(step.type==='exit roundabout'||step.type==='exit rotary')return {text:'Exit the roundabout'+name,kind:'right'}
  if(step.type==='merge')return {text:'Merge'+(side==='straight'?'':' '+side)+name,kind:side}
  if(step.type==='fork')return {text:'Keep '+side+name,kind:side}
  if(step.type==='on ramp'||step.type==='off ramp')return {text:'Take the '+(step.type==='on ramp'?'ramp':'exit')+(side==='straight'?'':' on the '+side)+name,kind:side}
  if(side==='straight')return {text:step.name?'Continue on '+step.name:'Continue straight',kind:'straight'}
  const action=modifier.startsWith('slight')?'Keep ':modifier.startsWith('sharp')?'Turn sharply ':'Turn '
  return {text:action+side+name,kind:side}
 }
 function guidance(route){
  const passed=route.distance*(route.length?Math.min(1,route.progress/route.length):1)
  const index=Math.max(0,route.steps.findIndex((s,i)=>i===route.steps.length-1||route.steps[i+1].at>passed+2))
  const current=route.steps[index],next=route.steps[index+1]
  const remaining=Math.max(0,route.distance-passed)
  const turn=next?.type==='arrive'&&remaining>45?{text:current.name?'Continue on '+current.name:'Continue to your stop',kind:'straight'}:instruction(next||current)
  const currentFraction=current.distance?Math.max(0,Math.min(1,1-(passed-current.at)/current.distance)):0
  const duration=current.duration*currentFraction+route.steps.slice(index+1).reduce((sum,step)=>sum+step.duration,0)
  return {...turn,index,nextDistance:Math.max(0,(next?.at??route.distance)-passed),remaining,duration}
 }
 function waze(point){
  if(!valid(point))return ''
  return 'https://waze.com/ul?ll='+encodeURIComponent(point.join(','))+'&navigate=yes&utm_source=matiwheels'
 }
 return {distance,metric,parse,project,instruction,guidance,waze}
})()

function streets(node,onPin,onNote,options={}){
 const m=L.map(node,{boxZoom:false,preferCanvas:true,maxBounds:[[6.84,126.09],[7.05,126.39]],minZoom:11,maxZoom:19,attributionControl:false,scrollWheelZoom:false})
 const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:1,updateWhenIdle:true,referrerPolicy:'origin'}).addTo(m)
 const canRoute=options.testMode===true // Public OSRM is only for consented noncommercial test rides.
 const names=['Mati Baywalk','Mati Public Market','City Hall','Bus Terminal','Dahican Beach','DOrSU']
 let pickup,dest,link,last='',edit=false,car=null,frame=0,expiry=0,fixAt=0,accuracyRing
 let leg='',tripInfo,gps=null,lastGps=null,gpsAccuracy=Infinity,road=null,request=null,panel=null,routeLayer=null,departure=null
 let lastRequest=0,retryTimer=0,cooldownTimer=0,consentLeg='',following=false,failures=0,message='',offline=navigator.onLine===false
 tiles.on('tileerror',()=>onNote('Street tiles unavailable. You can still choose a landmark.'))

 function choose(p){
  if(!inside(p)){onNote('Outside the Mati test area. Choose a nearby pickup manually.');return false}
  onPin(rounded(p));return true
 }
 const icon=(text,color)=>L.divIcon({className:'mw-dot',iconSize:[28,28],iconAnchor:[14,14],html:'<div style="background:'+color+'">'+text+'</div>'})
 function show(a,b,pin,editable,force){
  edit=editable
  const start=pin||stops[a],end=b===null?start:stops[b],k=JSON.stringify([start,end,edit])
  if(!inside(start)||!inside(end))return
  m.invalidateSize()
  if(k===last&&!force)return
  last=k
  pickup?.remove();dest?.remove();link?.remove()
  link=L.polyline([start,end],{color:'#edff64',weight:4,dashArray:'5 8',interactive:false,opacity:b===null?0:tripInfo?.s===2?.36:tripInfo?0:1}).addTo(m)
  dest=L.marker(end,{title:'Destination',icon:icon('B','#ff947b'),interactive:false,opacity:b===null?0:1}).addTo(m)
  pickup=L.marker(start,{title:'Pickup',icon:icon('A','#edff64'),draggable:edit,zIndexOffset:200}).addTo(m)
  if(tripInfo){
   pickup.bindTooltip('Pickup',{permanent:true,direction:'bottom',offset:[0,14],className:'mw-label'})
   dest.bindTooltip('Drop-off',{permanent:true,direction:'top',offset:[0,-14],className:'mw-label'})
  }
  pickup.on('dragend',()=>{const q=pickup.getLatLng();if(!choose([q.lat,q.lng]))pickup.setLatLng(start)})
  if(tripInfo)updateGuide(force!==false)
  else if(force!==false)m.fitBounds([start,end],{padding:[40,40],maxZoom:17,animate:false})
 }
 m.on('click',e=>{if(edit)choose([e.latlng.lat,e.latlng.lng])})
 m.on('dragstart',()=>setFollowing(false))
 function setFollowing(value){
  following=!!value
  if(panel){
   const button=panel.querySelector('.mw-recenter')
   button.textContent=following?'Following':'Recenter'
   button.setAttribute('aria-pressed',String(following))
  }
 }
 function clearCar(){
  clearTimeout(expiry);cancelAnimationFrame(frame);accuracyRing?.remove();accuracyRing=null
  const hadFix=!!gps
  gps=null;gpsAccuracy=Infinity;fixAt=0
  // Driver guidance retains a clearly labelled last-known marker and loaded route.
  if(car&&tripInfo){car.setOpacity(.4);car.getElement()?.setAttribute('title','Last known driver position · GPS paused')}
  else{car?.remove();car=null}
  if(hadFix&&tripInfo){
   request?.abort();request=null;clearTimeout(retryTimer);retryTimer=0
   message='GPS paused. Share live GPS to resume guidance.'
   updateGuide()
  }
 }
 function focusCar(){
  if(!car||!gps){onNote('Share live GPS to follow your current position.');return}
  setFollowing(true)
  m.setView(gps,Math.max(16,m.getZoom()),{animate:false})
 }
 function track(f,v){
  if(!f||!inside(f.pos)||!(f.remaining>0)){clearCar();return}
  if(fixAt===f.at)return
  fixAt=f.at
  clearTimeout(expiry);expiry=setTimeout(clearCar,Math.min(30000,f.remaining))
  const previous=gps||lastGps
  gps=f.pos;lastGps=f.pos;gpsAccuracy=Number.isFinite(f.accuracy)?f.accuracy:100
  const goal=L.latLng(gps),first=!car
  if(first){
   const name=['Car','Motorcycle','Pedicab'][v]||'Driver'
   const body=['<path d="M6 17l3-8h14l3 8v8h-3v-3H9v3H6zM9 16h14l-2-5H11z" fill-rule="evenodd"/><path stroke="#ebff68" d="M9 19h3m8 0h3"/>','<g stroke="currentColor" fill="none" stroke-width="2.5"><circle cx="8" cy="21" r="4"/><circle cx="24" cy="21" r="4"/><path d="M8 21l5-8 5 8H8m10 0 3-9 3 9m-5-12h3l-1 5H10"/></g>','<g stroke="currentColor" stroke-width="2" fill="none"><path d="M4 8h14v12H4zM4 12h14M11 9v11m7-1 4-6 3 8m-5-9h3"/><circle cx="9" cy="22" r="3"/><circle cx="25" cy="22" r="3"/></g>'][v]||''
   const svg='<svg width="32" height="32" viewBox="0 0 32 32" fill="currentColor">'+body+'</svg>'
   const carIcon=L.divIcon({className:'vehicle-dot',iconSize:[38,38],iconAnchor:[19,19],html:'<div class="mw-vehicle">'+svg+'</div>'})
   car=L.marker(goal,{title:name+' · GPS',icon:carIcon,zIndexOffset:900,interactive:false}).addTo(m)
   if(!tripInfo&&pickup&&dest)m.fitBounds([goal,pickup.getLatLng(),dest.getLatLng()],{padding:[38,38],maxZoom:17,animate:false})
  }else{
   car.setOpacity(1);car.getElement()?.setAttribute('title','Driver · Live GPS')
   const origin=car.getLatLng(),dist=origin.distanceTo(goal)
   cancelAnimationFrame(frame)
   if(dist>350||dist<2||following)car.setLatLng(goal)
   else{
    const start=performance.now()
    function tick(ts){
     if(!car)return
     const a=Math.max(0,Math.min(1,(ts-start)/1200))
     car.setLatLng([origin.lat+(goal.lat-origin.lat)*a,origin.lng+(goal.lng-origin.lng)*a])
     if(a<1)frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
   }
  }
  if(tripInfo){
   accuracyRing?.remove()
   accuracyRing=L.circle(gps,{radius:Math.min(120,Math.max(5,gpsAccuracy)),color:'#84c6ff',weight:1,fillOpacity:.06,interactive:false}).addTo(m)
   if(road&&tripInfo.s!==3&&gpsAccuracy<=60)progressRoad(previous)
   if(gpsAccuracy<=60&&message.startsWith('GPS'))message=''
   updateGuide()
   if(following)m.setView(gps,Math.max(16,m.getZoom()),{animate:false})
  }
 }
 function endpoints(){
  const r=tripInfo,start=r.pin||stops[r.a],end=stops[r.b]
  const from=r.s===2?gps||lastGps||r.origin:r.s===4?gps||lastGps||start:start
  return [from,r.s===2?start:end,start,end]
 }
 function turnIcon(kind){
  const paths={straight:'M16 27V6m-7 7 7-7 7 7',left:'M23 27V15H7m7-7-7 7 7 7',right:'M9 27V15h16m-7-7 7 7-7 7',uturn:'M24 27V12a8 8 0 0 0-16 0v11m-5-6 5 6 5-6',roundabout:'M16 28v-7a8 8 0 1 1 8-8m-5-5 5 5 5-5',arrive:'M9 28V5h15l-3 5 3 5H9'}
  return '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[kind]||paths.straight)+'"/></svg>'
 }
 function clearGuidance(){
  request?.abort();request=null
  clearTimeout(retryTimer);clearTimeout(cooldownTimer);retryTimer=0;cooldownTimer=0
  panel?.remove();routeLayer?.remove();departure?.remove()
  panel=null;routeLayer=null;departure=null;road=null;consentLeg='';following=false;message='';failures=0
 }
 function guide(r){
  if(!r||typeof r.id!=='string'||!r.id||![2,3,4].includes(r.s)||!inside(r.pin||stops[r.a])||!inside(stops[r.b])){
   if(tripInfo){clearGuidance();tripInfo=null;leg='';lastGps=null;last='';clearCar()}
   return
  }
  const key=r.id+':'+(r.s===2?'pickup':'destination')+':'+JSON.stringify([r.pin||stops[r.a],stops[r.b]])
  if(key===leg){tripInfo=r;updateGuide();return}
  const changedRide=r.id!==tripInfo?.id
  clearGuidance()
  if(changedRide){tripInfo=null;lastGps=null;clearCar()}
  tripInfo=r;leg=key;last=''
  panel=document.createElement('section')
  panel.className='mw-guide mw-navigation'
  panel.setAttribute('aria-label','Driver navigation')
  panel.innerHTML='<div class="mw-navtop"><span class="mw-stage"></span><span class="mw-navstatus"></span></div><div class="mw-maneuver"><span class="mw-turn" aria-hidden="true"></span><div><span class="mw-turn-distance"></span><strong class="mw-instruction"></strong><span class="mw-target"></span></div></div><div class="mw-distance"></div><div class="mw-navactions"><button class="mw-road" type="button">Road route</button><button class="mw-recenter" type="button" aria-pressed="false">Recenter</button><button class="mw-overview" type="button">Overview</button><a class="mw-waze" title="Open in Waze" target="_blank" rel="noopener noreferrer">Waze ↗</a></div><p class="mw-navnotice" role="status"></p><div class="mw-consent" hidden><strong>Enable test road guidance?</strong><p>Sends this leg’s start and destination to OSRM. If you leave the route, your current position is sent again to update it. Noncommercial test rides only.</p><button class="mw-load" type="button">Load route</button> <button class="mw-dismiss" type="button">Not now</button></div><details class="mw-steps" hidden><summary>Route steps</summary><ol></ol></details>'
  node.before(panel)
  panel.querySelector('.mw-road').hidden=!canRoute
  panel.querySelector('.mw-road').onclick=()=>{
   if(consentLeg===leg)loadRoad(false)
   else panel.querySelector('.mw-consent').hidden=false
   m.invalidateSize()
  }
  panel.querySelector('.mw-dismiss').onclick=()=>{panel.querySelector('.mw-consent').hidden=true;m.invalidateSize()}
  panel.querySelector('.mw-load').onclick=()=>{consentLeg=leg;panel.querySelector('.mw-consent').hidden=true;loadRoad(false);m.invalidateSize()}
  panel.querySelector('.mw-recenter').onclick=focusCar
  panel.querySelector('.mw-overview').onclick=()=>{setFollowing(false);updateGuide(true)}
  panel.querySelector('.mw-waze').onclick=event=>{
   if(typeof window.Mati?.navigate==='function'){event.preventDefault();window.Mati.navigate()}
  }
  if(m.getZoom()==null)m.setView(r.pin||stops[r.a],15,{animate:false})
  routeLayer=L.layerGroup().addTo(m)
  updateGuide(true)
 }
 function updateGuide(fit=false){
  if(!tripInfo||!panel)return
  const r=tripInfo,[from,to,start,end]=endpoints(),hasGps=!!gps,goodGps=hasGps&&gpsAccuracy<=60
  const display=road?mwNavigation.guidance(road):null
  const direct=inside(from)?m.distance(from,to):null
  const offlineNow=offline||navigator.onLine===false
  const status=request?(road?'Rerouting':'Loading route'):offlineNow?'Offline':hasGps&&!goodGps?'Weak GPS':road?.offRoute>=2?'Off route':road&&!hasGps?'GPS paused':road&&r.s!==3?'Guidance ready':'Route preview'
  panel.dataset.state=status.toLowerCase().replaceAll(' ','-')
  panel.querySelector('.mw-stage').textContent=r.s===2?'01 / To pickup':r.s===3?'02 / At pickup · Next stop':'03 / On trip · Drop-off'
  panel.querySelector('.mw-navstatus').textContent=status
  panel.querySelector('.mw-target').textContent=(r.s===2?'Pickup · ':'Drop-off · ')+(r.s===2?(r.pin?'Custom pickup pin':names[r.a]):names[r.b])
  let instruction=display?.text||(hasGps?'Live GPS · Ready for guidance':'Your route, step by step')
  let turnDistance=display?'In '+mwNavigation.metric(display.nextDistance):'Driver navigation'
  let kind=display?.kind||'straight'
  if(r.s===3){instruction='Start trip when your passenger is ready';turnDistance='Next stop preview';kind='arrive'}
  else if(road&&!hasGps){instruction='Share live GPS to resume guidance';turnDistance='Saved route preview'}
  else if(road&&hasGps&&!goodGps){instruction='Waiting for a more precise GPS fix';turnDistance='GPS ±'+Math.ceil(gpsAccuracy)+' m'}
  else if(road?.offRoute>=2){instruction=request?'Finding an updated road route':'You are off the loaded route';turnDistance=offlineNow?'Reconnect to reroute':'Updating guidance'}
  else if(display&&goodGps&&display.remaining<35&&m.distance(gps,to)<50){
   instruction=r.s===2?'You are near the pickup':'You are near the drop-off';turnDistance='Check the stop with your passenger';kind='arrive'
  }
  panel.querySelector('.mw-turn').innerHTML=turnIcon(kind)
  panel.querySelector('.mw-turn-distance').textContent=turnDistance
  panel.querySelector('.mw-instruction').textContent=instruction
  const stats=panel.querySelector('.mw-distance')
  if(display){
   const minutes=Math.max(1,Math.ceil(display.duration/60))
   const arrival=new Date(Date.now()+display.duration*1000).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'})
   stats.textContent=(display.remaining<20?'Nearby':minutes+' min')+' · '+mwNavigation.metric(display.remaining)+(goodGps&&!offlineNow&&r.s!==3&&road.offRoute<2?' · ETA '+arrival:' · Route estimate')
  }else stats.textContent=direct===null?'Share live GPS to see pickup distance':mwNavigation.metric(direct)+' direct · Road ETA not loaded'
  let notice=message||(road?'OSRM test route · No live traffic':'Dotted line is direction only. Load a test road route or open Waze.')
  if(!canRoute)notice='Open Waze for road navigation. The dotted line shows direction only.'
  if(offlineNow)notice=road?'Offline · Loaded route kept. Road tiles and rerouting need a connection.':'Offline · Road guidance needs a connection.'
  panel.querySelector('.mw-navnotice').textContent=notice
  const open=panel.querySelector('.mw-road')
  open.textContent=request?'Routing…':road?'Refresh route':'Road route'
  const cooldown=15000-(Date.now()-lastRequest)
  open.disabled=!!request||!inside(from)||offlineNow||cooldown>0
  if(cooldown>0&&!cooldownTimer)cooldownTimer=setTimeout(()=>{cooldownTimer=0;updateGuide()},cooldown+50)
  panel.querySelector('.mw-recenter').disabled=!hasGps
  const waze=panel.querySelector('.mw-waze')
  waze.href=mwNavigation.waze(to)
  waze.setAttribute('aria-label',r.s===3?'Open next stop in Waze':r.s===2?'Navigate to pickup in Waze':'Navigate to drop-off in Waze')
  panel.querySelector('.mw-steps').hidden=!road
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
  if(!inside(from))return
  const projection=road?mwNavigation.project(road,from,road.progress,road.progress):null
  const points=road?(projection&&road.progress>0?[projection.point,...road.points.slice(projection.index)]:road.points):[from,to]
  if(!hasGps&&r.s===2&&!car)departure=L.circleMarker(from,{radius:7,color:'#fff',fillColor:'#84c6ff',fillOpacity:.7}).addTo(m)
  for(const [color,weight] of [['#0c1516',10],['#ebff68',6]])L.polyline(points,{color,weight,interactive:false,dashArray:road?null:'7 9',opacity:offlineNow?.65:1}).addTo(routeLayer)
  if(fit&&!following)m.fitBounds([...points,start,end],{padding:[48,50],maxZoom:17,animate:false})
 }
 async function loadRoad(automatic=false){
  if(!tripInfo||!canRoute||consentLeg!==leg||request||offline||navigator.onLine===false)return
  const [from,to]=endpoints()
  if(!inside(from)||automatic&&(!gps||gpsAccuracy>60||tripInfo.s===3))return
  if(Date.now()-lastRequest<15000)return
  clearTimeout(retryTimer);retryTimer=0
  lastRequest=Date.now()
  const current=request=new AbortController(),requestLeg=leg
  const timer=setTimeout(()=>current.abort(),9000)
  message='';updateGuide()
  try{
   const pair=[from,to].map(([y,x])=>x+','+y).join(';')
   const res=await fetch('https://router.project-osrm.org/route/v1/driving/'+pair+'?overview=full&geometries=geojson&steps=true',{credentials:'omit',referrerPolicy:'origin',signal:current.signal})
   if(!res.ok)throw Error('Road route unavailable')
   const data=await res.json()
   if(request!==current||leg!==requestLeg)return
   const parsed=mwNavigation.parse(data)
   parsed.loadedAt=String(Date.now());parsed.start=from
   road=parsed;request=null;failures=0;message=''
   if(gps&&gpsAccuracy<=60&&tripInfo.s!==3)progressRoad(from)
   if(!automatic)setFollowing(!!gps)
   updateGuide(!automatic)
   if(following)focusCar()
  }catch{
   if(request!==current||leg!==requestLeg)return
   request=null;failures++
   message=road?'Could not refresh the route. Loaded directions kept; open Waze for another option.':'Road route unavailable. Open Waze or try again.'
   updateGuide()
  }finally{clearTimeout(timer)}
 }
 function scheduleReroute(){
  if(retryTimer||request||!canRoute||consentLeg!==leg||offline||navigator.onLine===false)return
  const wait=Math.max(0,Math.min(120000,15000*2**Math.min(failures,3))-(Date.now()-lastRequest))
  retryTimer=setTimeout(()=>{
   retryTimer=0
   if(road?.offRoute>=2&&gps&&gpsAccuracy<=60)loadRoad(true)
  },wait)
 }
 function progressRoad(previous){
  if(!road.length){
   road.offRoute=mwNavigation.distance(gps,endpoints()[1])>Math.max(65,gpsAccuracy*1.5)?road.offRoute+1:0
   if(road.offRoute>=2)scheduleReroute()
   return
  }
  const movement=previous?mwNavigation.distance(previous,gps):0
  const limit=Math.min(road.length,road.progress+Math.max(250,movement*2+gpsAccuracy*2))
  const projected=mwNavigation.project(road,gps,Math.max(0,road.progress-30),limit)
  if(!projected)return
  if(projected.away>Math.max(65,gpsAccuracy*1.5)){
   road.offRoute++
   if(road.offRoute>=2)scheduleReroute()
   return
  }
  road.offRoute=0
  clearTimeout(retryTimer);retryTimer=0
  road.progress=Math.max(road.progress,projected.along)
 }
 function connectivity(){
  offline=navigator.onLine===false
  if(offline){request?.abort();request=null;clearTimeout(retryTimer);retryTimer=0}
  else if(road?.offRoute>=2&&gps&&gpsAccuracy<=60)scheduleReroute()
  updateGuide()
 }
 window.addEventListener('online',connectivity);window.addEventListener('offline',connectivity)
 return {guide,show,choose,track,focusCar,focus:p=>{setFollowing(false);m.setView(p,17,{animate:false})},resize:()=>m.invalidateSize(),destroy:()=>{
  clearGuidance();tripInfo=null;clearCar();window.removeEventListener('online',connectivity);window.removeEventListener('offline',connectivity);m.remove()
 }}
}
