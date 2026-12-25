const sedanPath='/passenger/cityride.webp'
const wheelArrow='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
v=0;capacity()
// Home content must sit outside the bounded, clipped map canvas.
$('note').insertAdjacentHTML('afterend',`<div id="explore" hidden>
<article id="feature" aria-labelledby="carName">
<div class="homeFeatureTop"><span class="homeEyebrow">Suggested ride</span><span id="featureStatus" class="homeStatus"></span></div>
<div class="homeVehicle"><button id="openImage" aria-label="View vehicle details"><img id="rideImage" alt=""></button>
<div class="homeVehicleCopy"><strong id="carName"></strong><span id="seats"></span><small id="suggestion">Finding a driver</small><span id="featureRating"></span></div></div>
<small id="featureBadge" hidden></small>
<div class="homeFeatureFoot"><div><small>Estimated test fare</small><div id="fareTime"></div></div><button id="rideJump">View details ${wheelArrow}</button></div></article>
</div>`)
$('feature').before($('cars'))
$('cars').setAttribute('role','group')
$('cars').setAttribute('aria-label','Choose a ride type')
$('rideJump').onclick=()=>($('map').hidden?$('form'):$('map')).scrollIntoView({block:'start'})
const directoryPinNames=new WeakMap()
function installPlaceSearch(){
 let index=globalThis.mwLocationIndex||(globalThis.mwLocationIndex=globalThis.matiPlaceSearch.create())
 const RECENT_KEY='mwRecentPlaces',FAV_KEY='mwFavoritePlaces'
 const loadIds=key=>{try{const a=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(a)?a.filter(Number.isInteger):[]}catch{return []}}
 const saveIds=(key,list)=>{try{localStorage.setItem(key,JSON.stringify(list))}catch{}}
 let recents=loadIds(RECENT_KEY),favorites=loadIds(FAV_KEY)
 const box=document.createElement('details')
 box.id='placeSearch'
 box.innerHTML=`<summary>Close search</summary>
 <div class="placeTabs" role="group" aria-label="Choose pickup or destination"><button type="button">Pickup</button><button type="button">Destination</button></div>
 <input type="search" aria-label="Search Mati locations" placeholder="Place, street, barangay or landmark" autocomplete="off">
 <div class="placeToolbar">
  <button type="button" class="placePinBtn">Set on map</button>
  <button type="button" class="placeFavBtn" aria-label="Save place to favorites">☆ Save</button>
 </div>
 <div class="placeFilters" role="group" aria-label="Filter places"></div>

 <small role="status" aria-live="polite"></small><div class="placeResults"></div>
 <div class="placeSourceRow"><small class="placeSource">Selecting a destination sends both stops to the routing service for a road preview. Area and street pins are approximate. © OpenStreetMap contributors · <a href="/places-license.txt" target="_blank" rel="noopener">Overture Maps</a></small><button type="button" class="placeSuggestBtn">Suggest place</button></div>`
 $('form').prepend(box)

 const noteBox=document.createElement('div')
 noteBox.id='pickupNoteBox'
 noteBox.innerHTML='<input id="pickupNote" type="text" maxlength="160" aria-label="Pickup instructions" placeholder="Pickup instructions (gate, landmark, building…)" autocomplete="off">'
 $('form').append(noteBox)
 $('pickupNote').addEventListener('input',e=>{pickupNoteValue=e.target.value})

 const suggestDialog=document.createElement('dialog')
 suggestDialog.id='suggestPlaceDialog'
 suggestDialog.setAttribute('aria-label','Suggest a missing place in Mati City')
 suggestDialog.innerHTML=`<h3>Suggest a Mati City place</h3>
  <p>Submit a verified landmark, purok, street or business for Super Admin review. Uses your current pickup/map pin.</p>
  <label>Place name<input name="name" type="text" maxlength="100" required placeholder="e.g. Purok Santan Hall"></label>
  <label>Category<select name="category"><option>Landmark</option><option>Barangay Hall</option><option>Neighbourhood</option><option>Street · approximate</option><option>School</option><option>Clinic</option><option>Resort</option><option>Restaurant</option><option>Convenience</option><option>Place of worship</option></select></label>
  <label>Address / Barangay hint<input name="address" type="text" maxlength="140" placeholder="Purok, street or barangay"></label>
  <label>Notes<input name="note" type="text" maxlength="200" placeholder="Entrance or road access details"></label>
  <small data-suggest-coords></small>
  <div data-suggest-status role="status" aria-live="polite"></div>
  <div class="suggestActions"><button type="button" data-suggest-cancel>Cancel</button><button type="button" data-suggest-submit class="primary">Submit for review</button></div>`
 document.body.append(suggestDialog)
 const suggestStatus=suggestDialog.querySelector('[data-suggest-status]')
 const suggestCoords=suggestDialog.querySelector('[data-suggest-coords]')
 let suggestPoint=null
 suggestDialog.querySelector('[data-suggest-cancel]').onclick=()=>suggestDialog.close()
 suggestDialog.querySelector('[data-suggest-submit]').onclick=async()=>{
  if(!t?.approved||!token){suggestStatus.textContent='Sign in first to suggest a location.';return}
  const name=suggestDialog.querySelector('[name=name]').value.trim()
  const category=suggestDialog.querySelector('[name=category]').value
  const address=suggestDialog.querySelector('[name=address]').value.trim()
  const noteText=suggestDialog.querySelector('[name=note]').value.trim()
  if(name.length<2){suggestStatus.textContent='Enter a location name.';return}
  if(!suggestPoint){suggestStatus.textContent='Choose a pin inside Mati City first.';return}
  const btn=suggestDialog.querySelector('[data-suggest-submit]')
  btn.disabled=true;suggestStatus.textContent='Submitting…'
  try{
   const res=await fleetAPI('suggestLocation',{name,category,address,note:noteText,lat:suggestPoint[0],lon:suggestPoint[1]})
   suggestStatus.textContent='Submitted for review'+(res.barangay?' ('+res.barangay+')':'')+'.'
   suggestDialog.querySelector('[name=name]').value=''
   suggestDialog.querySelector('[name=address]').value=''
   suggestDialog.querySelector('[name=note]').value=''
   setTimeout(()=>{if(suggestDialog.open)suggestDialog.close()},1100)
  }catch(e){suggestStatus.textContent=e.message||'Could not submit suggestion.'}
  finally{btn.disabled=false}
 }

 const input=box.querySelector('input'),status=box.querySelector('[role=status]'),results=box.querySelector('.placeResults')
 const tabs=[...box.querySelectorAll('.placeTabs button')],filters=box.querySelector('.placeFilters'),fields={}
 const pinBtn=box.querySelector('.placePinBtn'),favBtn=box.querySelector('.placeFavBtn')
 let field,category='all'

 function indexPlaceAliases(){
  // Add passenger search aliases on initial load and after catalog updates.
  for(const entry of index.entries){
   const aliases=[]
   if(/^(School|College|University|Hospital)/.test(entry.category)){
    const initials=entry.name.split(/[^A-Za-z0-9]+/).filter(Boolean).map(word=>word[0]).join('')
    if(initials.length>=3)aliases.push(initials)
   }
   if(/^Saint /i.test(entry.name))aliases.push(entry.name.replace(/^Saint /i,'St '))
   if(entry.name.includes(' '))aliases.push(entry.name.replace(/ +/g,''))
   for(const alias of aliases){
    const key=globalThis.matiPlaceSearch.normalize(alias)
    if(!entry.nameKeys.includes(key)){
     entry.nameKeys.push(key)
     entry.tokens.push(...key.split(' '))
    }
   }
  }
 }
 indexPlaceAliases()

 const origin=()=>field==='b'?(draft||stops[+$('a').value]||globalThis.matiLocations[+$('a').value]?.slice(1,3)):(gpsPin||draft||null)
 function activePlaceId(){return field?+$(field).value:null}
 function syncFavBtn(){
  const id=activePlaceId()
  const saved=Number.isInteger(id)&&favorites.includes(id)
  favBtn.textContent=saved?'★ Saved':'☆ Save'
  favBtn.setAttribute('aria-pressed',String(saved))
 }
 const shortcutBox=part($('app'),'div','bookingQuick')
 function shortcuts(){
  shortcutBox.replaceChildren()
  const row=part(shortcutBox,'div','quickRow')
  for(const name of ['Home','Work']){
   const key='mw.stop.'+name
   const stored=portalSessions.tab.getItem(key)
   const stop=stored!==null?index.get(+stored):null
   const b=add(row,name,()=>{
    if(stop)return selectEntry(stop,'b')
    if(destDraft||!confirm('Save '+places[+$('b').value]+' as '+name+' in this tab?')){
     openField('b');return
    }
    portalSessions.tab.setItem(key,$('b').value);shortcuts()
   })
   const icon=name==='Home'?'M3 10 12 3 21 10V21H15V14H9V21H3Z':'M3 7H21V21H3ZM8 7V3H16V7M3 12H21M12 11V15'
   b.insertAdjacentHTML('afterbegin',`<svg aria-hidden="true" viewBox="0 0 24 24" stroke-linejoin="round"><path d="${icon}"/></svg>`)
   b.title=stop?.name||'Save current destination'
   if(stop){
    b.setAttribute('aria-label',name+' · '+stop.name)
    add(row,'×',()=>{portalSessions.tab.removeItem(key);shortcuts()}).setAttribute('aria-label','Remove '+name)
   }
  }
  const recent=recents.map(id=>index.get(id)).filter(Boolean).slice(0,2)
  if(recent.length)part(shortcutBox,'small','','Recent')
  for(const entry of recent)add(shortcutBox,entry.name,()=>selectEntry(entry,'b'))
 }
 shortcuts()
 function selectEntry(entry,targetField=field){
  if(t?.trip||driver||!targetField)return
  if(targetField==='b')destDraft=null
  $(targetField).value=entry.id
  $(targetField).dispatchEvent(new Event('change',{bubbles:true}))
  recents=[entry.id,...recents.filter(x=>x!==entry.id)].slice(0,6)
  saveIds(RECENT_KEY,recents);shortcuts()
  refresh();box.open=false
  fields[targetField].focus({preventScroll:true})
  $('app').closest('main').scrollTop=0
 }
 function refresh(){
  for(const id of ['a','b']){
   const entry=index.get($(id).value)
   const customA=id==='a'&&draft
   const customB=id==='b'&&destDraft
   const button=fields[id]
   if(id==='a'&&!draft&&pickup.mode!=='manual'&&!t?.trip){
    button.querySelector('strong').textContent='Current location'
    button.querySelector('small').textContent=pickupProblem()
    button.setAttribute('aria-label','Pickup: Current location. '+pickupProblem()+' Search to change.')
    button.disabled=false
    continue
   }
   button.querySelector('strong').textContent=customA?(directoryPinNames.get(draft)||pickupLabel()):customB?(directoryPinNames.get(destDraft)||destLabel()):entry?.name||places[+$(id).value]||''
   button.querySelector('small').textContent=customA
    ?[readablePinAddress(draft),draft===gpsPin?'GPS ±'+gpsMeters+' m':'Selected pin'].filter(Boolean).join(' · ')
    :customB?[readablePinAddress(destDraft),'Selected pin'].filter(Boolean).join(' · ')
    :[entry?.barangay?'Brgy. '+entry.barangay:'',entry?.area&&entry.area!==entry.barangay?entry.area:'',entry?.detail].filter(Boolean).join(' · ')
   button.disabled=!!t?.trip||driver
   button.setAttribute('aria-label',(id==='a'?'Pickup: ':'Destination: ')+(customA?(directoryPinNames.get(draft)||pickupLabel()):customB?(directoryPinNames.get(destDraft)||destLabel()):entry?.label||places[+$(id).value])+'. Search to change')
  }
  if($('pickupNote'))$('pickupNote').disabled=!!t?.trip||driver
 }
 for(const id of ['a','b']){
  const select=$(id),button=document.createElement('button')
  button.type='button';button.id='placeField'+id.toUpperCase();button.className='placeField'
  button.innerHTML='<strong></strong><small></small>'
  button.setAttribute('aria-expanded','false')
  button.setAttribute('aria-controls','placeSearch')
  button.onclick=()=>openField(id)
  select.classList.add('placeNative');select.tabIndex=-1;select.setAttribute('aria-hidden','true')
  select.after(button);select.closest('label').htmlFor=button.id
  select.addEventListener('change',refresh)
  fields[id]=button
 }
 globalThis.refreshPlaceFields=refresh
 globalThis.mwOnLocationsUpdated=overrides=>{
  index=globalThis.mwLocationIndex||globalThis.matiPlaceSearch.create(globalThis.matiLocations||[],{overrides})
  indexPlaceAliases()
  if(box.open)render()
  refresh()
 }
 for(const option of index.categories){
  const button=document.createElement('button')
  button.type='button';button.textContent=option.label;button.dataset.category=option.id
  button.onclick=()=>{category=option.id;render()}
  filters.append(button)
 }
 pinBtn.onclick=()=>{
  if(t?.trip||driver||!field)return
  const target=field
  box.open=false
  view?.pinMode?.(target)
  pickupNotice=target==='b'?'Tap or drag the B pin on the map to set your destination.':'Tap or drag the A pin on the map to set your pickup.'
  note(pickupNotice)
  $('mapStage')?.scrollIntoView({block:'start'})
 }
 favBtn.onclick=()=>{
  const id=activePlaceId()
  if(!Number.isInteger(id))return
  if(favorites.includes(id))favorites=favorites.filter(x=>x!==id)
  else favorites=[id,...favorites].slice(0,10)
  saveIds(FAV_KEY,favorites)
  render()
 }
 box.querySelector('.placeSuggestBtn').onclick=()=>{
  suggestPoint=draft||destDraft||(pickup.mode==='manual'&&stops[+$('a').value])
  if(!suggestPoint)return alert('Select a point on the map first.')
  const addr=readablePinAddress(suggestPoint)
  suggestCoords.textContent='Pin: '+suggestPoint[0].toFixed(5)+', '+suggestPoint[1].toFixed(5)+(addr?' · '+addr:'')
  suggestStatus.textContent=''
  suggestDialog.showModal()
 }
 // Address-only suggestions never receive a ride ID. The passenger sets the entrance.
 const school='Davao Oriental Institute of Technology'
 const avenue=globalThis.matiLocations.find(row=>row[0]==='Don Mariano Marcos Avenue')
 const hints=avenue&&globalThis.matiPlaceSearch.create([], {overrides:[{
  id:0,name:school,category:'College',lat:avenue[1],lon:avenue[2],
  aliases:['DOIT','DOIT College of Mati','D.O.I.T.','Engineering school'],
  address:'Don Mariano Marcos Avenue, Sainz'
 }]})
 function render(){
  const from=origin(),query=input.value.trim(),options={category,origin:from}
  const search=index.search(query,options)
  const browse=!query&&category==='all'
  const ordered=[],seen=new Set()
  function group(title,entries){
   let first=true
   for(const entry of entries){
    if(!entry||entry.ids.some(id=>seen.has(id)))continue
    entry.ids.forEach(id=>seen.add(id))
    ordered.push({entry,title:first?title:''})
    first=false
   }
  }
  if(browse){
   group('Favorites',favorites.slice(0,5).map(id=>index.get(id)))
   group('Recent',recents.slice(0,3).map(id=>index.get(id)))
  }
  const hint=hints?.search(query,options)
  if((query.length>=2||category==='schools')&&hint?.matches.length&&!hint.similar&&
     !index.entries.some(e=>/^(doit college|davao oriental institute of technology)/i.test(e.name))){
   ordered.push({hint:true})
  }
  group(browse?(from?'Nearby':'All places'):'',/^doit$/i.test(query)?search.matches.filter(e=>e.category!=='Doityourself'):search.matches)
  if(ordered[0]?.hint&&query&&!/^(doit|d\.o|davao oriental inst|engineering school)/i.test(query)){
   const suggestion=ordered.shift()
   ordered.splice(Math.min(ordered.length,4),0,suggestion)
  }
  // A listing with only an approximate point always requires a map handoff.
  const directory=globalThis.matiDirectory?.search(query,category,from)||[]
  const split=globalThis.matiPlaceSearch.normalize(query)
  const leading=[],remaining=[]
  for(const listing of directory){
   const item={listing}
   if(split&&(listing.key===split||search.similar))leading.push(item)
   else remaining.push(item)
  }
  const matches=[...leading,...ordered,...remaining]
  for(const button of filters.children)button.setAttribute('aria-pressed',String(button.dataset.category===category))
  syncFavBtn()
  box.querySelector('.missingPlace')?.remove()
  results.replaceChildren();box.scrollTop=0
  const coordinates=input.value.trim().match(/^([+-]?\d{1,2}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)$/)
  if(coordinates){
   const point=coordinates.slice(1).map(Number)
   const area=globalThis.matiArea?.name(point)
   if(!area){status.textContent='This pin is outside Mati City. Check latitude and longitude.';return}
   const button=document.createElement('button')
   button.type='button'
   const title=document.createElement('strong'),detail=document.createElement('small')
   title.textContent='Use pin in '+area
   detail.textContent=point.map(n=>n.toFixed(6)).join(', ')
   button.append(title,detail)
   button.onclick=()=>{
    if(t?.trip||driver||!field)return
    const target=field
    if(target==='a')manualPickup(point)
    else destDraft=point
    stamp++;box.open=false;paint(false);refresh()
    $('mapStage')?.scrollIntoView({block:'start'})
   }
   results.append(button)
   status.textContent='Check the pin and road access on the map before booking.'
   return
  }
  let offset=0
  function more(){
   for(const item of matches.slice(offset,offset+20)){
    if(item.title){
     const heading=document.createElement('h3')
     heading.textContent=item.title
     results.append(heading)
    }
    const button=document.createElement('button'),title=document.createElement('strong'),detail=document.createElement('small')
    button.type='button'
    button.className='placeRow'
    button.append(title,detail)
    results.append(button)
    if(item.listing){
     const p=item.listing
     title.textContent=p.name
     detail.textContent=[p.type,p.barangay,p.address,'Approximate · Check the pin before confirming'].filter(Boolean).join(' · ')
     button.onclick=()=>{
      if(!view?.focus){status.textContent='Map still loading. Try again in a moment.';return}
      if(!field||driver||t?.trip)return
      const target=field
      const point=p.point.slice()
      if(!confirm('Use the approximate pin for '+p.name+' as your '+(target==='a'?'pickup':'destination')+'? You can adjust it on the map before confirming the route.'))return
      directoryPinNames.set(point,p.name)
      if(target==='a')manualPickup(point)
      else destDraft=point
      stamp++
      box.open=false
      paint(false)
      refresh()
      view.pinMode?.(target)
      view.focus(point)
      note('Check the approximate '+(target==='a'?'A':'B')+' pin for '+p.name+'. Drag it to adjust.')
      $('mapStage')?.scrollIntoView({block:'start'})
     }
     continue
    }
    if(item.hint){
     title.textContent=school+' (DOIT College of Mati)'
     detail.textContent='Don Mariano Marcos Ave, Sainz · Set entrance on map'
     button.onclick=()=>{pinBtn.click();view?.focus?.(avenue.slice(1,3))}
     continue
    }
    const {entry}=item
    button.dataset.placeId=entry.id
    title.textContent=entry.name
    detail.textContent=[entry.category,entry.barangay,entry.addressHint||entry.locality||entry.detail||(entry.area!==entry.barangay?entry.area:"")].filter(Boolean).join(' · ')
    const distance=index.distanceText(entry,from)
    if(distance){
     const badge=document.createElement('span')
     badge.textContent=distance.replace(/ away$/,'')
     button.append(badge)
    }
    if(entry.ids.includes(+$(field).value))button.setAttribute('aria-current','true')
    button.onclick=()=>selectEntry(entry)
   }
   offset=Math.min(offset+20,matches.length)
   status.textContent=matches.length?(search.similar&&!matches[0]?.hint&&!leading.length?'Similar names · ':browse?'All 26 barangays · ':'')+offset+' of '+matches.length+(matches.length===1?' place':' places'):'No match. Paste latitude, longitude or set a pin on the map.'
   if(query&&offset===matches.length){
    const manual=document.createElement('button')
    manual.type='button';manual.className='missingPlace'
    manual.textContent='Missing a place? Set on map'
    manual.onclick=()=>pinBtn.click()
    results.after(manual)
   }
   if(offset<matches.length){
    const next=document.createElement('button')
    next.type='button';next.className='placeMore'
    next.textContent='Show '+Math.min(20,matches.length-offset)+' more places'
    next.onclick=()=>{next.remove();more()}
    results.append(next)
   }
  }
  more()
 }
 function openField(id){
  if(t?.trip||driver)return
  input.placeholder=id==='a'?'Pickup in Mati, place or coordinates':'Where to? Place, street or coordinates'
  pinBtn.textContent=id==='a'?'Set pickup on map':'Set destination on map'
  field=id;category='all'
  for(const key of ['a','b'])fields[key].setAttribute('aria-expanded',String(id===key))
  tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===(id==='a'?0:1))))
  box.open=true;input.value='';render()
  input.focus({preventScroll:true});box.scrollIntoView({block:'start'})
 }
 tabs.forEach((tab,i)=>tab.onclick=()=>openField(i?'b':'a'))
 input.oninput=render
 input.onkeydown=e=>{if(e.key==='Escape'){const last=field;box.open=false;(fields[last]||box.querySelector('summary')).focus()}}
 box.ontoggle=()=>{
  for(const id of ['a','b'])fields[id].setAttribute('aria-expanded',String(box.open&&id===field))
  if(!box.open)field=null;else if(!field)openField('b')}

 refresh()
}
installPlaceSearch()
let bookingPending=false
let wanted=null,wantedPlacement='',favoriteMode=false,confirmedCar=null,homeSeq=0,previousSeq=0,homeList=[],homePhoto=null,homeRequest='',homeLoadedAt=0,homeSession=''
function resetDiscovery(){
 homeSeq++;previousSeq++;homeRequest='';homeLoadedAt=0;homeSession='';homeList=[];homePhoto=null;suggestions.route='';renderDiscovery.signature=''
 confirmedCar=null;wanted=null;wantedPlacement='';favoriteMode=false
 $('sponsoredDrivers')?.replaceChildren();$('monthlyDrivers')?.replaceChildren()
 if($('rideDetails')?.open)$('rideDetails').close()
}
function ratingLabel(c){
 const rating=Number(c.rating),votes=Number(c.votes)||0
 return rating>0?'★ '+rating.toFixed(1)+' · '+votes+(votes===1?' rating':' ratings'):'No ratings yet'
}
function vehicleLine(c){
 // An active campaign does not make an organic result an advertisement.
 const badges=[c.monthlyTopRated===true?'Top rated for 30 days':'']
 return [...badges,c.driver,ratingLabel(c),c.previous?'Previous driver':'',c.far?'Distant pickup':'Online'].filter(Boolean).join(' · ')
}
$('feature').insertAdjacentHTML('afterend','<div id="choices"></div><button id="pastDrivers">♡ Saved & recent drivers</button>')
$('pastDrivers').insertAdjacentHTML('afterend',`<section id="driverDiscovery" aria-labelledby="discoveryTitle">
 <div class="discoveryHeading"><h2 id="discoveryTitle">Driver highlights</h2></div>
 <p id="discoveryScope"></p>
 <div id="discoveryNotice" role="status" hidden></div>
 <section class="driverShelf" data-placement="monthly" aria-labelledby="monthlyTitle">
  <div class="shelfHeading"><h3 id="monthlyTitle"><span aria-hidden="true">★</span> Top rated for 30 days</h3><span class="shelfLabel">Earned</span></div>
  <p class="shelfExplanation">Recognition earned through verified rides. Sponsorship cannot buy this badge.</p>
  <div id="monthlyDrivers" class="driverRail" aria-label="Drivers with consistently high ratings for 30 days"></div>
 </section>
 <section class="driverShelf" data-placement="sponsored" aria-labelledby="sponsoredTitle">
  <div class="shelfHeading"><h3 id="sponsoredTitle"><span aria-hidden="true">✦</span> Sponsored</h3><span class="shelfLabel">Advertisement</span></div>
  <p class="shelfExplanation">One shared advertising space. Paid exposure never changes automatic ride matching.</p>
  <div id="sponsoredDrivers" class="driverRail" aria-label="Sponsored driver"></div>
 </section>
 <details id="discoveryRules"><summary>How drivers are shown</summary><p>Nearby ride suggestions and automatic matching are independent of payments and ratings. Suitable drivers at similar pickup distances take turns; your explicit driver choice is respected.</p><p id="monthlyRules">The top-rated badge is earned by maintaining a 4.8+ rolling rating with at least 10 verified completed-ride ratings for 30 consecutive days. New and undated ratings cannot prove a full month.</p><p id="sponsorshipRules">One sponsored card appears below earned recognition. Eligible advertisers rotate through this shared space. Sponsorship buys visibility, not ratings, guaranteed bookings or priority in automatic matching.</p><p>These drivers match your selected vehicle, passenger count and nearby pickup. Availability is checked again before a request.</p></details>
 <small id="discoveryStatus" role="status" aria-live="polite"></small>
</section>`)
// Keep optional discovery below the route, payment and booking action.
$('saveRoute').insertAdjacentHTML('afterend','<div id="homeMore" hidden></div>')
const homeMoreActions=document.createElement('div')
homeMoreActions.className='homeMoreActions'
homeMoreActions.append($('pastDrivers'))
homeMoreActions.insertAdjacentHTML('beforeend','<button id="refreshDiscovery" type="button" aria-label="Refresh nearby driver availability">↻</button>')
$('homeMore').append(homeMoreActions,$('driverDiscovery'))
const routeOptions=document.createElement('div')
routeOptions.className='routeOptions'
$('cars').after(routeOptions)
routeOptions.append($('n'),$('saveRoute'))
$('refreshDiscovery').onclick=()=>suggestions(true)
function discoveryEmpty(host,title,description){
 const empty=part(host,'div','discoveryEmpty')
 part(empty,'strong','',title)
 if(description)part(empty,'p','',description)
 else empty.classList.add('noMatches')
}
function discoveryCard(host,car,kind){
 const card=part(host,'article','featuredDriver')
 card.dataset.driverRef=car.ref
 const head=part(card,'div','featuredIdentity')
 part(head,'span','driverInitials',(car.driver||'Driver').trim().split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase())
 const identity=part(head,'div','')
 part(identity,'strong','',car.driver||'Driver')
 part(identity,'small','onlineStatus','Online nearby')
 part(card,'span','placementBadge',kind==='sponsored'?'Sponsored · Ad':'★ 30-day top rated')
 const photo=part(card,'div','featuredPhoto')
 if(car.tag&&car.tag===homePhoto?.tag&&homePhoto.jpeg){
  const img=part(photo,'img','');img.src='data:image/jpeg;base64,'+homePhoto.jpeg;img.alt=[car.make,car.model,'vehicle exterior'].filter(Boolean).join(' ')
 }else{
  part(photo,'span','',car.tag?'View actual vehicle photo':'Vehicle photo not provided')
 }
 part(card,'h4','',[car.make,car.model].filter(Boolean).join(' ')||vehicles[car.v])
 part(card,'p','featuredVehicle',[car.color,car.year,car.seats+' seats'].filter(Boolean).join(' · '))
 const score=kind==='monthly'?car.monthlyRating:car.rating
 const votes=kind==='monthly'?car.monthlyVotes:car.votes
 part(card,'p','featuredRating',score?'★ '+Number(score).toFixed(1)+' · '+votes+' '+(kind==='monthly'?'recent verified ratings':'ride ratings'):'No ride ratings yet')
 if(kind==='monthly')part(card,'small','featuredTrust','High rating maintained for a full month')
 else if(car.monthlyTopRated===true)part(card,'small','featuredTrust','Also earned the 30-day top-rated badge')
 const action=add(card,'View vehicle & driver',()=>openChoice(car.v,car.ref,kind))
 action.className='featuredAction';action.type='button'
 action.setAttribute('aria-label','View vehicle and driver '+car.driver)
}
function renderDiscovery(data,state='ready'){
 const sponsored=$('sponsoredDrivers'),monthly=$('monthlyDrivers')
 const notice=$('discoveryNotice'),heading=$('driverDiscovery').querySelector('.discoveryHeading')
 $('driverDiscovery').dataset.state=state
 $('discoveryScope').textContent=vehicles[v]+' · '+$('n').value+' '+(+$('n').value===1?'passenger':'passengers')+' · Near '+(draft?'your pickup pin':places[+$('a').value])
 const policy=data?.discoveryPolicy
 if(policy){
  $('monthlyRules').textContent='Earned by maintaining a '+policy.minimumRating+'+ rolling rating with at least '+policy.minimumRatings+' verified completed-ride ratings for '+policy.periodDays+' consecutive days. New and undated ratings cannot prove a full month.'
  if(policy.rotationPeriodSeconds)$('sponsorshipRules').textContent='One sponsored card appears below earned recognition. Eligible advertisers rotate through this shared space every '+(policy.rotationPeriodSeconds/60)+' minutes. Sponsorship buys visibility, not ratings, guaranteed bookings or priority in automatic matching.'
 }
 if(state!=='ready'){
  renderDiscovery.signature='';sponsored.replaceChildren();monthly.replaceChildren()
  sponsored.closest('.driverShelf').hidden=true;monthly.closest('.driverShelf').hidden=true
  heading.hidden=true;$('discoveryScope').hidden=true
  notice.replaceChildren();notice.hidden=false
  const title=state==='loading'?'Checking drivers…':state==='invalid'?'Choose your trip first':'Could not update drivers'
  const detail=state==='loading'?'Checking current availability for your pickup.':state==='invalid'?'Choose different pickup and destination locations.':'Check your connection, then tap refresh.'
  discoveryEmpty(notice,title,detail)
  $('discoveryStatus').textContent='';$('discoveryStatus').hidden=true
  return
 }
 const cards=data.choices||[]
 // The server selects the paid slot. Never reconstruct it from organic choices,
 // and cap defensively when an older or malformed response includes many ads.
 const paid=(Array.isArray(data.sponsored)?data.sponsored:[]).filter(c=>c.sponsored===true&&c.ref).slice(0,1)
 const earned=(data.monthlyTopRated||cards.filter(c=>c.monthlyTopRated===true)).filter(c=>c.monthlyTopRated===true&&c.ref)
 const hasHighlights=paid.length+earned.length>0
 notice.hidden=true;notice.replaceChildren()
 heading.hidden=!hasHighlights;$('discoveryScope').hidden=!hasHighlights
 sponsored.closest('.driverShelf').hidden=!paid.length;monthly.closest('.driverShelf').hidden=!earned.length
 $('discoveryStatus').hidden=!hasHighlights
 const publicFields=car=>['ref','driver','make','model','year','color','seats','rating','votes','sponsored','monthlyTopRated','monthlyRating','monthlyVotes','tag'].map(key=>car[key])
 const signature=JSON.stringify([paid.map(publicFields),earned.map(publicFields),$('discoveryScope').textContent,homePhoto?.tag])
 $('discoveryStatus').textContent='Availability checked just now · Choose a card to see full details.'
 if(renderDiscovery.signature===signature)return
 renderDiscovery.signature=signature
 const scroll=[sponsored.scrollLeft,monthly.scrollLeft]
 const focusedCard=document.activeElement?.closest('.featuredDriver')
 const focused=focusedCard?{ref:focusedCard.dataset.driverRef,placement:focusedCard.closest('[data-placement]')?.dataset.placement}:null
 sponsored.replaceChildren();monthly.replaceChildren()
 for(const [host,list,kind] of [[monthly,earned,'monthly'],[sponsored,paid,'sponsored']]){
  for(const car of list)discoveryCard(host,car,kind)
 }
 sponsored.scrollLeft=scroll[0];monthly.scrollLeft=scroll[1]
 if(focused){const card=Array.from($('driverDiscovery').querySelectorAll('.featuredDriver')).find(c=>c.dataset.driverRef===focused.ref&&c.closest('[data-placement]')?.dataset.placement===focused.placement);card?.querySelector('button')?.focus({preventScroll:true})}
}
$('rideImage').after(Object.assign(document.createElement('span'),{id:'noPic'}))
$('rideImage').onerror=()=>{
 $('rideImage').hidden=true;$('rideImage').removeAttribute('src')
 $('noPic').hidden=false;$('noPic').textContent='Photo unavailable'
}
function homeDriver(car,state='available'){
 $('feature').dataset.state=state
 $('suggestion').textContent=car?car.driver:state==='loading'?'Finding a driver':state==='error'?'Check route or refresh':state==='invalid'?'Choose different stops':'No eligible drivers nearby'
 $('featureRating').textContent=car?ratingLabel(car):''
 $('featureStatus').textContent=car?(car.far?'Distant pickup':'Online'):state==='loading'?'Checking…':''
 $('featureStatus').hidden=!$('featureStatus').textContent
 $('featureBadge').textContent=car?[car.monthlyTopRated===true?'Top rated for 30 days':'',car.previous?'Previous driver':''].filter(Boolean).join(' · '):''
 $('featureBadge').hidden=!$('featureBadge').textContent
}
async function bookChoice(car){
 if(!t?.approved){$('rideDetails').close();v=choice;capacity();openPassenger('signin');return}
 if(pickupProblem()||!navigator.onLine)return alert(pickupProblem()||'Reconnect before booking.')
 if(bookingPending||t.trip)return
 if(busy&&callInFlight?.op!=='get'){alert('Another action is still processing. Please try again.');return}
 if(!draft&&!destDraft&&$('a').value===$('b').value)return alert('Choose different stops first.')
 if(+$('n').value>seatLimit[choice])return alert('Select a vehicle with enough seats.')
 if(car&&(!car.ref||car!==confirmedCar||car.seats<+$('n').value))return
 if(draft&&pickup?.mode==='gps'&&Date.now()-pickup.position.time>30000){
  if(!confirm('Your GPS reading is over 30 seconds old. Keep the displayed pin as your fixed pickup? Cancel to refresh GPS.')){
   $('rideDetails').close();refreshPickup();return
  }
  manualPickup(draft)
 }
 const favorite=!!car&&favoriteMode, approvedFare=currentFare()
 if((fareVersion||t.tariffVehicles?.includes(choice))&&!approvedFare){alert('Check the current road fare first.');return}
 if(t.controlledBooking&&!confirm('Request a test ride'+(approvedFare?' with a simulated fare of ₱'+approvedFare.fare.toFixed(2):'')+'? Do not pay cash or transfer money.'))return
 if(!t.controlledBooking&&approvedFare&&!confirm('Confirm '+(car?'your selected driver':'a nearby driver (up to 2 minutes, with TomTom pickup estimates when available)')+' for ₱'+approvedFare.fare.toFixed(2)+' total? '+partySummary({...selection(choice),fare:approvedFare.fare})))return
 if(!t.controlledBooking&&!approvedFare&&car&&!confirm(favorite?'Request '+car.driver+' for '+$('rdCost').textContent+'? No favorite-driver fee. If they cannot accept, you can choose another ride.':'Request '+car.driver+' for '+$('rdCost').textContent+' via '+method+'? Any extra pickup fee requires your separate approval.'))return
 if(!t.controlledBooking&&!approvedFare&&!car&&!confirm('Search for up to 2 minutes? TomTom may estimate pickup times. Your driver may differ from this preview.'))return
 if(draft&&!confirm('Share this pickup with the driver after acceptance?'))return
 const session=token,route=fareRoute(),vehicle=choice
 const intent={...selection(vehicle),pin:draft?draft.slice():null,method,progressive:!car,target:car?.ref||null,idempotencyKey:idemKey(),...(favorite?{favorite:true}:{}),...(approvedFare?{priceQuote:approvedFare.priceQuote}:{})}
 bookingPending=true
 const status=$('rdBookingStatus')
 status.textContent='Submitting your ride request…'
 const controls=['rdBook','anyDriver','rdFareCheck','rdPrev','rdNext','rdRefresh','rdBack','rdHeart']
 controls.forEach(id=>$(id).disabled=true)
 try{
  // A confirmed request must not be lost to an ordinary background poll.
  const pending=callInFlight
  if(busy&&pending?.op==='get')await pending.done
  if(token!==session||!t?.approved||t.role!=='passenger'||!$('rideDetails').open)return
  if(t.trip){$('rideDetails').close();return}
  if(busy||route!==fareRoute()||method!==intent.method||choice!==vehicle||(car&&confirmedCar!==car)||(approvedFare&&currentFare()!==approvedFare)){
   status.textContent='Trip or fare changed. Review the details and try again.';return
  }
  v=vehicle;capacity()
  await call('request',intent)
  if(token!==session||!$('rideDetails').open)return
  if(t?.trip){$('rideDetails').close();return}
  const message=$('alert').textContent
  // A response can be lost after the server commits. Read state, never
  // automatically resend a booking mutation or substitute a driver.
  await call('get')
  if(token!==session||!$('rideDetails').open)return
  if(t?.trip){$('rideDetails').close();return}
  status.textContent=message||'Request not confirmed. Refresh availability and try again.'
 }finally{
  bookingPending=false
  controls.forEach(id=>$(id).disabled=false)
  if($('rideDetails').open){
   $('rdBook').disabled=!confirmedCar
   paintFare()
  }else{
   $('rdBook').disabled=true
  }
 }
}
function openChoice(j,ref,placement=''){
 if(t?.approved&&pickupProblem()){note(pickupProblem());$('placeFieldA').focus();return}
 if(j===2&&pedicab==='shared'&&draft){
  if($('sheet').open)$('sheet').close()
  $('placeFieldA').click()
  $('placeSearch').querySelector('input').placeholder='Choose a named pickup for shared rides'
  return
 }
 if(bookingPending)return
 if(+$('n').value>6)return groupQuote()
 favoriteMode=!!ref&&placement==='favorite';wanted=ref||null;wantedPlacement=ref&&placement==='sponsored'?'sponsored':'';displayRide(j)
}
async function suggestions(force=false){
 if(pickupProblem()||!navigator.onLine)return
 if(!t||t.trip||!t.approved||driver||+$('n').value>6)return
 if(homeSession!==token){resetDiscovery();homeSession=token}
 const el=$('choices'),image=$('rideImage'),no=$('noPic')
 const route=JSON.stringify({...selection(),pin:draft})
 if(homeRequest===route||(!force&&suggestions.route===route&&Date.now()-homeLoadedAt<20000))return
 const seq=++homeSeq,requestToken=token,changed=suggestions.route!==route
 homeRequest=route
 $('refreshDiscovery').disabled=true
 $('driverDiscovery').setAttribute('aria-busy','true')
 if(changed){
  suggestions.route=route;image.hidden=true;no.hidden=false;no.textContent='Checking availability…'
  $('carName').textContent=vehicles[v];$('seats').textContent='';homeDriver(null,'loading');el.replaceChildren();homeList=[]
 }
 if(changed||!renderDiscovery.signature)renderDiscovery(null,'loading')
 else $('discoveryStatus').textContent='Updating availability…'
 if(!draft&&!destDraft&&$('a').value===$('b').value){
  renderDiscovery(null,'invalid');homeLoadedAt=Date.now();homeRequest='';$('refreshDiscovery').disabled=false;$('driverDiscovery').setAttribute('aria-busy','false')
  image.hidden=true;no.hidden=false;no.textContent='Choose different stops to see available drivers.';homeDriver(null,'invalid');homeList=[];return
 }
 try{
  const data=await fleetAPI('preview',{...selection(),pin:draft,known:homePhoto?.tag})
  if(seq!==homeSeq||requestToken!==token||!t?.approved||t.trip)return
  const c=data.available;homeList=c?[c,...(data.choices||[]).filter(x=>x.ref!==c.ref)]:[];el.replaceChildren()
  homeDriver(c,c?'available':'empty')
  $('carName').textContent=c?c.model:vehicles[v]
  $('seats').textContent=c?[c.color,c.seats+(c.seats===1?' seat':' seats')].filter(Boolean).join(' · '):''
  if(c?.jpeg)homePhoto=c
  if(!c?.tag)homePhoto=null
  image.hidden=!c?.tag||c.tag!==homePhoto?.tag
  if(image.hidden)image.removeAttribute('src')
  if(!image.hidden){image.src='data:image/jpeg;base64,'+homePhoto.jpeg;image.alt=c.model+' exterior'}
  no.hidden=!image.hidden;no.textContent=c?'No vehicle photo yet':'Check another ride type or request a nearby driver.'
  if(!c&&v===0&&+$('n').value<=4){
   const seats=selection(0).carSeats, alternative=seats===4?6:4
   no.textContent='No nearby '+seats+'-seater available.'
   const switchClass=add(el,alternative===6?'Check 6-seaters · +20%':'Check 4-seaters',()=>{
    if(requestToken!==token||t?.trip||route!==JSON.stringify({...selection(),pin:draft}))return
    carSeats=alternative
    fareOffer=null
    paint(true)
   })
   switchClass.type='button'
  }
  for(const other of homeList.slice(1))add(el,other.model+' · '+other.color+'\n'+vehicleLine(other),()=>openChoice(v,other.ref))
  renderDiscovery(data)
 }catch(e){
  if(seq!==homeSeq||requestToken!==token)return
  homeList=[];el.replaceChildren();image.hidden=true;no.hidden=false;no.textContent=e.message;$('carName').textContent=vehicles[v];$('seats').textContent='';homeDriver(null,'error')
  renderDiscovery(null,'error')
 }finally{if(seq===homeSeq){homeLoadedAt=Date.now();homeRequest='';$('refreshDiscovery').disabled=false;$('driverDiscovery').setAttribute('aria-busy','false')}}
}
setInterval(()=>{
 if(document.hidden||busy||$('rideDetails').open||!t?.approved||t.trip)return
 const age=Date.now()-homeLoadedAt
 const empty=$('feature').dataset.state==='empty'&&Date.now()-lastInteraction<60000
 if(empty&&age>=9000)suggestions(true)
 else if(age>=19000&&(Date.now()-lastInteraction<60000||age>=60000))suggestions()
},10000)
async function previousDrivers(){
 const seq=++previousSeq,requestToken=token
 const box=sheet('Your drivers')
 $('sheet').dataset.page='favorite-drivers'
 const current=()=>seq===previousSeq&&requestToken===token&&$('sheet').open&&$('sheet').dataset.page==='favorite-drivers'
 add(box,'Checking availability…')
 try{
  const res=await fleetAPI('previous')
  if(!current())return
  box.replaceChildren()
  const limit=res.favoritePolicy?.maxFavorites??10
  const favorites=res.drivers.filter(c=>c.preferred).length
  part(box,'p','favoriteIntro','Save drivers you trust after a completed trip. Request an available favorite at the standard test fare.')
  part(box,'p','favoriteCount',favorites+' of '+limit+' favorites saved')
  if(!res.drivers.length)add(box,'Drivers appear here after your first settled trip.')
  const search=document.createElement('input')
  search.type='search';search.placeholder='Search name or vehicle';search.setAttribute('aria-label',search.placeholder)
  const list=document.createElement('div');box.append(search,list)
  function render(){
   list.replaceChildren()
   for(const c of res.drivers.slice().sort((a,b)=>Number(b.preferred)-Number(a.preferred))){
   if(![c.driver,c.color,c.model].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()))continue
   const box=part(list,'section','favoriteDriver')
   const row=part(box,'div','favoriteIdentity')
   part(row,'span','driverInitials',(c.driver||'Driver').trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase())
   const copy=part(row,'div','')
   part(copy,'strong','',c.driver)
   part(copy,'small','',[c.color,c.model,vehicles[c.v]].filter(Boolean).join(' · '))
   part(box,'p','favoriteAvailability',c.status==='Online'?'Available to check':c.status==='Busy'?'On another ride':c.status==='Location paused'?'Location unavailable':'Offline')
   const save=add(box,c.preferred?'Remove favorite':'Save as favorite',async()=>{
    if(!current()||save.disabled)return
    save.disabled=true
    try{await fleetAPI('prefer',{id:c.link,on:!c.preferred});if(current())previousDrivers()}catch(e){if(current())alert(e.message)}finally{if(current())save.disabled=false}
   })
   save.setAttribute('aria-pressed',String(c.preferred))
   save.disabled=!c.preferred&&favorites>=limit
   if(c.preferred&&c.status==='Online'&&c.favoriteRequests!==false){
    const book=add(box,'Request favorite',()=>{$('sheet').close();openChoice(c.v,c.ref,'favorite')})
    book.className='primary favoriteRequest'
   }else if(c.preferred&&c.favoriteRequests===false)part(box,'small','favoriteHint','Not taking favorite requests right now.')
   // The existing distant pickup path is a separate, consented, test-only flow.
   if(c.status==='Online')add(box,'View driver & vehicle',()=>{$('sheet').close();openChoice(c.v,c.ref)})
   }
   if(res.drivers.length&&!list.childElementCount)add(list,'No matches.')
  }
  search.oninput=render;render()
  add(box,'Refresh availability',previousDrivers)
  add(box,'Find a nearby ride',()=>{$('sheet').close();openChoice(v,null)})
 }catch(e){if(current())box.textContent=e.message}
}
$('pastDrivers').onclick=previousDrivers

