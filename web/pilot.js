const $=id=>document.getElementById(id),places=globalThis.matiLocations?.map(row=>row[0])??["Mati Baywalk","Mati Public Market","City Hall","Bus Terminal","Dahican Beach","DOrSU"],xy=[[40,67],[20,36],[37,49],[13,22],[90,76],[68,40]],vehicles=["Car","Motorcycle","Pedicab"],actions=["Find a ride","Accept ride","Arrive at pickup","Start trip","Finish trip","Confirm cash","New trip"],steps=["Ready","Requested","Accepted","At pickup","On trip","Payment","Settled"],turn=[false,true,true,true,true,false,false]
function quote(a,b,v,n){
 if(!xy[a]||!xy[b])return customFare(stops[a],b,v,n)
 const [x,y]=xy[a],[u,w]=xy[b],km=Math.hypot(x-u,y-w)/12
 return {fare:Math.round(([55,26,23][v]+km*[14,9,7][v])/5)*5*(v===2?n:v===0&&(n>4||carSeats===6)?1.2:1), minutes:Math.ceil(3+km*[2.6,2.8,3.2][v])}
}

const appRole=document.documentElement.dataset.role||''
// Space out initial tile bursts. A cancelled pan or a trip change discards
// queued work before it reaches the Worker or consumes the shared allowance.
const scheduleTile=(()=>{
 const pending=[]
 let active=0,timer=null,lastTraffic=false
 function pump(){
  if(timer||active>=3)return
  while(pending.length){
   // Interleave traffic and ordinary assets without raising the existing limit.
   const preferred=pending.findIndex(job=>job.traffic!==lastTraffic)
   const job=pending.splice(preferred<0?0:preferred,1)[0]
   if(job.signal.aborted){job.reject(new DOMException('Cancelled','AbortError'));continue}
   active++;lastTraffic=job.traffic
   timer=setTimeout(()=>{timer=null;pump()},125)
   job.task().then(job.resolve,job.reject).finally(()=>{active--;pump()})
   break
  }
 }
 return (signal,task,traffic=false)=>new Promise((resolve,reject)=>{pending.push({signal,task,traffic,resolve,reject});pump()})
})()
const homePath=appRole?'/'+appRole+'/':'/pilot'
const sessionName=appRole?'mwPilot:'+appRole:'mwPilot'
const forApp=payload=>{
 const fields=appRole?{...payload,role:appRole}:payload
 return fields.op==='request'&&t?.controlledBooking?{...fields,op:'requestTestRide',method:'Test'}:fields
}
if(navigator.standalone&&$('install'))$('install').hidden=true
const rentalIntent=new URLSearchParams(location.search).get('rentals')
let rentalOpened=false
const explicitLogin=new URLSearchParams(location.search).has('login')
const launchRole=portalSessions.launchRole(appRole)
const redirectingSession=!location.hash.startsWith('#alert=')&&!!launchRole&&launchRole!==appRole
if(redirectingSession&&!portalSessions.earlyDriver)location.replace(launchRole==='driver'?'/driver/':'/')
function forgetSession(){
 clearNearbyDrivers()
 if(appRole==='driver')resetDriverLocation()
 releaseWaitLock(true)
 window.mwIOS?.shift('shiftOff',token)
 window.mwAndroid?.logout(appRole,token)
 portalSessions.remove(appRole,token)
 portalSessions.tab.removeItem(sessionName)
 portalSessions.tab.removeItem(proofKey)
}
function restoreSession(){
 if(explicitLogin||!launchRole||redirectingSession)return ''
 const shared=portalSessions.read(appRole)
 const tab=portalSessions.tab.getItem(sessionName)||''
 if(shared&&tab!==shared)portalSessions.tab.removeItem('mwModeProof')
 return shared||tab
}
let gpsPin=null,gpsMeters=0,pickupNotice='',destDraft=null,pickupNoteValue='',locationOverrides=[]
const pickupLabel=()=>draft&&draft===gpsPin?'Current location':'Custom pickup'
const destLabel=()=>'Custom destination'
function gpsQualityLabel(meters){
 if(!Number.isFinite(meters))return ''
 return meters<=15?'Strong GPS · ±'+Math.round(meters)+' m':meters<=35?'Good GPS · ±'+Math.round(meters)+' m':'Weak GPS · ±'+Math.round(meters)+' m'
}
function readablePinAddress(pos){
 const geo=globalThis.mwLocationIndex?.reverseGeocode?.(pos)
 if(geo?.inServiceArea && (geo.street||geo.landmark))
  return ['Near '+[geo.street,geo.landmark].filter(Boolean).join(', '),geo.barangay&&'Brgy. '+geo.barangay].filter(Boolean).join(' · ')
 if(geo?.label)return geo.label
 return globalThis.matiArea?.name?.(pos)||''
}
function resetPickup(){
 draft=gpsPin=destDraft=null;pickup?.reset();pickupNotice='';pickupNoteValue='';stamp++
 if(appRole==='driver')resetDriverLocation()
 if($('pickupNote'))$('pickupNote').value=''
}
let token=restoreSession(),t=null,driver=false,busy=false,v=2,draft=null,view,stamp=0
const pickup = appRole==='passenger' ? new PassengerPickup() : null
// Map browsing is shared by both portals and is independent of booking filters.
let nearbyRequest=null,nearbyTimer=0,nearbyExpiryTimer=0,nearbyRevision=0,nearbyFetchedAt=0,nearbyCenter=null,nearbySnapshot=[]
function nearbyMapPoint(){
 const trip=t?.trip
 let point
 if(trip){
  const local=driver&&typeof localNavigationFix==='function'?localNavigationFix():null
  point=local?.pos||trip.live?.pos||trip.pin||trip.pickupPos||stops[trip.a]
 }else point=driver?(t.online?t.matchingPoint:driverOfflinePoint()):draft||
  (pickup&&pickup.mode!=='manual'&&pickup.mode!=='gps'?null:stops[+$('a').value])
 return Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)&&inside(point)?point.slice():null
}
function renderNearbyDrivers(state='ready'){
 // The account response can carry a newer matching fix than the nearby poll.
 // Never substitute private trip coordinates for another driver's public point.
 const snapshot=driver&&t?.online&&!t.trip&&t.matchingSource==='gps'&&inside(t.matchingPoint)
  ?nearbySnapshot.map(row=>row.own&&t.matchingAt>row.locationAt
    ?{...row,point:t.matchingPoint,locationAt:t.matchingAt,stationary:false}:row)
  :nearbySnapshot
 const rows=globalThis.mwNearbyVehicles?.normalize(snapshot)||[]
 view?.nearby?.(rows)
 clearTimeout(nearbyExpiryTimer);nearbyExpiryTimer=0
 const now=Date.now(),expiry=Math.min(...rows.map(row=>row.availableUntil))
 if(Number.isFinite(expiry))nearbyExpiryTimer=setTimeout(()=>{nearbyExpiryTimer=0;renderNearbyDrivers()},Math.max(1,expiry-now))
 const stage=$('mapStage')||$('map')?.parentElement
 if(!stage)return
 let legend=$('nearbyDrivers')
 if(!legend){
  legend=document.createElement('details');legend.id='nearbyDrivers';legend.className='mw-nearby-key'
  legend.setAttribute('aria-label','Nearby vehicles')
  legend.innerHTML='<summary><span class="mw-nearby-pill"><span data-nearby-short aria-hidden="true"></span><span data-nearby-count role="status" aria-live="polite"></span></span></summary>'+
   '<div><strong>All vehicles · 5 km</strong>'+[0,1,2].map(vehicle=>
   '<span class="mw-nearby-key-item mw-nearby-v'+vehicle+'">'+globalThis.mwNearbyVehicles.icon(vehicle)+'<span>'+globalThis.mwNearbyVehicles.names[vehicle]+'</span></span>').join('')+'</div>'
  // Native toggle events are queued. Handle dismissal even immediately after opening.
  document.addEventListener('pointerdown',event=>{
   if(legend.open&&!legend.contains(event.target))legend.open=false
  },true)
  document.addEventListener('keydown',event=>{
   if(legend.open&&event.key==='Escape'){
    legend.open=false
    legend.querySelector('summary').focus({preventScroll:true})
   }
  },true)
  stage.append(legend)
 }
 legend.hidden=state==='hidden'
 if(legend.hidden)legend.open=false
 legend.dataset.state=state
 const count=rows.filter(row=>!row.own).length
 const message=state==='loading'?'Checking nearby drivers…':state==='error'?'Nearby drivers unavailable · Reconnecting':
  count+' nearby '+(count===1?'driver':'drivers')+' · All vehicles · 5 km'
 const short=legend.querySelector('[data-nearby-short]')
 const label=state==='loading'?'Checking…':state==='error'?'Reconnecting…':count+(count===1?' driver':' drivers')
 if(short.textContent!==label)short.textContent=label
 const status=legend.querySelector('[data-nearby-count]')
 if(status.textContent!==message)status.textContent=message
}
function clearNearbyDrivers(){
 nearbyRevision++
 clearTimeout(nearbyTimer);nearbyTimer=0
 clearTimeout(nearbyExpiryTimer);nearbyExpiryTimer=0
 nearbyRequest?.abort();nearbyRequest=null
 nearbyCenter=null;nearbyFetchedAt=0;nearbySnapshot=[]
 view?.nearby?.([])
 const legend=$('nearbyDrivers')
 if(legend){legend.open=false;legend.hidden=true}
}
function scheduleNearbyDrivers(){
 clearTimeout(nearbyTimer)
 nearbyTimer=setTimeout(()=>{nearbyTimer=0;renderNearbyDrivers();syncNearbyDrivers(true)},15000)
}
async function syncNearbyDrivers(force=false){
 const point=nearbyMapPoint()
 if(!token||!t?.approved||!view||document.hidden||navigator.onLine===false||$('map')?.hidden||!point){clearNearbyDrivers();return}
 const moved=!nearbyCenter||mwNavigation.distance(point,nearbyCenter)>=40
 if(!force&&!moved&&(nearbyRequest||Date.now()-nearbyFetchedAt<15000)){
  if(driver&&!t.trip&&nearbySnapshot.some(row=>row.own&&t.matchingAt>row.locationAt))renderNearbyDrivers()
  return
 }
 clearTimeout(nearbyTimer);nearbyTimer=0
 nearbyRequest?.abort()
 const revision=++nearbyRevision,session=token,controller=nearbyRequest=new AbortController()
 nearbyCenter=point
 if(moved){nearbySnapshot=[];renderNearbyDrivers('loading')}
 const timeout=setTimeout(()=>controller.abort(),10000)
 try{
  const response=await fetch('/api/pilot',{method:'POST',headers:{Authorization:'Bearer '+session,'Content-Type':'application/json'},
   body:JSON.stringify(forApp({op:'nearby',point})),signal:controller.signal,cache:'no-store'})
  if(!response.ok)throw Error('Nearby drivers unavailable')
  const data=await response.json()
  if(revision!==nearbyRevision||session!==token||document.hidden)return
  nearbySnapshot=globalThis.mwNearbyVehicles.normalize(data.drivers)
  nearbyFetchedAt=Date.now()
  renderNearbyDrivers()
 }catch{
  if(revision!==nearbyRevision||session!==token||document.hidden)return
  nearbySnapshot=[];renderNearbyDrivers('error')
 }finally{
  clearTimeout(timeout)
  if(revision===nearbyRevision){nearbyRequest=null;scheduleNearbyDrivers()}
 }
}
document.addEventListener('visibilitychange',()=>document.hidden?clearNearbyDrivers():syncNearbyDrivers(true))
window.addEventListener('pagehide',clearNearbyDrivers)
window.addEventListener('pageshow',()=>syncNearbyDrivers(true))
window.addEventListener('offline',clearNearbyDrivers)
window.addEventListener('online',()=>syncNearbyDrivers(true))
function pickupActive(){
 return !!(pickup && token && t?.approved && !t.trip && !driver && !document.hidden)
}
function pickupProblem(){
 if(!pickup)return ''
 if(!['manual','gps'].includes(pickup.mode))return pickup.message||'Choose your pickup.'
 const point=draft||stops[+$('a').value]
 const zone=globalThis.matiArea.locate(point)
 if(zone===null)return 'Outside the Mati service area. Choose a pickup inside Mati.'
 if(t?.pausedBarangays?.includes(zone))return 'Pickups are paused in this barangay. Choose another pickup.'
 const end=globalThis.matiArea.locate(destDraft||stops[+$('b').value])
 if(end===null||t?.pausedBarangays?.includes(end))return 'Choose a destination in an active barangay.'
 return ''
}
function manualPickup(point=null){
 pickup?.manual()
 draft=point
 pickupNotice=''
}
function refreshPickup(){
 if(!pickupActive()||pickup.running||bookingPending)return
 pickup.start(navigator.geolocation,pickupActive,state=>{
  gpsPin=state.position?.pos||null
  gpsMeters=Math.ceil(state.position?.accuracy||0)
  draft=state.mode==='gps'?gpsPin:null
  pickupNotice=state.message||(gpsPin?[gpsQualityLabel(gpsMeters),readablePinAddress(gpsPin)].filter(Boolean).join(' · '):'')
  paint(false)
  if(state.mode==='gps')view?.focus(gpsPin)
 },point=>globalThis.matiArea.locate(point)!==null)
}
if(pickup){
 let suspended=false
 const suspend=()=>{
  suspended=true
  pickup.cancel()
 }
 const resume=()=>{
  if(!suspended||document.hidden)return
  suspended=false
  if(pickup.mode!=='manual')refreshPickup()
 }
 document.addEventListener('visibilitychange',()=>document.hidden?suspend():resume())
 window.addEventListener('pagehide',suspend)
 window.addEventListener('pageshow',resume)
 window.addEventListener('mwPassengerResume',()=>{
  if(pickup.mode==='gps'&&Date.now()-pickup.position.time<1000)return
  suspended=true;resume()
 })
 for(const event of ['online','offline'])window.addEventListener(event,()=>{
  if(pickupActive())paint(false)
 })
}
function applyLocationDelta(overrides){
 if(!Array.isArray(overrides))return
 locationOverrides=overrides
 if(globalThis.matiPlaceSearch){
  globalThis.mwLocationIndex=globalThis.matiPlaceSearch.create(globalThis.matiLocations||[],{overrides})
 }
 const selects=['a','b','zone'].map(id=>$(id)).filter(Boolean).map(sel=>({
  sel,byId:new Map(Array.from(sel.options).filter(opt=>opt.value!=='').map(opt=>[Number(opt.value),opt]))
 }))
 for(const item of overrides){
  if(!item||!Number.isInteger(item.id)||item.active===false)continue
  places[item.id]=item.name
  if(typeof stops!=='undefined')stops[item.id]=[item.lat,item.lon]
  for(const {sel,byId} of selects){
   let opt=byId.get(item.id)
   if(!opt){opt=new Option(item.name,item.id);sel.add(opt);byId.set(item.id,opt)}
   else opt.text=item.name
  }
 }
 globalThis.mwOnLocationsUpdated?.(overrides)
 globalThis.refreshPlaceFields?.()
}
function syncOfflineLocations(){
 let applied=null
 try{
  const cached=JSON.parse(localStorage.getItem('mwLocationsCache')||'null')
  if(Array.isArray(cached?.overrides)&&cached.overrides.length){
   applyLocationDelta(cached.overrides)
   applied=JSON.stringify(cached.overrides)
  }
 }catch{}
 if(typeof fetch!=='function')return
 fetch('/api/locations',{priority:'low'}).then(r=>r.ok?r.json():null).then(data=>{
  if(!data||!Array.isArray(data.overrides)||JSON.stringify(data.overrides)===applied)return
  try{localStorage.setItem('mwLocationsCache',JSON.stringify(data))}catch{}
  if(data.overrides.length||applied||!globalThis.mwLocationIndex)applyLocationDelta(data.overrides)
 }).catch(()=>{})
}
portalSessions.watch(appRole,()=>token,next=>{
 if(!token&&explicitLogin)return
 clearNearbyDrivers()
 if(appRole==='driver')resetDriverLocation()
 stopMatchingWatch();stopSharing()
 window.mwIOS?.shift('shiftOff',token)
 window.mwAndroid?.logout(appRole,token)
 portalSessions.tab.removeItem(sessionName)
 portalSessions.tab.removeItem('mwModeProof')
 token='';t=null
 location.replace(next?location.pathname:location.pathname+'?login=1')
})
// Only the owner can start or publish GPS for a visible portal.
function claimGPS(kind){
 if(!navigator.locks)return Promise.resolve(()=>{})
 return new Promise((resolve,reject)=>{
  navigator.locks.request('mw.gps.'+kind,{ifAvailable:true},lock=>{
   if(!lock){resolve(null);return}
   return new Promise(release=>resolve(release))
  }).catch(reject)
 })
}
let matchingRelease=null,claiming=false
let manualMatching=false,matchingWatch=null,matchingSample=null,matchingGeneration=0,matchingReading=false,matchingStarting=false
let driverGpsFix=null,driverGpsMessage='',driverGpsReading=false,driverGpsRequest=0,driverGpsAttempted=false
function driverOffline(){return !!(token&&t?.role==='driver'&&t.approved&&!t.online&&!t.trip&&!document.hidden&&!$('app').hidden)}
function cancelDriverLocationRead(){
 driverGpsRequest++;driverGpsReading=false
 if(matchingStarting){matchingGeneration++;matchingStarting=false}
}
function resetDriverLocation(){
 cancelDriverLocationRead();driverGpsFix=null;driverGpsMessage='';driverGpsAttempted=false;manualMatching=false;draft=gpsPin=null
 if($('zone'))$('zone').value='-1'
 if($('driverFixedLocation'))$('driverFixedLocation').open=false
}
function driverSelectedPoint(){
 if(!manualMatching)return null
 if(Array.isArray(draft)&&inside(draft))return draft
 const value=$('zone').value
 const zone=value!==''?Number(value):-1
 return Number.isInteger(zone)&&zone>=0&&Array.isArray(stops[zone])&&inside(stops[zone])?stops[zone]:null
}
function driverOfflinePoint(){return driverSelectedPoint()||(!manualMatching?driverGpsFix?.pos:null)||null}
function driverZoneFor(point){
 let nearest=0,distance=Infinity
 for(let i=0;i<stops.length;i++){
  if(!Array.isArray(stops[i]))continue
  const d=(stops[i][0]-point[0])**2+(stops[i][1]-point[1])**2
  if(d<distance){nearest=i;distance=d}
 }
 return nearest
}
function driverGpsProblem(position,error){
 if(error?.code===1)return 'Location permission is off. Allow precise location, then try Go online again. You are still offline.'
 if(error?.code===3)return 'GPS timed out. Move to a clearer area and retry. You are still offline.'
 if(position){
  const point=[position.coords.latitude,position.coords.longitude]
  if(!inside(point))return 'Your GPS location is outside the Mati service area. You are still offline.'
  const area=globalThis.matiArea?.locate?.(point)
  if(t?.pausedBarangays?.includes(area))return 'Matching is paused in this barangay. You are still offline.'
  const accuracy=position.coords.accuracy
  if(!Number.isFinite(accuracy)||accuracy<=0||accuracy>50)return 'GPS is not precise enough. Enable precise location and retry; accuracy must be within 50 m. You are still offline.'
  if(!matchingSampleFrom(position))return 'This GPS reading is too old. Retry for a fresh location. You are still offline.'
 }
 return 'Current location is unavailable. Check location access and retry. You are still offline.'
}
function driverLocationContext(){
 const fix=manualMatching?null:driverGpsFix
 const point=t?.online?t.matchingPoint:fix?.pos
 return {location:point?readablePinAddress(point):'',gpsTime:fix?.time||0,gpsReading:driverGpsReading,gpsMessage:driverGpsMessage}
}
function updateDriverLocationControls(){
 const point=driverSelectedPoint(),fixed=$('driverFixedLocation')
 if($('manualOnline'))$('manualOnline').disabled=!point||matchingStarting
 if($('driverFixedPoint'))$('driverFixedPoint').textContent=point?'Chosen waiting point · '+(draft?(readablePinAddress(point)||point.join(', ')):places[+$('zone').value]):'No fixed waiting point selected.'
 if(point&&fixed){fixed.open=true;if($('driverOptions'))$('driverOptions').open=true}
 if($('gps'))$('gps').textContent='Use current location'
}
async function readDriverLocation(publish=false){
 if(!driverOffline())return
 cancelDriverLocationRead()
 const request=driverGpsRequest,session=token
 manualMatching=false;draft=null;gpsPin=null;driverGpsFix=null;$('zone').value='-1'
 if($('driverFixedLocation'))$('driverFixedLocation').open=false
 driverGpsAttempted=true;driverGpsReading=true;matchingStarting=publish
 driverGpsMessage=publish?'Getting fresh GPS before going online…':'Finding your current location…'
 paint(false)
 const valid=()=>request===driverGpsRequest&&session===token&&driverOffline()
 const done=async(position,error)=>{
  if(!valid())return
  driverGpsReading=false;matchingStarting=false
  const fix=position?matchingSampleFrom(position):null
  const area=fix&&globalThis.matiArea?.locate?.(fix.pos)
  if(!fix||t.pausedBarangays?.includes(area)){
   driverGpsMessage=driverGpsProblem(position,error);paint(false);return
  }
  driverGpsFix=fix;driverGpsMessage='';stamp++
  paint(true)
  if(publish&&valid())await call('online',{locationCount:places.length,zone:driverZoneFor(fix.pos),matchingFix:fix})
 }
 if(!navigator.geolocation?.getCurrentPosition){await done(null);return}
 try{navigator.geolocation.getCurrentPosition(p=>done(p),error=>done(null,error),{enableHighAccuracy:true,maximumAge:0,timeout:10000})}
 catch(error){await done(null,error)}
}
function previewDriverLocation(){
 if(!driverOffline()||driverGpsAttempted||manualMatching||!navigator.permissions?.query)return
 driverGpsAttempted=true
 const request=driverGpsRequest,session=token
 Promise.resolve().then(()=>navigator.permissions.query({name:'geolocation'})).then(permission=>{
  if(permission.state==='granted'&&request===driverGpsRequest&&session===token&&driverOffline()&&!manualMatching&&!matchingStarting)readDriverLocation()
 }).catch(()=>{})
}
if(appRole==='driver')new MutationObserver(()=>{if($('app').hidden){resetDriverLocation();$('go').disabled=false}}).observe($('app'),{attributes:true,attributeFilter:['hidden']})
function matchingSampleFrom(p){
 const pos=[p.coords.latitude,p.coords.longitude],accuracy=p.coords.accuracy
 const time=p.timestamp>=1e14?p.timestamp/1000:p.timestamp
 if(!inside(pos)||!Number.isFinite(accuracy)||accuracy<=0||accuracy>50||!Number.isFinite(time)||Date.now()-time>20000||time-Date.now()>2000)return null
 return {pos:pos.map(x=>Math.round(x*1e5)/1e5),accuracy:Math.ceil(accuracy),time,speed:p.coords.speed}
}
function stopMatchingWatch(){
 matchingRelease?.();matchingRelease=null
 matchingGeneration++;matchingSample=null;matchingReading=false;matchingStarting=false
 if(matchingWatch!==null)navigator.geolocation?.clearWatch(matchingWatch)
 matchingWatch=null
}
function shouldMatchGPS(){return !!(t?.role==='driver'&&t.online&&!t.trip&&t.matchingSource==='gps'&&!document.hidden)}
function rememberMatching(p,g){
 if(g!==matchingGeneration||!shouldMatchGPS())return
 const fix=matchingSampleFrom(p)
 if(fix&&(!matchingSample||fix.time>matchingSample.time)){
  const first=!matchingSample
  matchingSample=fix
  if(first&&fix.time>(t.matchingAt||0)){
   const send=()=>{if(g===matchingGeneration&&shouldMatchGPS())refreshSession()}
   if(callInFlight)callInFlight.done.then(send)
   else queueMicrotask(send)
  }
 }
}
function refreshMatchingSample(){
 if(!shouldMatchGPS()||matchingReading||!navigator.geolocation?.getCurrentPosition)return
 if(matchingSample&&Date.now()-matchingSample.time<20000)return
 const g=matchingGeneration;matchingReading=true
 navigator.geolocation.getCurrentPosition(p=>{if(g!==matchingGeneration)return;matchingReading=false;rememberMatching(p,g)},()=>{
  if(g===matchingGeneration)matchingReading=false
 },{enableHighAccuracy:true,maximumAge:0,timeout:10000})
}
function syncMatchingWatch(){
 if(!shouldMatchGPS()){if(matchingWatch!==null||matchingRelease)stopMatchingWatch();return}
 if(!matchingRelease){
  if(claiming)return
  claiming=true
  claimGPS('matching').then(release=>{
   claiming=false
   if(!release)return
   if(!shouldMatchGPS()){release();return}
   matchingRelease=release
   syncMatchingWatch()
  }).catch(()=>{claiming=false})
  return
 }
 if(matchingWatch===null&&navigator.geolocation?.watchPosition){
  const g=matchingGeneration
  matchingWatch=navigator.geolocation.watchPosition(p=>rememberMatching(p,g),()=>{}, {enableHighAccuracy:true,maximumAge:0,timeout:12000})
 }
 refreshMatchingSample()
}
function matchingFields(){
 syncMatchingWatch()
 return matchingRelease&&shouldMatchGPS()&&matchingSample&&Date.now()-matchingSample.time<=20000&&matchingSample.time>(t.matchingAt||0)?{matchingFix:matchingSample}:{}
}
async function selectedMatching(){
 if((busy&&callInFlight?.op!=='get')||matchingStarting||!driverOffline())return
 const point=driverSelectedPoint()
 if(!point){driverGpsMessage='Choose a fixed waiting point in Driver options first, or use Go online for current GPS.';paint(false);return}
 const chosen=point.slice(),session=token,request=driverGpsRequest
 const label=draft?(readablePinAddress(chosen)||chosen.join(', ')):places[+$('zone').value]
 if(!confirm('Are you at '+label+'? Confirm this fixed waiting point to go online here for up to 1 hour, even if you switch apps or lock your phone. It will not follow your vehicle. Go offline before leaving.'))return
 if(session!==token||request!==driverGpsRequest||!driverOffline())return
 await call('online',{locationCount:places.length,zone:driverZoneFor(chosen),pin:chosen,fixedShift:true})
}
async function goOnlineGPS(){
 if((busy&&callInFlight?.op!=='get')||matchingStarting||!driverOffline())return
 if(!confirm('Go online using GPS? TomTom may use your location to estimate pickup time. You stay visible at your last confirmed location for up to 1 hour, even if you switch apps or lock your phone. Go offline before moving if GPS is paused. Enable ride alerts to hear new requests in the background.'))return
 await readDriverLocation(true)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){stopMatchingWatch();if(t?.role==='driver'&&!t.trip&&!t.online){resetPickup();$('go').disabled=false}}else{syncMatchingWatch();if(driverOffline())paint(false)}})
