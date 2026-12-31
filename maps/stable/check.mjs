import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Script} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {protectMap} from './guard.mjs';
import {attachDaylightPalette,installMapDaylight} from '../../cloud/map-v2-daylight.mjs';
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
export function bundleDaylight(source, expectedHash) {
  checkedRelease();
  assert.equal(digest(source),expectedHash,'Worker changed since backup');
  assert(source.includes('export default navigationRelease;'));
  assert.equal(source.split('// BEGIN MATIWHEELS MAP PROTECTION 32').length,2,'Map v32 guard missing or duplicated');
  assert(source.trimEnd().endsWith('// END MATIWHEELS MAP PROTECTION 32'),'Unexpected Worker suffix; review active version before adding daylight');
  assert(!source.includes('// BEGIN MATIWHEELS MAP APPEARANCE 33'),'Appearance already installed');
  const css=read('../../web/map-daylight.css');
  // An outer adapter sees the guarded HTML and obtains the exact pinned JS
  // through the inner guard, without replacing any existing Worker bindings.
  return source.trimEnd()+'\n// BEGIN MATIWHEELS MAP APPEARANCE 33\n;(()=>{\n'+
    'navigationRelease.fetch=('+installMapDaylight.toString()+')(navigationRelease.fetch.bind(navigationRelease),'+
    JSON.stringify(attachDaylightPalette.toString())+','+JSON.stringify(css)+');\n'+
    '})();\n// END MATIWHEELS MAP APPEARANCE 33\n';
}
async function live(expectedRevision){
  const release=checkedRelease();
  const get=async path=>{
    const r=await fetch('https://app.matiwheels.com'+path,{redirect:'error',signal:AbortSignal.timeout(20000)});
    assert.equal(r.status,200,path);
    return r;
  };
  const origin='https://app.matiwheels.com';
  const expected=installMapDaylight(protectMap(()=>{throw Error('Unknown map asset')},release),
    attachDaylightPalette.toString(),read('../../web/map-daylight.css'));
  let appearance;
  for(const [role,files] of Object.entries(release)){
    const page=await get(role==='driver'?'/driver/':'/');
    const revision=page.headers.get('x-mw-map-appearance');
    assert(revision===null||revision==='33',role+' unknown appearance revision');
    if(appearance===undefined)appearance=revision;
    assert.equal(revision,appearance,'Passenger and driver map revisions differ');
    const html=await page.text();
    for(const [name,file] of Object.entries(files)){
      const displayed=file.url+(revision==='33'?'&appearance=33':'');
      assert.equal(html.split('src="'+displayed+'"').length,2,role+' '+name+' URL changed');
      const res=await get(file.url);
      assert.equal(res.headers.get('x-mw-map-guard'),'pinned-32');
      assert.equal(digest(await res.text()),file.sha256,role+' '+name+' drift');
      if(revision==='33'){
        const response=await get(displayed);
        assert.equal(response.headers.get('x-mw-map-appearance'),'33');
        assert.equal(response.headers.get('x-mw-map-guard'),'pinned-32');
        const exact=await expected(new Request(origin+displayed));
        assert.equal(exact.headers.get('x-mw-map-appearance'),'33');
        assert.equal(digest(await response.text()),digest(await exact.text()),role+' '+name+' appearance drift');
      }
    }
  }
  if(expectedRevision!==undefined)assert.equal(appearance||'32',expectedRevision,'Unexpected active appearance revision');
  console.log('Protected map bytes verified; appearance='+(appearance||'32'));
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [mode,input,sha,out]=process.argv.slice(2);
  if(mode==='bundle')writeFileSync(out,bundle(readFileSync(input,'utf8'),sha),{flag:'wx'});
  else if(mode==='daylight')writeFileSync(out,bundleDaylight(readFileSync(input,'utf8'),sha),{flag:'wx'});
  else if(mode==='live'){assert(input===undefined||input==='32'||input==='33');await live(input);}
  else {assert(!mode);checkedRelease();}
}