function passengerHome(edit,q,a,b,pin){
 show('hello',edit)
 show('explore',edit)
 show('homeMore',edit)
 show('title',!edit)
 if(edit&&(pickupProblem()||!navigator.onLine)){
  resetDiscovery();fareOffer=null
  $('fareTime').textContent='Check pickup'
  $('quote').textContent=$('estimate').textContent=''
  show('feature',false);show('homeMore',false)
  return
 }
 if(edit&&$('rideDetails').open&&!fareBusy){wanted=confirmedCar?.ref||wanted;displayRide(choice)}
 if(!edit){homeSeq++;homeList=[];homePhoto=null;homeRequest='';homeLoadedAt=0;suggestions.route='';$('rideDetails').close();return}
 $('hello').textContent='Hello, '+(t.name||'rider').trim().split(/\s+/)[0]+'!'
 const multi=+$('n').value>6
 show('feature',!multi)
 show('homeMore',!multi)
 if(multi){homeSeq++;homeList=[];homeRequest='';suggestions.route='';return}
 $('fareTime').textContent=!pin&&a===b?'Select stops':t.tariffVehicles?.includes(v)?'Check road fare':'₱'+q.fare+' · '+q.minutes+' min'
 suggestions()
}
artwork[2]='/passenger/pedicab.webp'
artwork[0]=sedanPath
document.body.insertAdjacentHTML('beforeend',`<dialog id="rideDetails" aria-labelledby="rideHeading">
<div class="rdLayout">
<div class="rdTop"><button id="rdBack" aria-label="Back">‹</button><strong id="rideHeading"></strong><button id="rdHeart" aria-label="Favorite this ride type">♡</button></div>
<div class="rdStage"><small class="actualPhotoLabel" id="rdActual" hidden>Actual vehicle photo</small><img id="rdPhoto" alt=""><div><button id="rdPrev" aria-label="Previous ride type">‹</button><span></span><button id="rdNext" aria-label="Next ride type">›</button></div></div>
<section class="rdInfo"><small>MatiWheels · Mati City</small><h2 id="rdName"></h2><p id="rdAbout"></p>
<div id="rdAlternatives" hidden></div><section id="rdVehicleDetails" hidden><h3>Vehicle details</h3><div class="rdFacts"><div>Manufacturer<strong id="rdMake"></strong></div><div>Model<strong id="rdModel"></strong></div><div>Model year<strong id="rdYear"></strong></div><div>Color<strong id="rdColor"></strong></div></div></section><h3>Trip overview</h3>
<div class="rdStats"><div><svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 7 0 0 1 16 0v2"/></svg>Capacity<strong id="rdSeats"></strong></div>
<div><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>Trip time<strong id="rdTime"></strong></div>
<div><svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h4"/></svg>Payment<strong id="rdPay"></strong></div></div>
<p id="rdRoute"></p></section>
<div class="rdBottom"><div class="split"><span id="rdFareLabel">Estimated test fare</span><strong id="rdCost"></strong></div><p id="rdFareBreakdown" hidden></p><button id="rdFareCheck" hidden>Check road fare</button><button id="rdBook"><span></span><i>${wheelArrow}</i></button></div>
</div></dialog>`)
$('rdBook').after(Object.assign(document.createElement('button'),{id:'anyDriver',textContent:'Request any nearby driver'}))
$('anyDriver').onclick=()=>bookChoice(null)
const bookingStatus=document.createElement('p')
bookingStatus.id='rdBookingStatus';bookingStatus.setAttribute('role','status')
$('anyDriver').after(bookingStatus)
let choice=0,previewIntent=new URLSearchParams(location.search).get('details')==='pedicab'
const fav=()=>Number(portalSessions.tab.getItem('mwRideFavorite')??-1)
let fareNotice=null
let bookingPreview=null,showQuotedRoad=()=>{}
function routeRequest(type){
 const {pickupNote,...ride}=selection(type)
 return JSON.stringify({...ride,pin:draft})
}
function validPreview(type){
 return bookingPreview&&bookingPreview.session===token&&bookingPreview.key===routeRequest(type)&&
  bookingPreview.result.priceQuote.expires>Date.now()+5000?bookingPreview.result:null
}
let previewSeq=0,latestPhoto=null,fareOffer=null,fareVersion=null,fareRevision=null,fareBusy=false
const fareRoute=()=>JSON.stringify({...selection(choice),pin:draft})
function currentFare(){return fareOffer&&fareOffer.session===token&&fareOffer.route===fareRoute()&&fareOffer.priceQuote.version===fareVersion&&fareOffer.priceQuote.rev===fareRevision&&fareOffer.priceQuote.expires>Date.now()?fareOffer:null}
function paintFare(){
 const active=!!fareVersion, offer=currentFare(), breakdown=$('rdFareBreakdown'), check=$('rdFareCheck')
 $('rdFareLabel').textContent=active?'Approved test fare':'Estimated test fare'
 check.hidden=!active||!!offer;check.disabled=fareBusy
 check.textContent=fareBusy?'Checking road fare…':'Check road fare'
 breakdown.hidden=!active;breakdown.textContent=offer?((offer.tariff.meters/1000).toFixed(2)+' km by road · Tier '+offer.tariff.tier+' · '+(offer.tariff.basis==='passenger'?'Per passenger':'Per trip')+' · No extra pickup fee'+(Number.isSafeInteger(offer.tariff.baseCents)?' · First 3 km ₱'+(offer.tariff.baseCents/100).toFixed(2)+' + extra ₱'+(offer.tariff.extraCents/100).toFixed(2):'')):'Check the road distance using TomTom to see your fare before booking.'
 if(active&&!offer&&fareNotice?.session===token&&fareNotice.route===fareRoute())breakdown.textContent=fareNotice.message
 if(offer?.tariff.tier&&offer.tariff.basis==='passenger'){
  const r=offer.tariff
  breakdown.textContent=(r.meters/1000).toFixed(3)+' km · Tier '+r.tier+' · '+money(r.baseCents/100)+' first 3 km + '+money(r.extraCents/100)+' extra per passenger × '+(selection(choice).pedicab==='exclusive'?'5 reserved seats':selection().n)
 }
 if(offer?.tariff.model==="road"){
  const r=offer.tariff
  breakdown.textContent=(r.meters/1000).toFixed(3)+' km by road · '+r.minutes+' min · Base '+money(r.baseCents/100)+' + distance '+money(r.extraCents/100)+' + time '+money(r.timeCents/100)
  if(r.sizeCents)breakdown.textContent+=' + 6-seater ('+r.premiumPercent+'%) '+money(r.sizeCents/100)
  breakdown.textContent+=' · Per ride'
 }
 if(offer||!active){
  const ride=selection(choice)
  const fare=offer?.fare??((draft||destDraft)?customFare(draft||stops[ride.a],destDraft||ride.b,choice,ride.n):quote(ride.a,ride.b,choice,ride.n)).fare
  const summary=partySummary({...ride,fare,testRide:t.controlledBooking})
  if(summary){
   breakdown.hidden=false
   breakdown.textContent=(offer?breakdown.textContent+' · ':'')+summary
  }
 }
 if(active){$('rdCost').textContent=offer?'₱'+offer.fare.toFixed(2):'Check fare';$('rdTime').textContent=offer?offer.minutes+' min':'—'}
 if(active){$('rdBook').disabled=bookingPending||!offer||!confirmedCar;$('anyDriver').disabled=bookingPending||!offer}else $('anyDriver').disabled=bookingPending
}
$('rdFareCheck').onclick=async()=>{
 if(pickupProblem()||!navigator.onLine)return alert(pickupProblem()||'Reconnect before booking.')
 if(bookingPending||fareBusy||!fareVersion||!t?.approved)return
 const route=fareRoute(),session=token,version=fareVersion,revision=fareRevision
 fareNotice=null;fareBusy=true;paintFare()
 try{
  const cached=validPreview(choice)
  const result=cached&&cached.priceQuote.version===version&&cached.priceQuote.rev===revision?cached:
   await fleetAPI('fareQuote',{...selection(choice),pin:draft,consent:true,includePath:true})
  if(session!==token||route!==fareRoute()||!$('rideDetails').open||version!==fareVersion||revision!==fareRevision)return
  if(result.priceQuote?.version!==version||result.priceQuote.rev!==revision)throw Error('Fare changed. Refresh and check again.')
  if(choice===v&&result.roadPath)showQuotedRoad(result)
  fareOffer={...result,route,session}
  const checked=fareOffer
  setTimeout(()=>{if(fareOffer===checked&&$('rideDetails').open){fareOffer=null;paintFare()}},Math.min(180000,Math.max(0,result.priceQuote.expires-Date.now())))
  $('rdBook').disabled=!confirmedCar
 }catch(e){if(session===token&&route===fareRoute()&&$('rideDetails').open)fareNotice={session,route,message:e.message}}
 finally{fareBusy=false;if($('rideDetails').open)paintFare()}
}
$('rdPhoto').insertAdjacentHTML('afterend','<strong id="photoNotice"></strong>')
$('rdAbout').insertAdjacentHTML('afterend','<div id="driverInfo" aria-live="polite"></div>')
const rdDialog=$('rideDetails')
$('rdVehicleDetails').before(Object.assign(document.createElement('button'),{id:'rdRefresh',textContent:'Refresh available vehicles'}))
rdDialog.querySelector('.rdBottom').after($('rdAlternatives'),$('rdVehicleDetails'))
$('rdRefresh').onclick=()=>favoriteMode?displayRide(choice):openChoice(choice)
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
 $('rdActual').hidden=true
 $('rdVehicleDetails').hidden=state!=='available'
 $('rdRefresh').hidden=!['empty','error'].includes(state)
 $('rdSeats').parentElement.hidden=state!=='available'&&state!=='illustration'
 $('rdHeart').disabled=state!=='available'&&state!=='illustration'
 if(state!=='available'){$('rdAlternatives').hidden=true;$('rdAlternatives').replaceChildren()}
}
$('rideDetails').addEventListener('cancel',e=>{if(bookingPending)e.preventDefault()})
$('rideDetails').addEventListener('close',()=>{$('rdBookingStatus').textContent='';previewSeq++;latestPhoto=null;wantedPlacement='';favoriteMode=false;fareOffer=null;fareVersion=null;fareRevision=null;$('rdPhoto').removeAttribute('src')})
async function updateAvailable(j,count){
 confirmedCar=null
 setDetailState(t?.approved?'checking':'illustration')
 $('anyDriver').hidden=true
 $('rdBook').disabled=!!t?.approved
 if(t?.approved)$('rdBook').firstElementChild.textContent='Checking availability…'
 const seq=++previewSeq,requestToken=token,requestedPlacement=wantedPlacement,requestedDriver=wanted,requestedFavorite=favoriteMode,info=$('driverInfo'),notice=$('photoNotice'),photo=$('rdPhoto')
 const openedFromAd=requestedPlacement==='sponsored'&&!!requestedDriver
 function originNote(){
  if(openedFromAd)part(info,'small','detailAdExplanation','Opened from a sponsored placement. Driver ratings and automatic matching are independent of sponsorship.')
 }
 function statusInfo(text){
  info.replaceChildren()
  if(openedFromAd)part(info,'small','detailAdLabel','Sponsored · Ad')
  part(info,'span','',text)
  originNote()
 }
 function empty(msg){
  photo.removeAttribute('src');photo.hidden=true;notice.hidden=false;notice.textContent=msg
 }
 if(t?.approved&&((!draft&&!destDraft&&$('a').value===$('b').value)||+$('n').value>count)){
  setDetailState('invalid');$('anyDriver').hidden=true;empty('Check trip details')
  statusInfo(+$('n').value>count?'Not enough seats. Choose another vehicle.':'Choose different stops.')
  $('rdBook').firstElementChild.textContent='Unavailable';return
 }
 if(!t?.approved){
  statusInfo('Sign in to see available drivers. Illustration only.')
  notice.hidden=true;photo.hidden=false;return
 }
 empty('Checking availability…')
 statusInfo('Looking for an approved driver near pickup…')
 $('rideHeading').textContent='Available vehicles'
 $('rdName').textContent='Checking '+vehicles[j].toLowerCase()+' availability'
 $('rdAbout').textContent='Searching for vehicles that can serve your trip.'
 try{
  const result=await fleetAPI('preview',{...selection(j),n:count,pin:draft,target:wanted,known:latestPhoto?.tag,...(requestedFavorite?{favorite:true}:{})})
  if(seq!==previewSeq||requestToken!==token||!$('rideDetails').open)return
  fareVersion=result.tariffVersion||null;fareRevision=result.tariffRev??null
  if(!currentFare())fareOffer=null
  paintFare()
  const car=result.available
  if(!car||!car.ref||(wanted&&car.ref!==wanted)||car.seats<count){
   setDetailState('empty');empty(wanted?'This driver is unavailable':'No available '+vehicles[j].toLowerCase()+' nearby')
   $('rdName').textContent=wanted?'Selected driver unavailable':'No matching vehicles'
   $('rdAbout').textContent='No vehicle is confirmed for this trip. Try another ride type or refresh availability.'
   statusInfo(requestedFavorite?'Your favorite must be available, within 5 km of pickup and have enough seats. Try again or choose a nearby ride.':'Only eligible online drivers with enough seats near your pickup are shown.')
   $('anyDriver').hidden=false
   $('rdBook').firstElementChild.textContent='Driver unavailable'
   renderAlternativeCars(result.choices||[],null,j);return
  }
  setDetailState('available');$('anyDriver').hidden=false
  confirmedCar=car;$('rdBook').disabled=!!fareVersion&&!currentFare();$('rdBook').firstElementChild.textContent='Request '+car.driver
  $('rideHeading').textContent=requestedFavorite?'Request your favorite':'Review ride'
  $('rdName').textContent=car.make&&car.model&&!car.model.toLowerCase().startsWith(car.make.toLowerCase())?car.make+' '+car.model:car.model
  $('rdMake').textContent=car.make||'Not provided'
  $('rdModel').textContent=car.model||'Not provided'
  $('rdYear').textContent=car.year||'Not provided'
  $('rdColor').textContent=car.color||'Not provided'
  $('rdSeats').textContent=car.remaining!=null?car.remaining+' free':car.seats+(car.seats===1?' seat':' seats')
  $('rdAbout').textContent=[car.color,car.year,vehicles[j]].filter(Boolean).join(' · ')
  info.replaceChildren()
  // Attribution describes how this detail view was opened. It remains true
  // if the campaign expires during a refresh, without renewing its placement.
  const paidPlacement=openedFromAd&&requestedDriver===car.ref
  const driverLabel=document.createElement('small');driverLabel.textContent=paidPlacement?'Sponsored · Ad':requestedFavorite?'♥ Your favorite driver':'Available driver'
  if(car.stationary)driverLabel.textContent+=' · Last confirmed stop, awaiting GPS'
  if(paidPlacement)driverLabel.className='detailAdLabel'
  const driverName=document.createElement('strong');driverName.textContent=car.driver
  const driverMeta=document.createElement('span');driverMeta.textContent=vehicleLine({...car,driver:null})+' · Approved driver'+(car.far?' · Over 5 km away. Any extra pickup fee requires your approval.':'')
  info.append(driverLabel,driverName,driverMeta)
  if(requestedFavorite)part(info,'small','favoriteHint','No favorite fee. Your driver has 30 seconds to accept. No automatic reassignment.')
  if(paidPlacement)originNote()
  renderAlternativeCars(result.choices||[],car,j)
  if(car.jpeg)latestPhoto={tag:car.tag,jpeg:car.jpeg}
  if(!car.tag||car.tag!==latestPhoto?.tag){empty('No vehicle photo yet');return}
  photo.src='data:image/jpeg;base64,'+latestPhoto.jpeg;photo.alt='Driver-shared '+car.model+' exterior';photo.hidden=false;notice.hidden=true;$('rdActual').hidden=false
 }catch(e){if(seq===previewSeq&&requestToken===token){setDetailState('error');$('rdName').textContent='Availability could not be checked';$('rdBook').firstElementChild.textContent='Check route';empty('Cannot check availability');statusInfo(e.message)}}
}
setInterval(()=>{if(!document.hidden&&$('rideDetails').open&&t?.approved&&!fareBusy&&!bookingPending){wanted=confirmedCar?.ref||wanted;displayRide(choice)}},15000)