window.addEventListener('pagehide',()=>{stopMatchingWatch();if(appRole==='driver')resetDriverLocation()})
const note=s=>$('note').textContent=s
// A late tile error must not replace a blocking pickup or coverage message.
function mapNotice(message){
 const problem=pickupActive()?pickupProblem():''
 note(problem||message)
}
// Populate each select in one insertion without changing persisted place IDs.
function populateStops(){
 const options=document.createDocumentFragment()
 places.forEach((x,i)=>options.append(new Option(x,i)))
 for(const id of ['a','b']){
  $(id).append(options.cloneNode(true))
  $(id).onchange=()=>paint()
 }
 if(appRole==='driver')$('zone').append(new Option('Choose a landmark or tap the map','-1',true,true))
 $('zone').append(options)
}
populateStops()
$('b').value=1
const seatLimit=[6,1,5]
let carSeats=0,payMode='group',pedicab='shared'
function capacity(){
 const n=+$('n').value||1
 if(n>seatLimit[v])v=0
 if(n>4&&carSeats===4)carSeats=0
 if(n===1||v!==2)payMode='group'
}
for(let i=1;i<=24;i++)$('n').add(new Option(i+' passenger'+(i>1?'s':'')+(i>6?' · Group Ride':''),i))
$('n').setAttribute('aria-label','Passengers')
$('n').onchange=()=>{capacity();paint(true)}
function selection(type=v){
 const n=+$('n').value
 const options=type===0?(n>6?{}:{carSeats:n>4?6:carSeats||4}):type===2?{pedicab,payMode:n>1?payMode:'group'}:{}
 const pNote=(typeof pickupNoteValue==='string'?pickupNoteValue:($('pickupNote')?.value||'')).trim().slice(0,160)
 const dDraft=typeof destDraft!=='undefined'?destDraft:null
 return {
  a:+$('a').value,b:+$('b').value,n,v:type,...options,
  ...(dDraft?{destPin:dDraft}:{}),
  ...(pNote?{pickupNote:pNote}:{}),
 }
}
function partySummary(ride,receipt=false){
 const {v,n,fare,payMode}=ride
 if(ride.testRide)return n+' passenger'+(n===1?'':'s')+' · No payment'
 if(v===1||!n)return ''
 if(v===2&&n<2)return ride.pedicab==='exclusive'?'Exclusive · All five seats reserved':ride.pedicab==='shared'?'Shared · Other riders may join':''
 const cents=Math.round(fare*100),low=Math.floor(cents/n),extra=cents%n
 const shares=extra?extra+' × '+money((low+1)/100)+' + '+(n-extra)+' × '+money(low/100):money(low/100)+' each'
 if(v===0){
  const seats=ride.carSeats||ride.vehicleCard?.seats||ride.receipt?.vehicle?.seats
  const label='Exclusive car'+(seats?' · '+seats+'-seater':'')+' · One fare for '+n+(n===1?' passenger':' passengers')
  return label+(n>1?' · If split: '+shares:'')
 }
 const mode=ride.pedicab==='exclusive'?'Exclusive · ':ride.pedicab==='shared'?'Shared · ':''
 return mode+(payMode==='each'?'Pay each · '+shares+(receipt?'':' · Confirm once after everyone pays'):'Pay as group · One payment of '+money(fare))
}
syncOfflineLocations()
function show(id,visible){$(id).hidden=!visible}
function logout(query='?login=1'){window.mwAlerts?.reset();stopMatchingWatch();if(typeof resetDiscovery==='function')resetDiscovery();clearChat();seenMessage=undefined;chatRideId=undefined;$('sheet').close();saved=[];method='Cash';stopSharing();forgetSession();location.replace((appRole==='passenger'?'/':homePath)+query)}
let method='Cash'
const driverGross=h=>Number.isSafeInteger(h.fullCents)?h.fullCents/100:h.fare
const commission=h=>Number.isSafeInteger(h.feeCents)?h.feeCents/100:h.fare*h.rate/100
const costs=rows=>rows.filter(h=>h.s===6).reduce((sum,h)=>sum+commission(h),0)
function idemKey(){return 'mw_'+keyForGps()}
function methodLabel(m){return t?.controlledBooking||m==='Test'?'Test ride · No payment':m==='Cash'||m==='QRPh'?m:m+' QR'}
function paymentPanel(edit,tr){
 const panel=$('pay');panel.replaceChildren();panel.hidden=!edit&&!tr
 const prod=!!t?.productionMode&&!t.controlledBooking
 if(edit){
  panel.innerHTML=t.controlledBooking?'<strong>Test ride · No payment</strong><div id=methods></div>':'<div class=split><strong>Payment</strong><b>'+(prod?'Pay your driver':'Unavailable')+'</b></div><div id=methods></div><small>'+(prod?'Your driver confirms payment after the ride.':'No money is collected.')+'</small>'
  const n=+$('n').value
  if(n>6){
   panel.replaceChildren()
   part(panel,'strong','','Group Ride · '+n+' passengers')
   part(panel,'p','', 'One pickup, one destination and one invoice. '+(prod?'Pay each driver in cash.':'No payment is collected.'))
   const pct=t.groupPercent??5
   part(panel,'small','',pct?'MatiWheels covers '+pct+'% for two or more cars.':'Regular car rates apply.')
   add(panel,'Check cars & total',groupQuote).className='primary'
   return
  }
  if(v===2){
   const label=document.createElement('label')
   label.textContent='Pedicab ride'
   const rideType=document.createElement('select')
   rideType.id='pedicabMode'
   rideType.add(new Option('Shared · Reserve seats','shared'))
   rideType.add(new Option('Exclusive · Reserve 5 seats','exclusive'))
   rideType.value=pedicab
   rideType.onchange=()=>{pedicab=rideType.value;paint(true)}
   label.append(rideType)
   part(label,'small','',pedicab==='shared'?'Other riders may join. Choose a named pickup and destination.':'Private ride. All five seats are reserved.')
   panel.insertBefore(label,$('methods'))
  }
  if(v===0||v===2&&n>1&&!t.controlledBooking){
   const label=document.createElement('label')
   label.textContent=v===0?'Exclusive car · One fare':'Pedicab payment'
   const select=document.createElement('select')
   select.id='partyMode'
   const options=v===0?(n>4?[[6,'6-seater · +20%']]:[[4,'4-seater'],[6,'6-seater · +20%']]):[['group','Pay as group'],['each','Pay each · Cash']]
   for(const [value,text] of options)select.add(new Option(text,value))
   select.value=v===0?selection(0).carSeats:payMode
   select.onchange=()=>{
    if(v===0)carSeats=+select.value
    else {payMode=select.value;if(payMode==='each')method='Cash'}
    paint(true)
   }
   label.append(select);panel.insertBefore(label,$('methods'))
  }
  if(!t.controlledBooking)for(const option of ['Cash','GCash','Maya','QRPh']){
   const choice=add($('methods'),methodLabel(option),()=>{method=option;paymentPanel(true,null)})
   choice.disabled=v===2&&payMode==='each'&&option!=='Cash'
   choice.className=option===method?'on':'';choice.setAttribute('aria-pressed',String(option===method))
  }
 }else if(tr){
  if(tr.testRide){panel.textContent='Test ride · Do not pay or collect money.';return}
  const due=tr.s===5
  panel.innerHTML='<div class=split><strong>'+methodLabel(tr.method)+'</strong><b>'+(prod?'Verified':'Unavailable')+'</b></div>'
  if(partySummary(tr))add(panel,partySummary(tr))
  if(!due)return
  add(panel,money(tr.fare)+' · Ride '+tr.id.slice(0,8)+(tr.receiptCode?' · Code '+tr.receiptCode:''))
  if(tr.paymentRef)add(panel,'Payment ref · '+tr.paymentRef)
  if(tr.qr){
   const canvas=document.createElement('canvas'),size=tr.qr.length+8
   canvas.width=canvas.height=size*8;canvas.setAttribute('aria-label',tr.method+' receipt QR')
   const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);c.fillStyle='#000'
   tr.qr.forEach((row,y)=>[...row].forEach((cell,x)=>{if(cell==='1')c.fillRect((4+x)*8,(4+y)*8,8,8)}))
   panel.append(canvas)
   add(panel,prod?'Scan or pay via '+methodLabel(tr.method)+'. Verify ride reference and receipt code with your trip partner.':'Sample text only. Compare the ride reference with your trip partner. No wallet app or transfer is needed.')
  }else add(panel,prod?'Settle the cash fare directly with your driver.':'Simulate the cash handoff. Do not exchange money.')
  if(!driver&&!tr.offered&&tr.method!=='Cash'){
   const refInput=document.createElement('input')
   refInput.id='paymentRefInput';refInput.type='text';refInput.maxLength=24
   refInput.placeholder='Optional '+tr.method+' ref (4–24 chars)'
   refInput.setAttribute('aria-label','Optional payment reference')
   refInput.autocomplete='off'
   panel.append(refInput)
  }
  add(panel,tr.offered?driver?'Passenger marked this payment sent. Confirm only after checking the '+(prod?'received':'sample')+' amount.':'Waiting for the driver to confirm receipt.':driver?'Waiting for the passenger to mark payment sent.':'Mark the '+(prod?'':'sample ')+'payment sent to continue.')
  $('go').disabled=driver?!tr.offered:!!tr.offered
  if(t.controlledBooking){
  if(driver){button[1]='Accept test ride';button[4]='Finish test ride'}
  else button[0]='Find a test ride'
  $('detail').textContent+=' · Test ride only. No payment.'
 }
 $('go').hidden=false; $('go').textContent=driver?(tr.offered?(prod?'Confirm receipt':'Confirm test receipt'):'Waiting for passenger'):(tr.offered?'Waiting for driver':(prod?'Mark payment sent':'Mark test payment sent'))
 }
}
function cardName(c){return c.color+' '+c.model+' · '+c.year+' · '+c.seats+' seat'+(c.seats===1?'':'s')}
function appSpec(data){
 const kind=['Car','Motorcycle','Pedicab'],v=kind.indexOf(data.type),ped=v===2
 const groups=[
  ['Personal details',[
   ['first','First name','Alex'],['middle','Middle name (optional)','D.'],['last','Last name','Reyes'],
   ['birth','Sample birth date','1995-05-12','date'],['phone','Sample mobile · last 4 digits','0123','digits'],
   ['email','Sample email','alex@example.test','email'],['address','Fictional address','12 Sample Street, Mati City'],
   ['contact','Emergency contact','Morgan Reyes'],['emergency','Contact · last 4 digits','0456','digits']]],
  ['Driver credentials',[
   ['license','Sample license reference','DL-1045','ref'],['category','License classification','Professional',['Professional','Non-professional']],
   ['expiry','License expiration','','date']]],
  ['Vehicle details',[
   ['type','Vehicle type','Car',kind],['make','Manufacturer','Toyota'],['model','Model','Vios'],['year','Year','2023','year'],['color','Color','Silver'],
   ['number',ped?'Body number':'Plate number',ped?'MT-124':'ABC 1234','ref'],
   ['seats','Passenger seats','',[['4','6'],['1'],['1','2','3','4','5']][v]||['4','6']],
   ['ownership','Ownership','Owned',['Owned','Rented','Borrowed']]]],
  ['Supporting documents',[
   ['receipt','Official receipt (OR)','OR-2409','ref'],['registration','Registration (CR)','CR-3982','ref'],
   ['insurance','Insurance reference','INS-1205','ref'],['insuredUntil','Insurance expiration','','date'],
   ...(ped?[['permit','Pedicab permit','MT-204','ref'],['permitUntil','Permit expiration','','date']]:[]),
   ...(['Rented','Borrowed'].includes(data.ownership)?[['authority','Owner authorization','AUTH-129','ref']]:[])]]
 ]
 const docs=[['Profile photo'],['License front','license'],['License back','license'],['Selfie'],['Front view'],['Rear view'],['Side view'],['Official receipt','receipt'],['Registration','registration'],['Insurance','insurance']]
 if(ped)docs.push(['Pedicab permit','permit'])
 if(['Borrowed','Rented'].includes(data.ownership))docs.push(['Owner authorization','authority'])
 return {groups,docs,v}
}
function demoApplication(type,now=Date.now()){
 const v=['Car','Motorcycle','Pedicab'].indexOf(type)
 const result={type,ownership:'Owned'}
 for(const [,fields] of appSpec(result).groups)for(const [key,,hint] of fields)result[key]=hint
 const until=new Date(now+180*86400000).toISOString().slice(0,10)
 Object.assign(result,{type,make:['Toyota','Honda','Mati Works'][v],model:['Vios','Click','City'][v],color:['Silver','Orange','Green'][v],seats:['4','1','5'][v],expiry:until,insuredUntil:until})
 if(v===2)result.permitUntil=until
 return result
}
function appValue(key,value,format){
 if(!value)return '—'
 if(format==='ref')return 'TEST-'+value
 if(format==='digits')return '09XX XXX '+value
 return value
}
function checkApplication(input,now,stage=4,partial=false){
 if(!input||typeof input!=='object'||Array.isArray(input))return {error:'Complete the driver application.'}
 const {groups,v}=appSpec(input),clean={}
 const today=new Date(now+28800000).toISOString().slice(0,10)
 for(const [step,[,fields]] of groups.entries()){
  if(!partial&&stage!==4&&stage!==step)continue
  for(const [k,label,,fmt] of fields){
   let x=typeof input[k]==='string'?input[k].trim():''
   const bad=why=>({error:label+' '+why,key:k,step})
   if(!x&&(partial||k==='middle'))continue
   if(!x)return bad('is required.')
   if(x.length>(k==='address'?90:48))return bad('is too long.')
   if(Array.isArray(fmt)){if(!fmt.includes(x))return bad('must match an available choice.')}
   else if(fmt==='ref'){
    x=x.toUpperCase().replace(/^TEST-/,'')
    if(!/^[A-Z0-9][A-Z0-9 -]{1,19}$/.test(x))return bad('needs 2–20 sample letters, numbers, spaces or hyphens.')
   }else if(fmt==='digits'){
    if(!/^\d{4}$/.test(x))return bad('needs four digits only.')
   }else if(fmt==='email'){
    if(!/^[a-z0-9._+-]+@[a-z0-9.-]+\.test$/i.test(x))return bad('must end in .test.')
   }else if(fmt==='year'){
    if(!/^\d{4}$/.test(x)||+x<1900||+x>Number(today.slice(0,4))+1)return bad('must be a valid model year.')
   }else if(fmt==='date'){
    if(!/^\d{4}-\d\d-\d\d$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x)return bad('must be a valid date.')
    if(!partial&&(k==='birth'?x>=today||x<'1900-01-01':x<today))return bad(k==='birth'?'must be in the past.':'has expired.')
   }else if(!/^[\p{L}\p{M}0-9 .,’'#()-]+$/u.test(x)||!/[\p{L}0-9]/u.test(x))return bad('contains unsupported characters.')
   clean[k]=x
  }
 }
 if(stage===4&&Object.keys(input).some(k=>!groups.some(([,fs])=>fs.some(f=>f[0]===k))))return {error:'Use only the application fields. Uploads are disabled.'}
 return {clean,v}
}

function startEnrollment(box,check,vehicle,save,exit){
 const kind=['Car','Motorcycle','Pedicab']
 const initial=check.draft?.fields||check.fields||{type:kind[vehicle]}
 let values={...initial},step=check.draft?.step??0,waiting=false,notice,overwrite=false,consent=false
 const el=(parent,tag,text,cls)=>{
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text!=null)node.textContent=text
  parent.append(node);return node
 }
 const btn=(parent,label,fn,cls)=>{const b=el(parent,'button',label,cls);b.type='button';b.onclick=()=>{if(!waiting)fn()};return b}
 function report(text,ok=false){notice.textContent=text;notice.className='msg'+(ok?' ok':'');notice.scrollIntoView({block:'nearest'})}
 function move(n){step=n;render();window.scrollTo(0,0)}
 function validate(index,partial=false){
  const result=checkApplication(values,Date.now(),index,partial)
  if(result.error){
   if(result.step!=null&&result.step!==step)move(result.step)
   const input=box.querySelector('[name="'+result.key+'"]')
   if(input){input.focus();input.setAttribute('aria-invalid','true')}
   report(result.error);return null
  }
  return result.clean
 }
 async function send(submit){
  if(submit&&!consent)return report('Confirm the test terms to submit.')
  const form=validate(4,!submit)
  if(!form)return
  waiting=true
  for(const x of box.querySelectorAll('button,input,select'))x.disabled=true
  try{
   await save({op:submit?'submitCheck':'saveApplication',application:form,step,revision:check.revision,attest:submit})
   if(!submit){check.draft={fields:form,step};report('Draft saved. You can resume on this account.',true)}
  }catch(e){report(e.message||'Please try again.')}
  finally{waiting=false;for(const x of box.querySelectorAll('button,input,select'))x.disabled=false}
 }
 function render(){
  box.replaceChildren()
  if(t&&!t.approved)modeControl(box)
  const root=el(box,'div',null,'enroll'),spec=appSpec(values),groups=spec.groups
  const top=el(root,'div',null,'topline')
  el(top,'span','STEP '+(step+1)+' / 5')
  btn(top,'Save draft',()=>send(false),'textbtn')
  const bars=el(root,'div',null,'bars')
  for(let i=0;i<5;i++)el(bars,'i',null,i<=step?'lit':'')
  el(root,'h1',step===4?'Review application':groups[step][0])
  el(root,'p','Pilot only · Enter fictional details. Real IDs, photos and uploads are disabled.')
  if(check.state==="suspended")el(root,"p","Driver access suspended. Review the feedback before applying again.","msg")
  if(check.note)el(root,'p','Reviewer feedback · '+check.note,'msg')
  if(check.state==='approved')el(root,'p','Your current approval stays active until you submit changes.')
  if(step!==4){
   const sample=btn(root,'Fill with sample data',()=>{
    if(!overwrite&&Object.keys(values).some(k=>k!=='type'&&values[k])){
     overwrite=true;sample.textContent='Replace entered details with samples?';return
    }
    values=demoApplication(values.type||kind[vehicle]);overwrite=false;consent=false;render();report('Sample details added to all steps. You can edit them.',true)
   },'textbtn')
   const panel=el(root,'div',null,'panel')
   for(const [key,title,hint,fmt] of groups[step][1]){
    const label=el(panel,'label',title,'field')
    const select=Array.isArray(fmt),field=el(label,select?'select':'input')
    field.name=key;field.autocomplete='off'
    if(select){
     field.add(new Option('Select…',''))
     for(const item of fmt)field.add(new Option(item,item))
    }else{
     field.type=fmt==='date'?'date':fmt==='email'?'email':'text'
     if(fmt==='digits'||fmt==='year')field.inputMode='numeric'
     field.maxLength=fmt==='digits'||fmt==='year'?4:key==='address'?90:fmt==='ref'?20:48
     field.placeholder=hint
    }
    field.value=values[key]||''
    if(fmt==='ref')el(label,'small','Fictional reference only. We add TEST- automatically.')
    if(fmt==='email')el(label,'small','Use a fictional address ending in .test.')
    field[select?'onchange':'oninput']=()=>{
     values[key]=field.value;consent=false;overwrite=false;sample.textContent='Fill with sample data'
     notice.textContent='';field.removeAttribute('aria-invalid')
     if(key==='type'||key==='ownership'){
      if(key==='type'){delete values.seats;delete values.number}
      if(values.type!=='Pedicab'){delete values.permit;delete values.permitUntil}
      if(!['Rented','Borrowed'].includes(values.ownership))delete values.authority
      render()
     }
    }
   }
  }else{
   groups.forEach(([title,rows],i)=>{
    const panel=el(root,'div',null,'panel'),bar=el(panel,'div',null,'topline')
    el(bar,'strong',title)
    btn(bar,'Edit',()=>move(i),'textbtn').setAttribute('aria-label','Edit '+title)
    for(const [key,label,,fmt] of rows){
     const line=el(panel,'div',null,'pair')
     el(line,'span',label);el(line,'strong',appValue(key,values[key],fmt))
    }
   })
  }
  const docs=spec.docs.filter((d,i)=>step===4||step===0&&i===0||step===1&&i>=1&&i<=3||step===2&&i>=4&&i<=6||step===3&&i>=7)
  if(docs.length){
   el(root,'small','Sample previews · Generated for testing')
   const list=el(root,'div',null,'previews')
   for(const [title,k] of docs){
    const tile=el(list,'div',null,'preview')
    el(tile,'small','MATIWHEELS  /  TEST');el(tile,'strong',title);el(tile,'span',k&&values[k]?'TEST-'+values[k]:'Simulated only')
   }
  }
  if(step===4){
   el(root,'p','Super Admin can review your submitted application. Matched passengers see your display name and approved vehicle details. Submitting pauses new rides until approval.')
   const label=el(root,'label',null,'agree'),tick=el(label,'input')
   tick.type='checkbox';tick.checked=consent;tick.onchange=()=>{consent=tick.checked}
   el(label,'span','I agree to these pilot terms and confirm I used fictional data.')
  }
  notice=el(root,'div','','msg');notice.setAttribute('role','status')
  const actions=el(root,'div',null,'actions')
  if(step)btn(actions,'Back',()=>move(step-1))
  btn(actions,step===4?'Submit for review':step===3?'Review application':'Continue',()=>step===4?send(true):validate(step)&&move(step+1),'next')
  if(exit)btn(root,'Close application',exit,'textbtn')
 }
 render()
}

let editingApplication=false
function verificationPanel(){
 const box=$('pending'),c=t.check
 box.replaceChildren()
 if(!c){box.textContent='Refresh to load driver verification.';return}
 if(c.state==='registered'||c.privateReview||t.publicReview||c.requested){
  editingApplication=false
  driverReviewPanel(box,c,t.vehicle)
  const secBtn=add(box,t.emailStatus==='verified'?'Security & Login · Email verified':'Security & Login · Verify your email',()=>openSecuritySettings())
  secBtn.id='pendingSecurityBtn'
  return
 }
 if(c.state==='pending'){
  editingApplication=false
  const h=document.createElement('h1');h.textContent='Under review';box.append(h)
  add(box,'Super Admin approval is required before you can go online.')
  add(box,cardName(c.vehicle)+' · '+c.vehicle.number)
  for(const d of c.documents)add(box,d.label+' · '+d.code)
  add(box,'Check status',()=>call('get'))
  add(box,t.emailStatus==='verified'?'Security & Login · Email verified':'Security & Login · Verify your email',()=>openSecuritySettings()).id='pendingSecurityBtn'
  modeControl(box);return
 }
 editingApplication=true
 startEnrollment(box,c,t.vehicle,async payload=>{
  if(busy)throw Error('Syncing. Please try again.')
  busy=true
  try{
   const r=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(forApp(payload)),signal:AbortSignal.timeout(15000)})
   const data=await r.json()
   if(!r.ok)throw Error(data.error||'Could not save.')
   if(payload.op==='submitCheck'){editingApplication=false;t=data;paint();window.scrollTo(0,0)}
  }finally{busy=false}
 },t.approved?()=>{editingApplication=false;paint();window.scrollTo(0,0)}:null)
}
async function fleetAPI(op,fields={}){
 const requestToken=token
 const res=await fetch('/api/pilot'+(op==='submitVerification'?'/verification':op==='vehiclePhoto'?'/photo':''),{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{...(op==="rentals"&&fields.photos?{"X-Rental-Images":"1"}:{}),Authorization:'Bearer '+requestToken,'Content-Type':'application/json'},body:JSON.stringify(forApp({op,...fields})),signal:AbortSignal.timeout(op==='submitVerification'?60000:12000)})
 const data=await res.json()
 if(requestToken!==token)throw Error('Session changed. Please try again.')
 if(res.status===401)expirePortalSession()
 if(!res.ok)throw Error(data.error||'Please refresh.')
 return data
}
let storedTag='',storedJPEG=''
function vehiclePicture(parent,tag,job){
 const holder=document.createElement('div')
 holder.style.cssText='width:100%;text-align:center;margin:8px 0;color:#bcc1c4;font-size:14px'
 parent.append(holder)
 const draw=jpeg=>{
  holder.replaceChildren()
  if(!jpeg){holder.textContent='No vehicle photo yet';return}
  const img=new Image();img.alt='Driver-shared vehicle exterior';img.style.cssText='display:block;width:100%;height:190px;object-fit:contain;border-radius:16px;background:#101112'
  img.src='data:image/jpeg;base64,'+jpeg;holder.append(img)
 }
 if(!tag){draw();return}
 if(storedTag===tag){draw(storedJPEG);return}
 holder.textContent='Loading vehicle photo…'
 fleetAPI(job?'tripPhoto':'ownPhoto',{id:job}).then(r=>{
  if(!holder.isConnected)return
  if(r.jpeg){storedTag=tag;storedJPEG=r.jpeg}
  draw(r.jpeg)
 }).catch(()=>holder.textContent='Photo unavailable')
}
// Conservative local cleanup of a plain edge-connected backdrop only.
function studioBackdrop(canvas) {
 const ctx=canvas.getContext('2d',{willReadFrequently:true}),w=canvas.width,h=canvas.height,n=w*h
 const image=ctx.getImageData(0,0,w,h),a=image.data
 const corners=[0,w-1,n-w,n-1].map(i=>Array.from(a.slice(i*4,i*4+4)))
 if(corners.some(c=>c[3]<245))return false
 const bg=corners[0],difference=i=>Math.max(Math.abs(a[i*4]-bg[0]),Math.abs(a[i*4+1]-bg[1]),Math.abs(a[i*4+2]-bg[2]))
 if(corners.some(c=>Math.max(...c.slice(0,3).map((x,i)=>Math.abs(x-bg[i])))>18))return false
 const seen=new Uint8Array(n),queue=new Int32Array(n);let head=0,tail=0
 const addPixel=i=>{if(!seen[i]&&difference(i)<=22){seen[i]=1;queue[tail++]=i}}
 for(let x=0;x<w;x++){addPixel(x);addPixel(n-w+x)}
 for(let y=0;y<h;y++){addPixel(y*w);addPixel(y*w+w-1)}
 while(head<tail){const i=queue[head++],x=i%w;if(x)addPixel(i-1);if(x<w-1)addPixel(i+1);if(i>=w)addPixel(i-w);if(i<n-w)addPixel(i+w)}
 if(tail<n*.06||tail>n*.76||seen[Math.floor(h/2)*w+Math.floor(w/2)])return false
 for(let i=0;i<tail;i++)a[queue[i]*4+3]=0
 ctx.putImageData(image,0,0);return true
}
function studioJPEG(raw,cleanup){
 for(const size of [840,720,540,400]){
  const scale=Math.min(1,size/Math.max(raw.width,raw.height))
  const source=document.createElement('canvas')
  source.width=Math.round(raw.width*scale);source.height=Math.round(raw.height*scale)
  if(Math.min(source.width,source.height)<64)break
  const src=source.getContext('2d',{willReadFrequently:true});src.drawImage(raw,0,0,source.width,source.height)
  const removed=cleanup&&studioBackdrop(source)
  const c=document.createElement('canvas');c.width=size;c.height=Math.round(size*0.65)
  const ctx=c.getContext('2d');ctx.fillStyle='#f2f3ef';ctx.fillRect(0,0,c.width,c.height)
  // A subtle brand-colored studio platform is visible only through the
  // removed or pre-existing transparent backdrop.
  ctx.beginPath();ctx.ellipse(c.width*.5,c.height*.82,c.width*.38,c.height*.105,0,0,Math.PI*2)
  ctx.fillStyle='#e8ebcd';ctx.fill()
  const fit=Math.min(c.width*.92/source.width,c.height*.92/source.height)
  const sw=source.width*fit,sh=source.height*fit
  ctx.drawImage(source,(c.width-sw)/2,(c.height-sh)/2,sw,sh)
  const uri=c.toDataURL('image/jpeg',.75);if(uri.length>87500)continue
  const b=atob(uri.split(',')[1]);let i=2
  while(b.charCodeAt(i)===255&&b.charCodeAt(i+1)>=224&&b.charCodeAt(i+1)<=239)i+=2+b.charCodeAt(i+2)*256+b.charCodeAt(i+3)
  return {uri:'data:image/jpeg;base64,'+btoa(b.slice(0,2)+b.slice(i)),removed}
 }
 throw Error('Choose another exterior photo.')
}
function editExterior(){
 const rev=t.check.revision,box=sheet('Vehicle photo')
 add(box,cardName(t.check.vehicle))
 add(box,'Take a clear front three-quarter photo of your actual vehicle. Keep all wheels, mirrors, and bodywork visible against a plain backdrop. Cover plates; no faces, addresses or IDs. Your display copy is resized and location metadata removed.')
 const pick=document.createElement('input');pick.type='file';pick.accept='image/jpeg,image/png,image/webp';pick.setAttribute('aria-label','Choose exterior photo')
 const img=new Image();img.style.cssText='width:100%;max-height:260px;object-fit:contain;background:#f2f3ef;border-radius:18px';img.hidden=true
 box.append(pick,img)
 const status=add(box,'')
 const toggle=add(box,'Use original background',()=>{cleanup=!cleanup;renderPreview()})
 toggle.hidden=true
 let rawPhoto=null,cleanup=true,photoSeq=0
 function renderPreview(){
  if(!rawPhoto)return
  try{
   const result=studioJPEG(rawPhoto,cleanup);img.src=result.uri;img.hidden=false;share.disabled=false
   toggle.hidden=false;toggle.textContent=cleanup?'Use original background':'Try plain-background cleanup'
   status.textContent=result.removed?'Studio preview · Check every vehicle detail before sharing.':cleanup?'Original vehicle retained · Plain-background cleanup was not suitable.':'Original background retained.'
  }catch{status.textContent='Choose another exterior photo.';share.disabled=true}
 }
 async function save(extra){
  pick.disabled=share.disabled=toggle.disabled=true
  try{await fleetAPI('vehiclePhoto',{...extra,revision:rev});storedTag=storedJPEG='';$('sheet').close();await call('get')}
  catch(e){status.textContent=e.message;pick.disabled=toggle.disabled=false;share.disabled=!img.src}
 }
 const share=add(box,'Share vehicle photo',()=>save({share:true,jpeg:img.src.split(',')[1]}))
 share.disabled=true
 if(t.photoTag)add(box,'Remove vehicle photo',()=>save({remove:true}))
 pick.onchange=async()=>{
  const seq=++photoSeq
  share.disabled=true;toggle.hidden=true;rawPhoto=null;img.hidden=true;img.removeAttribute('src');status.textContent=''
  const file=pick.files[0];if(!file)return
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>12000000){status.textContent='Choose a JPEG, PNG or WebP under 12 MB.';return}
  const raw=new Image(),url=URL.createObjectURL(file)
  try{
   raw.src=url;await raw.decode()
   if(seq!==photoSeq||!box.isConnected)return
   if(raw.width*raw.height>40000000)throw Error()
   rawPhoto=raw;cleanup=true;renderPreview()
  }catch{if(seq===photoSeq)status.textContent='Choose another exterior photo.'}finally{URL.revokeObjectURL(url)}
 }
}

