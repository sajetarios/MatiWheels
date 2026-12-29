import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {protectMap} from './guard.mjs';
const read = p => readFileSync(new URL(p,import.meta.url),'utf8');
const digest = data => createHash('sha256').update(data).digest('hex');
const manifest = read('./v32/manifest.json');
const identity = '36547e2af7dba8fbf95966d42a7a99b46de8ed3ee1ba21a1e829478e6782bfab';
export function checkedRelease() {
  assert.equal(digest(manifest),identity,'Version 32 is immutable. Create a separate version for an intentional map change.');
  const {roles,dependencies} = JSON.parse(manifest);
  for(const [name,sha] of Object.entries(dependencies)) {
    assert.equal(digest(read('../../web/'+name)),sha,'Map dependency changed. Review before release: '+name);
  }
  for(const [role,files] of Object.entries(roles)){
    const page = read('../../web/'+role+'/index.html');
    for(const [name,file] of Object.entries(files)){
      assert.equal(page.split('src="/'+name+'?').length,2,role+' must load exactly one '+name);
      file.body = read('./v32/'+role+'/'+name);
      assert.equal(digest(file.body),file.sha256,role+' '+name+' differs from production v32');
      new Script(file.body,{filename:role+'/'+name});
    }
    assert(page.indexOf('src="/vector-map.js?') < page.indexOf('src="/streets.js?'));
  }
  return roles;
}
export function bundle(source, expectedHash) {
  const release = checkedRelease();
  assert.equal(digest(source),expectedHash,'Worker changed since backup');
  const start = '// BEGIN MATIWHEELS MAP PROTECTION 32';
  const end = '// END MATIWHEELS MAP PROTECTION 32';
  assert(source.includes('export default navigationRelease;'));
  if(source.includes(start)){
    assert.equal(source.split(start).length,2);
    assert(source.trimEnd().endsWith(end),'Review newer Worker revisions before rebuilding');
    source=source.slice(0,source.indexOf(start));
  }
  return source.trimEnd()+'\n'+start+'\n;(()=>{\n'+protectMap.toString()+
    '\nnavigationRelease.fetch=protectMap(navigationRelease.fetch.bind(navigationRelease),'+
    JSON.stringify(release)+');\n})();\n'+end+'\n';
}
async function live(){
  const release=checkedRelease();
  const get=async path=>{
    const r=await fetch('https://app.matiwheels.com'+path,{redirect:'error',signal:AbortSignal.timeout(20000)});
    assert.equal(r.status,200,path);
    return r;
  };
  for(const [role,files] of Object.entries(release)){
    const html=await (await get(role==='driver'?'/driver/':'/')).text();
    for(const [name,file] of Object.entries(files)){
      assert.equal(html.split('src="'+file.url+'"').length,2,role+' '+name+' URL changed');
      const res=await get(file.url);
      assert.equal(res.headers.get('x-mw-map-guard'),'pinned-32');
      assert.equal(digest(await res.text()),file.sha256,role+' '+name+' drift');
    }
  }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [mode,input,sha,out]=process.argv.slice(2);
  if(mode==='bundle')writeFileSync(out,bundle(readFileSync(input,'utf8'),sha),{flag:'wx'});
  else if(mode==='live')await live();
  else {assert(!mode);checkedRelease();}
}
