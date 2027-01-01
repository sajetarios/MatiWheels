/* Presentation only: the existing booking flow and the one mounted Map V2
   remain authoritative. No independent account, trip, or driver state. */
(() => {
  const app = document.getElementById('app');
  if (!app || document.documentElement.dataset.role !== 'passenger' ||
      getComputedStyle(document.documentElement).getPropertyValue('--mw-reference-home-ready').trim() !== '1') return;
  const byId = id => document.getElementById(id);
  const make = (tag, cls, parent, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const button = (parent, cls, label, action) => {
    const el = make('button', cls, parent, label);
    el.type = 'button';
    el.onclick = action;
    return el;
  };
  let requested = true, lastStage, lastStep, lastAccount, state, mapView, queued = false;
  const main = app.closest('main');
  function bindTripSheet(main){
    // Keep the map's control nodes intact when routing refreshes.
    const stage=document.getElementById('mapStage');
    if(!stage||!main||!window.ResizeObserver)return;
    let row;
    const measure=new ResizeObserver(()=>{
      if(row)main.style.setProperty('--trip-row',row.offsetHeight+'px');
    });
    function sync(){
      const next=stage.querySelector('.mw-navfooter');
      if(next!==row){
        measure.disconnect();
        row=next;
        if(row)measure.observe(row);
        else main.style.removeProperty('--trip-row');
      }
      if(row&&main.dataset.lift==='low'){
        const menu=row.querySelector('.mw-options[open]');
        if(menu)menu.open=false;
      }
    }
    const observer=new MutationObserver(sync);
    observer.observe(stage,{childList:true,subtree:true});
    observer.observe(main,{attributes:true,attributeFilter:['data-lift']});
    sync();
  }
  bindTripSheet(main);
  const compact = button(main,'mw-ride-compact','',()=>byId('rideGrip')?.click());
  compact.id='rideCompact';
  compact.hidden=true;
  const compactTitle=make('span','mw-compact-title',compact);
  const compactStatus=make('span','mw-compact-status',compact);
  // Format only the straight-line fallback. Map V2 owns route and live ETA updates.
  const stage=byId('mapStage');
  function formatDistance(){
    const distance=stage.querySelector('.mw-trip-summary .mw-distance');
    const suffix=' · No road ETA';
    if(!distance?.textContent.endsWith(suffix))return;
    distance.textContent=distance.textContent.slice(0,-suffix.length);
    make('small','',distance,'Arrival time unavailable');
  }
  if(stage){
    formatDistance();
    new MutationObserver(records=>{
      if(records.some(({target,addedNodes})=>target.matches?.('.mw-distance')||
        Array.from(addedNodes).some(node=>node.matches?.('.mw-navigation,.mw-navfooter'))))formatDistance();
    }).observe(stage,{childList:true,subtree:true});
  }
  function compactText(){
    const title=byId('title')?.textContent.trim()||'Trip details';
    const status=byId('tracking')?.hidden?'':byId('liveStatus')?.textContent.trim()||'';
    if(compactTitle.textContent!==title)compactTitle.textContent=title;
    if(compactStatus.textContent!==status)compactStatus.textContent=status;
    compactStatus.hidden=!status;
    compact.setAttribute('aria-label',['Expand trip details',title,status].filter(Boolean).join(' · '));
    compact.hidden=app.hidden||app.dataset.stage==='0'||main.dataset.lift!=='low';
  }
  new MutationObserver(compactText).observe(main,{attributes:true,attributeFilter:['data-lift']});
  for(const id of ['title','liveStatus']) new MutationObserver(compactText).observe(byId(id),{childList:true,subtree:true});
  // On the confirmed-route screen, the existing route pill opens the actual
  // route editor rather than introducing a second destination control.
  byId('routePill')?.addEventListener('click',event=>{
    if(app.dataset.booking!=='1'||main.dataset.lift!=='low')return;
    event.stopImmediatePropagation();
    byId('rideGrip')?.click();
    byId('placeFieldB')?.click();
  },true);
  const intro = make('section', 'mw-home-intro');
  intro.id = 'mwHomeIntro';
  const top = make('div', 'mw-home-top', intro);
  const greeting = make('p', 'mw-home-greeting', top);
  const profile = button(top, 'mw-home-avatar', '', () => byId('dock')?.querySelector('[aria-label="Profile"]')?.click());
  profile.setAttribute('aria-label', 'Open profile');
  make('h1', '', intro, 'Where to?');

  const recent = make('section', 'mw-home-recent');
  recent.id = 'mwHomeHistory';
  const head = make('div', 'mw-home-section-head', recent);
  make('h2', '', head, 'Recent trips');
  button(head, 'mw-home-see-all', 'See all', () => byId('dock')?.querySelector('[aria-label="History"]')?.click());
  const card = make('div', 'mw-home-trip-card', recent);
  let historyKey = '';
  const date = new Intl.DateTimeFormat('en-PH', {dateStyle:'medium',timeZone:'Asia/Manila'});
  function renderHistory() {
    const trip = [...(state?.history || [])].sort((a,b)=>(Number(b.updated)||0)-(Number(a.updated)||0))[0];
    const key = JSON.stringify(trip || null);
    if (key === historyKey) return;
    historyKey = key;
    card.replaceChildren();
    if (!trip) {
      make('p', 'mw-home-empty', card, 'Your completed and cancelled trips will appear here.');
      return;
    }
    const row = make('div', 'mw-home-trip-route', card);
    make('span', 'mw-home-trip-mark', row, '↗').setAttribute('aria-hidden','true');
    const route = make('div', '', row);
    make('small', '', route, trip.pickupLabel || (trip.custom ? 'Custom pickup' : places[trip.a]) || 'Pickup');
    make('strong', '', route, trip.destLabel || places[trip.b] || 'Destination');
    const facts = make('div', 'mw-home-trip-facts', card);
    const value = (label, value) => {
      const block = make('div', '', facts);
      make('small', '', block, label);
      make('strong', '', block, value);
    };
    value('Date', Number.isFinite(trip.updated) && trip.updated > 0 ? date.format(trip.updated) : '—');
    if (Number.isFinite(trip.km)) value('Distance', trip.km.toLocaleString('en-PH',{maximumFractionDigits:1})+' km');
    else value('Journey', Number.isFinite(trip.minutes) ? trip.minutes+' min' : '—');
    value('Fare', trip.s===6 && Number.isFinite(trip.fare) ? '₱'+trip.fare.toLocaleString('en-PH') : 'Cancelled');
  }
  function resize() {
    requestAnimationFrame(() => { mapView?.resize(); requestAnimationFrame(() => mapView?.resize()); });
  }
  function mode(on) {
    const value = on ? 'overview' : 'booking';
    if(app.dataset.mwHome === value) return;
    app.dataset.mwHome = value;
    if (on) main.scrollTop = 0;
    resize();
  }
  function workspace() {
    requested = false;
    mode(false);
  }
  function sync() {
    queued = false;
    const stage = app.dataset.stage, step = app.dataset.booking;
    const enteredRoute=stage==='0'&&step==='1'&&lastStep==='0';
    lastStep=step;
    compactText();
    if(enteredRoute&&main.dataset.lift!=='low')byId('rideGrip')?.click();
    if (app.hidden) { requested = true; state = null; historyKey = ''; card.replaceChildren(); greeting.textContent=''; profile.textContent=''; }
    const visible = state?.approved && !app.hidden && stage === '0' && !byId('mapStage')?.hidden && !byId('map')?.hidden;
    if (lastStage && lastStage !== '0' && stage === '0') requested = true;
    lastStage = stage;
    if (step && step !== '0') requested = false;
    if (!visible || !byId('rideScroll')) { mode(false); return; }
    const scroller = byId('rideScroll');
    if (intro.parentNode !== scroller) scroller.prepend(intro, recent);
    if (profile.textContent !== (state.name || '').trim().slice(0,1).toUpperCase()) {
      profile.textContent = (state.name || '').trim().slice(0,1).toUpperCase();
    }
    const hello = state.name ? 'Hello, '+state.name.split(' ')[0] : 'Ready for your next ride?';
    if (greeting.textContent !== hello) greeting.textContent = hello;
    renderHistory();
    mode(requested && step === '0' && !byId('map')?.classList.contains('big'));
  }
  function schedule() {
    if (!queued) { queued = true; queueMicrotask(sync); }
  }
  // Follow existing state transitions without patching or recreating Map V2.
  const observer = new MutationObserver(schedule);
  observer.observe(app, {attributes:true,attributeFilter:['hidden','data-stage','data-booking'],childList:true});
  for (const el of [byId('mapStage'),byId('map')]) {
    if(el) observer.observe(el,{attributes:true,attributeFilter:['hidden','class']});
  }
  // rides.js has the authoritative booking-step reset on #dock. Register
  // after it, rather than a capture-phase microtask that can read step 2
  // before the real Home handler runs and erase the user's intent.
  byId('dock')?.addEventListener('click', event => {
    if (!event.target.closest('[aria-label="Home"]') || state?.trip) return;
    if (byId('map')?.classList.contains('big')) byId('expand')?.click();
    requested = true;
    schedule();
  });
  document.addEventListener('click', event => {
    if (app.dataset.mwHome === 'overview' && event.target.closest('#placeFieldA,#placeFieldB,#go,#expand,#whereMati')) workspace();
  },true);
  window.mwCommercialHome = {
    render(next, context) {
      const account = next?.accountId || next?.id || next?.name;
      if (account !== lastAccount) { lastAccount = account; requested = true; historyKey = ''; }
      state = next;
      mapView = context?.view;
      schedule();
    }
  };
  if(typeof t !== 'undefined' && t) window.mwCommercialHome.render(t,{view});
})();