// Keep an explicitly online driver reachable while waiting on this screen.
// Keeping the screen awake is optional; discoverability uses the server's
// one-hour confirmed-location window, independently of notification permissions.
let waitLock=null, waitLockPending=false, waitAwake=false, waitGeneration=0
function waitingHere(){
 return !!(token&&t?.role==='driver'&&t.approved&&t.online&&!t.trip&&!document.hidden)
}
function releaseWaitLock(reset=false){
 if(reset)waitAwake=false
 waitGeneration++
 const old=waitLock
 waitLock=null
 old?.release().catch(()=>{})
}
async function syncWaitLock(){
 if(!waitingHere()){releaseWaitLock(!t?.online||!!t?.trip||!token);return}
 if(!waitAwake||!navigator.wakeLock||waitLock||waitLockPending)return
 const generation=waitGeneration,session=token
 waitLockPending=true
 try{
  const lock=await navigator.wakeLock.request('screen')
  if(session!==token||generation!==waitGeneration||!waitingHere()||!waitAwake){await lock.release();return}
  waitLock=lock
  lock.addEventListener('release',()=>{
   if(waitLock!==lock)return
   waitLock=null
   if(!document.hidden)waitAwake=false
   paintAwake()
  },{once:true})
 }catch{if(generation===waitGeneration)waitAwake=false}
 finally{waitLockPending=false;paintAwake()}
}
function paintAwake(){
 const b=$('waitAwake')
 if(!b)return
 b.textContent=waitLock?'Screen stays on · Turn off':'Keep screen awake'
 b.setAttribute('aria-pressed',String(!!waitLock))
}
function waitingControls(host){
 const bg=t.availableUntil>Date.now()
 const alerts=window.mwAlerts?.ready?.(token)
 const text=part(host,'p','',bg?'Visible until '+new Date(t.availableUntil).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+
  ' — up to 1 hour at your last confirmed location, even if you switch apps or lock your phone. Go offline before leaving without live GPS.':
  'Confirm your location to stay visible for up to 1 hour, including while the app is in the background or your phone is locked.')
 text.style.cssText='font-size:14px;line-height:1.45;margin:10px 0'
 if(!alerts)part(host,'small','','Enable ride alerts to hear new requests while the app is in the background.')
 const actions=part(host,'div','')
 actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px'
 if(!alerts&&t.alertsAvailable&&window.mwAlerts?.verificationSettings)
  add(actions,'Set up ride alerts',()=>window.mwAlerts.verificationSettings())
 if(navigator.wakeLock){
  const control=add(actions,'Keep screen awake',async()=>{
   if(!waitingHere())return
   if(waitLock||waitAwake){releaseWaitLock(true);paintAwake();return}
   waitAwake=true
   await syncWaitLock()
   if(!waitLock&&control.isConnected&&waitingHere())control.textContent='Screen lock unavailable · Retry'
  })
  control.id='waitAwake'
  paintAwake()
 }
 for(const b of actions.children){b.type='button';b.style.cssText='flex:1 1 130px;min-height:44px;font-size:14px;padding:10px;white-space:normal'}
}
document.addEventListener('visibilitychange',()=>{
 if(appRole!=='driver')return
 if(document.hidden)releaseWaitLock()
 else if(waitingHere()){
  syncWaitLock()
  if(Date.now()-lastAccountRead>30000){
   $('alert').dataset.syncError='1'
   showReconnecting()
  }
 }
})
window.addEventListener('pagehide',()=>releaseWaitLock())
function showReconnecting(){
 $('conn').textContent='Reconnecting…'
 $('alert').textContent=''
 if(t.trip)return
 $('title').textContent='Checking availability…'
 $('detail').textContent='Waiting for a connection to confirm ride requests.'
 const status=$('card').querySelector('.shift span')
 if(status)status.textContent='○  Checking'
}
let previousPickup=0
function paint(force){
 if(!t)return
 driver=t.role==='driver'
 window.mwAndroid?.bind(t.role,token)
 const tr=t.trip,s=tr?.s||0,edit=!s&&!driver,station=driver&&!s&&!t.online
 const navigation=!!t.approved&&s>=2&&s<=4
 const layoutChanged=document.body.matches('.mw-driver-navigation,.mw-passenger-trip')!==navigation
 document.body.classList.toggle('mw-driver-navigation',navigation&&driver)
 document.body.classList.toggle('mw-passenger-trip',navigation&&!driver)
 $('app').dataset.stage=String(s)
 if(layoutChanged)requestAnimationFrame(()=>{view?.resize();if(navigation){($('rideScroll')||$('app').closest('main')).scrollTop=0;window.scrollTo(0,0)}})
 show('login',false);show('bar',true)
 if(t.alertsAvailable)window.mwAlerts?.mount(t.role,token,driver&&t.approved&&window.mwDriverHome?$('driverNotificationAnchor'):navigation&&driver?$('conn'):document.querySelector('main > header > small, #rideScroll > header > small')||$('out'),async(a,intent)=>{
 const current=token
 if(callInFlight)await callInFlight.done
 if(current!==token)return
 if(['rental','rentalListing','rentalProfile'].includes(a.kind)){
   $('sheet').close()
   return openRentals(a.kind==='rental'?'bookings':'owner',a)
 }
 if(current!==token||!await call('get',{focus:a.target})||current!==token)return
 $('sheet').close()
 if(a.kind==='security')return openSecuritySettings()
 if(['decision','account','expiry'].includes(a.kind)){
   if(!t.approved)return $('pending').scrollIntoView()
   return profilePage(sheet('Profile'))
 }
 if(a.kind==='wallet')return t.service?serviceWallet(sheet('Service credits')):walletPage(sheet('Wallet'))
 if(a.kind==='favorite')return previousDrivers()
 if(t.trip?.id===a.target){
   if(intent&&t.trip.s===1&&a.expires>Date.now())return call(intent,{id:a.target,s:1})
   if(a.kind==='message'&&t.trip.s>=2&&t.trip.s<=5)return openConversation(t.trip)
   return $('title')?.scrollIntoView({block:'center'})
 }
 const past=t.history?.find(h=>h.id===a.target||h.invoice?.lines.some(line=>line.id===a.target))
 if(past?.s===6&&!driver)return receiptPage(past)
 if(!driver)return historyPage(sheet('Your rides'))
 if(past?.s===6)return driverEarningsPage(sheet('Earnings'))
 add(sheet('Ride request'),'This request is no longer active.')
 },tr)
 else window.mwAlerts?.reset()
 $('chip').textContent=(driver?'Driver':'Passenger')+(t.name?' · '+t.name:'')+(driver&&t.vehicle!=null?' · '+vehicles[t.vehicle]:'')

 show('pending',!t.register&&!t.approved);show('app',!!t.approved)
 if(!t.approved){clearNearbyDrivers();if(pickup||driver)resetPickup();clearSafety();view?.guide(null);view?.track(null);clearChat();$('sheet').close();verificationPanel();return}
 $('pending').replaceChildren()
 window.mwSecurity?.syncEmailReminderBanner?.(t,()=>openSecuritySettings())
 const banner=$('verified'),vehicle=driver?t.check?.vehicle:tr?.vehicleCard
 banner.replaceChildren();banner.hidden=!vehicle
 if(vehicle){
  banner.append((driver?'Your vehicle · ':'Match this vehicle · ')+vehicle.number)
  add(banner,cardName(vehicle))
  if(driver){
   add(banner,t.check.state==='approved'?'Driver approved':'Verification required after your trip.')
   if(t.check.bodyNumber && t.check.plateNumber)add(banner,'Body number · '+t.check.bodyNumber)
   if(t.check.requested)
     add(banner,'Verification requested. Go offline to update your details.')
   if(station){
    vehiclePicture(banner,t.photoTag)
    add(banner,t.photoTag?'Manage vehicle photo':'Add vehicle photo',editExterior)
   }
   if(station)add(banner,t.check.privateReview||t.publicReview?'Update documents or vehicle':t.check.draft?'Resume application':'Change vehicle',()=>{
     show('app',false);show('pending',true)
     if(t.check.privateReview||t.publicReview)driverReviewForm($('pending'),t.check,t.vehicle)
     else verificationPanel()
     scrollTo(0,0)
   })
  }
 }
 if(!view&&window.L)view=streets($('map'),p=>{if(driver&&!driverOffline())return;stamp++;manualPickup(p);if(driver){cancelDriverLocationRead();driverGpsMessage='';manualMatching=true;$('zone').value='-1'}paint(false)},mapNotice,{passenger:!driver,onDestPin:p=>{stamp++;destDraft=p;paint(false)},mapProvider:t?.mapProvider||'openfreemap',mapArchive:t?.mapArchive,mapStyleUrl:t?.mapStyleUrl,trafficOverlay:t?.trafficOverlay===true,mapResource:(id,resource,signal)=>scheduleTile(signal,async()=>{
  if(!token||(id===null?!t?.previewMap||t.trip?.s>=2:t?.trip?.id!==id))throw Error('Trip ended')
  const response=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
   body:JSON.stringify(forApp({op:id===null?'previewMap':'navigationMap',id,resource})),signal,cache:'no-store'})
  if(!response.ok)throw Error('Map unavailable '+response.status)
  return response
 },resource.includes('/traffic/')),onStartNavigation:startLiveNavigation,startIncludesRoutingConsent:true,requestRoute:driver?requestRouting:undefined,selectRoute:driver?selectRoutingAlternative:undefined})
 const pending=driver&&s===1
 const a=driver&&!s?+$('zone').value:edit?+$('a').value:tr.a
 const b=s?tr.b:+$('b').value
 const pin=s?(tr.pin||tr.pickupPos):driver?driverOfflinePoint():draft
 const dPin=s?(tr.destPin||tr.destPos||null):destDraft
 $('title').textContent=(!s?driver?t.online?(t.coveragePaused?'Online · Matching paused':t.matchingReady===false?'Online · Waiting for GPS':'Ready for rides'):'You’re offline':'Where to?':s===1?driver?'New request':'Finding a driver':s===2?'Ride accepted':s===3?'At pickup':s===4?'On trip':'Confirm payment')
 show('base',station);show('form',edit);show('cars',edit)
 const waiting=driver&&!s&&t.online
 if(waiting&&!t.coveragePaused){
   const ready=t.availableUntil>Date.now()
   const live=t.matchingReady&&t.matchingSource==='gps'&&t.matchingAt>Date.now()-30000
   $('title').textContent=live?'Online · Live GPS':ready?'Online · Background availability':t.matchingReady&&t.matchingSource!=='gps'?'Online · Fixed location':'Matching paused · Check location'
 }
 const missingWaitingPoint=waiting&&!inside(t.matchingPoint)
 const displayMap=!!view&&!pending
 show('map',displayMap);show('tools',displayMap);show('gps',station||edit);show('clear',station||edit)
 if($('mapStage'))show('mapStage',displayMap)
 safetyControls(tr,displayMap)
 view?.guide(displayMap&&navigation?tr:null,!!(displayMap&&s<=1&&t.previewMap),{trafficOverlay:t?.trafficOverlay===true})
 if(displayMap)view.show(a,station||waiting?null:b,waiting?t.matchingPoint:pin,station||edit,force,station||waiting?null:dPin,missingWaitingPoint?{selected:false}:station?{fix:manualMatching?null:driverGpsFix,selected:!!pin}:edit&&pickup?{fix:pickup.position,selected:pickup.mode==='manual'||!!draft}:null)
 syncNearbyDrivers()
 $('app').dataset.waiting=String(waiting)
 if(driver&& !s){
   $('base').before($('title'),$('card'),$('go'))
   $('cancel').after($('verified'))
 }else if(driver){
   $('base').before($('verified'))
   $('cars').before($('card'),$('title'))
 }
 if(driver){
  $('app').dataset.stage=s
  const next=s>=2&&s<=4?$('tracking'):$('cancel')
  if(s&&$('go').nextElementSibling!==next)next.before($('go'))
 }
 note(pending?'Pickup details appear after acceptance.':station?(driverGpsMessage||'Go online uses your current GPS location. A fixed waiting point is optional.'):waiting?(t.coveragePaused?'Matching is paused in this barangay.':t.availableUntil>Date.now()?'Background availability until '+new Date(t.availableUntil).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+' · Last confirmed location while GPS is paused.':t.matchingSource==='gps'?(t.matchingReady?'GPS accuracy ±'+t.matchingAccuracy+' m · Confirm your location to start one-hour availability.':'Allow location access to resume ride offers automatically.'):'A · Fixed matching location · Does not follow movement.'):edit?(pickupProblem()||(!navigator.onLine?'Offline · Reconnect before booking.':'')||pickupNotice||'A · Pickup   B · Destination'):'A · Pickup   B · Destination')
 if($('a').options[$('a').selectedIndex])$('a').options[$('a').selectedIndex].text=draft?pickupLabel():places[+$('a').value]
 if(previousPickup!==$('a').selectedIndex&&$('a').options[previousPickup]){$('a').options[previousPickup].text=places[+$('a').options[previousPickup].value];previousPickup=$('a').selectedIndex}
 globalThis.refreshPlaceFields?.()
 $('swap').disabled=!!pickupProblem()||!!draft||!!destDraft
 $('cars').innerHTML=vehicles.map((x,i)=>'<button aria-pressed="'+(v===i)+'" class="'+(v===i?'on':'')+'"><img alt="" src="'+artwork[i]+'">'+x+'</button>').join('')
 Array.from($('cars').children).forEach((el,i)=>{el.disabled=i!==0&&+$('n').value>seatLimit[i];el.onclick=()=>{v=i;capacity();paint(true)}})

 const fromCoord=pin||stops[a]
 const toCoord=dPin||stops[b]
 const q=driver&&!s?{}:s?tr:(pin||dPin)?customFare(fromCoord,dPin?toCoord:b,v,+$('n').value):quote(a,b,v,+$('n').value)
 const official=edit&&t.tariffVehicles?.includes(v)
 $('quote').textContent=official?'Check fare':edit||s?'₱'+q.fare:''
 $('estimate').textContent=official?'Road distance · Approved tariff':edit||s?q.minutes+' min · '+(q.tariff?'Approved test fare':'Test estimate'):''
 const pickupName=tr?(tr.pickupLabel||(tr.custom?'Custom pickup':places[a])):places[a]
 const destName=tr?(tr.destLabel||(tr.destPin?'Custom destination':places[b])):places[b]
 $('detail').textContent=edit?'':station?'Current location (GPS) is the default. Choose a fixed waiting point only if you are there.':!s?(t.coveragePaused?'Move to an active barangay to receive requests.':t.matchingReady===false?'Matching resumes with a fresh location.':'Passenger browsing is private. '+(t.availableUntil>Date.now()?'Go offline before moving without live GPS.':'Enable phone notifications in the bell for background requests.')):(pending?tr.km+' km to pickup':pickupName)+' → '+destName+' · '+vehicles[tr.v]+' · '+tr.n+' pax'+(tr.partner?' · '+(driver?'Passenger ':'Driver ')+tr.partner:'')+(tr.pickupNote&&s>=2&&s<=3?' · Note: '+tr.pickupNote:'')+(s===1&&!driver?(tr.groupId?' · Waiting for all cars.':tr.favorite?' · Waiting up to 30 seconds.':tr.search?' · Searching up to 2 minutes.':' · Request expires after 10 minutes.'):'')
 const button=driver?['Go online','Accept ride','Arrive at pickup','Start trip','Finish trip','Waiting for passenger']:['Find a ride','Searching nearby…','Driver on the way','Driver has arrived','Trip in progress','Confirm sample cash']
 if(t.controlledBooking){
  if(driver){button[1]='Accept test ride';button[4]='Finish test ride'}
  else button[0]='Find a test ride'
  $('detail').textContent+=' · Test ride only. No payment.'
 }
 $('go').hidden=false; $('go').textContent=driver&&!s&&t.online?'Go offline':button[s]
 $('go').disabled=driver?s===5||matchingStarting:s===0?!!pickupProblem()||!navigator.onLine||(!pin&&!dPin&&a===b):s!==5
 show('cancel',s>0&&s<=3);$('cancel').textContent=pending?'Decline offer':'Cancel ride'
 paymentPanel(edit,tr)
 renderExtras(s,edit,tr)
 if(driver&&t.online&&$('alert').dataset.syncError)showReconnecting()
 tripActions(s,tr)
 if(appRole==="passenger"){
  passengerHome(edit,q,a,b,pin)
  if(edit&&pickup.mode==='idle')queueMicrotask(()=>{if(pickup.mode==='idle')refreshPickup()})
 }
 dispatchPanel(tr,edit)
 const completed=t.history.filter(x=>x.s===6)
 $('total').textContent=completed.length+ (t.controlledBooking?' test rides · Simulated ₱':' settled · ₱')+completed.reduce((sum,h)=>sum+h.fare,0)
 $('history').innerHTML=t.history.map(h=>'<p>'+(h.pickupLabel||(h.custom?'Custom pickup':places[h.a]))+' → '+(h.destLabel||places[h.b])+' · '+(h.s===6?'₱'+h.fare:'Cancelled or expired')+'</p>').join('')||'<p>No trips yet.</p>'
 window.mwAppearance?.map(view)
 if(!driver)window.mwCommercialHome?.render(t,{view})
 if(driver){
  updateDriverLocationControls()
  window.mwDriverHome?.render(t,{view,...driverLocationContext()})
  if(station)queueMicrotask(previewDriverLocation)
 }
}
async function requestRouting(payload,{signal}={}){
 const session=token,ride=t?.trip
 if(!driver||!ride||ride.id!==payload.id||ride.s!==payload.s||document.hidden)throw Error('Trip changed')
 // Guidance follows local GPS immediately, while ordinary passenger uploads
 // are paced. Flush that fix first so rerouting cannot use the previous road.
 const live=sharing
 if(live?.started&&live.id===ride.id){
  const sent=await stream(live,true)
  if(sharing!==live||signal?.aborted||document.hidden||token!==session||t?.trip?.id!==payload.id||t?.trip?.s!==payload.s)throw Error('Trip changed')
  // No provider has been called yet. Brief GPS upload failures need a short
  // location retry, not the routing provider's exponential failure backoff.
  if(!sent)return {routing:{status:'waiting',reason:'fresh-gps-required',retryAfterMs:2000}}
 }
 const response=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session},body:JSON.stringify({...payload,role:'driver'}),signal})
 if(!response.ok||response.redirected||!response.headers.get('content-type')?.includes('application/json'))throw Error('Routing unavailable')
 const result=await response.json()
 if(token!==session||t?.trip?.id!==payload.id||t?.trip?.s!==payload.s)throw Error('Trip changed')
 // The shared snapshot is returned to the map. Account polls remain the
 // authority for ride state; a routing response must never replace it.
 return result
}
async function selectRoutingAlternative(payload,{signal}={}){
 const session=token,ride=t?.trip
 if(!driver||!ride||ride.id!==payload.id||ride.s!==payload.s||document.hidden)throw Error('Trip changed')
 const response=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session},body:JSON.stringify({op:'selectRoute',role:'driver',id:payload.id,s:payload.s,index:payload.index}),signal})
 if(!response.ok||response.redirected||!response.headers.get('content-type')?.includes('application/json'))throw Error('Route switch unavailable')
 const result=await response.json()
 if(token!==session||t?.trip?.id!==payload.id||t?.trip?.s!==payload.s)throw Error('Trip changed')
 return result
}
let lastAccountRead=0
let lastInteraction=Date.now(),lastSync=0,syncFailures=0
for(const event of ['pointerdown','keydown'])document.addEventListener(event,()=>{lastInteraction=Date.now()},{passive:true})
function syncDelay(state,idle,failures,pushReady=false){
 if(!state&&failures)return Math.min(60000,5000*2**Math.min(4,failures-1))
 if(state?.trip&&[2,3,4].includes(state.trip.s))return 3000
 const active=state?.trip||state?.online||!state?.approved
 if(active)return pushReady&&!state?.trip?(state?.online&&state?.matchingSource==='gps'?15000:20000):5000
 if(idle>=180000)return 60000
 return Math.min(60000,(idle>=60000?30000:10000)*2**Math.min(3,failures))
}
let callInFlight=null,cancelPending=null
// Release the resource watchdog once the portal is wired. Session verification
// has a separate deadline and must never reload the document or replay a write.
let restoreTimer,restoreHint
function restoreStatus(error=''){
 const screen=$('mwBoot')
 if(!screen||!token||t)return
 screen.dataset.ready=error?'recovery':'checking'
 const retry=screen.querySelector('a')
 let login=screen.querySelector('.mw-signin')
 if(!login){
  login=document.createElement('a')
  login.className='mw-signin'
  login.href=location.pathname+'?login=1'
  login.textContent='Sign in instead'
  screen.append(login)
  retry.addEventListener('click',event=>{
   event.preventDefault()
   event.stopImmediatePropagation()
   if(!busy&&token&&!t)refreshSession()
  },true)
 }
 clearTimeout(restoreHint)
 screen.querySelector('span').textContent=error||'Opening MatiWheels…'
 retry.hidden=!error
 retry.textContent='Try again'
 login.hidden=!error
 if(!error)restoreHint=setTimeout(()=>{
  if(!screen.isConnected||t||!token)return
  screen.querySelector('span').textContent='Checking your saved sign-in is taking longer than usual.'
  login.hidden=false
 },4000)
}
function completeStartup(){
 clearTimeout(restoreTimer);clearTimeout(restoreHint)
 window.mwAppResourcesReady=true
 $('mwBoot')?.remove()
 window.mwBootComplete?.()
}
function expirePortalSession(){
 clearNearbyDrivers()
 releaseWaitLock(true)
 window.mwAlerts?.reset()
 clearSafety()
 stopMatchingWatch();if(typeof resetDiscovery==='function')resetDiscovery()
 clearChat()
 for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()
 $('body').replaceChildren()
 saved=[];method='Cash';stopSharing();forgetSession()
 token='';t=null;resetPickup();storedTag='';storedJPEG=''
 show('app',false);show('login',true);show('bar',false);show('pending',false)
 $('pending').replaceChildren();editingApplication=false;view?.guide(null);view?.track(null)
 document.body.classList.remove('intro','mw-driver-navigation','mw-passenger-trip')
 if($('welcome'))$('welcome').hidden=true
 $('alert').textContent=''
 delete $('alert').dataset.syncError
 setMode('signin');$('authError').textContent='Your session ended. Please sign in again.'
 completeStartup()
}
function syncShift(){
 if(!driver||!token||document.hidden)return
 const on=t?.online&&!t.trip&&t.matchingSource==='gps'&&window.mwAlerts?.ready?.(token)
 const op=on?'shiftOn':'shiftOff'
 if(window.mwAndroid?.shifts)window.mwAndroid.send(op,'driver',token).catch(()=>{})
 window.mwIOS?.shift(op,token)
}
async function call(op,extra={}){
 if(driver&&op==='accept'&&t?.trip?.confirmLocation){
   if((busy&&callInFlight?.op!=='get')||document.hidden)return
   const owner=token
   const fix=await new Promise(resolve=>{
     if(!navigator.geolocation)return resolve(null)
     navigator.geolocation.getCurrentPosition(p=>resolve(matchingSampleFrom(p)),()=>resolve(null),{enableHighAccuracy:true,timeout:9000,maximumAge:0})
   })
   if(owner!==token||extra.id!==t?.trip?.id||extra.s!==t.trip.s||document.hidden)return
   if(fix)extra={...extra,matchingFix:fix}
   else if(t.matchingSource==='manual'&&inside(t.matchingPoint)){
    const where=readablePinAddress(t.matchingPoint)||'your selected waiting point'
    if(!confirm('Are you still at '+where+'? Confirm your current location before accepting this request.')){
     $('alert').textContent='Location not confirmed. You can decline this request.';return
    }
    extra={...extra,confirmWaitingPoint:t.matchingPoint.slice()}
   }else{$('alert').textContent='Allow precise location to accept this request.';return}
 }
 // A location check can span several polls. Resolve the current read only
 // after GPS is ready, then validate the exact ride before sending once.
 if(driver&&(op==='accept'||op==='advance')){
  const session=token,pending=callInFlight
  if(pending?.op==='get'){
   pending.intentWaiting=true
   const timer=setTimeout(()=>pending.yieldToRide?.(),300)
   try{await pending.done}finally{clearTimeout(timer)}
  }
  if(!session||session!==token||!driver||document.hidden||
     extra.id!==t?.trip?.id||extra.s!==t.trip.s)return
 }
 // A foreground user action takes precedence over a disposable account read.
 // Validate the exact session/ride after yielding. Never retry a mutation.
 if(['online','offline','request','offerPayment','confirmPayment','cancel','skip'].includes(op)&&callInFlight?.op==='get'){
  const session=token,ride=t?.trip?.id,stage=t?.trip?.s,availability=t?.online
  const pending=callInFlight
  pending.intentWaiting=true
  const timer=setTimeout(()=>pending.yieldToRide?.(),300)
  try{await pending.done}finally{clearTimeout(timer)}
  if(!session||token!==session||document.hidden||ride!==t?.trip?.id||stage!==t?.trip?.s||availability!==t?.online){
   if(session===token)$('feedback').textContent='Your ride or availability changed. Review the current status and try again.'
   return
  }
 }
 const background=op==='get'&&!!t&&!extra.focus
 if(driver&&!document.hidden&&(op==='get'||op==='online')){
   extra={...extra,foreground:true,push:window.mwAlerts?.ready?.(token)}
 }
 // Only restore or recent foreground interaction can renew a trusted login.
 if(op==='get'&&!document.hidden&&token.startsWith('mwp.')&&(!t||Date.now()-lastInteraction<60000))
   extra={...extra,renewTrusted:true}
 if(op==='get')extra={...(driver?{locationCount:places.length}:{}),...(t?.trip?.invoice&&t.trip.s<5?{focus:t.trip.id}:{}),...extra,...matchingFields()}
 if(busy){if(op!=='get')$('alert').textContent='Syncing. Please tap again.';return}
 busy=true
 lastSync=Date.now()
 let finishCall
 const requestToken=token
 const currentCall={op,done:new Promise(resolve=>{finishCall=resolve})}
 callInFlight=currentCall
 let readDeadline
 try{
 const restoring=op==='get'&&!t&&!!$('mwBoot')
 const abort=restoring||background?new AbortController():null
 if(background){
  readDeadline=setTimeout(()=>abort.abort(),12000)
  currentCall.yieldToRide=()=>{
   currentCall.superseded=true
   abort.abort()
  }
 }
 if(restoring){
  clearTimeout(restoreTimer)
  restoreStatus()
  restoreTimer=setTimeout(()=>abort.abort(),12000)
 }
 const send=()=>fetch('/api/pilot',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+requestToken},body:JSON.stringify(forApp({op,...extra})),signal:abort?.signal??AbortSignal.timeout(12000)})
 let r=await send()
 let data=await r.json()
 if(currentCall.superseded)return
 // Give the browser cookie jar one chance to finish restoring. Never
 // replay a write, or retry a server-confirmed revocation.
 if(op==='get'&&!t&&r.status===401&&data?.code==='missing_cookie'&&requestToken.startsWith('mwp.')){
   await new Promise(resolve=>setTimeout(resolve,750))
   if(requestToken!==token)return
   r=await send()
   data=await r.json()
 }
 if(requestToken!==token)return
 if(!r.ok){if(r.status===401){expirePortalSession();return}throw Error(data.error||'Try again')}
 // A restored portal may only render a state for its own authenticated role.
 if(op==='get'&&appRole&&data?.role!==appRole){expirePortalSession();throw Error('Session could not be verified. Please sign in again.')}
 if(op==='get'){lastAccountRead=Date.now();completeStartup()}
 syncFailures=0
 if(op==='logout')return
 if(op!=='get'||!t)$('alert').textContent=''
 if(appRole==='passenger')$('conn').hidden=true
 $('conn').textContent='Connected'
 const recovered=$('alert').dataset.syncError==='1'&&data.role==='driver'
 if(recovered){$('alert').textContent='';delete $('alert').dataset.syncError}
 portalSessions.tab.setItem(sessionName,token)
 if(!portalSessions.read(appRole))portalSessions.put(appRole,token)
 if(op==='get'&&!t&&!document.hidden)portalSessions.activate(appRole)
 if(recovered||JSON.stringify(t)!==JSON.stringify(data)){
   const ended=!driver&&op==='get'&&t?.trip?.s===1&&!data.trip&&(t.trip.search||t.trip.favorite)?t.trip:null
   if(t?.trip?.id!==data.trip?.id||op==='online'||op==='offline'||data.role==='driver'&&(t?.online!==data.online||t?.approved!==data.approved)){resetPickup()}
   $('feedback').textContent=t?.trip&&!data.trip?(data.history[0]?.s===6?data.history[0].testRide?'Test ride complete. No payment due.':'Trip settled.':t.trip.favorite&&!driver?'Favorite request ended. Choose another favorite or find a nearby ride.':'No active ride.'):''
   const completedRide=!driver&&t?.trip&&!data.trip&&data.history?.find(h=>h.s===6&&h.id===t.trip.id)
   t=data;paint();refreshLive()
   if(rentalIntent&&!rentalOpened&&!t.trip){rentalOpened=true;openRentals(rentalIntent==='owner'?'owner':'browse')}
   if(completedRide)window.mwTripComplete?.(completedRide)
   if(ended){
    $('feedback').replaceChildren()
    const prompt=ended.favorite?'Your favorite driver did not accept. Review this trip and find another driver?':'Search ended. Review the fare and continue searching?'
    const again=add($('feedback'),prompt,()=>{
     if(token!==requestToken||t?.trip)return
     $('a').value=ended.a;$('b').value=ended.b;v=ended.v
     capacity();$('n').value=ended.n
     manualPickup(ended.pin||null);destDraft=ended.destPin||null
     pickupNoteValue=ended.pickupNote||'';$('pickupNote').value=pickupNoteValue
     paint(true);openChoice(v)
    })
    again.type='button'
   }
 }
 if(op==='get'&&window.mwSecurity?.openPostSignupVerifyModal){
   let stashed=null
   try{const raw=sessionStorage.getItem('mwPendingEmailVerify');if(raw){sessionStorage.removeItem('mwPendingEmailVerify');stashed=JSON.parse(raw)}}catch{}
   if(stashed?.required&&t?.emailStatus!=='verified'){
     window.mwSecurity.openPostSignupVerifyModal(stashed,token,appRole,()=>call('get'))
   }
 }
 if(op==='get'&&t&&typeof openSecuritySettings==='function'){
   const params=new URLSearchParams(location.search)
   let wantsDelete=params.get('delete-account')==='1'
   try{if(sessionStorage.getItem('mwOpenDeleteAccount')==='1'){wantsDelete=true;sessionStorage.removeItem('mwOpenDeleteAccount')}}catch{}
   if(wantsDelete){
     if(params.has('delete-account')){
       params.delete('delete-account')
       const qs=params.toString()
       try{history.replaceState(null,'',location.pathname+(qs?'?'+qs:''))}catch{}
     }
     openSecuritySettings({focusSection:'delete-account'})
   }
 }
 syncMatchingWatch()
 syncShift()
 if(driver)syncWaitLock()
 return true
 }catch(e){
  if(currentCall.superseded||requestToken!==token)return
  if(op==='get'&&token===requestToken){syncFailures++;lastSync=Date.now()}
  if(op==='get'&&token===requestToken&&token&&!t&&$('mwBoot')){
   clearTimeout(restoreTimer)
   const offline=navigator.onLine===false
   restoreStatus(offline?'You’re offline. We’ll reconnect when you’re back online.':
    'We couldn’t verify your saved sign-in. Check your connection or sign in again.')
   if(!offline&&syncFailures===1)restoreTimer=setTimeout(refreshSession,2000)
  }
  $('alert').textContent=e.message;$('conn').hidden=false;$('conn').textContent='Retrying…'
  if(t?.role==='driver'&&t.online&&op==='get'&&requestToken===token){
    $('alert').dataset.syncError='1'
    showReconnecting()
  }
 }finally{
  clearTimeout(readDeadline)
  if(callInFlight===currentCall){callInFlight=null;busy=false}
  finishCall()
 }
}
let passengerReady=appRole!=='passenger'
let mode='signin'
if(appRole)$('accountRole').value=appRole
const roleChoice=()=>$('accountRole').value
const proofKey='mwModeProof'
function openMode(data){
 const role=data.role
 if(!['driver','passenger'].includes(role)||!data.token)throw Error('Please sign in again.')
 for(const r of ['driver','passenger'])portalSessions.tab.removeItem('mwPilot:'+r)
 portalSessions.tab.removeItem(proofKey)
 if(data.proof)portalSessions.tab.setItem(proofKey,data.proof)
 if(token)portalSessions.remove(appRole,token)
 portalSessions.put(role,data.token)
 portalSessions.activate(role)
 portalSessions.tab.setItem('mwPilot:'+role,data.token)
 if(role!==appRole){
   stopMatchingWatch();stopSharing();token='';t=null
   location.replace((role==='passenger'?'/':'/driver/')+(location.hash.startsWith('#alert=')?location.hash:rentalIntent?'?rentals='+encodeURIComponent(rentalIntent):''))
   return true
 }
 if(explicitLogin)history.replaceState(null,"",location.pathname+location.hash)
 token=data.token
 return false
}
function chooseMode(){
 return new Promise(resolve=>{
  const box=document.createElement('dialog')
  box.className='modePicker'
  box.innerHTML='<h2>How are you travelling?</h2><p>Both profiles are available.</p><form method="dialog"><button value="passenger">I want to ride</button><button value="driver">I want to drive</button><button value="">Cancel</button></form>'
  document.body.append(box)
  box.onclose=()=>{box.remove();resolve(box.returnValue)}
  box.showModal()
 })
}
function modeControl(body){
 const target=driver?'Passenger':'Driver'
 const wrap=document.createElement('div')
 wrap.className='modePicker'
 body.append(wrap)
 const otherRole=target.toLowerCase()
 const separate=document.createElement('a')
 separate.href=(driver?'/':'/driver/')+'?login=1&profile='+otherRole
 separate.target='_blank'
 separate.rel='noopener noreferrer'
 separate.textContent='Sign in as '+target+' in a new tab'
 if(t.trip){
  const reason=t.trip.s===5?'Payment is pending.':t.trip.s===1?'A ride request is pending.':'A ride is in progress.'
  add(wrap,reason+' Finish it before switching here. A separate sign-in keeps the ride open.'+(driver?' Leaving this tab pauses GPS sharing.':''))
  wrap.append(separate)
  return
 }
 const proof=portalSessions.tab.getItem(proofKey)
 const button=add(wrap,'Switch to '+target,async()=>{
  if(!t)return
  if(busy){note.textContent='Syncing. Tap again in a moment.';return}
  if(t.trip){note.textContent='Finish your ride before switching.';wrap.append(separate);return}
  if(!proof&&input.hidden){
   input.hidden=false;input.focus()
   note.textContent='Verify the '+target.toLowerCase()+' profile on the same mobile number. You only need to do this once per session.'
   button.textContent='Verify and switch'
   return
  }
  busy=true;button.disabled=true
  try{
   const r=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(forApp({op:'switchMode',proof,password:input.value})),redirect:'error',signal:AbortSignal.timeout(18000)})
   const data=await r.json()
   if(!r.ok)throw Error(data.error||'Try again.')
   openMode(data)
  }catch(e){note.textContent=e.message;wrap.append(separate)}
  finally{busy=false;button.disabled=false;input.value=''}
 })
 const input=document.createElement('input')
 input.type='password';input.placeholder=target+' password';input.autocomplete='current-password';input.hidden=true;input.maxLength=128
 input.setAttribute('aria-label',input.placeholder)
 input.onkeydown=e=>{if(e.key==='Enter')button.click()}
 wrap.prepend(input)
 const note=add(wrap,driver&&t.online?'Switching takes you offline.':'')
 note.setAttribute('role','status')
}
function setMode(next){
 const create=next!=='signin',link=next==='link',isDriver=roleChoice()==='driver'
 if(mode!==next){$('pass').value=$('repeat').value=$('previous').value=$('signupEmail').value='';$('pass').type='password';$('reveal').textContent='Show'}
 mode=next
 show('registrationInfo',next==='signup');show('roleBox',create);show('displayBox',create);show('carBox',create&&isDriver);show('emailBox',next==='signup')
 show('newFields',create);show('approval',create&&isDriver);show('oldBox',link);show('linkAccount',!link)
 $('display').required=create;$('previous').required=link;$('repeat').required=create
 $('signupEmail').required=next==='signup'&&typeof document!=='undefined'&&!!document.documentElement?.dataset?.official
 $('pass').autocomplete=create?'new-password':'current-password'
 $('pass').placeholder=create?'At least 15 characters':'Enter your password'
 $('enter').textContent=link?'Link profile':create?isDriver?'Create driver account':'Create passenger account':'Sign in'
 $('switchAuth').textContent=create?'Back to sign in':'Create account'
 $('authError').textContent=''
}
$('accountRole').onchange=()=>setMode(mode)
$('switchAuth').onclick=()=>setMode(mode==='signin'?'signup':'signin')
$('linkAccount').onclick=()=>setMode('link')
$('reveal').onclick=()=>{const open=$('pass').type==='password';$('pass').type=open?'text':'password';$('reveal').textContent=open?'Hide':'Show'}
setMode('signin')
$('auth').onsubmit=async event=>{
 event.preventDefault()
 if(!passengerReady||busy)return
 const password=$('pass').value
 if(mode!=='signin'&&password!==$('repeat').value){$('authError').textContent='Passwords do not match.';return}
 busy=true
 $('authError').textContent='';$('alert').textContent=''
 for(const id of ['enter','switchAuth','linkAccount','accountRole'])$(id).disabled=true
 const payload={op:mode,role:mode==='signin'?'auto':roleChoice(),phone:$('mobile').value,password}
 if(location.protocol==='https:'){
  payload.browserSession=true
  payload.remember=mode==='signin'&&$('rememberDevice')?.checked===true
  if(payload.remember)payload.trustedDays=30
 }
 const preferred=$('signinProfile')?.querySelector('input:checked')?.value
 if(mode==='signin'&&['passenger','driver'].includes(preferred))payload.choice=preferred
 if(mode!=='signin')Object.assign(payload,{name:$('display').value,v:$('carChoice').selectedIndex})
 const signupEmail=$('signupEmail')?.value?.trim()
 if(mode==='signup'&&signupEmail)payload.email=signupEmail
 if(mode==='signup'&&payload.role==='driver')payload.registration='launch'
 if(mode==='link')payload.previous=$('previous').value.trim().toLowerCase()
 try{
  const submit=()=>fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(18000)})
  let r=await submit(),data=await r.json().catch(()=>null)
  if(r.ok&&data?.chooseMode){
    payload.choice=await chooseMode()
    if(!payload.choice)return
    r=await submit();data=await r.json().catch(()=>null)
  }
  if(!r.ok||!data?.token)throw Error(data?.error||'Sign-in unavailable. Try again.')
  if(payload.choice&&data.role!==payload.choice)throw Error('Please check the selected profile and sign in again.')
  const emailVerifyInfo=data.emailVerification
  if(emailVerifyInfo?.required){try{sessionStorage.setItem('mwPendingEmailVerify',JSON.stringify(emailVerifyInfo))}catch{}}
  if(openMode({...data,role:data.role||appRole}))return
  $('pass').value=$('repeat').value=$('previous').value=$('mobile').value=$('display').value=''
  if($('signupEmail'))$('signupEmail').value=''
  setMode('signin');busy=false;await call('get')
  if(t)window.scrollTo(0,0)
  if(emailVerifyInfo?.required&&window.mwSecurity?.openPostSignupVerifyModal){
    try{sessionStorage.removeItem('mwPendingEmailVerify')}catch{}
    window.mwSecurity.openPostSignupVerifyModal(emailVerifyInfo,token,appRole,()=>call('get'))
  }
 }catch(e){$('authError').textContent=e.message}
 finally{busy=false;for(const id of ['enter','switchAuth','linkAccount','accountRole'])$(id).disabled=false}
}
async function signOutClient(everywhere=false){
 if(busy&&callInFlight)await callInFlight.done
 if(busy||!token)return
 const label=appRole==='driver'?'Driver':'Passenger'
 if(!confirm(everywhere
  ? 'Sign out of your '+label+' account on every device, including this one?'
  : 'Sign out of Passenger and Driver in this app or browser? Driver location sharing will stop.'))return
 busy=true
 try{
  if(everywhere){
   const response=await fetch('/api/pilot',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({op:'logoutAll',role:appRole}),redirect:'error',signal:AbortSignal.timeout(12000)})
   if(!response.ok)throw Error()
  }else{
   await portalSessions.endClients(appRole,token)
  }
  logout()
 }catch{
  busy=false
  alert(everywhere?'Could not confirm sign-out on all devices. Check your connection and retry.':'Some sessions may still be active. Check your connection and retry signing out.')
 }
}
$('out').onclick=()=>signOutClient()

