const sedanPath='/passenger/cityride.webp'
const wheelArrow='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
$('art').innerHTML='<img alt="" src="'+sedanPath+'">'
v=0;capacity()
$('map').insertAdjacentHTML('beforebegin',`<div id="explore" hidden>
<h1 id="hello"></h1>
<button id="lastReceipt" hidden></button>
<button id="routeJump"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><span>Where to?<small id="locations"></small></span>${wheelArrow}</button>
<div id="feature"><small>Ride type · Illustration</small><div class="split"><strong id="carName"></strong><span id="seats"></span></div>
<button id="openImage" aria-label="View vehicle details"><img id="rideImage" alt=""></button><div class="split"><div><small>Test estimate</small><div id="fareTime"></div></div><button id="rideJump">View details ${wheelArrow}</button></div></div>
<h2>Pickup &amp; destination</h2></div>`)
$('feature').before($('cars'))
$('routeJump').onclick=$('rideJump').onclick=()=>($('map').hidden?$('form'):$('map')).scrollIntoView({block:'start'})
let wanted=null,confirmedCar=null,homeSeq=0,homeList=[],homePhoto=null
function vehicleLine(c){
 const badge=c.sponsored || /sponsor/i.test(c.badge||'') ? 'Sponsored · Paid placement' :
  c.badge || (c.votes>=3 && c.rating>=4.8 ? 'Top rated' : '')
 return [badge,c.driver,c.rating?'★ '+c.rating+' ('+c.votes+')':'New',c.previous?'Previous driver':'',c.far?'Distant pickup':'Online'].filter(Boolean).join(' · ')
}
$('feature').insertAdjacentHTML('afterend','<div id="choices"></div><button id="pastDrivers">♡ Previous & preferred drivers</button>')
$('rideImage').after(Object.assign(document.createElement('span'),{id:'noPic'}))
$('feature').querySelector('small').id='suggestion'
function bookChoice(car){
 if(!t?.approved){$('rideDetails').close();v=choice;capacity();openPassenger('signin');return}
 if(busy||t.trip)return
 if(!draft&&$('a').value===$('b').value)return alert('Choose different stops first.')
 if(+$('n').value>[4,1,2][choice])return alert('Select a vehicle with enough seats.')
 if(car&&(!car.ref||car!==confirmedCar||car.seats<+$('n').value))return
 if(car&&!confirm('Request '+car.driver+' for '+$('rdCost').textContent+' via '+method+'? Any extra pickup fee requires your separate approval.'))return
 if(!car&&!confirm('Request any eligible nearby driver? Your assigned driver may differ from this preview.'))return
 if(draft&&!confirm('Share this pickup with the driver after acceptance?'))return
 $('rideDetails').close();v=choice;capacity()
 call('request',{...selection(),pin:draft,method,target:car?.ref||null})
}
function openChoice(j,ref){
 wanted=ref||null;displayRide(j)
}
async function suggestions(){
 if(!t||t.trip||!t.approved||driver)return
 const seq=++homeSeq
 const el=$('choices'),image=$('rideImage'),no=$('noPic')
 const route=JSON.stringify({...selection(),pin:draft})
 if(suggestions.route!==route){
  suggestions.route=route;image.hidden=true;no.hidden=false;no.textContent='Checking availability…'
  $('carName').textContent=vehicles[v];$('seats').textContent='';$('suggestion').textContent='Suggested rides';el.replaceChildren();homeList=[]
 }
 try{
  const data=await fleetAPI('preview',{...selection(),pin:draft,known:homePhoto?.tag})
  if(seq!==homeSeq||!t||t.trip)return
  const c=data.available;homeList=c?[c,...(data.choices||[]).filter(x=>x.ref!==c.ref)]:[];el.replaceChildren()
  $('suggestion').textContent=c?vehicleLine(c):'No eligible drivers online nearby'
  $('carName').textContent=c?c.model:vehicles[v]
  $('seats').textContent=c?c.color+' · '+c.seats+' seats':''
  if(c?.jpeg)homePhoto=c
  if(!c?.tag)homePhoto=null
  image.hidden=!c?.tag||c.tag!==homePhoto?.tag
  if(image.hidden)image.removeAttribute('src')
  if(!image.hidden){image.src='data:image/jpeg;base64,'+homePhoto.jpeg;image.alt=c.model+' exterior'}
  no.hidden=!image.hidden;no.textContent=c?'No vehicle photo yet':'Check another ride type or request a nearby driver.'
  for(const other of homeList.slice(1))add(el,other.model+' · '+other.color+'\n'+vehicleLine(other),()=>openChoice(v,other.ref))
 }catch(e){
  if(seq!==homeSeq)return
  homeList=[];el.replaceChildren();image.hidden=true;no.hidden=false;no.textContent=e.message;$('carName').textContent=vehicles[v];$('seats').textContent='';$('suggestion').textContent='Check route or refresh'
 }
}
setInterval(()=>{if(!document.hidden&&!$('rideDetails').open)suggestions()},20000)
async function previousDrivers(){
 const box=sheet('Previous drivers')
 add(box,'Checking availability…')
 try{
  const res=await fleetAPI('previous')
  if($('heading').textContent!=='Previous drivers')return
  box.replaceChildren()
  if(!res.drivers.length)add(box,'Drivers appear here after your first settled trip.')
  const search=document.createElement('input')
  search.type='search';search.placeholder='Search name or vehicle';search.setAttribute('aria-label',search.placeholder)
  const list=document.createElement('div');box.append(search,list)
  function render(){
   list.replaceChildren()
   for(const c of res.drivers.slice().sort((a,b)=>Number(b.preferred)-Number(a.preferred))){
   if(![c.driver,c.color,c.model].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()))continue
   const box=document.createElement('section');list.append(box)
   add(box,(c.preferred?'♥ ':'')+c.driver+' · '+c.status+' · '+c.color+' '+c.model)
   add(box,c.preferred?'Remove preference':'Set as preferred',async()=>{
    try{await fleetAPI('prefer',{id:c.link,on:!c.preferred});previousDrivers()}catch(e){alert(e.message)}
   })
   if(c.status==='Online')add(box,'Preview this driver',()=>{$('sheet').close();openChoice(c.v,c.ref)})
   }
   if(res.drivers.length&&!list.childElementCount)add(list,'No matches.')
  }
  search.oninput=render;render()
  add(box,'Refresh availability',previousDrivers)
 }catch(e){box.textContent=e.message}
}
$('pastDrivers').onclick=previousDrivers

