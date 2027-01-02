// Keep the production Map V2 search controller and its event handlers intact.
;(()=>{
 const box=document.getElementById('placeSearch')
 if(!box||box.dataset.picker)return
 const find=sel=>box.querySelector(sel)
 const input=find('input'), tabs=find('.placeTabs'), filters=find('.placeFilters')
 const results=find('.placeResults'), status=find('[role=status]')
 const pin=find('.placePinBtn'), fav=find('.placeFavBtn'), suggest=find('.placeSuggestBtn')
 if(!input||!tabs||!filters||!pin||!fav||!suggest||!results||!status)return
 box.dataset.picker='coast'
 const paths={
  back:'M20 12H4m7-7-7 7 7 7',bookmark:'M6 3h12v18l-6-4-6 4z',
  target:'M12 2v3m0 14v3M2 12h3m14 0h3M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  resorts:'M3 17q4-3 9 0t9 0M3 21q4-3 9 0t9 0M9 16Q8 9 11 7Q5 5 3 11M11 7Q8 1 4 4M11 7Q11 1 15 3M11 7q6-2 7 4M11 7q4 1 3 6',
  streets:'M3 20 9 4m6 0 6 16M12 4v2m0 5v2m0 5v2',
  sights:'M2 9l10-6 10 6zM5 9v9m5-9v9m4-9v9m5-9v9M3 18h18v3H3z',
  more:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  map:'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15m6-12v15',
  pin:'M12 22S4 14 4 10a8 8 0 1 1 16 0q0 4-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0'
 }
 const icon=name=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`

 const [pickup,destination]=tabs.querySelectorAll('button')
 const summary=find('summary')
 summary.setAttribute('aria-label','Back')
 summary.innerHTML=`${icon('back')}<strong>Choose destination</strong>`
 tabs.innerHTML=`<div>${icon('target')}</div><div></div>`
 tabs.firstChild.prepend(pickup)
 tabs.lastChild.append(destination)
 tabs.append(input)
 const header=document.createElement('div')
 header.className='pickerSave'
 header.innerHTML=icon('bookmark')
 header.append(fav)
 const panel=document.createElement('div')
 panel.className='pickerPanel'
 panel.innerHTML=` <div class="placeShortcuts">${['resorts','streets','sights','more'].map((id,i)=>`<button type="button" data-filter="${id}">${icon(id)}${['Beaches','Streets','Landmarks','More'][i]}</button>`).join('')}</div>
 <div class="placeMapCard">
  <svg class="placeCoast" aria-hidden="true" viewBox="0 0 360 180" preserveAspectRatio="xMidYMid slice">
   <defs>
    <linearGradient id="mwSea"><stop stop-color="#b4f4ee"/><stop offset="1" stop-color="#71d9e8"/></linearGradient>
    <linearGradient id="mwFade" x2="0" y2="1"><stop offset=".52" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white"/></linearGradient>
    <pattern id="mwBlocks" width="118" height="80" patternUnits="userSpaceOnUse" patternTransform="rotate(26)">
     <rect width="118" height="80" fill="#eeece3"/><path fill="#c4e893" d="M0 0H38V25H0zM75 52h43v28H75z"/>
     <path stroke="white" stroke-width="3" fill="none" d="M0 0H118V80H0zM38 0v80M75 0v80M0 25h75M38 52h80"/>
    </pattern>
   </defs>
   <rect width="360" height="180" fill="url(#mwBlocks)"/>
   <path d="M-10 140Q75 65 130 80T245-10M50-10Q140 45 139 190M-5 54Q65 18 135 49T240 110" stroke="white" stroke-width="6" fill="none"/>
   <path d="M315-10C258 15 293 36 226 64S202 122 89 190H370V-10Z" stroke="#fff3cc" stroke-width="6" fill="url(#mwSea)"/>
   <ellipse cx="180" cy="95" rx="10" ry="3" fill="#263328" opacity=".3"/>
   <path d="M180 95Q165 76 165 69a15 15 0 1 1 30 0Q195 76 180 95" fill="#007738"/><circle cx="180" cy="69" r="6" fill="white"/>
   <rect width="360" height="180" fill="url(#mwFade)"/>
  </svg>
  <strong></strong><div class="mapAction">${icon('map')}</div>
 </div>`
 const list=document.createElement('div')
 list.className='placeList'
 list.append(status,results)
 const source=find('.placeSource')
 const card=panel.querySelector('.placeMapCard')
 card.querySelector('.mapAction').append(pin)
 suggest.textContent='+ Suggest a place'
 card.append(suggest)
 filters.hidden=true
 panel.prepend(tabs)
 card.before(filters,list)
 panel.append(source)
 box.replaceChildren(summary,header,panel)
 const more=find('[data-filter=more]')
 more.setAttribute('aria-expanded','false')
 for(const shortcut of box.querySelectorAll('[data-filter]')){
  shortcut.onclick=()=>{
   const id=shortcut.dataset.filter
   if(id==='more'){
    filters.hidden=!filters.hidden
    more.setAttribute('aria-expanded',String(!filters.hidden))
   }else{
    const selected=shortcut.getAttribute('aria-pressed')==='true'
    filters.querySelector('[data-category="'+(selected?'all':id)+'"]')?.click()
   }
  }
 }
 function sync(){
  if(!box.open)return
  const isPickup=pickup.getAttribute('aria-pressed')==='true'
  box.dataset.field=isPickup?'a':'b'
  summary.querySelector('strong').textContent=isPickup?'Choose pickup':'Choose destination'
  input.setAttribute('aria-label',isPickup?'Search pickup':'Search destination')
  const query=input.value.trim()
  const active=filters.querySelector('[aria-pressed=true]')?.dataset.category
  for(const b of box.querySelectorAll('[data-filter]:not([data-filter=more])'))b.setAttribute('aria-pressed',String(active===b.dataset.filter))
  card.querySelector('strong').textContent=query?'Can’t find '+query+'?':'Choose a point on the map'
  box.classList.toggle('pinFirst',!query||results.childElementCount>3)
  if(status.textContent==='Similar names · 1 of 1 place')status.textContent='Similar match'
  for(const row of results.querySelectorAll('.placeRow:not(:has(svg))')){
   const detail=row.querySelector('small')
   const street=detail.textContent.startsWith('Street')
   if(street)detail.textContent=detail.textContent.replace(/^Street · approximate · /,'')
   row.insertAdjacentHTML('afterbegin',icon(street?'streets':'pin'))
  }
  fav.setAttribute('aria-label',(fav.getAttribute('aria-pressed')==='true'?'Remove from saved places: ':'Save place: ')+(isPickup?pickup:destination).textContent)
 }
 new MutationObserver(sync).observe(status,{childList:true})
 box.addEventListener('toggle',()=>{
  if(!box.open){filters.hidden=true;more.setAttribute('aria-expanded','false')}
  else sync()
 })
 sync()
})()