$('go').onclick=async()=>{
 const r=t.trip
 if(!r&&driver){if(t.online){stopMatchingWatch();call('offline')}else goOnlineGPS();return}
 if(!r&&appRole==='passenger'){if(pickupProblem())return;if(+$('n').value>6)groupQuote();else openChoice(v);return}
 if(!r){if(!draft||confirm('Share the pickup with the driver who accepts?'))call('request',{...selection(),pin:draft,method});return}
 if(r.s===1&&r.direct&&r.extra)return
 if(r.s===5){
  const prod=!!t?.productionMode&&!t.controlledBooking
  const refEl=$('paymentRefInput')
  const paymentRef=refEl?refEl.value.trim():''
  if(confirm((driver?'Confirm receipt of ':'Mark sent for ')+money(r.fare)+' via '+methodLabel(r.method)+(prod?'?':' in test mode? No money will move.')))call(driver?'confirmPayment':'offerPayment',{id:r.id,idempotencyKey:idemKey(),...(paymentRef?{paymentRef}:{})})
  return
 }
 const button=$('go')
 if(button.getAttribute('aria-busy')==='true'||cancelPending)return
 const label=button.textContent,session=token
 const progress=r.s===1?'Accepting…':r.s===4?'Finishing…':'Updating…'
 button.setAttribute('aria-busy','true')
 button.textContent=progress
 try{
  await call(r.s===1?'accept':'advance',{id:r.id,s:r.s})
 }finally{
  button.removeAttribute('aria-busy')
  if(token===session&&t?.trip?.id===r.id&&t.trip.s===r.s&&button.textContent===progress)
   button.textContent=label
 }
}
$('cancel').onclick=async()=>{
 const trip=t?.trip,session=token,role=t?.role
 if($('go').getAttribute('aria-busy')==='true'||cancelPending||!trip||![1,2,3].includes(trip.s))return
 const intent={id:trip.id,s:trip.s,op:driver&&trip.s===1?'skip':'cancel'}
 cancelPending=intent;$('cancel').disabled=true
 try{
  if(driver || !window.mwCancelRide){if(!confirm($('cancel').textContent+'?'))return}
  else if(!await window.mwCancelRide(trip))return
  // A background refresh must not consume a confirmed cancellation tap.
  // Its existing request timeout bounds this wait; mutations are never queued.
  const pending=callInFlight
  if(busy&&pending?.op==='get'){
   pending.intentWaiting=true
   const timer=setTimeout(()=>pending.yieldToRide?.(),300)
   try{await pending.done}finally{clearTimeout(timer)}
  }
  if(token!==session||t?.role!==role)return
  if(t?.trip?.id!==intent.id||t.trip.s!==intent.s){
   $('feedback').textContent='Your ride changed. Review its current status before cancelling.';return
  }
  await call(intent.op,{id:intent.id,s:intent.s})
 }finally{if(cancelPending===intent){cancelPending=null;$('cancel').disabled=false}}
}
$('zone').onchange=()=>{if(driver&&!driverOffline())return;cancelDriverLocationRead();driverGpsMessage='';draft=null;manualMatching=$('zone').value!==''&&+$('zone').value>=0;stamp++;paint(true)}
$('a').onchange=()=>{manualPickup();manualMatching=false;stamp++;paint(true)}
$('b').onchange=()=>{destDraft=null;stamp++;paint(true)}
$('clear').onclick=()=>{pickup?.reset();pickupNotice='';draft=gpsPin=destDraft=null;manualMatching=false;if(driver){resetDriverLocation();driverGpsAttempted=true}stamp++;view?.pinMode?.('a');paint(true)}
if($('manualOnline'))$('manualOnline').onclick=selectedMatching
$('fit').onclick=()=>paint(true)
$('swap').onclick=()=>{pickupNotice='';stamp++;let a=$('a').value;$('a').value=$('b').value;$('b').value=a;paint(true)}
$('gps').onclick=locatePickup
function locatePickup(){
 if(pickup)return refreshPickup()
 if(driver){if(driverOffline())readDriverLocation();return}
 const ticket=++stamp
 const failed=()=>{if(ticket===stamp)note('Location unavailable. Choose a stop or tap the map.')}
 if(!navigator.geolocation)return failed()
 note('Locating…')
 try{
  navigator.geolocation.getCurrentPosition(p=>{
   if(stamp!==ticket||t?.trip)return
   const pos=[p.coords.latitude,p.coords.longitude],accuracy=p.coords.accuracy
   if(!Number.isFinite(accuracy)||accuracy<=0||accuracy>100)return failed()
   if(view?.choose(pos,accuracy)){manualMatching=false;view.focus(pos)}
  },failed,{maximumAge:0,timeout:12000,enableHighAccuracy:true})
 }catch{failed()}
}
let sharing=null,liveTimer=0,lastPosition=null,liveMsg='',navigationWake=null
const trackingTrip=()=>t?.trip&&[2,3,4].includes(t.trip.s)?t.trip:null
function localNavigationFix(){
 const p=sharing?.started&&sharing.fix
 if(!p)return null
 const age=Date.now()-p.time
 if(!Number.isFinite(age)||age< -3000||age>24000)return null
 return {pos:p.pos,accuracy:p.accuracy,at:p.time,remaining:Math.max(1,24000-Math.max(0,age)),heading:p.heading,speed:p.speed}
}
async function keepNavigationVisible(session){
 if(!navigator.wakeLock||document.hidden)return
 try{
  const lock=await navigator.wakeLock.request('screen')
  if(sharing!==session||document.hidden||trackingTrip()?.id!==session.id){await lock.release();return}
  navigationWake=lock
  lock.addEventListener('release',()=>{if(navigationWake===lock)navigationWake=null},{once:true})
 }catch{}
}
let safetyRide, safetyDialog, askedCase, safetyButton
function clearSafety(){
 safetyDialog?.close()
 safetyDialog?.remove()
 safetyButton?.remove()
 safetyRide=safetyDialog=safetyButton=askedCase=undefined
}
function safetyControls(tr,displayMap){
 const ride=tr&&tr.s>=2&&tr.s<=5?tr:null
 if(safetyRide!==ride?.id){
  clearSafety()
  safetyRide=ride?.id
 }
 if(!safetyDialog){
  const dialog=safetyDialog=document.createElement('dialog')
  dialog.id='rideSafety'
  dialog.setAttribute('aria-label','Ride safety')
  dialog.style.cssText='margin:auto;width:min(92vw,380px);padding:20px;border:1px solid #644047;border-radius:22px;background:#20191b;color:white;overflow:auto;max-height:85dvh'
  dialog.innerHTML=`<h2>Ride safety</h2><p></p>
   <button type="button" data-send style="background:#ba233d;color:white;width:100%;min-height:48px">Send SOS to MatiWheels</button>
   <div role="status" style="margin:10px 0"></div>
   <a href="tel:911">Call 911</a>
   <button type="button" data-safe>I'm safe</button>
   <button type="button" data-share>Share trip with a contact</button>
   <button type="button" data-close>Close</button>`
  document.body.append(dialog)
  const button=safetyButton=document.createElement('button')
  button.type='button'
  button.id='safetyShield'
  button.setAttribute('aria-haspopup','dialog')
  button.setAttribute('aria-controls',dialog.id)
  button.innerHTML=`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 3.5 5.5v5.1c0 5.4 3.7 9.3 8.5 11.4 4.8-2.1 8.5-6 8.5-11.4V5.5Z"/><path d="M12 8v7m-3.5-3.5h7"/></svg><span>SOS</span>`
  button.title='Ride safety and emergency calling'
  button.onclick=()=>dialog.showModal()
  dialog.querySelector('[data-close]').onclick=()=>dialog.close()
  const status=dialog.querySelector('[role=status]')
  const send=dialog.querySelector('[data-send]'),safe=dialog.querySelector('[data-safe]')
  async function submit(op){
   if(!ride||t?.trip?.id!==ride.id)return
   send.disabled=safe.disabled=true
   status.textContent='Sending…'
   try{
    const result=await fleetAPI(op,{id:ride.id,caseId:t.trip.safety?.caseId})
    if(result.received!==true)throw Error()
    status.textContent=op==='sos'?'Server received your SOS. Staff response is not guaranteed. Call 911 for immediate help.':'Check-in received.'
    safe.hidden=true
    call('get')
   }catch{
    status.textContent='Delivery unconfirmed. Retry or call 911 now if in danger.'
   }finally{send.disabled=safe.disabled=false}
  }
  send.onclick=()=>submit('sos')
  safe.onclick=()=>submit('safe')
  const share=dialog.querySelector('[data-share]')
  share.hidden=!ride||!navigator.share
  send.hidden=!ride
  share.onclick=async()=>{
   if(!ride||t?.trip?.id!==ride.id)return
   const pos=t.trip.live?.pos
   try{await navigator.share({text:'Please check on me. MatiWheels ride '+ride.id+(pos?' · Last reported vehicle position '+pos.join(', '):'')})}
   catch(e){if(e.name!=='AbortError')status.textContent='Sharing unavailable. Contact someone directly.'}
  }
 }
 // Keep the button outside Leaflet so a tap cannot change the pickup pin.
 const dashboardSafety=driver&&!ride&&!t?.online&&$('driverStatusRow')
 const host=dashboardSafety||(displayMap?$('mapStage'):$('app'))
 if(safetyButton.parentElement!==host)host.append(safetyButton)
 const info=ride?.safety
 const label=info?.caseId?'Check in · SOS':info?.sos?'SOS sent':'SOS'
 safetyButton.setAttribute('aria-label',label)
 safetyButton.querySelector('span').textContent=info?.caseId?'Check in':info?.sos?'Sent':'SOS'
 if(!ride){
  safetyDialog.querySelector('h2').textContent='Emergency help'
  safetyDialog.querySelector('p').textContent='You can call 911 without a booking. Once a driver accepts the ride, you can also send an SOS to MatiWheels.'
  safetyDialog.querySelector('[data-safe]').hidden=true
  return
 }
 safetyDialog.querySelector('h2').textContent=info?.caseId?'Are you safe?':'Ride safety'
 safetyDialog.querySelector('p').textContent=(info?.caseId?info.reason+' detected. If you do not respond within a minute of detection, staff will see a review request. ':info?.sos?info.sos+'. ':info?.review?'Flagged for review. ':'')+'SOS sends your ride ID to the MatiWheels team. It does not call emergency services.'
 safetyDialog.querySelector('[data-safe]').hidden=!info?.caseId
 if(info?.caseId && askedCase!==info.caseId && !safetyDialog.open){
  askedCase=info.caseId
  safetyDialog.showModal()
 }
}