function displayRide(i){
 if(bookingPending)return
 $('rdBookingStatus').textContent=''
 choice=(i+3)%3
 const j=choice,cap=seatLimit[j],count=Math.min(cap,+$('n').value||1),from=+$('a').value,to=+$('b').value
 const q=(draft||destDraft)?customFare(draft||stops[from],destDraft||to,j,count):quote(from,to,j,count)
 const invalid=!draft&&!destDraft&&from===to
 $('rideHeading').textContent=vehicles[j]+' details'
 $('rdName').textContent=['City car','Motorcycle','Pedicab'][j]
 if(!t?.approved)$('rdPhoto').src=artwork[j]
 $('rdPhoto').alt=vehicles[j]+' illustration'
 $('rdAbout').textContent=['Exclusive 4- or 6-seater · One fare for your group.','A compact ride for one passenger on short trips around Mati.','A compact three-wheeler with a covered passenger bench for short trips around Mati.'][j]
 $('rdSeats').textContent=cap+(cap===1?' seat':' seats')
 $('rdTime').textContent=invalid?'—':q.minutes+' min'
 $('rdPay').textContent=t.controlledBooking?'Test ride · No payment':method
 $('rdRoute').textContent=(draft?pickupLabel():places[from])+' → '+(destDraft?destLabel():places[to])+' · '+count+(count===1?' rider':' riders')
 $('rdCost').textContent=invalid?'Set route':t?.tariffVehicles?.includes(j)?'Checking fare rules…':'₱'+q.fare
 $('rdFareCheck').hidden=true;$('rdFareBreakdown').hidden=true;$('anyDriver').disabled=true;$('rdFareLabel').textContent=t?.tariffVehicles?.includes(j)?'Approved test fare':'Estimated test fare'
 $('rdHeart').textContent=fav()===j?'♥':'♡'
 $('rdHeart').setAttribute('aria-pressed',fav()===j)
 $('rdBook').firstElementChild.textContent=t?.approved?'Continue to booking':'Sign in to book'
 if(!$('rideDetails').open){$('rideDetails').showModal();$('rideDetails').scrollTop=0}
 updateAvailable(j,count)
}
$('rdPrev').onclick=()=>openChoice(choice-1)
$('rdNext').onclick=()=>openChoice(choice+1)
$('rdBack').onclick=()=>$('rideDetails').close()
$('rdHeart').onclick=()=>{
 if(fav()===choice)portalSessions.tab.removeItem('mwRideFavorite')
 else portalSessions.tab.setItem('mwRideFavorite',choice)
 wanted=confirmedCar?.ref||wanted;displayRide(choice)
}
$('rdBook').onclick=()=>{if(!t?.approved||confirmedCar)bookChoice(confirmedCar)}
$('rideJump').onclick=$('openImage').onclick=()=>openChoice(v,homeList[0]?.ref)
if(fav()>=0&&fav()<3){v=fav();capacity()}
if(previewIntent){previewIntent=false;displayRide(2)}
passengerReady=true

