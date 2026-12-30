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
  let requested = true, lastStage, lastAccount, state, mapView, queued = false;
  const main = app.closest('main');
  const intro = make('section', 'mw-home-intro');
  intro.id = 'mwHomeIntro';
  const top = make('div', 'mw-home-top', intro);
  const greeting = make('p', 'mw-home-greeting', top);
  const profile = button(top, 'mw-home-avatar', '', () => byId('dock')?.querySelector('[aria-label="Profile"]')?.click());
  profile.setAttribute('aria-label', 'Open profile');
  make('h1', '', intro, 'Where do you want to go?');
  const search = button(intro, 'mw-home-search', '', () => {
    workspace();
    byId('placeFieldB')?.click();
  });
  const mark = make('span', 'mw-home-search-icon', search, '⌕');
  mark.setAttribute('aria-hidden', 'true');
  make('span', '', search, 'Find your destination');
  make('span', 'mw-home-arrow', search, '→').setAttribute('aria-hidden','true');
  const actions = make('div', 'mw-home-actions', intro);
  button(actions, 'mw-home-map-link', 'Open booking map', workspace);
  button(actions, 'mw-home-rent-link', 'Rent a car', () => byId('rentalTab')?.click());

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
    byId('rentalTab') ? actions.lastElementChild.hidden = false : actions.lastElementChild.hidden = true;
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
    if (app.dataset.mwHome === 'overview' && event.target.closest('#form,#go,#expand,#bookingBack,#routePill,#whereMati')) workspace();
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
