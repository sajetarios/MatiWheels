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
  let focusGuide=null, focusWatch=null;
  function resetFocus() {
    if(!focusGuide) return;
    const footer=focusGuide.querySelector('.mw-navfooter'), content=focusGuide.querySelector('.mw-options-content');
    if(footer && content) {
      const summary=footer.querySelector('.mw-trip-summary');
      const traffic=content.querySelector(':scope > .mw-traffic-status');
      if(traffic) {
        if(focusGuide.dataset.mwRouted==='true')summary.after(traffic);
        else focusGuide.querySelector('.mw-navhead')?.append(traffic);
      }
      const options=footer.querySelector('.mw-options');
      for(const selector of ['.mw-alternatives','.mw-voice']){
        const node=content.querySelector(':scope > '+selector);
        if(node) footer.insertBefore(node,options);
      }
      summary?.querySelector('[data-mw-traffic-glance]')?.remove();
    }
    focusGuide.querySelector('[data-mw-close-legend]')?.remove();
    focusGuide.classList.remove('mw-map-focus-v2');
    delete focusGuide.dataset.mwRouted;
    focusWatch?.disconnect(); focusWatch=null; focusGuide=null;
  }
  function syncFocus(map) {
    const guide=map.querySelector('.mw-guide.mw-navigation');
    if(guide!==focusGuide) resetFocus();
    const head=guide?.querySelector('.mw-navhead'), footer=guide?.querySelector('.mw-navfooter');
    const summary=footer?.querySelector('.mw-trip-summary'), details=footer?.querySelector('.mw-options');
    const content=details?.querySelector('.mw-options-content');
    const traffic=guide?.querySelector('.mw-traffic-status'), signal=traffic?.querySelector('.mw-signal');
    const alt=guide?.querySelector('.mw-alternatives'), voice=guide?.querySelector('.mw-voice');
    if(!head||!footer||!summary||!details||!content||!traffic||!signal||!alt||!voice){resetFocus();return;}
    if(!focusGuide) {
      focusGuide=guide;
      focusWatch=new MutationObserver(enqueue);
      // Watch the existing renderer's node relocation and traffic label, not the map canvas.
      for(const node of [head,footer,content])focusWatch.observe(node,{childList:true});
      focusWatch.observe(signal,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      focusWatch.observe(traffic,{attributes:true,attributeFilter:['data-traffic']});
    }
    const legend=footer.querySelector('.mw-traffic-legend-popover');
    if(legend&&!legend.querySelector('[data-mw-close-legend]')){
      const close=document.createElement('button');close.type='button';close.dataset.mwCloseLegend='';
      close.textContent='Close legend';
      close.addEventListener('click',()=>{
        if(!legend.hidden)traffic.querySelector('.mw-traffic-legend-btn')?.click();
        details.querySelector('summary')?.focus({preventScroll:true});
      });
      legend.append(close);
    }
    const routed=traffic.parentNode===footer||(traffic.parentNode===content&&guide.dataset.mwRouted==='true');
    if(guide.dataset.mwRouted!==String(routed))guide.dataset.mwRouted=String(routed);
    guide.classList.add('mw-map-focus-v2');
    // Keep the same elements and live event listeners. The renderer can move traffic
    // back into the header on route loss or back into the footer on its next update.
    if(details.open) {
      if(traffic.parentNode!==content)content.prepend(traffic);
      if(alt.parentNode!==content)content.insertBefore(alt,content.firstChild?.nextSibling??null);
      if(voice.parentNode!==content)content.insertBefore(voice,content.querySelector('label')||null);
    } else {
      if(traffic.parentNode===content){if(routed)summary.after(traffic);else head.append(traffic);}
      if(alt.parentNode===content)footer.insertBefore(alt,details);
      if(voice.parentNode===content)footer.insertBefore(voice,details);
    }
    let badge=summary.querySelector('[data-mw-traffic-glance]');
    if(!signal.hidden && signal.textContent.trim()) {
      if(!badge){badge=document.createElement('span');badge.dataset.mwTrafficGlance='';summary.append(badge);}
      if(badge.textContent!==signal.textContent)badge.textContent=signal.textContent;
      if(badge.dataset.traffic!==traffic.dataset.traffic)badge.dataset.traffic=traffic.dataset.traffic;
    } else badge?.remove();
  }
  document.addEventListener('toggle',e=>{if(e.target.matches?.('.mw-options'))enqueue();},true);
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
        resetFocus();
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
      for (const node of [panel,grip,actions,top,map]) resizeObserver.observe(node);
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
    if(!document.body.classList.contains('mw-compact-trip-overlay'))document.body.classList.add('mw-compact-trip-overlay');
    syncFocus(map);
    const gRect=grip.getBoundingClientRect(), aRect=actions.getBoundingClientRect(), panelStyle=getComputedStyle(panel);
    // The drop-off bar uses a single grid row, both when collapsed and expanded.
    // Reserve only that row, not the expanded details sheet.
    const singleRow=panelStyle.display==='grid'&&Math.min(gRect.bottom,aRect.bottom)>Math.max(gRect.top,aRect.top);
    const bar=Math.ceil((singleRow?Math.max(gRect.height,aRect.height):gRect.height+aRect.height)+
      (parseFloat(panelStyle.paddingTop)||0)+(parseFloat(panelStyle.paddingBottom)||0)+panel.offsetHeight-panel.clientHeight);
    const measure=[bar,innerWidth,innerHeight,map.querySelector('#map')?.clientHeight].join(':');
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
