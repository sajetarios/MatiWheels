import assert from 'node:assert/strict';
import worker from '../_worker.js';
const base='https://matiwheels.com',owner='https://matiwheels-official-app.pages.dev';
const access={'Cf-Access-Jwt-Assertion':'mock.fake.signature'};
const cookie='__Host-mw-admin-'+'a'.repeat(32)+'='+'b'.repeat(32);
let calls=0;
global.fetch=async (url,init)=>{
  calls++;
  assert.equal(new URL(url).origin,owner);
  assert.equal(init.redirect,'manual');
  assert(!init.headers.get('Cookie').includes('unrelated'));
  if(url===owner+'/admin/')return new Response('<script src="/coverage.js?v=53"></script>',{headers:{'Content-Type':'text/html'}});
  if(url.endsWith('/placements')){
    assert(init.headers.get('Cookie').includes(cookie));
    assert.equal(init.headers.get('Origin'),owner);
    return Response.json({ok:true},{headers:{'Set-Cookie':cookie+'; Path=/; HttpOnly; Secure; SameSite=Strict'}});
  }
  if(url.endsWith('/coverage.js'))return new Response('',{headers:{'Content-Type':'application/javascript'}});
  return Response.redirect(owner+'/login');
};
const check=(path,headers=access,method='GET',origin=base)=>worker.fetch(new Request(origin+path,{headers,method}),{ASSETS:{fetch:()=>new Response('public')}});
const post={...access,Origin:base,'X-MW-Browser':'1','Content-Type':'application/json',Cookie:'unrelated=1; '+cookie};
assert.equal(await (await check('/')).text(),'public');
assert.equal((await check('/api/fare-rates',{},'POST')).status,405);
assert.equal((await check('/admin',{})).status,403);
assert.equal((await check('/admin/',access,'GET','https://www.matiwheels.com')).status,404);
assert.equal((await check('/admin/other')).status,404);
assert.equal((await check('/admin/placements',{...post,Origin:'https://example.com'},'POST')).status,403);
assert.equal((await check('/admin/placements')).status,405);
assert.equal(calls,0);
for(const path of ['/admin','/admin/']){
  const res=await check(path);
  assert.match(await res.text(),/src="\/admin\/coverage.js/);
  assert.match(res.headers.get('Cache-Control'),/no-store/);
}
assert.equal((await check('/admin/coverage.js?v=53')).status,200);
assert.equal((await check('/admin/readiness')).status,403);
const result=await check('/admin/placements',post,'POST');
assert.equal(result.status,200);
assert(result.headers.get('Set-Cookie').startsWith(cookie));
console.log('Owner route checks passed');
