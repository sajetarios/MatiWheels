import assert from 'node:assert/strict';
import worker from '../_worker.js';
const base='https://matiwheels.com';
const assets={fetch:()=>new Response('public')};
const check=(path,method='GET',headers={},origin=base)=>worker.fetch(
  new Request(origin+path,{method,headers}),{ASSETS:assets});
const original=globalThis.fetch;
let calls=0;
globalThis.fetch=()=>{calls++;throw Error('Admin proxy is retired')};
try {
  assert.equal(await (await check('/')).text(),'public');
  assert.equal((await check('/api/fare-rates','POST')).status,405);
  for(const path of ['/admin','/admin/','/admin?next=ignored']){
    for(const method of ['GET','HEAD']){
      const res=await check(path,method,{'Sec-Fetch-Mode':'navigate'});
      assert.equal(res.status,302);
      assert.equal(res.headers.get('Location'),'https://admin.matiwheels.com/#');
      assert.equal(res.headers.get('Referrer-Policy'),'no-referrer');
      assert.match(res.headers.get('Cache-Control'),/no-store/);
    }
    for(const method of ['POST','PUT','OPTIONS','DELETE']){
      const res=await check(path,method);
      assert.equal(res.status,405);
      assert(!res.headers.has('Location'));
    }
    for(const h of [{Authorization:'Bearer fixture'},{'Sec-Fetch-Mode':'cors'}])
      assert.equal((await check(path,'GET',h)).status,403);
  }
  for(const path of ['/admin/placements','/admin/readiness','/admin/admin.js'])
    for(const method of ['GET','POST'])assert.equal((await check(path,method)).status,404);
  assert.equal((await check('/admin','GET',{},'https://www.matiwheels.com')).status,404);
  assert.equal(calls,0);
} finally {globalThis.fetch=original}
console.log('Retired admin route checks passed');