function passengerHome(edit,q,a,b,pin){
 show('explore',edit)
 if(edit&&$('rideDetails').open){wanted=confirmedCar?.ref||wanted;displayRide(choice)}
 show('title',!edit)
 if(!edit){homeSeq++;homeList=[];homePhoto=null;suggestions.route='';$('rideDetails').close();return}
 $('hello').textContent='Hello, '+(t.name||'rider').trim().split(/\s+/)[0]+'!'
 const last=t.history.find(h=>h.s===6)
 show('lastReceipt',!!last)
 if(last){
  $('lastReceipt').textContent='Latest receipt  ·  '+money(last.fare)+'  ›'
  $('lastReceipt').onclick=()=>receiptPage(last)
 }
 $('locations').textContent=(pin?'Custom pickup':places[a])+' → '+places[b]
 $('fareTime').textContent=!pin&&a===b?'Select stops':'₱'+q.fare+' · '+q.minutes+' min'
 suggestions()
}
artwork[2]='/passenger/pedicab.webp'
artwork[0]=sedanPath
document.body.insertAdjacentHTML('beforeend',`<dialog id="rideDetails" aria-labelledby="rideHeading">
<div class="rdLayout">
<div class="rdTop"><button id="rdBack" aria-label="Back">‹</button><strong id="rideHeading"></strong><button id="rdHeart" aria-label="Favorite this ride type">♡</button></div>
<div class="rdStage"><img id="rdPhoto" alt=""><div><button id="rdPrev" aria-label="Previous ride type">‹</button><span></span><button id="rdNext" aria-label="Next ride type">›</button></div></div>
<section class="rdInfo"><small>MatiWheels · Mati City</small><h2 id="rdName"></h2><p id="rdAbout"></p>
<div id="rdAlternatives" hidden></div><section id="rdVehicleDetails" hidden><h3>Vehicle details</h3><div class="rdFacts"><div>Manufacturer<strong id="rdMake"></strong></div><div>Model<strong id="rdModel"></strong></div><div>Model year<strong id="rdYear"></strong></div><div>Color<strong id="rdColor"></strong></div></div></section><h3>Trip overview</h3>
<div class="rdStats"><div><svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 7 0 0 1 16 0v2"/></svg>Capacity<strong id="rdSeats"></strong></div>
<div><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>Trip time<strong id="rdTime"></strong></div>
<div><svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h4"/></svg>Payment<strong id="rdPay"></strong></div></div>
<p id="rdRoute"></p></section>
<div class="rdBottom"><div class="split">Estimated test fare<strong id="rdCost"></strong></div><button id="rdBook"><span></span><i>${wheelArrow}</i></button></div>
</div></dialog>`)
$('rdBook').after(Object.assign(document.createElement('button'),{id:'anyDriver',textContent:'Request any nearby driver'}))
$('anyDriver').onclick=()=>bookChoice(null)
let choice=0,previewIntent=new URLSearchParams(location.search).get('details')==='pedicab'
const fav=()=>Number(sessionStorage.getItem('mwRideFavorite')??-1)
let previewSeq=0,latestPhoto=null
$('rdPhoto').insertAdjacentHTML('afterend','<strong id="photoNotice"></strong>')
$('rdAbout').insertAdjacentHTML('afterend','<div id="driverInfo" aria-live="polite"></div>')
const rdDialog=$('rideDetails')
$('rdVehicleDetails').before(Object.assign(document.createElement('button'),{id:'rdRefresh',textContent:'Refresh available vehicles'}))
$('rdRefresh').onclick=()=>{wanted=null;displayRide(choice)}
function renderAlternativeCars(cars,selected,j){
 const list=$('rdAlternatives');list.replaceChildren()
 const alternatives=cars.filter(c=>c.ref&&c.ref!==selected?.ref&&c.seats>=+$('n').value)
 list.hidden=!alternatives.length
 if(!alternatives.length)return
 const heading=document.createElement('h3');heading.textContent='Other available vehicles';list.append(heading)
 for(const c of alternatives){
  const item=document.createElement('button');item.type='button';item.className='rdAlternative'
  const name=document.createElement('strong');name.textContent=[c.make,c.model].filter(Boolean).join(' ')
  const meta=document.createElement('small');meta.textContent=[c.color,c.year,c.seats+' seats',vehicleLine(c)].filter(Boolean).join(' · ')
  item.append(name,meta);item.onclick=()=>openChoice(j,c.ref);list.append(item)
 }
}
function setDetailState(state){
 rdDialog.dataset.availability=state
 $('rdVehicleDetails').hidden=state!=='available'
 $('rdRefresh').hidden=!['empty','error'].includes(state)
 $('rdSeats').parentElement.hidden=state!=='available'&&state!=='illustration'
 $('rdHeart').disabled=state!=='available'&&state!=='illustration'
 if(state!=='available'){$('rdAlternatives').hidden=true;$('rdAlternatives').replaceChildren()}
}
$('rideDetails').addEventListener('close',()=>{previewSeq++;latestPhoto=null;$('rdPhoto').removeAttribute('src')})
async function updateAvailable(j,count){
 confirmedCar=null
 setDetailState(t?.approved?'checking':'illustration')
 $('anyDriver').hidden=true
 $('rdBook').disabled=!!t?.approved
 if(t?.approved)$('rdBook').firstElementChild.textContent='Checking availability…'
 const seq=++previewSeq,info=$('driverInfo'),notice=$('photoNotice'),photo=$('rdPhoto')
 function empty(msg){
  photo.removeAttribute('src');photo.hidden=true;notice.hidden=false;notice.textContent=msg
 }
 if(t?.approved&&((!draft&&$('a').value===$('b').value)||+$('n').value>count)){
  setDetailState('invalid');$('anyDriver').hidden=true;empty('Check trip details')
  info.textContent=+$('n').value>count?'Not enough seats. Choose another vehicle.':'Choose different stops.'
  $('rdBook').firstElementChild.textContent='Unavailable';return
 }
 if(!t?.approved){
  info.textContent='Sign in to see available drivers. Illustration only.'
  notice.hidden=true;photo.hidden=false;return
 }
 empty('Checking availability…')
 info.textContent='Looking for an approved driver near pickup…'
 $('rideHeading').textContent='Available vehicles'
 $('rdName').textContent='Checking '+vehicles[j].toLowerCase()+' availability'
 $('rdAbout').textContent='Searching for vehicles that can serve your trip.'
 try{
  const result=await fleetAPI('preview',{...selection(),v:j,n:count,pin:draft,target:wanted,known:latestPhoto?.tag})
  if(seq!==previewSeq||!$('rideDetails').open)return
  const car=result.available
  if(!car||!car.ref||(wanted&&car.ref!==wanted)||car.seats<count){
   setDetailState('empty');empty(wanted?'This driver is unavailable':'No available '+vehicles[j].toLowerCase()+' nearby')
   $('rdName').textContent=wanted?'Selected driver unavailable':'No matching vehicles'
   $('rdAbout').textContent='No vehicle is confirmed for this trip. Try another ride type or refresh availability.'
   info.textContent='Only eligible online drivers with enough seats near your pickup are shown.'
   $('rdBook').firstElementChild.textContent='Driver unavailable'
   renderAlternativeCars(result.choices||[],null,j);return
  }
  setDetailState('available');$('anyDriver').hidden=false
  confirmedCar=car;$('rdBook').disabled=false;$('rdBook').firstElementChild.textContent='Request '+car.driver
  $('rideHeading').textContent='Vehicle details'
  $('rdName').textContent=car.make&&car.model&&!car.model.toLowerCase().startsWith(car.make.toLowerCase())?car.make+' '+car.model:car.model
  $('rdMake').textContent=car.make||'Not provided'
  $('rdModel').textContent=car.model||'Not provided'
  $('rdYear').textContent=car.year||'Not provided'
  $('rdColor').textContent=car.color||'Not provided'
  $('rdSeats').textContent=car.seats+(car.seats===1?' seat':' seats')
  $('rdAbout').textContent=[car.color,car.year,vehicles[j]].filter(Boolean).join(' · ')
  info.replaceChildren()
  const driverLabel=document.createElement('small');driverLabel.textContent='Available driver'
  const driverName=document.createElement('strong');driverName.textContent=car.driver
  const driverMeta=document.createElement('span');driverMeta.textContent=vehicleLine({...car,driver:null})+' · Pilot approved'+(car.far?' · Over 5 km away. Any extra pickup fee requires your approval.':'')
  info.append(driverLabel,driverName,driverMeta)
  renderAlternativeCars(result.choices||[],car,j)
  if(car.jpeg)latestPhoto={tag:car.tag,jpeg:car.jpeg}
  if(!car.tag||car.tag!==latestPhoto?.tag){empty('No vehicle photo yet');return}
  photo.src='data:image/jpeg;base64,'+latestPhoto.jpeg;photo.alt='Driver-shared '+car.model+' exterior';photo.hidden=false;notice.hidden=true
 }catch(e){if(seq===previewSeq){setDetailState('error');$('rdName').textContent='Availability could not be checked';$('rdBook').firstElementChild.textContent='Check route';empty('Cannot check availability');info.textContent=e.message}}
}
setInterval(()=>{if(!document.hidden&&$('rideDetails').open&&t?.approved){wanted=confirmedCar?.ref||wanted;displayRide(choice)}},15000)

