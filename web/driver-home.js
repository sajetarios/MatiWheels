/* Driver presentation only. Ride state, consent and actions remain in pilot.js. */
(() => {
  if (document.documentElement.dataset.role !== 'driver') return;
  // Keep the established page usable if this optional stylesheet fails to load.
  if (getComputedStyle(document.documentElement).getPropertyValue('--mw-driver-home-ready').trim() !== '1') return;
  const byId = id => document.getElementById(id);
  const app = byId('app');
  if (!app) return;

  const make = (tag, id, host, text) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (text) node.textContent = text;
    host?.append(node);
    return node;
  };
  const move = (id, host) => {
    const node = byId(id);
    if (node && node.parentNode !== host) host.append(node);
    return node;
  };
  const time = value => new Date(value).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  const top = make('div', 'driverTop', app);
  const brand = make('div', 'driverBrand', top);
  const originalBrand = document.querySelector('main > header > strong');
  if (originalBrand) brand.innerHTML = originalBrand.innerHTML;
  const brandLabel = make('span', '', brand, 'DRIVER');
  brandLabel.className = 'driverWordmarkLabel';
  const quick = make('div', 'driverQuick', top);
  const notifications = make('span', 'driverNotificationAnchor', quick);
  notifications.hidden = true;
  const statusRow = make('div', 'driverStatusRow', app);
  const status = make('span', 'driverStatus', statusRow);
  status.setAttribute('role', 'status');
  move('conn', statusRow);

  const panel = make('section', 'driverPanel', app);
  panel.setAttribute('aria-label', 'Driver controls');
  const grip = make('button', 'driverGrip', panel);
  grip.type = 'button';
  grip.setAttribute('aria-controls', 'driverScroll');
  grip.setAttribute('aria-label', 'Expand driver panel');
  grip.setAttribute('aria-expanded', 'false');
  grip.innerHTML = '<span aria-hidden="true"></span>';
  const compact = make('div', 'driverCompact', panel);
  compact.hidden = true;
  const scroller = make('div', 'driverScroll', panel);
  const heading = make('div', 'driverHeading', scroller);
  const vehicleTag = make('div', 'driverVehicleTag', heading);
  const hero = make('section', 'driverVehicleHero', heading);
  hero.hidden = true;
  make('small', '', hero, 'Your registered vehicle');
  const heroName = make('h2', 'driverHeroName', hero);
  const heroImage = make('img', 'driverHeroImage', hero);
  heroImage.alt = 'Vehicle category illustration';
  const heroMeta = make('small', 'driverHeroMeta', hero);
  const overviewStats = make('div', 'driverOverviewStats', heading);
  overviewStats.hidden = true;
  const availability = make('div', 'driverAvailability', heading);
  const location = make('p', 'driverLocation', availability);
  const until = make('p', 'driverUntil', availability);
  const options = make('details', 'driverOptions', scroller);
  const summary = make('summary', '', options);
  summary.innerHTML = '<span>Driver options</span><span class="driverChevron" aria-hidden="true">⌄</span>';
  const optionsContent = make('div', 'driverOptionsContent', options);
  const waiting = make('div', 'driverWaiting', optionsContent);
  const mapSettings = make('div', 'driverMapSettings', optionsContent);
  const vehicle = make('details', 'driverVehicle', optionsContent);
  make('summary', '', vehicle, 'Vehicle & verification');
  const balance = make('button', 'driverBalance', optionsContent);
  balance.type = 'button';
  balance.addEventListener('click', () => byId('dock')?.children[3]?.click());
  const disclaimer = make('p', 'driverDisclaimer', optionsContent);
  const actions = make('div', 'driverActions', panel);
  actions.setAttribute('aria-label', 'Ride actions');
  let current = null;
  let mapView = null;
  let locationText = '';
  let gpsTime = 0;
  let gpsMessage = '';
  let gpsReading = false;
  let previousStage = -1;
  let resizeFrame = 0;
  let previousLayout = '';

  // Map resizing follows the actual panel dimensions, including native details
  // and dynamic type. It never creates or replaces a map instance.
  function resize() {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      if (app.hidden) return;
      const height = Math.ceil(panel.getBoundingClientRect().height);
      const layout = [height, innerWidth, innerHeight].join(':');
      if (layout === previousLayout) return;
      previousLayout = layout;
      app.style.setProperty('--driver-panel-height', height + 'px');
      app.style.setProperty('--driver-map-inset', Math.round(height * .45) + 'px');
      mapView?.resize();
    });
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(panel);
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  options.addEventListener('toggle', resize);
  vehicle.addEventListener('toggle', resize);
  function setPanel(mode) {
    panel.dataset.expanded=String(mode==='expanded');
    panel.dataset.collapsed=String(mode==='collapsed');
    compact.hidden=mode!=='collapsed';
    grip.setAttribute('aria-expanded',String(mode!=='collapsed'));
    grip.setAttribute('aria-label',mode==='collapsed'?'Expand driver panel':'Collapse driver panel');
    resize();
  }
  let gestureY=null, swiped=false;
  grip.addEventListener('pointerdown',e=>{gestureY=e.clientY;swiped=false;grip.setPointerCapture(e.pointerId)});
  grip.addEventListener('pointerup',e=>{
    if(gestureY===null)return;
    const dy=e.clientY-gestureY;gestureY=null;
    if(Math.abs(dy)<25)return;
    swiped=true;
    setPanel(dy>0?'collapsed':panel.dataset.collapsed==='true'?'rest':'expanded');
  });
  grip.addEventListener('pointercancel',()=>{gestureY=null});
  grip.addEventListener('click', () => {
    if(swiped){swiped=false;return}
    setPanel(panel.dataset.collapsed==='true'?'rest':panel.dataset.expanded==='true'?'collapsed':'expanded');
  });
  grip.addEventListener('keydown',e=>{
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();setPanel(e.key==='ArrowUp'?'expanded':'collapsed')
  });

  function updateAvailability() {
    if (!current || app.hidden) return;
    const stage = current.trip?.s || 0;
    const now = Date.now();
    const lease = current.availableUntil > now;
    const paused = current.coveragePaused || (current.matchingReady === false && !lease);
    const reconnecting = byId('alert')?.dataset.syncError === '1';
    status.dataset.state = stage ? 'trip' : reconnecting ? 'checking' : !current.online ? 'offline' : paused ? 'paused' : 'online';
    status.textContent = stage === 1 ? 'New request' : stage >= 2 && stage <= 4 ? 'On a trip' : stage === 5 ? 'Payment' : reconnecting ? 'Reconnecting' : !current.online ? 'Offline' : paused ? 'Matching paused' : 'Online';
    availability.hidden = !!stage;
    if (stage) return;
    if (!current.online) {
      byId('title').textContent = 'Ready when you are';
      location.textContent = 'Current location (GPS)';
      until.textContent = gpsMessage || (gpsTime ? (now - gpsTime <= 20000 ? 'GPS ready' : 'Last GPS reading') + (locationText ? ' · ' + locationText : '') : 'Go online will use a fresh GPS reading.');
      until.dataset.gps = gpsReading ? 'loading' : gpsMessage ? 'notice' : gpsTime ? 'ready' : 'default';
    } else {
      delete until.dataset.gps;
      byId('title').textContent = reconnecting ? 'Checking availability…' : paused ? 'Check your location' : 'Waiting for requests';
      location.textContent = 'Last confirmed location' + (locationText ? ' · ' + locationText : '');
      until.textContent = reconnecting ? 'Confirming your availability with the server.' : current.coveragePaused ? 'Matching is paused in this barangay.' : lease ? 'Visible until ' + time(current.availableUntil) : current.matchingReady === false ? 'Allow location access to receive requests.' : 'Confirm your location for 1-hour availability.';
    }
    until.dataset.available = String(!!(current.online && lease && !current.coveragePaused && !reconnecting));
  }

  byId('dock').addEventListener('click', event => {
    if (event.target.closest('[data-dock-key=car]')) {
      byId('sheet').close();
      const host = app.dataset.driverOverview === 'true' ? app.closest('main') : scroller;
      host.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
    }
  });

  function compactEarnings(state) {
    const card = byId('card');
    const amount = card.querySelector('.amount')?.textContent || '₱0';
    const credit = card.querySelector('.shift span:last-child')?.textContent || '';
    const controls = card.querySelector('#waitControls');
    waiting.replaceChildren();
    if (controls) waiting.append(controls);
    balance.textContent = credit ? credit + '  ›' : 'View wallet  ›';
    const earnings = document.createElement('button');
    earnings.id = 'driverEarnings';
    earnings.type = 'button';
    const label = state.controlledBooking || !state.productionMode ? 'Test earnings' : 'Today’s earnings';
    earnings.setAttribute('aria-label', label + ' ' + amount + '. Today, from your last 10 rides. Open earnings.');
    earnings.title = 'Today · from your last 10 rides';
    make('small', '', earnings, label);
    make('strong', '', earnings, amount);
    make('small', '', earnings, 'Today · last 10 rides').className = 'driverEarningsScope';
    earnings.addEventListener('click', () => byId('dock')?.children[1]?.click());
    card.replaceChildren(earnings);
    if (app.dataset.driverOverview === 'true') {
      if (card.parentNode !== overviewStats) overviewStats.prepend(card);
      if (balance.parentNode !== overviewStats) overviewStats.append(balance);
    } else {
      if (card.parentNode !== quick) quick.prepend(card);
      if (balance.parentNode !== optionsContent) optionsContent.insertBefore(balance, disclaimer);
    }
  }

  function render(state, context = {}) {
    if (!state.approved || state.role !== 'driver' || app.hidden) return;
    current = state;
    mapView = context.view;
    locationText = context.location || '';
    gpsTime = context.gpsTime || 0;
    gpsMessage = context.gpsMessage || '';
    gpsReading = !!context.gpsReading;
    const stage = state.trip?.s || 0;
    document.body.classList.add('mw-driver-home');
    app.dataset.driverStage = String(stage);
    const overview = !stage && !state.online;
    const layoutChanged = app.dataset.driverOverview !== String(overview);
    app.dataset.driverOverview = String(overview);
    overviewStats.hidden = !overview;
    if (overview) {
      // Keep the original emergency button accessible on the offline dashboard.
      const shield = byId('safetyShield');
      if (shield && shield.parentNode !== statusRow) statusRow.append(shield);
    }
    if (layoutChanged) {
      app.closest('main').scrollTop = 0;
      previousLayout = '';
    }
    if (stage !== previousStage || layoutChanged) {
      setPanel('rest');
      options.open = false;
      scroller.scrollTop = 0;
      previousStage = stage;
    }
    const title = move('title', heading);
    compact.textContent=title.textContent;
    heading.insertBefore(title, availability);
    vehicleTag.replaceChildren();
    const icon = make('span', '', vehicleTag);
    icon.innerHTML = window.mwNearbyVehicles?.icon(state.vehicle) || '';
    make('span', '', vehicleTag, window.mwNearbyVehicles?.names[state.vehicle] || 'Driver');
    const number = state.check?.vehicle?.number;
    const registered = state.check?.vehicle;
    hero.hidden = !overview;
    if (!hero.hidden) {
      heroName.textContent = [registered?.make, registered?.model].filter(Boolean).join(' ') || window.mwNearbyVehicles?.names[state.vehicle] || 'Your vehicle';
      heroMeta.textContent = [registered?.year,registered?.color,number].filter(Boolean).join(' · ');
      const source = typeof artwork !== 'undefined' ? artwork[state.vehicle] : null;
      if (source && heroImage.getAttribute('src') !== source) heroImage.src = source;
      heroImage.hidden = !source;
    }
    if (number) make('span', 'driverVehicleNumber', vehicleTag, number);
    const tripControls = move('tripControls', scroller);
    const tripOrder = stage === 5 ? ['pay', 'ridebox', 'selectionActions', 'tracking'] : ['ridebox', 'selectionActions', 'tracking', 'pay'];
    tripControls.append(...tripOrder.map(byId).filter(Boolean));
    scroller.append(options);
    move('go', actions);
    move('cancel', actions);
    move('base', optionsContent);
    optionsContent.prepend(byId('base'));
    move('note', mapSettings);
    move('tools', mapSettings);
    move('verified', vehicle);
    const emailReminder = move('emailReminderBanner', optionsContent);
    if (emailReminder) optionsContent.insertBefore(emailReminder, vehicle);
    const traffic = app.querySelector('.mw-preview-traffic');
    if (traffic) mapSettings.append(traffic);
    vehicle.hidden = byId('verified').hidden;
    disclaimer.textContent = state.controlledBooking ? 'Test rides only · No payment or payout.' : 'Fares and journey times are estimates. Paid rides are unavailable.';
    compactEarnings(state);
    byId('dock').setAttribute('aria-label', 'Driver navigation');
    byId('dock').setAttribute('role', 'navigation');
    syncPortalDock();
    updateAvailability();
    resize();
  }

  // Approval and expired-session flows may hide #app without another paint.
  // Releasing the presentation class immediately restores their normal scroll.
  new MutationObserver(() => {
    if (!app.hidden) return;
    document.body.classList.remove('mw-driver-home');
    delete app.dataset.driverOverview;
    current = null;
    previousLayout = '';
  }).observe(app, {attributes: true, attributeFilter: ['hidden']});
  setInterval(updateAvailability, 1000);
  window.mwDriverHome = {render};
})();
