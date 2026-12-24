import assert from 'node:assert/strict';
import {attachCompactDriverUI} from './driver-compact-adapter.js';
const app='https://app.matiwheels.com';
let requests=[],response,ctx={test:'ctx'},env={test:'env'};
const old={async fetch(request,e,c){assert.equal(e,env);assert.equal(c,ctx);requests.push(request);return response.clone()}};
const w=attachCompactDriverUI(old);
const uuid='example';
const html='<html data-role="driver"><link rel="stylesheet" href="/static/95109563b6193685d2dba642/driver-home.css"><script src="/static/0d21ea889ab6cc068665e92b/driver-home.js"></script></html>';
function origin(body=html,status=200){requests=[];response=new Response(body,{status,headers:{'content-type':'text/html','content-security-policy':"script-src 'self'",'X-MatiWheels-Hotfix':'unchanged','Set-Cookie':'test=1; Secure; HttpOnly'}})}
origin();
let r=await w.fetch(new Request(app+'/driver/'),env,ctx);let body=await r.text();assert(body.includes('/driver/__compact-trip-v3/compact.css')&&body.includes('/driver/__compact-trip-v3/compact.js'));assert(body.includes('/static/95109563b6193685d2dba642/driver-home.css'));assert.equal(r.headers.get('X-MatiWheels-Hotfix'),'unchanged');assert.equal(r.headers.get('Content-Security-Policy'),"script-src 'self'");assert.equal(r.headers.get('Set-Cookie'),'test=1; Secure; HttpOnly');assert.equal(requests.length,1);
for(const path of ['/','/api/app','/admin/','/driver/api','/mw-map-hotfix-f6de26b/passenger-test/']){
 origin('unchanged');
 let req=new Request(app+path,{method:'GET'});
 r=await w.fetch(req,env,ctx);assert.equal(await r.text(),'unchanged');assert.equal(requests[0],req);
}
origin('unchanged');const req=new Request(app+'/driver/',{method:'POST',body:uuid});r=await w.fetch(req,env,ctx);assert.equal(requests[0],req);assert.equal(await r.text(),'unchanged');
for(const body of [html.replace('0d21ea889ab6cc068665e92b','new-hash'),html.replace('95109563b6193685d2dba642','new-hash'),'unavailable']){
 origin(body);r=await w.fetch(new Request(app+'/driver/'),env,ctx);assert.equal(await r.text(),body);assert(!r.headers.has('X-MatiWheels-Driver-UI'));
}
origin('not found',404);r=await w.fetch(new Request(app+'/driver/'),env,ctx);assert.equal(r.status,404);assert.equal(await r.text(),'not found');
origin();for(const version of ['v1','v2','v3'])for(const ext of ['js','css']){r=await w.fetch(new Request(app+'/driver/__compact-trip-'+version+'/compact.'+ext),env,ctx);assert((await r.text()).length>100)}assert.equal(requests.length,0);
origin('original workers.dev response');r=await w.fetch(new Request('https://worker.example.workers.dev/driver/'),env,ctx);assert.equal(await r.text(),'original workers.dev response');assert.equal(requests.length,1);
console.log('PASS: existing Worker receives every original request, existing headers and routes preserved, exact driver anchors both required, and only additive assets served.');
