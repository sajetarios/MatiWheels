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
   link=L.polyline([start,end],{color:'#edff64',weight:4,dashArray:'5 8',interactive:false,opacity:b===null?0:1}).addTo(m)
   dest=L.marker(end,{title:'Destination',icon:icon('B','#ff947b'),interactive:false,opacity:b===null?0:1}).addTo(m)
   pickup=L.marker(start,{title:'Pickup',icon:icon('A','#edff64'),draggable:edit,zIndexOffset:200}).addTo(m)
   pickup.on('dragend',()=>{const q=pickup.getLatLng();if(!choose([q.lat,q.lng]))pickup.setLatLng(start)})
   if(force!==false)m.fitBounds([start,end],{padding:[40,40],maxZoom:17,animate:false})
 }
 m.on('click',e=>{if(edit)choose([e.latlng.lat,e.latlng.lng])})
 let car=null,frame=0,expiry=0,fixAt=0
 function clearCar(){
  clearTimeout(expiry);cancelAnimationFrame(frame)
  if(car)car.remove()
  car=null;fixAt=0
 }
 function focusCar(){
  if(car)m.setView(car.getLatLng(),Math.max(16,m.getZoom()),{animate:false})
 }
 function track(f,v){
  if(!f||!inside(f.pos)||!(f.remaining>0)){clearCar();return}
  if(fixAt===f.at)return
  fixAt=f.at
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
 return {show,choose,track,focusCar,focus:p=>m.setView(p,17,{animate:false}),resize:()=>m.invalidateSize()}
}
