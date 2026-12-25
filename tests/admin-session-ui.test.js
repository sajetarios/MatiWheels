import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const admin=readFileSync('cloud/admin.js','utf8');
test('defer login until session check settles, skip restore when pairing', async()=>{
  for(const [saved,hash,restore] of [['mwa.test','',true],['','',false],['mwa.test','#pair='+'a'.repeat(32),false]]) {
    let ready=false, calls=0;
    const gate=Promise.withResolvers();
    runInNewContext(admin.slice(admin.indexOf('key=portalSessions.read("admin")')),{
      privateConsole:true,location:{hash},portalSessions:{read:()=>saved},
      document:{documentElement:{classList:{add:()=>ready=true}}},
      run:()=>{calls++;return gate.promise},addEventListener(){}
    });
    assert.equal(calls,Number(restore));
    assert.equal(ready,!restore);
    gate.resolve();
    await gate.promise;
    assert.equal(ready,true);
  }
});
test('keep pending alerts during outages and recover on a good count',async()=>{
  const node={style:{},setAttribute(){}};
  let poll;
  const ctx={key:'session',main:{querySelector:()=>node},document:{},tab:'Overview',
    latestData:{safetyPending:2},setInterval(fn){poll=fn},safetyRequest:async()=>{throw Error()}};
  runInNewContext(admin.slice(admin.indexOf('let safetyFailures'),admin.indexOf('function mountSafety')),ctx);
  ctx.safetyNotice(2);
  await poll();
  assert.doesNotMatch(node.textContent,/Last known/);
  await poll();
  assert.match(node.textContent,/2 safety alerts.*Last known/);
  ctx.safetyRequest=async()=>({count:0});
  await poll();
  assert.equal(node.hidden,true);
});
test('group matching sign-ins while retaining individual notification rows',()=>{
  const source=readFileSync('web/alerts.js','utf8');
  const dialog=[];
  const items=['Safari','Chrome','Safari','Safari'].map((body,i)=>({body,title:'New sign-in',kind:i===3?'account':'security'}));
  runInNewContext(source.slice(source.indexOf('const groups = new Map();',source.indexOf('// Keep every event')),source.indexOf('row.className = "mw-event'))+'}',{
    items,dialog,expandedSignIns:new Set(),make(parent,type){const node=[];node.style={};parent.push(node);return node}
  });
  assert.equal(dialog.length,3);
  assert.equal(dialog[0].length,3);
});
