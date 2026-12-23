/* Additive presentation layer: never replaces the original driver module,
   ride actions, session logic, map instance, backend requests or navigation. */
(() => {
  'use strict';
  if (document.documentElement.dataset.role !== 'driver' ||
      document.documentElement.dataset.mwCompactTripOverlay ||
      getComputedStyle(document.documentElement).getPropertyValue('--mw-compact-overlay-ready').trim() !== '1') return;
  document.documentElement.dataset.mwCompactTripOverlay = '1';
  const get = id => document.getElementById(id);
  const media = matchMedia('(max-width: 899px) and (orientation: portrait), (max-width: 599px)');
  let frame = 0, active = false, mapView = null, resizeObserver = null;
  let statusParent = null, shieldParent = null, lastMeasure = '';
  const required = ['app','driverTop','driverQuick','driverStatusRow','driverStatus','driverPanel','driverGrip','driverScroll','driverActions','mapStage','safetyShield'];
  const enqueue = () => {
    if (!frame) frame = requestAnimationFrame(sync);
  };
  function sync() {
    frame = 0;
    const nodes = Object.fromEntries(required.map(id => [id,get(id)]));
    const {app,driverTop:top,driverQuick:quick,driverStatusRow:status,driverPanel:panel,
           driverGrip:grip,driverScroll:scroll,driverActions:actions,mapStage:map,safetyShield:shield} = nodes;
    const compatible = required.every(id=>nodes[id]) && top.contains(quick) &&
      panel.contains(grip) && panel.contains(scroll) && panel.contains(actions) &&
      typeof window.mwDriverHome?.render === 'function';
    // Fail open: no visual change if the current production DOM is incompatible.
    const stage = Number(app?.dataset.driverStage ?? app?.dataset.stage);
    const compact = compatible && !app.hidden && media.matches &&
      stage>=2 && stage<=4 && map.dataset.navigation==='driver' &&
      document.body.classList.contains('mw-driver-home') &&
      document.body.classList.contains('mw-driver-navigation');
    if (!compact) {
      if (active) {
        document.body.classList.remove('mw-compact-trip-overlay');
        if (status && top?.contains(status) && statusParent?.isConnected) statusParent.append(status);
        if (shield && app?.contains(shield) && shieldParent?.isConnected && !app.hidden) {
          // Restore the original container in navigation; preserve the app's non-navigation relocation.
          if (map?.dataset.navigation==='driver') shieldParent.append(shield);
        }
        if (grip) {
          grip.querySelector('[data-mw-compact-label]')?.remove();
          grip.querySelector('[data-mw-compact-arrow]')?.remove();
          grip.setAttribute('aria-label',panel?.dataset.expanded==='true'?'Reduce driver panel':'Expand driver panel');
        }
        app?.style.removeProperty('--driver-ride-bar-height');
        resizeObserver?.disconnect(); resizeObserver = null;
        window.dispatchEvent(new Event('resize'));
      }
      active=false; lastMeasure=''; return;
    }
    if (!active) {
      statusParent=status.parentNode;
      shieldParent=shield.parentNode;
      active=true;
      resizeObserver=new ResizeObserver(enqueue);
      for (const node of [panel,grip,actions,top]) resizeObserver.observe(node);
    }
    if (status.parentNode!==top) top.insertBefore(status,quick);
    if (shield.parentNode!==app) app.append(shield);
    let label=grip.querySelector('[data-mw-compact-label]');
    if (!label) {
      label=document.createElement('strong'); label.dataset.mwCompactLabel=''; grip.append(label);
      const arrow=document.createElement('i'); arrow.dataset.mwCompactArrow=''; arrow.setAttribute('aria-hidden','true'); grip.append(arrow);
    }
    const expanded=panel.dataset.expanded==='true';
    const text=expanded?'Hide trip details':'Show trip details';
    if(label.textContent!==text) label.textContent=text;
    if(grip.getAttribute('aria-label')!==text) grip.setAttribute('aria-label',text);
    if(grip.getAttribute('aria-expanded')!==String(expanded)) grip.setAttribute('aria-expanded',String(expanded));
    document.body.classList.add('mw-compact-trip-overlay');
    const bar=Math.ceil(grip.getBoundingClientRect().height+actions.getBoundingClientRect().height+panel.offsetHeight-panel.clientHeight);
    const measure=[bar,innerWidth,innerHeight].join(':');
    if(measure!==lastMeasure){
      lastMeasure=measure;
      app.style.setProperty('--driver-ride-bar-height',bar+'px');
      // Let the existing renderer resize its own map instance; do not construct a map.
      if(typeof mapView?.resize==='function') mapView.resize();
      else window.dispatchEvent(new Event('resize'));
    }
  }
  // Retain the production renderer and its exact arguments and return value.
  const home=window.mwDriverHome;
  if(home && typeof home.render==='function'){
    const render=home.render;
    home.render=function(...args){
      const result=render.apply(this,args);
      mapView=args[1]?.view??mapView;
      enqueue();
      return result;
    };
  }
  const bodyObserver=new MutationObserver(enqueue);
  bodyObserver.observe(document.body,{attributes:true,attributeFilter:['class']});
  const app=get('app'), panel=get('driverPanel'), map=get('mapStage'), grip=get('driverGrip');
  if(app) bodyObserver.observe(app,{attributes:true,attributeFilter:['hidden','data-stage','data-driver-stage'],childList:true});
  if(panel) bodyObserver.observe(panel,{attributes:true,attributeFilter:['data-expanded']});
  if(map) bodyObserver.observe(map,{attributes:true,attributeFilter:['data-navigation'],childList:true});
  if(grip) bodyObserver.observe(grip,{attributes:true,attributeFilter:['aria-label','aria-expanded']});
  media.addEventListener('change',enqueue);
  window.addEventListener('resize',enqueue,{passive:true});
  window.visualViewport?.addEventListener('resize',enqueue,{passive:true});
  document.addEventListener('keydown',event=>{
    if(active && event.key==='Escape' && get('driverPanel')?.dataset.expanded==='true'){
      event.preventDefault(); get('driverGrip')?.click(); get('driverGrip')?.focus({preventScroll:true});
    }
  });
  enqueue();
})();