function renderLive(){
 const r=trackingTrip()
 show('tracking',!!r)
 if(!r){view?.track(null);lastPosition=null;clearTimeout(liveTimer);return}
 const f=driver?(sharing?.started?localNavigationFix():null):r.live?.at===lastPosition?r.live:null
 show('startGps',driver);show('centerCar',!!f)
 $('startGps').textContent=sharing?'Stop sharing':'Share live GPS'
 $('liveStatus').textContent=(driver&&sharing&&liveMsg?liveMsg:f?'● Live GPS · ±'+Math.round(f.accuracy)+' m':driver?(liveMsg||'Start navigation to share live GPS.'):
   r.gpsState==='weak'?'Driver location is too imprecise · Waiting for better GPS…':
   r.gpsState==='acquiring'?'Driver started sharing · Getting a GPS fix…':
   r.gpsState?'GPS update delayed · Waiting for a fresh location…':'No live location · Ask the driver to tap Share live GPS')
}
function refreshLive(){
 const r=trackingTrip()
 if(sharing&&r?.id!==sharing.id)stopSharing()
 if(!r)liveMsg=''
 const f=!r?null:driver?(sharing?.started?localNavigationFix():null):r.live
 if(f){
  if(lastPosition!==f.at){
   lastPosition=f.at;view?.track(f,r.v)
   clearTimeout(liveTimer);liveTimer=setTimeout(()=>{lastPosition=null;view?.track(null);if(t?.trip?.live?.at===f.at)t.trip.live=null;renderLive()},f.remaining)
  }
 }else{clearTimeout(liveTimer);lastPosition=null;view?.track(null)}
 renderLive()
}
async function sendLive(session,op,details={}){
 const resp=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.token},body:JSON.stringify(forApp({op,id:session.id,sid:session.sid,...details})),keepalive:op==='liveStop',signal:AbortSignal.timeout(10000)})
 if(!resp.ok||resp.redirected||!resp.headers.get('content-type')?.includes('application/json'))
  throw Object.assign(Error('GPS unavailable'),{status:resp.status})
 return resp.json()
}
function stopSharing(message=''){
 const s=sharing;sharing=null;liveMsg=message
 if(navigationWake){navigationWake.release().catch(()=>{});navigationWake=null}
 if(s){
  s.release?.()
  if(s.watch!=null)navigator.geolocation.clearWatch(s.watch)
  clearInterval(s.timer)
  if(s.native)window.mwAndroid.send('stop','driver',s.token,s.id).catch(()=>{})
  else sendLive(s,'liveStop').catch(()=>{})
  if(t?.trip)t.trip.live=null
  view?.track(null);lastPosition=null
 }
 renderLive()
 if(message)$('liveStatus').textContent=message
}
// Some phones omit speed even in motion. Use displacement only for
// upload scheduling, never as a replacement GPS position or speed reading.
function movingFix(p,previous){
 if(Number.isFinite(p.speed)&&p.speed>=1.5)return true
 if(!previous||p.accuracy>35||previous.accuracy>35)return false
 const metres=Math.hypot((p.pos[0]-previous.pos[0])*111000,(p.pos[1]-previous.pos[1])*110400)
 return metres>=Math.max(6,p.accuracy,previous.accuracy)
}
function needsNavigationFix(s,now){
 if(s.pending||now-s.requested<3000)return false
 if(!s.fix||now-s.fix.time>=3000)return true
 // Some browsers keep emitting an old coordinate with a new timestamp.
 return s.fix.speed!==0&&now-s.changedAt>=3000
}
function holdStationary(s,p,now){
 if(!s.delivered||s.weakReported||now-s.sent>=15000||p.speed>1||p.accuracy<s.delivered.accuracy*.6)return false
 const [lat,lon]=s.delivered.pos
 return Math.hypot((p.pos[0]-lat)*111000,(p.pos[1]-lon)*110400)<5
}
async function stream(s,force=false){
 if(s!==sharing||!s.started)return false
 if(s.native){
  const target=s.fix?.time
  if(!target||Date.now()-target>24000)return false
  for(let i=0;i<8&&sharing===s;i++){
   const state=await window.mwAndroid.send(i?'fix':'flush','driver',s.token,s.id).catch(()=>null)
   if(!state?.active)return false
   if(state.sent>=target)return true
   await new Promise(resolve=>setTimeout(resolve,250))
  }
  return false
 }
 if(s.uploadPromise){
  await s.uploadPromise
  return force?stream(s,true):false
 }
 const p=s.fix
 if(force&&p?.accuracy>35)return false
 if(!p||Date.now()-p.time>24000)return false
 if(p.time<=s.sent)return true
 const moving=movingFix(p,s.delivered)
 // Send precise moving fixes sooner. Keep weak and stationary fixes throttled.
 const cadence=moving?(p.accuracy<=15?2000:3000):8000
 const improved=p.accuracy<=35&&s.delivered?.accuracy>35
 if(!force&&!improved&&(Date.now()-s.last<cadence||holdStationary(s,p,Date.now())))return false
 s.sending=true;s.last=Date.now()
 s.uploadPromise=(async()=>{try{
  const ack=await sendLive(s,'liveFix',{pos:p.pos,time:p.time,accuracy:p.accuracy})
  if(ack?.acceptedAt!=null&&ack.acceptedAt!==p.time)throw Error('GPS upload was not confirmed')
  if(sharing!==s)return
  s.delivered=p;s.sent=p.time;s.weakReported=false
  if(s.fix)liveMsg='Sharing GPS · '+(typeof gpsQualityLabel==='function'?gpsQualityLabel(s.fix.accuracy):'±'+Math.round(s.fix.accuracy)+' m')
  renderLive()
  return Date.now()-p.time<=24000
 }catch(e){
  if(s!==sharing)return
  if(e.status===409){
   // A ride-stage update can race a fix. Check ownership before retrying.
   try{
    await sendLive(s,'liveCheck')
    if(sharing===s){liveMsg='GPS delayed · Retrying…';renderLive()}
   }catch(check){
    if(sharing===s&&[401,403,409].includes(check.status))stopSharing('Sharing ended. Tap Share live GPS to restart.')
   }
  }else if([401,403].includes(e.status))stopSharing('Sharing ended. Sign in again.')
  else{liveMsg='GPS update delayed. Retrying…';renderLive()}
  return false
 }finally{s.sending=false;s.uploadPromise=null}})()
 return s.uploadPromise
}
async function pollAndroidGPS(s){
 if(sharing!==s||s.polling||document.hidden)return
 s.polling=true
 try{
  const p=await window.mwAndroid.send('fix','driver',s.token,s.id)
  if(sharing!==s)return
  if(!p.active){
   if(Date.now()-s.requested>4000)stopSharing('GPS sharing ended. Tap Share live GPS to restart.')
   return
  }
  s.started=true
  liveMsg=p.message||'Waiting for GPS…'
  s.fix=Number.isFinite(p.time)&&inside([p.lat,p.lon])&&p.accuracy<=100?
   {pos:[p.lat,p.lon],time:p.time,accuracy:p.accuracy,speed:p.speed,heading:p.heading}:null
  refreshLive()
 }catch{if(sharing===s){liveMsg='Check GPS in your Android notifications.';renderLive()}}
 finally{s.polling=false}
}
async function startLiveNavigation(){
 if(sharing)return true
 const r=trackingTrip()
 if(!driver||!r||(!window.mwAndroid&&!navigator.geolocation)){note('Live location is unavailable on this device.');return false}
 if(!confirm('Start navigation and share your live GPS position with your assigned passenger and MatiWheels safety staff for monitoring and automatic safety checks? With road guidance enabled, MatiWheels sends your location and the stop to TomTom or a configured routing service for traffic-aware ETA and rerouting. Sharing ends when the trip ends or you stop. '+(window.mwAndroid?'Sharing continues with the screen locked. Stop from the Android notification at any time.':'Keep MatiWheels visible; switching apps pauses guidance and sharing.')))return false
 const release=await claimGPS('trip').catch(()=>null)
 if(!release){note('Navigation is active in another tab. Stop it there first.');return false}
 if(document.hidden||trackingTrip()?.id!==r.id||sharing){release();return false}
 const s=sharing={release,id:r.id,sid:keyForGps(),token,last:0,sent:0,watchAt:Date.now()}
 liveMsg='Waiting for GPS permission…';renderLive()
 try{
  if(window.mwAndroid){
   s.native=true
   await window.mwAndroid.send('start','driver',s.token,s.id)
   if(s!==sharing){window.mwAndroid.send('stop','driver',s.token,s.id).catch(()=>{});return false}
   s.requested=Date.now()
   s.timer=setInterval(()=>pollAndroidGPS(s),1000)
   pollAndroidGPS(s);keepNavigationVisible(s)
   return true
  }
  const gps=navigator.geolocation
  // The location watch may report poor accuracy before liveStart completes.
  // Forward only the current signal state, never the inaccurate coordinates.
  const reportWeak=()=>{
   if(sharing!==s||!s.started||!s.weakAt||localNavigationFix()||s.weakReported||s.sending||Date.now()-s.weakAt>24000)return
   s.weakReported=true
   sendLive(s,'liveCheck',{weak:true}).catch(()=>{s.weakReported=false})
  }
  const accept=p=>{
   if(sharing!==s)return
   const now=Date.now(),{latitude,longitude,accuracy,heading,speed}=p.coords
   const pos=[latitude,longitude]
   // WebKit can report the fix timestamp in epoch microseconds.
   const time=p.timestamp>=1e14?p.timestamp/1000:p.timestamp
   if(!Number.isFinite(time)||time>now+3000||now-time>24000||time<=(s.observedAt??0))return
   s.observedAt=time
   if(s.fix?.accuracy<=35&&now-s.fix.time<6000&&accuracy>35)return
   if(!inside(pos)||!Number.isFinite(accuracy)||accuracy<=0||accuracy>100){
    const weak=Number.isFinite(accuracy)&&accuracy>100
    liveMsg=weak?'Location too imprecise (±'+Math.ceil(p.coords.accuracy)+' m). Use a phone with precise location enabled. Required: ±100 m or better.':
      !inside(pos)?'Outside Mati City':'Waiting for better accuracy…'
    s.weakAt=weak?time:0
    reportWeak()
    refreshLive();return
   }
   if(localNavigationFix()){
    const dt=(time-s.fix.time)/1000
    const dist=Math.hypot((pos[0]-s.fix.pos[0])*111000,(pos[1]-s.fix.pos[1])*110400)
    const maxJump=Math.max(120,dt*45+accuracy+s.fix.accuracy+40)
    if(dist>maxJump){liveMsg='Ignoring GPS jump · Waiting for steady signal…';renderLive();return}
   }
   if(!s.fix||pos[0]!==s.fix.pos[0]||pos[1]!==s.fix.pos[1])s.changedAt=time
   s.weakAt=0
   s.fix={pos,time,accuracy}
   if(Number.isFinite(heading)&&heading>=0&&heading<360)s.fix.heading=heading
   if(Number.isFinite(speed)&&speed>=0&&speed<=85)s.fix.speed=speed
   if(s.sent&&Date.now()-s.sent<=24000)liveMsg='Sharing GPS · '+gpsQualityLabel(accuracy)
   else liveMsg='Sending GPS to passenger…'
   refreshLive();stream(s)
  }
  const failed=e=>{
   if(sharing!==s)return
   if(e.code===1)stopSharing('Location permission denied.')
   else if(!localNavigationFix()&&!s.weakAt){liveMsg='Waiting for GPS…';refreshLive()}
  }
  const options={enableHighAccuracy:true,maximumAge:0,timeout:10000}
  const startWatch=()=>{
   if(s.watch!=null)try{gps.clearWatch(s.watch)}catch{}
   const generation=s.watchAt=Date.now()
   s.watch=null
   try{
    s.watch=gps.watchPosition(
     p=>{if(s.watchAt===generation)accept(p)},
     e=>{if(s.watchAt===generation)failed(e)},options)
   }catch{failed({code:2})}
  }
  startWatch()
  // Recover a stalled watch independently of network sharing. Keep only
  // one short-lived high-accuracy request outstanding.
  s.requested=0
  s.tick=()=>{
   if(sharing!==s||document.hidden||trackingTrip()?.id!==s.id)return
   const now=Date.now()
   const lastFixAt=s.fix?.time||s.watchAt
   if(now-lastFixAt>=18000&&now-s.watchAt>=18000){
    startWatch()
    if(!s.weakAt){liveMsg='Reconnecting GPS signal…';renderLive()}
   }
   if(s.fix&&now-s.fix.time>=5000&&now-s.fix.time<24000){
    $('liveStatus').textContent='Waiting for GPS · Last fix '+Math.floor((now-s.fix.time)/1000)+' s ago'
   }
   // A browser can suspend a geolocation callback past its requested timeout.
   if(s.pending&&now-s.requested>=5000)s.pending=null
   if(gps.getCurrentPosition&&needsNavigationFix(s,now)){
    const read=s.pending={};s.requested=now
    const prior=s.fix
    const finish=fn=>value=>{
     if(s.pending!==read)return
     s.pending=null
     if(sharing===s&&!document.hidden&&trackingTrip()?.id===s.id&&(fn!==failed||s.fix===prior))fn(value)
    }
    try{gps.getCurrentPosition(finish(p=>{
     const at=p.timestamp>=1e14?p.timestamp/1000:p.timestamp
     if(Number.isFinite(at)&&at>=now-1000&&at>(s.fix?.time??prior?.time??0))accept(p)
    }),finish(failed),{...options,timeout:2800})}
    catch{finish(failed)({code:2})}
   }
   reportWeak()
   stream(s)
  }
  s.timer=setInterval(s.tick,1000)
  s.tick()
  try{await sendLive(s,'liveStart')}catch(e){
   if(s!==sharing||[400,401,403,429].includes(e.status))throw e
   await sendLive(s,'liveStart')
  }
  if(s!==sharing){sendLive(s,'liveStop').catch(()=>{});return false}
  s.started=true
  reportWeak()
  refreshLive();stream(s)
  keepNavigationVisible(s)
  return true
 }catch(e){if(s===sharing)stopSharing(s.native?e.message:'Could not start GPS. Try again.');return false}
}
$('startGps').onclick=()=>sharing?stopSharing():startLiveNavigation()
function keyForGps(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')}
$('centerCar').onclick=()=>view?.focusCar()
document.addEventListener('visibilitychange',()=>{if(document.hidden&&sharing&&!sharing.native)stopSharing('Sharing paused. Tap Share live GPS to restart.');else if(!document.hidden&&t&&!editingApplication)refreshSession({type:'visibilitychange'})})
window.addEventListener('pagehide',()=>{if(sharing)stopSharing()})
const artwork=['data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNDAgMTM0IiB3aWR0aD0iNDgwIiBoZWlnaHQ9IjI2OCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJzaWx2ZXIiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiNhZGI0YjciLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iIzkyOWFhMSIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iI2UwZTZlYyIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjNTE1ODVlIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImdsYXNzIiB4Mj0iMCIgeTI9IjEiPjxzdG9wIG9mZnNldD0iMC4wIiBzdG9wLWNvbG9yPSIjMTAxMzE1Ii8+PHN0b3Agb2Zmc2V0PSIwLjI1IiBzdG9wLWNvbG9yPSIjM2Y1MzYwIi8+PHN0b3Agb2Zmc2V0PSIwLjUiIHN0b3AtY29sb3I9IiMyNTMxMzgiLz48c3RvcCBvZmZzZXQ9IjAuNzUiIHN0b3AtY29sb3I9IiMxMTE4MWQiLz48c3RvcCBvZmZzZXQ9IjEuMCIgc3RvcC1jb2xvcj0iIzBiMGQxMCIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJvcmFuZ2UiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiNmZmNhNjYiLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiNmZTg0MjIiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iI2JhNDMwNCIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iI2ZmOTUzMCIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjOGMyYTA1Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImphZGUiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiM5ZmZkZDciLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiMxZWJlOTMiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iIzA1Nzc1ZSIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iIzExYjk5MCIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjMDA0OTNiIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PGVsbGlwc2UgY3g9IjEyMCIgY3k9IjExNCIgcng9IjEwNiIgcnk9IjgiIG9wYWNpdHk9Ii4zNSIvPjxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDQ4LDk0KSBzY2FsZSgwLjkpIj48Y2lyY2xlIHI9IjIxIiBmaWxsPSIjMGIwZDBlIiBzdHJva2U9IiM0ODQ5NGMiLz48Y2lyY2xlIHI9IjE0IiBmaWxsPSIjMjEyMzI0IiBzdHJva2U9InVybCgjc2lsdmVyKSIgc3Ryb2tlLXdpZHRoPSIyIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoNDUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSg5MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDEzNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDE4MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDIyNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDI3MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDMxNSkiLz48Y2lyY2xlIHI9IjUiIGZpbGw9IiM1YzYxNjQiLz48L2c+PGcgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMTE5LDk2KSBzY2FsZSgxLjEpIj48Y2lyY2xlIHI9IjIxIiBmaWxsPSIjMGIwZDBlIiBzdHJva2U9IiM0ODQ5NGMiLz48Y2lyY2xlIHI9IjE0IiBmaWxsPSIjMjEyMzI0IiBzdHJva2U9InVybCgjc2lsdmVyKSIgc3Ryb2tlLXdpZHRoPSIyIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoNDUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSg5MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDEzNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDE4MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDIyNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDI3MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDMxNSkiLz48Y2lyY2xlIHI9IjUiIGZpbGw9IiM1YzYxNjQiLz48L2c+PGcgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMjA0LDg3KSBzY2FsZSgwLjg1KSI+PGNpcmNsZSByPSIyMSIgZmlsbD0iIzBiMGQwZSIgc3Ryb2tlPSIjNDg0OTRjIi8+PGNpcmNsZSByPSIxNCIgZmlsbD0iIzIxMjMyNCIgc3Ryb2tlPSJ1cmwoI3NpbHZlcikiIHN0cm9rZS13aWR0aD0iMiIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDQ1KSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoOTApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgxMzUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgxODApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMjUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgyNzApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgzMTUpIi8+PGNpcmNsZSByPSI1IiBmaWxsPSIjNWM2MTY0Ii8+PC9nPjxwYXRoIGZpbGw9InVybCgjc2lsdmVyKSIgZD0iTTEwIDk3TDE0IDcyUTE5IDYyIDYyIDU0TDEwMyAzMFExMjcgMjEgMTY3IDI2UTE4MSAyNyAyMDkgNDdMMjI5IDUxTDIzMyA3NEwyMjYgOTFMMjIzIDkxUTIyMCA2MiAyMDUgNjVRMTg1IDY2IDE4NCA5NEwxNDUgMTAyUTE0NCA3MSAxMjEgNzBROTUgNzIgOTMgMTA3TDIzIDEwNVoiLz4KPHBhdGggZmlsbD0idXJsKCNnbGFzcykiIGQ9Ik03MCA1NEwxMDYgMzJRMTI0IDI3IDE1NCAzMEwxMjQgNTRaTTEzMiA1NEwxNTkgMzBMMTY3IDMxTDE3NCA1MFpNMTc4IDUwTDE3MiAzMkwyMDEgNDdaIi8+CjxwYXRoIGZpbGw9IiMxNTE5MWQiIGQ9Ik0xNSA3OEw3MCA3OUw1NSA5NkwyNCA5NVpNNjkgODdMODggNzlMODIgOTlMNjMgMTAyWk0xMiA5OEw5NCAxMDFMODkgMTA2TDIwIDEwNFoiLz4KPHBhdGggZmlsbD0iI2U3ZmRmZiIgc3Ryb2tlPSIjNTY2MDY3IiBkPSJNNjUgNzVMOTggNjVMODkgNzZMNjUgODBaTTEzIDcwTDI1IDc2TDE0IDc2WiIvPgo8cGF0aCBzdHJva2U9IiM2ODZlNzEiIGZpbGw9Im5vbmUiIGQ9Ik0xNDUgOTVMMTg4IDg3TTEzNiA1N0wxNDcgOTJNMTc2IDUyTDE3NyA4OE0xNDIgNjFMMTU0IDYwTTE4MyA1N0wxOTEgNTYiLz48cGF0aCBmaWxsPSIjMTAxNTE5IiBkPSJNMTI4IDU3TDEzMCA0N0wxNDcgNDVMMTQ1IDU0WiIvPjxwYXRoIGZpbGw9IiNiZjNiMzUiIGQ9Ik0yMTUgNTdMMjMxIDU0TDIzMiA2MUwyMjIgNjNaIi8+PHBhdGggc3Ryb2tlPSJ3aGl0ZSIgZD0iTTI4IDgzSDU3TTMxIDg3SDU0TTM2IDkxSDQ5TTI0IDY2TDkyIDYxIi8+PC9zdmc+', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNDAgMTM0IiB3aWR0aD0iNDgwIiBoZWlnaHQ9IjI2OCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJzaWx2ZXIiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiNhZGI0YjciLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iIzkyOWFhMSIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iI2UwZTZlYyIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjNTE1ODVlIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImdsYXNzIiB4Mj0iMCIgeTI9IjEiPjxzdG9wIG9mZnNldD0iMC4wIiBzdG9wLWNvbG9yPSIjMTAxMzE1Ii8+PHN0b3Agb2Zmc2V0PSIwLjI1IiBzdG9wLWNvbG9yPSIjM2Y1MzYwIi8+PHN0b3Agb2Zmc2V0PSIwLjUiIHN0b3AtY29sb3I9IiMyNTMxMzgiLz48c3RvcCBvZmZzZXQ9IjAuNzUiIHN0b3AtY29sb3I9IiMxMTE4MWQiLz48c3RvcCBvZmZzZXQ9IjEuMCIgc3RvcC1jb2xvcj0iIzBiMGQxMCIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJvcmFuZ2UiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiNmZmNhNjYiLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiNmZTg0MjIiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iI2JhNDMwNCIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iI2ZmOTUzMCIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjOGMyYTA1Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImphZGUiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiM5ZmZkZDciLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiMxZWJlOTMiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iIzA1Nzc1ZSIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iIzExYjk5MCIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjMDA0OTNiIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PGVsbGlwc2UgY3g9IjEyMCIgY3k9IjExNCIgcng9IjEwNiIgcnk9IjgiIG9wYWNpdHk9Ii4zNSIvPjxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDYwLDk5KSBzY2FsZSgxLjEpIj48Y2lyY2xlIHI9IjIxIiBmaWxsPSIjMGIwZDBlIiBzdHJva2U9IiM0ODQ5NGMiLz48Y2lyY2xlIHI9IjE0IiBmaWxsPSIjMjEyMzI0IiBzdHJva2U9InVybCgjc2lsdmVyKSIgc3Ryb2tlLXdpZHRoPSIyIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoNDUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSg5MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDEzNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDE4MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDIyNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDI3MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDMxNSkiLz48Y2lyY2xlIHI9IjUiIGZpbGw9IiM1YzYxNjQiLz48L2c+PGcgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMTc1LDk1KSBzY2FsZSgxLjEpIj48Y2lyY2xlIHI9IjIxIiBmaWxsPSIjMGIwZDBlIiBzdHJva2U9IiM0ODQ5NGMiLz48Y2lyY2xlIHI9IjE0IiBmaWxsPSIjMjEyMzI0IiBzdHJva2U9InVybCgjc2lsdmVyKSIgc3Ryb2tlLXdpZHRoPSIyIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoNDUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSg5MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDEzNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDE4MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDIyNSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDI3MCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDMxNSkiLz48Y2lyY2xlIHI9IjUiIGZpbGw9IiM1YzYxNjQiLz48L2c+PHBhdGggc3Ryb2tlPSIjOTM5YmExIiBzdHJva2Utd2lkdGg9IjYiIGQ9Ik02MCA5OUw4NSAzN00xMzAgODhMMTc1IDk1Ii8+PHBhdGggZmlsbD0idXJsKCNnbGFzcykiIGQ9Ik02MyA2MUw3NyAyN0wxMTEgMjRMOTUgNzBMMTIzIDgyTDEzOSA1M0wyMDkgNDNMMTczIDc4TDE1MSAxMDJMOTQgOTlaIi8+PHBhdGggZmlsbD0idXJsKCNvcmFuZ2UpIiBkPSJNMzIgOTBRNDggNjIgODMgODJMODEgOTBRNjIgNzcgMzIgOTBNNTQgMzdMNzQgMjRMOTcgMzFMNzkgNzZMNTUgNjdaTTEyOCA3M0wxNDAgNTRMMjEwIDQ0TDE4MyA2NkwxNDAgODZMOTYgODVMODMgNjRMMTA1IDc4WiIvPjxwYXRoIGZpbGw9IiNkN2ZhZmYiIGQ9Ik01OSA0M0w4MCA0OEw2OCA2MUw1OCA1NVoiLz48cGF0aCBzdHJva2U9IiM4NTg5OGMiIHN0cm9rZS13aWR0aD0iNCIgZD0iTTcxIDMxTDUyIDlNOTMgMzJMMTE1IDExTTcyIDMwTDExOCAzNiIvPjxwYXRoIGZpbGw9IiMxODE5MWIiIGQ9Ik00MSA0SDU3TDYwIDE1SDQ1Wk0xMDggNUgxMjlMMTI2IDE0SDEwOVpNMTI2IDQ3TDE2MSA0NkwxODkgMzhMMjExIDQwTDIwMyA0OEwxMzkgNThaIi8+PHBhdGggZmlsbD0idXJsKCNzaWx2ZXIpIiBkPSJNMTMxIDk0TDE4OCA4M0wxODMgOTVMMTMzIDEwM1oiLz48L3N2Zz4=', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNDAgMTM0IiB3aWR0aD0iNDgwIiBoZWlnaHQ9IjI2OCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJzaWx2ZXIiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiNhZGI0YjciLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iIzkyOWFhMSIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iI2UwZTZlYyIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjNTE1ODVlIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImdsYXNzIiB4Mj0iMCIgeTI9IjEiPjxzdG9wIG9mZnNldD0iMC4wIiBzdG9wLWNvbG9yPSIjMTAxMzE1Ii8+PHN0b3Agb2Zmc2V0PSIwLjI1IiBzdG9wLWNvbG9yPSIjM2Y1MzYwIi8+PHN0b3Agb2Zmc2V0PSIwLjUiIHN0b3AtY29sb3I9IiMyNTMxMzgiLz48c3RvcCBvZmZzZXQ9IjAuNzUiIHN0b3AtY29sb3I9IiMxMTE4MWQiLz48c3RvcCBvZmZzZXQ9IjEuMCIgc3RvcC1jb2xvcj0iIzBiMGQxMCIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJvcmFuZ2UiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiNmZmNhNjYiLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiNmZTg0MjIiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iI2JhNDMwNCIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iI2ZmOTUzMCIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjOGMyYTA1Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImphZGUiIHgyPSIwIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwLjAiIHN0b3AtY29sb3I9IiM5ZmZkZDciLz48c3RvcCBvZmZzZXQ9IjAuMjUiIHN0b3AtY29sb3I9IiMxZWJlOTMiLz48c3RvcCBvZmZzZXQ9IjAuNSIgc3RvcC1jb2xvcj0iIzA1Nzc1ZSIvPjxzdG9wIG9mZnNldD0iMC43NSIgc3RvcC1jb2xvcj0iIzExYjk5MCIvPjxzdG9wIG9mZnNldD0iMS4wIiBzdG9wLWNvbG9yPSIjMDA0OTNiIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PGVsbGlwc2UgY3g9IjEyMCIgY3k9IjExNCIgcng9IjEwNiIgcnk9IjgiIG9wYWNpdHk9Ii4zNSIvPjxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDY0LDk5KSBzY2FsZSgwLjk1KSI+PGNpcmNsZSByPSIyMSIgZmlsbD0iIzBiMGQwZSIgc3Ryb2tlPSIjNDg0OTRjIi8+PGNpcmNsZSByPSIxNCIgZmlsbD0iIzIxMjMyNCIgc3Ryb2tlPSJ1cmwoI3NpbHZlcikiIHN0cm9rZS13aWR0aD0iMiIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDQ1KSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoOTApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgxMzUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgxODApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMjUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgyNzApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgzMTUpIi8+PGNpcmNsZSByPSI1IiBmaWxsPSIjNWM2MTY0Ii8+PC9nPjxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDE4OCw5MCkgc2NhbGUoMC45KSI+PGNpcmNsZSByPSIyMSIgZmlsbD0iIzBiMGQwZSIgc3Ryb2tlPSIjNDg0OTRjIi8+PGNpcmNsZSByPSIxNCIgZmlsbD0iIzIxMjMyNCIgc3Ryb2tlPSJ1cmwoI3NpbHZlcikiIHN0cm9rZS13aWR0aD0iMiIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMCkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDQ1KSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoOTApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgxMzUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgxODApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgyMjUpIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgyNzApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSgzMTUpIi8+PGNpcmNsZSByPSI1IiBmaWxsPSIjNWM2MTY0Ii8+PC9nPjxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDEzNiwxMDIpIHNjYWxlKDEuMCkiPjxjaXJjbGUgcj0iMjEiIGZpbGw9IiMwYjBkMGUiIHN0cm9rZT0iIzQ4NDk0YyIvPjxjaXJjbGUgcj0iMTQiIGZpbGw9IiMyMTIzMjQiIHN0cm9rZT0idXJsKCNzaWx2ZXIpIiBzdHJva2Utd2lkdGg9IjIiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDApIi8+PHBhdGggZD0iTS0yIDBMLTEgLTEzSDJMMiAwIiBmaWxsPSIjYjViY2MwIiB0cmFuc2Zvcm09InJvdGF0ZSg0NSkiLz48cGF0aCBkPSJNLTIgMEwtMSAtMTNIMkwyIDAiIGZpbGw9IiNiNWJjYzAiIHRyYW5zZm9ybT0icm90YXRlKDkwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMTM1KSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMTgwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMjI1KSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMjcwKSIvPjxwYXRoIGQ9Ik0tMiAwTC0xIC0xM0gyTDIgMCIgZmlsbD0iI2I1YmNjMCIgdHJhbnNmb3JtPSJyb3RhdGUoMzE1KSIvPjxjaXJjbGUgcj0iNSIgZmlsbD0iIzVjNjE2NCIvPjwvZz48cGF0aCBmaWxsPSJ1cmwoI2phZGUpIiBkPSJNMjIgODhMMzUgMjRMNTIgMTZMMTgyIDEyTDIxMyAyMkwyMTcgNzdMMjA3IDkyUTE5OSA1NyAxNzQgNzdMMTY0IDk3TDE2MSAxMDFMMTE0IDEwMkw4NyA5OVE3OCA3MCA0NCA4MkwzOSA5N1oiLz48cGF0aCBmaWxsPSJ1cmwoI2dsYXNzKSIgZD0iTTMyIDYyTDQyIDI4SDExMkwxMDggNjJaTTExOCA2MkwxMjIgMjhIMTU4TDE2MSA1OVpNMTY4IDI2TDIwMSAyNEwyMDUgNTdMMTY5IDU5WiIvPjxwYXRoIGZpbGw9IiMxMzE1MTYiIGQ9Ik0xNjYgNjVMMTkyIDYzTDE2MiA5MlpNMjUgMjlMMzkgMTZMMTg0IDEwTDIyMCAyMUwyMTQgMjZMMTU2IDIzTDEyMyAyOVoiLz48cGF0aCBmaWxsPSJ1cmwoI3NpbHZlcikiIGQ9Ik0yNSA2OEgxMDNMOTQgNzZMMjYgNzVaTTEyNyA1NkgxMzlMMTQzIDk5SDEzNVpNMjAgODlINDBWOTVIMjBaIi8+PHBhdGggZmlsbD0iI2VkZmZmOSIgZD0iTTMwIDY5SDQ0Vjc2SDMwWk03NyA2OUg5M1Y3Nkg3N1oiLz48cGF0aCBzdHJva2U9IiNiYmIiIHN0cm9rZS13aWR0aD0iMyIgZD0iTTEyNSA1MUwxMTEgNDRNMTM1IDU1TDE1NyA0NE03MCAzMEw2NSA2MSIvPjxwYXRoIGZpbGw9InVybCgjamFkZSkiIGQ9Ik0xMTAgOTRRMTIyIDY0IDE1MyA4MUwxNTggOTFRMTMwIDgwIDExMCA5NFoiLz48L3N2Zz4='],symbols={'home': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M3 10L12 3L21 10V21H15V14H9V21H3Z"/></svg>', 'clock': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 2a10 10 0 1 0 .01 0M12 6V12L16 15"/></svg>', 'heart': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 21L3 12C-3 3 8 0 12 7C16 0 27 3 21 12Z"/></svg>', 'user': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 3a4 4 0 1 0 .01 0M4 21Q4 14 12 14T20 21"/></svg>', 'car': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M3 10L6 4H18L21 10V19H3ZM3 10H21M6 14H8M16 14H18M6 19V21M18 19V21"/></svg>', 'chart': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M5 20V12M12 20V4M19 20V9"/></svg>', 'wallet': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 6L17 2V6M3 6H21V20H3ZM21 11H15V15H21"/></svg>', 'grid': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z"/></svg>', 'key': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M9 13a6 6 0 1 0 -1 -1L2 18V22H6V19H9Z"/></svg>', 'list': '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 3H20V21H4ZM8 8H16M8 12H16M8 16H13"/></svg>'}
function progress(s){return '<div class="track">'+(t?.controlledBooking?['Request','Accept','Pickup','Trip','Finish']:['Request','Accept','Pickup','Trip','Payment','Settled']).map((x,i)=>'<span class="'+(i<s?'done':'')+'"><i>'+(i+1<s||s===6?'✓':i+1)+'</i>'+x+'</span>').join('')+'</div>'}
const money=n=>'₱'+n.toLocaleString('en-PH',{maximumFractionDigits:2})
const localDay=ms=>new Date(ms+28800000).toISOString().slice(0,10)
let saved=[],lastTripId
$('expand').onclick=()=>{$('expand').textContent=$('map').classList.toggle('big')?'Reduce':'Expand';view.resize();paint(true)}
$('close').onclick=()=>$('sheet').close()
// Match the visible dialog to semantic destinations, not button positions.
function syncPortalDock(){
 const dock=$('dock'),panel=$('sheet')
 const pages={history:'clock',receipt:driver?'chart':'clock',messages:'chat',chat:'chat',earnings:'chart',wallet:'wallet',profile:'user',security:'user',saved:'heart',rentals:'rentals','favorite-drivers':'heart'}
 const key=panel.open?(pages[panel.dataset.page]||dock.querySelector('[aria-current=page]')?.dataset.dockKey):(driver?'car':'home')
 for(const button of dock.querySelectorAll('[data-dock-key]')){
  const selected=button.dataset.dockKey===key
  button.classList.toggle('sel',selected)
  if(selected)button.setAttribute('aria-current','page')
  else button.removeAttribute('aria-current')
 }
}
$('dock').addEventListener('click',event=>{
 const button=event.target.closest('[data-dock-key]')
 if(!button)return
 for(const other of $('dock').querySelectorAll('[data-dock-key]')){
  const selected=button===other
  other.classList.toggle('sel',selected)
  if(selected)other.setAttribute('aria-current','page')
  else other.removeAttribute('aria-current')
 }
})
// Keep one real navigation element, including its handlers and unread badge.
 // Native modal dialogs are in the top layer, so move the dock into full-page
 // tabs when a phone opens one. Transactional dialogs (chat, payment, consent)
 // keep their modal focus trap and are not turned into navigation pages.
const portalDockAnchor=document.createComment('portal dock home')
$('dock').before(portalDockAnchor)
const portalPhone=matchMedia('(max-width: 767px) and (orientation: portrait)')
const portalTabPages=new Set(['profile','security','history','earnings','wallet','saved','favorite-drivers','messages','rentals'])
function syncPortalLayout(){
 const panel=$('sheet'),dock=$('dock')
 const tab=portalPhone.matches&&panel.open&&portalTabPages.has(panel.dataset.page)&&!$('app').hidden
 panel.toggleAttribute('data-mw-tab-page',tab)
 if(tab){if(dock.parentNode!==panel)panel.append(dock)}
 else if(dock.previousSibling!==portalDockAnchor)portalDockAnchor.after(dock)
 syncPortalDock()
}
$('sheet').addEventListener('close',syncPortalLayout)
new MutationObserver(syncPortalLayout).observe($('sheet'),{attributes:true,attributeFilter:['open','data-page']})
portalPhone.addEventListener('change',syncPortalLayout)
function sheet(label){$('sheet').scrollTop=0;$('sheet').removeAttribute('data-page');$('heading').textContent=label;$('body').replaceChildren();if(!$('sheet').open)$('sheet').showModal();return $('body')}
function serviceWallet(body){
 const {cents,pass,until}=t.service
 const panel=part(body,'section','mwWalletHero')
 part(panel,'span','','Prepaid service credits')
 part(panel,'strong','mwWalletBalance',money(cents/100))
 part(panel,'p','','New rides · '+t.currentRate+'% commission. Service credits cannot be withdrawn.')
 if(until>Date.now())part(panel,'p','','Zero commission until '+new Date(until).toLocaleString('en-PH',{timeZone:'Asia/Manila'})+' PHT')
 else if(pass)add(body,'30 days without commission · '+money(pass/100),()=>{
  if(confirm('Spend '+money(pass/100)+' in service credit for 30 days? New rides only. No auto-renewal.'))accountAction('subscribe',{cents:pass})
 }).disabled=!!t.trip||cents<pass
 for(const method of ['GCash','Maya']){
  const btn=add(body,'Top up with '+method,async()=>{
   const pesos=prompt('Top up ₱100–₱5,000 in whole pesos')
   if(!pesos)return
   if(!Number.isInteger(+pesos)||+pesos<100||+pesos>5000)return alert('Enter ₱100–₱5,000.')
   btn.disabled=true
   try{
    const {url,session}=await fleetAPI('buyCredit',{method,cents:+pesos*100})
    if(!body.isConnected)return
    const link=part(body,'a','','Open '+method+' checkout · '+money(+pesos))
    link.href=url;link.target='_blank';link.rel='noopener noreferrer'
    add(body,'Verify this payment',()=>accountAction('verifyCredit',{session}))
    link.scrollIntoView({block:'center'})
   }catch(e){alert(e.message);btn.disabled=false}
  })
 }
 add(body,'Redeem promo or referral code',()=>{
  const code=prompt('Code · requires a paid top-up')
  if(code)accountAction('redeem',{code})
 })
 add(body,'Payments are credited after verification. Refresh your balance before paying again.',null)
 add(body,'Refresh balance',()=>{$('sheet').close();call('get')})
}
function add(parent,label,fn){
 const el=document.createElement(fn?'button':'p')
 el.textContent=label;if(fn)el.onclick=fn;parent.append(el);return el
}
function fees(rows){return rows.filter(x=>x.s===6).reduce((sum,h)=>sum+(driver?driverGross(h):h.fare),0)}
async function accountAction(op,fields){
 try{await fleetAPI(op,fields);$('sheet').close();await call('get')}
 catch(e){alert(e.message)}
}
let conversation,seenMessage,chatRideId
const chatSync=(()=>{
 try{return typeof BroadcastChannel==='function'?new BroadcastChannel('mw.chat.'+appRole):null}catch{return null}
})()
chatSync?.addEventListener('message',({data})=>{
 if(!t?.trip||data?.id!==t.trip.id||!Number.isFinite(data.at))return
 seenMessage=Math.max(seenMessage||0,data.at)
 updateMessageBadge(t.trip)
 const open=$('rideChat')
 if(open&&incomingMessages(t.trip).at(-1)?.at===seenMessage)open.textContent='Chat with '+(driver?'passenger':'driver')
})
function incomingMessages(tr){return (tr?.messages||[]).filter(m=>m.from!==t?.role)}
function updateMessageBadge(tr){
 const id=tr&&tr.s>=2&&tr.s<=5?tr.id:null
 if(chatRideId!==id){chatRideId=id;seenMessage=undefined}
 const btn=$('dock').querySelector('[data-messages]')
 if(!btn)return
 const unread=id?incomingMessages(tr).filter(m=>seenMessage===undefined||m.at>seenMessage).length:0
 btn.querySelector('[data-unread]').textContent=unread?String(Math.min(99,unread)):''
 btn.querySelector('[data-unread]').hidden=!unread
 btn.setAttribute('aria-label','Messages')
 btn.title=unread?unread+' unread ride messages':'Messages'
}
function clearChat(){
 if(conversation){
   conversation=null
   $('sheet').close()
   $('body').replaceChildren()
 }
}
$('sheet').addEventListener('close',()=>{
 if(!$('sheet').open&&$('sheet').dataset.page==='chat')$('body').replaceChildren()
 if(conversation&&!$('sheet').open){
   clearChat()
   if(t?.trip)tripActions(t.trip.s,t.trip)
 }
})
function rideContact(box,tr){
 if(conversation&&conversation.id!==tr?.id)clearChat()
 updateMessageBadge(tr)
 const enabled=tr&&tr.s>=2&&tr.s<=5
 if(!enabled){clearChat();seenMessage=undefined;return}
 const incoming=tr.messages?.findLast(m=>m.from!==t.role)
 const open=add(box,'Chat',()=>openConversation(tr))
 open.id='rideChat'
 const links=document.createElement('div')
 links.style.cssText='display:flex;gap:10px;align-items:center'
 box.append(links)
 links.append(open)
 if(tr.contact){
   for(const [label,scheme] of [['Call','tel:'],['SMS','sms:']]){
     const link=document.createElement('a')
     link.href=scheme+tr.contact
     link.textContent=label
     link.style.cssText='color:var(--l);padding:14px;font-weight:700'
     links.append(link)
   }
 }
 if(conversation){
   const {log,share,hint,actions}=conversation
   actions.replaceChildren(...Array.from(links.querySelectorAll('a'),a=>a.cloneNode(true)))
   share.textContent=tr.sharingNumber?'Stop sharing my number':'Share my number for calls & SMS'
   hint.textContent=tr.contact?'Carrier rates may apply. Calls and texts can reveal your number.':'Call and SMS appear when '+tr.partner+' shares a number.'
   const items=tr.messages||[]
   if(log.dataset.version!==JSON.stringify(items)){
     const bottom=log.scrollHeight-log.scrollTop-log.clientHeight<48
     log.dataset.version=JSON.stringify(items)
     log.replaceChildren()
     if(!items.length)add(log,'Send a message to coordinate pickup. Chat clears when this ride closes.')
     for(const m of items){
       const mine=m.from===t.role
       const bubble=add(log,m.text)
       bubble.style.cssText='width:fit-content;max-width:86%;padding:10px 14px;border-radius:18px;white-space:pre-wrap;margin:6px 0;'+(mine?'margin-left:auto;background:var(--l);color:#141416':'background:#38383e;color:white')
       const time=document.createElement('small')
       time.style.cssText='display:block;font-size:11px;opacity:.8;margin-top:4px;color:inherit'
       time.textContent=new Date(m.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})
       bubble.append(time)
     }
     if(bottom||items.at(-1)?.from===t.role)log.scrollTop=log.scrollHeight
   }
   if(!document.hidden&&incoming&&incoming.at!==seenMessage){
    seenMessage=incoming.at
    chatSync?.postMessage({id:tr.id,at:seenMessage})
   }
   updateMessageBadge(tr)
 }
 open.textContent=incoming&&incoming.at!==seenMessage?'New message · Open chat':'Chat with '+(driver?'passenger':'driver')
}
function openConversation(tr){
 if(!tr||t?.trip?.id!==tr.id||tr.s<2||tr.s>5)return
 const body=sheet(tr.partner)
 $('sheet').dataset.page='chat'
 const actions=part(body,'div','phoneActions')
 const log=document.createElement('div')
 log.setAttribute('role','log')
 log.style.cssText='overflow:auto;max-height:30dvh;min-height:12dvh;margin:12px 0'
 const form=document.createElement('form')
 form.style.cssText='display:flex;align-items:center;gap:8px'
 const input=document.createElement('input')
 input.placeholder='Message…'
 input.setAttribute('aria-label','Ride message')
 input.maxLength=400
 input.autocomplete='off'
 input.style.cssText='min-width:0;flex:1;font-size:16px'
 form.append(input)
 const send=add(form,'Send',()=>{})
 send.className='primary'
 send.style.width='auto'
 body.append(log,form)
 const status=add(body,'')
 status.setAttribute('role','status')
 const share=add(body,'',()=>{
   const text=t.trip.sharingNumber?'':prompt('Share your sign-in mobile number with '+tr.partner+' for this ride? They can save it. Calls and SMS may reveal your number and incur carrier charges.')
   if(text===null||(!t.trip.sharingNumber&&!text.trim()))return
   submit('shareNumber',text)
 })
 const hint=add(body,'')
 hint.style.fontSize='13px'
 conversation={id:tr.id,log,share,hint,actions}
 async function submit(op,text){
   if(send.disabled||conversation?.log!==log)return
   send.disabled=share.disabled=true
   status.textContent='Sending…'
   const ok=await call(op,{id:tr.id,text})
   send.disabled=share.disabled=false
   status.textContent=ok?'':$('alert').textContent||'Check your connection and try again.'
   if(ok&&op==='message'&&input.value.trim()===text)input.value=''
 }
 form.onsubmit=e=>{
   e.preventDefault()
   if(input.value.trim())submit('message',input.value.trim())
 }
 tripActions(tr.s,tr)
}
function tripActions(s,tr){
 const box=$('selectionActions');box.replaceChildren()
 rideContact(box,tr)
 const offer=s===1&&tr.direct&&tr.extra?tr.id+'-'+tr.extra:''
 if(offer&&box.dataset.offer!==offer){
  requestAnimationFrame(()=>{if(box.dataset.offer===offer){
   const focus=$('cancel').getBoundingClientRect().bottom+110
   if(focus>innerHeight)window.scrollBy(0,Math.min(focus-innerHeight,box.getBoundingClientRect().top-12))
  }})
 }
 box.dataset.offer=offer
 if(s===1&&!driver&&tr.search){
  const {elapsed,radius,waiting}=tr.search
  const status=add(box,(waiting?'Looking for available drivers':'Waiting for a driver to accept')+' · Within '+radius+' km · '+elapsed+' of 120 seconds')
  status.setAttribute('role','status')
  $('cancel').textContent='Cancel search'
 }
 if(s===1&&tr.direct){
  $('title').textContent=tr.extra?(driver?'Awaiting approval':'Review pickup charge'):(driver?'Direct request':'Waiting for '+(tr.partner||'your driver'))
  if(tr.pendingCar)add(box,'Requested '+tr.partner+' · '+cardName(tr.pendingCar))
  if(tr.favorite)add(box,driver?'Favorite driver request · No extra booking fee':'Waiting for your favorite driver. No extra booking fee.')
  if(tr.tariff)add(box,'Approved test fare · '+(tr.tariff.meters/1000).toFixed(2)+' km by road · '+(tr.tariff.model==='road'?tr.tariff.minutes+' min':'Tier '+tr.tariff.tier)+' · Fare locked')
  if(tr.extra){
   const totals=document.createElement('section')
   totals.style.cssText='display:grid;gap:8px;padding:16px 18px'
   for(const [label,amount] of [['Base fare',tr.fare],['Extra pickup',tr.extra],['Revised total',tr.fare+tr.extra]]){
    const line=document.createElement('div');line.className='split';line.textContent=label
    const cost=document.createElement(label==='Revised total'?'b':'span')
    cost.textContent=money(amount);line.append(cost);totals.append(line)
   }
   box.append(totals)
   $('go').hidden=true
   if(driver)add(box,'Waiting for passenger approval')
   else{
    add(box,'Approve total '+money(tr.fare+tr.extra),()=>{
     if(t.trip?.id!==tr.id||t.trip?.s!==1||t.trip.extra!==tr.extra||t.trip.fare!==tr.fare)return
     if(confirm('Approve '+money(tr.extra)+' for pickup and confirm your ride for '+money(tr.fare+tr.extra)+' total?'))call('approvePickup',{id:tr.id,amount:tr.extra})
    }).className='primary'
    $('cancel').textContent='Decline fee & cancel request'
   }
  }else if(driver&&!tr.testRide&&tr.canQuote)add(box,'Propose extra pickup fee',()=>{
   const amount=Number(prompt('Extra test pesos for pickup over 5 km (1–100)'))
   if(!amount)return
   if(!Number.isInteger(amount)||amount<1||amount>100)return alert('Enter whole pesos from 1 to 100.')
   if(confirm('Base '+money(tr.fare)+' + pickup '+money(amount)+' = '+money(tr.fare+amount)+'. Passenger approval confirms the ride.'))call('proposePickup',{id:tr.id,amount})
  })
 }else if(tr?.extra)add(box,'Includes approved pickup fee of '+money(tr.extra))
 if(!driver&&!s){
  const last=t.history.find(h=>h.s===6&&!h.stars&&!h.invoice)
  if(last)add(box,'Rate your last ride',()=>rateRide(last)).className='lastRideRating'
  if($('go').parentNode===$('app'))$('tripControls').append(box)
  else $('go').after(box)
 }else if(!driver){
  $('go').before(box)
 }
}
function rateRide(h){
 const body=sheet('Rate your ride')
 add(body,places[h.b]+' · '+money(h.fare)+' · '+h.ref)
 for(let i=5;i>=1;i--)add(body,'★'.repeat(i)+'  '+i+'/5',()=>accountAction('reviewRide',{id:h.id,stars:i}))
}

