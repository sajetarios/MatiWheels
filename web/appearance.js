/* Appearance is local to this device, independent of the signed-in account.
 * Map V2 retains its existing theme API, layers, route and camera. */
(() => {
  const root = document.documentElement;
  const key = 'mw.appearance.v1';
  let mode = 'light', map = null, applied = null, appliedMode = '';
  try { if (localStorage.getItem(key) === 'dark') mode = 'dark'; } catch {}
  const label = () => mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  function refresh() {
    root.dataset.appearance = mode;
    root.style.colorScheme = mode;
    for (const button of document.querySelectorAll('.mw-appearance-toggle')) {
      button.setAttribute('aria-pressed', String(mode === 'dark'));
      button.setAttribute('aria-label', label());
      button.title = label();
      button.replaceChildren();
      const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
      icon.setAttribute('viewBox','0 0 24 24');
      icon.setAttribute('fill','none'); icon.setAttribute('stroke','currentColor');
      icon.setAttribute('stroke-width','1.7'); icon.setAttribute('stroke-linecap','round');
      const path = document.createElementNS(icon.namespaceURI,'path');
      path.setAttribute('d',mode==='dark'?'M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z':'M20.9 13.3A9 9 0 0 1 10.7 3.1 9 9 0 1 0 20.9 13.3Z');
      icon.append(path); button.append(icon);
    }
    if (map && (map!==applied || mode!==appliedMode)) {
      map.setTheme?.(mode==='dark'?'night':'day');
      applied=map; appliedMode=mode;
    }
  }
  function set(next, persist=true) {
    mode=next==='dark'?'dark':'light';
    if(persist)try{localStorage.setItem(key,mode)}catch{}
    refresh();
  }
  function add(host) {
    if (!host || host.querySelector(':scope > .mw-appearance-toggle')) return;
    const button=document.createElement('button');
    button.type='button'; button.className='mw-appearance-toggle';
    button.addEventListener('click',()=>set(mode==='dark'?'light':'dark'));
    host.append(button);
    refresh();
  }
  function mount() {
    add(document.querySelector('main > header, #rideScroll > header, body > header'));
    add(document.getElementById('driverQuick'));
    // The profile stays accessible even while the map sheet is collapsed.
    const heading=document.getElementById('heading');
    if(heading?.textContent==='Profile')add(heading.parentElement);
    else heading?.parentElement.querySelector(':scope > .mw-appearance-toggle')?.remove();
  }
  root.dataset.appearance=mode;
  root.style.colorScheme=mode;
  window.mwAppearance={map(next){map=next;if(next && (next!==applied || mode!==appliedMode))refresh()}};
  function ready(){
    mount();
    const heading=document.getElementById('heading');
    if(heading)new MutationObserver(mount).observe(heading,{childList:true,subtree:true});
    const app=document.getElementById('app');
    if(app)new MutationObserver(mount).observe(app,{attributes:true,attributeFilter:['hidden','data-stage']});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready,{once:true});else ready();
  addEventListener('storage',e=>{if(e.key===key)set(e.newValue,false)});
})();
