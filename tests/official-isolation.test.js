import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate,disabled} from '../cloud/isolation.js';
const url='https://app.matiwheels.com/api/app';
const env={OFFICIAL_ADMIN_KEY:'a'.repeat(32),OFFICIAL_PEPPER:'b'.repeat(32),OFFICIAL_MEDIA:'c'.repeat(32),
  MW_PRODUCTION_MODE:'true',OFFICIAL_DB:{prepare:()=>({first:async()=>({environment:'matiwheels-production'})})}};
for (const [label,path,bindings,official,origin,status] of [
 ['pilot artifact',url,{},false,null,403],
 ['pilot hostname','https://matiwheels-pilot.pages.dev/api/app',env,true,null,403],
 ['unverified project','https://test.pages.dev/api/app',env,true,null,403],
 ['pilot origin',url,env,true,'https://matiwheels-pilot.pages.dev',403],
 ['mixed binding',url,{...env,DB:{}},true,null,403],
 ['test binding',url,{...env,TEST_DB:{}},true,null,403],
 ['no identity',url,{...env,OFFICIAL_DB:{}},true,null,503],
 ['wrong identity',url,{...env,OFFICIAL_DB:{prepare:()=>({first:async()=>({environment:'pilot'})})}},true,null,503],
 ['reused keys',url,{...env,OFFICIAL_MEDIA:env.OFFICIAL_PEPPER},true,null,503],
 ['legacy endpoint',url.replace('/api/app','/api/pilot'),env,true,null,404],
 ['payment webhook',new URL('/api/v2/webhooks/payment',url),env,true,null,404]
]) test(label,async()=>{
  const response=await isolate(new Request(path,{headers:origin?{Origin:origin}:{}}),bindings,official);
  assert.equal(response.status,status);
});
test('verified database only',async()=>{
 const result=await isolate(new Request(url),env,true);
 assert.equal(result.DB,env.OFFICIAL_DB);
 for(const op of ['request','offerPayment','confirmPayment','finance','buyCredit'])assert.ok(disabled.has(op));
});
test('legacy WebViews receive upgrade instructions',async()=>{
 for(const [agent,status] of [['Android; wv)',426],['MatiWheels/58',426],['MatiWheels/59',undefined],['Safari',undefined]]){
   const result=await isolate(new Request(url,{headers:{'User-Agent':agent}}),env,true);
   assert.equal(result.status,status)
 }
})

test('both official entries use shared login, no legacy linking or test banner',async()=>{
 const {readFileSync}=await import('node:fs')
 for(const path of ['index.html','driver/index.html']){
   const html=readFileSync('out/official/'+path,'utf8')
   assert.match(html,/data-official="true"/)
   assert.doesNotMatch(html,/test pilot|closed pilot|previous access code|link existing profile|private access key|api\/pilot/i)
   const src=html.match(/src="(\/static\/[a-f0-9]+\/auth.js)"/)[1]
   const script=readFileSync('out/official'+src,'utf8')
   assert.match(script,/Welcome to MatiWheels/)
   assert.match(script,/createRecovery/)
   assert.match(script,/api\/app/)
 }
})

test('native official profile stays independent of pilot and test storage',async()=>{
 const {readFileSync}=await import('node:fs');
 const java=name=>readFileSync('android/src/main/java/ph/matiwheels/'+name+'.java','utf8');
 assert.match(java('RidePush'),/BuildConfig.DEBUG \? "ride-alerts" : "mw-official-alerts"/);
 assert.match(java('RideApplication'),/attachBaseContext[\s\S]*SDK_INT >= 28[\s\S]*setDataDirectorySuffix\("mw_official"\)/);
 const activity=java('HybridActivity');
 assert.match(activity,/getInt\("code",0\)!=BuildConfig.VERSION_CODE[\s\S]*page.clearCache\(true\)/);
 assert.ok(activity.indexOf('page.clearCache(true)')<activity.indexOf('page.loadUrl(ORIGIN'));
});