function renderExtras(s,edit,tr){
 if(tr?.id!==lastTripId||(!conversation&&(s!==renderExtras.prev||!!tr?.offered!==renderExtras.offered))){$('sheet').close();lastTripId=tr?.id;renderExtras.prev=s;renderExtras.offered=!!tr?.offered}
 const today=t.history.filter(x=>x.s===6&&localDay(x.updated)===localDay(Date.now()))
 $('card').innerHTML=driver?'<section><div class=split><div><small>Today’s test earnings</small><div class=amount>'+money(fees(today)-costs(today))+'</div><small>'+today.length+' settled · last 10 rides</small></div><img class=vehicle alt="" src="'+artwork[t.vehicle]+'"></div><hr><div class=split><strong></strong><b>'+vehicles[t.vehicle]+'</b></div></section>':tr?'<section class=split><img style="width:32%" alt="" src="'+artwork[tr.v]+'"><div><strong></strong><small>'+vehicles[tr.v]+' · '+steps[s]+'</small></div></section>':''
 if(driver){
  const balance=part($('card').querySelector('section'),'div','shift')
  part(balance,'span','',s?'●  On assignment':!t.online?'○  Offline':t.matchingReady===false?'○  Matching paused':t.availableUntil>Date.now()?'●  Online':'●  Online · App open')
  part(balance,'span','',(t.controlledBooking?'Test credits  ':t.service?'Service  ':'Credit  ')+money((t.service?.cents??t.balance)/100))
 }
 if(driver&&t.online&&!s){
  const controls=part($('card').querySelector('section'),'div','')
  controls.id='waitControls'
  waitingControls(controls)
 }
 if(driver||tr)$('card').querySelector('strong').textContent=driver?t.name:tr.partner||'Matching nearby'
 if(!driver&&tr){
  const box=$('card').querySelector('section')
  box.classList.remove('split')
  box.querySelector('img').remove()
  if(tr.vehicleCard){
   $('verified').hidden=true
   const c=tr.vehicleCard
   box.querySelector('strong').textContent='Driver · '+(tr.partner||'Assigned')
   add(box,cardName(c))
   add(box,c.number)
   vehiclePicture(box,c.photoTag,tr.id)
  }
 }
 $('stage').innerHTML=s?(driver?'<hr><div class=split><small>'+(tr.testRide?'Simulated net':'You earn')+' · '+tr.rate+(tr.monetized?'% service fee':'% test fee')+'</small><b>'+money(driverGross(tr)-commission(tr))+'</b></div>':'')+progress(s):''
 show('saveRoute',edit&&!pickupProblem()&&!destDraft&&!draft&&$('a').value!==$('b').value)
 const dock=$('dock')
 const focusedDockKey=dock.contains(document.activeElement)?document.activeElement.dataset.dockKey:null
 // Polling and GPS refreshes must not replace focused/tappable menu buttons.
 const dockSignature=driver+'|'+!t.trip
 if(dock.dataset.signature===dockSignature){syncPortalLayout();return}
 dock.dataset.signature=dockSignature
 const labels=driver?['Drive','Earnings','Messages','Wallet','Profile']:['Home','History','Messages','Saved','Profile']
 const keys=driver?['car','chart','chat','wallet','user']:['home','clock','chat','heart','user']
 symbols.chat='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M8 9h8 M8 13h5"/></svg>'
 $('dock').innerHTML=labels.map((x,i)=>'<button type="button" data-dock-key="'+keys[i]+'" aria-label="'+x+'" class="'+(i?'':'sel')+'"'+(i?'':' aria-current="page"')+'>'+symbols[keys[i]]+x+'</button>').join('')
 const msg=$('dock').children[2]
 msg.id='messagesTab'
 msg.dataset.messages='1'
 const badge=part(msg,'span','unreadCount')
 badge.dataset.unread=''
 badge.hidden=true
 Array.from($('dock').children).forEach((btn,i)=>btn.onclick=()=>{
  if(i===2){
   if(t.trip?.s>=2&&t.trip.s<=5)return openConversation(t.trip)
   const body=sheet('Messages')
   $('sheet').dataset.page='messages'
   const card=part(body,'div','identity')
   part(card,'div','initials').innerHTML=symbols.chat
   const copy=part(card,'div','')
   part(copy,'h3','',t.trip?'Waiting for acceptance':'No active chat')
   part(copy,'small','','Chat opens when a ride is accepted and clears when it ends.')
   add(body,'Back to '+labels[0],()=>$('sheet').close()).className='primary'
   return
  }
  if(!i){
   if($('sheet').open)$('sheet').close()
   const behavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'
   ;($('rideScroll')||$('app').closest('main')).scrollTo({top:0,behavior})
   window.scrollTo({top:0,behavior});return
  }
  const body=sheet(labels[i])
  $('sheet').dataset.page='menu'
  if(i===4)return profilePage(body)
  if(i===1&&!driver)return historyPage(body)
  if(i===3&&!driver){
   $('sheet').dataset.page='saved'
   if(appRole==='passenger'&&!t.trip)add(body,'Favorite drivers & past rides',previousDrivers)
   if(!saved.length)add(body,'Save a landmark route from Home to use it again during this session.')
   saved.forEach((r,index)=>{
    add(body,places[r.a]+' → '+places[r.b]+' · '+vehicles[r.v],()=>{if(t.trip)return;manualPickup();destDraft=null;stamp++;$('a').value=r.a;$('b').value=r.b;v=r.v;$('n').value=r.n;carSeats=r.carSeats||0;pedicab=r.pedicab||'shared';payMode=method==='Cash'?r.payMode||'group':'group';capacity();$('sheet').close();paint(true)}).disabled=!!t.trip
    add(body,'Remove route',()=>{saved.splice(index,1);$('sheet').close();btn.click()})
   });return
  }
  if(i===3){if(t.service)serviceWallet(body);return walletPage(body)}
  return driverEarningsPage(body)
 })
 if(!t.trip){
  const dock=$('dock'), entry=document.createElement('button')
  entry.type='button'
  entry.id='rentalTab'
  entry.dataset.dockKey='rentals'
  entry.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><circle cx="8" cy="8" r="5"/><path d="m12 12 9 9m-5-5 3-3m0 6 3-3"/></svg>Rentals'
  entry.onclick=()=>openRentals('home')
  dock.insertBefore(entry,dock.lastElementChild)
 }
 dock.setAttribute('role','navigation')
 dock.setAttribute('aria-label',driver?'Driver navigation':'Passenger navigation')
 syncPortalLayout()
 if(focusedDockKey&&!$('sheet').open)$('dock').querySelector('[data-dock-key='+focusedDockKey+']')?.focus({preventScroll:true})
}
$('saveRoute').onclick=()=>{
 const r=selection()
 if(!saved.some(x=>JSON.stringify(x)===JSON.stringify(r)))saved.push(r)
 $('feedback').textContent='Saved for this session.'
}

