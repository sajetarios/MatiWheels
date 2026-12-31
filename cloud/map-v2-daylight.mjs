// Additive appearance adapter for the exact production Map V2 v32 assets.
// Old URLs and bytes remain available for open sessions and rollback. The
// city geometry, camera, markers, traffic and network/GPS code are unchanged.
export function attachDaylightPalette(map, stage, host, preview) {
  const changes = [];
  const green = /park|wood|forest|grass|green|nature|garden|meadow/i;
  const major = /motorway|trunk|primary|secondary|major/i;
  const track = /path|track|foot|cycle|rail/i;
  for (const layer of map.getStyle()?.layers || []) {
    const {id, type} = layer, source = layer['source-layer'] || '';
    const set = (name, value) => changes.push([id, name, layer.paint?.[name] ?? null, value]);
    // The city clipping polygon is the only non-native basemap overlay to
    // recolor. Route, traffic, marker layers and their ordering stay intact.
    if (id === 'mw-exterior') {
      set('fill-color', '#c9e0ea'); set('fill-outline-color', 'rgba(0,0,0,0)'); continue;
    }
    if (id === 'mw-city-mask') {set('line-opacity', 0); continue;}
    if (id === 'mw-3d-buildings') {set('fill-extrusion-color', '#d2d2c9'); continue;}
    if (id.startsWith('mw-') || type === 'raster' || type === 'heatmap') continue;
    if (type === 'background') set('background-color', '#f4f3ee');
    else if (type === 'fill') {
      const color = source === 'water' || /water|ocean/i.test(id) ? '#c9e0ea'
        : source === 'building' ? '#e2dfd7'
        : green.test(id) ? '#dbe8ce' : source === 'transportation' ? '#fafaf7' : '#efeee8';
      set('fill-color', color);
      if (source === 'building') set('fill-outline-color', '#d4d2ca');
      if (source === 'water') set('fill-outline-color', '#9fc8d8');
    } else if (type === 'line') {
      const color = source === 'waterway' ? '#9fc8d8'
        : source === 'transportation'
          ? /casing|outline|stroke/i.test(id) ? '#c0c6c5'
            : major.test(id) ? '#fffdfa' : track.test(id) ? '#adb7ac' : '#ffffff'
          : /boundary|admin/i.test(id) ? '#9daea4' : '#c7ccc5';
      set('line-color', color);
    } else if (type === 'symbol' && layer.layout?.['text-field']) {
      set('text-color', source === 'water_name' ? '#376477' : '#35454b');
      set('text-halo-color', '#ffffff'); set('text-halo-width', 1.25);
    } else if (type === 'fill-extrusion') set('fill-extrusion-color', '#d2d2c9');
  }
  let applied;
  function apply() {
    const mode = stage.dataset.navTheme || (document.documentElement.dataset.appearance === 'dark' ? 'night' : 'day');
    if (mode === applied) return;
    // Paint changes only. Never call setStyle, rebuild routes or move the camera.
    for (const [id, name, dark, day] of changes) {
      try { if (map.getLayer(id)) map.setPaintProperty(id, name, mode === 'day' ? day : dark); } catch {}
    }
    host.dataset.mwPalette = mode;
    applied = mode;
  }
  const observer = new MutationObserver(apply);
  observer.observe(stage, {attributes: true, attributeFilter: ['data-nav-theme']});
  observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-appearance']});
  apply();
  return () => observer.disconnect();
}