function displayRide(i){
 choice=(i+3)%3
 const j=choice,cap=[4,1,2][j],count=Math.min(cap,+$('n').value||1),from=+$('a').value,to=+$('b').value
 const q=draft?customFare(draft,to,j,count):quote(from,to,j,count)
 const invalid=!draft&&from===to
 $('rideHeading').textContent=vehicles[j]+' details'
 $('rdName').textContent=['City car','Motorcycle','Pedicab'][j]
 if(!t?.approved)$('rdPhoto').src=artwork[j]
 $('rdPhoto').alt=vehicles[j]+' illustration'
 $('rdAbout').textContent=['A private ride for small groups, with space for up to four passengers.','A compact ride for one passenger on short trips around Mati.','A compact three-wheeler with a covered passenger bench for short trips around Mati.'][j]
 $('rdSeats').textContent=cap+(cap===1?' seat':' seats')
 $('rdTime').textContent=invalid?'—':q.minutes+' min'
 $('rdPay').textContent=method
 $('rdRoute').textContent=(draft?'Custom pickup':places[from])+' → '+places[to]+' · '+count+(count===1?' rider':' riders')
 $('rdCost').textContent=invalid?'Set route':'₱'+q.fare
 $('rdHeart').textContent=fav()===j?'♥':'♡'
 $('rdHeart').setAttribute('aria-pressed',fav()===j)
 $('rdBook').firstElementChild.textContent=t?.approved?'Continue to booking':'Sign in to book'
 if(!$('rideDetails').open)$('rideDetails').showModal()
 updateAvailable(j,count)
}
$('rdPrev').onclick=()=>openChoice(choice-1)
$('rdNext').onclick=()=>openChoice(choice+1)
$('rdBack').onclick=()=>$('rideDetails').close()
$('rdHeart').onclick=()=>{
 if(fav()===choice)sessionStorage.removeItem('mwRideFavorite')
 else sessionStorage.setItem('mwRideFavorite',choice)
 wanted=confirmedCar?.ref||wanted;displayRide(choice)
}
$('rdBook').onclick=()=>{if(!t?.approved||confirmedCar)bookChoice(confirmedCar)}
$('rideJump').onclick=$('openImage').onclick=()=>openChoice(v,homeList[0]?.ref)
if(fav()>=0&&fav()<3){v=fav();capacity()}
if(previewIntent){previewIntent=false;displayRide(2)}
