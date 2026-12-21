import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export async function verifyPrivatePilot(env, release, request=fetch) {
  const host='matiwheels-pilot.pages.dev';
  assert.equal(env.CF_PROJECT,'matiwheels-pilot');
  assert.match(env.CLOUDFLARE_ACCOUNT_ID,/^[0-9a-f]{32}$/);
  assert.ok(env.CLOUDFLARE_API_TOKEN);
  assert.match(release.revision,/^[0-9a-f]{40}$/);
  assert.equal(release.revision,env.GITHUB_SHA);
  const options=()=>({redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000)});
  const project=await request('https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/pages/projects/matiwheels-pilot',{
    ...options(),headers:{Authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN}
  });
  assert.equal(project.status,200);
  const {success,result}=await project.json();
  assert.equal(success,true);
  assert.equal(result.name,env.CF_PROJECT);
  assert.equal(result.subdomain,host);
  assert.ok(result.domains.every(name=>name===host));
  const deployment=result.canonical_deployment;
  assert.equal(deployment.environment,'production');
  assert.equal(deployment.latest_stage.status,'success');
  assert.equal(deployment.deployment_trigger.metadata.commit_hash,release.revision);
  for(const path of ['/','/driver/','/passenger/','/release.json','/admin/','/api/pilot','/api/locations']){
    const response=await request('https://'+host+path,options());
    assert.ok([302,303,307].includes(response.status));
    const login=new URL(response.headers.get('Location'));
    assert.equal(login.origin,'https://fragrant-wind-ab8e.cloudflareaccess.com');
    assert.ok(login.pathname.startsWith('/cdn-cgi/access/login/'+host));
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const release=JSON.parse(await readFile('out/pages/release.json','utf8'));
  for(let attempt=1;attempt<=12;attempt++){
    try{
      await verifyPrivatePilot(process.env,release);
      console.log('Verified the active pilot commit and private routes.');
      break;
    } catch {
      if(attempt===12)throw Error('Pilot deployment identity or Access verification failed.');
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
  }
}