export function installMapDaylight(next, paletteSource, css) {
  const origin = 'https://app.matiwheels.com';
  const release = {
    '/mw-map-hotfix-f6de26b/coast7/static/35121c5fe406f6027d9688fc/streets.js?passengerDark=18&matiView=32': ['8c2454f07ca6813c84f74d53edcafaf071beb3a0bf05c6cebf56fe32653a800c', 'passenger', 'streets'],
    '/mw-map-hotfix-f6de26b/night-7/static/a2a907edba385733bc113acf/vector-map.js?passengerDark=18&city=1&matiView=32': ['4076e797680dc8701568aa3f3ce08ee1e068d0257195be00e5f92a8cfa4139fe', 'passenger', 'vector'],
    '/mw-map-hotfix-f6de26b/night-driver-10/static/35121c5fe406f6027d9688fc/streets.js?driverCamera=11&matiView=32': ['855a3a89e07979414681fb14eb443abf9e7937ddac4061a107917076e8ea7da8', 'driver', 'streets'],
    '/mw-map-hotfix-f6de26b/night-driver-10/static/a2a907edba385733bc113acf/vector-map.js?driverContext=16&city=1&matiView=32': ['1d8a3ed2acaaef16ec13dd4a6a1fd2e50f15035b3ecea824401045d6abb7eff7', 'driver', 'vector']
  };
  const pages = new Map([['/', 'passenger'], ['/passenger/', 'passenger'],
    ['/mw-map-hotfix-f6de26b/passenger-query/', 'passenger'], ['/driver/', 'driver']]);
  const revision = 'appearance=33';
  function edit(body, a, b, count=1) {
    if (body.split(a).length !== count+1) throw Error('Map appearance anchor changed');
    return body.replaceAll(a, () => b);
  }
  function patch(body, kind, role) {
    if (kind === 'streets') {
      const previous = "let navTheme=(()=>{try{return localStorage.getItem('mwNavTheme')||'auto'}catch{return 'auto'}})()";
      body = edit(body, previous, "let navTheme='auto'");
      body = edit(body, "const hour=new Date().getHours()\n  return (hour>=18||hour<6)?'night':'day'", "return document.documentElement.dataset.appearance==='dark'?'night':'day'");
      body = edit(body, "stage.dataset.navTheme=mode\n  vector?.setTheme?.(mode)", "stage.dataset.navTheme=mode\n  const base=tiles._url.split('?')[0]\n  const url=base+(mode==='day'?'?mwMapAppearance=day':" + JSON.stringify(role==='driver'?'?driverDark=15':'?passengerDark=18') + ")\n  if(tiles._url!==url)tiles.setUrl(url)\n  vector?.setTheme?.(mode)");
      body = edit(body, "const full=navTheme==='auto'?(mode==='night'?'Auto (Night)':'Auto (Day)'):navTheme==='night'?'Night':'Day'", "const full=navTheme==='auto'?(mode==='night'?'App (Night)':'App (Day)'):navTheme==='night'?'Night':'Day'");
      body = edit(body, 'return {fitPassengerSheet,bookingRoad,guide,show,choose,chooseDest,pinMode,track,nearby,focusCar,startNavigation,setTheme:', 'applyNavTheme()\n return {fitPassengerSheet,bookingRoad,guide,show,choose,chooseDest,pinMode,track,nearby,focusCar,startNavigation,setTheme:');
      body = edit(body, "layer.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:410;overflow:hidden'", "layer.className='mw-city-place-labels';layer.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:410;overflow:hidden'");
    } else {
      body = edit(body, 'const mapListeners=[]', 'const mapListeners=[];let removeDaylightPalette=()=>{}');
      body = edit(body, 'removed=true;ready=false;clearTimeout(timeout);', 'removeDaylightPalette();removed=true;ready=false;clearTimeout(timeout);');
      // Attach after the production dark palette and native overlays are ready,
      // before exposing the canvas or removing the Leaflet fallback.
      body = edit(body, 'leaflet.removeLayer(tiles)', 'if(!isTomTom)removeDaylightPalette=attachDaylightPalette(map,stage,host,preview)\n     leaflet.removeLayer(tiles)', 2);
      if (role==='driver') {
        body = edit(body, "if(typeof previousURL==='string'&&previousURL.includes('/coast7/tiles/'))tiles.setUrl(previousURL+'?driverDark=15');", "// Theme-specific tile URL is owned by streets.applyNavTheme.");
        body = edit(body, 'remove();if(previousURL&&previousURL!==tiles._url)tiles.setUrl(previousURL)', 'remove()');
      }
      body = paletteSource+'\n'+body;
    }
    return body;
  }
  function headersFor(response, type) {
    const headers = new Headers(response.headers);
    for (const name of ['content-length','content-encoding','etag','last-modified']) headers.delete(name);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-MW-Map-Appearance', '33');
    if (type) headers.set('Content-Type', type);
    return headers;
  }
  return async function(request, ...args) {
    const url = new URL(request.url);
    if (url.origin !== origin || request.method !== 'GET') return next(request, ...args);
    const role = pages.get(url.pathname);
    const key = url.pathname+url.search;
    if (url.searchParams.get('appearance') === '33') {
      const previous = new URL(url);previous.searchParams.delete('appearance');
      const original = previous.pathname+previous.search;
      const spec=release[original];
      if (spec) {
        const response=await next(new Request(previous,request),...args);
        if (!response.ok) return response;
        const body=await response.clone().text();
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
        if (Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==spec[0]) return response;
        try {return new Response(patch(body,spec[2],spec[1]),{headers:headersFor(response,'application/javascript; charset=utf-8')});}
        catch {return response;}
      }
    }
    if (url.searchParams.get('mwMapAppearance')==='day' && /^\/mw-map-hotfix-f6de26b\/coast7\/tiles\/1[0-4]\/\d{1,5}\/\d{1,5}\.svg$/.test(url.pathname)) {
      const previous = new URL(url);previous.search = '';
      const response=await next(new Request(previous,request),...args);
      if (!response.ok || !response.headers.get('content-type')?.includes('svg')) return response;
      // Reverse the exactly known coastal-tile night palette, retaining the
      // existing label density and tile geometry.
      const colors={'#101b29':'#f4f3ee','#92a5b8':'#32445b','#00303c':'#c9e0ea','#294734':'#dbe8ce','#304356':'#e2dfd7','#166071':'#9fc8d8','#8191a0':'#e1c990','#49596c':'#a9b5b3','#0a1622':'#ffffff'};
      const body=(await response.text()).replace(/#[a-f0-9]{6}/gi,c=>colors[c.toLowerCase()]||c);
      return new Response(body,{headers:headersFor(response,'image/svg+xml')});
    }
    const response=await next(request,...args);
    if (!role || !response.ok || !response.headers.get('content-type')?.includes('text/html')) return response;
    const original=await response.clone().text();
    const pairs=Object.entries(release).filter(([,spec])=>spec[1]===role);
    if (!pairs.every(([path])=>original.includes(path))) return response;
    let html=original;
    for (const [path] of pairs) html=html.replaceAll(path,path+'&'+revision);
    // The old worker injects dark CSS after the app's own stylesheet.
    // This narrow override is last, and applies only to the new asset revision.
    const end=/<\/body\s*>/i.test(html)?/<\/body\s*>/i:/<\/html\s*>/i;
    if (!end.test(html)) return response;
    html=html.replace(end,tag=>'<style id="mw-daylight-33">'+css+'</style>'+tag);
    return new Response(html,{headers:headersFor(response)});
  };
}