async function groupQuote(){
 if(pickupProblem()||!navigator.onLine)return alert(pickupProblem()||'Reconnect before booking.')
 if(!t?.approved||t.trip||bookingPending)return
 const session=token,request={...selection(),pin:draft?draft.slice():null,method:'Cash'}
 if(request.n<7||request.v!==0)return
 if(!request.pin&&!request.destPin&&request.a===request.b)return alert('Choose different stops first.')
 if(!confirm('Calculate one road fare for your group using the pickup and destination?'))return
 const body=sheet('Group Ride')
 const status=part(body,'p','','Checking available cars…')
 const current=()=>token===session&&!t?.trip&&$('sheet').open&&status.isConnected&&
   JSON.stringify(request)===JSON.stringify({...selection(),pin:draft,method:'Cash'})
 try{
  const {invoice,groupPlan,priceQuote}=await fleetAPI('fareQuote',{...request,consent:true})
  if(!current())return
  status.textContent=(draft?pickupLabel():places[request.a])+' → '+(destDraft?destLabel():places[request.b])
  const card=part(body,'article','journey')
  part(card,'strong','',request.n+' passengers · '+invoice.cars.length+' private cars')
  for(const [i,line] of invoice.cars.entries()){
   const row=part(card,'div','between')
   part(row,'span','','Car '+(i+1)+' · '+line.passengers+' of '+line.size+' seats')
   part(row,'strong','',money(line.cents/100))
  }
  part(card,'p','','Subtotal '+money(invoice.gross/100)+' · MatiWheels discount '+invoice.percent+'% (−'+money(invoice.discount/100)+')')
  part(card,'strong','','Group total '+money(invoice.total/100))
  part(body,'p','',(t.productionMode&&!t.controlledBooking?'Pay each driver in cash. ':'No payment is collected. ')+'One invoice appears in History. All drivers must accept the request.')
  const button=add(body,'Book '+invoice.cars.length+' cars · '+money(invoice.total/100),async()=>{
   if(!current()||priceQuote.expires<=Date.now()){status.textContent='Trip changed or quote expired. Check the fare again.';return}
   button.disabled=true
   const ok=await call('request',{...request,groupPlan,priceQuote,idempotencyKey:idemKey()})
   if(!ok&&current()){status.textContent=$('alert').textContent;button.disabled=false}
  })
  button.className='primary'
 }catch(e){if(status.isConnected)status.textContent=e.message}
}

