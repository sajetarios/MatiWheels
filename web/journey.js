// Passenger-facing history uses only confirmed server records.
function part(host, tag, cls, value=''){
 const el=document.createElement(tag)
 el.className=cls
 el.textContent=value
 host.append(el)
 return el
}
function rideTime(h){
 return h.updated?new Date(h.updated).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})+' PHT':'Time unavailable'
}
function rideStops(h){
 return [h.custom?'Custom pickup pin':places[h.a],places[h.b]]
}
function itinerary(host,h){
 const path=part(host,'div','itinerary')
 rideStops(h).forEach((name,i)=>{
 const stop=part(path,'div','stop')
 part(stop,'small','',i?'Drop-off':'Pickup')
 part(stop,'strong','',name)
 })
}
function profilePage(body){
 $('sheet').dataset.page='profile'
 const hero=part(body,'div','identity')
 const name=t.name|| (driver?'Driver':'Passenger')
 part(hero,'div','initials',name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase())
 const copy=part(hero,'div','')
 part(copy,'small','eyebrow',driver?'Driver':'Passenger')
 part(copy,'h3','',name)
 part(copy,'small','','Mati City · Test pilot')
 const stats=part(body,'div','metrics')
 const rows=t.history.filter(h=>h.s===6)
 for(const [value,label] of [[rows.length,'Completed'],[driver?money(fees(rows)-costs(rows)):saved.length,driver?'Net earnings':'Saved this session']]){
 const cell=part(stats,'div','')
 part(cell,'strong','',value)
 part(cell,'small','',label)
 }
 part(body,'small','caption','Activity from your last 10 rides · Test only')
 const links=part(body,'div','links')
 for(const [key,title,i] of driver?[['chart','Earnings',1],['wallet','Wallet',3]]:[['clock','Ride history',1],['heart','Saved routes & drivers',3]]){
 const action=add(links,title,()=>$('dock').children[i].click())
 action.innerHTML=symbols[key]+'<span>'+title+'</span>›'
 }
 add(body,'Sign out',()=>{$('sheet').close();$('out').click()}).className='exit'
}
function historyPage(body,filter=0){
 $('sheet').dataset.page='history'
 const rows=t.history
 const hero=part(body,'div','rideSummary')
 part(hero,'small','eyebrow','Test fares · Last 10 rides')
 part(hero,'strong','',money(fees(rows)))
 part(hero,'span','',rows.filter(h=>h.s===6).length+' completed')
 if(!rows.length){
 part(body,'h3','','No trips yet')
 part(body,'p','','Your completed rides and receipts will appear here.')
 }
 if(rows.length){
   const filters=part(body,'div','filters')
   for(const [i,label] of ['All','Completed','Cancelled'].entries()){
    const btn=add(filters,label,()=>{body.replaceChildren();historyPage(body,i)})
    btn.setAttribute('aria-pressed',String(filter===i))
   }
 }
 const shown=rows.filter(h=>!filter||(h.s===6)===(filter===1))
 if(rows.length&&!shown.length)part(body,'p','',filter===1?'No completed rides.':'No cancelled or expired rides.')
 for(const h of shown){
 const done=h.s===6
 const card=part(body,'article','journey')
 const top=part(card,'div','between')
 part(top,'time','',rideTime(h))
 part(top,'span',done?'badge':'',done?'Completed':'Cancelled or expired')
 itinerary(card,h)
 const info=part(card,'div','between')
 part(info,'span','',[vehicles[h.v],done&&h.method,h.receipt?.driver].filter(Boolean).join(' · '))
 if(!done)continue
 part(info,'strong','',money(h.fare))
 const actions=part(card,'div','actions')
 if(h.stars)part(actions,'b','stars','★ '+h.stars+' / 5')
 else add(actions,'Rate ride',()=>rateRide(h))
 add(actions,'View Receipt',()=>receiptPage(h)).className='primary'
 }
}
function receiptPage(h){
 if(h.s!==6)return
 const body=sheet('Ride receipt')
 $('sheet').dataset.page='receipt'
 const paper=part(body,'article','paper')
 part(paper,'div','wordmark','MatiWheels')
 part(paper,'small','','Pilot receipt · No real payment')
 const details=h.receipt||{}, car=details.vehicle
 const vehicle=[vehicles[h.v],car?.color,car?.make,car?.model,car?.year,car?.number].filter(Boolean).join(' · ')
 const extra=h.extra||0
 const [pickup,end]=rideStops(h)
 const rows=[['Ride ID',h.id||h.ref],['Date & time',rideTime(h)],['Passenger',details.passenger||t.name],['Driver',details.driver||'Not recorded'],['Vehicle',vehicle||'Not recorded'],['Pickup',pickup],['Drop-off',end],['Base fare',money(h.fare-extra)],...(extra?[['Extra pickup fee',money(extra)]]:[]),['Payment method',h.method||'Not recorded'],['Payment status','Confirmed · Test'],['Total paid',money(h.fare)]]
 for(const [label,value] of rows){
 if(label==='Pickup'){itinerary(paper,h);continue}
 if(label==='Drop-off')continue
 const row=part(paper,'div','line')
 part(row,'span','',label)
 part(row,'strong','',value)
 }
 const text=['MatiWheels · Pilot receipt · No real payment',...rows.map(r=>r.join(': '))].join('\n')
 const controls=part(body,'div','actions')
 if(navigator.share)add(controls,'Share',async()=>{
 try{await navigator.share({title:'MatiWheels receipt',text})}catch(e){if(e.name!=='AbortError')part(body,'p','','Sharing unavailable. Use Download instead.')}
 })
 add(controls,'Download',()=>{
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
 link.download='MatiWheels-'+(h.ref||h.id)+'.txt'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
 }).className='primary'
 if(window.print)add(body,'Print / Save PDF',()=>window.print())
 add(body,'← Ride history',()=>historyPage(sheet('History')))
}
