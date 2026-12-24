// Wrap the existing edge Worker. All requests except the two new assets and
// the compatible driver HTML response retain the existing request handler.
const CSS=__CSS_CONTENT__;
const JS=__JS_CONTENT__;
const HOST='app.matiwheels.com';
const PREFIX='/driver/__compact-trip-v3/';
const V2='/driver/__compact-trip-v2/';
const LEGACY='/driver/__compact-trip-v1/';
const CSS_TAG='<link rel="stylesheet" href="/static/95109563b6193685d2dba642/driver-home.css">';
const JS_TAG='<script src="/static/0d21ea889ab6cc068665e92b/driver-home.js"></script>';
const staticHeaders=type=>({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
export function attachCompactDriverUI(original){
  if(!original || typeof original.fetch!=='function') throw new TypeError('Missing existing request handler');
  return {
    async fetch(request,env,ctx){
      const url=new URL(request.url);
      const forward=(r=request)=>original.fetch(r,env,ctx);
      if(url.hostname!==HOST || url.protocol!=='https:' || (request.method!=='GET'&&request.method!=='HEAD')) return forward();
      if([PREFIX+'compact.css',LEGACY+'compact.css',V2+'compact.css'].includes(url.pathname)) return new Response(request.method==='HEAD'?null:CSS,{headers:staticHeaders('text/css; charset=utf-8')});
      if([PREFIX+'compact.js',LEGACY+'compact.js',V2+'compact.js'].includes(url.pathname)) return new Response(request.method==='HEAD'?null:JS,{headers:staticHeaders('application/javascript; charset=utf-8')});
      if(request.method!=='GET'||!['/driver/','/driver/index.html'].includes(url.pathname)) return forward();
      const h=new Headers(request.headers);
      h.delete('If-None-Match');h.delete('If-Modified-Since');
      const response=await forward(new Request(request,{headers:h}));
      if(response.status!==200||!response.headers.get('content-type')?.includes('text/html')) return response;
      try{
        const originalHTML=await response.clone().text();
        // If production changes or the old hotfix has already replaced the
        // driver stylesheet, do not touch the response at all.
        if(!originalHTML.includes(CSS_TAG)||!originalHTML.includes(JS_TAG)||
           (originalHTML.includes(PREFIX)||originalHTML.includes(LEGACY)||originalHTML.includes(V2))) return response;
        const html=originalHTML.replace(CSS_TAG,CSS_TAG+'<link rel="stylesheet" href="'+PREFIX+'compact.css">')
          .replace(JS_TAG,JS_TAG+'<script defer src="'+PREFIX+'compact.js"></script>');
        const headers=new Headers(response.headers);
        for(const name of ['content-length','content-encoding','etag','last-modified','content-md5','accept-ranges']) headers.delete(name);
        headers.set('Cache-Control','no-store');
        headers.set('X-MatiWheels-Driver-UI','compact-trip-v3');
        return new Response(html,{status:response.status,statusText:response.statusText,headers});
      }catch{return response}
    }
  };
}