// Passenger booking controls reuse the existing selection, preview and confirmation.
;(() => {
 const app=$('app'), search=$('placeSearch'), main=app.closest('main')
 const button=(id,label)=>{
  const el=document.createElement('button')
  el.type='button';el.id=id;el.textContent=label
  return el
 }
 app.classList.add("mapBooking")
 // Original side-view motorcycle, embedded so it works offline with the other ride icons.
 artwork[1]='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 184 96">
 <defs>
  <linearGradient id="paint" x2="0" y2="1"><stop stop-color="#c4db8e"/><stop offset=".4" stop-color="#b5d94c"/><stop offset="1" stop-color="#739900"/></linearGradient>
  <g id="wheel"><circle r="21" fill="#101215" stroke="#697078" stroke-width="2"/><circle r="15" fill="#22262b" stroke="#b5d94c" stroke-width="2"/>
  <path d="M-14 0h28M0-14v28M-10-10l20 20M-10 10l20-20" stroke="#939ca5" stroke-width="2.6"/><circle r="7" fill="#dee2e6" stroke="#51595f" stroke-width="2"/></g>
 </defs>
 <ellipse cx="93" cy="90" rx="83" ry="4" opacity=".36"/>
 <use href="#wheel" x="37" y="66"/><use href="#wheel" x="148" y="66"/>
 <g stroke-linecap="round" stroke-linejoin="round">
 <path d="M37 66l30-30 43 5-23 26z" fill="none" stroke="#868f96" stroke-width="6"/>
 <path d="M63 34l32 32 28-39" fill="none" stroke="#c4ed26" stroke-width="5"/>
 <path d="M114 12h10l24 54" fill="none" stroke="#dadfe2" stroke-width="5"/>
 <path d="M125 48q12-17 37-6l-26 3-9 7Z" fill="url(#paint)"/>
 <path d="M69 38h36l10 11-14 25H77L65 55Z" fill="#373f46" stroke="#aab2ba" stroke-width="2"/>
 <circle cx="86" cy="56" r="10" fill="#15191d" stroke="#757e86" stroke-width="3"/>
 <path d="M21 22l25 2 19 8h26l-7 9-26-1z" fill="#2e3236" stroke="#9099a2" stroke-width="2"/>
 <path d="M15 20l34 4 14 12-38-8zM78 32q19-21 41-6l-16 18-22-4zM102 43l34-18-15 25-21 24H77l27-13z" fill="url(#paint)"/>
 <path d="M121 21l13-14 10 21-21 7z" fill="#546172" stroke="#9fafbc" stroke-width="2"/>
 <path d="M129 28l15-3-3 8-11 3z" fill="white"/>
 <path d="M17 25l11 3" stroke="#ff6043" stroke-width="4"/>
 <path d="M41 56l37 12-6 8-36-10z" fill="#c2cbd0" stroke="#35393d" stroke-width="2"/>
 </g></svg>`).replaceAll("'","%27")
 const drivers=button('rideOptions','Drivers')
 const count=part(routeOptions,'label','rideCount')
 const lineIcon=path=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
 count.innerHTML=lineIcon('M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2')
 count.append($('n'))
 $('n').setAttribute('aria-label','Number of passengers')
 drivers.insertAdjacentHTML('afterbegin',lineIcon('M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 11h20M12 11v11M6 11l6 5 6-5'))
 routeOptions.append(drivers)
 const pay=$('pay'), payHome=document.createComment('Trip payment')
 pay.before(payHome)
 const tools=$('tools')
 tools.addEventListener('click',e=>{
  if(!t?.trip&&e.target.closest('#expand,#fit,#gps'))resetPanel()
 })
 $('explore').append($('saveRoute'))
 // Use the original editable endpoints as the sole route summary.
 $('form').after($('pickupNoteBox'))
 $('pickupNoteBox').hidden=true
 drivers.onclick=()=>{
  suggestions(true)
  const target=$('feature')
  target.scrollIntoView({block:'start'})
 }
 const status=document.createElement('div')
 status.id='rideAvailability'
 status.setAttribute('role','status')
 $('cars').after(status)
 const summary=search.querySelector('summary')
 summary.textContent='Where to?'
 const tabs=search.querySelectorAll('.placeTabs button')
 function searchLabels(){
  for(const [i,id] of ['A','B'].entries()){
   const name=$('placeField'+id).querySelector('strong').textContent
   tabs[i].textContent=name||(i?'Destination':'Pickup')
   tabs[i].setAttribute('aria-label',(i?'Destination: ':'Pickup: ')+name)
  }
 }
 search.addEventListener('toggle',()=>{
  if(search.open){
   search.scrollTop=0;searchLabels()
  }else{
   resetPanel()
  }
 })
 function render(){
  $('pickupNoteBox').hidden=app.dataset.stage!=='0'||app.hidden
  if(app.dataset.stage!=='0'||app.hidden){
   search.open=false
   return
  }
  const group=+$('n').value>6
  app.classList.toggle('rideGroup',group)
  drivers.hidden=group
  if(search.open)searchLabels()
  const state=$('feature').dataset.state
  const message=group?'Group ride · Multiple cars':state==='empty'?'No nearby drivers for this ride. Try another vehicle.':
    state==='loading'?'Checking nearby drivers…':state==='invalid'?'Choose a different destination.':
    state==='error'?'Could not check drivers. Tap Drivers to retry.':
    state==='available'?($('featureStatus').textContent==='Distant pickup'?'Driver farther away · Review pickup fee':'Driver nearby'):''
  status.hidden=group||state==='available'||state==='error'
  if(status.textContent!==message)status.textContent=message
  $('feature').querySelector('.homeEyebrow').textContent=state==='available'?'Suggested driver':'Driver availability'
  const go=$('go')
  if(!go.disabled&&!group){
   const label=state==='empty'||state==='error'?'Check again':t?.tariffVehicles?.includes(v)?'Check fare':'Review ride'
   go.textContent=label
  }
 }
 const heading=part(app,'div','bookingHeading')
 const back=button('bookingBack','‹')
 back.setAttribute('aria-label','Previous booking step')
 const title=part(heading,'h2','')
 heading.prepend(back)
 const summaryLine=part(app,'div','bookingSummary')
 const stages=['Where to?','Confirm route','Choose a ride']
 let step=0,roadKey='',roadSession=null,roadSeq=0
 let roadTimer=null
 const roadButton=button('bookingRoad','Finding road route…')
 roadButton.hidden=true
 roadButton.style.cssText='position:absolute;bottom:28px;left:50%;transform:translateX(-50%);z-index:650;width:auto;max-width:85%;min-height:40px;padding:8px 14px;border-radius:22px;background:#123f36;color:white;font:600 14px system-ui;box-shadow:0 2px 8px #0003'
 roadButton.setAttribute('aria-live','polite')
 $('mapStage').append(roadButton)
 function syncRoad(){
  const active=(step>0||!!destDraft)&&t?.approved&&!t.trip&&!app.hidden&&t.tariffVehicles?.includes(v)&&!pickupProblem()&&(draft||destDraft||$('a').value!==$('b').value)
  const key=active?routeRequest(v):''
  roadButton.hidden=!key
  if(key!==roadKey||roadSession!==token){
   roadSeq++;roadSession=token;roadKey=key;bookingPreview=null
   view?.bookingRoad?.(null)
   clearTimeout(roadTimer)
   roadButton.disabled=false
   if(key){
    roadButton.textContent='Finding road route…'
    roadButton.disabled=true
    const expected=roadSeq
    roadTimer=setTimeout(()=>{if(expected===roadSeq)return loadRoad()},350)
   }
  }
 }
 showQuotedRoad=result=>{
  if(!roadKey||roadKey!==routeRequest(v)||roadSession!==token||t?.trip)return
  clearTimeout(roadTimer)
  const ok=view?.bookingRoad?.(result.roadPath)
  roadButton.disabled=!!ok
  roadButton.textContent=ok?((result.tariff?.meters??result.meters)/1000).toFixed(2)+' km · '+result.minutes+' min':'Retry road route'
  if(ok&&result.priceQuote)bookingPreview={result,key:roadKey,session:token}
 }
 roadButton.onclick=()=>{if(!roadButton.disabled)return loadRoad()}
 async function loadRoad(){
  const expected=roadSeq
  syncRoad()
  if(!roadKey||expected!==roadSeq)return
  const cached=validPreview(v)
  if(cached)return showQuotedRoad(cached)
  const seq=++roadSeq
  roadButton.disabled=true;roadButton.textContent='Finding road route…'
  try{
   const {pickupNote,...ride}=selection()
   const previewOnly=ride.n>6||!!(draft&&ride.pedicab==='shared')
   const result=await fleetAPI('fareQuote',{...ride,pin:draft,consent:true,includePath:true,previewOnly})
   syncRoad()
   if(seq===roadSeq)showQuotedRoad(result)
  }catch{
   if(seq===roadSeq){
    roadButton.disabled=false
    roadButton.textContent='Route unavailable · Retry'
   }
  }
 }
 function setStep(i){
  step=i;render();bookingView();resetPanel()
 }
 back.onclick=()=>setStep(Math.max(0,step-1))
 $('dock').addEventListener('click',e=>{
  if(e.target.closest('[aria-label="Home"]')&&!t?.trip)setStep(0)
 })
 $('go').addEventListener('click',e=>{
  if(t?.trip||step===2||$('go').disabled)return
  e.stopImmediatePropagation()
  setStep(step+1)
 },true)
 $('b').addEventListener('change',()=>{if(!t?.trip)setStep(1)})
 const progress=part($('tripControls'),'div','bookingProgress')
 const rideLine=part(progress,'div','')
 const timer=part(progress,'progress','')
 timer.max=120;timer.setAttribute('aria-label','Search time elapsed')
 const clock=part(progress,'small','')
 $('tripControls').prepend(progress)
 function bookingView(){
  syncRoad()
  const tr=t?.trip
  // Reuse the live payment controls and return them to the trip when booked.
  if(!tr&&step===2){
   if(pay.parentElement!==routeOptions)routeOptions.append(pay)
   pay.classList.toggle('testOnly',!!t?.controlledBooking&&+$('n').value<=6)
  }else if(pay.parentElement===routeOptions){
   pay.classList.remove('testOnly')
   payHome.after(pay)
  }
  progress.hidden=!tr
  heading.hidden=summaryLine.hidden=!!tr
  if(tr){
   step=0
   if(tr.s===2)$('title').textContent='Driver arriving'
   rideLine.textContent=[tr.partner,vehicles[tr.v],methodLabel(tr.method),Number.isFinite(tr.fare)?money(tr.fare):''].filter(Boolean).join(' · ')
   timer.hidden=clock.hidden=!(tr.s===1&&tr.search)
   if(!timer.hidden){
    timer.value=tr.search.elapsed
    const left=Math.max(0,120-timer.value)
    clock.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' remaining'
   }
   return
  }
  if(!t?.approved||app.hidden)return
  app.dataset.booking=step
  // The pickup field already contains this GPS fix. Never suppress a warning.
  const note=$('note')
  note.classList.toggle('duplicateFix',!!gpsPin&&draft===gpsPin&&note.textContent===pickupNotice&&/^(Strong|Good) GPS/.test(pickupNotice))
  app.classList.toggle('roadFare',!!t.tariffVehicles?.includes(v))
  back.hidden=!step
  title.textContent=stages[step]
  summaryLine.hidden=step!==1
  summaryLine.textContent=t.tariffVehicles?.includes(v)?'':$('fareTime').textContent
  if(step<2)$('go').textContent=step?'Choose a ride':'Confirm route'
  for(const [i,el] of Array.from($('cars').children).entries()){
   el.setAttribute('aria-label',vehicles[i])
   el.setAttribute('aria-pressed',String(i===v))
   if(el.querySelector('.rideMeta'))continue
   const info=part(el,'span','rideMeta')
   part(info,'small','',i===0?'4 or 6 seats':seatLimit[i]+' seat'+(i===1?'':'s'))
   const price=part(el,'strong','ridePrice')
   if(el.disabled)price.textContent='Too small'
   else if(t.tariffVehicles?.includes(i))price.textContent=i===v?'✓':''
   else if(!pickupProblem()){
    const {a,b,n}=selection(i)
    const q=draft||destDraft?customFare(draft||stops[a],destDraft||b,i,n):quote(a,b,i,n)
    price.textContent='≈ '+money(q.fare)
   }
  }
 }
 // Only sheet content scrolls. WebKit can clip fixed descendants of an
 // overflow scroller, including the map, route editor and bottom actions.
 const scroll=document.createElement('div')
 scroll.id='rideScroll'
 const stage=$('mapStage')
 const go=$('go')
 const anchors=new Map()
 function moveToSheet(el){
  if(!el||el.parentNode===scroll)return
  if(!anchors.has(el)){
   const marker=document.createComment('passenger sheet slot')
   el.before(marker)
   anchors.set(el,marker)
  }
  scroll.append(el)
 }
 function restore(el){
  const marker=anchors.get(el)
  if(marker?.isConnected)marker.replaceWith(el)
  anchors.delete(el)
 }
 const goSlot=document.createComment('trip action')
 go.before(goSlot)
 function layoutSheet(){
  const active=!app.hidden&&!stage.hidden&&!$('map').hidden
  if(!active){
   for(const el of anchors.keys())restore(el)
   if(go.parentNode===app)goSlot.after(go)
   scroll.remove()
   return
  }
  if(!scroll.isConnected)app.append(scroll)
  const booking=app.dataset.stage==='0'
  if(booking&&go.parentNode!==app)app.append(go)
  if(!booking&&go.parentNode===app)goSlot.after(go)
  const floatingTools=main.dataset.lift==='low'||$('map').classList.contains('big')
  if(floatingTools)restore(tools)
  for(const el of Array.from(app.children)){
   if(el===scroll||el===stage||el===pill||el===go||el===tools&&floatingTools||
      el.matches('#form,#dock,#safetyShield,dialog'))continue
   moveToSheet(el)
  }
  for(const el of main.querySelectorAll(':scope > header,:scope > footer,:scope > #alert,:scope > #feedback'))moveToSheet(el)
 }
 function resetPanel(){(scroll.isConnected?scroll:main).scrollTop=0}
 const grip=button('rideGrip','')
 grip.setAttribute('aria-controls','rideScroll')
 grip.setAttribute('aria-label','Collapse booking panel')
 grip.setAttribute('aria-expanded','true')
 main.append(grip)
 const pill=button('routePill','')
 pill.onclick=()=>setStep(1)
 app.append(pill)
 function syncPill(){
  const text=['A','B'].map(key=>$('placeField'+key).querySelector('strong').textContent).join('   →   ')
  if(pill.textContent!==text)pill.textContent=text
  pill.setAttribute('aria-label','Edit route: '+text)
 }
 const endpoints=new MutationObserver(syncPill)
 for(const key of ['A','B'])endpoints.observe($('placeField'+key),{childList:true,subtree:true})
 syncPill()
 let gesture=null,ignoreTap=false,fitFrame=0
 function settle(lift){
  main.style.removeProperty('--drag')
  main.dataset.lift=lift
  layoutSheet()
  grip.setAttribute('aria-expanded',String(lift!=='low'))
  grip.setAttribute('aria-label',lift==='low'?'Open booking panel':'Collapse booking panel')
  if(lift!=='low')resetPanel()
 }
 grip.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return
  ignoreTap=false
  gesture={y:e.clientY,start:innerHeight-grip.getBoundingClientRect().top}
  grip.setPointerCapture(e.pointerId)
 }
 grip.onpointermove=e=>{
  if(!gesture||!e.isPrimary)return
  const dy=gesture.y-e.clientY
  if(Math.abs(dy)>5)ignoreTap=true
  if(ignoreTap){
   const floor=innerHeight-scroll.getBoundingClientRect().bottom+34
   main.style.setProperty('--drag',Math.max(floor,Math.min(innerHeight-64,gesture.start+dy))+'px')
  }
 }
 grip.onpointercancel=()=>{gesture=null;main.style.removeProperty('--drag')}
 grip.onpointerup=e=>{
  if(!gesture||!e.isPrimary)return
  const delta=gesture.y-e.clientY
  gesture=null
  if(!ignoreTap)return
  if($('map').classList.contains('big'))$('expand').click()
  const state=main.dataset.lift
  settle(Math.abs(delta)<24?state||'rest':delta>0?(state==='low'?'rest':'high'):(state==='high'?'rest':'low'))
 }
 grip.onclick=e=>{
  if(ignoreTap&&e.detail){ignoreTap=false;return}
  if($('map').classList.contains('big'))$('expand').click()
  settle(main.dataset.lift==='low'?'rest':'low')
 }
 grip.onkeydown=e=>{
  if(['ArrowUp','ArrowDown','Escape'].includes(e.key)){
   e.preventDefault();settle(e.key==='ArrowUp'?'high':e.key==='ArrowDown'?'low':'rest')
  }
 }
 $('expand').addEventListener('click',()=>settle($('map').classList.contains('big')?'low':'rest'))
 new MutationObserver(records=>{if(records.some(r=>r.oldValue!==app.getAttribute(r.attributeName)))settle('rest')}).observe(app,{attributes:true,attributeFilter:['hidden','data-stage','data-booking'],attributeOldValue:true})
 const panelSize=new ResizeObserver(()=>{
  cancelAnimationFrame(fitFrame)
  fitFrame=requestAnimationFrame(()=>{if(!gesture&&grip.offsetHeight)view?.fitPassengerSheet?.()})
 })
 panelSize.observe(scroll)
 const layerChanges=new MutationObserver(layoutSheet)
 layerChanges.observe(app,{childList:true,attributes:true,attributeFilter:['hidden','data-stage']})
 layerChanges.observe(stage,{attributes:true,attributeFilter:['hidden']})
 layerChanges.observe($('map'),{attributes:true,attributeFilter:['hidden','class']})
 layoutSheet()

 const observer=new MutationObserver(()=>{render();bookingView()})
 for(const id of ['cars','pay','fareTime','note','placeFieldA','placeFieldB']){
  observer.observe($(id),{childList:true,subtree:id!=='cars'})
 }
 observer.observe($('feature'),{attributes:true,attributeFilter:['data-state']})
 observer.observe(app,{attributes:true,attributeFilter:['data-stage','hidden']})
 render()
})()

// Keep the final cancellation bound to the ride and session captured by pilot.js.
window.mwCancelRide=trip=>new Promise(resolve=>{
 const panel=part(document.body,'dialog','rideDecision')
 panel.setAttribute('aria-label','Cancel ride')
 part(panel,'h2','',$('cancel').textContent+'?')
 const list=part(panel,'fieldset','')
 part(list,'legend','','Reason (optional, stays on this screen)')
 for(const reason of ['Driver is too far','Driver asked me to cancel','Changed my plans','Waiting too long','I feel unsafe','Other']){
  const label=part(list,'label','')
  const radio=part(label,'input','')
  radio.type='radio';radio.name='reason';radio.value=reason
  label.append(reason)
 }
 function finish(confirmed){
  panel.onclose=null
  if(panel.open)panel.close()
  panel.remove()
  resolve(confirmed&&t?.trip?.id===trip.id&&t.trip.s===trip.s)
 }
 add(panel,'Keep my ride',()=>finish(false)).className='primary'
 add(panel,'Confirm cancellation',()=>finish(true)).className='danger'
 panel.onclose=()=>finish(false)
 panel.showModal()
})
window.mwTripComplete=h=>{
 if(document.querySelector('dialog[open]'))return
 const box=sheet('Trip complete')
 $('sheet').dataset.page='complete'
 part(box,'strong','paidTotal',money(h.fare))
 part(box,'p','',h.testRide?'Test ride · No payment':methodLabel(h.method))
 itinerary(box,h)
 if(!h.invoice&&!h.stars){
  part(box,'p','','Rate your ride')
  const stars=part(box,'div','rideStars')
  for(let i=1;i<=5;i++)add(stars,'☆',()=>accountAction('reviewRide',{id:h.id,stars:i})).setAttribute('aria-label',i+' stars')
 }
 add(box,h.invoice?'View invoice':'View receipt',()=>receiptPage(h))
 add(box,'Book again',()=>{
  if(t?.trip)return
  $('sheet').close()
  if(!h.custom&&!h.destPin&&places[h.a]&&places[h.b]){
   manualPickup();destDraft=null;stamp++
   $('a').value=h.a;$('b').value=h.b
   v=h.v;$('n').value=h.n||1;capacity()
   $('b').dispatchEvent(new Event('change'))
  }else $('placeFieldB').click()
  paint(true)
 }).className='primary'
}

// Directory suggestions require a user-selected meeting point and never reserve a ride ID.
