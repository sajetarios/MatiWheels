import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPrivatePilot} from '../cloud/verify-private-pilot.js';
const env={CF_PROJECT:'matiwheels-pilot',CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'synthetic',GITHUB_SHA:'b'.repeat(40)};
for(const scenario of ['ok','wrong commit','public','official attached','wrong issuer']){
 test('private pilot '+scenario,async()=>{
  const host='matiwheels-pilot.pages.dev';
  const run=()=>verifyPrivatePilot(env,{revision:env.GITHUB_SHA},async(url,options)=>{
    if(url.startsWith('https://api.cloudflare.com/'))return Response.json({success:true,result:{
      name:env.CF_PROJECT,subdomain:host,domains:scenario==='official attached'?['app.matiwheels.com']:[host],
      canonical_deployment:{environment:'production',latest_stage:{status:'success'},deployment_trigger:{metadata:{commit_hash:scenario==='wrong commit'?'a'.repeat(40):env.GITHUB_SHA}}}
    }});
    assert.equal(options.headers,undefined);
    if(scenario==='public')return new Response('open');
    return Response.redirect('https://'+(scenario==='wrong issuer'?'example.com':'fragrant-wind-ab8e.cloudflareaccess.com')+'/cdn-cgi/access/login/'+host,302);
  });
  if(scenario==='ok')await run();else await assert.rejects(run);
 });
}
