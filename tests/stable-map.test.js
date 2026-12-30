import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkedRelease,bundle,bundleDaylight} from '../maps/stable/check.mjs';
import {createHash} from 'node:crypto';
import {protectMap} from '../maps/stable/guard.mjs';

const release=checkedRelease();
const base='https://app.matiwheels.com';
const request=(path,method='GET')=>new Request(base+path,{method});
for (const [role,files] of Object.entries(release)) {
  test(role+' v32 survives a missing or broken Pages deployment',async()=>{
    const guarded=protectMap(()=>{throw new Error('missing origin')},release);
    for(const f of Object.values(files)){
      const result=await guarded(request(f.url));
      assert.equal(result.status,200);
      assert.equal(result.headers.get('x-mw-map-guard'),'pinned-32');
      assert.equal(await result.text(),f.body);
    }
  });
  test(role+' repairs stale and duplicate script references without replacing the UI',async()=>{
    const html=readFileSync('web/'+role+'/index.html','utf8');
    const old=html.replace(/<script src="\/streets.js[^"]*"><\/script>/,'$&$&');
    assert.notEqual(old,html);
    const paths=role==='driver'?['/driver/']:['/','/passenger/','/mw-map-hotfix-f6de26b/passenger-query/'];
    for(const path of paths){
      const guarded=protectMap(async()=>new Response(old,{headers:{'Content-Type':'text/html','ETag':'old','X-UI':'preserve'}}),release);
      const result=await guarded(request(path));
      const expected=html.replace(/src="\/(streets\.js|vector-map\.js)\?[^"]+"/g,(_,name)=>'src="'+files[name].url+'"');
      assert.equal(result.headers.get('x-ui'),'preserve');
      assert.equal(result.headers.get('etag'),null);
      assert.equal(result.headers.get('x-mw-map-guard'),'restored-32');
      assert(await result.text()===expected);
      const original=new Response(expected,{headers:{'content-type':'text/html'}});
      assert.equal(await protectMap(()=>original,release)(request(path)),original);
    }
  });
}
test('Non-map requests, redirects, login pages and older version URLs pass through',async()=>{
  for(const [path,method,status,text] of [['/api/app','POST'],['/admin/'],['/rentals/'],['/auth.js'],['/','POST'],['/driver/','GET',302],['/','GET',200,'<form>Login</form>'],['/','GET',503],[release.driver['streets.js'].url.replace('=32','=31')]]){
    const req=request(path,method);
    const original=new Response(text||'unchanged',{status:status||200,headers:{'content-type':'text/html'}});
    const guarded=protectMap((passed,ctx)=>{assert.equal(passed,req);assert.equal(ctx,42);return original},release);
    assert.equal(await guarded(req,42),original);
  }
});

test('daylight release requires a verified backup and the original guard at the end',()=>{
  const checksum=source=>createHash('sha256').update(source).digest('hex');
  const original='const navigationRelease={fetch(){}}; export default navigationRelease;';
  const guarded=bundle(original,checksum(original));
  const appearance=bundleDaylight(guarded,checksum(guarded));
  assert.ok(appearance.startsWith(guarded.trimEnd()+'\n'));
  assert.equal(appearance.split('// BEGIN MATIWHEELS MAP APPEARANCE 33').length,2);
  assert.throws(()=>bundleDaylight(guarded,'wrong'),/Worker changed/);
  assert.throws(()=>bundleDaylight(original,checksum(original)),/guard missing/);
  assert.throws(()=>bundleDaylight(appearance,checksum(appearance)),/Unexpected Worker suffix/);
  assert.throws(()=>bundleDaylight(guarded+'\notherWrapper();',checksum(guarded+'\notherWrapper();')),/Unexpected Worker suffix/);
});