if(token.length===32 && document.documentElement.dataset.official){
 forgetSession();token=''
}else if(token.length===32){
 setMode('link');$('previous').value=token;token=''
 $('authError').textContent='Set a mobile number and password to keep your previous profile.'
}
// Do not reveal a half-initialized login or restore a session until the
// account stylesheet/script and all role-specific controls are ready.
$('enter').disabled=true
document.addEventListener('DOMContentLoaded',()=>{
 if(redirectingSession||!window.mwAuthReady||!passengerReady)return
 $('enter').disabled=false
 window.mwAppResourcesReady=true
 window.mwBootComplete?.()
 if(token)call('get')
 else{
  const params=new URLSearchParams(location.search)
  if(params.get('deleted')==='1'){
   $('authError').textContent='Your MatiWheels account has been permanently deleted.'
  }else if(params.get('delete-account')==='1'){
   try{sessionStorage.setItem('mwOpenDeleteAccount','1')}catch{}
   $('authError').textContent='Sign in to permanently delete your account from Security & Login.'
  }
  completeStartup()
 }
},{once:true})
function refreshSession(event){
 if(navigator.onLine===false||document.hidden)return
 if(busy){
  if(['mwPushSync','online','pageshow','visibilitychange'].includes(event?.type)&&callInFlight)queuePushRefresh()
  return
 }
 if(token&&window.mwAuthReady&&passengerReady&&(!t||(!t.register&&!editingApplication)))call('get')
}
// Keep booking and live ride latency independent of the previous idle interval.
setInterval(()=>{
 const now=Date.now()
 if(now-lastSync>=syncDelay(t,now-lastInteraction,syncFailures,window.mwAlerts?.ready?.(token)===true))refreshSession()
},1000)
// A notification can arrive after a snapshot was taken but before it returns.
// Coalesce the burst on that request, without replaying any ride action.
function queuePushRefresh(){
 const pending=callInFlight,session=token
 if(!pending||pending.pushQueued)return
 pending.pushQueued=true
 pending.done.then(()=>{
  if(session&&session===token&&!pending.superseded&&!pending.intentWaiting)refreshSession()
 })
}
window.addEventListener('mwPushSync',refreshSession)
document.addEventListener('visibilitychange',event=>{
 if(document.hidden)return
 lastInteraction=Date.now()
 if(conversation&&t?.trip)tripActions(t.trip.s,t.trip)
 refreshSession(event)
 if(appRole==='passenger'&&t?.approved&&!t.trip&&!$('rideDetails').open)suggestions(true)
})
window.addEventListener('online',refreshSession)
window.addEventListener('pageshow',event=>{
 if(event.persisted){
  if(appRole==='driver')syncMatchingWatch()
  refreshSession(event)
 }
})

