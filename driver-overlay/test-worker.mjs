import assert from 'node:assert/strict';
import worker from './worker.mjs';
const app='https://app.matiwheels.com';
let requests=[], response;
globalThis.fetch=async req=>{requests.push(req); return response.clone()};
globalThis.HTMLRewriter=class {
  constructor(){this.handlers=[]}
  on(selector,handler){this.handlers.push([selector,handler]);return this}
  transform(res){
    const handlers=this.handlers;
    return new Response((async function*(){
      let html=await res.text();
      for(const [selector,handler] of handlers){
        const match=selector.match(/^(link|script)\[(href|src)="(.+)"\]$/);
        if(!match)throw new Error('Unexpected selector '+selector);
        const [_, tag, attr, path]=match;
        let needle=tag==='link'?'<link rel="stylesheet" href="'+path+'">':'<script src="'+path+'"></script>';
        if(html.includes(needle))handler.element({after(fragment,opt){assert.equal(opt.html,true); html=html.replace(needle,needle+fragment)}});
      }
      yield new TextEncoder().encode(html)
    })(),{status:res.status,headers:res.headers})
  }
}
const html='<html data-role="driver"><link rel="stylesheet" href="/static/95109563b6193685d2dba642/driver-home.css"><script src="/static/0d21ea889ab6cc068665e92b/driver-home.js"></script></html>';
const setResponse=(body=html,status=200,headers={'content-type':'text/html','content-security-policy':"script-src 'self'",'set-cookie':'example=test; Secure; HttpOnly'})=>{response=new Response(body,{status,headers});requests=[]}
setResponse();
let r=await worker.fetch(new Request(app+'/driver/',{headers:{'If-None-Match':'"test"'}}));
let text=await r.text();
assert(text.includes('/driver/__compact-trip-v1/compact.css'));
assert(text.includes('/driver/__compact-trip-v1/compact.js'));
assert(text.includes('/static/95109563b6193685d2dba642/driver-home.css'));
assert.equal(r.headers.get('content-security-policy'),"script-src 'self'");
assert.equal(r.headers.get('set-cookie'),'example=test; Secure; HttpOnly');
assert.equal(r.headers.get('cache-control'),'no-store');
assert.equal(requests.length,1);
assert(!requests[0].headers.has('If-None-Match'));
for(const path of ['/api/app','/passenger/','/admin/','/driver/api','/driver/other']){
  setResponse('unchanged');
  r=await worker.fetch(new Request(app+path,{method:'POST',body:'test'}));
  assert.equal(await r.text(),'unchanged');
  assert.equal(requests.length,1);
  assert.equal(requests[0].method,'POST');
}
setResponse();
for(const ext of ['css','js']){
  r=await worker.fetch(new Request(app+'/driver/__compact-trip-v1/compact.'+ext));
  assert((await r.text()).length>100);
}
assert.equal(requests.length,0);
setResponse('newer future release');
r=await worker.fetch(new Request(app+'/driver/'));
assert.equal(await r.text(),'newer future release');
setResponse('origin error',503);
r=await worker.fetch(new Request(app+'/driver/'));
assert.equal(r.status,503); assert.equal(await r.text(),'origin error');
setResponse();
r=await worker.fetch(new Request('https://worker.example.workers.dev/driver/'));
assert.equal(requests.length,0);assert((await r.text()).includes('not connected'));
console.log('PASS: pinned HTML additions; original files, security headers, non-driver traffic, non-GET methods, future versions, error responses, and preview isolation preserved.');
