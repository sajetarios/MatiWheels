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
 return [h.receipt?.pickupLabel||h.pickupLabel||(h.custom?'Custom pickup pin':places[h.a]),h.receipt?.destLabel||h.destLabel||places[h.b]]
}
function itinerary(host,h){
 const path=part(host,'div','itinerary')
 rideStops(h).forEach((name,i)=>{
 const stop=part(path,'div','stop')
 part(stop,'small','',i?'Drop-off':'Pickup')
 part(stop,'strong','',name)
 })
}
function openSecuritySettings(){
 if(!window.mwSecurity?.renderSecuritySheet)return
 const opts={
  authToken:token,
  role:appRole,
  onStateChanged:()=>call('get'),
  onSignOutAll:async()=>{
   if(!confirm('Revoke all active sessions on every device for this account?'))return
   await call('logoutAll')
   logout()
  }
 }
 if($('app')?.hidden && window.mwSecurity.openSecurityModal){
  window.mwSecurity.openSecurityModal(opts)
  return
 }
 const body=sheet('Security & Login')
 window.mwSecurity.renderSecuritySheet(body,opts)
}
function profilePage(body){
 $('sheet').dataset.page='profile'
 const hero=part(body,'div','identity')
 const name=t.name|| (driver?'Driver':'Passenger')
 part(hero,'div','initials',name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase())
 const copy=part(hero,'div','')
 part(copy,'small','eyebrow',driver?'Driver':'Passenger')
 part(copy,'h3','',name)
 part(copy,'small','','Mati City · Davao Oriental'+(t.maskedMobile?' · '+t.maskedMobile:''))
 const eStatus=t.emailStatus||'missing'
 const eBadge=part(copy,'span','mwEmailBadge '+eStatus,
  eStatus==='verified'?'Verified email'+(t.maskedEmail?' · '+t.maskedEmail:''):
  eStatus==='unverified'?'Email pending verification':
  'Add recovery email')
 eBadge.dataset.emailStatus=eStatus
 modeControl(body)
 if(driver&&!t.trip&&t.approved){
  const toggle=add(body,t.favoriteRequests===false?'Allow favorite requests':'Pause favorite requests',()=>accountAction('favoriteRequests',{enabled:t.favoriteRequests===false}))
  toggle.setAttribute('aria-pressed',String(t.favoriteRequests!==false))
  part(body,'small','caption',t.favoriteRequests===false?'Favorite requests paused. Ordinary rides remain available.':'Passengers who saved you can request a nearby ride directly.')
 }
 const stats=part(body,'div','metrics')
 const rows=t.history.filter(h=>h.s===6)
 for(const [value,label] of [[rows.length,'Completed'],[driver?money(fees(rows)-costs(rows)):saved.length,driver?'Net earnings':'Saved this session']]){
 const cell=part(stats,'div','')
 part(cell,'strong','',value)
 part(cell,'small','',label)
 }
 part(body,'small','caption','Your last 10 rides')
 const links=part(body,'div','links')
 for(const [key,title,i] of driver?[['chart','Earnings',1],['wallet','Wallet',3]]:[['clock','Ride history',1],['heart','Saved routes & drivers',3]]){
 const action=add(links,title,()=>$('dock').children[i].click())
 action.innerHTML=symbols[key]+'<span>'+title+'</span>›'
 }
 const shieldSvg='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 2 4 5.5v6c0 5 3.4 9.2 8 10.5 4.6-1.3 8-5.5 8-10.5v-6L12 2Z"/><path d="m9 12 2 2 4-4"/></svg>'
 const secBtn=add(links,'Security & Login',openSecuritySettings)
 secBtn.id='openSecuritySettings'
 const secSub=eStatus==='verified'?(t.passkeyCount?`${t.passkeyCount} passkey${t.passkeyCount===1?'':'s'} · Email verified`:'Email verified · Password & passkeys'):'Verify email · Password & passkeys'
 secBtn.innerHTML=shieldSvg+'<span>Security &amp; Login<small style="display:block;font-size:12px;font-weight:400;margin-top:2px">'+secSub+'</small></span>›'
 add(body,'Sign out',()=>{$('sheet').close();$('out').click()}).className='exit'
 add(body,'Sign out of all portals',()=>portalSessions.endAll(appRole,token,logout)).className='exit'
 add(body,'Sign out all devices',async()=>{
  if(!confirm('Revoke all active sessions on every device for this account?'))return
  await call('logoutAll')
  logout()
 }).className='exit'
}
function historyPage(body,filter=0){
 $('sheet').dataset.page='history'
 const rows=t.history
 const hero=part(body,'div','rideSummary')
 part(hero,'small','eyebrow',rows.some(r=>r.monetized)?'Fares · Last 10 rides':'Estimated fares · Last 10 rides')
 if(t.productionMode&&!t.controlledBooking){
  const spot=part(body,'div','')
  fleetAPI('partnerSpot').then(({label})=>{
   if(!label||!spot.isConnected)return
   spot.className='rideSummary'
   part(spot,'small','eyebrow','Sponsored · Local partner')
   part(spot,'strong','',label)
  }).catch(()=>spot.remove())
 }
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
 part(info,'span','',h.invoice?'Group Ride · '+h.invoice.lines.length+' cars':[vehicles[h.v],done&&h.method,h.receipt?.driver].filter(Boolean).join(' · '))
 if(!done)continue
 part(info,'strong','',money(h.fare))
 const actions=part(card,'div','actions')
 if(h.invoice){
  add(actions,'View invoice',()=>receiptPage(h)).className='primary'
  for(const [i,line] of h.invoice.lines.entries())if(!line.stars)add(actions,'Rate car '+(i+1),()=>rateRide({...h,...line,fare:line.cents/100,ref:line.id.slice(0,8)}))
  continue
 }
 if(h.stars)part(actions,'b','stars','★ '+h.stars+' / 5')
 else add(actions,'Rate ride',()=>rateRide(h))
 add(actions,'View Receipt',()=>receiptPage(h)).className='primary'
 }
}
function receiptPage(h){
 if(h.s!==6)return
 const body=sheet(h.invoice?'Group Ride invoice':'Ride receipt')
 $('sheet').dataset.page='receipt'
 const paper=part(body,'article','paper')
 const mark=part(part(paper,'div','wordmark'),'span','mwMark','Mati')
 part(mark,'span','','Wheels')
 part(paper,'small','',h.testRide?'Test ride · No payment':t.productionMode?'MatiWheels · '+(h.invoice?'Group Ride invoice':'Receipt'):'Trip summary · No payment collected')
 const details=h.receipt||{}, car=details.vehicle
 const vehicle=[vehicles[h.v],car?.color,car?.make,car?.model,car?.year,car?.number].filter(Boolean).join(' · ')
 const extra=h.extra||0
 const [pickup,end]=rideStops(h)
 const rows=[['Ride ID',h.id||h.ref],['Date & time',rideTime(h)],['Passenger',details.passenger||t.name],['Driver',details.driver||'Not recorded'],['Vehicle',vehicle||'Not recorded'],['Pickup',pickup],['Drop-off',end],['Passengers',String(h.n||1)],...(h.payMode||h.exclusive?[['Booking',partySummary(h,true)]]:[]),...(h.tariff?[...(h.tariff.tier?[['Tariff tier',String(h.tariff.tier)]]:[]),['Road distance',(h.tariff.meters/1000).toFixed(2)+' km'],['Charging basis',h.tariff.basis==='passenger'?'Per passenger':'Entire ride'],...(h.tariff.sizeCents?[['Standard ride',money((h.tariff.fareCents-h.tariff.sizeCents)/100)],['6-seater (+'+h.tariff.premiumPercent+'%)',money(h.tariff.sizeCents/100)]]:[]),['Approved fare',money(h.fare)]]:[['Base fare',money(h.fare-extra)],...(extra?[['Extra pickup fee',money(extra)]]:[])]),['Payment method',h.method||'Not recorded'],['Payment status','Confirmed · Test'],['Total paid',money(h.fare)]]
 if(h.invoice){
  const bill=h.invoice
  rows.splice(0,rows.length,['Invoice',bill.id],['Date & time',rideTime(h)],['Organizer',details.passenger||t.name],
   ['Pickup',pickup],['Drop-off',end],['Passengers',String(bill.n)],
   ...bill.lines.map((line,i)=>['Car '+(i+1)+' · '+line.driver+' · '+line.n+' riders',money((line.cents+line.discount)/100)]),
   ['Subtotal',money((bill.total+bill.discount)/100)],['MatiWheels discount ('+bill.percent+'%)','−'+money(bill.discount/100)],
   ['Payment',bill.complete?'Cash · Confirmed':'Pending'],['Total paid',money(bill.total/100)])
 }
 if(h.testRide){
  const start=rows.findIndex(([label])=>label.startsWith('Payment'))
  if(start>=0)rows.splice(start)
  rows.push(['Simulated fare',money(h.fare)],['Amount paid',money(0)])
 }
 for(const [label,value] of rows){
 if(label==='Pickup'){itinerary(paper,h);continue}
 if(label==='Drop-off')continue
 const row=part(paper,'div','line')
 part(row,'span','',label)
 part(row,'strong','',value)
 }
 const text=[h.testRide?'Test ride · No payment':'MatiWheels · '+(h.invoice?'Group Ride invoice':'Receipt')+(t.productionMode?'':' · No payment collected'),...rows.map(r=>r.join(': '))].join('\n')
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

// Driver finance presentation. All amounts come from the existing pilot account
// response; credit is not a withdrawable balance or a real payment.
function walletBreakdown(body,gross,cost,completed){
 const card=part(body,'section','mwWalletBreakdown');
 const top=part(card,'div','mwWalletSectionTop');
 part(top,'h3','',t.controlledBooking?'Simulated earnings':'Earnings breakdown');
 part(top,'small','','Last 10 rides');
 const count=part(card,'div','mwWalletCount',completed+' completed '+(completed===1?'ride':'rides')+' in this history');
 for(const [id,label,value] of [['gross','Gross fares',gross],['commission','Commission deducted',cost],['net','Net earnings',gross-cost]]){
  const row=part(card,'div','mwWalletLine'+(id==='net'?' mwWalletTotal':''));
  part(row,'span','',label);
  const amount=part(row,'strong','',money(value));
  amount.dataset.walletAmount=id;
 }
 return card;
}
function walletPage(body){
 $('sheet').dataset.page='wallet';
 const rows=t.history||[],gross=fees(rows),cost=costs(rows);
 const completed=rows.filter(h=>h.s===6).length;
 const intro=part(body,'div','mwWalletIntro');
 part(intro,'span','mwTestTag','NON-CASH CREDITS');
 part(intro,'p','',t.service?'Non-cash credits are separate from paid service credits.':'Track your commission credits and ride earnings.');
 const hero=part(body,'section','mwWalletHero');
 const head=part(hero,'div','mwWalletHeroTop');
 part(head,'span','',t.controlledBooking?'Test credits':'Commission credit');
 const mark=part(head,'span','mwWalletIcon');
 mark.innerHTML=symbols.wallet;
 mark.setAttribute('aria-hidden','true');
 part(hero,'strong','mwWalletBalance',money(t.balance/100)).id='walletBalance';
 part(hero,'p','',t.controlledBooking?'One-time ₱500 for test commissions. No cash value, top-ups or automatic refills.':'Available for commission fees and sponsored placement.');
 const rate=part(hero,'div','mwWalletRate');
 rate.hidden=!!t.service;
 part(rate,'span','','Commission rate · New requests');
 part(rate,'strong','',t.currentRate+'%').id='walletRate';
 walletBreakdown(body,gross,cost,completed);
 if(t.controlledBooking)return
 const promo=part(body,'section','mwWalletPromo');
 const promoTop=part(promo,'div','mwWalletSectionTop');
 part(promoTop,'h3','','Sponsored placement');
 const state=t.ad?.state==='active'?'active':t.ad?.state==='pending'?'pending':'available';
 const capacity=t.sponsorship,policy=t.discoveryPolicy||{},limit=policy.maxActivePerVehicle||5;
 const waiting=state==='pending'&&capacity?.capacityAvailable===false;
 const status=part(promoTop,'span','mwWalletStatus',state==='active'?'Active':waiting?'Waiting for slot':state==='pending'?'Pending':'Optional');
 status.dataset.state=state;
 promo.dataset.sponsorship=state;
 if(capacity)part(promo,'small','',capacity.activeCount+' / '+limit+' active sponsors · '+vehicles[t.vehicle]+' · Mati City');
 if(state==='active'){
  part(promo,'p','','Your placement is active until '+new Date(t.ad.ends).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' PHT.');
 }else if(state==='pending'){
  part(promo,'p','',(capacity?.queuePosition?'Queue position '+capacity.queuePosition+'. ':'')+'Your placement has not started and no non-cash credits have been deducted. Activation requires an available slot and Super Admin approval.');
  add(promo,'Withdraw sponsorship request',()=>accountAction('withdrawAd',{})).className='mwWalletSecondary';
 }else{
  const price=part(promo,'div','mwWalletPrice');
  part(price,'strong','','₱25');
  part(price,'span','','Non-cash credits · 24 hours');
  part(promo,'p','','Request optional shared advertising. Your request joins a queue; credits are deducted only when a slot is available and Super Admin activates your placement.');
  add(promo,'Request sponsored placement',()=>{if(confirm('Request 24 hours of shared advertising for ₱25 in non-cash credits? Credit is deducted only at activation after a slot is available and Super Admin approves. One Sponsored · Ad card is shared by eligible sponsors; ratings, earned badges and automatic ride assignment are unaffected. Exposure and bookings are not guaranteed.'))accountAction('promote',{amount:25})}).className='primary';
 }
 part(promo,'small','','One Sponsored · Ad card is shown at a time. Up to '+limit+' active sponsors share your vehicle type across Mati City, rotating when eligible.');
 part(promo,'small','','Advertising does not change ratings, earned badges or automatic ride assignment. Exposure and bookings are not guaranteed.');
 const notice=part(body,'div','mwWalletNotice');
 const info=part(notice,'span','mwWalletNoticeIcon','i');info.setAttribute('aria-hidden','true');
 const copy=part(notice,'div','');
 part(copy,'strong','','Non-cash credits only');
 part(copy,'p','',t.service?'Sponsored placements use only non-cash credits.':'Ask Super Admin for non-cash credits. No real payments, transfers or withdrawals.');
}
function driverEarningsPage(body){
 $('sheet').dataset.page='earnings';
 const rows=t.history||[],gross=fees(rows),cost=costs(rows),completed=rows.filter(h=>h.s===6).length;
 const summary=part(body,'section','mwWalletHero');
 part(summary,'span','mwTestTag',t.controlledBooking?'TEST RIDES · NO PAYOUT':'ESTIMATED EARNINGS');
 part(summary,'p','','Net earnings · Last 10 rides');
 part(summary,'strong','mwWalletBalance',money(gross-cost));
 part(summary,'p','',completed+' completed '+(completed===1?'ride':'rides'));
 walletBreakdown(body,gross,cost,completed);
 part(body,'h3','mwEarningsHeading','Ride activity');
 if(!rows.length){
  const empty=part(body,'div','journey');
  part(empty,'strong','','No rides yet');
  part(empty,'p','','Completed and cancelled rides will appear here.');
 }
 for(const h of rows){
  const card=part(body,'article','journey');
  const top=part(card,'div','between');
  part(top,'time','',rideTime(h));
  part(top,'span',h.s===6?'badge':'',h.s===6?'Completed':'Cancelled or expired');
  part(card,'small','','Ride '+h.ref);
  if(h.s!==6)continue;
  itinerary(card,h);
  part(card,'small','',h.method+' · Gross '+money(driverGross(h))+' · Fee '+h.rate+'% ('+money(commission(h))+')'+(h.discountCents?' · MatiWheels credit '+money(h.discountCents/100):''));
  const net=part(card,'div','mwWalletLine mwWalletTotal');
  part(net,'span','','Net earnings');
  part(net,'strong','',money(driverGross(h)-commission(h)));
 }
}