// The production Map V2 worker applies a checksum-guarded passenger rides.js
// overlay. Keep that file byte-identical and prioritize confirmed passenger
// booking intents here, in the shared controller instead.
function yieldPassengerBookingRead(event){
 if(appRole!=='passenger'||!event.target?.closest?.('#rdBook,#anyDriver'))return
 const pending=callInFlight,session=token
 if(pending?.op!=='get'||!session||!t?.approved||t.trip)return
 setTimeout(()=>{
  if(callInFlight!==pending||token!==session||document.hidden||!t?.approved||t.trip||
     typeof bookingPending==='undefined'||!bookingPending||!$('rideDetails')?.open)return
  pending.intentWaiting=true
  pending.yieldToRide?.()
 },300)
}
document.addEventListener('click',yieldPassengerBookingRead,true)

function dispatchPanel(tr,edit){
 $('dispatchInfo')?.remove()
 if(edit&&+$('n').value>6){
  $('go').textContent='Check Group Ride fare'
  $('quote').textContent='Group Ride'
  $('estimate').textContent='One invoice · Cash per car'
 }
 if(!tr?.groupId&&!tr?.pool)return
 const box=part($('ridebox'),'div','dispatchInfo')
 box.id='dispatchInfo'
 if(tr.groupId){
  part(box,'strong','','Group Ride · Car '+(tr.carIndex+1)+' of '+tr.carCount)
  if(tr.invoice){
   const bill=tr.invoice
   part(box,'p','',bill.n+' passengers · '+money(bill.total/100)+' total · Saved '+money(bill.discount/100))
   for(const [i,line] of bill.lines.entries()){
    const label='Car '+(i+1)+' · '+line.driver+' · '+line.n+' riders · '+money(line.cents/100)+' · '+(line.s===1?'Waiting':steps[line.s])
    if(line.id!==tr.id&&line.s<6)add(box,label+' ›',()=>call('get',{focus:line.id}))
    else part(box,'small','',label)
   }
   part(box,'p','',tr.s===5?'Confirm cash for this car only. The invoice is ready when all drivers confirm.':'The map and messages show the selected car above.')
  }else{
   part(box,'small','',tr.testRide?'Test ride · Collect no money.':'Collect '+money(tr.fare)+' · MatiWheels credits '+money(tr.discountCents/100)+' at settlement.')
  }
  if(tr.waiting){
   part(box,'p','',tr.waiting+' driver(s) still to accept. All must accept within two minutes.')
   if(driver&&tr.s===2){$('go').disabled=true;$('go').textContent='Waiting for other drivers'}
  }
  if(tr.departed)$('cancel').hidden=true
  else $('cancel').textContent='Cancel whole group'
 }else{
  part(box,'strong','','Shared pedicab · '+tr.occupied+' of '+tr.capacity+' seats reserved')
  if(!driver)return
  for(const line of tr.manifest)part(box,'small','',line.ref+' · '+line.n+' riders · '+money(line.fare)+' · '+(line.offered?'Payment sent':steps[line.s]))
  if(tr.s===4&&!tr.testRide){
   const previous=tr.roadside||0
   part(box,'p','',previous+' roadside · Same destination only. Collect directly outside the app.')
   const row=part(box,'div','row')
   for(const delta of [-1,1]){
    const btn=add(row,delta===1?'+ Roadside rider':'− Rider off',()=>call('roadside',{id:tr.id,previous,delta}))
    btn.disabled=delta===1?tr.occupied>=tr.capacity:!previous
   }
  }
 }
}

// Android normally loads the current hashed assets on launch. A warm resume
// must leave an active trip, a quote, a sign-in or an unfinished form intact.
if(window.mwAndroid){
 // The host asks again just before handing a verified file to Android.
 window.mwAndroid.canUpdate=()=>!token&&!t&&document.documentElement?.dataset.official ?
  !busy&&!document.hidden&&!document.querySelector('dialog[open],input:focus,#accountRecovery[open]')&&
  !Array.from($('auth').querySelectorAll('input[required]')).some(input=>input.value) :
  !!(token&&t?.approved&&!t.trip&&!t.online&&
  !document.hidden&&navigator.onLine!==false&&!syncFailures&&lastAccountRead&&
  Date.now()-lastAccountRead<45000&&!busy&&!callInFlight&&!sharing&&!matchingStarting&&
  !editingApplication&&(!draft||draft===gpsPin)&&!destDraft&&!pickupNoteValue&&
  !document.querySelector('dialog[open],input:focus,textarea:focus,select:focus')&&
  Date.now()-lastInteraction>=5000)
 let awayAt=0
 const safeToRefresh=()=>!document.hidden&&navigator.onLine!==false&&
  !!t?.approved&&!t.trip&&!t.online&&!sharing&&!busy&&!callInFlight&&
  !editingApplication&&!draft&&!destDraft&&!pickupNoteValue&&
  !document.querySelector('dialog[open],input:focus,textarea:focus,select:focus')&&
  Date.now()-lastInteraction>=60000
 document.addEventListener('visibilitychange',async()=>{
  if(document.hidden){awayAt=Date.now();return}
  if(!awayAt||Date.now()-awayAt<60000)return
  awayAt=0
  // Let the normal foreground account synchronization finish first.
  const request=callInFlight
  if(request)await request.done
  if(!safeToRefresh())return
  try{
   const old=document.querySelector('meta[name="matiwheels-release"]')?.content
   const response=await fetch('/release.json',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)})
   if(!response.ok)return
   const release=await response.json()
   if(old&&/^\d+\.\d+$/.test(release.version)&&release.version!==old&&safeToRefresh())location.reload()
  }catch{} // A failed version check never interrupts the current session.
 })
}
