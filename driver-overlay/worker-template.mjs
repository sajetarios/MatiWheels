// UI-only adapter. This Worker neither reads/writes application data nor replaces Pages.
// Attach a route only to app.matiwheels.com/driver/* (never a hostname-wide route).
const CSS = __CSS_CONTENT__;
const JS = __JS_CONTENT__;
const HOST='app.matiwheels.com';
const PREFIX='/driver/__compact-trip-v1/';
const LIVE_CSS='/static/95109563b6193685d2dba642/driver-home.css';
const LIVE_JS='/static/0d21ea889ab6cc068665e92b/driver-home.js';
const staticHeaders = type => ({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
export default {
  async fetch(request) {
    const url=new URL(request.url);
    // Don't expose a proxy to the production app from the workers.dev testing host.
    if(url.hostname!==HOST) return new Response('MatiWheels driver UI adapter: ready (not connected to production route).',{headers:staticHeaders('text/plain; charset=utf-8')});
    if(request.method!=='GET' && request.method!=='HEAD') return fetch(request);
    if(url.pathname===PREFIX+'compact.css') return new Response(request.method==='HEAD'?null:CSS,{headers:staticHeaders('text/css; charset=utf-8')});
    if(url.pathname===PREFIX+'compact.js') return new Response(request.method==='HEAD'?null:JS,{headers:staticHeaders('application/javascript; charset=utf-8')});
    // All other paths and all mutations go to the existing origin unchanged.
    if(request.method!=='GET' || !['/driver/','/driver/index.html'].includes(url.pathname)) return fetch(request);
    const h=new Headers(request.headers);
    h.delete('If-None-Match'); h.delete('If-Modified-Since');
    const origin=await fetch(new Request(request,{headers:h}));
    if(origin.status!==200 || !origin.headers.get('content-type')?.includes('text/html')) return origin;
    // Both exact asset names are pinned to the observed production release.
    // Future deployments with differing filenames remain unaffected.
    const out=new HTMLRewriter()
      .on('link[href="'+LIVE_CSS+'"]',{element(e){e.after('<link rel="stylesheet" href="'+PREFIX+'compact.css">',{html:true})}})
      .on('script[src="'+LIVE_JS+'"]',{element(e){e.after('<script defer src="'+PREFIX+'compact.js"></script>',{html:true})}})
      .transform(origin);
    const headers=new Headers(out.headers);
    headers.set('Cache-Control','no-store'); headers.delete('etag'); headers.delete('content-length');
    return new Response(out.body,{status:out.status,statusText:out.statusText,headers});
  }
};
